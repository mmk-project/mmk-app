use super::{AbyssState, Clock, Input, Region, Source, protocol, transport::*};
use crate::config::Config;
use futures_util::{StreamExt, stream};
use serde_json::json;
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    time::Duration,
};
use tokio_tungstenite::tungstenite::Message;

#[test]
fn only_the_desktop_can_opt_in_and_remote_edits_preserve_its_choices() {
    let defaults = Config::default();
    let mut old = serde_json::to_value(&defaults).unwrap();
    for key in ["firstStart", "abyssShare"] {
        assert_eq!(old[key], false);
        old.as_object_mut().unwrap().remove(key);
        let base = json!({key: false});
        let patch = json!({key: true});
        assert!(
            defaults
                .checked_changes(base.as_object().unwrap(), patch.as_object().unwrap(), true)
                .is_err()
        );
    }
    let restored: Config = serde_json::from_value(old).unwrap();
    let local = restored
        .with_changes(
            json!({"firstStart": true, "abyssShare": true})
                .as_object()
                .unwrap(),
            false,
        )
        .unwrap();
    let remote = local
        .checked_changes(
            json!({"idleSecs": 20.0}).as_object().unwrap(),
            json!({"idleSecs": 25.0}).as_object().unwrap(),
            true,
        )
        .unwrap();
    let saved = serde_json::to_value(remote).unwrap();
    assert_eq!(saved["firstStart"], true);
    assert!(saved.get("abyssSubscribe").is_none());
    assert_eq!(saved["abyssShare"], true);
    assert_eq!(saved["idleSecs"], 25.0);
}

fn snapshot(now: i64) -> serde_json::Value {
    json!({"schemaVersion":1,"region":"TW","revision":4,"serverNowMs":now,
        "mode":"ready","confirmed":{"startsAt":now-1000,"expiresAt":now+899000},
        "next":{"startsAt":now+130499000,"expiresAt":now+131399000},
        "source":"mmk","sourceUpdatedAt":now})
}

#[test]
fn only_supported_services_share_and_subscribe_to_fixed_endpoints() {
    for (host, service) in [("tw", "TW"), ("jp", "JP")] {
        let region = Region::from_host(host).unwrap();
        assert_eq!(
            endpoint(region),
            format!("wss://mmk.single-dog.com/v1/subscribe?region={service}")
        );
        assert!(can_report(host, 6));
        assert!(!can_report(host, 5));
    }
    for host in ["", "us", "TW", "jp&region=TW"] {
        assert!(Region::from_host(host).is_none());
        assert!(!can_report(host, 6));
    }
}

#[test]
fn japanese_snapshots_never_accept_foreign_or_mmd_data() {
    let now = 1_800_000_000_000;
    let mut data = snapshot(now);
    assert!(protocol::decode(Region::Jp, &data.to_string(), now).is_none());
    data["region"] = json!("JP");
    assert!(protocol::decode(Region::Jp, &data.to_string(), now).is_some());
    data["confirmed"] = json!(null);
    assert!(protocol::decode(Region::Jp, &data.to_string(), now).is_none());
    data["source"] = json!("mmd");
    assert!(protocol::decode(Region::Jp, &data.to_string(), now).is_none());
    data["mode"] = json!("maintenance");
    data["next"] = json!(null);
    assert!(protocol::decode(Region::Jp, &data.to_string(), now).is_none());
    data["source"] = json!("none");
    data["sourceUpdatedAt"] = json!(null);
    assert!(protocol::decode(Region::Jp, &data.to_string(), now).is_some());
}

