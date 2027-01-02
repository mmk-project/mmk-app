//! The desktop owns one read-only connection. Only the core receives the
//! separate, synchronous permission to share a live observation.

use super::{Clock, Inbox, Input, Region, protocol};
use crate::{config::Config, engine::Status, mmk_core};
use futures_util::{Stream, StreamExt};
use parking_lot::Mutex;
use serde::Serialize;
use std::{sync::Arc, time::Duration};
use tauri::{AppHandle, Manager};
use tokio::{
    sync::watch,
    time::{sleep, timeout},
};
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{Error, Message, protocol::WebSocketConfig},
};

pub(super) fn endpoint(region: Region) -> &'static str {
    match region {
        Region::Tw => "wss://mmk.single-dog.com/v1/subscribe?region=TW",
        Region::Jp => "wss://mmk.single-dog.com/v1/subscribe?region=JP",
    }
}

pub(crate) fn can_report(region: &str, minor: u32) -> bool {
    Region::from_host(region).is_some() && minor >= 6
}

const OPEN_TIMEOUT: Duration = Duration::from_secs(15);

async fn connect(region: Region) -> Option<impl Stream<Item = Result<Message, Error>> + Unpin> {
    let config = WebSocketConfig::default()
        .max_message_size(Some(protocol::MAX_BYTES))
        .max_frame_size(Some(protocol::MAX_BYTES));
    let (socket, _) = connect_async_with_config(endpoint(region), Some(config), false)
        .await
        .ok()?;
    Some(socket)
}

pub(super) fn backoff(attempt: u32) -> Duration {
    let mut random = [0u8; 1];
    let _ = getrandom::fill(&mut random);
    let base = (1u64 << attempt.min(6)).min(60) * 1000;
    // Jitter below the cap as well, so long outages don't synchronize hosts.
    let jitter = base * u64::from(random[0]) / 2550;
    Duration::from_millis(if base == 60_000 {
        base - jitter
    } else {
        base + jitter
    })
}

#[derive(Clone, Copy, Default, PartialEq)]
pub(super) struct Preference {
    enabled: bool,
    generation: u64,
}

pub(super) struct Subscription {
    prefs: watch::Sender<Preference>,
    pub(super) inbox: Inbox,
}

impl Subscription {
    pub(super) fn new(inbox: Inbox) -> (Self, watch::Receiver<Preference>) {
        let (prefs, cancel) = watch::channel(Preference::default());
        (Self { prefs, inbox }, cancel)
    }

    pub(super) fn enable(&self, enabled: bool) {
        self.prefs.send_if_modified(|p| {
            if p.enabled == enabled {
                return false;
            }
            p.enabled = enabled;
            p.generation += 1;
            if !enabled {
                let _ = self.inbox.send(vec![Input::Snapshot(None)]);
            }
            true
        });
    }

    pub(super) async fn run<F, S>(
        region: &str,
        mut cancel: watch::Receiver<Preference>,
        inbox: Inbox,
        mut open: impl FnMut() -> F,
    ) where
        F: Future<Output = Option<S>>,
        S: Stream<Item = Result<Message, Error>> + Unpin,
    {
        let Some(region) = Region::from_host(region) else {
            return;
        };
        let prefs = cancel.clone();
        loop {
            let current = *cancel.borrow_and_update();
            if !current.enabled {
                if cancel.changed().await.is_err() {
                    return;
                }
                continue;
            }
            // Cancelling drops the old stream, handshake or sleep before a
            // replacement can start, including a rapid off/on change.
            let mut failures = 0u32;
            loop {
                tokio::select! {
                    biased;
                    changed = cancel.changed() => {
                        if changed.is_err() { return; }
                        break;
                    },
                    _ = async {
                        if let Ok(Some(socket)) = timeout(OPEN_TIMEOUT, open()).await {
                            Self::read(region, socket, &prefs, current, &inbox, &mut failures).await;
                        }
                        sleep(backoff(failures)).await;
                        failures = failures.saturating_add(1);
                    } => {}
                }
            }
        }
    }

