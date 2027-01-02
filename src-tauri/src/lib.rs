mod abyss;
mod character;
mod chat;
mod commands;
mod config;
mod core_dl;
mod debugging;
mod dev;
// The raw material of the e2e test data, from saved fights (a test, run by hand: e2e_fixtures.rs).
#[cfg(all(test, feature = "fixture-gen"))]
mod e2e_fixtures;
mod engine;
#[cfg(test)]
mod fixture_shape;
mod fs;
mod game;
mod gamewin;
mod history;
mod log;
mod map;
mod mmk_core;
mod msg;
mod notify;
mod notify_native;
mod overlay;
mod pcap;
mod places;
mod profile;
mod progress;
mod push;
mod rebuild;
mod region;
mod replay;
mod rules;
mod starter;
mod starts;
mod sysstat;
mod tailscale;
mod texts;
mod tracker;
mod tracking;
mod tray;
#[cfg(test)]
mod types_ts;
mod update;
mod watchdog;
mod web;

use crate::msg::Msg;
use engine::{Engine, Source, Status};
use mmk_meter::view;
use mmk_proto::wire::{self, request};
use parking_lot::Mutex;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

pub use config::{BarterTrack, CloseAction, Config, Language, LimitBy, Prefs};
use dev::{data_dir, replay};

/// The WebView's arguments (`base`, from tauri.conf.json: drawn without the GPU), with the GPU let back
/// in when `gpu`.
fn browser_args(base: &str, gpu: bool) -> String {
    base.split_whitespace()
        .filter(|a| !(gpu && matches!(*a, "--disable-gpu" | "--disable-gpu-compositing")))
        .collect::<Vec<_>>()
        .join(" ")
}

/// The main window, made here rather than from tauri.conf.json, for `browser_args`. Made again each time
/// it is shown from the tray (closing it destroys it); the window-state plugin puts it back where it was.
fn open_main_window(app: &AppHandle, gpu: bool) -> tauri::Result<()> {
    let mut wc = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == web::MAIN_WINDOW)
        .cloned()
        .expect("main window in tauri.conf.json");
    wc.additional_browser_args = Some(browser_args(
        wc.additional_browser_args.as_deref().unwrap_or_default(),
        gpu,
    ));
    wc.create = true;
    let n = web::window_opened(app);
    let w = match tauri::WebviewWindowBuilder::from_config(app, &wc).and_then(|b| b.build()) {
        Ok(w) => w,
        Err(e) => {
            web::window_closed(n);
            return Err(e);
        }
    };
    app.state::<sysstat::WebViews>().observe(&w);
    let handle = app.clone();
    w.on_window_event(move |e| {
        if let tauri::WindowEvent::Destroyed = e {
            overlay::interrupt(&handle);
            web::window_closed(n);
            // Closing this window quits when the settings say so; closing any other (the panels over the game)
            // never does, even when it was the last one open (main window in the tray).
            if handle.state::<App>().config.lock().close_action == CloseAction::Exit {
                handle.exit(0);
            }
        }
    });
    Ok(())
}

/// Bring the window forward, making it again if it was closed.
fn show_main_window(app: &AppHandle) {
    // One at a time: two clicks in a row make one window.
    static SHOWING: Mutex<()> = Mutex::new(());
    let _one = SHOWING.lock();
    if let Some(w) = app.get_webview_window(web::MAIN_WINDOW) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    // GPU use is read at start only: the window is made again as it was then.
    let gpu = app.state::<App>().gpu;
    if let Err(e) = open_main_window(app, gpu) {
        log::warn(format_args!("window: {e}"));
    }
}

struct App {
    /// Serializes settings operations from the native window and remote managers.
    settings: Mutex<[config::OperationLog; 2]>,
    commands: [Mutex<config::OperationLog>; 4],
    engine: Engine,
    /// The game's service followed this run, and its folders (`region`).
    region: region::Dirs,
    /// `captures` in the data folder: where recordings go unless `Config::capture_dir` names another.
    default_captures_dir: PathBuf,
    /// The game client's data, once read ([`game`]).
    game: Arc<OnceLock<Arc<game::Game>>>,
    icons: Arc<AtomicBool>,
    /// The settings (`config.json`).
    config: config::KeptFile<Config>,
    /// How the meter is shown (`prefs.json`); None until the UI first saves them.
    prefs: config::KeptFile<Option<Prefs>>,
    /// The service followed last ("tw", "jp"; `last-region.json`): auto follows it while no client runs. Kept by MMK.
    last_region: config::KeptFile<String>,
    barter: Mutex<tracking::TrackSnapshot>,
    /// `gpu_acceleration` as it was at start.
    gpu: bool,
    /// Saved fights viewers are playing again.
    replays: replay::Replays,
    /// What the game's rules could not work out so far, logged once each (`rules::Drift`).
    drift: Mutex<rules::Drift>,
    /// Capture is started one start at a time (`start_capture`).
    starter: starter::Starter,
}

impl App {
    /// The folder recordings are saved to now.
    fn captures_dir(&self) -> PathBuf {
        self.config.lock().captures_dir(&self.default_captures_dir)
    }
}

fn save_config(app: &App) -> Result<(), Msg> {
    app.config.save()
}

fn open_settings(
    dir: &std::path::Path,
    config: &config::KeptFile<Config>,
) -> [config::OperationLog; 2] {
    let mut logs = ["local", "host"]
        .map(|scope| config::OperationLog::open(dir.join(format!("settings-{scope}.json"))));
    // Only the desktop may have changed sharing permission.
    logs[0].recover_consent(config);
    // A read failure is not a first run. Keep the fallback unsubscribed
    // even if startup saves a replacement file with a new web key.
    if !config.trusted {
        config.lock().notify.abyss.channels.clear();
    }
    logs
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
struct DeviceInfo {
    name: String,
    description: String,
}

#[tauri::command]
fn list_devices() -> Result<Vec<DeviceInfo>, Msg> {
    let d = mmk_core::get()
        .ok_or_else(mmk_core::missing)?
        .devices(request::Kind::ListDevices(wire::ListDevices {}))?;
    Ok(d.into_iter()
        .map(|d| DeviceInfo {
            name: d.name,
            description: d.description,
        })
        .collect())
}

/// Physical adapters that see game traffic within ~2.5 s (the core probes them).
fn find_devices(port: u16) -> Result<Vec<wire::Device>, Msg> {
    mmk_core::get()
        .ok_or_else(mmk_core::missing)?
        .devices(request::Kind::DetectDevices(wire::DetectDevices {
            wait_ms: 2500,
            port: port as u32,
        }))
        .map_err(Msg::from)
}

/// Probe all physical adapters for ~2.5 s and return those carrying game traffic.
#[tauri::command]
async fn detect_devices(state: State<'_, App>) -> Result<Vec<DeviceInfo>, Msg> {
    let port = state.config.lock().port;
    let found = tauri::async_runtime::spawn_blocking(move || find_devices(port))
        .await
        .map_err(Msg::text)??;
    Ok(found
        .into_iter()
        .map(|d| DeviceInfo {
            name: d.name,
            description: d.description,
        })
        .collect())
}

/// Open the folder recordings are saved to.
#[tauri::command]
fn open_captures_dir(state: State<'_, App>) -> Result<(), Msg> {
    let dir = state.captures_dir();
    std::fs::create_dir_all(&dir).map_err(Msg::text)?;
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map_err(Msg::text)?;
    Ok(())
}

#[tauri::command]
fn get_config(state: State<'_, App>) -> Config {
    state.config.lock().clone()
}

#[tauri::command]
fn get_prefs(state: State<'_, App>) -> Option<Prefs> {
    state.prefs.lock().clone()
}

#[tauri::command]
fn get_barter(state: State<'_, App>) -> tracking::TrackSnapshot {
    let store = state.engine.store().lock();
    tracking::current(&store, &mut state.barter.lock())
}

/// The same request shape in the desktop window and over HTTP. The scope comes
/// from the transport, never from a field supplied by the caller.
#[tauri::command]
async fn set_config(
    app: AppHandle,
    window: tauri::WebviewWindow,
    request: config::SettingsRequest,
) -> Result<config::SettingsReply, Msg> {
    if window.label() != web::MAIN_WINDOW {
        return Err(Msg::key("err.web.adminKeyNeeded"));
    }
    change_config(app, request, None).await
}

/// Store::open and every later profile reopen prune by this value. A missing
/// file has first-run defaults. On read failure keep every timestamp instead.
fn retention_at_open(c: &Config, trusted: bool) -> u32 {
    if trusted { c.history_days } else { u32::MAX }
}

struct SettingsLive {
    active: &'static str,
    live_port: Option<u16>,
    automatic: &'static str,
    capturing: bool,
    follows: bool,
}

impl SettingsLive {
    fn restart_kind(&self, before: &Config, next: &Config) -> &'static str {
        let region = region::known(&next.region).unwrap_or(self.automatic);
        if next.region != before.region && region != self.active {
            "region"
        } else if self.capturing && before.restarts_capture(next) {
            "capture"
        } else {
            ""
        }
    }
}

// Permission to clean history does not imply permission to interrupt
// capture. Compare the reviewed effects against the state under the lock.
fn approved(
    request: &config::SettingsRequest,
    before: &Config,
    next: &Config,
    live: &SettingsLive,
) -> bool {
    let covers = |key: &str| request.confirmed && request.risks.iter().any(|risk| risk == key);
    let needs = |changed: bool, key: &str| !changed || covers(key);
    let region = region::known(&next.region).unwrap_or(live.automatic);
    needs(
        next.region != before.region && region != live.active,
        "region",
    ) && needs(live.capturing && before.port != next.port, "port")
        && needs(
            live.capturing
                && (before.device_manual != next.device_manual || before.device != next.device),
            "nic",
        )
        && needs(next.history_days < before.history_days, "days")
        && (!next.saves_captures()
            || (needs(!before.saves_captures(), "save")
                && needs(next.capture_dir != before.capture_dir, "folder")
                && needs(next.capture_limit_by != before.capture_limit_by, "limit")
                && match next.capture_limit_by {
                    LimitBy::Days => needs(next.capture_days < before.capture_days, "age"),
                    LimitBy::Count => needs(next.capture_count < before.capture_count, "count"),
                }))
        && (!before.web_enabled
            || if !next.web_enabled {
                covers("web")
            } else {
                needs(next.web_port != before.web_port, "webPort")
                    && needs(next.web_tailscale != before.web_tailscale, "tailscale")
            })
        && needs(before.web_admin && !next.web_admin, "admin")
}

/// The IO and waits run on a blocking worker. Do not hold the config, profile or
/// preferences locks across IO, a start, or a wait for the history thread.
async fn change_config(
    app: AppHandle,
    request: config::SettingsRequest,
    remote: Option<commands::Args>,
) -> Result<config::SettingsReply, Msg> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<App>();
        let mut logs = state.settings.lock();
        let live = SettingsLive {
            active: state.region.region,
            live_port: state.engine.live_port(),
            automatic: region::resolve("auto", &state.last_region.lock(), &region::running()),
            capturing: state.engine.status.lock().state == engine::State::Live,
            follows: state.engine.follows(&state.config.lock()),
        };
        let scope = usize::from(remote.is_some());

        let before_prefs = state.prefs.lock().clone();
        let changing = request.operation == config::Operation::Apply;
        let first_answer = request.changes.contains_key("firstStart");
        let granting = !first_answer
            && request.changes.get("abyssShare").and_then(|v| v.as_bool()) == Some(true);
        let saving = request.operation == config::Operation::Save;
        let id = request.id.clone();
        let version = request.version.clone();
        let reply = submit_settings(
            &mut logs[scope],
            (&state.config, &state.prefs),
            request,
            remote.as_ref(),
            live,
            |config, retention| {
                // Stop immediately on revocation. A new grant waits for a
                // successful save, including a later save-only retry.
                if granting {
                    let mut pending = config.clone();
                    pending.abyss_share = false;
                    abyss::transport::Host::configure(&app, &pending);
                } else {
                    abyss::transport::Host::configure(&app, config);
                }
                if first_answer {
                    web::emit(&app, "config", ());
                    return None;
                }
                let work = if retention {
                    state.engine.apply(config, &state.default_captures_dir)
                } else {
                    state.engine.configure(config, &state.default_captures_dir);
                    None
                };
                web::apply(
                    &app,
                    config.web_enabled,
                    config.web_port,
                    &config.web_key,
                    config.admin_key(),
                    config.web_tailscale,
                );
                overlay::apply(&app);
                tray::refresh(&app);
                web::emit(&app, "config", ());
                work.and_then(|job| job.join().ok())
            },
            |kind| {
                if kind == "region" {
                    return update::restart(&app).into();
                }
                let playback = state.commands[commands::CommandKind::Replay as usize].lock();
                if replay().is_some()
                    || (playback.expected.is_some()
                        && playback
                            .record
                            .as_ref()
                            .is_some_and(|r| r.outcome() == "unknown"))
                {
                    // A replay has no live adapter to acknowledge a settings restart.
                    // Do not replace the observer of an in-flight return to live capture.
                    return config::Restart::NoLaunch;
                }
                drop(playback);
                let a = app.clone();
                let live = state.engine.status.lock().state == engine::State::Live;
                let changed = !state.engine.follows(&state.config.lock());
                if !state.starter.after_save(changed, live) {
                    return config::Restart::Started;
                }
                let mut ack = state.engine.observe_start(&state.config.lock());
                let (tx, mut launch) = tokio::sync::oneshot::channel();
                match capture::start_observed(&a, tx) {
                    Ok(_) => {
                        let decision = launch.try_recv().ok();
                        if decision == Some(false) {
                            return config::Restart::NoLaunch;
                        }
                        if decision == Some(true)
                            && let Ok(result) = ack.try_recv()
                        {
                            return result.into();
                        }
                        // Wait for the queued adapter probe first. A probe that
                        // found no traffic cannot have a device-start callback.
                        tauri::async_runtime::spawn(async move {
                            let launched = match decision {
                                Some(v) => v,
                                None => match launch.await {
                                    Ok(v) => v,
                                    Err(_) => return,
                                },
                            };
                            let result = if launched {
                                let Ok(started) = ack.await else { return };
                                started.into()
                            } else {
                                config::Restart::NoLaunch
                            };
                            a.state::<App>().settings.lock()[scope]
                                .finish_capture(&id, &version, result);
                        });
                        config::Restart::Pending
                    }
                    Err(e) => {
                        log::warn(format_args!("capture: {e}"));
                        a.state::<web::Standing>().tell(web::Problem {
                            r#where: START_LIVE.into(),
                            message: e,
                        });
                        config::Restart::Failed
                    }
                }
            },
        );
        if (granting || saving)
            && reply.record.as_ref().is_some_and(|r| {
                r.applied && r.config == "ok" && r.fields.iter().any(|k| k == "abyssShare")
            })
        {
            let saved = state.config.lock().clone();
            abyss::transport::Host::configure(&app, &saved);
        }
        // A later manager may have superseded a local change or vice versa.
        // Never make the old save valid again when the value later changes back.
        let now = state.prefs.lock().clone();
        if changing && reply.record.as_ref().is_some_and(|r| r.applied) && !reply.ended {
            let other = &mut logs[1 - scope];
            if other.expected.is_some()
                && !other.current(&state.config.lock(), &now.clone().unwrap_or_default())
            {
                other.expected = None;
            }
        }
        if now != before_prefs
            && let Some(p) = now
        {
            web::emit(&app, "prefs", p);
        }
        reply
    })
    .await
    .map_err(Msg::text)
}