#[test]
fn validates_complete_snapshots_before_accepting_a_revision() {
    let now = 1_800_000_000_000;
    let valid = snapshot(now);
    assert!(protocol::decode(Region::Tw, &valid.to_string(), now).is_some());
    for (key, bad) in [
        ("region", json!("JP")),
        ("schemaVersion", json!(2)),
        ("revision", json!(-1)),
        ("revision", json!(9007199254740992u64)),
        ("serverNowMs", json!(now - 90001)),
        ("sourceUpdatedAt", json!(now + 90001)),
        ("source", json!("mmd")),
        ("mode", json!("maintenance")),
        ("next", json!({"startsAt":now-900000, "expiresAt":now})),
        ("confirmed", json!({"startsAt":now,"expiresAt":now+1})),
    ] {
        let mut invalid = valid.clone();
        invalid[key] = bad;
        assert!(
            protocol::decode(Region::Tw, &invalid.to_string(), now).is_none(),
            "{key}"
        );
    }
    let mut future = valid.clone();
    future["source"] = json!("mmd");
    future["confirmed"] = json!(null);
    assert_eq!(
        protocol::decode(Region::Tw, &future.to_string(), now)
            .unwrap()
            .source,
        Source::Mmd
    );
    future.as_object_mut().unwrap().remove("confirmed");
    assert!(protocol::decode(Region::Tw, &future.to_string(), now).is_none());
    assert!(protocol::decode(Region::Tw, &format!("{valid}{}", " ".repeat(65536)), now).is_none());
    let mut stale = valid.clone();
    stale["serverNowMs"] = json!(now + 131399000);
    assert!(protocol::decode(Region::Tw, &stale.to_string(), now + 131399000).is_none());
    let empty = json!({"schemaVersion":1,"region":"TW","revision":0,"serverNowMs":now,"mode":"unknown","confirmed":null,"next":null,"source":"none","sourceUpdatedAt":null});
    assert!(protocol::decode(Region::Tw, &empty.to_string(), now).is_some());
}

#[test]
fn skipped_revisions_replace_all_fields_and_equal_only_refreshes_the_clock() {
    let now = 1_800_000_000_000;
    let mut state = AbyssState::default();
    let one = protocol::decode(Region::Tw, &snapshot(now).to_string(), now).unwrap();
    let mut two = one.clone();
    two.revision += 5;
    two.confirmed = None;
    two.source = Source::Mmd;
    let at = Clock::at(now as f64 / 1000.);
    assert!(
        state
            .apply(Region::Tw, Input::Snapshot(Some((one.clone(), at))), at)
            .wake
    );
    assert!(
        state
            .apply(Region::Tw, Input::Snapshot(Some((two.clone(), at))), at)
            .wake
    );
    assert!(
        !state
            .apply(Region::Tw, Input::Snapshot(Some((one.clone(), at))), at)
            .wake
    );
    assert_eq!(state.community.as_ref().unwrap().1, two);
    let mut same = one;
    same.revision = two.revision;
    same.server_now_ms += 1000;
    two.server_now_ms += 1000;
    state.merge_snapshot(Region::Tw, same, Clock::at(now as f64 / 1000. + 1.));
    assert_eq!(state.community.as_ref().unwrap().1, two);
    assert!(state.apply(Region::Tw, Input::Snapshot(None), at).wake);
    assert!(state.community.is_none());
}

fn startup_config(dir: &std::path::Path) -> crate::config::KeptFile<Config> {
    let file = crate::config::KeptFile::<Config>::load(
        dir.join("config.json"),
        "config",
        &crate::fs::Found::default(),
    );
    let _ = crate::open_settings(dir, &file);
    file
}

#[test]
fn subscription_requires_a_readable_or_genuinely_missing_config() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.json");
    let verify = |receive| {
        let config = startup_config(dir.path()).lock().clone().clamped();
        let mut consent = Consent::default();
        consent.configure(&config);
        for live in [false, true] {
            consent.live = live;
            assert_eq!(
                consent.sync(Some(true), |_| panic!("unexpected upload")),
                Reporting::Off
            );
            assert_eq!(consent.receiving(), receive);
        }
    };
    verify(true);
    let mut disabled = Config::default();
    disabled.notify.enabled = false;
    std::fs::write(&path, serde_json::to_vec(&disabled).unwrap()).unwrap();
    verify(false);
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir(&path).unwrap();
    verify(false);
    std::fs::remove_dir(&path).unwrap();
    std::fs::write(&path, b"{").unwrap();
    verify(false);
}

#[test]
fn replacement_config_stays_unsubscribed_until_rift_alerts_are_reenabled() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config.json");
    std::fs::write(&path, b"{").unwrap();
    let open = || startup_config(dir.path());
    // Startup replaces a damaged file when it saves a new web key.
    let replacement = open();
    assert!(!replacement.trusted);
    replacement.lock().web_key = crate::web::new_key();
    replacement.save().unwrap();
    let next = open();
    assert!(next.trusted);
    let config = next.lock().clone().clamped();
    let mut consent = Consent::default();
    consent.configure(&config);
    assert!(!consent.receiving());
    let mut expected = Config::default().clamped().notify;
    expected.abyss.channels.clear();
    assert_eq!(config.notify, expected);

    *next.lock() = config
        .checked_changes(
            json!({"notify":{"abyss":{"channels":[]}}})
                .as_object()
                .unwrap(),
            json!({"notify":{"abyss":{"channels":["app"]}}})
                .as_object()
                .unwrap(),
            false,
        )
        .unwrap();
    next.save().unwrap();
    consent.configure(&open().lock());
    assert!(consent.receiving());
    assert!(!consent.share);
}

