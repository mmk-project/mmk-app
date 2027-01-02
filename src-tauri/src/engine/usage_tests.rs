use super::*;
use crate::sysstat::{self, WebViews};
use std::sync::mpsc::channel;
use std::thread;

const TIMEOUT: Duration = Duration::from_secs(4);

fn eventually(mut ready: impl FnMut() -> bool) -> bool {
    let start = Instant::now();
    while start.elapsed() < TIMEOUT {
        if ready() {
            return true;
        }
        thread::sleep(Duration::from_millis(20));
    }
    false
}

#[test]
fn usage_survives_reset() {
    let mut reset = Status::default();
    assert_eq!(
        serde_json::to_value(&reset).unwrap()["usage"],
        serde_json::json!({
            "appCpu": 0.0, "webviewCpu": 0.0, "appMb": 0.0, "webviewMb": 0.0, "webviewProcs": 0
        })
    );
    reset.usage.app_mb = 42.0;
    for state in [State::Waiting, State::Live] {
        reset.state = State::Error;
        reset.error = Some(Msg::text("failed"));
        reset.packets = 9;
        set_warning(&mut reset.warnings, WarnKind::Stalled, Some("15 s".into()));
        let source = Msg::text(format!("{state:?}"));
        reset.reset(state, source.clone());
        assert_eq!(reset.usage.app_mb, 42.0);
        assert_eq!((reset.state, &reset.source), (state, &source));
        assert!(reset.error.is_none() && reset.warnings.is_empty());
        assert_eq!(reset.packets, 0);
    }
}

#[test]
fn usage_only_updates_usage() {
    let mut before = Status {
        state: State::Live,
        packets: 7,
        ..Default::default()
    };
    set_warning(
        &mut before.warnings,
        WarnKind::Recording,
        Some("disk".into()),
    );
    let status = Arc::new(Mutex::new(before.clone()));
    let worker = sysstat::start(status.clone(), WebViews::default()).unwrap();
    let sampled = eventually(|| status.lock().usage.app_mb > 0.0);
    worker.stop();
    assert!(sampled);
    let after = status.lock();
    assert_eq!(after.warnings, before.warnings);
    assert_eq!(after.packets, before.packets);
    assert_eq!(after.state, before.state);
}

