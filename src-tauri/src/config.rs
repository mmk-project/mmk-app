//! MMK's settings (`config.json`), the UI's preferences (`prefs.json`), and how each is kept ([`KeptFile`]).
use crate::engine::Keep;
use crate::msg::Msg;
use parking_lot::Mutex;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// The game server's port, as the settings start with.
pub const GAME_PORT: u16 = 16000;
/// The game's executable: capture runs while it does.
pub const GAME_EXE: &str = "MabinogiMobile.exe";

/// The host owns the cadence for every viewer. Zero Hz means ordered, unthrottled delivery.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum UpdateRate {
    #[default]
    #[serde(rename = "10")]
    Hz10,
    #[serde(rename = "15")]
    Hz15,
    #[serde(rename = "30")]
    Hz30,
    #[serde(rename = "60")]
    Hz60,
    #[serde(rename = "display")]
    Display,
    #[serde(rename = "unlimited")]
    Unlimited,
}
impl UpdateRate {
    pub fn hz(self, display_hz: u32) -> u32 {
        match self {
            Self::Hz10 => 10,
            Self::Hz15 => 15,
            Self::Hz30 => 30,
            Self::Hz60 => 60,
            Self::Display => display_hz,
            Self::Unlimited => 0,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Config {
    /// The game's service followed: "auto" (the client running), "tw" or "jp" (`region`). Read at start; changing
    /// it starts MMK again.
    pub region: String,
    /// Npcap device name (\Device\NPF_{…}).
    pub device: Option<String>,
    pub device_description: Option<String>,
    /// `device` was picked by hand; otherwise the adapter is detected each time the game starts.
    pub device_manual: bool,
    pub port: u16,
    pub idle_secs: f64,
    #[cfg_attr(test, ts(inline))]
    pub update_rate: UpdateRate,
    /// How many actors the live chart draws (have timelines), besides our own character.
    pub chart_actors: u32,
    /// Let the WebView draw with the GPU: smoother, but its GPU process takes some 100 MB more. Read at
    /// start only.
    pub gpu_acceleration: bool,
    /// Days saved fights are kept.
    pub history_days: u32,
    /// Also record fights in open-world fields.
    pub record_fields: bool,

    /// Keep a .pcap of every live capture (for checking results afterwards). Off until turned on: a raw capture holds
    /// other players' data. `MMK_SAVE_CAPTURES` holds it ([`Config::saves_captures`]).
    pub save_captures: bool,
    /// How old recordings are cleaned up: by age (`captureDays`) or by number (`captureCount`).
    pub capture_limit_by: LimitBy,
    pub capture_days: u32,
    pub capture_count: u32,
    /// Folder recordings are saved to (an absolute path); empty: `captures` in the data folder. Older
    /// recordings in it are deleted as `capture_limit_by` says, so it should hold recordings only.
    pub capture_dir: String,

    /// Play a recording in place of capturing (the dev page, `dev_replay`). Off until turned on.
    /// `MMK_REPLAY_ENABLED` holds it ([`Config::replay_allowed`]).
    #[serde(default)]
    pub replay_enabled: bool,
    /// Say in the log which threads wait on each other when the capture loop or the window's thread stalls (parking_lot's
    /// detector, `watchdog`). Off until turned on. `MMK_DEADLOCK_DETECTION` holds it ([`Config::detects_deadlocks`]).
    #[serde(default)]
    pub deadlock_detection: bool,
    /// Keep the WebView's remote-debugging switches when MMK is started with them in
    /// `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` (anything on this PC can then drive the app's pages): off, they are
    /// removed. Read at start only. `MMK_WEBVIEW_DEBUGGING` holds it ([`Config::debugs_webview`]).
    #[serde(default)]
    pub webview_debugging: bool,
    /// Also write the log to stderr (for a terminal or a debugger). `MMK_LOG_STDERR` holds it ([`Config::logs_to_stderr`]).
    #[serde(default)]
    pub log_to_stderr: bool,

    /// Serve the meter to other devices (see `web`).
    pub web_enabled: bool,
    pub web_port: u16,
    /// Key web clients need; made on first start.
    pub web_key: String,
    /// Also serve over https on the tailnet, with Tailscale's certificate (src/tailscale.rs); off until turned on.
    pub web_tailscale: bool,
    /// Admin mode: a viewer opened with the admin key (`web_admin_key`, not the view key) can change the app's settings
    /// too ([`SETTINGS`] says which stay the host's). Turned on or off on this PC only.
    pub web_admin: bool,
    /// The admin key; made when admin mode is first turned on. Never sent to a viewer.
    pub web_admin_key: String,

    /// What closing the window does.
    pub close_action: CloseAction,
    /// Start in the tray, without the window.
    pub start_in_tray: bool,
    /// The language of the tray menu; the window follows it too (a viewer in another browser chooses its own).
    pub language: Language,
    /// Which notifications are made, and when (src/notify.rs).
    pub notify: crate::notify::NotifyConfig,
    /// The desktop user has answered the first-start sharing question.
    #[serde(default, with = "first_start")]
    #[cfg_attr(test, ts(type = "boolean"))]
    pub first_start: bool,
    /// Allow the core to share direct observations during live capture.
    #[serde(default)]
    pub abyss_share: bool,
    /// The floating windows over the game (src/overlay.rs).
    pub overlay: crate::overlay::OverlayConfig,
}

// The desktop and offline importers both read Config. Accept an unanswered
// null on input, but always write a boolean.
mod first_start {
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
        Ok(Option::<bool>::deserialize(d)?.unwrap_or(false))
    }

    pub fn serialize<S: Serializer>(value: &bool, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_bool(*value)
    }
}

/// The barter shop stock page's own choices, kept in each account's profile (`barter.json`) so every device shows the
/// same (any viewer may change them).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(default, rename_all = "camelCase")]
pub struct BarterTrack {
    pub targets: std::collections::BTreeMap<u32, crate::tracking::PurchaseGoal>,
    pub favorites: Vec<String>,
    pub custom: std::collections::BTreeMap<String, u32>,
    pub revision: String,
    /// Products followed, by key.
    pub tracked: Vec<u32>,
    /// The shops' order, by key; shops not listed go after.
    pub order: Vec<u32>,
    /// Shops grouped by area.
    pub by_area: bool,
    /// The order of the materials the shops' products need, by id; those not listed go after.
    pub need_order: Vec<String>,
}

impl Default for BarterTrack {
    fn default() -> Self {
        Self {
            targets: Default::default(),
            favorites: vec![],
            custom: Default::default(),
            revision: "0".into(),
            tracked: vec![],
            order: vec![],
            by_area: true,
            need_order: vec![],
        }
    }
}

/// Display preferences (`prefs.json`). Kept by the app rather than in the window so web clients show the same.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Prefs {
    pub show_pets: bool,
    pub smooth_frames: u8,
    /// cjk or en.
    #[cfg_attr(test, ts(type = "'cjk' | 'en'"))]
    pub units: String,
    /// Characters marked as our own by hand.
    pub self_names: Vec<String>,
    /// Fight analysis: pets and companions counted in their owner's row.
    pub fold_pets: bool,
    /// Fight analysis: in a list of over a dozen, rows under 1% are left out until asked for.
    pub hide_small: bool,
    /// Daily and weekly missions: those needing a membership the account lacks are left out.
    pub hide_membership_missions: bool,
}

impl Default for Prefs {
    fn default() -> Self {
        Self {
            show_pets: true,
            smooth_frames: 2,
            units: "cjk".into(),
            self_names: vec![],
            fold_pets: true,
            hide_small: true,
            hide_membership_missions: false,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum LimitBy {
    #[default]
    Days,
    Count,
}

/// What closing the window does: close it and keep running in the tray (capturing, recording fights and
/// serving other devices, with no WebView left running), or quit MMK.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum CloseAction {
    #[default]
    Tray,
    Exit,
}

/// The language the UI is shown in; `auto` follows the system's, `region` the game's service (台版 正體中文, 日版 日本語).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum Language {
    #[default]
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "region")]
    Region,
    #[serde(rename = "zh-TW")]
    ZhTw,
    #[serde(rename = "ja")]
    Ja,
    #[serde(rename = "en")]
    En,
}

