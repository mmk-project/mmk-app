//! The floating panels over the game: one window (`STAGE`, transparent, no frame, above other windows, not in the
//! taskbar, never taking the keyboard) over the game's drawing area, showing one page of the UI
//! (`#/overlay/stage`, src/overlay/StageApp.vue) with every panel on it.
//!
//! The window lets the mouse through to the game, except where the page says a panel takes it (`overlay_hits`): a panel
//! being placed (`OverlayFrame::pinned` false: a handle to drag it by, a button to pin it), and what a pinned panel
//! marks as clickable. Whether the mouse goes through is the whole window's (`set_ignore_cursor_events`), so a watcher
//! (`watch`) checks the cursor every `CURSOR_EVERY`. A panel's place is kept against the
//! game's drawing area (`OverlayFrame::rel_x`), which clips any overflow; the window follows the game's once a
//! frame (`OverlayConfig::fps`), and what the panels show goes to the page at most once a frame. With no game window the window covers the main screen, for the notices.
//!
//! The window is there while the settings ask for a panel, or while a notice has something to show.
use crate::App;
use crate::notify::{Channel, Device, Notice, Sink, Undelivered};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

/// The one window of the panels.
const STAGE: &str = "ov-stage";
const PAGE: &str = "index.html#/overlay/stage";
/// How often the cursor is looked at, to let the mouse through or not.
const CURSOR_EVERY: Duration = Duration::from_millis(16);

/// The stage has its own names store and may already be open when the game data arrives.
pub(crate) fn data_ready(app: &AppHandle, event: &str) {
    let _ = app.emit_to(STAGE, event, ());
}

/// The panels.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Widget {
    Notice,
    Minimap,
    Meter,
    Altering,
}

impl Widget {
    /// Every panel, in the order of `index` (a test holds them to it: a new one is listed here and in the config's
    /// `frame`/`frame_mut`/`on`, which the compiler checks).
    const ALL: [Widget; 4] = [
        Widget::Notice,
        Widget::Minimap,
        Widget::Meter,
        Widget::Altering,
    ];

    fn index(self) -> usize {
        self as usize
    }
}

/// Where a panel is and how it is held.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct OverlayFrame {
    /// No handle; the mouse goes through it but for what it marks as clickable.
    pub pinned: bool,
    /// Size, percent (at the game's height of `ref_h`).
    pub scale: u32,
    /// Signed fractions of the drawing area, from the nearest horizontal and vertical edges.
    /// Missing edge flags on a placed panel identify an old top-left position.
    pub right: Option<bool>,
    pub bottom: Option<bool>,
    pub rel_x: Option<f64>,
    pub rel_y: Option<f64>,
    /// The drawing area's height (pixels) when it was placed: the panel grows and shrinks with it.
    pub ref_h: Option<u32>,
}

impl Default for OverlayFrame {
    fn default() -> Self {
        Self {
            pinned: true,
            scale: 100,
            right: None,
            bottom: None,
            rel_x: None,
            rel_y: None,
            ref_h: None,
        }
    }
}

impl OverlayFrame {
    pub fn clamped(mut self) -> Self {
        self.scale = self.scale.clamp(10, 300);
        if self.right.is_none() || self.bottom.is_none() {
            self.rel_x = self.rel_x.map(|v| v.clamp(0.0, 1.0));
            self.rel_y = self.rel_y.map(|v| v.clamp(0.0, 1.0));
        }
        self
    }
}

/// How often the panels are redrawn: what they show goes to the page at most this often, and the window follows the
/// game's at this rate (Miau 2026-12-10: over the game, the panels' rate matters as much as the game's own).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum Fps {
    #[serde(rename = "10")]
    F10,
    #[serde(rename = "15")]
    F15,
    #[serde(rename = "30")]
    F30,
    #[serde(rename = "60")]
    F60,
}

impl Fps {
    pub fn per_second(self) -> u32 {
        match self {
            Fps::F10 => 10,
            Fps::F15 => 15,
            Fps::F30 => 30,
            Fps::F60 => 60,
        }
    }

    /// The time between two frames.
    pub fn every(self) -> Duration {
        Duration::from_secs(1) / self.per_second()
    }
}

/// The floating windows' settings.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct OverlayConfig {
    #[serde(default = "default_on")]
    pub notice_on: bool,
    #[serde(default = "opaque")]
    pub notice_opacity: u32,
    /// Hide game panels while another application has focus.
    #[serde(default = "default_on")]
    pub hide_in_background: bool,
    /// The panels' rate.
    pub fps: Fps,
    pub notice: OverlayFrame,
    /// Seconds a notice stays (0: until closed).
    pub notice_secs: u32,
    pub minimap: MinimapConfig,
    pub meter: MeterConfig,
    pub altering: AlteringConfig,
}

fn default_on() -> bool {
    true
}
fn opaque() -> u32 {
    100
}

impl Default for OverlayConfig {
    fn default() -> Self {
        Self {
            // PM 2026-12-10: 30 until the game's frame rate is measured with each.
            fps: Fps::F30,
            notice: OverlayFrame::default(),
            notice_on: true,
            notice_opacity: 100,
            hide_in_background: true,
            notice_secs: 8,
            minimap: MinimapConfig::default(),
            meter: MeterConfig::default(),
            altering: AlteringConfig::default(),
        }
    }
}

impl OverlayConfig {
    pub fn clamped(mut self) -> Self {
        self.notice = self.notice.clamped();
        self.notice_opacity = self.notice_opacity.min(100);
        self.minimap.background_opacity = self.minimap.background_opacity.min(100);
        self.notice_secs = self.notice_secs.min(300);
        self.minimap.frame = self.minimap.frame.clamped();
        self.minimap.radius = self.minimap.radius.clamp(10, 100);
        self.meter.frame = self.meter.frame.clamped();
        self.meter.rows = self.meter.rows.clamp(1, 10);
        self.meter.opacity = self.meter.opacity.min(100);
        self.altering.frame = self.altering.frame.clamped();
        if !matches!(self.altering.columns, 1 | 2 | 3 | 6) {
            self.altering.columns = 1;
        }
        self.altering.per_row = self.altering.per_row.clamp(1, 10);
        self.altering.gap = (self.altering.gap * 4.0).round().clamp(0.0, 12.0) / 4.0;
        self.altering.background_opacity = self.altering.background_opacity.min(100);
        self
    }

    // Only the settings batch may publish a complete pinned anchor. A scale edit
    // alone must leave even a pre-existing unplaced panel where it was.
    pub fn valid_changes(&self, before: &Self) -> bool {
        Widget::ALL.into_iter().all(|w| {
            let (f, old) = (self.frame(w), before.frame(w));
            let moved = (f.pinned, f.right, f.bottom, f.rel_x, f.rel_y, f.ref_h)
                != (
                    old.pinned, old.right, old.bottom, old.rel_x, old.rel_y, old.ref_h,
                );
            (f.scale == old.scale || f.scale % 5 == 0)
                && (!moved
                    || (f.pinned
                        && f.right.is_some()
                        && f.bottom.is_some()
                        && f.rel_x.is_some_and(f64::is_finite)
                        && f.rel_y.is_some_and(f64::is_finite)
                        && f.ref_h.is_some_and(|h| h > 0)))
        })
    }