/// Run alone with MMK_CORE_DLL and a fresh MMK_STATUS_LOG. No adapter is opened.
#[test]
#[ignore]
fn blocked_usage_allows_shutdown() {
    use tauri::test::{mock_context, noop_assets};
    use wire::event::Kind;

    let root = tempfile::tempdir().unwrap();
    let log = status_log().expect("MMK_STATUS_LOG");
    assert!(!log.exists());
    let dll = PathBuf::from(std::env::var_os("MMK_CORE_DLL").expect("MMK_CORE_DLL"));
    // SAFETY: the matching local test DLL.
    let core = unsafe { Core::load(&dll) }.unwrap();
    let app = tauri::Builder::default()
        .any_thread()
        .build(mock_context(noop_assets()))
        .unwrap();
    app.manage(WebViews::default());
    let store = Store::open(root.path().to_owned(), "tw", 30, Default::default());
    let engine = Engine::new(20.0, store);
    // Keep the inactive reporting host out of the sampler ownership assertion.
    let (notices, _inbox) = channel();
    app.manage(crate::abyss::transport::Host::new(
        "tw",
        notices.clone(),
        Default::default(),
    ));
    app.manage(notices);
    *engine.resume.lock() = Some(wire::Resume {
        zone: Some(42),
        ..Default::default()
    });
    let dir = root.path().join("packets");
    engine.recording.lock().set(Some(Recording {
        dir: dir.clone(),
        keep: Keep::Count(1),
    }));
    engine.status.lock().reset(State::Live, Msg::text("test"));
    engine.status.lock().usage.app_mb = 42.0;
    let ctx = Ctx {
        startup: Default::default(),
        app: app.handle().clone(),
        stop: Default::default(),
        tracker: engine.tracker.clone(),
        store: engine.store.clone(),
        rate_hz: engine.rate_hz.clone(),
        chart_actors: engine.chart_actors.clone(),
        status: engine.status.clone(),
        port: 16000,
        resume: engine.resume.clone(),
        heartbeat: Default::default(),
        recording: engine.recording.clone(),
    };
    let (entered, started) = channel();
    let (release, gate) = channel();
    *sysstat::BEFORE_QUERY.lock() = Some(Box::new(move || {
        entered.send(()).unwrap();
        let _ = gate.recv();
    }));
    let views = app.state::<WebViews>().inner().clone();
    let worker = sysstat::start(engine.status.clone(), views).unwrap();
    let heartbeat = ctx.heartbeat.clone();
    let stop = ctx.stop.clone();
    let (tx, rx) = channel();
    let capture = thread::spawn(move || {
        let mut src = Packets::Live(Recorder::new(ctx.recording.clone()));
        ctx.count(&core, &mut src, &rx, Some("test warning".into()), false);
    });
    *engine.running.lock() = Some((stop, capture));
    started.recv_timeout(TIMEOUT).expect("sampling never began");
    // Require a new beat after the query blocked.
    heartbeat.pause();
    let sent_packets = [(1.0, vec![1, 2]), (2.0, vec![3, 4])];
    for (i, (ts, data)) in sent_packets.iter().enumerate() {
        let raw = wire::RawPacket {
            ts: *ts,
            data: data.clone(),
        };
        let status = wire::Status {
            packets: i as u64 + 1,
            ..Default::default()
        };
        tx.send(wire::Events {
            t: *ts,
            events: vec![
                wire::Event {
                    kind: Some(Kind::RawPacket(raw)),
                },
                wire::Event {
                    kind: Some(Kind::Status(status)),
                },
            ],
            decoded: None,
        })
        .unwrap();
    }
    let status_advanced = eventually(|| engine.status.try_lock().is_some_and(|s| s.packets == 2));
    let heartbeat_advanced = heartbeat.silent_for().is_some();
    let status = engine.status.clone();
    let (done, stopped) = channel();
    let exit = thread::spawn(move || {
        worker.stop();
        engine.shutdown();
        let _ = done.send(());
    });
    let stopped_before_release = stopped.recv_timeout(TIMEOUT).is_ok();
    let world = crate::profile::world(&root.path().join("tw-unknown"));
    let saved_before_release = world.exists();
    if !stopped_before_release {
        drop(release);
        exit.join().unwrap();
        panic!(
            "shutdown waited for sampling, heartbeat={heartbeat_advanced}, status={status_advanced}"
        );
    }
    exit.join().unwrap();
    assert!(heartbeat_advanced && status_advanced);
    assert!(saved_before_release && stopped_before_release);
    let restored = wire::Resume::decode(&std::fs::read(world).unwrap()[..]).unwrap();
    assert_eq!(restored.zone, Some(42));
    let path = std::fs::read_dir(dir)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let mut reader = pcapfile::Reader::new(File::open(path).unwrap()).unwrap();
    let mut recorded_packets = Vec::new();
    while let Some(packet) = reader.next_packet().unwrap() {
        recorded_packets.push(packet);
    }
    assert_eq!(recorded_packets, sent_packets);
    let lines = std::fs::read_to_string(log).unwrap();
    let last: serde_json::Value = serde_json::from_str(lines.lines().last().unwrap()).unwrap();
    assert_eq!(last["packets"], 2);
    assert_eq!(last["warnings"][0]["detail"], "test warning");
    assert_eq!(last["usage"]["appMb"], 42.0);
    release.send(()).unwrap();
    assert!(eventually(|| Arc::strong_count(&status) == 1));
    assert_eq!(status.lock().usage.app_mb, 42.0, "late result after stop");
}