    async fn read(
        region: Region,
        mut socket: impl Stream<Item = Result<Message, Error>> + Unpin,
        prefs: &watch::Receiver<Preference>,
        current: Preference,
        inbox: &Inbox,
        failures: &mut u32,
    ) {
        // Expect a full snapshot on every handshake, then wait for broadcasts
        // without polling. Control frames do not extend the initial deadline.
        let mut deadline = Some(tokio::time::Instant::now() + OPEN_TIMEOUT);
        loop {
            let frame = match deadline {
                Some(at) => tokio::time::timeout_at(at, socket.next())
                    .await
                    .ok()
                    .flatten(),
                None => socket.next().await,
            };
            let text = match frame {
                Some(Ok(Message::Text(text))) => text,
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                _ => break,
            };
            let now = Clock::at(crate::notify::unix_now());
            let Some(snapshot) = protocol::decode(region, &text, now.ms) else {
                break;
            };
            deadline = None;
            *failures = 0;
            // Order publication with the synchronous clear in enable(false).
            let active = prefs.borrow();
            if *active != current
                || inbox
                    .send(vec![Input::Snapshot(Some((snapshot, now)))])
                    .is_err()
            {
                return;
            }
        }
        // Only a stream that published a snapshot can leave the UI stale.
        // Disabling a subscription already queues a full revocation.
        let active = prefs.borrow();
        if deadline.is_none() && *active == current {
            let _ = inbox.send(vec![Input::Disconnected]);
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum Reporting {
    #[default]
    Off,
    Waiting,
    Active,
    Unavailable,
}

#[derive(Default)]
pub(super) struct Consent {
    pub(super) subscribe: bool,
    pub(super) share: bool,
    pub(super) live: bool,
    pub(super) replay: bool,
    enabled: bool,
    failed: bool,
    retrying: bool,
}

impl Consent {
    pub(super) fn configure(&mut self, config: &Config) {
        self.share = config.first_start && config.abyss_share;
        self.subscribe = config.notify.enabled && !config.notify.abyss.channels.is_empty();
    }

    pub(super) fn receiving(&self) -> bool {
        self.subscribe && !self.replay
    }

    pub(super) fn sync(
        &mut self,
        supported: Option<bool>,
        mut send: impl FnMut(bool) -> bool,
    ) -> Reporting {
        if supported != Some(true) {
            return Reporting::Unavailable;
        }
        if !self.share {
            self.failed = false;
        }
        let allow = self.share && self.live && !self.replay && !self.failed;
        if self.enabled != allow {
            if send(allow) {
                self.enabled = allow;
            } else {
                // Never retry a failed grant on a refresh. Until an explicit
                // disable is acknowledged, keep the revocation pending.
                self.failed = true;
                if allow {
                    self.enabled = !send(false);
                }
            }
        }
        self.reporting()
    }

    fn reporting(&self) -> Reporting {
        if self.failed {
            Reporting::Unavailable
        } else if self.enabled {
            Reporting::Active
        } else if self.share {
            Reporting::Waiting
        } else {
            Reporting::Off
        }
    }

    /// If the DLL did not acknowledge revocation, retry only the disable
    /// control. No capture tick, new grant or WebSocket event is needed.
    pub(super) fn retry_revocation(
        &mut self,
        state: &Arc<Mutex<Self>>,
        disable: impl Fn() -> bool + Send + 'static,
        publish: impl FnOnce(Reporting) + Send + 'static,
    ) {
        if !self.failed || !self.enabled || self.retrying {
            return;
        }
        self.retrying = true;
        let state = state.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut delay = Duration::from_millis(100);
            loop {
                std::thread::sleep(delay);
                delay = (delay * 2).min(Duration::from_secs(2));
                let mut p = state.lock();
                if !p.failed || !p.enabled {
                    // A synchronous transition already settled it. The user
                    // could have granted a fresh permission since then.
                    p.retrying = false;
                    return;
                }
                if disable() {
                    p.enabled = false;
                    p.retrying = false;
                    p.failed = p.share;
                    publish(p.reporting());
                    return;
                }
            }
        });
    }
}

pub(crate) struct Host {
    region: &'static str,
    consent: Arc<Mutex<Consent>>,
    subscription: Subscription,
    status: Arc<Mutex<Status>>,
}

impl Host {
    pub(crate) fn new(region: &'static str, inbox: Inbox, status: Arc<Mutex<Status>>) -> Self {
        let (subscription, prefs) = Subscription::new(inbox.clone());
        // Isolated desktop fixtures and test hosts never open a live socket.
        if !cfg!(test)
            && !tauri::is_dev()
            && crate::dev::dev_data_dir().is_none()
            && let Some(service) = Region::from_host(region)
        {
            tauri::async_runtime::spawn(Subscription::run(region, prefs, inbox, move || {
                connect(service)
            }));
        }
        Self {
            region,
            consent: Arc::default(),
            subscription,
            status,
        }
    }

    pub(crate) fn configure(app: &AppHandle, config: &Config) {
        Self::update(app, |p| p.configure(config));
    }

    pub(crate) fn refresh(app: &AppHandle) {
        Self::update(app, |_| {});
    }

    pub(crate) fn capture(app: &AppHandle, live: bool) {
        Self::update(app, |p| p.live = live);
    }

    fn update(app: &AppHandle, change: impl FnOnce(&mut Consent)) {
        let host = app.state::<Self>();
        // Re-read the source and core under the same lock as permission
        // updates. No delayed loader or adapter result owns an old grant.
        let mut prefs = host.consent.lock();
        change(&mut prefs);
        prefs.replay = crate::dev::replay().is_some();
        let core = mmk_core::get();
        let supported = core.as_ref().map(|c| can_report(host.region, c.info.minor));
        let reporting = prefs.sync(supported, |on| {
            core.as_ref().is_some_and(|c| c.set_abyss_reporting(on))
        });
        host.subscription
            .enable(Region::from_host(host.region).is_some() && prefs.receiving());
        host.publish(app, reporting);
        if let Some(core) = core {
            let app = app.clone();
            prefs.retry_revocation(
                &host.consent,
                move || core.set_abyss_reporting(false),
                move |status| app.state::<Self>().publish(&app, status),
            );
        }
    }

    fn publish(&self, app: &AppHandle, reporting: Reporting) {
        let mut status = self.status.lock();
        if status.abyss_reporting != Some(reporting) {
            status.abyss_reporting = Some(reporting);
            let payload = status.clone();
            drop(status);
            crate::web::emit(app, "status", payload);
        }
    }
}