impl Language {
    /// What `Auto` and `Region` stand for: the language of the service followed (`region`: "jp" is Japanese, any
    /// other 正體中文), or the one Windows is shown in (any Chinese is 正體中文; English for the rest).
    pub fn resolved(self, region: &str) -> Self {
        match self {
            Self::Region => return if region == "jp" { Self::Ja } else { Self::ZhTw },
            Self::Auto => {}
            _ => return self,
        }
        #[cfg(windows)]
        {
            // SAFETY: no arguments; returns a language id.
            let id = unsafe { windows_sys::Win32::Globalization::GetUserDefaultUILanguage() };
            match id & 0x3ff {
                0x04 => return Self::ZhTw,
                0x11 => return Self::Ja,
                _ => {}
            }
        }
        Self::En
    }
}

impl Default for Config {
    fn default() -> Self {
        Self {
            region: crate::region::AUTO.into(),
            device: None,
            device_description: None,
            device_manual: false,
            port: GAME_PORT,
            idle_secs: 20.0,
            update_rate: UpdateRate::default(),
            chart_actors: mmk_meter::view::TIMELINE_ACTORS as u32,
            gpu_acceleration: false,
            history_days: 30,
            record_fields: false,
            save_captures: false,
            capture_limit_by: LimitBy::Days,
            capture_days: 7,
            capture_count: 200,
            capture_dir: String::new(),
            replay_enabled: false,
            deadlock_detection: false,
            webview_debugging: false,
            log_to_stderr: false,
            web_enabled: false,
            web_port: 16800,
            web_tailscale: false,
            web_admin: false,
            web_admin_key: String::new(),
            web_key: String::new(),
            close_action: CloseAction::Tray,
            start_in_tray: false,
            language: Language::Auto,
            notify: Default::default(),
            first_start: false,
            abyss_share: false,
            overlay: Default::default(),
        }
    }
}

impl Config {
    /// Every number within the range the settings page allows; a recordings folder that is not an absolute path left out.
    pub(crate) fn clamped(mut self) -> Self {
        if crate::region::known(&self.region).is_none() {
            self.region = crate::region::AUTO.into();
        }
        self.region = self.region.to_lowercase();
        self.port = self.port.max(1);
        self.idle_secs = if self.idle_secs.is_finite() {
            self.idle_secs.clamp(1.0, 600.0)
        } else {
            20.0
        };
        self.chart_actors = self
            .chart_actors
            .clamp(1, mmk_meter::view::MAX_ACTORS as u32);
        self.history_days = self.history_days.clamp(1, 3650);
        self.capture_days = self.capture_days.clamp(1, 365);
        self.capture_count = self.capture_count.clamp(1, 10_000);
        self.web_port = self.web_port.max(1024);
        // A relative path would depend on where MMK was started from.
        self.capture_dir = self.capture_dir.trim().to_string();
        if !Path::new(&self.capture_dir).is_absolute() {
            self.capture_dir.clear();
        }
        self.notify = self.notify.clamped();
        self.overlay = self.overlay.clamped();
        self
    }

    /// The key that opens the server as an admin: none while admin mode is off.
    pub(crate) fn admin_key(&self) -> &str {
        if self.web_admin {
            &self.web_admin_key
        } else {
            ""
        }
    }

    /// These settings with `changes` (setting name, as in the file, to its new value) put in, every number put back
    /// in range ([`Config::clamped`]). A name that is not a setting, or a value of the wrong type, refuses the whole
    /// change; so does, from a viewer (`remote`), a setting only this PC may change ([`Setting::remote`]).
    pub(crate) fn with_changes(
        &self,
        changes: &serde_json::Map<String, serde_json::Value>,
        remote: bool,
    ) -> Result<Config, Msg> {
        for key in changes.keys() {
            let s = setting(key)
                .ok_or_else(|| Msg::with("err.config.unknownSetting", &[("key", key)]))?;
            if remote && !s.remote {
                return Err(Msg::with("err.config.hostOnlySetting", &[("key", key)]));
            }
        }
        let serde_json::Value::Object(mut all) = serde_json::to_value(self).map_err(Msg::text)?
        else {
            unreachable!("settings are an object")
        };
        all.extend(changes.iter().map(|(k, v)| (k.clone(), v.clone())));
        let next: Config = serde_json::from_value(serde_json::Value::Object(all))
            .map_err(|e| Msg::with("err.config.badValue", &[("e", &e.to_string())]))?;
        Ok(next.clamped())
    }

    /// Form writes reject values that loading an old file would silently clamp.
    /// Nested notification leaves have independent baselines, too.
    pub fn checked_changes(
        &self,
        base: &Fields,
        changes: &Fields,
        remote: bool,
    ) -> Result<Self, Msg> {
        let merged = merge(&object(self), base, changes)?;
        let mut next = self.with_changes(&merged, remote)?;
        if changes.contains_key("firstStart")
            && (self.first_start || !next.first_start || !changes.contains_key("abyssShare"))
        {
            return Err(invalid());
        }
        // An explicit choice in System settings after dismissing the prompt
        // is also an answer. Unrelated changes never opt a legacy user in.
        if changes.contains_key("abyssShare") {
            next.first_start = true;
        }
        let normalized = object(&next);
        if !matches_fields(&normalized, &merged)
            || !next.overlay.valid_changes(&self.overlay)
            || (changes.contains_key("idleSecs") && next.idle_secs.fract() != 0.)
            || (changes.contains_key("chartActors") && next.chart_actors > 32)
            || (next.notify.barter.lead_mins != self.notify.barter.lead_mins)
            || next
                .notify
                .summon_characters
                .iter()
                .any(|id| id.parse::<u64>().is_err())
            || (next.device_manual && next.device.as_deref().is_none_or(str::is_empty))
            || (changes.contains_key("webKey") || changes.contains_key("webAdminKey"))
        {
            return Err(invalid());
        }
        Ok(next)
    }

    /// Whether capture has to start again for `next` to take effect ([`Setting::restarts_capture`]).
    pub(crate) fn restarts_capture(&self, next: &Config) -> bool {
        let (a, b) = (
            serde_json::to_value(self).unwrap_or_default(),
            serde_json::to_value(next).unwrap_or_default(),
        );
        SETTINGS
            .iter()
            .filter(|s| s.restarts_capture)
            .any(|s| a.get(s.key) != b.get(s.key))
    }

