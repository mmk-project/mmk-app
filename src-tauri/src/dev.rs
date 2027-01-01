//! The "dev" settings page's parts: playing a recording in place of capturing (the `replay_enabled` setting), and a
//! data folder of its own (`MMK_DATA_DIR`). What is a setting has an environment variable too (config.rs).
use crate::msg::Msg;
use crate::restart_capture;
use crate::{App, log};
use parking_lot::Mutex;
use serde::Serialize;
use std::path::PathBuf;
use tauri::State;
use tauri::{AppHandle, Manager};

/// A recording to play in place of capturing, at a speed, for measuring and testing: from
/// `MMK_REPLAY=<file.pcap>[,<speed>]` when starting, or `dev_replay` (which the `replay_enabled` setting allows).
struct Playback {
    path: PathBuf,
    speed: f64,
    startup: Option<tokio::sync::oneshot::Sender<bool>>,
}
static REPLAY: Mutex<Option<Playback>> = Mutex::new(None);

pub(crate) fn take_startup(
    path: &std::path::Path,
    speed: f64,
) -> Option<tokio::sync::oneshot::Sender<bool>> {
    let mut current = REPLAY.lock();
    let requested = current
        .as_mut()
        .filter(|p| p.path == path && p.speed == speed)?;
    requested.startup.take()
}

/// Settings and data of their own for a run started with `MMK_DATA_DIR=<dir>`, so trying things out
/// (replays above all) leaves the real ones alone. Replays need it.
pub(crate) fn dev_data_dir() -> Option<PathBuf> {
    std::env::var_os("MMK_DATA_DIR")
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
}

/// Where settings and data (fights, recordings, log) are kept: one folder, on this PC only
/// (`%LOCALAPPDATA%\net.lightouch.mmk`).
pub(crate) fn data_dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    if let Some(d) = dev_data_dir() {
        return Ok(d);
    }
    app.path().app_local_data_dir()
}

/// Where what can be made again is kept (the game's names and icons): the system's cache
/// folder for MMK, or with a data folder of its own (`MMK_DATA_DIR`), `cache` in that, so such a run shares
/// nothing with the usual one.
pub(crate) fn cache_dir(app: &AppHandle, data_dir: &std::path::Path) -> PathBuf {
    if dev_data_dir().is_some() {
        return data_dir.join("cache");
    }
    app.path()
        .app_cache_dir()
        .unwrap_or_else(|_| data_dir.to_path_buf())
}

pub(crate) fn replay() -> Option<(PathBuf, f64)> {
    REPLAY.lock().as_ref().map(|p| (p.path.clone(), p.speed))
}

/// Play `path` at `speed` times its pace in place of capturing, or capture again (no `path`).
#[tauri::command]
pub(crate) async fn dev_replay(
    app: AppHandle,
    path: Option<String>,
    speed: Option<f64>,
    ticket: crate::commands::Ticket,
) -> Result<crate::commands::CommandReply, Msg> {
    use crate::commands::{CommandKind, command_once};
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<App>();
        let kind = CommandKind::Replay;
        command_once(&state.commands[kind as usize], kind, ticket, |record| {
            let settings = state.settings.lock();
            if settings.iter().any(|log| {
                log.expected.is_some()
                    && log
                        .record
                        .as_ref()
                        .is_some_and(|r| r.restart_kind == "capture" && r.restart == "unknown")
            }) {
                record.rejected = true;
                return;
            }
            let speed = speed.unwrap_or(1.);
            if let Some(p) = &path {
                let allowed = state.config.lock().replay_allowed();
                if !allowed
                    || dev_data_dir().is_none()
                    || ![1., 2., 4., 8., 16.].contains(&speed)
                    || !dev_recordings(app.clone(), app.state())
                        .recordings
                        .iter()
                        .any(|r| &r.path == p)
                {
                    record.rejected = true;
                    return;
                }
            } else if replay().is_none() {
                record.rejected = true;
                return;
            }
            let (tx, rx) = tokio::sync::oneshot::channel();
            let stopping = path.is_none();
            *REPLAY.lock() = path.map(|p| Playback {
                path: PathBuf::from(p),
                speed,
                startup: Some(tx),
            });
            record.applied = true;
            record.restart_kind = if stopping { "live" } else { "replay" }.into();
            // A queued start returns false too. For playback, wait for the recording to
            // open and the tracker to connect, even if another caller runs that turn.
            let result = if stopping {
                // As for a settings restart, wait for a queued adapter probe before
                // waiting for the real device-start acknowledgement.
                state.engine.stop();
                // Subscribe before advancing the generation the game watcher can start.
                let ack = state.engine.observe_start(&state.config.lock());
                state.starter.changed();
                let (probe, launch) = tokio::sync::oneshot::channel();
                let start = crate::capture::start_observed(&app, probe);
                drop(settings);
                match start {
                    Err(_) => crate::config::Restart::Failed,
                    Ok(_) => match launch.blocking_recv() {
                        Ok(false) => crate::config::Restart::NoLaunch,
                        Ok(true) => ack
                            .blocking_recv()
                            .map(Into::into)
                            .unwrap_or(crate::config::Restart::Pending),
                        Err(_) => crate::config::Restart::Pending,
                    },
                }
            } else {
                let start = restart_capture(&app);
                drop(settings);
                match start {
                    Err(_) => crate::config::Restart::Failed,
                    Ok(_) => rx
                        .blocking_recv()
                        .map(Into::into)
                        .unwrap_or(crate::config::Restart::Pending),
                }
            };
            recover_replay(&REPLAY, stopping, &result, || {
                crate::abyss::transport::Host::refresh(&app)
            });
            record.restart = result.status().into();
        })
    })
    .await
    .map_err(Msg::text)
}

