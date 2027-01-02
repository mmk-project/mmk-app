use super::*;
use crate::notify::{Channel, PlanScope, Store, Undelivered};
use std::time::Duration;

const START: i64 = 1_800_000_000_000;
fn clock(t: i64) -> Clock {
    static ZERO: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    Clock {
        ms: t,
        mono: *ZERO.get_or_init(Instant::now)
            + Duration::from_millis((t - START + 200_000_000) as u64),
    }
}
fn window(t: i64) -> Window {
    Window {
        starts_at: t,
        expires_at: t + 900_000,
    }
}
fn signal(kind: Kind, observed: i64, start: i64, offset: i64) -> AbyssSignal {
    AbyssSignal {
        kind: kind as i32,
        observed_at_ms: observed,
        server_sample_ms: Some(observed + offset),
        starts_at_ms: matches!(
            kind,
            Kind::Window | Kind::Cleared | Kind::Visited | Kind::Entered
        )
        .then_some(start),
        expires_at_ms: (kind == Kind::Window).then_some(start + 900_000),
        ..Default::default()
    }
}
fn snapshot(t: i64) -> Snapshot {
    serde_json::from_value(serde_json::json!({
        "schemaVersion":1, "revision":1, "region":"TW","mode":"ready","serverNowMs":t,
        "confirmed":window(START),"next":window(START+130_500_000),
        "source":"mmk","sourceUpdatedAt":START
    }))
    .unwrap()
}
fn login(s: &mut Store, id: u64) {
    s.abyss.apply(Region::Tw, Input::Identity(id), clock(START));
}
fn rules() -> NotifyConfig {
    let mut cfg = NotifyConfig::default();
    cfg.abyss.channels = Channel::PROVIDED.to_vec();
    cfg
}
fn tick(s: &mut Store, id: &str, now: Clock, cfg: &NotifyConfig) -> usize {
    let plan = plan_abyss(
        Region::Tw,
        &mut s.abyss,
        (!id.is_empty()).then_some(id),
        cfg,
        now,
    );
    let time = now.ms as f64 / 1000.;
    s.due(
        &plan,
        cfg,
        time,
        cfg.quiet.contains(crate::engine::local_minute(time)),
    )
    .len()
}

#[test]
fn rift_view_without_login_never_promotes_a_forecast_or_a_hint() {
    let mut state = AbyssState::default();
    let now = clock(START);
    let view = |s: &AbyssState, at| s.rift("tw", false, &rules(), clock(at)).unwrap();
    assert_eq!(view(&state, START).state, RiftState::Unknown);
    state.observe(signal(Kind::Shortcut, START, START, 0), Origin::Live, now);
    let mut prediction = snapshot(START);
    prediction.source = Source::Mmd;
    prediction.confirmed = None;
    prediction.next = Some(window(START));
    state.merge_snapshot(Region::Tw, prediction, now);
    let rift = view(&state, START + 1);
    assert_eq!(rift.measured, None);
    assert_eq!(rift.next, Some(window(START)));
    assert_eq!(rift.state, RiftState::Forecast);
    assert_eq!(rift.open_until, None);
    let expired = view(&state, START + DURATION);
    assert_eq!(expired.state, RiftState::Expired);
    assert_eq!(expired.next, None);
    assert!(state.rift("jp", false, &rules(), now).is_none());
    assert!(state.rift("other", false, &rules(), now).is_none());
    assert!(state.rift("tw", true, &rules(), now).is_none());
}

#[test]
fn rift_view_tracks_sources_without_changing_dispatch_or_broadcasting_clock_ticks() {
    let now = clock(START);
    let mut state = AbyssState::default();
    let mut remote = snapshot(START + 20_000);
    state.merge_snapshot(Region::Tw, remote.clone(), now);
    let view = |s: &AbyssState, at| s.rift("tw", false, &rules(), clock(at)).unwrap();
    let before = state.clone();
    let rift = view(&state, START);
    assert_eq!(state, before);
    assert_eq!(
        serde_json::to_value(rift).unwrap(),
        serde_json::json!({
            "measured": window(START), "next": window(START + INTERVAL),
            "state": "open", "openUntil": START + DURATION, "nowMs": START + 20_000,
        })
    );
    assert!(!view(&state, START + 10_000).changed_since(&rift));
    let mut disabled = rules();
    disabled.abyss.channels.clear();
    assert_eq!(
        state.rift("tw", false, &disabled, now).unwrap().state,
        RiftState::Unknown
    );
    state.apply(Region::Tw, Input::Disconnected, now);
    assert_eq!(view(&state, START).state, RiftState::Unknown);
    assert_eq!(windows(&state, START).0, Some(window(START)));
    remote.server_now_ms += 1;
    state.merge_snapshot(Region::Tw, remote.clone(), now);
    assert_eq!(view(&state, START).state, RiftState::Open);
    state.observe(
        signal(Kind::Window, START, START, 20_000),
        Origin::Live,
        now,
    );
    assert!(view(&state, START).changed_since(&rift));
    for mode in [Mode::Maintenance, Mode::Unknown] {
        remote.revision += 1;
        remote.mode = mode;
        remote.confirmed = None;
        remote.next = None;
        state.merge_snapshot(Region::Tw, remote.clone(), now);
        assert_eq!(view(&state, START).state, RiftState::Open);
        let mut only_remote = AbyssState::default();
        only_remote.merge_snapshot(Region::Tw, remote.clone(), now);
        let expected = if mode == Mode::Maintenance {
            RiftState::Maintenance
        } else {
            RiftState::Unknown
        };
        assert_eq!(view(&only_remote, START).state, expected);
    }
}