    /// What a viewer is shown: nothing about this PC's adapters, nor the keys.
    pub(crate) fn for_viewer(mut self) -> Self {
        (self.device, self.device_description) = (None, None);
        self.device_manual = false;
        self.capture_dir.clear();
        (self.web_key, self.web_admin_key) = (String::new(), String::new());
        self
    }

    /// The folder recordings are saved to: `capture_dir`, or `default` (`captures` in the data folder) if none.
    pub(crate) fn captures_dir(&self, default: &Path) -> PathBuf {
        if self.capture_dir.is_empty() {
            default.to_path_buf()
        } else {
            PathBuf::from(&self.capture_dir)
        }
    }

    /// Packets are saved: `save_captures`, or `MMK_SAVE_CAPTURES` where it is set.
    pub(crate) fn saves_captures(&self) -> bool {
        env_flag(SAVE_CAPTURES.var).unwrap_or(self.save_captures)
    }

    /// A recording may be played in place of capturing: `replay_enabled`, or `MMK_REPLAY_ENABLED` where it is set.
    pub(crate) fn replay_allowed(&self) -> bool {
        env_flag(REPLAY_ENABLED.var).unwrap_or(self.replay_enabled)
    }

    /// Deadlocks are looked for when a thread stalls: `deadlock_detection`, or `MMK_DEADLOCK_DETECTION` where it is set.
    pub(crate) fn detects_deadlocks(&self) -> bool {
        env_flag(DEADLOCK_DETECTION.var).unwrap_or(self.deadlock_detection)
    }

    /// The WebView's debugging switches are kept: `webview_debugging`, or `MMK_WEBVIEW_DEBUGGING` where it is set.
    pub(crate) fn debugs_webview(&self) -> bool {
        env_flag(WEBVIEW_DEBUGGING.var).unwrap_or(self.webview_debugging)
    }

    /// The log goes to stderr too: `log_to_stderr`, or `MMK_LOG_STDERR` where it is set.
    pub(crate) fn logs_to_stderr(&self) -> bool {
        env_flag(LOG_STDERR.var).unwrap_or(self.log_to_stderr)
    }

    /// The settings an environment variable holds now, which the file's value does not change.
    pub(crate) fn forced(&self) -> Vec<Forced> {
        ALL_FLAGS
            .iter()
            .filter_map(|e| {
                env_flag(e.var).map(|value| Forced {
                    key: e.key.into(),
                    var: e.var.into(),
                    value,
                })
            })
            .collect()
    }

    pub(crate) fn keep(&self) -> Keep {
        match self.capture_limit_by {
            LimitBy::Days => Keep::Days(self.capture_days.max(1)),
            LimitBy::Count => Keep::Count(self.capture_count.max(1) as usize),
        }
    }
}

/// Environment overrides take precedence at runtime and leave the saved setting unchanged.
struct EnvFlag {
    /// The setting's name in the file.
    key: &'static str,
    var: &'static str,
}

const SAVE_CAPTURES: EnvFlag = EnvFlag {
    key: "saveCaptures",
    var: "MMK_SAVE_CAPTURES",
};
const REPLAY_ENABLED: EnvFlag = EnvFlag {
    key: "replayEnabled",
    var: "MMK_REPLAY_ENABLED",
};
const DEADLOCK_DETECTION: EnvFlag = EnvFlag {
    key: "deadlockDetection",
    var: "MMK_DEADLOCK_DETECTION",
};

const WEBVIEW_DEBUGGING: EnvFlag = EnvFlag {
    key: "webviewDebugging",
    var: "MMK_WEBVIEW_DEBUGGING",
};
const LOG_STDERR: EnvFlag = EnvFlag {
    key: "logToStderr",
    var: "MMK_LOG_STDERR",
};

const ALL_FLAGS: [EnvFlag; 5] = [
    SAVE_CAPTURES,
    REPLAY_ENABLED,
    DEADLOCK_DETECTION,
    WEBVIEW_DEBUGGING,
    LOG_STDERR,
];

// Convert only the retired display fields when reading files. Commands accept
// the current schema exclusively. Preserve unrecognised preference fields.
fn read_settings<T: DeserializeOwned>(what: &str, bytes: &[u8]) -> serde_json::Result<T> {
    let mut value: serde_json::Value = serde_json::from_slice(bytes)?;
    if let Some(fields) = value.as_object_mut() {
        if what == "config"
            && !fields.contains_key("updateRate")
            && let Some(old) = fields.get("throttleUi").and_then(|v| v.as_bool())
        {
            fields.insert(
                "updateRate".into(),
                if old { "10" } else { "unlimited" }.into(),
            );
        }
        if what == "prefs"
            && !fields.contains_key("smoothFrames")
            && let Some(seconds) = fields.get("smoothSecs").and_then(|v| v.as_f64())
        {
            fields.insert(
                "smoothFrames".into(),
                ((seconds * 10.).round().clamp(1., 100.) as u8).into(),
            );
        }
    }
    serde_json::from_value(value)
}

/// The settings needed before the app exists (the WebView's switches, the log on stderr), from `config.json` as it is
/// then (the defaults when it is missing or does not read; the app's own loading of it, which sets a bad file aside,
/// comes later).
pub(crate) fn early() -> Config {
    crate::rebuild::app_dir()
        .and_then(|d| std::fs::read(d.join("config.json")).ok())
        .and_then(|b| read_settings("config", &b).ok())
        .unwrap_or_default()
}

/// A setting an environment variable holds, as the settings page is told.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Forced {
    /// The setting's name in the file.
    pub key: String,
    /// The variable.
    pub var: String,
    /// What it says.
    pub value: bool,
}

/// What a flag variable says: `1`, `true`, `on` or `yes` (any case) is on, `0`, `false`, `off` or `no` is off;
/// anything else, an empty value too, says nothing and the file's value stands.
fn parse_flag(v: &str) -> Option<bool> {
    match v.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "on" | "yes" => Some(true),
        "0" | "false" | "off" | "no" => Some(false),
        _ => None,
    }
}

fn env_flag(var: &str) -> Option<bool> {
    parse_flag(&std::env::var(var).ok()?)
}

/// One of the settings, by its name in the file.
#[derive(Clone, Copy, Debug)]
pub struct Setting {
    pub key: &'static str,
    /// A viewer opened with the admin key may change it. Not: what could lock the viewer out or reach beyond the app
    /// (the remote view itself: on, port, keys, https, admin mode; the adapter, which a viewer is not shown; the
    /// recordings: what is kept and where, files are deleted there; the replay and deadlock settings, which are for the host ), and the
    /// floating windows on this PC's own screen.
    pub remote: bool,
    /// Capture starts again when it changes: what is captured (the adapter, the port). The recording's settings are
    /// not among them: a capture running follows them (`Engine::apply`, `Recorder::follow`).
    pub restarts_capture: bool,
}

const fn s(key: &'static str, remote: bool, restarts_capture: bool) -> Setting {
    Setting {
        key,
        remote,
        restarts_capture,
    }
}