pub(crate) fn recover_replay<T>(
    replay: &Mutex<Option<T>>,
    stopping: bool,
    result: &crate::config::Restart,
    refresh: impl FnOnce(),
) {
    if !stopping && matches!(result, crate::config::Restart::Failed) {
        // Release the replay lock before reading the current source again.
        // With no game running there may never be another capture attempt.
        replay.lock().take();
        refresh();
    }
}

/// A recording, for replaying.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub(crate) struct DevRecording {
    name: String,
    path: String,
    bytes: u64,
    /// Last written, Unix seconds.
    modified: f64,
}

/// What can be replayed, and which settings an environment variable holds ([`crate::config::Config::forced`]).
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub(crate) struct DevReplayInfo {
    /// The data folder of its own (`MMK_DATA_DIR`) that replays need; None when started without one.
    data_dir: Option<String>,
    recordings: Vec<DevRecording>,
    /// Settings an environment variable holds (`config::Config::forced`): shown as such, not changeable.
    forced: Vec<crate::config::Forced>,
}

/// What `dev_replay` can play: the recordings in this run's recordings folder, in its data folder's (when
/// recordings are saved elsewhere) and in the usual one (when this run keeps its data elsewhere), newest first.
#[tauri::command]
pub(crate) fn dev_recordings(app: AppHandle, state: State<'_, App>) -> DevReplayInfo {
    let mut dirs = vec![state.captures_dir(), state.default_captures_dir.clone()];
    // The usual one (src/region.rs).
    if let Ok(usual) = app.path().app_local_data_dir().map(|d| d.join("captures")) {
        dirs.push(usual);
    }
    let mut seen = std::collections::HashSet::new();
    dirs.retain(|d| seen.insert(d.clone()));
    let mut recordings: Vec<DevRecording> = dirs
        .iter()
        .filter_map(|d| crate::fs::read_dir("dev recordings", d))
        .flat_map(|dir| dir.flatten())
        .filter(|e| {
            e.path()
                .extension()
                .is_some_and(|x| x.eq_ignore_ascii_case("pcap"))
        })
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let modified = m
                .modified()
                .ok()?
                .duration_since(std::time::UNIX_EPOCH)
                .ok()?
                .as_secs_f64();
            Some(DevRecording {
                name: e.file_name().to_string_lossy().into_owned(),
                path: e.path().display().to_string(),
                bytes: m.len(),
                modified,
            })
        })
        .collect();
    recordings.sort_by(|a, b| b.modified.total_cmp(&a.modified));
    DevReplayInfo {
        data_dir: dev_data_dir().map(|d| d.display().to_string()),
        recordings,
        forced: state.config.lock().forced(),
    }
}

/// `MMK_REPLAY=<file.pcap>[,<speed>]` when starting: play it in place of capturing.
pub(crate) fn replay_from_env() {
    if let Some(v) = std::env::var("MMK_REPLAY").ok().filter(|v| !v.is_empty()) {
        if dev_data_dir().is_some() {
            let (path, speed) = match v.rsplit_once(',') {
                Some((p, s)) => (p, s.trim().parse().unwrap_or(1.0)),
                None => (v.as_str(), 1.0),
            };
            *REPLAY.lock() = Some(Playback {
                path: PathBuf::from(path),
                speed,
                startup: None,
            });
        } else {
            log::warn(format_args!(
                "replay: MMK_REPLAY ignored without MMK_DATA_DIR"
            ));
        }
    }
}