#[test]
fn a_community_clock_behind_the_game_lower_bound_does_not_establish_an_opening() {
    let mut state = AbyssState::default();
    let now = clock(START);
    state.observe(
        signal(Kind::ClockSample, START, START, 60_000),
        Origin::Live,
        now,
    );
    state.apply(Region::Tw, Input::Reset, now);
    state.merge_snapshot(Region::Tw, snapshot(START), now);
    let view = state.rift("tw", false, &rules(), now).unwrap();
    assert_eq!(view.now_ms, START + 60_000);
    assert_ne!(view.state, RiftState::Open);
    assert_eq!(view.open_until, None);
}

#[test]
fn rift_view_honours_clock_uncertainty_and_never_reopens_a_closed_measurement() {
    let mut state = AbyssState::default();
    state.observe(
        signal(Kind::Window, START, START, 0),
        Origin::Live,
        clock(START),
    );
    let view = |s: &AbyssState, at| s.rift("tw", false, &rules(), clock(at)).unwrap();
    let local = view(&state, START + 400_000);
    assert_eq!(local.open_until, Some(START + 810_000));
    assert_ne!(view(&state, START + 810_000).state, RiftState::Open);
    plan_abyss(
        Region::Tw,
        &mut state,
        None,
        &rules(),
        clock(START + DURATION),
    );
    let restored = serde_json::from_value(serde_json::to_value(state).unwrap()).unwrap();
    assert_ne!(view(&restored, START + 100_000).state, RiftState::Open);
    let expired = view(&restored, START + INTERVAL + DURATION);
    assert_eq!(expired.state, RiftState::Expired);
    assert_eq!(expired.next, None);
}

#[test]
fn region_alerts_run_before_login_sync_and_after_reset_and_restart() {
    for id in ["", "1"] {
        let mut s = Store::default();
        let before = clock(START - 300_500);
        let mut forecast = snapshot(before.ms);
        forecast.confirmed = None;
        forecast.next = Some(window(START));
        s.abyss.merge_snapshot(Region::Tw, forecast, before);
        login(&mut s, 1);
        assert_eq!(tick(&mut s, "1", before, &rules()), 0);
        if id.is_empty() {
            s.abyss.apply(Region::Tw, Input::Reset, before);
        }
        assert_eq!(tick(&mut s, id, clock(START - 299_900), &rules()), 1);
        assert_eq!(tick(&mut s, id, clock(START), &rules()), 0);
        let now = clock(START + 300_000);
        let mut data = snapshot(now.ms);
        data.revision = 2;
        s.abyss.merge_snapshot(Region::Tw, data.clone(), now);
        assert_eq!(tick(&mut s, id, now, &rules()), 1);
        assert_eq!(s.log[1].at, seconds(now.ms));
        assert_eq!(s.log[1].channels, Channel::PROVIDED);
        let mut s: Store = serde_json::from_slice(&serde_json::to_vec(&s).unwrap()).unwrap();
        s.abyss.merge_snapshot(Region::Tw, data, now);
        assert_eq!(tick(&mut s, "", now, &rules()), 0);
        login(&mut s, 2);
        assert_eq!(tick(&mut s, "2", now, &rules()), 0);
        assert_eq!(s.log.len(), 2);
    }
}

#[test]
fn jp_rejects_foreign_or_unanchored_predictions_even_at_merge() {
    let now = clock(START);
    let mut state = AbyssState::default();
    let mut data = snapshot(START);
    assert!(!state.merge_snapshot(Region::Jp, data.clone(), now));
    data.region = "JP".into();
    let mut bad = data.clone();
    bad.confirmed = None;
    assert!(!state.merge_snapshot(Region::Jp, bad.clone(), now));
    bad.source = Source::Mmd;
    assert!(!state.merge_snapshot(Region::Jp, bad, now));
    let mut inconsistent = data.clone();
    inconsistent.next = Some(window(START + INTERVAL + 1));
    assert!(!state.merge_snapshot(Region::Jp, inconsistent, now));
    assert!(state.merge_snapshot(Region::Jp, data, now));
    let view = state.sample("jp", false, &rules(), now);
    assert_eq!(view.region, Some("jp"));
    assert_eq!(view.schedule.unwrap().state, RiftState::Open);
    assert!(state.sample("jp", true, &rules(), now).schedule.is_none());
    let future = state
        .rift("jp", false, &rules(), clock(START + INTERVAL))
        .unwrap();
    assert_eq!(future.state, RiftState::Forecast);
    assert_eq!(future.next, Some(window(START + INTERVAL)));
    let expired = state
        .rift("jp", false, &rules(), clock(START + INTERVAL + DURATION))
        .unwrap();
    assert_eq!(expired.state, RiftState::Expired);
    assert!(expired.next.is_none());
}