/// Every setting of [`Config`], once (a test checks the list against the struct, so one added there fails until it
/// is listed here).
pub const SETTINGS: &[Setting] = &[
    s("region", true, false),
    s("device", false, true),
    s("deviceDescription", false, false),
    s("deviceManual", false, true),
    s("port", true, true),
    s("idleSecs", true, false),
    s("updateRate", true, false),
    s("chartActors", true, false),
    s("gpuAcceleration", false, false),
    s("historyDays", true, false),
    s("recordFields", true, false),
    s("saveCaptures", false, false),
    s("captureLimitBy", false, false),
    s("captureDays", false, false),
    s("captureCount", false, false),
    s("captureDir", false, false),
    s("replayEnabled", false, false),
    s("deadlockDetection", false, false),
    s("webviewDebugging", false, false),
    s("logToStderr", false, false),
    s("webEnabled", false, false),
    s("webPort", false, false),
    s("webKey", false, false),
    s("webTailscale", false, false),
    s("webAdmin", false, false),
    s("webAdminKey", false, false),
    s("closeAction", true, false),
    s("startInTray", true, false),
    s("language", true, false),
    s("notify", true, false),
    s("firstStart", false, false),
    s("abyssShare", false, false),
    s("overlay", false, false),
];

fn setting(key: &str) -> Option<&'static Setting> {
    SETTINGS.iter().find(|s| s.key == key)
}

pub type Fields = serde_json::Map<String, serde_json::Value>;
fn invalid() -> Msg {
    Msg::with("err.config.badValue", &[("e", &"")])
}

fn object<T: Serialize>(v: &T) -> Fields {
    serde_json::from_value(serde_json::to_value(v).expect("serializable settings"))
        .expect("settings object")
}

// JS serializes 1.0 as 1. Keys and all other values must match exactly.
fn same(a: &serde_json::Value, b: &serde_json::Value) -> bool {
    a == b || (a.is_number() && a.as_f64() == b.as_f64())
}

fn matches_fields(current: &Fields, expected: &Fields) -> bool {
    expected.iter().all(|(k, v)| {
        current
            .get(k)
            .is_some_and(|now| match (now.as_object(), v.as_object()) {
                (Some(a), Some(b)) => matches_fields(a, b),
                _ => same(now, v),
            })
    })
}

fn merge(current: &Fields, base: &Fields, changes: &Fields) -> Result<Fields, Msg> {
    if base.len() != changes.len() {
        return Err(invalid());
    }
    let mut merged = Fields::new();
    for (name, next) in changes {
        let now = current.get(name).ok_or_else(invalid)?;
        let before = base.get(name).ok_or_else(invalid)?;
        let value = if let Some(all) = now.as_object() {
            let mut full = all.clone();
            let patch = next.as_object().ok_or_else(invalid)?;
            if patch.is_empty() {
                return Err(invalid());
            }
            full.extend(merge(all, before.as_object().ok_or_else(invalid)?, patch)?);
            full.into()
        } else {
            if !same(now, before) {
                return Err(invalid());
            }
            next.clone()
        };
        merged.insert(name.clone(), value);
    }
    Ok(merged)
}

impl Prefs {
    pub fn checked_changes(&self, base: &Fields, changes: &Fields) -> Result<Self, Msg> {
        let mut all = object(self);
        all.extend(merge(&all, base, changes)?);
        let next: Self = serde_json::from_value(all.into()).map_err(|_| invalid())?;
        if !matches!(next.units.as_str(), "en" | "cjk") || !(1..=100).contains(&next.smooth_frames)
        {
            return Err(invalid());
        }
        Ok(next)
    }
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Operation {
    Apply,
    Save,
    Query,
    Restart,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsRequest {
    pub operation: Operation,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub base: Fields,
    #[serde(default)]
    pub changes: Fields,
    #[serde(default)]
    pub prefs_base: Fields,
    #[serde(default)]
    pub prefs: Fields,
    #[serde(default)]
    pub confirmed: bool,
    #[serde(default)]
    pub risks: Vec<String>,
    #[serde(default)]
    pub attempt: String,
}

/// Only metadata about work already submitted is durable. Never store values, paths or credentials.
#[derive(Default, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct OperationRecord {
    pub id: String,
    pub version: String,
    pub target: String,
    pub fields: Vec<String>,
    pub applied: bool,
    pub rejected: bool,
    pub config: String,
    pub prefs: String,
    pub cleanup: String,
    pub restart: String,
    pub restart_kind: String,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SettingsReply {
    #[cfg_attr(test, ts(type = "'ok' | 'failed' | 'partial' | 'unknown'"))]
    pub outcome: &'static str,
    pub record: Option<OperationRecord>,
    pub next: String,
    pub ended: bool,
    pub trusted: bool,
    pub automatic: &'static str,
    pub active: &'static str,
    pub live_port: Option<u16>,
}

pub fn affected(changes: &Fields, prefs: &Fields) -> Vec<String> {
    fn names(path: &str, fields: &Fields, out: &mut Vec<String>) {
        for (key, value) in fields {
            let name = format!("{path}{key}");
            match value.as_object() {
                Some(nested) => names(&format!("{name}."), nested, out),
                None => out.push(name),
            }
        }
    }
    let mut out = Vec::new();
    names("", changes, &mut out);
    names("prefs.", prefs, &mut out);
    out
}

/// No capture thread was launched when adapter detection found no traffic.
/// The user can correct the saved port immediately in that case.
pub enum Restart {
    Started,
    Failed,
    Pending,
    NoLaunch,
}
impl From<bool> for Restart {
    fn from(ok: bool) -> Self {
        if ok { Self::Started } else { Self::Failed }
    }
}
impl Restart {
    pub fn status(self) -> &'static str {
        match self {
            Self::Started => "ok",
            Self::Failed => "failed",
            Self::Pending => "unknown",
            Self::NoLaunch => "notStarted",
        }
    }
}

impl OperationRecord {
    pub fn outcome(&self) -> &'static str {
        if self.rejected {
            return "failed";
        }
        if !self.applied || self.config == "unknown" || self.prefs == "unknown" {
            return "unknown";
        }
        if self.config == "failed" || self.prefs == "failed" {
            return "partial";
        }
        if self.cleanup == "unknown" || self.restart == "unknown" {
            return "unknown";
        }
        if self.cleanup == "failed"
            || matches!(self.restart.as_str(), "needed" | "failed" | "notStarted")
        {
            return "partial";
        }
        "ok"
    }
    pub fn saved(&self) -> bool {
        self.applied
            && [&self.config, &self.prefs]
                .into_iter()
                .all(|s| s.is_empty() || s == "ok")
    }
    pub fn ended(&self) -> bool {
        self.rejected
            || self.saved() && self.restart == "notStarted"
            || self.saved()
                && matches!(self.cleanup.as_str(), "failed" | "unknown")
                && !matches!(self.restart.as_str(), "needed" | "failed")
    }
}

/// One last receipt per operation and authority. A ticket is consumed before application.
/// An old request can never become new again, even after a subsequent receipt or a restart.
pub struct OperationLog {
    path: PathBuf,
    // A recovered opt-out must reach disk before its only receipt can be replaced.
    consent_pending: bool,
    pub readable: bool,
    pub next: String,
    pub record: Option<OperationRecord>,
    // Absent in a new process. The values are used only to compare against the live files.
    pub expected: Option<(Fields, Fields)>,
}