fn submit_settings(
    log: &mut config::OperationLog,
    (config, prefs): (&config::KeptFile<Config>, &config::KeptFile<Option<Prefs>>),
    request: config::SettingsRequest,
    remote: Option<&commands::Args>,
    live: SettingsLive,
    apply: impl FnOnce(&Config, bool) -> Option<history::DeleteReport>,
    restart: impl FnOnce(&str) -> config::Restart,
) -> config::SettingsReply {
    use config::{Operation, OperationRecord, SettingsReply};
    let before = config.lock().clone();
    let display = prefs.lock().clone().unwrap_or_default();
    let target = if remote.is_some() { "host" } else { "local" };
    let trusted = config.trusted && (remote.is_some() || prefs.trusted);
    let reply = |log: &config::OperationLog, outcome, record, ended| SettingsReply {
        trusted,
        outcome,
        record,
        next: log.next.clone(),
        ended,
        automatic: live.automatic,
        active: live.active,
        live_port: live.live_port,
    };
    let failed = |log: &config::OperationLog| reply(log, "failed", None, false);
    if remote.is_some_and(|args| !args.authorized(&before))
        || (remote.is_some() && (!request.prefs.is_empty() || !request.prefs_base.is_empty()))
    {
        return failed(log);
    }
    if request.operation == Operation::Query && !log.readable {
        return reply(log, "unknown", None, trusted);
    }
    let lookup = request.operation == Operation::Query && request.id.is_empty();
    let original = log.record.as_ref().filter(|r| {
        r.target == target && (lookup || (r.id == request.id && r.version == request.version))
    });
    if !trusted {
        return if request.operation == Operation::Apply {
            failed(log)
        } else {
            reply(log, "unknown", original.cloned(), false)
        };
    }
    let mut record;

    if let Some(found) = original {
        let ended = found.ended() || !log.current(&before, &display);
        // Unknown or replaced work is never applied again. A fresh process
        // has no old worker and no live baseline against which to save.
        if ended
            || matches!(request.operation, Operation::Query | Operation::Apply)
            || (request.operation == Operation::Save && found.saved())
            || (request.operation == Operation::Restart
                && (!request.confirmed
                    || request.attempt != log.next
                    || !found.saved()
                    || !matches!(found.restart.as_str(), "needed" | "failed")))
        {
            return reply(log, found.outcome(), Some(found.clone()), ended);
        }
        record = found.clone();
    } else {
        if request.operation != Operation::Apply {
            return reply(
                log,
                if lookup { "ok" } else { "unknown" },
                None,
                !lookup && request.version != log.next,
            );
        }
        let first_answer = request.changes.contains_key("firstStart");
        if first_answer && (request.changes.len() != 2 || !request.prefs.is_empty())
            || !request.changes.is_empty() && config.reserved()
            || !request.prefs.is_empty() && prefs.reserved()
            || request.changes.is_empty() && request.prefs.is_empty()
            || log.record.as_ref().is_some_and(|r| {
                !r.ended() && r.outcome() != "ok" && log.current(&before, &display)
            })
        {
            return failed(log);
        }
        let Ok(mut next) =
            before.checked_changes(&request.base, &request.changes, remote.is_some())
        else {
            return failed(log);
        };
        let Ok(next_prefs) = display.checked_changes(&request.prefs_base, &request.prefs) else {
            return failed(log);
        };
        if before.replay_enabled && !next.replay_enabled && replay().is_some() {
            return failed(log);
        }
        if next.web_admin && (next.web_admin_key.is_empty() || next.web_admin_key == next.web_key) {
            next.web_admin_key = web::new_key();
        }
        let restart_kind = live.restart_kind(&before, &next);
        if !approved(&request, &before, &next, &live) {
            return failed(log);
        }
        let retention = next.history_days != before.history_days;
        let pending = |yes| if yes { "unknown".into() } else { String::new() };
        record = OperationRecord {
            target: target.into(),
            id: request.id,
            version: request.version,
            fields: config::affected(&request.changes, &request.prefs),
            config: pending(!request.changes.is_empty()),
            prefs: pending(!request.prefs.is_empty()),
            cleanup: pending(retention),
            restart_kind: restart_kind.into(),
            restart: if restart_kind.is_empty() {
                String::new()
            } else {
                "needed".into()
            },
            ..Default::default()
        };
        if !log.begin_settings(record.clone(), config) {
            return failed(log);
        }
        // The first answer is a single immediate edit. Never publish an
        // unsaved permission, reserve an unsuccessful choice, or apply a draft.
        if first_answer {
            let Some(saved) = config.answer_sharing(next.abyss_share) else {
                record.rejected = true;
                record.config.clear();
                log.finish(record);
                return failed(log);
            };
            log.expected = Some((request.changes, request.prefs));
            record.applied = true;
            record.config = "ok".into();
            log.finish(record.clone());
            apply(&saved, false);
            return reply(log, record.outcome(), Some(record), false);
        }
        // A system change (adapter detection, window movement, --web)
        // may have happened during the durable reservation.
        {
            let mut c = config.lock();
            let mut p = prefs.lock();
            if serde_json::to_value(&*c).ok() != serde_json::to_value(&before).ok()
                || p.clone().unwrap_or_default() != display
            {
                drop(p);
                drop(c);
                record.rejected = true;
                record.config.clear();
                record.prefs.clear();
                record.cleanup.clear();
                record.restart.clear();
                log.finish(record);
                return failed(log);
            }
            if !request.changes.is_empty() {
                config.reserve(&record.version);
                *c = next.clone()
            }
            if !request.prefs.is_empty() {
                prefs.reserve(&record.version);
                *p = Some(next_prefs)
            }
        }
        let mut expected = request.changes;
        if !next.device_manual {
            // Automatic detection can update the descriptive fields without changing the user's selection.
            expected.remove("device");
            expected.remove("deviceDescription");
        }
        log.expected = Some((expected, request.prefs));
        record.applied = true;
        if !record.config.is_empty() {
            let report = apply(&next, retention);
            if retention {
                record.cleanup = match report {
                    Some(r) if r.failed.is_empty() && r.index_saved => "ok",
                    Some(_) => "failed",
                    None => "unknown",
                }
                .into();
                log.write(&record);
            }
        }
    }

    // A save retry never enters apply, even if its original response went missing.
    if matches!(request.operation, Operation::Apply | Operation::Save) {
        let save = |result: Result<(), Msg>| {
            if result.is_ok() {
                "ok".into()
            } else {
                String::from("failed")
            }
        };
        if matches!(record.config.as_str(), "unknown" | "failed") {
            record.config = save(config.save_for(Some(&record.version)))
        }
        if matches!(record.prefs.as_str(), "unknown" | "failed") {
            record.prefs = save(prefs.save_for(Some(&record.version)))
        }
    }

    let retry = request.operation == Operation::Restart && request.confirmed;
    if retry {
        log.next = web::new_key();
    }
    if (retry || request.operation == Operation::Apply)
        && record.saved()
        && matches!(record.restart.as_str(), "needed" | "failed")
    {
        let needed = match record.restart_kind.as_str() {
            "region" => {
                region::known(&config.lock().region).unwrap_or(live.automatic) != live.active
            }
            "capture" => {
                (live.capturing && (!retry || !live.follows)) || record.restart == "failed"
            }
            _ => false,
        };
        if !needed {
            record.restart.clear()
        } else {
            // Persist the in-flight marker first. A crash between starting and
            // receiving a result must not cause another start.
            record.restart = "unknown".into();
            record.restart = if !log.write(&record) {
                "needed"
            } else {
                restart(&record.restart_kind).status()
            }
            .into();
        }
    }
    log.finish(record.clone());
    reply(log, record.outcome(), Some(record.clone()), record.ended())
}

/// A viewer may change the settings only with the admin key.
fn admin_only(args: &commands::Args) -> Result<(), commands::Refused> {
    if args.admin() {
        return Ok(());
    }
    Err(commands::Refused::Forbidden(Msg::key(
        "err.web.adminKeyNeeded",
    )))
}

/// `set_config` for a viewer: only the settings a viewer may change ([`config::Setting::remote`]); others refuse the
/// whole change.
async fn set_config_remote(app: AppHandle, mut args: commands::Args) -> commands::Answer {
    admin_only(&args)?;
    let request = args.get("request")?;
    commands::ok(
        change_config(app, request, Some(args))
            .await
            .map_err(commands::Refused::Failed)?,
    )
}

#[tauri::command]
fn set_prefs(app: AppHandle, state: State<'_, App>, prefs: Prefs) -> Result<(), Msg> {
    {
        let mut p = state.prefs.lock();
        // Bootstrap only. Once there are preferences every edit goes through set_config.
        if p.is_some() || !state.prefs.trusted {
            return Err(Msg::key("err.config.unreadable"));
        }
        prefs.checked_changes(&Default::default(), &Default::default())?;
        *p = Some(prefs.clone());
    }
    state.prefs.save()?;
    web::emit(&app, "prefs", prefs);
    Ok(())
}

/// The barter page's choices, changed from any device (a viewer too: it is a list on a page, not a setting of the PC).
#[tauri::command]
fn set_barter(
    app: AppHandle,
    state: State<'_, App>,
    barter: tracking::TrackPatch,
) -> Result<tracking::TrackSnapshot, Msg> {
    let snap = {
        let tracker = state.engine.tracker.lock();
        let store = state.engine.store().lock();
        let mut saved = state.barter.lock();
        let current = tracking::current(&store, &mut saved);
        let track = tracking::apply_at(
            &current,
            barter,
            &tracker.progress.progress,
            state.game.get().map(|g| &g.names),
            notify::unix_now(),
        )?;
        drop(tracker);
        if current.track == track {
            return Ok(current);
        }
        persist_barter(&store, &track)?;
        saved.track = track;
        saved.clone()
    };
    web::emit(&app, "barter", snap.clone());
    Ok(snap)
}

fn persist_barter(store: &profile::Store, track: &BarterTrack) -> Result<(), Msg> {
    let path = profile::barter(store.dir());
    if !fs::load_json::<BarterTrack>("barter", &path, store.found()).writable() {
        return Err(Msg::key("err.barter.unreadable"));
    }
    fs::write_atomic(&path, &serde_json::to_vec_pretty(track).map_err(Msg::text)?)
        .map_err(Msg::text)
}

fn confirm_purchases(app: &AppHandle) {
    let Some(state) = app.try_state::<App>() else {
        return;
    };
    let Some(game) = state.game.get() else { return };
    let snap = {
        let tracker = state.engine.tracker.lock();
        let store = state.engine.store().lock();
        let mut saved = state.barter.lock();
        let mut current = tracking::current(&store, &mut saved);
        if current.scope.is_none() || current.track.tracked.is_empty() {
            return;
        }
        tracking::reconcile(
            &mut current.track,
            &tracker.progress.progress,
            &game.names,
            notify::unix_now(),
        );
        drop(tracker);
        if current.track == saved.track {
            return;
        }
        tracking::advance_revision(&mut current.track);
        if let Err(e) = persist_barter(&store, &current.track) {
            log::warn(format_args!("barter: {e}"));
            return;
        }
        *saved = current.clone();
        current
    };
    web::emit(app, "barter", snap);
}

/// The profile in use changed (profile.rs): its barter shops followed, fights and missions shown.
pub(crate) fn profile_changed(app: &AppHandle) {
    let Some(st) = app.try_state::<App>() else {
        return;
    };
    let info = st.engine.store().lock().info();
    web::emit(app, "barter", get_barter(app.state()));
    web::emit(app, "profile", info);
    let progress = st.engine.tracker.lock().progress.progress.clone();
    overlay::progress(app, &progress);
    emit_progress(app, progress);
    web::emit(app, "history", fights(app.state()));
}

/// The profile in use.
#[tauri::command]
fn profile(state: State<'_, App>) -> profile::ProfileInfo {
    state.engine.store().lock().info()
}

/// The kind of problem a start of capturing that failed is told as (`change_config`); over once capture runs
/// (`start_capture`).
const START_LIVE: &str = "startLive";

/// Every start of capture: [`begin`] is private here, so nothing starts capture but through the starter.
mod capture {
    use super::*;

    /// [`begin`], one at a time ([`starter`]): asked while another start runs, it runs once more after that one if the
    /// settings capture uses changed meanwhile, else not at all. Ok(true): capture runs with the settings as they are.
    pub(crate) fn start_capture(app: &AppHandle) -> Result<bool, Msg> {
        let st = app.state::<App>();
        runs(app, st.starter.start(&st.engine, || begin(app)))
    }

    pub(super) fn start_observed(
        app: &AppHandle,
        tx: tokio::sync::oneshot::Sender<bool>,
    ) -> Result<bool, Msg> {
        let st = app.state::<App>();
        runs(
            app,
            st.starter.observed(&st.engine, || begin(app), Some(tx)),
        )
    }

    /// Stop capture and start it again from another source (`dev_replay`), through the starter like any start.
    pub(crate) fn restart_capture(app: &AppHandle) -> Result<bool, Msg> {
        let st = app.state::<App>();
        runs(app, st.starter.restart(&st.engine, || begin(app)))
    }

    /// What a start came to (`r`); Ok(true): capture runs, so a start that failed before ([`START_LIVE`]) is over.
    fn runs(app: &AppHandle, r: Result<bool, Msg>) -> Result<bool, Msg> {
        if matches!(r, Ok(true)) {
            app.state::<web::Standing>().over(START_LIVE);
        }
        r
    }

    /// Start capturing if the game runs (only through the starter: private to this module), detecting the adapter unless one was picked by hand.
    /// Ok(false): not started yet (no game, or no game traffic seen); worth retrying.
    fn begin(app: &AppHandle) -> Result<bool, Msg> {
        let st = app.state::<App>();
        crate::abyss::transport::Host::refresh(app);
        let port = st.config.lock().port;
        if let Some((path, speed)) = replay() {
            st.engine
                .start(app.clone(), Source::Replay { path, speed }, port);
            return Ok(true);
        }
        if mmk_core::get().is_none() {
            st.engine.wait_for_game(app, mmk_core::missing());
            return Ok(false);
        }
        let running = region::running();
        if !running.contains(&st.region.region) {
            let msg = match running.first() {
                None => Msg::key("status.waitingForGameStart"),
                Some(&"jp") => Msg::key("status.regionJpRunning"),
                Some(_) => Msg::key("status.regionTwRunning"),
            };
            st.engine.wait_for_game(app, msg);
            return Ok(false);
        }
        let mut c = st.config.lock().clone();
        if !(c.device_manual && c.device.is_some()) {
            st.engine
                .wait_for_game(app, Msg::key("status.detectingNic"));
            let Some(d) = find_devices(c.port)?.into_iter().next() else {
                return Ok(false);
            };
            let mut cfg = st.config.lock();
            if cfg.device_manual {
                return Ok(false);
            }
            (cfg.device, cfg.device_description) = (Some(d.name), Some(d.description));
            c = cfg.clone();
        }
        let device = c.device.clone().ok_or(Msg::key("err.capture.noNic"))?;
        let description = c
            .device_description
            .clone()
            .unwrap_or_else(|| device.clone());
        st.engine.start(
            app.clone(),
            Source::Live {
                manual: c.device_manual,
                device,
                description,
            },
            c.port,
        );
        Ok(true)
    }
}
use capture::restart_capture;
use capture::start_capture;

#[tauri::command]
fn status(state: State<'_, App>) -> Status {
    let mut status = state.engine.status.lock().clone();
    status.display_hz = Some(engine::display_hz());
    status
}

#[tauri::command]
fn fights(state: State<'_, App>) -> Vec<history::HistoryRow> {
    let tracker = state.engine.tracker.lock();
    let history = state.engine.history();
    let live = view::summaries(&tracker.fights);
    drop(tracker);
    history.rows(live)
}

/// A fight's whole view at the chart resolution; the live fight's carries the number of the last
/// update of `stream` it includes (see `web`).
fn fight_view(app: &AppHandle, id: u32, stream: web::Stream) -> Option<web::Update> {
    let st = app.state::<App>();
    let (step, chart) = st.engine.chart();
    {
        let tracker = st.engine.tracker.lock();
        // A target can be selected before there is a fight in history.
        let id = if id == 0 {
            tracker.fights.current.id
        } else {
            id
        };
        if let Some(e) = tracker.fights.get(id) {
            let live = e.id == tracker.fights.current.id;
            return Some(web::whole(app, stream, live, || {
                tracker.display(e, step, chart)
            }));
        }
    }
    let v = st.engine.history().load(id, step, chart)?;
    Some(web::whole(app, stream, false, || v.into()))
}

#[tauri::command]
fn fight(app: AppHandle, id: u32) -> Option<web::Update> {
    fight_view(&app, id, web::Stream::Window)
}

fn scoped_history(store: &profile::Store, scope: &str) -> Result<Arc<history::History>, Msg> {
    let history = store.history();
    if history.scope != scope || (store.identified() && store.edit_scope().is_none()) {
        return Err(Msg::key("err.fight.notFound"));
    }
    Ok(history)
}