    /// The panel is enabled independently of the delivery channels.
    fn on(&self, w: Widget) -> bool {
        match w {
            Widget::Notice => self.notice_on,
            Widget::Minimap => self.minimap.on,
            Widget::Meter => self.meter.on,
            Widget::Altering => self.altering.on,
        }
    }

    fn frame(&self, w: Widget) -> &OverlayFrame {
        match w {
            Widget::Notice => &self.notice,
            Widget::Minimap => &self.minimap.frame,
            Widget::Meter => &self.meter.frame,
            Widget::Altering => &self.altering.frame,
        }
    }

    fn frame_mut(&mut self, w: Widget) -> &mut OverlayFrame {
        match w {
            Widget::Notice => &mut self.notice,
            Widget::Minimap => &mut self.minimap.frame,
            Widget::Meter => &mut self.meter.frame,
            Widget::Altering => &mut self.altering.frame,
        }
    }
}

/// What the altering (加工) facilities are making.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(default, rename_all = "camelCase")]
pub struct AlteringConfig {
    pub on: bool,
    pub frame: OverlayFrame,
    pub compact: bool,
    pub columns: u32,
    pub per_row: u32,
    /// Compact item spacing in UnoCSS steps. A quarter step is one pixel at 100%.
    pub gap: f32,
    pub background_opacity: u32,
}

impl Default for AlteringConfig {
    fn default() -> Self {
        Self {
            on: false,
            frame: OverlayFrame::default(),
            compact: false,
            columns: 1,
            per_row: 6,
            gap: 2.0,
            background_opacity: 0,
        }
    }
}

/// The damage ranking of the fight going on.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MeterConfig {
    pub on: bool,
    pub frame: OverlayFrame,
    /// How many rows (the best ones).
    pub rows: u32,
    /// Background opacity, percent.
    pub opacity: u32,
    /// Shown only while a fight is going on (the engine's `in_combat`).
    pub combat_only: bool,
}

impl Default for MeterConfig {
    fn default() -> Self {
        Self {
            on: false,
            frame: OverlayFrame::default(),
            rows: 6,
            opacity: 90,
            combat_only: false,
        }
    }
}

/// The minimap drawn over the game's own.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MinimapConfig {
    #[serde(default)]
    pub background_opacity: u32,
    pub on: bool,
    pub frame: OverlayFrame,
    /// How far the map reaches from us, metres (the game's own minimap reaches about 28).
    pub radius: u32,
    /// Mark our party.
    pub party: bool,
    /// Mark chests in view.
    pub chests: bool,
    /// Mark the orbs of quests in view.
    pub orbs: bool,
}

impl Default for MinimapConfig {
    fn default() -> Self {
        Self {
            on: false,
            frame: OverlayFrame::default(),
            radius: 28,
            background_opacity: 0,
            party: true,
            chests: false,
            orbs: false,
        }
    }
}

/// What one panel holds in the running app.
#[derive(Default)]
struct Slot {
    /// Its part of the page is listening (it asked for what came before: `overlay_take`).
    ready: AtomicBool,
    /// What came while it was not: notices (each), or the latest of the others (one).
    pending: Mutex<Vec<String>>,
    /// What it shows waiting to go out (not the notices'; see `Gate`).
    gate: Mutex<Gate<(&'static str, serde_json::Value)>>,
}

/// Lets one item through now and then, and keeps the latest of those it holds back, so that the last of a run is not
/// lost: the caller sends what `flush` returns once the wait is over.
#[derive(Debug)]
struct Gate<T> {
    last: Option<Instant>,
    held: Option<T>,
    /// A flush is on its way.
    waiting: bool,
}

impl<T> Default for Gate<T> {
    fn default() -> Self {
        Self {
            last: None,
            held: None,
            waiting: false,
        }
    }
}

/// What `Gate::offer` says to do with an item.
#[derive(Debug, PartialEq)]
enum Offer<T> {
    /// Send it now.
    Send(T),
    /// Held; `Some(wait)`: flush after that long (none: a flush is already coming).
    Held(Option<Duration>),
}

impl<T> Gate<T> {
    fn offer(&mut self, now: Instant, every: Duration, item: T) -> Offer<T> {
        let since = self.last.map(|t| now.saturating_duration_since(t));
        match since {
            Some(d) if d < every => {
                self.held = Some(item);
                if self.waiting {
                    Offer::Held(None)
                } else {
                    self.waiting = true;
                    Offer::Held(Some(every - d))
                }
            }
            _ => {
                self.last = Some(now);
                self.held = None;
                Offer::Send(item)
            }
        }
    }

    /// The wait is over: what was held back, if anything.
    fn flush(&mut self, now: Instant) -> Option<T> {
        self.waiting = false;
        let item = self.held.take();
        if item.is_some() {
            self.last = Some(now);
        }
        item
    }
}

/// The ranking window is asked for: the engine makes meter views for it even with the main window in the tray.
pub fn meter_wanted(app: &AppHandle) -> bool {
    app.try_state::<Overlay>()
        .is_some_and(|o| o.meter_on.load(Ordering::Relaxed))
}

/// Where the window is and what of it takes the mouse, as the cursor watcher needs it.
#[derive(Clone, Debug, Default, PartialEq)]
struct Hits {
    /// The window's top left corner on the desktop (pixels) and its pixels per css pixel.
    origin: (i32, i32),
    scale: f64,
    /// What takes the mouse: x, y, width, height in the page (css pixels).
    rects: Vec<[f64; 4]>,
    /// A panel is being dragged: the window takes the mouse wherever the cursor is, so that the drag is not lost to the
    /// game when the cursor runs ahead of the panel.
    hold: bool,
}

impl Hits {
    /// The window takes the mouse with the cursor at `p` (desktop pixels).
    fn takes(&self, p: (i32, i32)) -> bool {
        if self.hold {
            return true;
        }
        if self.scale <= 0.0 {
            return false;
        }
        let x = f64::from(p.0 - self.origin.0) / self.scale;
        let y = f64::from(p.1 - self.origin.1) / self.scale;
        self.rects
            .iter()
            .any(|r| x >= r[0] && y >= r[1] && x < r[0] + r[2] && y < r[1] + r[3])
    }
}

/// What the panels hold in the running app.
#[derive(Default)]
pub struct Overlay {
    slots: [Slot; Widget::ALL.len()],
    editing: Mutex<Option<Placement>>,
    /// The settings ask for the ranking (read by the engine for every packet, so not behind the config lock).
    meter_on: AtomicBool,
    /// A notice is shown (or the notices' panel is being placed): the window must be there for it.
    notice_on: AtomicBool,
    /// The window is being made, in another thread now.
    opening: AtomicBool,
    /// The follower of the game window and the cursor watcher are running.
    watching: AtomicBool,
    /// Where the window is and what of it takes the mouse.
    hits: Mutex<Hits>,
    /// The window takes the mouse now (what the cursor watcher last set).
    taking: AtomicBool,
    /// The game is in front, and the window's height (pixels): what the page was last told (`stage` event).
    front: AtomicBool,
    has_game_window: AtomicBool,
    height: AtomicU32,
    /// A fight is going on: what the page was last told.
    combat: AtomicBool,
    untracked: AtomicBool,
    /// The height the page was last told.
    told_h: AtomicU32,
}

/// Never shared with the live settings or the settings writer.
#[derive(Clone, Serialize)]
pub struct Placement {
    id: String,
    widget: Widget,
    preview: OverlayConfig,
}

impl Overlay {
    fn placing(&self, widget: Widget) -> bool {
        self.editing
            .lock()
            .as_ref()
            .is_some_and(|e| e.widget == widget)
    }