impl OperationLog {
    pub fn open(path: PathBuf) -> Self {
        let (record, readable) = match crate::fs::read_file(&path) {
            Ok(bytes) => match serde_json::from_slice(&bytes) {
                Ok(r) => (Some(r), true),
                Err(_) => (None, false),
            },
            Err(e) => (None, e.kind() == std::io::ErrorKind::NotFound),
        };
        Self {
            path,
            readable,
            consent_pending: false,
            record,
            next: crate::web::new_key(),
            expected: None,
        }
    }

    /// A legacy grant is not an answer. An interrupted local edit must
    /// never resurrect a previously saved grant.
    pub fn recover_consent(&mut self, config: &KeptFile<Config>) {
        let uncertain = |field: &str| {
            !self.readable
                || self.record.as_ref().is_some_and(|r| {
                    !r.rejected
                        && (!r.applied || r.config != "ok")
                        && r.fields.iter().any(|name| name == field)
                })
        };
        let mut c = config.lock();
        let old = c.abyss_share;
        c.abyss_share &= c.first_start && !uncertain("abyssShare");
        self.consent_pending = old && c.first_start && !c.abyss_share;
    }

    pub fn begin_settings(&mut self, record: OperationRecord, config: &KeptFile<Config>) -> bool {
        self.begin_with(record, || config.save().is_ok())
    }

    pub fn begin(&mut self, record: OperationRecord) -> bool {
        self.begin_with(record, || false)
    }

    fn begin_with(
        &mut self,
        record: OperationRecord,
        persist_consent: impl FnOnce() -> bool,
    ) -> bool {
        if !self.readable
            || record.version != self.next
            || record.id.len() != 32
            || !record.id.bytes().all(|b| b.is_ascii_hexdigit())
            || (self.consent_pending && !persist_consent())
            || !self.write(&record)
        {
            return false;
        }
        self.next = crate::web::new_key();
        self.consent_pending = false;
        self.expected = None;
        self.record = Some(record);
        true
    }
    // Capture can complete after the command returns. Only its own pending
    // receipt may be settled, never a newer request or another authority.
    pub fn finish_capture(&mut self, id: &str, version: &str, result: Restart) {
        if let Some(r) = &self.record
            && r.id == id
            && r.version == version
            && r.restart_kind == "capture"
            && r.restart == "unknown"
        {
            let mut settled = r.clone();
            settled.restart = result.status().into();
            self.finish(settled)
        }
    }

    pub fn finish(&mut self, record: OperationRecord) {
        if !self.write(&record) {
            crate::log::warn(format_args!("settings: could not checkpoint result"));
        }
        self.record = Some(record);
    }
    pub fn write(&self, record: &OperationRecord) -> bool {
        let bytes = serde_json::to_vec(record).expect("operation result");
        crate::fs::write_atomic(&self.path, &bytes).is_ok()
    }
    pub fn current(&self, config: &Config, prefs: &Prefs) -> bool {
        self.expected.as_ref().is_some_and(|(c, p)| {
            // Whole-file reservations are independent. When only one save failed,
            // later edits to an already saved file cannot orphan that reservation.
            if let Some(record) = &self.record
                && (record.config == "failed" || record.prefs == "failed")
            {
                return (record.config != "failed" || matches_fields(&object(config), c))
                    && (record.prefs != "failed" || matches_fields(&object(prefs), p));
            }
            matches_fields(&object(config), c) && matches_fields(&object(prefs), p)
        })
    }
}

/// A JSON file MMK keeps ([`crate::fs::load_json`]) and what it holds now.
pub struct KeptFile<T> {
    /// Names it in the log.
    what: &'static str,
    value: Mutex<T>,
    /// Existing unmanaged preferences stay on disk, outside the command and event schemas.
    disk_only: Fields,
    /// It was there but could not be opened at start: not written over this run.
    unreadable: bool,
    pub trusted: bool,
    /// A failed whole-file save remains owned by its original settings operation.
    reserved: Mutex<Option<String>>,
    /// Its writes: an older value is never left on disk after a newer one, and no lock is held while writing.
    file: crate::fs::Writer,
    #[cfg(test)]
    writes: std::sync::atomic::AtomicUsize,
}

impl<T: Serialize + DeserializeOwned + Default> KeptFile<T> {
    /// What `path` holds; `T`'s default when nothing could be read (logged; a file of another shape is set aside).
    pub fn load(path: PathBuf, what: &'static str, found: &crate::fs::Found) -> Self {
        let mut disk_only = Fields::new();
        let kept = crate::fs::load_with(what, &path, found, |bytes| {
            let typed: T = read_settings(what, bytes)?;
            if what == "prefs"
                && let Some(mut fields) = serde_json::from_slice::<Option<Fields>>(bytes)?
            {
                let managed = serde_json::to_value(&typed)?;
                fields.retain(|key, _| key != "smoothSecs" && managed.get(key).is_none());
                disk_only = fields;
            }
            Ok::<_, serde_json::Error>(typed)
        });
        let unreadable = !kept.writable();
        Self {
            what,
            trusted: matches!(kept, crate::fs::Kept::Read(_) | crate::fs::Kept::Missing),
            reserved: Mutex::default(),
            value: Mutex::new(kept.or_default()),
            disk_only,
            unreadable,
            file: crate::fs::Writer::new(path),
            #[cfg(test)]
            writes: Default::default(),
        }
    }

    /// What it holds now. Held briefly: nothing else is locked, and no file touched, while it is.
    pub fn lock(&self) -> parking_lot::MutexGuard<'_, T> {
        self.value.lock()
    }

    /// Someone holds it now (the watchdog's report of a stuck window thread).
    pub fn is_locked(&self) -> bool {
        self.value.is_locked()
    }

    pub fn path(&self) -> &Path {
        self.file.path()
    }

    /// Write what it holds now. Refused (and logged) when the file could not be opened at start. Saves at once leave
    /// the value taken last on disk ([`crate::fs::Writer`]).
    pub fn save(&self) -> Result<(), Msg> {
        self.save_for(None)
    }

    pub fn reserved(&self) -> bool {
        self.reserved.lock().is_some()
    }

    // Called with the value locked, before publishing an applied change.
    pub fn reserve(&self, version: &str) {
        *self.reserved.lock() = Some(version.to_owned())
    }

    #[cfg(test)]
    pub fn writes(&self) -> usize {
        self.writes.load(std::sync::atomic::Ordering::Relaxed)
    }

    pub fn save_for(&self, version: Option<&str>) -> Result<(), Msg> {
        if self.unreadable {
            crate::log::warn(format_args!(
                "{}: {} could not be opened at start; not written over",
                self.what,
                self.path().display()
            ));
            return Err(Msg::key("err.config.unreadable"));
        }
        let (n, bytes) = {
            let v = self.value.lock();
            if self.reserved.lock().as_deref() != version {
                return Err(Msg::key("err.config.unreadable"));
            }
            let bytes = if self.disk_only.is_empty() {
                serde_json::to_vec_pretty(&*v)
            } else {
                let mut stored = self.disk_only.clone();
                let mut managed = serde_json::to_value(&*v).map_err(Msg::text)?;
                stored.append(managed.as_object_mut().ok_or_else(invalid)?);
                serde_json::to_vec_pretty(&stored)
            };
            (self.file.ticket(), bytes.map_err(Msg::text)?)
        };
        #[cfg(test)]
        self.writes
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.file.write(n, bytes).map_err(|e| {
            crate::log::warn(format_args!(
                "{}: {}: {e}",
                self.what,
                self.path().display()
            ));
            Msg::text(e)
        })?;
        if version.is_some() {
            *self.reserved.lock() = None;
        }
        Ok(())
    }
}