fn delete_records(
    engine: &Engine,
    replays: &replay::Replays,
    scope: &str,
    mut keys: Vec<history::FightKey>,
) -> Result<history::DeleteReport, Msg> {
    let mut rejected = Vec::new();
    let (history, result) = {
        // Same order as profile::follow. Its barrier must come after our request.
        let tracker = engine.tracker.lock();
        let store = engine.store().lock();
        let history = scoped_history(&store, scope)?;
        let fights = &tracker.fights;
        keys.retain(|key| {
            let valid = key.id != fights.current.id
                && fights
                    .get(key.id)
                    .is_none_or(|f| f.start == Some(key.start));
            if !valid {
                rejected.push(key.id);
            }
            valid
        });
        if keys.is_empty() && !rejected.is_empty() {
            return Ok(history::DeleteReport {
                removed: vec![],
                failed: rejected,
                index_saved: history.index_saved(),
            });
        }
        let result = history.delete_confirmed(keys);
        (history, result)
    };
    let mut report = result.recv().map_err(Msg::text)?;
    report.failed.extend(rejected);
    if !report.removed.is_empty() {
        let mut tracker = engine.tracker.lock();
        if Arc::ptr_eq(&history, &engine.history()) {
            tracker.fights.forget(&report.removed);
        }
        drop(tracker);
        replays.forget(history.dir(), &report.removed);
    }
    Ok(report)
}

#[tauri::command]
async fn delete_fights(
    app: AppHandle,
    scope: String,
    keys: Vec<history::FightKey>,
) -> Result<history::DeleteReport, Msg> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<App>();
        let report = delete_records(&state.engine, &state.replays, &scope, keys)?;
        if !report.removed.is_empty() {
            web::emit(&app, "history", fights(state));
        }
        Ok(report)
    })
    .await
    .map_err(Msg::text)?
}

/// Save a saved fight as plain JSON in the Downloads folder and show it there; returns the file's path.
#[tauri::command]
fn export_fight(
    app: AppHandle,
    state: State<'_, App>,
    scope: String,
    id: u32,
    start: f64,
) -> Result<String, Msg> {
    let history = scoped_history(&state.engine.store().lock(), &scope)?;
    let json = history
        .summaries(vec![])
        .iter()
        .find(|s| s.id == id && s.start == start)
        .and_then(|_| history.export(id))
        .ok_or(Msg::key("err.fight.notFound"))?;
    let dir = app.path().download_dir().map_err(Msg::text)?;
    let path = dir.join(format!("MMK-{}-{id}.json", engine::local_stamp(start)));
    std::fs::write(&path, json).map_err(Msg::text)?;
    if let Err(e) = std::process::Command::new("explorer")
        .arg(format!("/select,{}", path.display()))
        .spawn()
    {
        crate::log::warn(format_args!(
            "export: cannot show {} in Explorer: {e}",
            path.display()
        ));
    }
    Ok(path.display().to_string())
}

/// Open the folder the fights' record files are in.
#[tauri::command]
fn open_records_dir(state: State<'_, App>) -> Result<(), Msg> {
    let dir = state.engine.history().dir().to_path_buf();
    std::fs::create_dir_all(&dir).map_err(Msg::text)?;
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map_err(Msg::text)?;
    Ok(())
}

/// A saved fight as it stood `at` seconds in, for a viewer playing it again (each keeps its own clock).
#[tauri::command]
fn replay_view(state: State<'_, App>, id: u32, at: f64) -> Result<replay::ReplayFrame, Msg> {
    let path = state
        .engine
        .history()
        .path(id)
        .ok_or(Msg::key("err.fight.notFound"))?;
    let (step, chart) = state.engine.chart();
    state
        .replays
        .view(id, &path, at, step, chart)
        .map_err(Msg::from)
}

/// A saved fight's per-skill damage over time as it stood `at` seconds in.
#[tauri::command]
fn replay_detail(
    state: State<'_, App>,
    id: u32,
    at: f64,
    range: Option<[f64; 2]>,
) -> Result<mmk_meter::view::TimelineDetail, Msg> {
    let path = state
        .engine
        .history()
        .path(id)
        .ok_or(Msg::key("err.fight.notFound"))?;
    let (step, _) = state.engine.chart();
    state
        .replays
        .detail(id, &path, at, step, range)
        .map_err(Msg::from)
}
/// A saved fight's hits by `who` (a player and their pets), and the status effects on them and on whom they hit.
#[tauri::command]
async fn fight_hits(
    state: State<'_, App>,
    id: u32,
    who: mmk_meter::entity::CombatantIds,
) -> Result<mmk_meter::hits::HitLog, Msg> {
    let path = state
        .engine
        .history()
        .path(id)
        .ok_or(Msg::key("err.fight.noHitData"))?;
    let who: std::collections::HashSet<u64> = who.0.into_iter().collect();
    // Hits are worked out once the game's tables are read.
    let game = state.game.get().cloned();
    tauri::async_runtime::spawn_blocking(move || {
        let p = history::playable(&path)?;
        mmk_meter::hits::hit_log(
            &p.snapshot,
            &p.events,
            p.idle,
            &who,
            game.as_ref().map(|g| &g.data),
        )
        .map_err(Msg::from)
    })
    .await
    .map_err(Msg::text)?
}

/// Per-skill damage over time of a fight, at the chart resolution.
#[tauri::command]
fn fight_detail(
    state: State<'_, App>,
    id: u32,
    from: Option<u32>,
    have: Option<mmk_meter::entity::CombatantIds>,
    range: Option<[f64; 2]>,
) -> Option<view::TimelineDetail> {
    let (step, _) = state.engine.chart();
    {
        let tracker = state.engine.tracker.lock();
        if let Some(e) = tracker.fights.get(id).filter(|e| e.hits.is_some()) {
            let mut d = view::analysis_detail(&tracker.fights, e, step, range);
            drop(tracker);
            // The live fight changes only near its end: a receiver that has it sends where to start,
            // and whose detail it has.
            if let Some(from) = from {
                let known = have.map(|ids| ids.0).unwrap_or_default();
                view::cut_detail(&mut d, from, &known);
            }
            return Some(d);
        }
    }
    state.engine.history().load_detail(id, step, range)
}

/// Our characters' daily and weekly missions as last told, the one told of last first.
#[tauri::command]
fn progress(state: State<'_, App>) -> tracking::Scoped<progress::Progress> {
    let tracker = state.engine.tracker.lock();
    let store = state.engine.store().lock();
    tracking::Scoped {
        generation: store.generation.to_string(),
        value: tracker.progress.progress.clone(),
    }
}

pub(crate) fn emit_progress(app: &AppHandle, p: progress::Progress) {
    confirm_purchases(app);
    let generation = app
        .state::<App>()
        .engine
        .store()
        .lock()
        .generation
        .to_string();
    web::emit(
        app,
        "progress",
        tracking::Scoped {
            generation,
            value: p,
        },
    );
}

/// How our characters' progress stands now, by the game's rules (rules.rs): missions open and left, shops' stock
/// left, quests and jobs with their texts as the game shows them. None until the game's names are read.
#[tauri::command]
fn progress_now(state: State<'_, App>) -> Option<tracking::Scoped<rules::ProgressNow>> {
    let game = state.game.get()?.clone();
    let (p, saved) = {
        let tracker = state.engine.tracker.lock();
        let store = state.engine.store().lock();
        (
            tracker.progress.progress.clone(),
            tracking::current(&store, &mut state.barter.lock()),
        )
    };
    let at = notify::unix_now();
    let mut now = rules::progress_now(&p, &game.names, at);
    tracking::project(&mut now, &saved.track, &p, &game.names, at);
    note_markers(&state, &now.unknown_markers);
    let new = state.drift.lock().new_missions(&now.unknown_missions);
    for key in new {
        log::warn(format_args!(
            "rules: mission {key} has no goal in the game data (not in it, or 0): shown as not known"
        ));
    }
    Some(tracking::Scoped {
        generation: saved.generation,
        value: now,
    })
}

/// Logs the kinds of the game's markers left unknown in `unknown` not logged before this run.
fn note_markers(state: &App, unknown: &std::collections::BTreeMap<String, u32>) {
    let new = state.drift.lock().new_kinds(unknown);
    for (kind, n) in new {
        log::warn(format_args!(
            "rules: {n} of the game's markers of kind '{kind}' could not be filled in (a kind not known, or a word the game data lacks)"
        ));
    }
}

/// Our character now (see character.rs).
#[tauri::command]
fn character(state: State<'_, App>) -> character::Character {
    state.engine.tracker.lock().character.now.clone()
}

/// The guild channel's lines heard (see chat.rs): the newest that match, or the ones before `before`, of the
/// guild and game service asked for.
#[tauri::command]
fn guild_chat(
    state: State<'_, App>,
    found: State<'_, Arc<fs::Found>>,
    q: chat::ChatQuery,
) -> chat::ChatPage {
    let (active, root) = {
        let s = state.engine.store().lock();
        (s.region(), s.root().to_path_buf())
    };
    // Another service's: its newest profile's.
    match q.region.as_deref().filter(|r| *r != active) {
        Some(r) => profile::of_region(&root, r)
            .first()
            .map(|d| chat::ChatBook::load(d, &found).query(&q))
            .unwrap_or_default(),
        None => state.engine.tracker.lock().chat.query(&q),
    }
}

/// The guilds whose lines are kept, by game service.
#[tauri::command]
fn guild_chat_guilds(state: State<'_, App>, found: State<'_, Arc<fs::Found>>) -> chat::ChatGuilds {
    let (active, root) = {
        let s = state.engine.store().lock();
        (s.region(), s.root().to_path_buf())
    };
    chat::guilds_of(
        active,
        &state.engine.tracker.lock().chat,
        &region::REGIONS,
        |r| profile::of_region(&root, r).into_iter().next(),
        &found,
    )
}

/// Regional rift notices need no game names. Other reminders wait for those names.
fn notice_plan(
    app: &AppHandle,
    now: f64,
    rules: &notify::NotifyConfig,
    dispatch: bool,
) -> Option<(Vec<notify::Planned>, notify::PlanScope)> {
    let st = app.state::<App>();
    let rift = abyss::Region::from_host(st.region.region).filter(|_| replay().is_none());
    let rift_plan = |region, login: Option<(String, f64)>| {
        app.state::<notify::Notifier>().plan_abyss(
            region,
            login.as_ref().map(|(id, _)| id.as_str()),
            rules,
            now,
            dispatch,
        )
    };
    let Some(game) = st.game.get() else {
        return rift.map(|region| {
            let login = st.engine.tracker.lock().live_login();
            (rift_plan(region, login), notify::PlanScope::AbyssOnly)
        });
    };
    let barter = get_barter(app.state());
    let (progress, login) = {
        let tracker = st.engine.tracker.lock();
        (tracker.progress.progress.clone(), tracker.live_login())
    };
    let mut plan = notify::plan(
        st.region.region,
        login.as_ref().map(|(id, since)| (id.as_str(), *since)),
        &progress,
        &game.names,
        barter.scope.as_ref().map(|_| &barter.track),
        rules,
        now,
    );
    if let Some(region) = rift {
        plan.extend(rift_plan(region, login));
        plan.sort_by(|a, b| a.at.total_cmp(&b.at).then_with(|| a.key.cmp(&b.key)));
    }
    let mut unknown = std::collections::BTreeMap::new();
    for p in &plan {
        if let notify::Subject::Quest { title, .. } = &p.subject {
            rules::count_unknown(title, &mut unknown);
        }
    }
    note_markers(&st, &unknown);
    Some((plan, notify::PlanScope::Full))
}

/// The language notices go to `device` in (one that has not said what it is: the app's).
fn notice_language(app: &AppHandle, device: Option<&str>) -> Language {
    let st = app.state::<App>();
    let host = st.config.lock().language;
    let n = app.state::<notify::Notifier>();
    let s = n.store.lock();
    notify::language_of(
        device.and_then(|d| s.devices.get(d)),
        host,
        st.region.region,
    )
}

/// A notice (`notify::Notice` as JSON) as `device` shows it, as JSON.
pub(crate) fn notice_for(app: &AppHandle, device: Option<&str>, notice: &str) -> String {
    let n = match serde_json::from_str::<notify::Notice>(notice) {
        Ok(n) => n,
        Err(e) => {
            log::warn(format_args!("notice: not read: {e}"));
            return "null".into();
        }
    };
    serde_json::to_string(&n.shown(notice_language(app, device))).unwrap_or_else(|_| "null".into())
}

/// The notices sent and to come, in the language of `device` (the id it keeps; none: the app's).
#[tauri::command]
fn notifications(app: AppHandle, device: Option<String>) -> notify::NotifyList {
    let lang = notice_language(&app, device.as_deref());
    let now = notify::unix_now();
    let rules = app.state::<App>().config.lock().notify.clone();
    let plan = notice_plan(&app, now, &rules, false)
        .map(|(plan, _)| plan)
        .unwrap_or_default();
    let region = abyss::Region::from_host(app.state::<App>().region.region);
    let replaying = replay().is_some();
    let notifier = app.state::<notify::Notifier>();
    let store = notifier.store.lock();
    let mut list = store.list(region, &plan, now, lang);
    list.rift = region.map(|region| {
        store.rift_sample(
            region,
            replaying,
            &rules,
            abyss::Clock::at(notify::unix_now()),
        )
    });
    list
}

/// A device says what it is: its language setting, its browser's language, and what it does with notices (its own,
/// never the host's). Any viewer may: it is about that device alone.
#[tauri::command]
fn notify_device(
    app: AppHandle,
    id: String,
    lang: Language,
    browser: String,
    prefs: notify::DevicePrefs,
) -> Result<(), Msg> {
    let d = notify::Device {
        lang,
        browser,
        prefs,
        seen: 0.0,
    };
    if app
        .state::<notify::Notifier>()
        .device(&id, d, notify::unix_now())
    {
        Ok(())
    } else {
        Err(Msg::key("err.push.badDevice"))
    }
}

/// The key a phone subscribes against, to get Web Push (src/push.rs).
#[tauri::command]
fn push_key(app: AppHandle) -> String {
    app.state::<push::Push>().key()
}

/// A phone's subscription to Web Push, kept by the id of the device (as `notify_device`: about that device alone, so any
/// viewer may).
#[tauri::command]
fn push_subscribe(app: AppHandle, id: String, subscription: push::Subscription) -> Result<(), Msg> {
    if app
        .state::<push::Push>()
        .subscribe(&id, subscription, notify::unix_now())
    {
        Ok(())
    } else {
        Err(Msg::key("err.push.badSubscription"))
    }
}

#[tauri::command]
fn push_unsubscribe(app: AppHandle, id: String) {
    app.state::<push::Push>().unsubscribe(&id);
}

/// Whether device `id` is subscribed, and how many are.
#[tauri::command]
fn push_status(app: AppHandle, id: String) -> push::PushStatus {
    app.state::<push::Push>().status(&id)
}

/// A test message to device `id`, as it is subscribed.
#[tauri::command]
fn push_test(app: AppHandle, id: String) -> Result<(), Msg> {
    push::try_device(&app, &id)
}

#[tauri::command]
fn command_result(
    state: State<'_, App>,
    kind: commands::CommandKind,
    ticket: Option<commands::Ticket>,
) -> commands::CommandReply {
    commands::command_status(&state.commands[kind as usize].lock(), kind, ticket.as_ref())
}

#[tauri::command]
async fn rotate_key(
    app: AppHandle,
    admin: bool,
    ticket: commands::Ticket,
) -> Result<commands::CommandReply, Msg> {
    use commands::CommandKind;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<App>();
        let kind = if admin {
            CommandKind::AdminKey
        } else {
            CommandKind::ViewKey
        };
        commands::command_once(&state.commands[kind as usize], kind, ticket, |record| {
            let _settings = state.settings.lock();
            let Some(config) = state.config.rotate_key(admin) else {
                record.rejected = true;
                return;
            };
            record.applied = true;
            record.config = "ok".into();
            web::apply(
                &app,
                config.web_enabled,
                config.web_port,
                &config.web_key,
                config.admin_key(),
                config.web_tailscale,
            );
            web::emit(&app, "config", ());
        })
    })
    .await
    .map_err(Msg::text)
}