    fn clear_hits(&self) {
        let mut hits = self.hits.lock();
        hits.hold = false;
        hits.rects.clear();
    }

    fn begin(&self, edit: Placement) -> Option<Placement> {
        let mut editing = self.editing.lock();
        self.clear_hits();
        editing.replace(edit)
    }

    // Pin transfers the anchor to the owner and revokes the handle in the
    // same critical section. No late drag can replace the pinned anchor.
    fn place(&self, id: &str, widget: Widget, frame: OverlayFrame) -> Option<Placement> {
        let mut editing = self.editing.lock();
        let edit = editing
            .as_mut()
            .filter(|e| e.id == id && e.widget == widget)?;
        let current = edit.preview.frame_mut(widget);
        *current = OverlayFrame {
            scale: current.scale,
            ..frame
        };
        if !current.pinned {
            return None;
        }
        self.clear_hits();
        editing.take()
    }

    fn finish(&self, id: Option<&str>) -> Option<Placement> {
        let mut editing = self.editing.lock();
        if editing.is_none() || (id.is_some() && editing.as_ref().map(|e| e.id.as_str()) != id) {
            return None;
        }
        self.clear_hits();
        editing.take()
    }

    fn set_hits(&self, id: Option<&str>, rects: Vec<[f64; 4]>, hold: bool) -> bool {
        // Check under the same lock as finish: a late drag must never recapture the mouse.
        let editing = self.editing.lock();
        if editing.as_ref().map(|e| e.id.as_str()) != id || (hold && id.is_none()) {
            return false;
        }
        let mut hits = self.hits.lock();
        (hits.rects, hits.hold) = (rects, hold);
        true
    }

    fn of(&self, w: Widget) -> &Slot {
        &self.slots[w.index()]
    }
}

/// What the page is told of the game (`stage` event, and `overlay_stage`).
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StageView {
    /// The game window is in front.
    pub front: bool,
    /// A game client area is available, even when another window has focus.
    pub has_game_window: bool,
    /// The window's height (pixels): the panels grow and shrink with it. The page's own height in css pixels is
    /// rounded, so it cannot tell this exactly.
    pub height: u32,
    /// A fight is going on (the engine's status, `in_combat`): a panel set to show only then (`MeterConfig::combat_only`)
    /// goes when it is over.
    pub combat: bool,
    /// The current field is excluded from recording.
    pub untracked: bool,
}

/// Where the window goes: on the game's drawing area, or with no game window the main screen (for the notices).
fn stage_rect(
    look: &crate::gamewin::Look,
    screen: Option<crate::gamewin::Rect>,
) -> Option<crate::gamewin::Rect> {
    look.rect.or(screen)
}

/// The main screen (pixels).
fn screen(app: &AppHandle) -> Option<crate::gamewin::Rect> {
    let m = app.primary_monitor().ok()??;
    Some(crate::gamewin::Rect {
        x: m.position().x,
        y: m.position().y,
        w: m.size().width as i32,
        h: m.size().height as i32,
    })
}

/// The window is asked for: a panel is on, or a notice is shown.
fn wanted(app: &AppHandle) -> bool {
    let st = app.state::<App>();
    let on = {
        let o = &st.config.lock().overlay;
        o.minimap.on || o.meter.on || o.altering.on
    };
    let stage = app.state::<Overlay>();
    on || stage.notice_on.load(Ordering::SeqCst) || stage.editing.lock().is_some()
}

/// How the follower's rounds are timed: the cost of watching the game window, logged once a minute while it runs.
#[derive(Default)]
struct Rounds {
    n: u32,
    total: Duration,
    max: Duration,
    since: Option<Instant>,
}

impl Rounds {
    /// One round took `d`; the line to log once a minute has gone by.
    fn add(&mut self, now: Instant, d: Duration) -> Option<String> {
        let since = *self.since.get_or_insert(now);
        self.n += 1;
        self.total += d;
        self.max = self.max.max(d);
        if now.saturating_duration_since(since) < Duration::from_secs(60) {
            return None;
        }
        let line = format!(
            "overlay: {} rounds watching the game window, {:.2} ms each, {:.2} ms at most",
            self.n,
            self.total.as_secs_f64() * 1000.0 / f64::from(self.n),
            self.max.as_secs_f64() * 1000.0
        );
        *self = Self::default();
        Some(line)
    }
}

/// Put the window on the game's drawing area, and tell the page whether the game is in front.
fn place(app: &AppHandle, win: &tauri::WebviewWindow, look: &crate::gamewin::Look) {
    if let Some(r) = stage_rect(look, screen(app)) {
        let at = tauri::PhysicalPosition::new(r.x, r.y);
        let size = tauri::PhysicalSize::new(r.w.max(1) as u32, r.h.max(1) as u32);
        if win.outer_position().is_ok_and(|p| p != at) {
            let _ = win.set_position(at);
        }
        if win.inner_size().is_ok_and(|s| s != size) {
            let _ = win.set_size(size);
        }
        let scale = win.scale_factor().unwrap_or(1.0);
        let st = app.state::<Overlay>();
        let mut h = st.hits.lock();
        (h.origin, h.scale) = ((r.x, r.y), scale);
        st.height.store(r.h.max(1) as u32, Ordering::SeqCst);
    }
    let state = app.state::<App>();
    let combat = state.engine.status.lock().in_combat;
    let untracked = state.engine.tracker.lock().fights.untracked();
    let st = app.state::<Overlay>();
    let view = StageView {
        front: look.shows_game(),
        has_game_window: look.rect.is_some(),
        height: st.height.load(Ordering::SeqCst),
        combat,
        untracked,
    };
    let was = StageView {
        front: st.front.swap(view.front, Ordering::SeqCst),
        has_game_window: st
            .has_game_window
            .swap(view.has_game_window, Ordering::SeqCst),
        height: st.told_h.swap(view.height, Ordering::SeqCst),
        combat: st.combat.swap(view.combat, Ordering::SeqCst),
        untracked: st.untracked.swap(view.untracked, Ordering::SeqCst),
    };
    if was != view
        && let Err(e) = app.emit_to(STAGE, "stage", view)
    {
        crate::log::warn(format_args!("overlay: stage: {e}"));
    }
}

/// Follow the game window and let clicks pass through outside the interactive areas.
fn watch(app: AppHandle) {
    let follower = app.clone();
    std::thread::spawn(move || {
        let app = follower;
        let mut rounds = Rounds::default();
        loop {
            std::thread::sleep(frame(&app));
            let Some(win) = app.get_webview_window(STAGE) else {
                continue;
            };
            let began = Instant::now();
            place(&app, &win, &crate::gamewin::look());
            if let Some(line) = rounds.add(Instant::now(), began.elapsed()) {
                crate::log::info(format_args!("{line}"));
            }
        }
    });
    std::thread::spawn(move || {
        // A failure is logged once until it works again (the watcher tries every look).
        let mut failing = false;
        loop {
            std::thread::sleep(CURSOR_EVERY);
            let Some(win) = app.get_webview_window(STAGE) else {
                continue;
            };
            let Some(p) = crate::gamewin::cursor() else {
                continue;
            };
            let st = app.state::<Overlay>();
            let takes = st.hits.lock().takes(p);
            if st.taking.swap(takes, Ordering::SeqCst) != takes {
                match win.set_ignore_cursor_events(!takes) {
                    Ok(()) => failing = false,
                    Err(e) => {
                        // Not set: try again on the next look.
                        st.taking.store(!takes, Ordering::SeqCst);
                        if !std::mem::replace(&mut failing, true) {
                            crate::log::warn(format_args!(
                                "overlay: letting the mouse through: {e}"
                            ));
                        }
                    }
                }
            }
        }
    });
}

/// Make the window, in another thread (a window made inside a command of the window's own can hang).
fn open(app: &AppHandle) {
    let st = app.state::<Overlay>();
    if st.opening.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = build(&app) {
            crate::log::warn(format_args!("overlay: window: {e}"));
            interrupt(&app);
        }
        app.state::<Overlay>()
            .opening
            .store(false, Ordering::SeqCst);
    });
}