#[test]
fn notification_channels_control_receipt_even_before_answering_or_after_refusal() {
    let mut config = Config {
        abyss_share: true,
        ..Config::default()
    };
    let mut p = Consent::default();
    p.live = true;
    config.notify.abyss.lead_mins = 0;
    p.configure(&config);
    assert!(p.receiving());
    assert_eq!(
        p.sync(Some(true), |_| panic!("legacy permission")),
        Reporting::Off
    );
    config.first_start = true;
    config.abyss_share = false;
    p.configure(&config);
    assert!(p.receiving());
    assert_eq!(p.sync(Some(true), |_| panic!("refused")), Reporting::Off);
    config.notify.enabled = false;
    config.abyss_share = true;
    p.configure(&config);
    assert!(!p.receiving());
    assert_eq!(p.sync(Some(true), |on| on), Reporting::Active);
    config.notify.enabled = true;
    config.notify.abyss.channels.clear();
    p.configure(&config);
    assert!(!p.receiving());
    config
        .notify
        .abyss
        .channels
        .push(crate::notify::Channel::Remote);
    p.configure(&config);
    assert!(p.receiving());
    p.replay = true;
    assert!(!p.receiving());
}

#[test]
fn independent_opt_ins_do_not_reauthorize_on_replay_or_after_revocation() {
    let mut p = Consent::default();
    let mut sent = vec![];
    let mut sync = |p: &mut Consent| {
        p.sync(Some(can_report("jp", 6)), |enabled| {
            sent.push(enabled);
            true
        })
    };
    assert!(!p.receiving());
    p.live = true;
    assert_eq!(sync(&mut p), Reporting::Off);
    p.subscribe = true;
    assert!(p.receiving());
    assert_eq!(sync(&mut p), Reporting::Off);
    p.subscribe = false;
    p.share = true;
    assert!(!p.receiving());
    assert_eq!(sync(&mut p), Reporting::Active);
    assert_eq!(sync(&mut p), Reporting::Active);
    p.replay = true;
    assert_eq!(sync(&mut p), Reporting::Waiting);
    p.share = false;
    p.replay = false;
    assert_eq!(sync(&mut p), Reporting::Off);
    assert_eq!(sent, [true, false]);
}

#[test]
fn old_missing_and_unavailable_cores_fail_closed_without_retrying() {
    let mut p = Consent::default();
    p.share = true;
    p.live = true;
    for support in [None, Some(false)] {
        assert_eq!(
            p.sync(support, |_| panic!("unsupported")),
            Reporting::Unavailable
        );
    }
    let mut calls = vec![];
    for _ in 0..3 {
        assert_eq!(
            p.sync(Some(true), |enabled| {
                calls.push(enabled);
                !enabled
            }),
            Reporting::Unavailable
        );
    }
    assert_eq!(calls, [true, false]);
}