#[test]
fn jp_preview_before_login_belongs_only_to_jp_and_withdraws_with_the_subscription() {
    let dir = tempfile::tempdir().unwrap();
    let notifier =
        crate::notify::Notifier::new(dir.path().join("notify.json"), vec![], &Default::default());
    let start = START + INTERVAL;
    let now = seconds(start - 360_000);
    let mut data = snapshot(start - 360_000);
    data.region = "JP".into();
    let frame = Input::Snapshot(Some((data, Clock::at(now))));
    assert!(notifier.observe_abyss(Region::Jp, vec![frame], now));
    let plan = notifier.plan_abyss(Region::Jp, None, &rules(), now, true);
    assert_eq!(plan.len(), 1);
    assert_eq!(plan[0].key, format!("abyss:jp:{start}:preview"));
    assert_eq!(plan[0].until - plan[0].at, 300.);
    assert!(
        notifier
            .plan_abyss(Region::Tw, None, &rules(), now, false)
            .is_empty()
    );
    assert!(notifier.observe_abyss(Region::Jp, vec![Input::Snapshot(None)], now));
    assert!(
        notifier
            .plan_abyss(Region::Jp, None, &rules(), now, true)
            .is_empty()
    );
}

#[test]
fn legacy_tw_receipts_and_shared_notifications_survive_jp_and_switching_back() {
    let mut s = Store::default();
    let now = clock(START);
    let sec = seconds(START);
    let cfg = rules();
    let daily = Planned {
        key: "daily".into(),
        at: sec,
        until: sec + 600.,
        character: String::new(),
        subject: Subject::Daily {
            left: 1,
            reset: sec + 600.,
        },
    };
    assert_eq!(s.due(&[daily], &cfg, sec, false).len(), 1);
    s.abyss
        .observe(signal(Kind::Window, START, START, 0), Origin::Live, now);
    assert_eq!(tick(&mut s, "", now, &cfg), 1);
    s.delivered(2, Channel::Push, Err(Undelivered::whole("offline")), sec);
    let mut old = serde_json::to_value(s).unwrap();
    old.as_object_mut().unwrap().remove("abyssJp");
    old["log"][1]["subject"]
        .as_object_mut()
        .unwrap()
        .remove("region");
    let mut s: Store = serde_json::from_value(old).unwrap();
    let list = |s: &Store, region| {
        s.list(region, &[], sec, Language::ZhTw)
            .items
            .into_iter()
            .map(|n| n.id)
            .collect::<Vec<_>>()
    };
    assert_eq!(list(&s, Some(Region::Tw)), [2, 1]);
    assert_eq!(list(&s, Some(Region::Jp)), [1]);
    assert_eq!(list(&s, None), [1]);
    assert_eq!(
        s.rift_sample(Region::Jp, false, &cfg, now)
            .schedule
            .unwrap()
            .state,
        RiftState::Unknown
    );
    s.abyss_jp
        .observe(signal(Kind::Window, START, START, 0), Origin::Live, now);
    let jp = plan_abyss(Region::Jp, &mut s.abyss_jp, None, &cfg, now);
    assert_eq!(s.due(&jp, &cfg, sec, false).len(), 1);
    assert!(
        s.retries_due(sec + 60., PlanScope::Full)
            .attempts
            .is_empty()
    );
    assert!(s.sent.contains_key(&format!("abyss:tw:{START}:open")));
    assert!(s.sent.contains_key(&format!("abyss:jp:{START}:open")));
    let mut s: Store = serde_json::from_value(serde_json::to_value(s).unwrap()).unwrap();
    assert_eq!(tick(&mut s, "", now, &cfg), 0);
    let jp = plan_abyss(Region::Jp, &mut s.abyss_jp, None, &cfg, now);
    assert!(s.due(&jp, &cfg, sec, false).is_empty());
    assert_eq!(list(&s, Some(Region::Tw)), [2, 1]);
    assert_eq!(list(&s, Some(Region::Jp)), [3, 1]);
}

#[test]
fn first_expired_snapshot_cannot_be_reopened() {
    let mut s = Store::default();
    let now = clock(START + 300_000);
    let late = clock(START + 900_000);
    s.abyss.merge_snapshot(Region::Tw, snapshot(late.ms), late);
    assert_eq!(tick(&mut s, "1", late, &rules()), 0);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
}