fn build(app: &AppHandle) -> tauri::Result<()> {
    if app.get_webview_window(STAGE).is_some() {
        return Ok(());
    }
    let st = app.state::<Overlay>();
    for s in &st.slots {
        s.ready.store(false, Ordering::SeqCst);
    }
    *st.hits.lock() = Hits::default();
    let gpu = app.state::<App>().gpu;
    // The same arguments as the main window's: windows of one app must be made alike.
    let base = app
        .config()
        .app
        .windows
        .iter()
        .find(|x| x.label == crate::web::MAIN_WINDOW)
        .and_then(|x| x.additional_browser_args.clone())
        .unwrap_or_default();
    let win = WebviewWindowBuilder::new(app, STAGE, WebviewUrl::App(PAGE.into()))
        .title("MMK")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        // Clicking a panel must not take the keyboard from the game.
        .focusable(false)
        .visible(false)
        .additional_browser_args(&crate::browser_args(&base, gpu))
        .build()?;
    app.state::<crate::sysstat::WebViews>().observe(&win);
    // Nothing takes the mouse until the page says what does.
    if let Err(e) = win.set_ignore_cursor_events(true) {
        crate::log::warn(format_args!("overlay: letting the mouse through: {e}"));
    }
    st.taking.store(false, Ordering::SeqCst);
    place(app, &win, &crate::gamewin::look());
    let _ = win.show();
    let handle = app.clone();
    win.on_window_event(move |e| {
        if let WindowEvent::Destroyed = e {
            handle.state::<Overlay>().clear_hits();
            if let Some(edit) = handle.state::<Overlay>().finish(None) {
                notify_end(&handle, edit, false);
            }
            let st = handle.state::<Overlay>();
            for s in &st.slots {
                s.ready.store(false, Ordering::SeqCst);
            }
            // A notice came as the window went: it needs a new one.
            if !st.of(Widget::Notice).pending.lock().is_empty() {
                open(&handle);
            }
        }
    });
    Ok(())
}

/// A notice (`shown`: as the page takes it) goes to its panel, making the window first if it is not there.
pub fn show(app: &AppHandle, shown: String) -> Result<(), String> {
    let st = app.state::<Overlay>();
    st.notice_on.store(true, Ordering::SeqCst);
    let slot = st.of(Widget::Notice);
    if app.get_webview_window(STAGE).is_some() && slot.ready.load(Ordering::SeqCst) {
        let v = serde_json::from_str::<serde_json::Value>(&shown).map_err(|e| e.to_string())?;
        return app.emit_to(STAGE, "notify", v).map_err(|e| e.to_string());
    }
    slot.pending.lock().push(shown);
    open(app);
    Ok(())
}

/// The time between two of the panels' frames, as the settings ask.
fn frame(app: &AppHandle) -> Duration {
    app.state::<App>().config.lock().overlay.fps.every()
}

/// The latest of what a panel shows (not a series of them): to the page at most once a frame, the last of a run as
/// soon as the frame is over (`Gate`).
fn feed(app: &AppHandle, w: Widget, event: &'static str, data: &impl Serialize) {
    let v = match serde_json::to_value(data) {
        Ok(v) => v,
        Err(e) => {
            crate::log::warn(format_args!("overlay: {event}: {e}"));
            return;
        }
    };
    let every = frame(app);
    let offer = app
        .state::<Overlay>()
        .of(w)
        .gate
        .lock()
        .offer(Instant::now(), every, (event, v));
    match offer {
        Offer::Send((event, v)) => deliver(app, w, event, v),
        Offer::Held(None) => {}
        Offer::Held(Some(wait)) => {
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(wait);
                let held = app
                    .state::<Overlay>()
                    .of(w)
                    .gate
                    .lock()
                    .flush(Instant::now());
                if let Some((event, v)) = held {
                    deliver(&app, w, event, v);
                }
            });
        }
    }
}

/// To the page if the panel listens, else kept for it (the latest only).
fn deliver(app: &AppHandle, w: Widget, event: &str, v: serde_json::Value) {
    let slot = app.state::<Overlay>();
    let slot = slot.of(w);
    if slot.ready.load(Ordering::SeqCst) {
        if let Err(e) = app.emit_to(STAGE, event, v) {
            crate::log::warn(format_args!("overlay: {event}: {e}"));
        }
    } else {
        *slot.pending.lock() = vec![v.to_string()];
    }
}

/// What the altering window shows: the progress as told (every character; the page picks), to its panel if it is on.
pub fn progress(app: &AppHandle, p: &crate::progress::Progress) {
    if app
        .state::<App>()
        .config
        .lock()
        .overlay
        .on(Widget::Altering)
        || app.state::<Overlay>().placing(Widget::Altering)
    {
        feed(app, Widget::Altering, "progress", p);
    }
}

/// What the minimap shows now (map.rs), to its panel if it is on.
pub fn minimap(app: &AppHandle, view: &crate::map::MapView) {
    if app.state::<App>().config.lock().overlay.minimap.on
        || app.state::<Overlay>().placing(Widget::Minimap)
    {
        feed(app, Widget::Minimap, "minimap", view);
    }
}

