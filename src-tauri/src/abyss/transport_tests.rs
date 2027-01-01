use super::{AbyssState, Clock, Input, Source, protocol, transport::*};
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
    for key in ["abyssSubscribe", "abyssShare"] {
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
            json!({"abyssSubscribe": true, "abyssShare": true})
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
    assert_eq!(saved["abyssSubscribe"], true);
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
fn validates_complete_snapshots_before_accepting_a_revision() {
    let now = 1_800_000_000_000;
    let valid = snapshot(now);
    assert!(protocol::decode(&valid.to_string(), now).is_some());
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
            protocol::decode(&invalid.to_string(), now).is_none(),
            "{key}"
        );
    }
    let mut future = valid.clone();
    future["source"] = json!("mmd");
    future["confirmed"] = json!(null);
    assert_eq!(
        protocol::decode(&future.to_string(), now).unwrap().source,
        Source::Mmd
    );
    future.as_object_mut().unwrap().remove("confirmed");
    assert!(protocol::decode(&future.to_string(), now).is_none());
    assert!(protocol::decode(&format!("{valid}{}", " ".repeat(65536)), now).is_none());
    let mut stale = valid.clone();
    stale["serverNowMs"] = json!(now + 131399000);
    assert!(protocol::decode(&stale.to_string(), now + 131399000).is_none());
    let empty = json!({"schemaVersion":1,"region":"TW","revision":0,"serverNowMs":now,"mode":"unknown","confirmed":null,"next":null,"source":"none","sourceUpdatedAt":null});
    assert!(protocol::decode(&empty.to_string(), now).is_some());
}

#[test]
fn skipped_revisions_replace_all_fields_and_equal_only_refreshes_the_clock() {
    let now = 1_800_000_000_000;
    let mut state = AbyssState::default();
    let one = protocol::decode(&snapshot(now).to_string(), now).unwrap();
    let mut two = one.clone();
    two.revision += 5;
    two.confirmed = None;
    two.source = Source::Mmd;
    let at = Clock::at(now as f64 / 1000.);
    assert!(state.apply(Input::Snapshot(Some(one.clone())), at).wake);
    assert!(state.apply(Input::Snapshot(Some(two.clone())), at).wake);
    assert!(!state.apply(Input::Snapshot(Some(one.clone())), at).wake);
    assert_eq!(state.community.as_ref().unwrap().1, two);
    let mut same = one;
    same.revision = two.revision;
    same.server_now_ms += 1000;
    two.server_now_ms += 1000;
    state.merge_snapshot(same, Clock::at(now as f64 / 1000. + 1.));
    assert_eq!(state.community.as_ref().unwrap().1, two);
    assert!(state.apply(Input::Snapshot(None), at).wake);
    assert!(state.community.is_none());
}

#[test]
fn independent_opt_ins_do_not_reauthorize_on_replay_or_after_revocation() {
    let mut p = Consent::default();
    let mut sent = vec![];
    let mut sync = |p: &mut Consent| {
        p.sync(Some(true), |enabled| {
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
    for _ in 0..4 {
        sub.enable(true);
    }
    tokio::time::timeout(Duration::from_secs(4), async {
        while rx.try_recv().is_err() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    sub.enable(false);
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
    assert!(matches!(&batch[..],[Input::Snapshot(Some(s))] if s.revision == 7));
    drop(sub);
    task.await.unwrap();
}

#[tokio::test]
async fn no_subscription_for_a_different_region() {
    let (tx, _) = mpsc::channel();
    let (sub, prefs) = Subscription::new(tx);
    sub.enable(true);
    let mut opened = false;
    Subscription::run("jp", prefs, sub.inbox.clone(), || {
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
    assert!(protocol::decode(&data.to_string(), now).is_none());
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