impl KeptFile<Config> {
    pub fn rotate_key(&self, admin: bool) -> Option<Config> {
        let key = crate::web::new_key();
        self.save_edit(
            |c| c.web_enabled && (!admin || c.web_admin),
            |c| {
                if admin {
                    c.web_admin_key = key.clone()
                } else {
                    c.web_key = key.clone()
                }
            },
        )
    }

    pub fn answer_sharing(&self, share: bool) -> Option<Config> {
        self.save_edit(
            |c| !c.first_start,
            |c| {
                c.first_start = true;
                c.abyss_share = share;
            },
        )
    }

    /// Serialized with settings. Publish just the edited fields after the
    /// write, preserving any adapter detection that finished in the meantime.
    fn save_edit(
        &self,
        allowed: impl FnOnce(&Config) -> bool,
        edit: impl Fn(&mut Config),
    ) -> Option<Config> {
        let (ticket, bytes) = {
            let current = self.lock();
            if !self.trusted || self.reserved() || !allowed(&current) {
                return None;
            }
            let mut candidate = current.clone();
            edit(&mut candidate);
            let bytes = serde_json::to_vec_pretty(&candidate).ok()?;
            self.reserve("edit");
            (self.file.ticket(), bytes)
        };
        let saved = self.file.write(ticket, bytes).is_ok();
        let mut live = self.lock();
        *self.reserved.lock() = None;
        if !saved {
            return None;
        }
        edit(&mut live);
        Some(live.clone())
    }
}

#[cfg(test)]
mod remote_tests {
    use super::*;

    fn changes(v: serde_json::Value) -> serde_json::Map<String, serde_json::Value> {
        let serde_json::Value::Object(m) = v else {
            panic!("not an object")
        };
        m
    }

    #[test]
    fn settings_recovery_preserves_disk_only_preferences() {
        use serde_json::json;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("prefs.json");
        let mut disk = object(&Prefs::default());
        disk.insert("hiddenMoneys".into(), json!([3, 7]));
        disk.insert("extra".into(), json!({"raw": true}));
        std::fs::write(&path, serde_json::to_vec(&disk).unwrap()).unwrap();
        let prefs =
            KeptFile::<Option<Prefs>>::load(path.clone(), "prefs", &crate::fs::Found::default());
        let current = prefs.lock().clone().unwrap();
        assert_eq!(object(&current), object(&Prefs::default()));
        assert!(
            current
                .checked_changes(
                    &changes(json!({"extra": null})),
                    &changes(json!({"extra": false}))
                )
                .is_err()
        );
        let updated = current
            .checked_changes(
                &changes(json!({"hideMembershipMissions": false})),
                &changes(json!({"hideMembershipMissions": true})),
            )
            .unwrap();
        *prefs.lock() = Some(updated);
        prefs.reserve("1");
        prefs.save_for(Some("1")).unwrap();
        disk.insert("hideMembershipMissions".into(), json!(true));
        let saved: Fields = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert_eq!(saved, disk);
        assert!(!object(&*prefs.lock()).contains_key("extra"));
    }

    #[test]
    fn settings_recovery_a_changed_unsaved_value_cannot_be_restored_by_saving() {
        use serde_json::json;
        let dir = tempfile::tempdir().unwrap();
        let mut log = OperationLog::open(dir.path().join("receipt.json"));
        let config = Config {
            idle_secs: 44.,
            ..Default::default()
        };
        let prefs = Prefs {
            show_pets: false,
            ..Default::default()
        };
        log.expected = Some((
            changes(json!({"idleSecs":22})),
            changes(json!({"showPets":false})),
        ));
        log.record = Some(OperationRecord {
            applied: true,
            config: "ok".into(),
            prefs: "failed".into(),
            ..Default::default()
        });
        assert!(
            log.current(&config, &prefs),
            "already-saved config must not block prefs"
        );
        assert!(
            !log.current(&config, &Prefs::default()),
            "do not write a stale preference"
        );
        log.record.as_mut().unwrap().config = "failed".into();
        assert!(
            !log.current(&config, &prefs),
            "a changed pending config cannot be saved"
        );
    }

    #[test]
    fn abyss_settings_upgrade_and_validate() {
        use serde_json::json;
        let mut old = serde_json::to_value(Config::default()).unwrap();
        old["notify"]
            .as_object_mut()
            .unwrap()
            .retain(|k, _| !k.starts_with("abyss"));
        let c: Config = serde_json::from_value(old).unwrap();
        let rules = serde_json::to_value(&c.notify).unwrap();
        assert_eq!(rules["abyss"]["leadMins"], 5);
        let mut legacy = serde_json::to_value(&c.notify).unwrap();
        legacy["abyssCharacters"] = json!(["123"]);
        legacy["summonCharacters"] = json!(["456"]);
        legacy["abyssFirstMinute"] = json!(1420);
        legacy["abyssLastMinute"] = json!(9);
        legacy["abyss"]["leadMins"] = json!(60);
        let upgraded: crate::notify::NotifyConfig = serde_json::from_value(legacy.clone()).unwrap();
        for key in ["abyssCharacters", "abyssFirstMinute", "abyssLastMinute"] {
            legacy.as_object_mut().unwrap().remove(key);
        }
        assert_eq!(serde_json::to_value(upgraded).unwrap(), legacy);
        let base = changes(json!({"notify":{"abyss":{"leadMins":5}}}));
        for lead in [0, 60, 61] {
            let patch = changes(json!({"notify":{"abyss":{"leadMins":lead}}}));
            assert_eq!(c.checked_changes(&base, &patch, true).is_ok(), lead <= 60);
        }
    }

    #[test]
    fn summon_settings_keep_old_configs_and_round_trip_character_ids() {
        let mut old = serde_json::to_value(Config::default()).unwrap();
        let rules = old["notify"].as_object_mut().unwrap();
        rules.remove("summonCircle");
        rules.remove("summonCharacters");
        let c: Config = serde_json::from_value(old).unwrap();
        assert_eq!(c.notify, Config::default().notify);
        let base = changes(serde_json::json!({"notify":{"summonCharacters":[]}}));
        let selected =
            changes(serde_json::json!({"notify":{"summonCharacters":["101","9007199254740993"]}}));
        for remote in [false, true] {
            let updated = c.checked_changes(&base, &selected, remote).unwrap();
            assert_eq!(
                updated.notify.summon_characters,
                ["101", "9007199254740993"]
            );
            assert_eq!(
                updated
                    .checked_changes(&selected, &base, remote)
                    .unwrap()
                    .notify,
                c.notify
            );
        }
    }