/// Identity for the shared combat palette. Decimal IDs stay exact in the webview.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct RankActor {
    pub id: String,
    pub kind: mmk_meter::view::Role,
    /// One of ours (our own character, or one marked by hand).
    pub mine: bool,
    pub pet: Option<(u32, String)>,
}

/// One row of the ranking.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RankRow {
    /// Index in Ranking.actors before folding, sorting and truncation.
    pub actor: usize,
    /// Empty: not announced to us.
    pub name: String,
    pub job: Option<u32>,
    #[cfg_attr(test, ts(type = "number"))]
    pub total: u64,
}

/// The ranking panel's view (`ranking` event).
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Ranking {
    /// The fight (`MeterView::id`).
    pub id: u32,
    pub duration: f64,
    pub dps: f64,
    #[cfg_attr(test, ts(type = "number"))]
    pub total: u64,
    /// Full party in the same order as the combat detail, including hidden owners.
    pub actors: Vec<RankActor>,
    pub rows: Vec<RankRow>,
}

/// The best `rows` of a fight, pets left out unless shown.
pub fn ranking(
    v: &mmk_meter::view::MeterView,
    rows: usize,
    pets: bool,
    fold: bool,
    own: &[String],
) -> Ranking {
    use mmk_meter::view::{Role, owner_totals};
    let totals = owner_totals(
        v.actors
            .iter()
            .map(|a| (a.id, a.total, a.pet.filter(|_| fold).map(|p| p.1))),
    );
    let mut all: Vec<_> = v
        .actors
        .iter()
        .enumerate()
        .filter(|(_, a)| pets || a.kind != Role::Pet)
        .filter_map(|(i, a)| totals.get(&a.id).map(|&total| (i, a, total)))
        .collect();
    all.sort_by_key(|(_, a, total)| (std::cmp::Reverse(*total), a.id));
    Ranking {
        id: v.id,
        duration: v.duration,
        dps: v.dps,
        total: v.total,
        actors: v
            .actors
            .iter()
            .map(|a| RankActor {
                id: a.id.to_string(),
                kind: a.kind,
                mine: a.kind == Role::Me
                    || a.name
                        .as_ref()
                        .is_some_and(|n| !n.is_empty() && own.contains(n)),
                pet: a.pet.map(|(key, owner)| (key, owner.to_string())),
            })
            .collect(),
        rows: all
            .into_iter()
            .take(rows)
            .map(|(actor, a, total)| RankRow {
                actor,
                name: a.name.clone().unwrap_or_default(),
                job: a.job,
                total,
            })
            .collect(),
    }
}

/// The fight going on, to the ranking panel if it is on (once a frame at most: `feed`).
pub fn meter(app: &AppHandle, v: &mmk_meter::view::MeterView) {
    let preview_rows = app
        .state::<Overlay>()
        .editing
        .lock()
        .as_ref()
        .filter(|p| p.widget == Widget::Meter)
        .map(|p| p.preview.meter.rows);
    let (on, rows, pets, fold, own) = {
        let st = app.state::<App>();
        let p = st.prefs.lock().clone().unwrap_or_default();
        let c = st.config.lock();
        (
            c.overlay.meter.on || preview_rows.is_some(),
            preview_rows.unwrap_or(c.overlay.meter.rows) as usize,
            p.show_pets,
            p.fold_pets,
            p.self_names,
        )
    };
    if !on {
        return;
    }
    feed(
        app,
        Widget::Meter,
        "ranking",
        &ranking(v, rows, pets, fold, &own),
    );
}

/// Notices for their panel, by `Channel::Overlay`; none in quiet hours.
pub struct Notices(pub AppHandle);

impl Sink for Notices {
    fn channel(&self) -> Channel {
        Channel::Overlay
    }

    fn deliver(
        &self,
        n: &Notice,
        _devices: &HashMap<String, Device>,
        _targets: Option<&[String]>,
    ) -> Result<(), Undelivered> {
        if n.quiet
            || !n.channels.contains(&Channel::Overlay)
            || !self.0.state::<App>().config.lock().overlay.notice_on
        {
            return Ok(());
        }
        let json = serde_json::to_string(n).map_err(Undelivered::whole)?;
        show(&self.0, crate::notice_for(&self.0, None, &json)).map_err(Undelivered::whole)
    }
}

/// The window is there while it is asked for, and the page reads the settings again. At start, and as the settings
/// change.
pub fn apply(app: &AppHandle) {
    let st = app.state::<Overlay>();
    if !st.watching.swap(true, Ordering::SeqCst) {
        watch(app.clone());
    }
    let config = app.state::<App>().config.lock().overlay.clone();
    if !config.notice_on {
        st.notice_on.store(false, Ordering::SeqCst);
    }
    let on = config.meter.on || st.placing(Widget::Meter);
    st.meter_on.store(on, Ordering::Relaxed);
    match (app.get_webview_window(STAGE), wanted(app)) {
        (Some(_), true) => {
            let _ = app.emit_to(STAGE, "overlay", ());
        }
        (Some(win), false) => {
            let _ = win.destroy();
        }
        (None, true) => open(app),
        (None, false) => {}
    }
}

/// The panel's part of the page is up and listening: what came before it was, and later ones come as events.
#[tauri::command]
pub fn overlay_take(app: AppHandle, widget: Widget) -> Vec<String> {
    let st = app.state::<Overlay>();
    let slot = st.of(widget);
    let mut p = slot.pending.lock();
    slot.ready.store(true, Ordering::SeqCst);
    std::mem::take(&mut *p)
}

#[derive(Serialize)]
pub struct StageSnapshot {
    #[serde(flatten)]
    view: StageView,
    placement: Option<Placement>,
}

/// The active edit is included even if the stage opened after the edit began.
#[tauri::command]
pub fn overlay_stage(app: AppHandle) -> StageSnapshot {
    let st = app.state::<Overlay>();
    let view = StageView {
        front: st.front.load(Ordering::SeqCst),
        has_game_window: st.has_game_window.load(Ordering::SeqCst),
        height: st.told_h.load(Ordering::SeqCst),
        combat: st.combat.load(Ordering::SeqCst),
        untracked: app.state::<App>().engine.tracker.lock().fights.untracked(),
    };
    StageSnapshot {
        view,
        placement: st.editing.lock().clone(),
    }
}

fn notify_end(app: &AppHandle, edit: Placement, pinned: bool) {
    let frame = pinned.then(|| edit.preview.frame(edit.widget));
    let _ = app.emit_to(
        crate::web::MAIN_WINDOW,
        "overlay-placement",
        (edit.id, frame),
    );
}

pub fn interrupt(app: &AppHandle) {
    if let Some(st) = app.try_state::<Overlay>()
        && let Some(edit) = st.finish(None)
    {
        notify_end(app, edit, false);
        apply(app);
    }
}