#[tokio::test]
async fn one_reader_recovers_after_handshake_failure_and_cancels_while_connected() {
    let (tx, rx) = mpsc::channel();
    let (sub, prefs) = Subscription::new(tx);
    let calls = Arc::new(AtomicUsize::new(0));
    let opens = calls.clone();
    let task = tokio::spawn(Subscription::run(
        "tw",
        prefs,
        sub.inbox.clone(),
        move || {
            let n = opens.fetch_add(1, Ordering::SeqCst);
            async move {
                if n == 0 {
                    return None;
                }
                let now = Clock::at(crate::notify::unix_now()).ms;
                let text = Message::text(snapshot(now).to_string());
                Some(stream::iter([Ok(text)]).chain(stream::pending()))
            }
        },
    ));
    tokio::task::yield_now().await;
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    let mut consent = Consent::default();
    let mut config = Config::default();
    for _ in 0..4 {
        consent.configure(&config);
        sub.enable(consent.receiving());
    }
    tokio::time::timeout(Duration::from_secs(4), async {
        while rx.try_recv().is_err() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    config.first_start = true;
    consent.configure(&config);
    sub.enable(consent.receiving());
    assert!(rx.try_recv().is_err());
    config.notify.abyss.channels.clear();
    consent.configure(&config);
    sub.enable(consent.receiving());
    assert!(matches!(
        &rx.try_recv().unwrap()[..],
        [Input::Snapshot(None)]
    ));
    drop(sub);
    tokio::time::timeout(Duration::from_secs(1), task)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn withdrawing_and_reopening_discards_a_handshake_that_just_finished() {
    let (tx, rx) = mpsc::channel();
    let (sub, prefs) = Subscription::new(tx);
    let (opens, mut handshakes) = tokio::sync::mpsc::unbounded_channel();
    let task = tokio::spawn(Subscription::run(
        "tw",
        prefs,
        sub.inbox.clone(),
        move || {
            let (resolve, handshake) = tokio::sync::oneshot::channel::<Message>();
            opens.send(resolve).unwrap();
            async move {
                let text = handshake.await.ok()?;
                Some(stream::iter([Ok(text)]).chain(stream::pending()))
            }
        },
    ));
    let now = Clock::at(crate::notify::unix_now()).ms;
    sub.enable(true);
    let first = tokio::time::timeout(Duration::from_secs(1), handshakes.recv())
        .await
        .unwrap()
        .unwrap();
    first
        .send(Message::text(snapshot(now).to_string()))
        .unwrap();
    sub.enable(false);
    sub.enable(true);
    let second = tokio::time::timeout(Duration::from_secs(1), handshakes.recv())
        .await
        .unwrap()
        .unwrap();
    let mut fresh = snapshot(now);
    fresh["revision"] = json!(7);
    second.send(Message::text(fresh.to_string())).unwrap();
    assert!(matches!(
        &rx.try_recv().unwrap()[..],
        [Input::Snapshot(None)]
    ));
    let batch = tokio::time::timeout(Duration::from_secs(1), async {
        loop {
            if let Ok(batch) = rx.try_recv() {
                return batch;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert!(matches!(&batch[..],[Input::Snapshot(Some((s,_)))] if s.revision == 7));
    drop(sub);
    task.await.unwrap();
}

#[tokio::test]
async fn a_dropped_stream_marks_the_last_snapshot_offline_before_retrying() {
    let (tx, rx) = mpsc::channel();
    let (sub, prefs) = Subscription::new(tx);
    sub.enable(true);
    let reader = tokio::spawn(Subscription::run(
        "tw",
        prefs,
        sub.inbox.clone(),
        || async {
            let text = snapshot(Clock::at(crate::notify::unix_now()).ms).to_string();
            Some(stream::iter([Ok(Message::text(text))]))
        },
    ));
    tokio::task::yield_now().await;
    assert!(matches!(
        &rx.try_recv().unwrap()[..],
        [Input::Snapshot(Some(_))]
    ));
    assert!(matches!(&rx.try_recv().unwrap()[..], [Input::Disconnected]));
    drop(sub);
    reader.await.unwrap();
}

#[tokio::test]
async fn japanese_subscription_accepts_only_its_own_frames_and_revokes() {
    let (tx, rx) = mpsc::channel();
    let (sub, prefs) = Subscription::new(tx);
    sub.enable(true);
    let reader = tokio::spawn(Subscription::run(
        "jp",
        prefs,
        sub.inbox.clone(),
        || async {
            let now = Clock::at(crate::notify::unix_now()).ms;
            let mut jp = snapshot(now);
            jp["region"] = json!("JP");
            Some(stream::iter([
                Ok(Message::text(jp.to_string())),
                Ok(Message::text(snapshot(now).to_string())),
            ]))
        },
    ));
    tokio::task::yield_now().await;
    assert!(
        matches!(&rx.try_recv().unwrap()[..], [Input::Snapshot(Some((s, _)))] if s.region == "JP")
    );
    assert!(matches!(&rx.try_recv().unwrap()[..], [Input::Disconnected]));
    sub.enable(false);
    assert!(matches!(
        &rx.try_recv().unwrap()[..],
        [Input::Snapshot(None)]
    ));
    drop(sub);
    reader.await.unwrap();
}

#[tokio::test]
async fn no_subscription_for_an_unknown_region() {
    let (tx, _) = mpsc::channel();
    let (sub, prefs) = Subscription::new(tx);
    sub.enable(true);
    let mut opened = false;
    Subscription::run("unknown", prefs, sub.inbox.clone(), || {
        opened = true;
        async { Some(stream::empty()) }
    })
    .await;
    assert!(!opened);
}

#[test]
fn retry_delay_doubles_then_stays_under_a_minute() {
    for (attempt, seconds) in [1, 2, 4, 8, 16, 32].into_iter().enumerate() {
        let delay = backoff(attempt as u32).as_millis();
        assert!((seconds * 1000..=seconds * 1100).contains(&delay));
    }
    for attempt in [6, 7, 31, u32::MAX] {
        assert!((54_000..=60_000).contains(&backoff(attempt).as_millis()));
    }
}

#[test]
fn a_missed_prediction_cannot_roll_forward_on_a_stale_source() {
    let now = 1_800_000_000_000;
    let mut data = snapshot(now);
    data["source"] = json!("mmd");
    data["confirmed"] = json!(null);
    data["sourceUpdatedAt"] = json!(now - 130_500_000);
    assert!(protocol::decode(Region::Tw, &data.to_string(), now).is_none());
}

#[test]
fn a_failed_revocation_is_never_mistaken_for_an_acknowledgement() {
    let mut p = Consent::default();
    p.live = true;
    p.share = true;
    assert_eq!(p.sync(Some(true), |_| true), Reporting::Active);
    p.share = false;
    assert_eq!(p.sync(Some(true), |_| false), Reporting::Unavailable);
    let mut calls = vec![];
    assert_eq!(
        p.sync(Some(true), |on| {
            calls.push(on);
            true
        }),
        Reporting::Off
    );
    assert_eq!(calls, [false]);
}

#[tokio::test]
async fn failed_replay_start_resumes_receiving_without_a_running_game() {
    let replay = parking_lot::Mutex::new(None);
    let mut consent = Consent::default();
    consent.subscribe = true;
    let (inbox, rx) = mpsc::channel();
    let (sub, prefs) = Subscription::new(inbox.clone());
    let (tx, mut opens) = tokio::sync::mpsc::unbounded_channel();
    let reader = tokio::spawn(Subscription::run("tw", prefs, inbox, move || {
        tx.send(()).unwrap();
        async { Some(stream::pending()) }
    }));
    let mut refresh = || {
        consent.replay = replay.lock().is_some();
        sub.enable(consent.receiving());
    };
    refresh();
    assert!(
        tokio::time::timeout(Duration::from_secs(1), opens.recv())
            .await
            .unwrap()
            .is_some()
    );
    *replay.lock() = Some(());
    refresh();
    assert!(matches!(
        &rx.try_recv().unwrap()[..],
        [Input::Snapshot(None)]
    ));
    crate::dev::recover_replay(&replay, false, &crate::config::Restart::Failed, refresh);
    assert!(
        tokio::time::timeout(Duration::from_secs(1), opens.recv())
            .await
            .unwrap()
            .is_some()
    );
    assert!(!consent.live);
    drop(sub);
    reader.await.unwrap();
}

#[test]
fn a_failed_revocation_finishes_without_any_capture_or_settings_events() {
    let state = Arc::new(parking_lot::Mutex::new(Consent::default()));
    let (tx, rx) = mpsc::channel();
    let calls = Arc::new(AtomicUsize::new(0));
    {
        let mut p = state.lock();
        p.live = true;
        p.share = true;
        assert_eq!(p.sync(Some(true), |on| on), Reporting::Active);
        p.share = false;
        assert_eq!(p.sync(Some(true), |_| false), Reporting::Unavailable);
        let attempts = calls.clone();
        p.retry_revocation(
            &state,
            move || attempts.fetch_add(1, Ordering::SeqCst) > 0,
            move |status| tx.send(status).unwrap(),
        );
    }
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(3)).unwrap(),
        Reporting::Off
    );
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert_eq!(
        state
            .lock()
            .sync(Some(true), |_| panic!("duplicate control")),
        Reporting::Off
    );
}

#[test]
fn pending_disable_cannot_cancel_a_later_acknowledged_grant() {
    let state = Arc::new(parking_lot::Mutex::new(Consent::default()));
    let (tx, rx) = mpsc::channel();
    {
        let mut p = state.lock();
        p.live = true;
        p.share = true;
        assert_eq!(p.sync(Some(true), |on| on), Reporting::Active);
        p.share = false;
        assert_eq!(p.sync(Some(true), |_| false), Reporting::Unavailable);
        p.retry_revocation(
            &state,
            move || {
                tx.send(()).unwrap();
                true
            },
            |_| {},
        );
        assert_eq!(p.sync(Some(true), |on| !on), Reporting::Off);
        p.share = true;
        assert_eq!(p.sync(Some(true), |on| on), Reporting::Active);
    }
    assert_eq!(
        rx.recv_timeout(Duration::from_secs(2)),
        Err(mpsc::RecvTimeoutError::Disconnected)
    );
}

#[tokio::test]
async fn queued_snapshots_age_from_receipt_including_same_revision_clock_updates() {
    let (tx, rx) = mpsc::channel();
    let (sub, prefs) = Subscription::new(tx);
    let now = Clock::at(crate::notify::unix_now());
    let mut first = snapshot(now.ms - 894_000);
    first["serverNowMs"] = json!(now.ms);
    let mut second = first.clone();
    second["serverNowMs"] = json!(now.ms + 1_000);
    sub.enable(true);
    let task = tokio::spawn(Subscription::run(
        "tw",
        prefs,
        sub.inbox.clone(),
        move || {
            let frames = vec![
                Ok(Message::text(first.to_string())),
                Ok(Message::text(second.to_string())),
            ];
            async move { Some(stream::iter(frames).chain(stream::pending())) }
        },
    ));
    let mut state = AbyssState::default();
    for step in [0, 1_000] {
        let batch = tokio::time::timeout(Duration::from_secs(1), async {
            loop {
                if let Ok(batch) = rx.try_recv() {
                    return batch;
                }
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        let delayed = Clock {
            ms: now.ms + 10_000,
            mono: std::time::Instant::now() + Duration::from_secs(10),
        };
        for input in batch {
            assert!(state.apply(Region::Tw, input, delayed).wake);
        }
        let utc = state.time(delayed).0;
        assert!(utc >= now.ms + step + 10_000);
        assert!(
            !state
                .community
                .as_ref()
                .unwrap()
                .1
                .confirmed
                .unwrap()
                .contains(utc)
        );
    }
    drop(sub);
    task.await.unwrap();
}

#[tokio::test]
async fn snapshot_wakes_the_waiting_notice_thread_and_reaches_the_sink_in_under_one_second() {
    use crate::notify::{self, Channel, Device, Notice, Notifier, NotifyConfig, Sink, Undelivered};
    use std::{collections::HashMap, time::Instant};
    struct Probe(mpsc::Sender<Instant>);
    impl Sink for Probe {
        fn channel(&self) -> Channel {
            Channel::App
        }
        fn deliver(
            &self,
            n: &Notice,
            _: &HashMap<String, Device>,
            _: Option<&[String]>,
        ) -> Result<(), Undelivered> {
            assert!(matches!(
                n.subject,
                notify::Subject::Abyss {
                    stage: super::Stage::Open(_),
                    ..
                }
            ));
            self.0.send(Instant::now()).unwrap();
            Ok(())
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let (tx, inbox) = mpsc::channel();
    let (sub, prefs) = Subscription::new(tx);
    let (sink, deliveries) = mpsc::channel();
    let notifier = Notifier::new(
        dir.path().join("notify.json"),
        vec![Box::new(Probe(sink))],
        &Default::default(),
    );
    let (waiting, ready) = tokio::sync::oneshot::channel();
    let worker = tokio::task::spawn_blocking(move || {
        waiting.send(()).unwrap();
        assert!(crate::wait_for_notices(
            &notifier,
            &inbox,
            "tw",
            notify::TICK
        ));
        let now = (notify::unix_now() * 1000.).floor() / 1000.;
        let rules = NotifyConfig::default();
        let plan = notifier.plan_abyss(Region::Tw, None, &rules, now, true);
        assert_eq!(
            notifier.tick_scoped(&plan, &rules, now, false, notify::PlanScope::AbyssOnly),
            1
        );
        let received = notifier
            .store
            .lock()
            .abyss
            .community
            .as_ref()
            .unwrap()
            .0
            .mono;
        deliveries.try_recv().unwrap().duration_since(received)
    });
    ready.await.unwrap();
    sub.enable(true);
    let task = tokio::spawn(Subscription::run(
        "tw",
        prefs,
        sub.inbox.clone(),
        || async {
            let text = snapshot(Clock::at(notify::unix_now()).ms).to_string();
            Some(stream::iter([Ok(Message::text(text))]).chain(stream::pending()))
        },
    ));
    let elapsed = worker.await.unwrap();
    drop(sub);
    task.await.unwrap();
    println!(
        "snapshot receipt to notice sink: {:.3} ms",
        elapsed.as_secs_f64() * 1000.
    );
    assert!(elapsed < Duration::from_secs(1));
}