    #[test]
    fn summon_hours_default_for_old_files_and_round_trip_through_both_forms() {
        use serde_json::json;

        let mut old = serde_json::to_value(Config::default()).unwrap();
        let rules = old["notify"].as_object_mut().unwrap();
        rules.remove("summonFirstHour");
        rules.remove("summonLastHour");
        let c: Config = serde_json::from_value(old).unwrap();
        assert_eq!(c.notify, Config::default().notify);
        let base = changes(json!({"notify":{"summonFirstHour":8,"summonLastHour":22}}));
        let overnight = changes(json!({"notify":{"summonFirstHour":23,"summonLastHour":0}}));
        for remote in [false, true] {
            let updated = c.checked_changes(&base, &overnight, remote).unwrap();
            let saved = serde_json::to_value(&updated).unwrap();
            assert_eq!(saved["notify"]["summonFirstHour"], 23);
            assert_eq!(saved["notify"]["summonLastHour"], 0);
            let loaded: Config = serde_json::from_value(saved).unwrap();
            assert_eq!(loaded.notify, updated.notify);
            for (first, last) in [(24, 0), (0, 24), (-1, 0), (0, -1)] {
                let patch =
                    changes(json!({"notify":{"summonFirstHour":first,"summonLastHour":last}}));
                assert!(c.checked_changes(&base, &patch, remote).is_err());
            }
        }
    }

    #[test]
    fn cadence_and_frame_preferences() {
        let c = Config::default();
        assert_eq!(c.update_rate, UpdateRate::Hz10);
        assert_eq!(Prefs::default().smooth_frames, 2);
        for rate in ["10", "15", "30", "60", "display", "unlimited", "11"] {
            let patch = c.checked_changes(
                &changes(serde_json::json!({"updateRate":"10"})),
                &changes(serde_json::json!({"updateRate":rate})),
                true,
            );
            assert_eq!(patch.is_ok(), rate != "11");
        }
        for n in [0., 1., 1.5, 100., 101.] {
            let value = if n == 1. || n == 100. {
                serde_json::json!(n as u8)
            } else {
                serde_json::json!(n)
            };
            let p = Prefs::default().checked_changes(
                &changes(serde_json::json!({"smoothFrames":2})),
                &changes(serde_json::json!({"smoothFrames":value})),
            );
            assert_eq!(p.is_ok(), n == 1. || n == 100.);
        }
        let mut old = object(&c);
        old.remove("updateRate");
        old.insert("throttleUi".into(), false.into());
        old.insert("chartStep".into(), 0.5.into());
        let migrated: Config = read_settings("config", &serde_json::to_vec(&old).unwrap()).unwrap();
        assert_eq!(migrated.update_rate, UpdateRate::Unlimited);
        let mut p = object(&Prefs::default());
        p.remove("smoothFrames");
        p.insert("smoothSecs".into(), 3.into());
        let migrated: Prefs = read_settings("prefs", &serde_json::to_vec(&p).unwrap()).unwrap();
        assert_eq!(migrated.smooth_frames, 30);
    }

    #[test]
    fn settings_recovery_checks_values_and_only_changed_fields() {
        let mut c = Config {
            idle_secs: 28.,
            ..Default::default()
        };
        let check = |c: &Config, v| {
            c.checked_changes(
                &changes(serde_json::json!({"webPort": 16800})),
                &changes(serde_json::json!({"webPort": v})),
                false,
            )
        };
        for port in [1023, 65536] {
            assert!(check(&c, port).is_err());
        }
        for port in [1024, 65535] {
            let next = check(&c, port).unwrap();
            assert_eq!((next.web_port, next.idle_secs), (port as u16, 28.));
        }
        c.web_port = 16801;
        assert!(check(&c, 1024).is_err());
        let patch = |b, v| c.checked_changes(&changes(b), &changes(v), true);
        let before = serde_json::json!({"notify":{"daily":{"channels":["app","remote"]},"quiet":{"on":false,"from":1380}}});
        let next = patch(
            before,
            serde_json::json!({"notify":{"daily":{"channels":[]},"quiet":{"on":true,"from":1320}}}),
        )
        .unwrap();
        assert!(next.notify.quiet.contains(22 * 60) && next.notify.quiet.contains(7 * 60));
        assert!(!next.notify.quiet.contains(8 * 60));
        assert_eq!(next.notify.daily.lead_mins, 60);
        assert!(
            patch(
                serde_json::json!({"notify":{"daily":{"leadMins":60}}}),
                serde_json::json!({"notify":{"daily":{"leadMins":99999}}})
            )
            .is_err()
        );
        assert!(
            patch(
                serde_json::json!({"idleSecs":28}),
                serde_json::json!({"idleSecs":28.5})
            )
            .is_err()
        );
        assert!(
            patch(
                serde_json::json!({"gpuAcceleration":false}),
                serde_json::json!({"gpuAcceleration":true})
            )
            .is_err()
        );
    }

    #[test]
    fn a_flag_variable_says_on_or_off_and_anything_else_says_nothing() {
        for on in ["1", "true", "TRUE", " on ", "Yes"] {
            assert_eq!(parse_flag(on), Some(true), "{on:?}");
        }
        for off in ["0", "false", "Off", "no"] {
            assert_eq!(parse_flag(off), Some(false), "{off:?}");
        }
        for other in ["", " ", "2", "maybe", "truee"] {
            assert_eq!(parse_flag(other), None, "{other:?}");
        }
    }

    #[test]
    fn the_dev_features_start_off_and_each_has_a_variable() {
        let c = Config::default();
        assert!(!c.save_captures && !c.replay_enabled && !c.deadlock_detection);
        assert!(!c.webview_debugging && !c.log_to_stderr);
        // No other test sets these variables, so the file's value decides here.
        for v in ALL_FLAGS.map(|e| e.var) {
            assert!(std::env::var_os(v).is_none(), "{v} is set in this test run");
        }
        assert!(!c.saves_captures() && !c.replay_allowed() && !c.detects_deadlocks());
        assert!(!c.debugs_webview() && !c.logs_to_stderr());
        let on = Config {
            save_captures: true,
            replay_enabled: true,
            deadlock_detection: true,
            webview_debugging: true,
            log_to_stderr: true,
            ..Config::default()
        };
        assert!(on.saves_captures() && on.replay_allowed() && on.detects_deadlocks());
        assert!(on.debugs_webview() && on.logs_to_stderr());
        assert!(on.forced().is_empty());
        // Each variable names a setting of the file.
        let serde_json::Value::Object(all) = serde_json::to_value(&c).unwrap() else {
            panic!()
        };
        for e in ALL_FLAGS {
            assert!(all.contains_key(e.key), "{}", e.key);
            assert!(e.var.starts_with("MMK_"), "{}", e.var);
        }
    }