#[tauri::command]
pub fn overlay_edit(app: AppHandle, widget: Widget, id: String, preview: Option<OverlayConfig>) {
    let st = app.state::<Overlay>();
    if id.is_empty() {
        return;
    }
    let old = if let Some(mut preview) = preview {
        if !preview.on(widget) {
            let _ = app.emit_to(
                crate::web::MAIN_WINDOW,
                "overlay-placement",
                (id, Option::<OverlayFrame>::None),
            );
            return;
        }
        if app.get_webview_window(crate::web::MAIN_WINDOW).is_none() {
            return;
        }
        preview = preview.clamped();
        preview.frame_mut(widget).pinned = false;
        st.begin(Placement {
            widget,
            id,
            preview,
        })
    } else {
        st.finish(Some(&id))
    };
    if let Some(edit) = old {
        notify_end(&app, edit, false);
    }
    apply(&app);
}

#[tauri::command]
pub fn overlay_place(
    app: AppHandle,
    widget: Widget,
    id: String,
    pinned: bool,
    rel_x: f64,
    rel_y: f64,
    ref_h: u32,
    right: bool,
    bottom: bool,
) {
    let st = app.state::<Overlay>();
    let frame = OverlayFrame {
        pinned,
        right: Some(right),
        bottom: Some(bottom),
        rel_x: Some(rel_x),
        rel_y: Some(rel_y),
        ref_h: Some(ref_h.max(1)),
        ..Default::default()
    };
    if let Some(edit) = st.place(&id, widget, frame) {
        notify_end(&app, edit, true);
        apply(&app);
    }
}

#[tauri::command]
pub fn overlay_hits(app: AppHandle, rects: Vec<[f64; 4]>, hold: bool, id: Option<String>) {
    app.state::<Overlay>().set_hits(id.as_deref(), rects, hold);
}