/// Show what a notice looks like where `channels` say (from the settings: the host's, or a viewer with the admin key).
#[tauri::command]
fn notify_try(app: AppHandle, channels: Vec<notify::Channel>) -> Vec<notify::Channel> {
    app.state::<notify::Notifier>()
        .try_out(channels, notify::unix_now())
        .err()
        .unwrap_or_default()
}

/// Look for notices due every `notify::TICK`, from what is known then (so the plan is made again after a restart, from
/// what was kept), and send them.
fn watch_notices(app: AppHandle, inbox: std::sync::mpsc::Receiver<Vec<abyss::Input>>) {
    std::thread::spawn(move || {
        let notifier = app.state::<notify::Notifier>();
        let st = app.state::<App>();
        let mut last_rift = None;
        loop {
            let now = (notify::unix_now() * 1000.).floor() / 1000.;
            notifier.expire(now);
            let mut delay = notify::TICK;
            let rules = st.config.lock().notify.clone();
            let planned = notice_plan(&app, now, &rules, true);
            // Changes can arrive without a notice. Send only the small projection,
            // after releasing the store and before any potentially slow delivery.
            let replaying = replay().is_some();
            if let Some(region) = abyss::Region::from_host(st.region.region) {
                let sample = notifier.store.lock().rift_sample(
                    region,
                    replaying,
                    &rules,
                    abyss::Clock::at(notify::unix_now()),
                );
                let rift = sample.schedule;
                if match (&rift, &last_rift) {
                    (Some(current), Some(prior)) => current.changed_since(prior),
                    _ => rift.is_some() != last_rift.is_some(),
                } {
                    last_rift = rift;
                    web::emit_rift(&app, sample);
                }
            }
            if let Some((plan, scope)) = planned {
                let quiet = rules.quiet.contains(engine::local_minute(now));
                notifier.tick_scoped(&plan, &rules, now, quiet, scope);
                // Recheck eligibility at the earliest scheduled boundary.
                if let Some(next) = plan.iter().find(|p| {
                    p.at > now
                        && matches!(
                            p.subject,
                            notify::Subject::HourlySummon { .. } | notify::Subject::Abyss { .. }
                        )
                }) {
                    delay = delay.min(std::time::Duration::from_secs_f64(
                        (next.at - notify::unix_now()).max(0.),
                    ));
                }
            }
            if !wait_for_notices(&notifier, &inbox, st.region.region, delay) {
                return;
            }
        }
    });
}