    /// A configuration file of before the settings were added still reads (it is otherwise set aside and replaced).
    #[test]
    fn a_config_file_without_the_new_settings_reads() {
        let serde_json::Value::Object(mut all) = serde_json::to_value(Config::default()).unwrap()
        else {
            panic!()
        };
        all.remove("replayEnabled");
        all.remove("deadlockDetection");
        all.remove("webviewDebugging");
        all.remove("logToStderr");
        let c: Config = serde_json::from_value(serde_json::Value::Object(all)).unwrap();
        assert!(!c.replay_enabled && !c.deadlock_detection);
        assert!(!c.webview_debugging && !c.log_to_stderr);
    }

    #[test]
    fn old_extension_keys_are_ignored() {
        let mut obj = serde_json::to_value(Config::default()).unwrap();
        obj["webEnabled"] = true.into();
        obj["extensions"] = true.into();
        obj["extensionsOff"] = serde_json::json!(["old"]);
        obj["extensionOrder"] = serde_json::json!({});
        let cfg: Config = serde_json::from_value(obj).unwrap();
        assert!(cfg.web_enabled);
        let saved = serde_json::to_value(cfg).unwrap();
        assert!(
            ["extensions", "extensionsOff", "extensionOrder"]
                .iter()
                .all(|k| saved.get(*k).is_none())
        );
    }

    #[test]
    fn first_start_null_reads_as_false_in_direct_config_imports() {
        let mut old = serde_json::to_value(Config::default()).unwrap();
        old["firstStart"] = serde_json::Value::Null;
        old["port"] = serde_json::json!(17001);
        let restored: Config = serde_json::from_value(old).unwrap();
        assert_eq!(restored.port, 17001);
        assert!(!restored.first_start);
        assert_eq!(serde_json::to_value(restored).unwrap()["firstStart"], false);
    }

    #[test]
    fn every_setting_is_listed_once() {
        let serde_json::Value::Object(all) = serde_json::to_value(Config::default()).unwrap()
        else {
            panic!()
        };
        let mut file: Vec<&str> = all.keys().map(String::as_str).collect();
        let mut listed: Vec<&str> = SETTINGS.iter().map(|s| s.key).collect();
        file.sort_unstable();
        listed.sort_unstable();
        assert_eq!(
            listed, file,
            "SETTINGS must list each of Config's fields once"
        );
    }

    #[test]
    fn a_viewer_cannot_change_the_remote_view_the_adapter_the_recordings_the_dev_features_or_the_windows()
     {
        let current = Config::default();
        for key in [
            "webEnabled",
            "webPort",
            "webKey",
            "webTailscale",
            "webAdmin",
            "webAdminKey",
            "device",
            "deviceDescription",
            "deviceManual",
            "saveCaptures",
            "captureLimitBy",
            "captureDays",
            "captureCount",
            "captureDir",
            "replayEnabled",
            "deadlockDetection",
            "webviewDebugging",
            "logToStderr",
            "overlay",
        ] {
            let value = serde_json::to_value(&current).unwrap()[key].clone();
            let one = changes(serde_json::json!({ key: value }));
            assert!(current.with_changes(&one, true).is_err(), "{key}");
            assert!(current.with_changes(&one, false).is_ok(), "{key}");
        }
        let next = current
            .with_changes(
                &changes(serde_json::json!({ "idleSecs": 30.0, "historyDays": 5, "closeAction": "exit" })),
                true,
            )
            .unwrap();
        let want = Config {
            idle_secs: 30.0,
            history_days: 5,
            close_action: CloseAction::Exit,
            ..current.clone()
        };
        assert_eq!(
            serde_json::to_value(&next).unwrap(),
            serde_json::to_value(&want).unwrap()
        );
    }

    /// Only what was changed changes: two forms loaded at once and saved one after the other keep both changes.
    #[test]
    fn changes_from_two_forms_do_not_undo_each_other() {
        let start = Config::default();
        let a = start
            .with_changes(&changes(serde_json::json!({ "idleSecs": 30.0 })), false)
            .unwrap();
        let b = a
            .with_changes(&changes(serde_json::json!({ "historyDays": 5 })), true)
            .unwrap();
        assert_eq!((b.idle_secs, b.history_days), (30.0, 5));
    }

    #[test]
    fn an_unknown_setting_or_a_value_of_the_wrong_type_refuses_the_whole_change() {
        let c = Config::default();
        assert!(
            c.with_changes(
                &changes(serde_json::json!({ "idleSecs": 30.0, "nope": 1 })),
                false
            )
            .is_err()
        );
        assert!(
            c.with_changes(&changes(serde_json::json!({ "idleSecs": "long" })), false)
                .is_err()
        );
        // Numbers are put back in range.
        let n = c
            .with_changes(&changes(serde_json::json!({ "idleSecs": 100000.0 })), false)
            .unwrap();
        assert_eq!(n.idle_secs, 600.0);
    }

    #[test]
    fn capture_starts_again_only_for_what_it_uses() {
        let c = Config::default();
        let with = |v| c.with_changes(&changes(v), false).unwrap();
        assert!(c.restarts_capture(&with(serde_json::json!({ "port": 16001 }))));
        assert!(c.restarts_capture(&with(serde_json::json!({ "deviceManual": true }))));
        assert!(c.restarts_capture(&with(serde_json::json!({ "device": "nic" }))));
        assert!(!c.restarts_capture(&with(serde_json::json!({ "idleSecs": 30.0 }))));
        // The recording follows its settings while capture goes on (`Engine::apply`, `Recorder::follow`).
        // An absolute folder of the system running the test: another is cleared as it is taken (`capture_dir`).
        let dir = std::env::temp_dir().join("captures-elsewhere");
        for v in [
            serde_json::json!({ "captureDays": 3 }),
            serde_json::json!({ "captureCount": 3 }),
            serde_json::json!({ "captureLimitBy": "count" }),
            serde_json::json!({ "saveCaptures": !c.save_captures }),
            serde_json::json!({ "captureDir": dir }),
        ] {
            let after = with(v.clone());
            assert_ne!(
                serde_json::to_value(&after).unwrap(),
                serde_json::to_value(&c).unwrap(),
                "{v} changes the settings"
            );
            assert!(!c.restarts_capture(&after), "{v}");
        }
        // The settings that only notices use (the change seen restarting capture in 0.1.0 399f607).
        let mut notify = c.notify.clone();
        notify.enabled = !notify.enabled;
        assert!(!c.restarts_capture(&with(serde_json::json!({ "notify": notify }))));
        assert!(!c.restarts_capture(&c.clone()));
    }

    #[test]
    fn a_kept_file_is_written_newest_last_and_not_over_one_that_could_not_be_opened() {
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("n.json");
        let k = std::sync::Arc::new(KeptFile::<u32>::load(
            path.clone(),
            "test",
            &crate::fs::Found::default(),
        ));
        std::thread::scope(|s| {
            for i in 1..=50u32 {
                let k = k.clone();
                s.spawn(move || {
                    {
                        let mut v = k.lock();
                        *v = (*v).max(i);
                    }
                    k.save().unwrap();
                });
            }
        });
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "50");
        // A folder in its place: not opened, not written.
        let p2 = d.path().join("dir.json");
        std::fs::create_dir(&p2).unwrap();
        let k2 = KeptFile::<u32>::load(p2.clone(), "test", &crate::fs::Found::default());
        *k2.lock() = 3;
        assert!(k2.save().is_err());
        assert!(p2.is_dir());
    }
}