#[test]
fn equivalent_live_sequences_send_once_across_map_and_character_changes() {
    for (n, offset) in [(1, 1400), (7, 6500), (7, 48550)] {
        let mut s = Store::default();
        login(&mut s, 1);
        let mut count = 0;
        for (kind, reps, ms) in [
            (Kind::Window, if n == 1 { 0 } else { 1 }, 1000),
            (Kind::Announcement, 4, 60000),
            (Kind::Window, if n == 1 { 1 } else { 6 }, 820000),
            (Kind::Entered, if n == 1 { 1 } else { 4 }, 855000),
        ] {
            for i in 0..reps {
                let now = clock(START + ms + i - offset);
                let mut event = signal(kind, now.ms, START, offset);
                if n == 1 {
                    event.server_sample_ms = None;
                }
                s.abyss.observe(event, Origin::Live, now);
                count += tick(&mut s, "1", now, &rules());
            }
        }
        assert_eq!(count, 1);
        assert!(matches!(
            s.log[0].subject,
            Subject::Abyss {
                stage: Stage::Open(_),
                ..
            }
        ));
        let mut s: Store = serde_json::from_slice(&serde_json::to_vec(&s).unwrap()).unwrap();
        login(&mut s, 2);
        assert_eq!(tick(&mut s, "2", clock(START + 856000), &rules()), 0);
    }
}

