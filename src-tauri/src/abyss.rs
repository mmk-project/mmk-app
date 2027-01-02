//! Live evidence and notification planning for regional rifts.
//! Packet time and subscription time remain separate. Only the scheduler
//! reconciles them and converts milliseconds to the host's notice clock.

use crate::config::Language;
use crate::notify::{NotifyConfig, Planned, Subject};
use crate::texts::text;
use mmk_proto::wire::{AbyssSignal, abyss_signal::Kind};
use serde::{Deserialize, Serialize};
use std::time::Instant;

mod protocol;
pub(crate) mod transport;

/// Only pre-region notice records implicitly belong to TW. Always
/// resolve a live host explicitly before reading or updating a schedule.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Region {
    Tw,
    Jp,
}

impl Region {
    pub fn legacy_notice() -> Self {
        Self::Tw
    }

    pub fn from_host(host: &str) -> Option<Self> {
        match host {
            "tw" => Some(Self::Tw),
            "jp" => Some(Self::Jp),
            _ => None,
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Tw => "tw",
            Self::Jp => "jp",
        }
    }

    fn accepts(self, snapshot: &Snapshot) -> bool {
        match self {
            Self::Tw => snapshot.region == "TW",
            Self::Jp => {
                snapshot.region == "JP"
                    && snapshot.source != Source::Mmd
                    && snapshot.next.is_none_or(|next| {
                        snapshot
                            .confirmed
                            .is_some_and(|w| w.valid() && w.next() == next)
                    })
            }
        }
    }
}

const DURATION: i64 = 900_000;
const INTERVAL: i64 = 130_500_000;
const CORRECTION: u64 = 60_000;
const HINT_TTL: i64 = 60_000;
const KEEP: i64 = 3_600_000;
// Without a trusted sample leave headroom for a fast game clock.
const UNCERTAINTY: i64 = 90_000;
const SAMPLE_LIFETIME: i64 = 300_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "RiftWindow"))]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub starts_at: i64,
    pub expires_at: i64,
}

impl Window {
    fn valid(self) -> bool {
        self.starts_at > 0
            && self.expires_at.checked_sub(self.starts_at) == Some(DURATION)
            && self.expires_at < i64::MAX - INTERVAL - KEEP
    }

    fn next(self) -> Self {
        Self {
            starts_at: self.starts_at + INTERVAL,
            expires_at: self.expires_at + INTERVAL,
        }
    }

    fn contains(self, at: i64) -> bool {
        (self.starts_at..self.expires_at).contains(&at)
    }

    fn safe_until(self, trusted: bool) -> i64 {
        self.expires_at - if trusted { 0 } else { UNCERTAINTY }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum RiftState {
    Open,
    Forecast,
    Expired,
    Maintenance,
    Unknown,
}

/// All times are Unix milliseconds on the host's corrected clock.
#[derive(Clone, Copy, Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RiftSchedule {
    pub now_ms: i64,
    pub measured: Option<Window>,
    pub next: Option<Window>,
    #[cfg_attr(test, ts(inline))]
    pub state: RiftState,
    /// Stop showing an opening by this time even without another host event.
    pub open_until: Option<i64>,
    #[serde(skip)]
    sources: (bool, Option<Source>),
    #[serde(skip)]
    offset_ms: i64,
}

impl RiftSchedule {
    pub fn changed_since(&self, prior: &Self) -> bool {
        self.measured != prior.measured
            || self.next != prior.next
            || self.state != prior.state
            || self.open_until != prior.open_until
            || self.sources != prior.sources
            || self.offset_ms.abs_diff(prior.offset_ms) >= 1_000
    }
}

/// A list read and a live event may arrive out of order. A withdrawal
/// carries the same host-local sequence even when there is no schedule.
#[derive(Clone, Copy, Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct RiftSample {
    pub seq: u64,
    #[cfg_attr(test, ts(optional))]
    pub region: Option<&'static str>,
    pub schedule: Option<RiftSchedule>,
    #[serde(skip)]
    at: Clock,
}