// Repeated status reports should neither run all planners again
// nor move the next deadline into the future.
fn wait_for_notices(
    notifier: &notify::Notifier,
    inbox: &std::sync::mpsc::Receiver<Vec<abyss::Input>>,
    region: &str,
    delay: std::time::Duration,
) -> bool {
    let deadline = std::time::Instant::now() + delay;
    loop {
        match inbox.recv_timeout(deadline.saturating_duration_since(std::time::Instant::now())) {
            Ok(mut batch) => {
                batch.extend(inbox.try_iter().flatten());
                if let Some(region) = abyss::Region::from_host(region)
                    && notifier.observe_abyss(region, batch, notify::unix_now())
                {
                    break;
                }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => break,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return false,
        }
        if std::time::Instant::now() >= deadline {
            break;
        }
    }
    true
}

/// The item icons drawn with no dye though dyeable (their colours are not known), once icons can be loaded.
#[tauri::command]
fn dye_unknown_icons() -> Vec<String> {
    game::GAME_DIR
        .get()
        .map(|d| game::dye_unknown_icons(d))
        .unwrap_or_default()
}

/// The problems standing, for the status bar of a page that starts or comes back after they were told: kept files
/// found not to read or open since MMK started ([`fs::Found::told`]), and those told and not over yet
/// ([`web::Standing`]).
#[tauri::command]
fn problems(
    found: State<'_, Arc<fs::Found>>,
    standing: State<'_, web::Standing>,
) -> Vec<web::Problem> {
    standing.with_found(&found)
}

/// Whether skill and job icons can be loaded from icon://.
#[tauri::command]
fn icons_ready(state: State<'_, App>) -> bool {
    state.icons.load(Ordering::Relaxed)
}

/// Where other devices can open the meter.
#[tauri::command]
fn web_access(app: AppHandle) -> web::Access {
    web::access(&app)
}

/// Where the meter opens over https (on the tailnet), for a page opened over http to move to.
#[tauri::command]
fn web_https(app: AppHandle) -> Option<String> {
    web::https_origin(&app)
}

#[tauri::command]
fn web_role() -> bool {
    true
}

/// Tailscale is installed on this PC (its integration can be turned on).
#[tauri::command]
fn tailscale_installed() -> bool {
    tailscale::installed()
}

/// Where the NPCs who give part-time jobs and the moon gates they name stand: those the core ships with and those the
/// app has seen (places.rs). Asked for again as more are seen.
#[tauri::command]
fn place_spots(state: State<'_, App>) -> game::PlaceBook {
    let shipped = state
        .game
        .get()
        .map(|g| g.names.place_spots.clone())
        .unwrap_or_default();
    let t = state.engine.tracker.lock();
    let b = &t.character;
    let at = match (b.now.zone, b.at) {
        (Some(zone), Some((x, y))) => Some(game::Standing { zone, x, y }),
        _ => None,
    };
    game::PlaceBook {
        spots: b.places.merged(&shipped),
        at,
    }
}

/// Display names by table key, empty until read from the game client.
#[tauri::command]
fn game_names(state: State<'_, App>) -> Option<game::GameNames> {
    let (names, unknown) = rules::shown_names(state.game.get()?.names.clone());
    note_markers(&state, &unknown);
    Some(names)
}

commands::commands! {
    list_devices,
    detect_devices,
    // Nothing about this PC's adapters or the key.
    get_config => |app, args| commands::ok(get_config(app.state()).for_viewer()),
    // Only with the admin key (`Role::Admin`), and only the settings a viewer may change (`config::SETTINGS`).
    set_config => |app, args| set_config_remote(app, args).await,
    get_prefs => |app, args| commands::ok(get_prefs(app.state())),
    set_prefs,
    get_barter => |app, args| commands::ok(get_barter(app.state())),
    // The barter page's list: any viewer may change it.
    set_barter => |app, args| {
        let saved=set_barter(app.clone(), app.state(), args.get("barter")?).map_err(commands::Refused::Failed)?;
        commands::ok(saved)
    },
    dev::dev_replay,
    command_result,
    rotate_key,
    dev::dev_recordings,
    status => |app, args| commands::ok(status(app.state())),
    profile => |app, args| commands::ok(profile(app.state())),
    region_info => |app, args| commands::ok(region_info(app.state())),
    fights => |app, args| commands::ok(fights(app.state())),
    fight => |app, args| commands::ok(fight_view(&app, args.get("id")?, web::Stream::Web)),
    fight_detail => |app, args| commands::ok(fight_detail(app.state(), args.get("id")?, args.get("from")?, args.get("have")?, args.get("range")?)),
    delete_fights,
    export_fight,
    open_records_dir,
    // A saved fight played again by this viewer alone (its own clock); nothing else changes.
    replay_view => |app, args| commands::found(replay_view(app.state(), args.get("id")?, args.get("at")?)),
    replay_detail => |app, args| commands::found(replay_detail(app.state(), args.get("id")?, args.get("at")?, args.get("range")?)),
    fight_hits => |app, args| commands::found(fight_hits(app.state(), args.get("id")?, args.get("who")?).await),
    game_names => |app, args| commands::ok(game_names(app.state())),
    place_spots => |app, args| commands::ok(place_spots(app.state())),
    icons_ready => |app, args| commands::ok(icons_ready(app.state())),
    // The problems standing (kept files found not to read or open, and those told and not over), for the status bar
    // of a page that starts or comes back later.
    problems => |app, _args| commands::ok(problems(app.state(), app.state())),
    dye_unknown_icons,
    progress => |app, args| commands::ok(progress(app.state())),
    progress_now => |app, args| commands::ok(progress_now(app.state())),
    character => |app, args| commands::ok(character(app.state())),
    guild_chat => |app, args| commands::ok(guild_chat(app.state(), app.state(), args.get("q")?)),
    guild_chat_guilds => |app, _args| commands::ok(guild_chat_guilds(app.state(), app.state())),
    notifications => |app, args| commands::ok(notifications(app, args.get("device")?)),
    // This device's own: any viewer.
    notify_device => |app, args| {
        notify_device(app, args.get("id")?, args.get("lang")?, args.get("browser")?, args.get("prefs")?).map_err(commands::Refused::Args)?;
        commands::ok(())
    },
    // A phone's own Web Push subscription: any viewer.
    push_key => |app, args| commands::ok(push_key(app)),
    push_subscribe => |app, args| {
        push_subscribe(app, args.get("id")?, args.get("subscription")?).map_err(commands::Refused::Args)?;
        commands::ok(())
    },
    push_unsubscribe => |app, args| {
        push_unsubscribe(app, args.get("id")?);
        commands::ok(())
    },
    push_status => |app, args| commands::ok(push_status(app, args.get("id")?)),
    push_test => |app, args| commands::ok(push_test(app, args.get("id")?).map_err(commands::Refused::Failed)?),
    // The floating windows are the host's own.
    overlay::overlay_take,
    overlay::overlay_edit,
    overlay::overlay_place,
    overlay::overlay_stage,
    overlay::overlay_hits,
    overlay::overlay_idle,
    notify_try => |app, args| {
        if !args.authorized(&app.state::<App>().config.lock()) {
            return Err(commands::Refused::Forbidden(Msg::key("err.web.adminKeyNeeded")));
        }
        commands::ok(notify_try(app.clone(), args.get("channels")?))
    },
    open_captures_dir,
    web_access,
    web_https => |app, args| commands::ok(web_https(app)),
    // Whether this caller has the admin key (the app's own window always does).
    web_role => |app, args| commands::ok(args.admin()),
    tailscale_installed,
    // For 關於, which a viewer shows too: what the host runs.
    build_info => |app, args| commands::ok(build_info()),
    update::check_update,
    update::update_state,
    update::install_update,
}

use config::GAME_EXE;

/// On auto, when only another service's client runs: remember it and start MMK again to follow it (each service
/// has its own fights and game data, opened at start). True when MMK is about to exit.
fn switch_region(app: &AppHandle) -> bool {
    let st = app.state::<App>();
    if region::known(&st.config.lock().region).is_some() {
        return false;
    }
    let running = region::running();
    let Some(&other) = running
        .first()
        .filter(|_| !running.contains(&st.region.region))
    else {
        return false;
    };
    log::info(format_args!(
        "service: the {other} client runs; starting again to follow it"
    ));
    *st.last_region.lock() = other.into();
    if let Err(e) = st.last_region.save() {
        log::warn(format_args!("last region: {e}"));
        return false;
    }
    update::restart(app)
}

/// The game's services: which one MMK follows, and which clients run.
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
struct RegionInfo {
    /// The one followed this run ("tw", "jp").
    active: String,
    /// The setting it was chosen by ("auto", "tw", "jp").
    setting: String,
    /// The services whose client runs now.
    running: Vec<String>,
}

/// What this run is: the app's build and the core it loaded (for 關於, on the host and in a viewer).
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
struct BuildInfo {
    /// The app's version (semver).
    version: String,
    /// The commit it was built from.
    commit: String,
    /// The core in use; none while there is none.
    core: Option<CoreBuild>,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
struct CoreBuild {
    /// The core's own version (semver).
    version: String,
}

fn build_info_of(core: Option<&wire::CoreInfo>) -> BuildInfo {
    BuildInfo {
        version: env!("CARGO_PKG_VERSION").into(),
        commit: COMMIT.into(),
        core: core.map(|i| CoreBuild {
            version: i.core_version.clone(),
        }),
    }
}

#[tauri::command]
fn build_info() -> BuildInfo {
    build_info_of(mmk_core::get().as_deref().map(|d| &d.info))
}

#[tauri::command]
fn region_info(state: State<'_, App>) -> RegionInfo {
    RegionInfo {
        active: state.region.region.into(),
        setting: state.config.lock().region.clone(),
        running: region::running().into_iter().map(String::from).collect(),
    }
}

/// Capture only while the game runs: start when it appears, stop when it exits. Until game traffic is
/// found, detection is retried every few seconds; after an error, when the game starts again (or when a setting
/// capture uses is saved, `change_config`). With `MMK_REPLAY`, the recording plays once instead.
fn watch_game(app: AppHandle) {
    std::thread::spawn(move || {
        let mut was = None;
        loop {
            if replay().is_some() {
                let st = app.state::<App>();
                if !st.engine.is_running() && st.engine.status.lock().state != engine::State::Error
                {
                    if let Err(e) = start_capture(&app) {
                        crate::log::error(format_args!("replay: cannot start: {e:?}"));
                    }
                }
                was = None;
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }
            let up = sysstat::process_running(GAME_EXE);
            let st = app.state::<App>();
            if up && switch_region(&app) {
                return;
            }
            let started = up && was == Some(false);
            if was != Some(up) {
                was = Some(up);
                if !up {
                    st.engine
                        .wait_for_game(&app, Msg::key("status.waitingForGameStart"));
                }
            }
            let failed = st.engine.status.lock().state == engine::State::Error;
            if up && (started || !failed) && !st.engine.is_running() {
                if let Err(e) = start_capture(&app) {
                    crate::log::warn(format_args!("capture: {e}"));
                }
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}

/// `MMK.exe --web on|off`: the remote view turned on or off in the MMK already running (handed to it by the
/// single-instance check), as the setting does, without showing its window. Lets another build take the port
/// for a while (testing another build on a phone) while this one keeps capturing.
fn web_arg(args: &[String]) -> Option<bool> {
    let i = args.iter().position(|a| a == "--web")?;
    match args.get(i + 1)?.as_str() {
        "on" => Some(true),
        "off" => Some(false),
        _ => None,
    }
}

/// `MMK.exe --quit`: the MMK already running quits, as from the tray's 結束 (the fight in progress is kept).
/// For replacing the exe with a new build.
fn quit_arg(args: &[String]) -> bool {
    args.iter().any(|a| a == "--quit")
}

fn cli_web_config(config: &config::KeptFile<Config>, on: bool) -> Option<Config> {
    let mut c = config.lock();
    if config.reserved() {
        return None;
    }
    c.web_enabled = on;
    Some(c.clone())
}

fn set_web_enabled(app: &AppHandle, on: bool) {
    let st = app.state::<App>();
    let Some(c) = cli_web_config(&st.config, on) else {
        log::warn(format_args!("web: --web ignored while settings await save"));
        return;
    };
    web::apply(
        app,
        c.web_enabled,
        c.web_port,
        &c.web_key,
        c.admin_key(),
        c.web_tailscale,
    );
    if let Err(e) = save_config(&st) {
        log::warn(format_args!("config: {e}"));
    }
    tray::refresh(app);
    web::emit(app, "config", ());
    log::info(format_args!(
        "web: turned {} from the command line",
        if on { "on" } else { "off" }
    ));
}

/// What of the window is kept: where it was and how big.
/// The commit this was built from (build.rs).
pub(crate) const COMMIT: &str = env!("MMK_COMMIT");

const WINDOW_STATE: tauri_plugin_window_state::StateFlags =
    tauri_plugin_window_state::StateFlags::SIZE
        .union(tauri_plugin_window_state::StateFlags::POSITION)
        .union(tauri_plugin_window_state::StateFlags::MAXIMIZED);

/// What `--version` prints: one line of JSON.
fn version_line(version: &str, identifier: &str) -> String {
    serde_json::json!({ "version": version, "commit": COMMIT, "identifier": identifier })
        .to_string()
}

pub fn run() {
    // `MMK.exe --rebuild …`: a history made again from captures, without a window; the MMK running goes on.
    if let Some(a) = rebuild::args(&std::env::args().collect::<Vec<_>>()) {
        std::process::exit(match a {
            Ok(a) => rebuild::main(a),
            Err(e) => {
                eprintln!("--rebuild: {e}");
                2
            }
        });
    }
    let context = tauri::generate_context!();
    // `MMK.exe --version`: what this build is, for the scripts that put it in place, and nothing else.
    if std::env::args().any(|a| a == "--version") {
        // Not println!: that panics when whoever asked has already closed the pipe.
        use std::io::Write;
        let _ = writeln!(
            std::io::stdout(),
            "{}",
            version_line(
                &context.package_info().version.to_string(),
                &context.config().identifier
            )
        );
        return;
    }
    // Two settings are needed before the app exists (the WebView's switches, the log on stderr): read from the file as
    // it is now (`config::early`); the app's own loading of it comes later.
    let early = config::early();
    log::set_stderr(early.logs_to_stderr());
    let debugging = debugging::guard(early.debugs_webview());
    update::after_start();
    tauri::Builder::default()
        // One instance: a second one would capture and save the same fights again, and its WebView
        // would run inside the first one's processes. Starting it again brings the window forward.
        // When it was closed to the tray, the window is made again, outside the message handler the
        // plugin calls this from.
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if quit_arg(&args) {
                log::info(format_args!("quitting: asked from the command line"));
                app.exit(0);
                return;
            }
            if let Some(on) = web_arg(&args) {
                set_web_enabled(app, on);
                return;
            }
            let app = app.clone();
            std::thread::spawn(move || show_main_window(&app));
        }))
        // Open where and as big as it was last closed.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(WINDOW_STATE)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .register_uri_scheme_protocol("icon", |_, req| game::icon_response(req.uri().path()))
        .setup(move |app| {
            // `--web on|off` and `--quit` are for an MMK already running; with none, there is nothing to do.
            let args: Vec<String> = std::env::args().collect();
            if web_arg(&args).is_some() || quit_arg(&args) {
                std::process::exit(0);
            }
            let data_dir = data_dir(app.handle())?;
            log::init(&data_dir);
            let found = open_data(&data_dir);
            found.listen(app.handle());
            app.manage(found.clone());
            // Problems told from now on are kept for the pages that ask later, and told to those listening.
            let standing = web::Standing::default();
            standing.listen(app.handle());
            app.manage(standing);
            if let Some(line) = debugging::told(&debugging) {
                log::warn(format_args!("{line}"));
            }
            let kept_config =
                config::KeptFile::<Config>::load(data_dir.join("config.json"), "config", &found);
            let settings = open_settings(&data_dir, &kept_config);
            let mut config = kept_config.lock().clone().clamped();
            let new_key = config.web_key.is_empty();
            if new_key {
                config.web_key = web::new_key();
            }
            app.manage(web::Hub::new());
            app.manage(sysstat::WebViews::default());
            let web = (
                config.web_enabled,
                config.web_port,
                config.web_key.clone(),
                config.admin_key().to_string(),
                config.web_tailscale,
            );
            let game = Arc::new(OnceLock::new());
            let icons = Arc::new(AtomicBool::new(false));
            let cache_dir = dev::cache_dir(app.handle(), &data_dir);
            // The service followed this run: each keeps its own fights, world and game data.
            let running = region::running();
            let last_region = config::KeptFile::<String>::load(
                data_dir.join("last-region.json"),
                "last region",
                &found,
            );
            let last = last_region.lock().clone();
            let dirs = region::Dirs::new(
                region::resolve(&config.region, &last, &running),
                &data_dir,
                &cache_dir,
            );
            log::info(format_args!(
                "service {} (setting {}, running {running:?})",
                dirs.region, config.region
            ));
            let remember = last != dirs.region;
            if remember {
                *last_region.lock() = dirs.region.into();
            }
            let default_captures_dir = dirs.captures();
            // Each account's data apart (profile.rs): none known until the game tells whose it is.
            let store = profile::Store::open(
                dirs.profiles(),
                dirs.region,
                retention_at_open(&config, kept_config.trusted),
                found.clone(),
            );
            let engine = Engine::with_settings(store, &config, &default_captures_dir);
            dev::replay_from_env();
            let (notices, inbox) = std::sync::mpsc::channel::<Vec<abyss::Input>>();
            app.manage(abyss::transport::Host::new(
                dirs.region,
                notices.clone(),
                engine.status.clone(),
            ));
            app.manage(notices);
            abyss::transport::Host::configure(app.handle(), &config);
            let views = app.state::<sysstat::WebViews>().inner().clone();
            match sysstat::start(engine.status.clone(), views) {
                Ok(worker) => {
                    app.manage(worker);
                }
                Err(e) => log::warn(format_args!("usage: could not start sampling: {e}")),
            }
            let game_dir = game::GAME_DIR.get_or_init(|| dirs.game()).clone();
            // The core: kept or downloaded (core_dl.rs); the game data is read through it once it is there.
            {
                let (a, game, icons, tracker, r) = (
                    app.handle().clone(),
                    game.clone(),
                    icons.clone(),
                    engine.tracker.clone(),
                    dirs.region,
                );
                core_dl::start(data_dir.join("core"), move || {
                    abyss::transport::Host::refresh(&a);
                    game::load_game(
                        a.clone(),
                        game.clone(),
                        game_dir.clone(),
                        r,
                        icons.clone(),
                        tracker.clone(),
                    )
                });
            }
            let gpu = config.gpu_acceleration;
            let in_tray = config.start_in_tray;
            // Web Push's key and subscriptions, and the notices' list and devices, are the host's and the devices' (not a game
            // account's): the data folder itself.
            app.manage(push::Push::load(data_dir.join("push.json"), &found));
            app.manage(overlay::Overlay::default());
            app.manage(notify::Notifier::new(
                data_dir.join("notify.json"),
                vec![
                    Box::new(web::InApp(app.handle().clone())),
                    Box::new(notify_native::Native(app.handle().clone())),
                    Box::new(overlay::Notices(app.handle().clone())),
                    Box::new(push::WebPush(app.handle().clone())),
                ],
                &found,
            ));
            let st = App {
                commands: commands::CommandKind::ALL.map(|kind| {
                    Mutex::new(config::OperationLog::open(
                        data_dir.join(format!("command-{}.json", kind.field())),
                    ))
                }),
                settings: Mutex::new(settings),
                engine,
                region: dirs,
                default_captures_dir,
                game,
                icons,
                config: {
                    *kept_config.lock() = config;
                    kept_config
                },
                prefs: config::KeptFile::load(data_dir.join("prefs.json"), "prefs", &found),
                last_region,
                // The account's, once it is known (`profile_changed`).
                barter: Mutex::default(),
                gpu,
                replays: Default::default(),
                drift: Default::default(),
                starter: Default::default(),
            };
            app.manage(st);
            // The window's thread, which runs the windows, the tray and the commands that are not async, is watched:
            // stuck, the log says so with the locks held then, and a dump shows where every thread is.
            let (post, probe) = (app.handle().clone(), app.handle().clone());
            watchdog::main_thread(
                move |task| post.run_on_main_thread(task).is_ok(),
                move || {
                    let st = probe.state::<App>();
                    vec![
                        ("config", st.config.is_locked()),
                        ("tracker", st.engine.tracker.is_locked()),
                        ("store", st.engine.store().is_locked()),
                        ("status", st.engine.status.is_locked()),
                    ]
                },
                data_dir.join("hangs"),
            );
            // Only now: requests from pages left open (the app restarting) use the state above.
            web::apply(app.handle(), web.0, web.1, &web.2, &web.3, web.4);
            tray::create(app.handle())?;
            if !in_tray {
                open_main_window(app.handle(), gpu)?;
            }
            if new_key {
                // A new key not kept changes on the next start: told in the log.
                if let Err(e) = save_config(&app.state::<App>()) {
                    log::error(format_args!("config: the new settings were not saved: {e}"));
                }
            }
            if remember && let Err(e) = app.state::<App>().last_region.save() {
                log::warn(format_args!("last region: not saved at start: {e}"));
            }
            watch_game(app.handle().clone());
            update::watch(app.handle().clone());
            watch_notices(app.handle().clone(), inbox);
            overlay::apply(app.handle());
            Ok(())
        })
        // Also in: web.rs `call` (the read-only ones, for other devices), src/lib/backend.ts `api`, src/dev/mock.ts.
        .invoke_handler(invoke_handler())
        .build(context)
        .expect("error while running MMK")
        .run(|app, ev| match ev {
            // The last window was closed: keep running in the tray. That window may be the panels' (main window in
            // the tray, a notice closed), so closing the main window quits through its own handler
            // (open_main_window), as quitting from the tray or for an update does: with a code, and goes ahead.
            tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } => {
                api.prevent_exit();
                // Where the window was, kept should MMK not get to quit normally.
                use tauri_plugin_window_state::AppHandleExt;
                if let Err(e) = app.save_window_state(WINDOW_STATE) {
                    log::warn(format_args!("window state: {e}"));
                }
            }
            // Keep the fight in progress.
            tauri::RunEvent::Exit => {
                if let Some(worker) = app.try_state::<sysstat::UsageWorker>() {
                    worker.stop();
                }
                let st = app.state::<App>();
                st.engine.shutdown();
            }
            _ => {}
        });
}

/// What this run keeps in `data_dir` is begun: kept files found not to read or open, from the first read on, are kept
/// in the `Found` returned (told to pages once it listens, and asked for by those that start later: `problems`),
/// and the start is noted for `--rebuild`, which tells by it whether the app started again between two captures.
fn open_data(data_dir: &std::path::Path) -> Arc<fs::Found> {
    let found = Arc::new(fs::Found::default());
    starts::record(data_dir, &found);
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_once_queries_never_reinstall_after_launch_failure() {
        use commands::{CommandKind, Ticket, command_once, command_status};
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("update.json");
        let log = Mutex::new(config::OperationLog::open(path.clone()));
        let ticket = Ticket {
            id: web::new_key(),
            version: log.lock().next.clone(),
        };
        let kind = CommandKind::Update;
        let mut executions = 0;
        let mut query_executions = 0;
        let mut reinstalls = 0;
        let first = command_once(&log, kind, ticket.clone(), |record| {
            executions += 1;
            update::install_and_start(record, || Ok(()), |_| false);
        });
        assert_eq!(first.outcome, "partial");
        assert_eq!(first.record.unwrap().restart, "failed");
        let query = command_status(&log.lock(), kind, Some(&ticket));
        assert_eq!(query.outcome, "partial");
        assert_eq!(query.record.unwrap().id, ticket.id);
        command_once(&log, kind, ticket.clone(), |_| query_executions += 1);
        let fresh = Ticket {
            id: web::new_key(),
            version: log.lock().next.clone(),
        };
        command_once(&log, kind, fresh, |_| reinstalls += 1);
        assert_eq!(executions, 1);
        assert_eq!(query_executions, 0);
        assert_eq!(reinstalls, 0);
        let reopened = config::OperationLog::open(path);
        assert!(command_status(&reopened, kind, Some(&ticket)).ended);
        assert_eq!(
            command_status(&reopened, kind, Some(&ticket)).outcome,
            "partial"
        );
    }

    #[test]
    fn command_once_in_flight_does_not_block_queries_or_repeat_effects() {
        use commands::{CommandKind, Ticket, command_once, command_status};
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("replay.json");
        let log = Mutex::new(config::OperationLog::open(path.clone()));
        let ticket = Ticket {
            id: web::new_key(),
            version: log.lock().next.clone(),
        };
        let kind = CommandKind::Replay;
        let first = command_once(&log, kind, ticket.clone(), |record| {
            let pending = command_status(&log.lock(), kind, Some(&ticket));
            assert_eq!(pending.outcome, "unknown");
            assert!(!pending.ended);
            let another = Ticket {
                id: web::new_key(),
                version: pending.next,
            };
            assert_eq!(
                command_once(&log, kind, another, |_| panic!("pending")).outcome,
                "unknown"
            );
            let after_exit = command_status(
                &config::OperationLog::open(path.clone()),
                kind,
                Some(&ticket),
            );
            assert!(after_exit.ended);
            assert_eq!(after_exit.outcome, "unknown");
            record.applied = true;
            record.restart = "ok".into();
        });
        assert_eq!(first.outcome, "ok");
        assert_eq!(
            command_status(&log.lock(), kind, Some(&ticket)).outcome,
            "ok"
        );
        let newer = Ticket {
            id: web::new_key(),
            version: first.next,
        };
        assert_eq!(
            command_once(&log, kind, newer, |r| r.rejected = true).outcome,
            "failed"
        );
        let stale = command_once(&log, kind, ticket, |_| panic!("stale"));
        assert!(stale.ended);
        assert_eq!(stale.outcome, "unknown");
        let unavailable = temp.path().join("unwritable.json");
        let blocked = Mutex::new(config::OperationLog::open(unavailable.clone()));
        std::fs::create_dir(unavailable).unwrap();
        let request = Ticket {
            id: web::new_key(),
            version: blocked.lock().next.clone(),
        };
        assert_eq!(
            command_once(&blocked, kind, request.clone(), |_| panic!("no receipt")).outcome,
            "failed"
        );
        let refused = command_status(&blocked.lock(), kind, Some(&request));
        assert_eq!(refused.outcome, "failed");
        assert_ne!(refused.next, request.version);
    }

    #[test]
    fn command_once_key_rotation_keeps_the_other_key_and_refuses_reserved_writes() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("config.json");
        let config =
            config::KeptFile::<Config>::load(path.clone(), "config", &fs::Found::default());
        *config.lock() = Config {
            web_enabled: true,
            web_admin: true,
            web_key: "view".into(),
            web_admin_key: "admin".into(),
            ..Default::default()
        };
        assert!(config.rotate_key(false).is_some());
        let view = config.lock().web_key.clone();
        assert_ne!(view, "view");
        assert_eq!(config.lock().web_admin_key, "admin");
        assert!(config.rotate_key(true).is_some());
        let saved: Config = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert_eq!(saved.web_key, view);
        assert_ne!(saved.web_admin_key, "admin");
        assert!(
            saved
                .checked_changes(
                    &serde_json::from_value(serde_json::json!({"webKey":view})).unwrap(),
                    &serde_json::from_value(serde_json::json!({"webKey":"view"})).unwrap(),
                    false
                )
                .is_err()
        );
        config.reserve("unsaved");
        assert!(config.rotate_key(false).is_none());
        assert_eq!(config.lock().web_key, view);
        assert!(config.reserved());
        config.save_for(Some("unsaved")).unwrap();
        config.lock().web_admin = false;
        assert!(config.rotate_key(true).is_none());
        assert_eq!(config.lock().web_admin_key, saved.web_admin_key);
        let failed = config::KeptFile::<Config>::load(
            temp.path().join("missing").join("config.json"),
            "config",
            &fs::Found::default(),
        );
        *failed.lock() = saved;
        std::fs::create_dir_all(failed.path()).unwrap();
        assert!(failed.rotate_key(false).is_none());
        assert_eq!(failed.lock().web_key, view);
        assert!(!failed.reserved());
    }

    #[test]
    fn first_start_requires_an_answer_and_only_publishes_saved_choices() {
        use serde_json::json;
        for first in [None, Some(json!(null)), Some(json!(false))] {
            for share in [true, false] {
                let temp = tempfile::tempdir().unwrap();
                let dir = temp.path();
                let path = dir.join("config.json");
                let mut old = serde_json::to_value(Config::default()).unwrap();
                old["idleSecs"] = json!(71);
                old["abyssShare"] = json!(true);
                old["abyssSubscribe"] = json!(false);
                old.as_object_mut().unwrap().remove("firstStart");
                if let Some(value) = first.clone() {
                    old["firstStart"] = value;
                }
                std::fs::write(&path, old.to_string()).unwrap();
                let open = || {
                    config::KeptFile::<Config>::load(path.clone(), "config", &fs::Found::default())
                };
                let file = open();
                let mut logs = open_settings(dir, &file);
                let pending = serde_json::to_value(file.lock().clone()).unwrap();
                assert_eq!(pending["idleSecs"], 71.0);
                assert_eq!(pending["firstStart"], false);
                assert_eq!(pending["abyssShare"], false);
                assert!(pending.get("abyssSubscribe").is_none());
                let prefs = config::KeptFile::<Option<Prefs>>::load(
                    dir.join("prefs.json"),
                    "prefs",
                    &fs::Found::default(),
                );
                let submit = |log: &mut config::OperationLog| {
                    let request = json!({"operation":"apply","id":"0123456789abcdef0123456789abcdef","version":log.next,
                        "base":{"firstStart":false, "abyssShare":false},"changes":{"firstStart":true,"abyssShare":share}});
                    submit_settings(
                        log,
                        (&file, &prefs),
                        serde_json::from_value(request).unwrap(),
                        None,
                        SettingsLive {
                            active: "tw",
                            automatic: "tw",
                            live_port: None,
                            capturing: false,
                            follows: false,
                        },
                        |c, _| {
                            let saved: serde_json::Value =
                                serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
                            assert_eq!(saved["firstStart"], true);
                            assert_eq!(saved["abyssShare"], share);
                            assert_eq!(c.abyss_share, share);
                            None
                        },
                        |_| panic!(),
                    )
                };
                std::fs::rename(&path, dir.join("old")).unwrap();
                std::fs::create_dir(&path).unwrap();
                assert_eq!(submit(&mut logs[0]).outcome, "failed");
                assert_eq!(serde_json::to_value(file.lock().clone()).unwrap(), pending);
                assert!(!file.reserved());
                std::fs::remove_dir(&path).unwrap();
                std::fs::rename(dir.join("old"), &path).unwrap();
                let retry = open();
                let _ = open_settings(dir, &retry);
                assert!(!retry.lock().abyss_share);
                assert_eq!(submit(&mut logs[0]).outcome, "ok");
                let again = open();
                let _ = open_settings(dir, &again);
                let saved = serde_json::to_value(again.lock().clone()).unwrap();
                assert_eq!(saved["firstStart"], true);
                assert_eq!(saved["abyssShare"], share);
                assert_eq!(saved["idleSecs"], 71.0);
                assert_eq!(saved["notify"], pending["notify"]);
                assert!(!prefs.path().exists());
            }
        }
    }

    #[test]
    fn settings_recovery_failed_consent_save_cannot_reenable_after_restart() {
        use serde_json::json;
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let open = || {
            config::KeptFile::<Config>::load(
                dir.join("config.json"),
                "config",
                &fs::Found::default(),
            )
        };
        let file = open();
        file.lock().abyss_share = true;
        file.lock().first_start = true;
        file.save().unwrap();
        let prefs = config::KeptFile::<Option<Prefs>>::load(
            dir.join("prefs.json"),
            "prefs",
            &fs::Found::default(),
        );
        let mut logs = open_settings(dir, &file);
        let submit = |log: &mut config::OperationLog, file: &config::KeptFile<Config>, input| {
            submit_settings(
                log,
                (file, &prefs),
                serde_json::from_value(input).unwrap(),
                None,
                SettingsLive {
                    active: "tw",
                    automatic: "tw",
                    live_port: None,
                    capturing: false,
                    follows: false,
                },
                |_, _| None,
                |_| panic!(),
            )
        };
        let id = "0123456789abcdef0123456789abcdef";
        let revoke = json!({"operation":"apply","id":id,"version":logs[0].next,
            "base":{"abyssShare":true},"changes":{"abyssShare":false}});
        std::fs::rename(file.path(), dir.join("old")).unwrap();
        std::fs::create_dir(file.path()).unwrap();
        assert_eq!(submit(&mut logs[0], &file, revoke).outcome, "partial");
        std::fs::remove_dir(file.path()).unwrap();
        std::fs::rename(dir.join("old"), file.path()).unwrap();
        let reopened = open();
        assert!(reopened.lock().abyss_share);
        let mut logs = open_settings(dir, &reopened);
        assert!(!reopened.lock().abyss_share);
        assert!(reopened.lock().first_start);
        // Replacing the only receipt with an unrelated preferences edit
        // must not resurrect the previous grant on a second restart.
        let edit = json!({"operation":"apply","id":id,"version":logs[0].next,
            "prefsBase":{"showPets":true},"prefs":{"showPets":false}});
        std::fs::rename(reopened.path(), dir.join("old")).unwrap();
        std::fs::create_dir(reopened.path()).unwrap();
        assert_eq!(
            submit(&mut logs[0], &reopened, edit.clone()).outcome,
            "failed"
        );
        assert_eq!(logs[0].record.as_ref().unwrap().config, "failed");
        std::fs::remove_dir(reopened.path()).unwrap();
        std::fs::rename(dir.join("old"), reopened.path()).unwrap();
        assert_eq!(submit(&mut logs[0], &reopened, edit).outcome, "ok");
        let again = open();
        let _ = open_settings(dir, &again);
        assert!(!again.lock().abyss_share);
        assert!(again.lock().first_start);
    }

    #[test]
    fn settings_recovery_interrupted_consent_only_suppresses_affected_choices() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let file = config::KeptFile::<Config>::load(
            dir.join("config.json"),
            "config",
            &fs::Found::default(),
        );
        for (applied, result, expected) in [
            (false, "unknown", false),
            (true, "failed", false),
            (true, "ok", true),
        ] {
            file.lock().abyss_share = true;
            file.lock().first_start = true;
            let log = config::OperationLog::open(dir.join("settings-local.json"));
            assert!(log.write(&config::OperationRecord {
                target: "local".into(),
                fields: vec!["abyssShare".into()],
                applied,
                config: result.into(),
                ..Default::default()
            }));
            let _ = open_settings(dir, &file);
            assert!(file.lock().first_start);
            assert_eq!(file.lock().abyss_share, expected);
        }
    }

    #[test]
    fn settings_recovery_unrelated_saved_config_change_does_not_orphan_prefs() {
        use serde_json::json;
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let found = fs::Found::default();
        let config = config::KeptFile::<Config>::load(path.join("config.json"), "config", &found);
        let prefs =
            config::KeptFile::<Option<Prefs>>::load(path.join("prefs.json"), "prefs", &found);
        let mut local = config::OperationLog::open(path.join("local.json"));
        let mut remote = config::OperationLog::open(path.join("remote.json"));
        *config.lock() = Config {
            web_enabled: true,
            web_admin: true,
            web_admin_key: "manager".into(),
            ..Default::default()
        };
        std::fs::create_dir(prefs.path()).unwrap();
        let args = commands::Args::parse("{}")
            .unwrap()
            .with_admin(Some("manager"));
        let id = "0123456789abcdef0123456789abcdef";
        let run = |log: &mut config::OperationLog, input, auth| {
            submit_settings(
                log,
                (&config, &prefs),
                serde_json::from_value(input).unwrap(),
                auth,
                SettingsLive {
                    active: "tw",
                    automatic: "tw",
                    live_port: None,
                    capturing: false,
                    follows: false,
                },
                |_, _| None,
                |_| panic!(),
            )
        };
        let version = local.next.clone();
        let apply = json!({"operation":"apply","id":id,"version":version,"base":{"idleSecs":20},"changes":{"idleSecs":22},"prefsBase":{"showPets":true},"prefs":{"showPets":false}});
        assert_eq!(run(&mut local, apply, None).outcome, "partial");
        assert!(prefs.reserved());
        let edit = json!({"operation":"apply","id":id,"version":remote.next,"base":{"idleSecs":22},"changes":{"idleSecs":44}});
        assert_eq!(run(&mut remote, edit, Some(&args)).outcome, "ok");
        assert!(
            local.current(&config.lock(), prefs.lock().as_ref().unwrap()),
            "pending prefs lost their owner"
        );
        let actual = std::fs::read(config.path()).unwrap();
        assert_eq!(
            serde_json::from_slice::<Config>(&actual).unwrap().idle_secs,
            44.
        );
        std::fs::remove_dir(prefs.path()).unwrap();
        let status = run(
            &mut local,
            json!({"operation":"query","version":version,"id":id}),
            None,
        );
        assert!(!status.ended);
        assert_eq!(status.outcome, "partial");
        assert!(!prefs.path().exists());
        let result = run(
            &mut local,
            json!({"operation":"save","version":version,"id":id}),
            None,
        );
        assert_eq!(result.outcome, "ok");
        assert!(!prefs.reserved());
        assert_eq!(std::fs::read(config.path()).unwrap(), actual);
        assert!(
            !serde_json::from_slice::<Prefs>(&std::fs::read(prefs.path()).unwrap())
                .unwrap()
                .show_pets
        );
        let edit = json!({"operation":"apply","id":id,"version":local.next,"prefsBase":{"showPets":false},"prefs":{"showPets":true}});
        assert_eq!(run(&mut local, edit, None).outcome, "ok");
        assert_eq!(std::fs::read(config.path()).unwrap(), actual);
    }

    #[test]
    fn settings_recovery_no_traffic_allows_correcting_the_saved_port() {
        use serde_json::json;
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let found = fs::Found::default();
        let config = config::KeptFile::<Config>::load(path.join("config.json"), "config", &found);
        let prefs =
            config::KeptFile::<Option<Prefs>>::load(path.join("prefs.json"), "prefs", &found);
        let mut log = config::OperationLog::open(path.join("result.json"));
        let id = "0123456789abcdef0123456789abcdef";
        let version = log.next.clone();
        let run = |log: &mut config::OperationLog, input, capturing| {
            submit_settings(
                log,
                (&config, &prefs),
                serde_json::from_value(input).unwrap(),
                None,
                SettingsLive {
                    active: "tw",
                    automatic: "tw",
                    live_port: Some(16000),
                    capturing,
                    follows: false,
                },
                |_, _| None,
                |_| config::Restart::NoLaunch,
            )
        };
        let wrong = json!({"operation":"apply","id":id,"version":version,"changes":{"port":16001},"base":{"port":16000},"confirmed":true,"risks":["port"]});
        let no_traffic = run(&mut log, wrong, true);
        assert_eq!(no_traffic.outcome, "partial");
        assert!(no_traffic.ended);
        let query = run(
            &mut log,
            json!({"operation":"query","version":version,"id":id}),
            false,
        );
        assert!(query.ended);
        assert_eq!(query.record.unwrap().restart, "notStarted");
        let correct = json!({"operation":"apply","id":"12345678123456781234567812345678","version":query.next,"changes":{"port":16000},"base":{"port":16001}});
        assert_eq!(run(&mut log, correct, false).outcome, "ok");
        assert_eq!(
            serde_json::from_slice::<Config>(&std::fs::read(config.path()).unwrap())
                .unwrap()
                .port,
            16000
        );
    }

    #[test]
    fn settings_recovery_queued_start_is_unknown_until_actual_failure() {
        use serde_json::json;
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let found = fs::Found::default();
        let config = config::KeptFile::<Config>::load(path.join("config.json"), "config", &found);
        let prefs =
            config::KeptFile::<Option<Prefs>>::load(path.join("prefs.json"), "prefs", &found);
        let mut log = config::OperationLog::open(path.join("result.json"));
        let version = log.next.clone();
        let id = "0123456789abcdef0123456789abcdef";
        let run = |log: &mut config::OperationLog, input| {
            submit_settings(
                log,
                (&config, &prefs),
                serde_json::from_value(input).unwrap(),
                None,
                SettingsLive {
                    active: "tw",
                    automatic: "tw",
                    live_port: Some(16000),
                    capturing: true,
                    follows: false,
                },
                |_, _| None,
                |_| config::Restart::Pending,
            )
        };
        let request = json!({"operation":"apply","id":id,"version":version,"changes":{"port":16001},"base":{"port":16000},"confirmed":true,"risks":["port"]});
        assert_eq!(run(&mut log, request).outcome, "unknown");
        let query = json!({"operation":"query","id":id,"version":version});
        let raw = std::fs::read(path.join("result.json")).unwrap();
        assert_eq!(run(&mut log, query.clone()).outcome, "unknown");
        assert_eq!(std::fs::read(path.join("result.json")).unwrap(), raw);
        log.finish_capture("wrong", &version, true.into());
        assert_eq!(run(&mut log, query.clone()).outcome, "unknown");
        log.finish_capture(id, &version, false.into());
        let result = run(&mut log, query);
        assert_eq!(result.outcome, "partial");
        assert_eq!(result.record.unwrap().restart, "failed");
    }

    #[test]
    fn settings_recovery_confirmation_covers_only_reviewed_effects() {
        let temp = tempfile::tempdir().unwrap();
        let found = fs::Found::default();
        let config =
            config::KeptFile::<Config>::load(temp.path().join("config.json"), "config", &found);
        let prefs = config::KeptFile::<Option<Prefs>>::load(
            temp.path().join("prefs.json"),
            "prefs",
            &found,
        );
        let mut log = config::OperationLog::open(temp.path().join("result.json"));
        let version = log.next.clone();
        // The form confirmed cleanup while idle. Capture was live by admission.
        let request = serde_json::json!({"operation":"apply","id":"12345678123456781234567812345678","version":version,"changes":{"historyDays":7,"port":16001},"base":{"historyDays":30,"port":16000},"confirmed":true,"risks":["days"]});
        let reply = submit_settings(
            &mut log,
            (&config, &prefs),
            serde_json::from_value(request).unwrap(),
            None,
            SettingsLive {
                active: "tw",
                automatic: "tw",
                live_port: Some(16000),
                capturing: true,
                follows: false,
            },
            |_, _| panic!("cleanup"),
            |_| panic!("restart"),
        );
        assert_eq!(reply.outcome, "failed");
        assert_eq!(config.lock().history_days, 30);
        assert!(!config.path().exists() && log.record.is_none());
    }

    #[test]
    fn settings_recovery_other_authority_cannot_commit_unsaved_config() {
        use serde_json::json;
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let found = fs::Found::default();
        let config = config::KeptFile::<Config>::load(path.join("config.json"), "config", &found);
        let prefs =
            config::KeptFile::<Option<Prefs>>::load(path.join("prefs.json"), "prefs", &found);
        let mut local = config::OperationLog::open(path.join("local.json"));
        let mut remote = config::OperationLog::open(path.join("remote.json"));
        *config.lock() = Config {
            web_enabled: false,
            web_admin: true,
            web_admin_key: "manager".into(),
            ..Default::default()
        };
        config.save().unwrap();
        std::fs::rename(config.path(), path.join("old")).unwrap();
        std::fs::create_dir(config.path()).unwrap();
        let args = commands::Args::parse("{}")
            .unwrap()
            .with_admin(Some("manager"));
        let id = "0123456789abcdef0123456789abcdef";
        let run = |log: &mut config::OperationLog, input, auth| {
            submit_settings(
                log,
                (&config, &prefs),
                serde_json::from_value(input).unwrap(),
                auth,
                SettingsLive {
                    active: "tw",
                    automatic: "tw",
                    live_port: None,
                    capturing: false,
                    follows: false,
                },
                |_, _| None,
                |_| panic!(),
            )
        };
        let version = local.next.clone();
        let apply = json!({"operation":"apply","id":id,"version":version,"base":{"historyDays":30,"webEnabled":false},"changes":{"historyDays":7,"webEnabled":true},"confirmed":true,"risks":["days"]});
        assert_eq!(run(&mut local, apply, None).outcome, "partial");
        std::fs::remove_dir(config.path()).unwrap();
        std::fs::rename(path.join("old"), config.path()).unwrap();
        let read =
            || serde_json::from_slice::<Config>(&std::fs::read(config.path()).unwrap()).unwrap();
        let edit = json!({"operation":"apply","id":id,"version":remote.next,"base":{"idleSecs":20},"changes":{"idleSecs":22}});
        assert_eq!(
            run(&mut remote, edit.clone(), Some(&args)).outcome,
            "failed"
        );
        assert_eq!((read().history_days, config.lock().idle_secs), (30, 20.));
        assert!(config.save().is_err());
        assert!(cli_web_config(&config, false).is_none());
        assert!(config.lock().web_enabled);
        assert!(!read().web_enabled);
        run(
            &mut local,
            json!({"operation":"save","version":version,"id":id}),
            None,
        );
        assert_eq!(read().history_days, 7);
        assert!(read().web_enabled);
        assert_eq!(run(&mut remote, edit, Some(&args)).outcome, "ok");
        assert_eq!((read().history_days, read().idle_secs), (7, 22.));
        assert!(!cli_web_config(&config, false).unwrap().web_enabled);
    }

    #[test]
    fn settings_recovery_unreadable_retains_history_on_account_reopen() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let config = path.join("config.json");
        let open = || {
            let found = Arc::new(fs::Found::default());
            let file = config::KeptFile::<Config>::load(config.clone(), "config", &found);
            let effective = file.lock().clone().clamped();
            Engine::with_settings(
                profile::Store::open(
                    path.join("profiles"),
                    "tw",
                    retention_at_open(&effective, file.trusted),
                    found,
                ),
                &effective,
                path,
            )
        };
        let follow = |engine: &Engine, id| {
            let mut tracker = engine.tracker.lock();
            let mut store = engine.store().lock();
            store.identity(id, 3);
            assert!(profile::follow(&mut store, &mut tracker));
        };
        let old = view::unix_now().floor() - 60. * 86400.;
        std::fs::write(
            &config,
            serde_json::to_vec(&Config {
                history_days: 90,
                ..Default::default()
            })
            .unwrap(),
        )
        .unwrap();
        let original = open();
        let files = [0xabc_0001, 0xdef_0001].map(|id| {
            follow(&original, id);
            let h = original.history();
            let key = record_closed(&mut original.tracker.lock(), &h, old);
            h.path(key.id).unwrap()
        });
        drop(original);
        std::fs::remove_file(&config).unwrap();
        std::fs::create_dir(&config).unwrap();
        let broken = open();
        for id in [0xabc_0001, 0xdef_0001] {
            follow(&broken, id);
        }
        assert!(
            files.iter().all(|p| p.exists()),
            "an unreadable config must not apply 30-day cleanup"
        );
        drop(broken);
        std::fs::remove_dir(&config).unwrap();
        let missing = open();
        for id in [0xabc_0001, 0xdef_0001] {
            follow(&missing, id);
        }
        assert!(
            files.iter().all(|p| !p.exists()),
            "a missing config still uses normal first-run retention"
        );
    }

    #[test]
    fn settings_recovery_unreadable_is_not_missing_on_reopen() {
        use serde_json::json;
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let found = fs::Found::default();
        let mut old = config::OperationLog::open(path.join("op.json"));
        let id = "0123456789abcdef0123456789abcdef";
        assert!(old.begin(config::OperationRecord {
            id: id.into(),
            version: old.next.clone(),
            target: "local".into(),
            applied: true,
            config: "failed".into(),
            cleanup: "ok".into(),
            ..Default::default()
        }));
        let mut log = config::OperationLog::open(path.join("op.json"));
        let load = || config::KeptFile::<Config>::load(path.join("config.json"), "config", &found);
        let prefs =
            config::KeptFile::<Option<Prefs>>::load(path.join("prefs.json"), "prefs", &found);
        let mut run = |cfg: &config::KeptFile<Config>, input| {
            submit_settings(
                &mut log,
                (cfg, &prefs),
                serde_json::from_value(input).unwrap(),
                None,
                SettingsLive {
                    active: "tw",
                    automatic: "tw",
                    live_port: None,
                    capturing: false,
                    follows: false,
                },
                |_, _| panic!("cleanup"),
                |_| panic!(),
            )
        };
        std::fs::create_dir(path.join("config.json")).unwrap();
        let broken = load();
        let query = json!({"operation":"query"});
        let reply = run(&broken, query.clone());
        assert!(!reply.ended);
        assert_eq!(reply.outcome, "unknown");
        let send = json!({"operation":"apply","id":id,"version":reply.next,"base":{"historyDays":30},"changes":{"historyDays":7},"confirmed":true,"risks":["days"]});
        assert_eq!(run(&broken, send).outcome, "failed");
        std::fs::remove_dir(path.join("config.json")).unwrap();
        assert!(run(&load(), query).ended);
    }

    #[test]
    fn settings_recovery_remote_cannot_recover_after_revocation() {
        use serde_json::json;
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let found = fs::Found::default();
        let config = config::KeptFile::<Config>::load(path.join("config.json"), "config", &found);
        let prefs =
            config::KeptFile::<Option<Prefs>>::load(path.join("prefs.json"), "prefs", &found);
        let mut log = config::OperationLog::open(path.join("remote.json"));
        *config.lock() = Config {
            web_enabled: true,
            web_admin: true,
            web_admin_key: "manager".into(),
            ..Default::default()
        };
        let args = commands::Args::parse("{}")
            .unwrap()
            .with_admin(Some("manager"));
        let id = "0123456789abcdef0123456789abcdef";
        let version = log.next.clone();
        let mut submit = |input| {
            submit_settings(
                &mut log,
                (&config, &prefs),
                serde_json::from_value(input).unwrap(),
                Some(&args),
                SettingsLive {
                    active: "tw",
                    live_port: None,
                    automatic: "tw",
                    capturing: false,
                    follows: false,
                },
                |_, _| None,
                |_| panic!("no restart"),
            )
        };
        let mut request = json!({"operation":"apply","version":version,"id":id,"base":{"idleSecs":20},"changes":{"idleSecs":22},"prefsBase":{"units":"cjk"},"prefs":{"units":"en"}});
        assert_eq!(submit(request.clone()).outcome, "failed");
        assert_eq!(config.lock().idle_secs, 20.);
        assert!(prefs.lock().is_none());
        request.as_object_mut().unwrap().remove("prefs");
        request.as_object_mut().unwrap().remove("prefsBase");
        std::fs::create_dir(config.path()).unwrap();
        assert_eq!(submit(request).outcome, "partial");
        std::fs::remove_dir(config.path()).unwrap();
        let recorded = std::fs::read(path.join("remote.json")).unwrap();
        assert!(!String::from_utf8_lossy(&recorded).contains("manager"));
        config.lock().web_admin = false;
        for op in ["query", "save", "restart"] {
            let reply = submit(json!({"operation":op,"version":version,"id":id,"confirmed":true}));
            assert_eq!(reply.outcome, "failed");
            assert!(reply.record.is_none());
        }
        assert_eq!(std::fs::read(path.join("remote.json")).unwrap(), recorded);
        assert!(!config.path().exists());
    }

    #[test]
    fn settings_recovery_device_save_only_and_confirmed_restart_once() {
        use serde_json::json;
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let found = fs::Found::default();
        let config = config::KeptFile::<Config>::load(path.join("config.json"), "config", &found);
        let prefs =
            config::KeptFile::<Option<Prefs>>::load(path.join("prefs.json"), "prefs", &found);
        let mut log = config::OperationLog::open(path.join("result.json"));
        let version = log.next.clone();
        let id = "00000000000000000000000000000001";
        let mut restarted = 0;
        let mut applied = 0;
        let mut submit = |input| {
            submit_settings(
                &mut log,
                (&config, &prefs),
                serde_json::from_value(input).unwrap(),
                None,
                SettingsLive {
                    active: "tw",
                    live_port: None,
                    automatic: "tw",
                    capturing: true,
                    follows: false,
                },
                |_, retention| {
                    assert!(!retention);
                    applied += 1;
                    None
                },
                |kind| {
                    assert_eq!(kind, "region");
                    restarted += 1;
                    config::Restart::Failed
                },
            )
        };
        std::fs::create_dir(prefs.path()).unwrap();
        let result = submit(
            json!({"operation":"apply","id":id,"version":version,"confirmed":true,"risks":["region"],
            "base":{"region":"auto"},"changes":{"region":"jp"},
            "prefsBase":{"units":"cjk"},"prefs":{"units":"en"}}),
        );
        assert_eq!(result.record.as_ref().unwrap().config, "ok");
        assert_eq!(result.record.unwrap().prefs, "failed");
        std::fs::remove_dir(prefs.path()).unwrap();
        // A prefs-only save must not rewrite config.
        let path_before = config.path().with_extension("bak");
        std::fs::rename(config.path(), &path_before).unwrap();
        let saved = submit(json!({"operation":"save","id":id,"version":version}));
        assert!(!config.path().exists());
        assert_eq!(saved.record.unwrap().restart, "needed");
        assert_eq!(
            serde_json::from_slice::<Prefs>(&std::fs::read(prefs.path()).unwrap())
                .unwrap()
                .units,
            "en"
        );
        let mut restart =
            json!({"operation":"restart","id":id,"version":version,"attempt":saved.next});
        assert_eq!(submit(restart.clone()).record.unwrap().restart, "needed");
        restart["confirmed"] = true.into();
        assert_eq!(submit(restart.clone()).record.unwrap().restart, "failed");
        assert_eq!(submit(restart).record.unwrap().restart, "failed");
        assert_eq!(applied, 1);
        assert_eq!(restarted, 1);
    }

    #[test]
    fn settings_recovery_cannot_replay_an_older_operation_after_a_new_commit() {
        use serde_json::json;
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let found = fs::Found::default();
        let config = config::KeptFile::<Config>::load(path.join("config.json"), "config", &found);
        let prefs =
            config::KeptFile::<Option<Prefs>>::load(path.join("prefs.json"), "prefs", &found);
        let mut log = config::OperationLog::open(path.join("result.json"));
        let id = "0123456789abcdef0123456789abcdef";
        let original = json!({"operation":"apply","id":id,"version":log.next,"base":{"idleSecs":20},"changes":{"idleSecs":25}});
        let mut writes = 0;
        let mut submit = |log: &mut config::OperationLog, input| {
            submit_settings(
                log,
                (&config, &prefs),
                serde_json::from_value(input).unwrap(),
                None,
                SettingsLive {
                    active: "tw",
                    live_port: None,
                    automatic: "tw",
                    capturing: false,
                    follows: false,
                },
                |_, _| {
                    writes += 1;
                    None
                },
                |_| panic!("no restart"),
            )
        };
        let first = submit(&mut log, original.clone());
        assert_eq!(first.outcome, "ok");
        let second = json!({"operation":"apply","id":"11111111111111111111111111111111","version":first.next,"base":{"idleSecs":25},"changes":{"idleSecs":20}});
        assert_eq!(submit(&mut log, second).outcome, "ok");
        assert_eq!(submit(&mut log, original.clone()).outcome, "failed");
        let late = submit(
            &mut log,
            json!({"operation":"query","id":id,"version":original["version"]}),
        );
        assert_eq!(late.outcome, "unknown");
        assert!(late.ended);
        std::fs::write(path.join("result.json"), "corrupt").unwrap();
        let mut unreadable = config::OperationLog::open(path.join("result.json"));
        let query = submit(&mut unreadable, json!({"operation":"query"}));
        assert_eq!(query.outcome, "unknown");
        assert!(query.ended);
        let mut new = original;
        new["version"] = query.next.into();
        assert_eq!(submit(&mut unreadable, new).outcome, "failed");
        assert_eq!(writes, 2);
        assert_eq!(config.lock().idle_secs, 20.);
    }

    #[test]
    fn settings_recovery_never_calls_incomplete_steps_successful() {
        let mut r = config::OperationRecord {
            applied: true,
            config: "unknown".into(),
            ..Default::default()
        };
        assert_eq!(r.outcome(), "unknown");
        r.config = "ok".into();
        for state in ["failed", "unknown"] {
            r.cleanup = state.into();
            assert_ne!(r.outcome(), "ok");
            assert!(r.ended());
        }
        r.cleanup = "ok".into();
        for state in ["needed", "failed", "unknown"] {
            r.restart = state.into();
            assert_ne!(r.outcome(), "ok");
            assert!(!r.ended());
        }
    }

    #[test]
    fn settings_recovery_cleanup_once_lost_reply_conflict_revocation_and_restart() {
        use serde_json::json;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path();
        let found = fs::Found::default();
        let load = || config::KeptFile::<Config>::load(path.join("config.json"), "config", &found);
        let config = load();
        let prefs =
            config::KeptFile::<Option<Prefs>>::load(path.join("prefs.json"), "prefs", &found);
        let mut journal = config::OperationLog::open(path.join("settings-local.json"));
        let engine = Engine::new(
            20.,
            profile::Store::open(path.to_owned(), "tw", 30, Default::default()),
        );
        let history = engine.history();
        record_closed(&mut engine.tracker.lock(), &history, 1.);
        history.wait();
        let mut cleanup_calls = 0;
        let mut retry_restart_calls = 0;
        let mut run = |journal: &mut config::OperationLog,
                       cfg: &config::KeptFile<Config>,
                       request,
                       remote: Option<&commands::Args>| {
            submit_settings(
                journal,
                (cfg, &prefs),
                serde_json::from_value(request).unwrap(),
                remote,
                SettingsLive {
                    active: "tw",
                    live_port: None,
                    automatic: "tw",
                    capturing: true,
                    follows: false,
                },
                |next, retention| {
                    assert!(retention);
                    cleanup_calls += 1;
                    engine.apply(next, path).unwrap().join().ok()
                },
                |_| {
                    retry_restart_calls += 1;
                    config::Restart::Started
                },
            )
        };
        let version = journal.next.clone();
        let id = "12345678123456781234567812345678";
        let apply = json!({"operation":"apply","id":id,"version":version,"changes":{"historyDays":7,"port":16001},"base":{"historyDays":30,"port":16000},"prefs":{"showPets":false},"prefsBase":{"showPets":true},"confirmed":true,"risks":["days","port"]});
        let query = json!({"operation":"query","version":version,"id":id});
        let save = json!({"operation":"save","version":version,"id":id});
        let mut unconfirmed = apply.clone();
        unconfirmed["confirmed"] = false.into();
        assert_eq!(
            run(&mut journal, &config, unconfirmed, None).outcome,
            "failed"
        );
        config.lock().history_days = 15;
        assert_eq!(
            run(&mut journal, &config, apply.clone(), None).outcome,
            "failed"
        );
        assert!(prefs.lock().is_none());
        config.lock().history_days = 30;
        let mut invalid = apply.clone();
        invalid["prefs"]["showPets"] = "invalid".into();
        assert_eq!(run(&mut journal, &config, invalid, None).outcome, "failed");
        let mut revoked = apply.clone();
        revoked.as_object_mut().unwrap().remove("prefs");
        revoked.as_object_mut().unwrap().remove("prefsBase");
        let args = commands::Args::parse("{}").unwrap().with_admin(Some("old"));
        assert_eq!(
            run(&mut journal, &config, revoked, Some(&args)).outcome,
            "failed"
        );
        let unauthorized_writes = [
            config.path(),
            prefs.path(),
            &path.join("settings-local.json"),
        ]
        .iter()
        .filter(|p| p.exists())
        .count();
        assert_eq!(unauthorized_writes, 0);
        let mut blocked = config::OperationLog::open(path.join("missing").join("journal.json"));
        let mut blocked_apply = apply.clone();
        blocked_apply["version"] = blocked.next.clone().into();
        std::fs::write(path.join("missing"), b"file").unwrap();
        assert_eq!(
            run(&mut blocked, &config, blocked_apply, None).outcome,
            "failed"
        );
        assert_eq!(config.lock().history_days, 30);
        std::fs::create_dir(config.path()).unwrap();
        let result = run(&mut journal, &config, apply.clone(), None);
        assert_eq!(result.outcome, "partial");
        assert_eq!(config.lock().history_days, 7);
        assert!(history.summaries(vec![]).is_empty());
        assert!(!prefs.lock().as_ref().unwrap().show_pets);
        assert_eq!(
            run(&mut journal, &config, apply.clone(), None).outcome,
            "partial"
        );
        let answer = run(&mut journal, &config, query, None);
        let record = answer.record.unwrap();
        assert_eq!(record.cleanup, "ok");
        assert_eq!(record.restart, "needed");
        assert_eq!(record.prefs, "ok");
        let saved = std::fs::read_to_string(path.join("settings-local.json")).unwrap();
        assert!(!saved.contains("16001") && !saved.contains("changes"));
        std::fs::remove_dir(config.path()).unwrap();
        let mut reopened = config::OperationLog::open(path.join("settings-local.json"));
        let restart = load();
        let old = run(&mut reopened, &restart, save.clone(), None);
        assert!(old.ended);
        assert_eq!(old.record.unwrap().cleanup, "ok");
        assert_eq!(restart.lock().history_days, 30);
        assert!(run(&mut reopened, &restart, apply, None).ended);
        assert!(!config.path().exists());
        config.lock().history_days = 10;
        assert!(run(&mut journal, &config, save.clone(), None).ended);
        assert!(!config.path().exists());
        config.lock().history_days = 7;
        config.lock().idle_secs = 37.;
        let result = run(&mut journal, &config, save.clone(), None);
        assert_eq!(result.record.unwrap().restart, "needed");
        assert_eq!(
            (load().lock().history_days, load().lock().idle_secs),
            (7, 37.)
        );
        assert_eq!(run(&mut journal, &config, save, None).outcome, "partial");
        assert_eq!(cleanup_calls, 1);
        assert_eq!(retry_restart_calls, 0);
    }

    pub(super) fn record_closed(
        tracker: &mut tracker::Tracker,
        history: &history::History,
        start: f64,
    ) -> history::FightKey {
        let id = tracker.fights.current.id;
        let hit = |seq, t| wire::Event {
            kind: Some(wire::event::Kind::Hit(wire::Hit {
                seq,
                t,
                src: 1,
                dst: 9,
                amount: 10,
                ..Default::default()
            })),
        };
        tracker.facts(vec![hit(1, start), hit(2, start + 1.)]);
        tracker.finish().save(history);
        history.wait();
        assert!(history.path(id).unwrap().is_file());
        history::FightKey { id, start }
    }

    #[test]
    fn delete_report_rejecting_all_leaves_index_retry_pending_without_writing() {
        let tmp = tempfile::tempdir().unwrap();
        let engine = Engine::new(
            20.,
            profile::Store::open(tmp.path().into(), "tw", 30, Default::default()),
        );
        let replays = replay::Replays::default();
        let h = engine.history();
        let start = view::unix_now().floor();
        let first = record_closed(&mut engine.tracker.lock(), &h, start);
        let second = record_closed(&mut engine.tracker.lock(), &h, start + 5.);
        let other = h.path(second.id).unwrap();
        let index = h.dir().join("index.json");
        std::fs::remove_file(&index).unwrap();
        std::fs::create_dir(&index).unwrap();
        let delete = |keys| delete_records(&engine, &replays, &h.scope, keys).unwrap();
        let report = delete(vec![first]);
        assert_eq!(report.removed, [first.id]);
        assert!(!report.index_saved);
        std::fs::remove_dir(&index).unwrap();
        let live = engine.tracker.lock().fights.current.id;
        let report = delete(vec![
            history::FightKey { id: live, start },
            history::FightKey { start, ..second },
        ]);
        assert_eq!(report.failed, [live, second.id]);
        assert!(!report.index_saved);
        assert!(!index.exists());
        let retry = delete(vec![]);
        assert!(retry.index_saved && retry.removed.is_empty() && retry.failed.is_empty());
        let entries: Vec<serde_json::Value> =
            serde_json::from_slice(&std::fs::read(index).unwrap()).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0]["summary"]["id"], second.id);
        assert!(other.exists());
    }

    #[test]
    fn delete_report_rejects_live_and_changed_profile_even_with_matching_id_and_start() {
        let tmp = tempfile::tempdir().unwrap();
        let engine = Engine::new(
            20.,
            profile::Store::open(tmp.path().into(), "tw", 30, Default::default()),
        );
        let replays = replay::Replays::default();
        let switch = |character| {
            let mut tracker = engine.tracker.lock();
            let mut store = engine.store().lock();
            store.identity(character, 3);
            assert!(profile::follow(&mut store, &mut tracker));
        };
        switch(0xabc_0001);
        let start = view::unix_now().floor();
        let key = history::FightKey { id: 1, start };
        let history = engine.history();
        let scope = history.scope.clone();
        {
            let mut tracker = engine.tracker.lock();
            let hit = |seq, t| wire::Event {
                kind: Some(wire::event::Kind::Hit(wire::Hit {
                    seq,
                    t,
                    src: 1,
                    dst: 9,
                    amount: 10,
                    ..Default::default()
                })),
            };
            tracker
                .apply(
                    [wire::Events {
                        t: start + 1.,
                        events: vec![hit(1, start), hit(2, start + 1.)],
                        decoded: None,
                    }],
                    &mut Default::default(),
                )
                .save(&history);
            history.save_current(history::History::current(&tracker.fights));
        }
        history.wait();
        let file = history.path(1).unwrap();
        let report = delete_records(&engine, &replays, &scope, vec![key]).unwrap();
        assert_eq!(report.failed, [1]);
        assert!(file.is_file());
        engine.tracker.lock().finish().save(&history);
        history.wait();
        let row = serde_json::to_value(&history.rows(vec![])[0]).unwrap();
        assert_eq!(row["scope"], scope);
        let stale = history::FightKey {
            id: 1,
            start: start + 1.,
        };
        let report = delete_records(&engine, &replays, &scope, vec![stale]).unwrap();
        assert_eq!(report.failed, [1]);
        assert!(engine.tracker.lock().fights.get(1).is_some());
        engine.store().lock().identity(0xabc_0002, 3);
        assert!(engine.tracker.lock().fights.get(1).is_some());
        let other_dir = profile::fights(&tmp.path().join("tw-def"));
        std::fs::create_dir_all(&other_dir).unwrap();
        let other_file = other_dir.join(file.file_name().unwrap());
        std::fs::copy(&file, &other_file).unwrap();
        switch(0xdef_0001);
        assert!(
            engine.tracker.lock().fights.get(1).is_none(),
            "the old account still masks the new record"
        );
        assert_eq!(engine.history().path(1).unwrap(), other_file);
        // A delayed replay of the old file must never populate the new account's cache.
        replays.view(1, &file, 0., 1., 6).unwrap();
        let backup = other_file.with_extension("bak");
        std::fs::rename(&other_file, &backup).unwrap();
        assert!(replays.view(1, &other_file, 1., 1., 6).is_err());
        std::fs::rename(backup, &other_file).unwrap();
        assert!(delete_records(&engine, &replays, &scope, vec![key]).is_err());
        assert!(other_file.exists());
        assert!(file.exists());
        let new_scope = engine.history().scope.clone();
        let report = delete_records(&engine, &replays, &new_scope, vec![key]).unwrap();
        assert_eq!(
            serde_json::to_value(report).unwrap(),
            serde_json::json!({
                "removed": [1], "failed": [], "indexSaved": true,
            })
        );
        assert!(!other_file.exists());
        assert!(file.exists());
    }

    /// Every start of capture goes through the starter, so two never run at once: the game watch and a save each
    /// starting it was capture starting twice after every save. `begin` is private to the `capture` module (the
    /// compiler holds that); here: no file starts the engine but that module, with a source made anywhere else.
    #[test]
    fn capture_is_started_only_through_the_starter() {
        // The code of a file, comments, spaces and its tests left out (the tests name what is looked for).
        let code = |src: &str| -> String {
            let src = src.split("#[cfg(test)]\nmod tests {").next().unwrap_or(src);
            src.lines()
                .filter(|l| !l.trim_start().starts_with("//"))
                .flat_map(|l| l.chars().filter(|c| !c.is_whitespace()))
                .collect()
        };
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let (mut files, mut dirs) = (Vec::new(), vec![dir.clone()]);
        while let Some(d) = dirs.pop() {
            for e in std::fs::read_dir(&d).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    dirs.push(p);
                } else if p.extension().is_some_and(|x| x == "rs") {
                    files.push(p);
                }
            }
        }
        assert!(files.len() > 20, "the sources: {}", dir.display());
        // `mod capture` in lib.rs: from its start to the `use` after it.
        let lib = code(include_str!("lib.rs"));
        let from = lib.find("modcapture{").expect("mod capture");
        let module = from..from + lib[from..].find("usecapture::").expect("use capture::");
        let (mut inside, mut outside) = (0, Vec::new());
        for f in &files {
            let name = f.strip_prefix(&dir).unwrap().to_string_lossy().to_string();
            // The engine itself takes the source; anywhere else, one is made (or the engine started) to start it.
            if name == "engine.rs" {
                continue;
            }
            let src = code(&std::fs::read_to_string(f).unwrap());
            for needle in ["engine.start(", "Source::Live{", "Source::Replay{"] {
                for (at, _) in src.match_indices(needle) {
                    if name == "lib.rs" && module.contains(&at) {
                        inside += 1;
                    } else {
                        outside.push((name.clone(), needle));
                    }
                }
            }
        }
        assert_eq!(outside, [], "capture started outside `mod capture`");
        // `engine.start(` and its source: the live one and the dev replay, in `begin`.
        assert_eq!(inside, 4);
    }

    /// Problems reach the pages only through `web::Standing`, so a page that starts or comes back is given those still
    /// standing (the `problems` command) and not those over; what it does is tested in web.rs, and here that each source
    /// is wired to it: a start of capturing that failed is told, and is over once capture runs (a start or a restart
    /// through the starter); progress.json's problem changes as the file does. Whatever tells or ends a problem
    /// by an event of its own (`emit` of `problem` / `problem-gone`), or drops one of these calls, fails here. The kept
    /// files found (fs.rs) are told by `fs::Found`, which the `problems` command gives as well.
    #[test]
    fn problems_are_told_and_ended_through_the_standing_ones() {
        let code = |src: &str| -> String {
            let src = src.split("#[cfg(test)]\nmod tests {").next().unwrap_or(src);
            src.lines()
                .filter(|l| !l.trim_start().starts_with("//"))
                .flat_map(|l| l.chars().filter(|c| !c.is_whitespace()))
                .collect()
        };
        let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let (mut files, mut dirs) = (Vec::new(), vec![src.clone()]);
        while let Some(d) = dirs.pop() {
            for e in std::fs::read_dir(&d).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    dirs.push(p);
                } else if p.extension().is_some_and(|x| x == "rs") {
                    files.push(p);
                }
            }
        }
        for f in files {
            let name = f.strip_prefix(&src).unwrap().to_string_lossy().into_owned();
            if name == "web.rs" || name == "fs.rs" {
                continue;
            }
            let c = code(&std::fs::read_to_string(&f).unwrap());
            assert!(
                !c.contains("\"problem\"") && !c.contains("\"problem-gone\""),
                "{name} tells or ends a problem by an event of its own, not through web::Standing"
            );
        }
        let lib = code(include_str!("lib.rs"));
        let one = |needle: &str| assert_eq!(lib.matches(needle).count(), 1, "{needle}");
        // Kept and told from the start.
        one(
            "letstanding=web::Standing::default();standing.listen(app.handle());app.manage(standing);",
        );
        // A start that failed after the settings were saved.
        one("a.state::<web::Standing>().tell(web::Problem{r#where:START_LIVE.into(),message:e,});");
        // Over once capture runs, whichever way a start (or a restart) came to Ok(true).
        one(
            "fnruns(app:&AppHandle,r:Result<bool,Msg>)->Result<bool,Msg>{ifmatches!(r,Ok(true)){app.state::<web::Standing>().over(START_LIVE);}r}",
        );
        one("runs(app,st.starter.start(&st.engine,||begin(app)))");
        one("runs(app,st.starter.restart(&st.engine,||begin(app)))");
        one(".over(START_LIVE)");
        // The command a page asks with gives both.
        one("standing.with_found(&found)");
        let engine = code(include_str!("engine.rs"));
        assert_eq!(
            engine
                .matches(".state::<crate::web::Standing>().change(progress_problem.as_ref(),trouble.as_ref());progress_problem=trouble;")
                .count(),
            1
        );
    }

    /// Each start of the app is noted where `--rebuild` reads it.
    #[test]
    fn opening_the_data_folder_notes_the_start() {
        let dir = tempfile::tempdir().unwrap();
        open_data(dir.path());
        open_data(dir.path());
        assert_eq!(
            starts::read(&dir.path().join(starts::FILE))
                .unwrap()
                .at
                .len(),
            2
        );
    }

    #[test]
    fn the_build_says_its_core_version() {
        let none = build_info_of(None);
        assert_eq!(
            (none.version.as_str(), none.commit.as_str()),
            (env!("CARGO_PKG_VERSION"), COMMIT)
        );
        assert!(none.core.is_none());
        let info = wire::CoreInfo {
            core_version: "1.8.0".into(),
            major: 1,
            minor: 13,
            ..Default::default()
        };
        let d = build_info_of(Some(&info)).core.unwrap();
        assert_eq!(d.version, "1.8.0");
    }

    #[test]
    fn web_arg_reads_on_and_off_only() {
        let a = |v: &[&str]| web_arg(&v.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(a(&["MMK.exe", "--web", "off"]), Some(false));
        assert_eq!(a(&["MMK.exe", "--web", "on"]), Some(true));
        assert_eq!(a(&["MMK.exe", "--web"]), None);
        assert_eq!(a(&["MMK.exe", "--web", "x"]), None);
        assert_eq!(a(&["MMK.exe"]), None);
    }

    #[test]
    fn quit_arg_is_the_flag_alone() {
        let a = |v: &[&str]| quit_arg(&v.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert!(a(&["MMK.exe", "--quit"]));
        assert!(!a(&["MMK.exe"]));
        assert!(!a(&["MMK.exe", "--web", "off"]));
        let v: serde_json::Value =
            serde_json::from_str(&version_line("1.2.3", "net.lightouch.mmk")).unwrap();
        assert_eq!(
            (
                v["version"].as_str(),
                v["identifier"].as_str(),
                v["commit"].as_str()
            ),
            (Some("1.2.3"), Some("net.lightouch.mmk"), Some(COMMIT))
        );
    }

    /// A folder for one test, removed when it is dropped.
    fn dir() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    /// The settings as this build writes them read back; any other shape (a value missing, of another type, or
    /// unknown) is set aside whole, not read in part (no settings from an older build are carried over: F24).
    #[test]
    fn settings_read_back_whole_and_another_shape_is_set_aside() {
        use crate::fs::Kept;
        let d = dir();
        let p = d.path().join("config.json");
        let mine = Config {
            update_rate: config::UpdateRate::Hz60,
            web_enabled: true,
            close_action: CloseAction::Exit,
            ..Config::default()
        };
        std::fs::write(&p, serde_json::to_vec(&mine).unwrap()).unwrap();
        let Kept::Read(c) = fs::load_json::<Config>("config", &p, &crate::fs::Found::default())
        else {
            panic!("not read")
        };
        assert_eq!(
            serde_json::to_value(&c).unwrap(),
            serde_json::to_value(&mine).unwrap()
        );
        for other in [
            r#"{"chartStep": 0.1}"#.to_string(),
            serde_json::to_string(&mine)
                .unwrap()
                .replace(r#""closeAction":"exit""#, r#""closeAction":"minimize""#),
        ] {
            std::fs::write(&p, &other).unwrap();
            assert!(
                matches!(
                    fs::load_json::<Config>("config", &p, &crate::fs::Found::default()),
                    Kept::SetAside(_)
                ),
                "{other}"
            );
            assert!(!p.exists());
            std::fs::remove_file(d.path().join("config.json.bad")).unwrap();
        }
    }

    #[test]
    fn the_webview_uses_the_gpu_only_when_asked() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let w = &conf["app"]["windows"][0];
        assert_eq!(w["create"], false, "made in setup (open_main_window)");
        let base = w["additionalBrowserArgs"].as_str().unwrap();
        assert!(!Config::default().gpu_acceleration);
        assert_eq!(browser_args(base, false), base);
        let on = browser_args(base, true);
        assert!(!on.contains("gpu"), "{on}");
        assert!(on.contains("--disable-features=msWebOOUI"), "{on}");
    }

    #[test]
    fn closing_the_window_keeps_mmk_in_the_tray_unless_set_otherwise() {
        let c = Config::default();
        assert_eq!(c.close_action, CloseAction::Tray);
        assert!(!c.start_in_tray);
    }

    #[test]
    fn recordings_go_to_an_absolute_folder_only() {
        let c = |d: &str| {
            Config {
                capture_dir: d.into(),
                ..Config::default()
            }
            .clamped()
            .capture_dir
        };
        assert_eq!(c(""), "");
        assert_eq!(c("captures"), "", "relative");
        let abs = std::env::temp_dir()
            .join("mmk-captures")
            .display()
            .to_string();
        assert_eq!(c(&format!("  {abs} ")), abs);
        assert_eq!(Config::default().capture_dir, "");
    }

    #[test]
    fn an_unreadable_file_is_set_aside() {
        let tmp = dir();
        let d = tmp.path().to_path_buf();
        let p = d.join("config.json");
        std::fs::write(&p, b"{\"chartStep\": 0.").unwrap();
        assert!(matches!(
            fs::load_json::<Config>("config", &p, &crate::fs::Found::default()),
            crate::fs::Kept::SetAside(_)
        ));
        assert_eq!(
            std::fs::read(d.join("config.json.bad")).unwrap(),
            b"{\"chartStep\": 0."
        );
        assert!(matches!(
            fs::load_json::<Config>("config", &d.join("none.json"), &crate::fs::Found::default()),
            crate::fs::Kept::Missing
        ));
    }
}