#[test]
fn fields_and_snapshot_race_keep_the_original_id_and_only_retry_missing_channels() {
    let mut s = Store::default();
    login(&mut s, 1);
    let now = clock(START + 60_000);
    s.abyss
        .observe(signal(Kind::Shortcut, now.ms, START, 0), Origin::Live, now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 1);
    let id = s.log[0].id;
    let sec = now.ms as f64 / 1000.;
    assert_eq!(s.log[0].until, sec + 60.);
    s.delivered(id, Channel::Push, Err(Undelivered::whole("offline")), sec);
    assert_eq!(tick(&mut s, "1", clock(now.ms + 10_000), &rules()), 0);
    let now = clock(now.ms + 20_000);
    s.abyss.merge_snapshot(Region::Tw, snapshot(now.ms), now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    s.abyss.observe(
        signal(Kind::Window, now.ms, START + 1000, 0),
        Origin::Live,
        now,
    );
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    let attempts = s.retries_due(sec + 60., PlanScope::Full).attempts;
    assert_eq!(attempts.len(), 1);
    assert_eq!(attempts[0].notice.id, id);
    assert_eq!(attempts[0].channel, Channel::Push);
    assert_eq!(attempts[0].notice.until, sec + 841.);
    assert!(
        s.retries_due(sec + 841., PlanScope::Full)
            .attempts
            .is_empty()
    );
}

#[test]
fn previews_are_separate_persistent_and_never_prove_an_opening() {
    for (lead, total) in [(0, 1), (5, 2)] {
        let mut s = Store::default();
        let mut cfg = rules();
        cfg.abyss.lead_mins = lead;
        let next = START + 130_500_000;
        s.abyss.observe(
            signal(Kind::Window, START, START, 0),
            Origin::Live,
            clock(START),
        );
        assert_eq!(tick(&mut s, "", clock(next - 300001), &cfg), 0);
        tick(&mut s, "", clock(next - 300000), &cfg);
        assert_eq!(tick(&mut s, "", clock(next), &cfg), 0);
        let mut s: Store = serde_json::from_slice(&serde_json::to_vec(&s).unwrap()).unwrap();
        s.abyss.observe(
            signal(Kind::Window, next + 1200, next + 1200, 0),
            Origin::Live,
            clock(next + 1200),
        );
        assert_eq!(tick(&mut s, "", clock(next + 1200), &cfg), 1);
        assert_eq!(s.log.len(), total);
        let after = next + 900_000;
        s.abyss.observe(
            signal(Kind::Window, after + 1200, after + 1200, 0),
            Origin::Live,
            clock(after + 1200),
        );
        assert_eq!(tick(&mut s, "", clock(after + 1200), &cfg), 1);
    }
}

#[test]
fn stale_hints_and_replay_do_not_alert_but_a_snapshot_after_reset_does() {
    let mut s = Store::default();
    login(&mut s, 1);
    let now = clock(START + 120000);
    s.abyss.observe(
        signal(Kind::Announcement, START, START, 0),
        Origin::Live,
        now,
    );
    s.abyss
        .observe(signal(Kind::Window, now.ms, START, 0), Origin::Replay, now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    s.abyss.apply(Region::Tw, Input::Reset, now);
    s.abyss.merge_snapshot(Region::Tw, snapshot(now.ms), now);
    assert_eq!(tick(&mut s, "", now, &rules()), 1);
    s.abyss.clear_snapshot();
    login(&mut s, 1);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
}

#[test]
fn progress_before_identity_only_blocks_the_matching_character_and_window() {
    for kind in [Kind::Visited, Kind::Cleared, Kind::Entered] {
        let mut s = Store::default();
        let now = clock(START + 50_000);
        s.abyss
            .observe(signal(kind, now.ms, START, 0), Origin::Live, now);
        login(&mut s, 1);
        s.abyss.merge_snapshot(Region::Tw, snapshot(now.ms), now);
        assert_eq!(tick(&mut s, "1", now, &rules()), 0);
        login(&mut s, 2);
        assert_eq!(tick(&mut s, "2", now, &rules()), 1);
    }
}

#[test]
fn game_time_trumps_host_time_and_rollback_cannot_reopen_an_expired_window() {
    let mut s = Store::default();
    login(&mut s, 1);
    let now = clock(START + 851_450);
    s.abyss.observe(
        signal(Kind::Window, now.ms, START, 48_550),
        Origin::Live,
        now,
    );
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    assert_eq!(tick(&mut s, "1", Clock { ms: START, ..now }, &rules()), 0);
}

#[test]
fn signed_out_rift_opening_crosses_midnight_with_global_quiet_hours() {
    let local = i64::from(crate::engine::local_minute(seconds(START)));
    let start = START + (1435 - local) * 60_000;
    let now = clock(start + 5 * 60_000);
    for quiet in [false, true] {
        let mut s = Store::default();
        let mut cfg = NotifyConfig::default();
        cfg.quiet.on = quiet;
        cfg.quiet.from = 23 * 60;
        cfg.quiet.to = 60;
        s.abyss
            .observe(signal(Kind::Window, now.ms, start, 0), Origin::Live, now);
        assert_eq!(tick(&mut s, "", now, &cfg), 1);
        assert_eq!(s.log[0].quiet, quiet);
        assert_eq!(tick(&mut s, "", clock(now.ms + 1000), &cfg), 0);
    }
}

#[test]
fn tracker_discards_replay_and_keeps_live_windows_after_disconnect() {
    use crate::tracker::{News, Tracker, apply_at};
    use mmk_proto::wire::{self, event::Kind as Event};
    let batch = |events: Vec<Event>| wire::Events {
        events: events
            .into_iter()
            .map(|kind| wire::Event { kind: Some(kind) })
            .collect(),
        ..Default::default()
    };
    let first = batch(vec![
        Event::Abyss(signal(Kind::Visited, START, START, 0)),
        Event::Records(Default::default()),
        Event::SelfIdentity(wire::SelfIdentity {
            character_id: 3,
            ..Default::default()
        }),
        Event::Abyss(signal(Kind::Window, START, START, 0)),
    ]);
    let tracker = parking_lot::Mutex::new(Tracker::new(30.));
    let mut news = News::default();
    let mut s = Store::default();
    assert!(
        apply_at(&tracker, [first.clone()], &mut news, None, |_| false)
            .abyss
            .is_empty()
    );
    let inputs = apply_at(&tracker, [first], &mut news, Some(seconds(START)), |_| {
        false
    })
    .abyss;
    let now = clock(START);
    for input in inputs {
        s.abyss.apply(Region::Tw, input, now);
    }
    assert_eq!(tick(&mut s, "3", now, &rules()), 0);
    let next = batch(vec![
        Event::SelfIdentity(wire::SelfIdentity {
            character_id: 4,
            ..Default::default()
        }),
        Event::Records(Default::default()),
    ]);
    for stop in [
        Event::CoreReset(Default::default()),
        Event::Status(Default::default()),
        Event::CaptureEnded(Default::default()),
    ] {
        let mut s = s.clone();
        for input in apply_at(
            &tracker,
            [next.clone(), batch(vec![stop])],
            &mut news,
            Some(seconds(START)),
            |_| false,
        )
        .abyss
        {
            s.abyss.apply(Region::Tw, input, now);
        }
        assert_eq!(tick(&mut s, "", now, &rules()), 1);
    }
    for input in apply_at(&tracker, [next], &mut news, Some(seconds(START)), |_| false).abyss {
        s.abyss.apply(Region::Tw, input, now);
    }
    assert_eq!(tick(&mut s, "4", now, &rules()), 1);
}

#[test]
fn forecast_alias_and_first_hint_merge_even_when_the_window_opens_early() {
    let mut s = Store::default();
    login(&mut s, 1);
    let mut forecast = snapshot(START - 360_000);
    forecast.confirmed = None;
    forecast.next = Some(window(START));
    s.abyss
        .merge_snapshot(Region::Tw, forecast, clock(START - 360_000));
    tick(&mut s, "1", clock(START - 360_000), &rules());
    assert_eq!(tick(&mut s, "1", clock(START - 300_000), &rules()), 1);
    let early = START - 30_000;
    let now = clock(early + 1_000);
    s.abyss.observe(
        signal(Kind::Announcement, now.ms, early, 0),
        Origin::Live,
        now,
    );
    assert_eq!(tick(&mut s, "1", now, &rules()), 1);
    let id = s.log.last().unwrap().id;
    s.abyss
        .observe(signal(Kind::Window, now.ms, early, 0), Origin::Live, now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    assert!(matches!(
        s.log.last().unwrap().subject,
        Subject::Abyss {
            stage: Stage::Open(_),
            ..
        }
    ));
    assert_eq!(s.log.last().unwrap().id, id);
}

#[test]
fn offline_hints_arrive_immediately_and_upgrade_without_ringing_again() {
    let mut s = Store::default();
    let now = clock(START);
    s.abyss.observe(
        signal(Kind::Announcement, START, START, 0),
        Origin::Live,
        now,
    );
    assert_eq!(tick(&mut s, "", now, &rules()), 1);
    login(&mut s, 1);
    assert_eq!(tick(&mut s, "1", clock(START + 10_000), &rules()), 0);
    let later = clock(START + 120_000);
    s.abyss.observe(
        signal(Kind::Shortcut, later.ms, START, 0),
        Origin::Live,
        later,
    );
    assert_eq!(tick(&mut s, "1", later, &rules()), 0);
    s.abyss.observe(
        signal(Kind::Window, later.ms, START, 0),
        Origin::Live,
        later,
    );
    assert_eq!(tick(&mut s, "1", later, &rules()), 0);
    assert_eq!(s.log.len(), 1);
}

#[test]
fn expired_timing_evidence_never_triggers_a_last_second_retry() {
    let mut s = Store::default();
    login(&mut s, 1);
    let now = clock(START + 810_000);
    s.abyss.observe(
        signal(Kind::Window, now.ms, START, 48_550),
        Origin::Live,
        now,
    );
    assert_eq!(tick(&mut s, "1", now, &rules()), 1);
    let sec = seconds(now.ms);
    s.delivered(1, Channel::Push, Err(Undelivered::whole("offline")), sec);
    let mut s: Store = serde_json::from_slice(&serde_json::to_vec(&s).unwrap()).unwrap();
    login(&mut s, 1);
    tick(&mut s, "1", clock(now.ms + 60_000), &rules());
    assert!(
        s.retries_due(sec + 60., PlanScope::Full)
            .attempts
            .is_empty()
    );
}

#[test]
fn later_progress_or_disabled_channels_do_not_prevent_a_bell_upgrade() {
    let mut s = Store::default();
    login(&mut s, 1);
    let now = clock(START + 60_000);
    s.abyss.observe(
        signal(Kind::Announcement, now.ms, START, 0),
        Origin::Live,
        now,
    );
    assert_eq!(tick(&mut s, "1", now, &rules()), 1);
    s.abyss
        .observe(signal(Kind::Entered, now.ms, START, 0), Origin::Live, now);
    s.abyss
        .observe(signal(Kind::Window, now.ms, START, 0), Origin::Live, now);
    let mut disabled = rules();
    disabled.enabled = false;
    assert_eq!(tick(&mut s, "1", now, &disabled), 0);
    assert!(matches!(
        s.log[0].subject,
        Subject::Abyss {
            stage: Stage::Open(_),
            ..
        }
    ));
}

#[test]
fn corrected_server_window_reuses_the_sent_id_and_ignores_stale_revisions() {
    let mut s = Store::default();
    login(&mut s, 1);
    let now = clock(START + 180_000);
    let one = snapshot(now.ms);
    s.abyss.merge_snapshot(Region::Tw, one.clone(), now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 1);
    let mut two = one.clone();
    two.revision = 2;
    two.confirmed = Some(window(START + 90_000));
    s.abyss.merge_snapshot(Region::Tw, two, now);
    s.abyss.merge_snapshot(Region::Tw, one, now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    assert_eq!(s.log[0].until, seconds(START + 990_000));
}

#[test]
fn stale_and_untrusted_snapshots_cannot_start_or_roll_forward_another_cycle() {
    let mut s = Store::default();
    login(&mut s, 1);
    let now = clock(START);
    let mut data = snapshot(now.ms);
    data.region = "JP".into();
    s.abyss.merge_snapshot(Region::Tw, data, now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    let mut data = snapshot(now.ms);
    data.source = Source::Mmd;
    s.abyss.merge_snapshot(Region::Tw, data, now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    let mut data = snapshot(now.ms);
    data.mode = Mode::Maintenance;
    s.abyss.merge_snapshot(Region::Tw, data, now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    s.abyss
        .observe(signal(Kind::Window, now.ms, START, 0), Origin::Live, now);
    let much_later = clock(START + 260_700_000);
    assert!(plan_abyss(Region::Tw, &mut s.abyss, Some("1"), &rules(), much_later).is_empty());
}

#[test]
fn first_hint_without_a_sample_can_precede_the_corrected_start_on_the_host_clock() {
    let mut s = Store::default();
    login(&mut s, 1);
    let first = clock(START - 30_000);
    let mut hint = signal(Kind::Announcement, first.ms, START, 0);
    hint.server_sample_ms = None;
    s.abyss.observe(hint, Origin::Live, first);
    assert_eq!(tick(&mut s, "1", first, &rules()), 1);
    let now = clock(START + 30_000);
    s.abyss.observe(
        signal(Kind::Window, now.ms, START, 48_550),
        Origin::Live,
        now,
    );
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    assert!(matches!(
        s.log[0].subject,
        Subject::Abyss {
            stage: Stage::Open(_),
            ..
        }
    ));
}

#[test]
fn a_rolled_back_clock_cannot_reactivate_a_cached_window_after_receipt_cleanup() {
    let mut s = Store::default();
    let now = clock(START);
    s.abyss
        .observe(signal(Kind::Window, START, START, 0), Origin::Live, now);
    assert_eq!(tick(&mut s, "1", clock(START + 5_000_000), &rules()), 0);
    let mut s: Store = serde_json::from_slice(&serde_json::to_vec(&s).unwrap()).unwrap();
    s.since = seconds(START - 60_000);
    login(&mut s, 1);
    assert_eq!(tick(&mut s, "1", clock(START + 60_000), &rules()), 0);
}

#[test]
fn preview_must_be_armed_and_retries_end_when_the_window_starts() {
    let mut s = Store::default();
    login(&mut s, 1);
    let mut data = snapshot(START - 300_500);
    data.confirmed = None;
    data.next = Some(window(START));
    data.source = Source::Mmd;
    let mut late = s.clone();
    late.abyss
        .merge_snapshot(Region::Tw, data.clone(), clock(START - 300_500));
    assert_eq!(tick(&mut late, "1", clock(START - 299_900), &rules()), 0);
    s.abyss
        .merge_snapshot(Region::Tw, data, clock(START - 300_500));
    assert_eq!(tick(&mut s, "1", clock(START - 300_500), &rules()), 0);
    assert_eq!(tick(&mut s, "1", clock(START - 299_900), &rules()), 1);
    s.delivered(
        1,
        Channel::Push,
        Err(Undelivered::whole("offline")),
        seconds(START - 299_900),
    );
    assert_eq!(tick(&mut s, "1", clock(START), &rules()), 0);
    assert!(
        s.retries_due(seconds(START), PlanScope::Full)
            .attempts
            .is_empty()
    );
}

#[test]
fn clock_sample_expires_and_does_not_license_a_late_alert() {
    let mut s = Store::default();
    let now = clock(START);
    s.abyss
        .observe(signal(Kind::Window, START, START, 0), Origin::Live, now);
    login(&mut s, 1);
    assert_eq!(tick(&mut s, "1", clock(START + 870_000), &rules()), 0);
    let sample = clock(START + 871_000);
    s.abyss.observe(
        signal(Kind::ClockSample, sample.ms, START, 0),
        Origin::Live,
        sample,
    );
    assert_eq!(tick(&mut s, "1", sample, &rules()), 1);
}

#[test]
fn unknown_identity_does_not_suppress_a_hint_or_confirmed_opening() {
    for kind in [Kind::Announcement, Kind::Shortcut, Kind::Window] {
        let mut s = Store::default();
        let now = clock(START);
        for signal_kind in [Kind::Entered, kind] {
            s.abyss
                .observe(signal(signal_kind, START, START, 0), Origin::Live, now);
        }
        assert_eq!(tick(&mut s, "", now, &rules()), 1);
        if kind != Kind::Window {
            assert_eq!(
                s.log[0].shown(Language::ZhTw).body,
                "偵測到通往深淵的黑色坑洞訊號，可能已經開放。"
            );
        }
    }
}

#[test]
fn localized_rift_times_include_closing_and_old_hints_share_one_message() {
    let local = i64::from(crate::engine::local_minute(seconds(START)));
    let at = |minute| window(START + (minute - local) * 60_000);
    assert_eq!(
        Stage::Preview(at(267)).words(Language::ZhTw).1,
        "時段：04:27 ~ 04:42"
    );
    assert_eq!(
        Stage::Open(at(267)).words(Language::ZhTw).1,
        "通往深淵的黑色坑洞已開放，時段：04:27 ~ 04:42"
    );
    assert_eq!(
        Stage::Hint.words(Language::ZhTw),
        (
            "通往深淵的黑色坑洞提醒".into(),
            "偵測到通往深淵的黑色坑洞訊號，可能已經開放。".into()
        )
    );
    let old = |key| serde_json::from_value::<Stage>(serde_json::json!(key)).unwrap();
    for lang in [Language::ZhTw, Language::Ja, Language::En] {
        let w = at(1435);
        let preview = Stage::Preview(w).words(lang).1;
        let open = Stage::Open(w).words(lang).1;
        assert!(preview.contains("23:55") && preview.contains("00:10"));
        assert!(open.contains("23:55") && open.contains("00:10"));
        assert_eq!(old("shortcut").words(lang), old("announcement").words(lang));
    }
}

#[test]
fn a_previous_entry_survives_restart_for_its_owner_but_not_another_character() {
    let mut s = Store::default();
    login(&mut s, 1);
    let now = clock(START + 30_000);
    for kind in [Kind::Entered, Kind::Window] {
        s.abyss
            .observe(signal(kind, now.ms, START, 0), Origin::Live, now);
    }
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    let mut s: Store = serde_json::from_slice(&serde_json::to_vec(&s).unwrap()).unwrap();
    login(&mut s, 1);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    login(&mut s, 2);
    assert_eq!(tick(&mut s, "2", now, &rules()), 1);
}

#[test]
fn a_first_measurement_after_utc_correction_is_due_even_if_since_is_in_the_future() {
    let mut s = Store::default();
    login(&mut s, 1);
    let now = clock(START);
    s.since = seconds(START + 10_000);
    s.abyss
        .observe(signal(Kind::Window, START, START, 0), Origin::Live, now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 1);
}

#[test]
fn ordered_batch_keeps_confirmed_progress_across_reset_and_character_change() {
    for boundary in [Input::Reset, Input::Identity(2)] {
        let mut s = Store::default();
        login(&mut s, 1);
        let now = clock(START + 30_000);
        for input in [
            Input::Signal(signal(Kind::Visited, now.ms, START, 0), Origin::Live),
            Input::Signal(signal(Kind::Window, now.ms, START, 0), Origin::Live),
            boundary,
        ] {
            s.abyss.apply(Region::Tw, input, now);
        }
        let mut saved: Store = serde_json::from_slice(&serde_json::to_vec(&s).unwrap()).unwrap();
        login(&mut saved, 1);
        assert_eq!(tick(&mut saved, "1", now, &rules()), 0);
        login(&mut saved, 2);
        assert_eq!(tick(&mut saved, "2", now, &rules()), 1);
    }
}

#[test]
fn earlier_opening_and_host_lag_merge_the_preview_and_shortcut_receipts() {
    check_early_opening(false);
}

#[test]
fn calibrated_announcement_between_shortcut_and_measurement_keeps_the_same_receipt() {
    check_early_opening(true);
}

fn check_early_opening(announcement: bool) {
    let mut s = Store::default();
    login(&mut s, 1);
    let mut data = snapshot(START - 300_000);
    data.confirmed = None;
    data.next = Some(window(START));
    s.abyss
        .merge_snapshot(Region::Tw, data, clock(START - 300_000));
    assert_eq!(tick(&mut s, "1", clock(START - 300_000), &rules()), 1);
    let actual = START - 30_000;
    let hint = clock(actual + 1_000 - 48_550);
    let mut shortcut = signal(Kind::Shortcut, hint.ms, actual, 0);
    shortcut.server_sample_ms = None;
    s.abyss.observe(shortcut, Origin::Live, hint);
    assert_eq!(tick(&mut s, "1", hint, &rules()), 1);
    let id = s.log[1].id;
    let mut now = hint;
    if announcement {
        now = clock(hint.ms + 40_000);
        s.abyss.observe(
            signal(Kind::Announcement, now.ms, actual, 48_550),
            Origin::Live,
            now,
        );
        assert_eq!(tick(&mut s, "1", now, &rules()), 0);
        assert_eq!(s.log.len(), 2);
    }
    let now = clock(now.ms + 10_000);
    s.abyss.observe(
        signal(Kind::Window, now.ms, actual, 48_550),
        Origin::Live,
        now,
    );
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    assert_eq!(s.log[1].id, id);
    assert_eq!(
        s.log[1].subject,
        Subject::Abyss {
            region: Region::Tw,
            stage: Stage::Open(window(actual))
        }
    );
    assert!(
        s.abyss
            .slots
            .iter()
            .any(|slot| slot.preview == Some(s.log[0].id) && slot.notice == Some(id))
    );
}

#[test]
fn expired_game_sample_keeps_the_monotonic_lower_bound_after_a_wall_clock_rollback() {
    let mut s = Store::default();
    let now = clock(START);
    s.abyss
        .observe(signal(Kind::Window, START, START, 0), Origin::Live, now);
    let rolled_back = |ms| Clock {
        ms: START + ms - 500_000,
        ..clock(START + ms)
    };
    for step in [301_000, 601_000, 801_000] {
        plan_abyss(Region::Tw, &mut s.abyss, None, &rules(), rolled_back(step));
    }
    let mut later_sample = s.clone();
    login(&mut s, 1);
    assert_eq!(tick(&mut s, "1", rolled_back(901_000), &rules()), 0);
    // A replacement sample repeating the rolled-back wall time cannot
    // lower the existing bound, even though its offset appears small.
    let later = rolled_back(901_000);
    later_sample.abyss.observe(
        signal(Kind::ClockSample, later.ms, START, 0),
        Origin::Live,
        later,
    );
    login(&mut later_sample, 1);
    assert_eq!(tick(&mut later_sample, "1", later, &rules()), 0);
}

#[test]
fn expired_forecast_does_not_close_a_later_confirmed_window() {
    let mut s = Store::default();
    login(&mut s, 1);
    let mut data = snapshot(START - 300_000);
    data.confirmed = None;
    data.next = Some(window(START));
    s.abyss
        .merge_snapshot(Region::Tw, data, clock(START - 300_000));
    assert_eq!(tick(&mut s, "1", clock(START - 300_000), &rules()), 1);
    let now = clock(START + 905_000);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
    let start = START + 30_000;
    s.abyss
        .observe(signal(Kind::Window, now.ms, start, 0), Origin::Live, now);
    assert_eq!(tick(&mut s, "1", now, &rules()), 1);
    assert_eq!(s.log[1].until, seconds(START + 930_000));
    assert!(
        s.abyss
            .slots
            .iter()
            .any(|slot| slot.preview == Some(1) && slot.notice == Some(2))
    );
    assert_eq!(tick(&mut s, "1", clock(START + 930_000), &rules()), 0);
    assert_eq!(tick(&mut s, "1", now, &rules()), 0);
}