impl RiftSample {
    pub fn at_delivery(mut self, now: Clock) -> Self {
        if let Some(schedule) = &mut self.schedule {
            schedule.now_ms += self.at.elapsed(now);
        }
        self
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Preview(Window),
    Open(Window),
    #[serde(alias = "announcement", alias = "shortcut")]
    Hint,
}

impl Stage {
    pub fn words(self, lang: Language) -> (String, String) {
        let clock = |ms| {
            let m = crate::engine::local_minute(seconds(ms));
            format!("{:02}:{:02}", m / 60, m % 60)
        };
        let timed = |key, w: Window| {
            text(
                lang,
                key,
                &[
                    ("start", &clock(w.starts_at)),
                    ("end", &clock(w.expires_at)),
                ],
            )
        };
        let body = match self {
            Self::Preview(w) => timed("notice.abyss.preview", w),
            Self::Open(w) => timed("notice.abyss.open", w),
            Self::Hint => text(lang, "notice.abyss.hint", &[]),
        };
        (text(lang, "notice.abyss.title", &[]), body)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Clock {
    ms: i64,
    mono: Instant,
}

impl Clock {
    pub fn at(unix: f64) -> Self {
        Self {
            ms: (unix * 1000.).floor() as i64,
            mono: Instant::now(),
        }
    }

    fn elapsed(self, now: Self) -> i64 {
        let elapsed = now.mono.saturating_duration_since(self.mono).as_millis() as i64;
        // Monotonic time resists a wall-clock rollback. Recalculate after sleep
        // even on systems where the monotonic clock stopped while suspended.
        let wall = now.ms - self.ms;
        if wall > elapsed + 1_000 {
            wall
        } else {
            elapsed
        }
    }
}

fn seconds(ms: i64) -> f64 {
    ms as f64 / 1000.
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Origin {
    Live,
    Replay,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Snapshot {
    pub schema_version: u32,
    pub region: String,
    pub revision: u64,
    pub server_now_ms: i64,
    pub mode: Mode,
    #[serde(deserialize_with = "Option::deserialize")]
    pub confirmed: Option<Window>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub next: Option<Window>,
    pub source: Source,
    #[serde(deserialize_with = "Option::deserialize")]
    pub source_updated_at: Option<i64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Ready,
    Maintenance,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Mmk,
    Mmd,
    None,
}

/// Sent as one ordered batch, outside the tracker lock. A snapshot replacement
/// is complete; None revokes the subscription's clock and both windows.
pub enum Input {
    Identity(u64),
    Reset,
    Signal(AbyssSignal, Origin),
    /// Keep the socket receipt time even if the delivery thread is busy.
    Snapshot(Option<(Snapshot, Clock)>),
    /// Hide disconnected data from viewers but keep the dispatcher's cache.
    Disconnected,
}

pub type Inbox = std::sync::mpsc::Sender<Vec<Input>>;

#[derive(Clone, Debug, Default, PartialEq)]
struct Session {
    player: Option<String>,
    entered: Vec<i64>,
    game: Option<(Clock, i64)>,
}

/// The id survives a corrected start, and a hint can acquire its first
/// measured start. No hint's grouping interval is shown as an entrance time.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Slot {
    id: i64,
    start: Option<i64>,
    hinted_at: Option<i64>,
    preview: Option<u64>,
    notice: Option<u64>,
    /// Only a verified entry suppresses that character's catch-up across restarts.
    entered_by: Vec<String>,
    suppressed: bool,
    measured: bool,
    closed: bool,
}

impl Slot {
    /// A hint may already have been delivered before the measured start
    /// links its provisional key to a separate forecast.
    fn absorb(&mut self, hint: Slot) {
        self.preview = self.preview.or(hint.preview);
        self.notice = self.notice.or(hint.notice);
        self.hinted_at = self.hinted_at.or(hint.hinted_at);
        self.suppressed |= hint.suppressed;
        // The hint's grouping deadline is not evidence that an entrance closed.
        for id in hint.entered_by {
            if !self.entered_by.contains(&id) {
                self.entered_by.push(id);
            }
        }
    }

    fn end(&self) -> i64 {
        self.start.unwrap_or(self.id).saturating_add(DURATION)
    }

    fn key(&self, region: Region, preview: bool) -> String {
        let phase = if preview { "preview" } else { "open" };
        format!("abyss:{}:{}:{phase}", region.id(), self.id)
    }

    fn receipt(&self, preview: bool) -> Option<u64> {
        if preview { self.preview } else { self.notice }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AbyssState {
    local: Option<Window>,
    /// A cached measurement may outlive its receipts as a forecasting base.
    /// Never make it current again after the wall clock goes backwards.
    closed_through: i64,
    slots: Vec<Slot>,
    #[serde(skip)]
    session: Session,
    // A disconnect or character change does not cancel regional evidence.
    #[serde(skip)]
    hint: Option<(Clock, i64)>,
    #[serde(skip)]
    armed: Option<i64>,
    /// An expired or disconnected sample cannot establish a precise clock.
    /// It still rules out earlier times for the rest of this process.
    #[serde(skip)]
    lower_bound: Option<(Instant, i64)>,
    #[serde(skip)]
    community: Option<(Clock, Snapshot)>,
    #[serde(skip)]
    offline: bool,
}

#[derive(Default)]
pub struct Effects {
    pub wake: bool,
    pub persist: bool,
}

impl AbyssState {
    pub fn persisted_changed(&self, prior: &Self) -> bool {
        self.slots != prior.slots
            || self.local != prior.local
            || self.closed_through != prior.closed_through
    }

    fn earliest_utc(&self, now: Clock) -> i64 {
        self.lower_bound.map_or(0, |(mono, utc)| {
            utc + now.mono.saturating_duration_since(mono).as_millis() as i64
        })
    }

    fn time(&self, now: Clock) -> (i64, bool) {
        self.time_with(now, self.community.as_ref())
    }

    fn time_with(&self, now: Clock, community: Option<&(Clock, Snapshot)>) -> (i64, bool) {
        if let Some((sample, utc)) = self.session.game
            && sample.elapsed(now) <= SAMPLE_LIFETIME
        {
            return (utc + sample.elapsed(now), true);
        }
        let floor = self.earliest_utc(now);
        if let Some((received, s)) = community {
            let time = s.server_now_ms + received.elapsed(now);
            return (time.max(floor), time >= floor);
        }
        (now.ms.max(floor), false)
    }

    fn current(&self, measured: Option<Window>, utc: i64) -> Option<Window> {
        measured.filter(|w| w.contains(utc) && w.expires_at > self.closed_through)
    }

    /// Both callers take samples under the same notification store lock.
    pub fn sample(
        &self,
        region: &str,
        replay: bool,
        rules: &NotifyConfig,
        now: Clock,
    ) -> RiftSample {
        use std::sync::atomic::{AtomicU64, Ordering};
        static SEQ: AtomicU64 = AtomicU64::new(1);
        RiftSample {
            seq: SEQ.fetch_add(1, Ordering::Relaxed),
            region: Region::from_host(region).map(Region::id),
            schedule: self.rift(region, replay, rules, now),
            at: now,
        }
    }

    /// A read never arms a notice, changes a receipt or reveals who entered.
    fn rift(
        &self,
        region: &str,
        replay: bool,
        rules: &NotifyConfig,
        now: Clock,
    ) -> Option<RiftSchedule> {
        let region = Region::from_host(region)?;
        if replay
            || self
                .community
                .as_ref()
                .is_some_and(|(_, s)| !region.accepts(s))
        {
            return None;
        }
        let connected = self
            .community
            .as_ref()
            .filter(|_| !self.offline && rules.enabled && !rules.abyss.channels.is_empty());
        let (utc, trusted) = self.time_with(now, connected);
        let snapshot = connected.map(|(_, s)| s);
        let (measured, next) = windows_with(self.local, snapshot, utc);
        let open_until = self
            .current(measured, utc)
            // The subscription clock can lag behind a previously verified game
            // sample. In that case only an independent local window is usable.
            .filter(|w| trusted || Some(*w) == self.local)
            .filter(|w| {
                !self.matching_slot(*w).is_some_and(|i| {
                    let slot = &self.slots[i];
                    slot.closed && slot.measured
                })
            })
            .map(|w| w.safe_until(trusted))
            .filter(|&end| utc < end);
        let state = if open_until.is_some() {
            RiftState::Open
        } else if next.is_some() {
            RiftState::Forecast
        } else if snapshot.is_some_and(|s| s.mode == Mode::Maintenance) {
            RiftState::Maintenance
        } else if measured.is_some_and(|w| utc >= w.expires_at)
            || snapshot
                .and_then(|s| s.next)
                .is_some_and(|w| utc >= w.expires_at)
        {
            RiftState::Expired
        } else {
            RiftState::Unknown
        };
        Some(RiftSchedule {
            now_ms: utc,
            measured,
            next,
            state,
            open_until,
            sources: (
                measured.is_some() && measured == self.local,
                snapshot.map(|s| s.source),
            ),
            offset_ms: utc - now.ms,
        })
    }

    fn matching_slot(&self, window: Window) -> Option<usize> {
        self.slots
            .iter()
            // A replacement for a still-open, overlapping measurement
            // corrects the existing slot. Adjacent windows remain distinct.
            .position(|s| {
                s.start
                    .is_some_and(|t| t.abs_diff(window.starts_at) <= CORRECTION)
            })
            .or_else(|| {
                self.slots.iter().position(|s| {
                    !s.closed
                        && s.start
                            .is_some_and(|t| t.abs_diff(window.starts_at) < DURATION as u64)
                })
            })
    }

    fn slot(&mut self, window: Window, measured: bool) -> &mut Slot {
        let start = window.starts_at;
        let alias = |s: &Slot| {
            measured
                && s.start.is_none()
                && s.hinted_at
                    .is_some_and(|t| window.contains(t) || (t < start && start - t <= UNCERTAINTY))
        };
        let same = self
            .matching_slot(window)
            .or_else(|| self.slots.iter().position(alias));
        if let Some(mut i) = same {
            let slot = &mut self.slots[i];
            if measured && !slot.measured {
                // A late correction may outlive the forecast. Keep both receipts,
                // but only a measured expiry is final across clock changes.
                slot.closed = false;
                slot.measured = true;
            }
            if measured || !slot.measured {
                slot.start = Some(start);
            }
            while let Some(j) = self.slots.iter().position(alias) {
                let hint = self.slots.remove(j);
                if j < i {
                    i -= 1;
                }
                self.slots[i].absorb(hint);
            }
            return &mut self.slots[i];
        }
        self.slots.push(Slot {
            id: start,
            start: Some(start),
            measured,
            ..Default::default()
        });
        self.slots.last_mut().unwrap()
    }

    fn hint_slot(&mut self, at: i64) -> &mut Slot {
        // A later clock sample can move a hint into a forecast that did not
        // cover the first hint. Keep the original batch until a measurement
        // binds the two keys, without extending the first hint's lifetime.
        if let Some(i) = self.slots.iter().position(|s| {
            !s.closed
                && at < s.end()
                && s.hinted_at.is_some_and(|first| {
                    (first.saturating_sub(UNCERTAINTY)..first.saturating_add(DURATION))
                        .contains(&at)
                })
        }) {
            return &mut self.slots[i];
        }
        if let Some(i) = self
            .slots
            .iter()
            .position(|s| {
                let start = s.start.unwrap_or(s.id);
                (start..s.end()).contains(&at)
            })
            .or_else(|| {
                self.slots.iter().position(|s| {
                    s.start
                        .is_some_and(|t| t > at && t.abs_diff(at) <= CORRECTION)
                })
            })
        {
            return &mut self.slots[i];
        }
        self.slots.push(Slot {
            id: at,
            ..Default::default()
        });
        self.slots.last_mut().unwrap()
    }

    pub fn observe(&mut self, signal: AbyssSignal, origin: Origin, now: Clock) -> Effects {
        if origin != Origin::Live
            || signal.observed_at_ms <= 0
            || signal.kind() == Kind::Unspecified
        {
            return Effects::default();
        }
        let observed = signal.observed_at_ms;
        let age = now.ms - observed;
        if let Some(sample) = signal.server_sample_ms
            && sample.abs_diff(observed) <= UNCERTAINTY as u64
            && (0..HINT_TTL).contains(&age)
            && sample + age >= self.earliest_utc(now)
        {
            self.session.game = Some((now, sample + age));
            self.lower_bound = Some((now.mono, sample + age));
        }
        let mut effects = Effects {
            wake: true,
            persist: false,
        };
        let (utc, _) = self.time(now);
        match signal.kind() {
            Kind::Window => {
                let w = Window {
                    starts_at: signal.starts_at_ms.unwrap_or_default(),
                    expires_at: signal.expires_at_ms.unwrap_or_default(),
                };
                if w.valid()
                    && w.starts_at <= utc + UNCERTAINTY
                    && self.local.is_none_or(|prior| {
                        prior.starts_at <= w.starts_at
                            || prior.starts_at.abs_diff(w.starts_at) <= CORRECTION
                    })
                {
                    effects.persist = self.local != Some(w);
                    self.local = Some(w);
                }
            }
            Kind::Shortcut | Kind::Announcement if (0..HINT_TTL).contains(&age) => {
                let at = utc - age;
                let slot = self.hint_slot(at);
                if slot.hinted_at.is_none() {
                    slot.hinted_at = Some(at);
                    self.hint = Some((now, at));
                    effects.persist = true;
                }
            }
            Kind::Entered | Kind::Visited | Kind::Cleared => {
                if let Some(start) = signal.starts_at_ms.filter(|s| *s > 0)
                    && !self.session.entered.contains(&start)
                {
                    self.session.entered.push(start);
                }
            }
            _ => {}
        }
        effects
    }

    pub fn merge_snapshot(&mut self, region: Region, s: Snapshot, now: Clock) -> bool {
        if s.schema_version != 1
            || !region.accepts(&s)
            || s.server_now_ms <= 0
            || s.server_now_ms.abs_diff(now.ms) > UNCERTAINTY as u64
            || s.confirmed
                .is_some_and(|w| !w.valid() || s.source != Source::Mmk)
            || s.next
                .is_some_and(|w| !w.valid() || s.source == Source::None)
        {
            return false;
        }
        if let Some((received, old)) = &mut self.community
            && old.revision >= s.revision
        {
            if old.revision == s.revision && s.server_now_ms > old.server_now_ms {
                *received = now;
                old.server_now_ms = s.server_now_ms;
                self.offline = false;
                return true;
            }
            return false;
        }
        self.community = Some((now, s));
        self.offline = false;
        true
    }

    pub fn clear_snapshot(&mut self) {
        self.community = None;
        self.offline = false;
    }

    // A single ordered batch can end or switch sessions before planning.
    // Bind verified progress to its window before discarding the session.
    fn end_session(&mut self, now: Clock) -> bool {
        let (measured, _) = windows(self, self.time(now).0);
        let prior = std::mem::take(&mut self.session);
        if let (Some(id), Some(window)) = (prior.player, measured)
            && prior
                .entered
                .iter()
                .any(|t| t.abs_diff(window.starts_at) <= CORRECTION)
        {
            let slot = self.slot(window, true);
            if !slot.entered_by.contains(&id) {
                slot.entered_by.push(id);
            }
            return true;
        }
        false
    }

    pub fn apply(&mut self, region: Region, input: Input, now: Clock) -> Effects {
        let mut persist = false;
        match input {
            Input::Signal(signal, origin) => return self.observe(signal, origin, now),
            Input::Identity(id) => {
                let player = id.to_string();
                if self.session.player.as_ref() == Some(&player) {
                    return Effects::default();
                }
                if self.session.player.is_some() {
                    persist = self.end_session(now);
                }
                self.session.player = Some(player);
            }
            Input::Reset if self.session == Session::default() => return Effects::default(),
            Input::Reset => persist = self.end_session(now),
            Input::Snapshot(Some((s, received))) => {
                return Effects {
                    wake: self.merge_snapshot(region, s, received),
                    persist: false,
                };
            }
            Input::Snapshot(None) => self.clear_snapshot(),
            Input::Disconnected => self.offline = true,
        }
        Effects {
            wake: true,
            persist,
        }
    }

    pub fn receipt(&self, p: &Planned) -> Option<u64> {
        let Subject::Abyss { region, stage } = &p.subject else {
            return None;
        };
        let preview = matches!(stage, Stage::Preview(_));
        self.slots
            .iter()
            .find(|s| s.key(*region, preview) == p.key)?
            .receipt(preview)
    }

    pub fn sent(&mut self, p: &Planned, id: u64) {
        let Subject::Abyss { region, stage } = &p.subject else {
            return;
        };
        let preview = matches!(stage, Stage::Preview(_));
        if let Some(slot) = self
            .slots
            .iter_mut()
            .find(|s| s.key(*region, preview) == p.key)
        {
            if preview {
                slot.preview = Some(id)
            } else {
                slot.notice = Some(id)
            }
        }
    }
}

/// Choose one authoritative measured interval and at most its immediate
/// successor. Predictions are never promoted by the passage of time.
fn windows(state: &AbyssState, utc: i64) -> (Option<Window>, Option<Window>) {
    windows_with(state.local, state.community.as_ref().map(|(_, s)| s), utc)
}

fn windows_with(
    local: Option<Window>,
    snapshot: Option<&Snapshot>,
    utc: i64,
) -> (Option<Window>, Option<Window>) {
    let snapshot = snapshot.filter(|s| s.mode == Mode::Ready);
    let community = snapshot.and_then(|s| s.confirmed);
    let measured = match (local, community) {
        (Some(local), Some(remote)) if remote.starts_at >= local.expires_at => Some(remote),
        (local, remote) => local.or(remote),
    };
    let estimate = measured.map(Window::next).filter(|w| utc < w.expires_at);
    let published = snapshot.and_then(|s| s.next).filter(|w| utc < w.expires_at);
    let next = if measured == local && estimate.is_some() {
        estimate
    } else if snapshot.is_some_and(|s| s.source == Source::Mmk) {
        published.or(estimate)
    } else {
        estimate.or(published)
    };
    (measured, next)
}

/// Called on the dispatcher's copy of the store. The bell uses a copy for
/// its read-only preview, so opening it cannot arm or suppress a delivery.
pub fn plan_abyss(
    region: Region,
    state: &mut AbyssState,
    login: Option<&str>,
    rules: &NotifyConfig,
    now: Clock,
) -> Vec<Planned> {
    let (utc, trusted) = state.time(now);
    let (measured, next) = windows(state, utc);
    let current = state.current(measured, utc);
    state.slots.retain(|s| s.end().saturating_add(KEEP) > utc);
    for slot in &mut state.slots {
        slot.closed |= utc >= slot.end();
    }
    // Remember an already expired first observation across a wall-clock rollback.
    if let Some(window) = measured
        && utc >= window.expires_at
    {
        state.closed_through = state.closed_through.max(window.expires_at);
        if utc < window.expires_at + KEEP {
            state.slot(window, true).closed = true;
        }
    }
    let enabled = rules.enabled && !rules.abyss.channels.is_empty();
    let host = |at| seconds(now.ms + (at - utc));
    let mut plan = vec![];
    let armed = state.armed.take();
    if let Some(w) = next
        && enabled
        && rules.abyss.lead_mins > 0
    {
        let at = w.starts_at - i64::from(rules.abyss.lead_mins) * 60_000;
        let slot = state.slot(w, false);
        // Only an already scheduled wake can cross the boundary by a small
        // scheduling delay. Late snapshots and wake from sleep never send old previews.
        let due = utc <= at || (armed == Some(at) && utc - at < 1_000);
        if !slot.closed && utc < w.starts_at && (slot.preview.is_some() || due) {
            plan.push(Planned {
                key: slot.key(region, true),
                at: host(at),
                until: host(w.starts_at),
                character: String::new(),
                subject: Subject::Abyss {
                    region,
                    stage: Stage::Preview(w),
                },
            });
            if utc < at {
                state.armed = Some(at);
            }
        }
    }
    state.hint = state.hint.filter(|(received, at)| {
        current.is_none()
            && received.elapsed(now) < HINT_TTL
            && (0..HINT_TTL).contains(&(utc - *at))
    });
    let verified = login.filter(|id| state.session.player.as_deref() == Some(*id));
    let (slot, stage, until, observed_entry) = if let Some(w) = current {
        let entered = state
            .session
            .entered
            .iter()
            .any(|t| t.abs_diff(w.starts_at) <= CORRECTION);
        let slot = state.slot(w, true);
        (slot, Stage::Open(w), w.expires_at, entered)
    } else if let Some((_, at)) = state.hint {
        let entered = state
            .session
            .entered
            .iter()
            .any(|t| (*t..t.saturating_add(DURATION)).contains(&at));
        (state.hint_slot(at), Stage::Hint, at + HINT_TTL, entered)
    } else {
        return plan;
    };
    // Only a verified current character can suppress a redundant catch-up.
    let entered = verified.is_some_and(|id| {
        if slot.entered_by.iter().any(|prior| prior == id) {
            return true;
        }
        if observed_entry {
            slot.entered_by.push(id.to_owned());
        }
        observed_entry
    });
    if !enabled {
        slot.suppressed = true;
    }
    let uncertain = current.is_some_and(|w| utc >= w.safe_until(trusted));
    let deliver = !slot.closed && !slot.suppressed && !entered && !uncertain;
    // A precise observation can still improve the existing row after login
    // or progress changed. Expire such a revision for delivery immediately.
    if deliver || (slot.notice.is_some() && current.is_some()) {
        plan.push(Planned {
            key: slot.key(region, false),
            at: seconds(now.ms),
            until: if deliver {
                host(until)
            } else {
                seconds(now.ms)
            },
            character: String::new(),
            subject: Subject::Abyss { region, stage },
        });
    }
    plan
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod transport_tests;