/// A pinned notices' panel has nothing to show: the window goes if no other panel needs it.
#[tauri::command]
pub fn overlay_idle(app: AppHandle) {
    app.state::<Overlay>()
        .notice_on
        .store(false, Ordering::SeqCst);
    apply(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn placement_is_transient_until_settings_apply() {
        use crate::config::{Config, KeptFile, OperationLog, Prefs};
        use serde_json::json;
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path();
        let found = crate::fs::Found::default();
        let config = KeptFile::<Config>::load(path.join("config.json"), "config", &found);
        let prefs = KeptFile::<Option<Prefs>>::load(path.join("prefs.json"), "prefs", &found);
        let mut log = OperationLog::open(path.join("local.json"));
        let stage = Overlay::default();
        let saved = config.lock().overlay.clone();
        let mut preview = saved.clone();
        preview.notice.scale = 10;
        preview.notice_opacity = 0;
        let anchor = OverlayFrame {
            pinned: true,
            scale: 10,
            right: Some(true),
            bottom: Some(false),
            rel_x: Some(-0.03),
            rel_y: Some(0.1),
            ref_h: Some(840),
        };
        let mut fixed = None;
        for id in ["cancel", "interrupt", "pin"] {
            stage.begin(Placement {
                id: id.into(),
                widget: Widget::Notice,
                preview: preview.clone(),
            });
            assert!(stage.set_hits(Some(id), vec![[0., 0., 100., 100.]], true));
            assert!(stage.hits.lock().takes((700, 800)));
            assert!(
                stage
                    .place(
                        id,
                        Widget::Notice,
                        OverlayFrame {
                            pinned: false,
                            ..anchor.clone()
                        }
                    )
                    .is_none()
            );
            assert!(stage.finish(Some("stale")).is_none());
            let edit = if id == "pin" {
                let edit = stage.place(id, Widget::Notice, anchor.clone()).unwrap();
                fixed = Some(edit.preview.notice.clone());
                assert!(
                    stage
                        .place(id, Widget::Notice, OverlayFrame::default())
                        .is_none()
                );
                edit
            } else {
                stage.finish((id != "interrupt").then_some(id)).unwrap()
            };
            assert_eq!(edit.preview.notice.rel_x, Some(-0.03));
            assert!(!stage.set_hits(Some(id), vec![[0., 0., 100., 100.]], true));
            assert!(!stage.hits.lock().takes((5, 5)));
            assert!(stage.hits.lock().rects.is_empty());
            assert_eq!(config.lock().overlay, saved);
        }
        let writes_before_apply = config.writes();
        assert_eq!(writes_before_apply, 0);
        assert!(!config.path().exists());
        config.lock().overlay.meter.frame = OverlayFrame {
            scale: 15,
            ..anchor.clone()
        };
        let request = json!({"operation":"apply","id":"0123456789abcdef0123456789abcdef","version":log.next,
            "base":{"overlay":{"notice":saved.notice,"noticeOpacity":100,"meter":{"opacity":90},"minimap":{"frame":{"scale":100},"backgroundOpacity":0}}},
            "changes":{"overlay":{"notice":fixed.unwrap(),"noticeOpacity":0,"meter":{"opacity":0},"minimap":{"frame":{"scale":300},"backgroundOpacity":100}}}});
        let reply = crate::submit_settings(
            &mut log,
            (&config, &prefs),
            serde_json::from_value(request).unwrap(),
            None,
            crate::SettingsLive {
                active: "tw",
                automatic: "tw",
                live_port: None,
                capturing: false,
                follows: false,
            },
            |_, _| None,
            |_| panic!(),
        );
        assert_eq!(reply.outcome, "ok");
        let writes_after_apply = config.writes();
        assert_eq!(writes_after_apply, 1);
        let file = KeptFile::<Config>::load(config.path().into(), "config", &found);
        let loaded = file.lock().overlay.clone().clamped();
        let reopened = loaded.notice;
        assert_eq!(reopened.scale, 10);
        assert_eq!(reopened, anchor);
        assert_eq!(loaded.meter.frame.scale, 15);
        assert_eq!(loaded.meter.frame.rel_x, Some(-0.03));
        assert_eq!((loaded.notice_opacity, loaded.meter.opacity), (0, 0));
        assert_eq!(
            (
                loaded.minimap.frame.scale,
                loaded.minimap.background_opacity
            ),
            (300, 100)
        );
        for patch in [
            json!({"scale":14}),
            json!({"scale":305}),
            json!({"pinned":false}),
            json!({"refH":0}),
        ] {
            let before = serde_json::to_value(&reopened).unwrap();
            let base: serde_json::Map<_, _> = patch
                .as_object()
                .unwrap()
                .keys()
                .map(|k| (k.clone(), before[k].clone()))
                .collect();
            assert!(
                file.lock()
                    .checked_changes(
                        json!({"overlay":{"notice":base}}).as_object().unwrap(),
                        json!({"overlay":{"notice":patch}}).as_object().unwrap(),
                        false
                    )
                    .is_err()
            );
        }
    }

    #[test]
    fn workshop_items_per_row_stays_between_one_and_ten() {
        for (input, expected) in [(0, 1), (1, 1), (10, 10), (11, 10), (u32::MAX, 10)] {
            let mut settings = OverlayConfig::default();
            settings.altering.per_row = input;
            assert_eq!(settings.clamped().altering.per_row, expected);
        }
    }

    #[test]
    fn processing_layout_settings_keep_frame_and_both_choices() {
        let old = serde_json::json!({ "on": true, "frame": OverlayFrame::default() });
        let mut cfg: AlteringConfig = serde_json::from_value(old).unwrap();
        assert!(cfg.on && !cfg.compact);
        assert_eq!((cfg.columns, cfg.per_row), (1, 6));
        assert_eq!(cfg.gap, 2.0);
        assert_eq!(serde_json::to_value(&cfg).unwrap()["backgroundOpacity"], 0);
        cfg.compact = true;
        cfg.columns = 3;
        cfg.per_row = 9;
        cfg.gap = 1.25;
        cfg.background_opacity = 45;
        let read: AlteringConfig =
            serde_json::from_value(serde_json::to_value(&cfg).unwrap()).unwrap();
        assert_eq!(read, cfg);
        let mut settings = OverlayConfig::default();
        settings.altering.background_opacity = 125;
        assert_eq!(settings.clamped().altering.background_opacity, 100);
    }

    #[test]
    fn anchors14_saved() {
        let legacy: OverlayFrame = serde_json::from_value(serde_json::json!({
            "scale": 115, "pinned": false, "relX": 0.8, "relY": 0.1, "refH": 840
        }))
        .unwrap();
        assert_eq!(legacy.rel_x, Some(0.8));
        assert!(serde_json::to_value(&legacy).unwrap()["right"].is_null());
        let mut saved = OverlayConfig::default();
        saved.notice = serde_json::from_value(serde_json::json!({
            "scale": 115, "pinned": true, "relX": -0.04, "relY": 0.05,
            "right": true, "bottom": false, "refH": 840
        }))
        .unwrap();
        let reopened: OverlayConfig =
            serde_json::from_slice(&serde_json::to_vec(&saved).unwrap()).unwrap();
        let form = reopened.clamped();
        assert_eq!(form.notice.rel_x, Some(-0.04));
        assert_eq!(form.notice.ref_h, legacy.ref_h);
        assert!(form.notice.pinned);
        assert_eq!(form.notice.scale, 115);
        assert_eq!(form.meter.frame.rel_y, None);
        let record = serde_json::to_value(&form.notice).unwrap();
        assert_eq!(record["right"], true);
        assert_eq!(record["bottom"], false);
    }

    #[test]
    fn what_is_out_of_range_is_brought_in() {
        let mut c = OverlayConfig::default();
        c.notice.scale = 10;
        c.notice.rel_x = Some(1.5);
        c.notice_secs = 9999;
        let c = c.clamped();
        assert_eq!((c.notice.scale, c.notice_secs), (10, 300));
        assert_eq!(c.notice.rel_x, Some(1.0));
    }

    #[test]
    fn the_rates_are_what_they_say() {
        let every = |f: Fps| f.every().as_secs_f64();
        assert!((every(Fps::F10) - 0.1).abs() < 1e-9);
        assert!((every(Fps::F60) - 1.0 / 60.0).abs() < 1e-9);
        for (f, s) in [
            (Fps::F10, "10"),
            (Fps::F15, "15"),
            (Fps::F30, "30"),
            (Fps::F60, "60"),
        ] {
            assert_eq!(serde_json::to_value(f).unwrap(), serde_json::json!(s));
            assert_eq!(f.per_second().to_string(), s);
        }
        assert_eq!(OverlayConfig::default().fps, Fps::F30);
        assert!(serde_json::from_value::<Fps>(serde_json::json!("20")).is_err());
    }

    use crate::gamewin::{Look, Rect};
    use mmk_meter::view::{ActorView, MeterView, Role};

    fn game(x: i32, y: i32, w: i32, h: i32) -> Rect {
        Rect { x, y, w, h }
    }

    #[test]
    fn saving_the_settings_keeps_where_every_panel_is() {
        let mut now = OverlayConfig::default();
        for (i, w) in Widget::ALL.into_iter().enumerate() {
            let f = now.frame_mut(w);
            (f.pinned, f.rel_x, f.rel_y, f.ref_h) =
                (true, Some(0.1 * i as f64), Some(0.5), Some(900));
        }
        let current = crate::config::Config {
            overlay: now.clone(),
            ..Default::default()
        };
        let patch = |scale, rows| serde_json::json!({"overlay":{"notice":{"scale":scale},"minimap":{"frame":{"scale":scale}},"meter":{"frame":{"scale":scale},"rows":rows},"altering":{"frame":{"scale":scale}}}});
        let form = current
            .checked_changes(
                patch(100, 6).as_object().unwrap(),
                patch(150, 3).as_object().unwrap(),
                false,
            )
            .unwrap()
            .overlay;
        for w in Widget::ALL {
            let (f, n) = (form.frame(w), now.frame(w));
            assert_eq!(f.scale, 150);
            assert_eq!(
                (f.pinned, f.rel_x, f.rel_y, f.ref_h),
                (n.pinned, n.rel_x, n.rel_y, n.ref_h)
            );
        }
        assert_eq!(form.meter.rows, 3);
    }

    #[test]
    fn every_panel_is_listed_in_its_place() {
        for (i, w) in Widget::ALL.into_iter().enumerate() {
            assert_eq!(w.index(), i);
        }
        assert_eq!(Overlay::default().slots.len(), Widget::ALL.len());
    }

    #[test]
    fn the_window_covers_the_game_or_else_the_screen() {
        let g = game(100, 50, 1600, 900);
        let s = game(0, 0, 2560, 1440);
        let on = Look {
            rect: Some(g),
            front: false,
        };
        assert_eq!(stage_rect(&on, Some(s)), Some(g));
        let gone = Look {
            rect: None,
            front: false,
        };
        assert_eq!(stage_rect(&gone, Some(s)), Some(s));
        assert_eq!(stage_rect(&gone, None), None);
    }

    #[test]
    fn compact_spacing_preserves_old_steps_and_round_trips_each_pixel() {
        for step in 1..=3 {
            let old: AlteringConfig =
                serde_json::from_value(serde_json::json!({"gap": step})).unwrap();
            assert_eq!(old.gap * 4.0, (step * 4) as f32);
        }
        for px in 0..=12 {
            let mut settings = OverlayConfig::default();
            settings.altering.gap = px as f32 / 4.0;
            let stored = serde_json::to_value(settings).unwrap();
            let read: OverlayConfig = serde_json::from_value(stored).unwrap();
            assert_eq!(read.clamped().altering.gap * 4.0, px as f32);
        }
    }

    #[test]
    fn background_hiding_defaults_on_and_preserves_an_explicit_opt_out() {
        let mut saved = serde_json::to_value(OverlayConfig::default()).unwrap();
        assert_eq!(saved["hideInBackground"], true);
        saved.as_object_mut().unwrap().remove("hideInBackground");
        let old: OverlayConfig = serde_json::from_value(saved.clone()).unwrap();
        assert!(old.hide_in_background);
        saved["hideInBackground"] = false.into();
        let updated: OverlayConfig = serde_json::from_value(saved).unwrap();
        assert!(!updated.clamped().hide_in_background);
    }

    #[test]
    fn the_mouse_is_taken_only_over_what_says_so() {
        // The window at (100, 50) on a screen of 1.5 pixels per css pixel; a panel at css (10, 20), 200 x 100.
        let mut h = Hits {
            origin: (100, 50),
            scale: 1.5,
            rects: vec![[10.0, 20.0, 200.0, 100.0]],
            hold: false,
        };
        // Its corners, in desktop pixels: (115, 80) to (415, 230), the far edges out.
        assert!(h.takes((115, 80)));
        assert!(h.takes((414, 229)));
        assert!(!h.takes((114, 80)));
        assert!(!h.takes((415, 100)));
        assert!(!h.takes((200, 230)));
        // Nothing to take: the mouse goes through everywhere.
        h.rects.clear();
        assert!(!h.takes((200, 100)));
        // A drag holds it wherever the cursor is.
        h.hold = true;
        assert!(h.takes((5000, 5000)));
        // Not placed yet: nothing taken.
        assert!(!Hits::default().takes((0, 0)));
    }

    #[test]
    fn the_rounds_are_logged_once_a_minute_with_their_cost() {
        let t0 = Instant::now();
        let mut r = Rounds::default();
        assert_eq!(r.add(t0, Duration::from_millis(2)), None);
        assert_eq!(
            r.add(t0 + Duration::from_secs(30), Duration::from_millis(4)),
            None
        );
        let line = r
            .add(t0 + Duration::from_secs(61), Duration::from_millis(6))
            .unwrap();
        assert!(
            line.contains("3 rounds")
                && line.contains("4.00 ms each")
                && line.contains("6.00 ms at most"),
            "{line}"
        );
        // And it starts over.
        assert_eq!(
            r.add(t0 + Duration::from_secs(62), Duration::from_millis(1)),
            None
        );
    }

    #[test]
    fn the_gate_lets_one_through_and_keeps_the_last_for_after() {
        let t0 = Instant::now();
        let every = Duration::from_millis(200);
        let mut g = Gate::default();
        assert_eq!(g.offer(t0, every, 1), Offer::Send(1));
        // Within the wait: held, and a flush asked for once.
        assert_eq!(
            g.offer(t0 + Duration::from_millis(50), every, 2),
            Offer::Held(Some(Duration::from_millis(150)))
        );
        assert_eq!(
            g.offer(t0 + Duration::from_millis(80), every, 3),
            Offer::Held(None)
        );
        // The last one is the one that goes out.
        assert_eq!(g.flush(t0 + Duration::from_millis(200)), Some(3));
        assert_eq!(g.flush(t0 + Duration::from_millis(210)), None);
        // After the wait, the next goes at once.
        assert_eq!(
            g.offer(t0 + Duration::from_millis(500), every, 4),
            Offer::Send(4)
        );
    }

    fn actor(id: u64, name: &str, kind: Role, total: u64) -> ActorView {
        ActorView {
            id,
            name: Some(name.into()),
            kind,
            job: None,
            npc: None,
            companion: None,
            pet: None,
            total,
            hits: 0,
            crits: 0,
            powerful: 0,
            rapid: 0,
            double: 0,
            max_hit: 0,
            dps: 0.0,
            share: 0.0,
            active: 0.0,
            skills: vec![],
            skills_left_out: 0,
            targets: vec![],
            targets_left_out: 0,
            timeline: vec![],
            casts: vec![],
            casts_left_out: 0,
            hit_timeline: vec![],
        }
    }

    fn fight(actors: Vec<ActorView>) -> MeterView {
        MeterView {
            target: None,
            health: vec![],
            health_count: 0,
            id: 7,
            start: 0.0,
            duration: 10.0,
            total: actors.iter().map(|a| a.total).sum(),
            hits: 0,
            crits: 0,
            dps: 5.0,
            actor_count: actors.len(),
            step: 1.0,
            timeline: vec![],
            hit_timeline: vec![],
            actors,
            zone: None,
            breaks: vec![],
            breaks_left_out: 0,
        }
    }

    #[test]
    fn ranking_keeps_color_order_and_pet_owners_outside_visible_rows() {
        let mut pet = actor(3, "Pet", Role::Pet, 70);
        pet.pet = Some((8, u64::MAX));
        let v = fight(vec![
            actor(u64::MAX - 1, "Same", Role::Player, 100),
            pet,
            actor(u64::MAX, "Same", Role::Player, 40),
        ]);
        let r = serde_json::to_value(ranking(&v, 2, true, false, &[])).unwrap();
        assert_eq!(r["actors"][0]["id"], (u64::MAX - 1).to_string());
        assert_eq!(r["actors"][2]["id"], u64::MAX.to_string());
        assert_eq!(r["actors"][1]["pet"][1], r["actors"][2]["id"]);
        assert_eq!(r["rows"][1]["actor"], 1);
        let folded = serde_json::to_value(ranking(&v, 1, false, true, &[])).unwrap();
        assert_eq!(folded["actors"], r["actors"]);
        assert_eq!(folded["rows"][0]["actor"], 2);
        assert_eq!(folded["rows"][0]["total"], 110);
    }

    #[test]
    fn ranking_folds_before_hiding_and_limiting_rows() {
        let mut pet = actor(3, "Pet", Role::Pet, 70);
        pet.pet = Some((8, 2));
        let v = fight(vec![
            actor(1, "A", Role::Player, 100),
            actor(2, "Me", Role::Me, 80),
            pet,
        ]);
        let merged = ranking(&v, 1, false, true, &[]);
        assert_eq!((merged.rows[0].total, merged.total), (150, 250));
        assert!(merged.actors[merged.rows[0].actor].mine);
        let split = ranking(&v, 1, false, false, &[]);
        assert_eq!((split.rows[0].total, split.total), (100, 250));
        assert!(!split.actors[split.rows[0].actor].mine);
    }

    #[test]
    fn the_ranking_is_the_best_first_with_pets_and_ours_marked() {
        let v = fight(vec![
            actor(1, "A", Role::Player, 100),
            actor(2, "Me", Role::Me, 300),
            actor(3, "Pet", Role::Pet, 500),
            actor(4, "Friend", Role::Player, 200),
        ]);
        let own = vec!["Friend".to_string()];
        let r = ranking(&v, 10, false, false, &own);
        let names: Vec<_> = r.rows.iter().map(|x| x.name.as_str()).collect();
        assert_eq!(names, ["Me", "Friend", "A"]);
        assert_eq!(
            r.rows
                .iter()
                .map(|x| r.actors[x.actor].mine)
                .collect::<Vec<_>>(),
            [true, true, false]
        );
        // Pets shown: they count, and are marked.
        let r = ranking(&v, 2, true, false, &own);
        assert_eq!(r.rows.len(), 2);
        assert!(r.actors[r.rows[0].actor].kind == Role::Pet && r.rows[0].name == "Pet");
        assert_eq!((r.id, r.total), (7, 1100));
    }
}
