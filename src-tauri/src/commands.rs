//! The one list of the commands the UI can call.
//!
//! `commands!` (called once, in lib.rs) takes each command's function and, for a command a page opened from
//! another device may call too, how such a call is answered. From that one list come the window's
//! `invoke_handler`, the web view's `/api/<command>` (web.rs looks the command up in `COMMANDS`), and the
//! `Command` type in src/types.ts that the UI's calls and the dev server's stand-in backend are checked
//! against. A command without an answer for viewers is the window's alone.

use crate::config::{OperationLog, OperationRecord};
use crate::msg::Msg;
use parking_lot::Mutex;
use serde::Deserialize;
use std::{future::Future, pin::Pin};

use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Map, Value};
use tauri::AppHandle;

pub struct Command {
    /// As the UI calls it.
    pub name: &'static str,
    /// Answers a viewer's call; `None` for a command of the app's own window only.
    pub web: Option<Web>,
}

pub type Web = fn(AppHandle, Args) -> Pin<Box<dyn Future<Output = Answer> + Send>>;

/// The answer as JSON, or why there is none.
pub type Answer = Result<String, Refused>;

#[derive(Debug, PartialEq)]
pub enum Refused {
    /// The call's arguments are not the command's.
    Args(Msg),
    /// What was asked for is not there.
    NotFound(Msg),
    /// The command is not open to viewers now.
    Forbidden(Msg),
    /// The answer could not be written.
    Failed(Msg),
}

/// A call's arguments by name, as the window's commands take them.
pub struct Args(Map<String, Value>, Option<String>);

impl Args {
    /// From a request's body: a JSON object, or nothing.
    pub fn parse(body: &str) -> Result<Self, Refused> {
        if body.trim().is_empty() {
            return Ok(Self(Map::new(), None));
        }
        serde_json::from_str(body)
            .map(|m| Self(m, None))
            .map_err(|e| Refused::Args(Msg::with("err.web.badArgs", &[("e", &e)])))
    }

    /// The call came with the admin key (set by the server from the request, never from its body).
    pub fn admin(&self) -> bool {
        self.1.is_some()
    }

    /// The same call, from an admin or not.
    pub fn with_admin(mut self, key: Option<&str>) -> Self {
        self.1 = key.map(str::to_owned);
        self
    }

    /// Recheck the original header when a queued settings operation actually takes the lock.
    pub fn authorized(&self, c: &crate::Config) -> bool {
        c.web_enabled
            && self
                .1
                .as_deref()
                .is_some_and(|key| crate::web::same_key(key, c.admin_key()))
    }

    /// The argument `name`, as the type the command takes it as; one left out is `null`.
    pub fn get<T: DeserializeOwned>(&mut self, name: &str) -> Result<T, Refused> {
        serde_json::from_value(self.0.remove(name).unwrap_or(Value::Null)).map_err(|e| {
            Refused::Args(Msg::with(
                "err.web.badArgs",
                &[("e", &format!("{name}: {e}"))],
            ))
        })
    }
}

/// A command's answer.
pub fn ok<T: Serialize>(v: T) -> Answer {
    serde_json::to_string(&v).map_err(|e| Refused::Failed(Msg::text(e)))
}

/// The answer of a command that fails when what it is asked about is not there.
pub fn found<T: Serialize>(r: Result<T, Msg>) -> Answer {
    ok(r.map_err(Refused::NotFound)?)
}

/// Defines `COMMANDS` and `invoke_handler()` where it is called. Each entry is a command's function, after
/// any `#[cfg(...)]`, and for a command viewers get too `=> |app, args| answer`: `app` is the `AppHandle`,
/// `args` the call's `Args`, and the answer an `Answer` (the body may use `?` and `.await`).
macro_rules! commands {
    ($( $(#[cfg($($cfg:tt)*)])* $($path:ident)::+ $(=> |$app:ident, $args:ident| $web:expr)? ),* $(,)?) => {
        pub(crate) static COMMANDS: &[$crate::commands::Command] = &[$(
            $(#[cfg($($cfg)*)])*
            $crate::commands::Command { name: $crate::commands::commands!(@name $($path)::+), web: $crate::commands::commands!(@web $(|$app, $args| $web)?) },
        )*];

        fn invoke_handler() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
            tauri::generate_handler![$( $(#[cfg($($cfg)*)])* $($path)::+ ),*]
        }
    };
    (@name $name:ident) => { stringify!($name) };
    (@name $module:ident :: $($rest:ident)::+) => { $crate::commands::commands!(@name $($rest)::+) };
    (@web) => { None };
    (@web |$app:ident, $args:ident| $web:expr) => {{
        #[allow(unused_mut, unused_variables)]
        fn web($app: tauri::AppHandle, mut $args: $crate::commands::Args) -> std::pin::Pin<Box<dyn std::future::Future<Output = $crate::commands::Answer> + Send>> {
            Box::pin(async move { $web })
        }
        Some(web as $crate::commands::Web)
    }};
}
pub(crate) use commands;

pub fn find(name: &str) -> Option<&'static Command> {
    crate::COMMANDS.iter().find(|c| c.name == name)
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum CommandKind {
    Replay,
    ViewKey,
    AdminKey,
    Update,
}

impl CommandKind {
    pub const ALL: [Self; 4] = [Self::Replay, Self::ViewKey, Self::AdminKey, Self::Update];
    pub fn field(self) -> &'static str {
        match self {
            Self::Replay => "replay",
            Self::ViewKey => "webKey",
            Self::AdminKey => "webAdminKey",
            Self::Update => "update",
        }
    }
}

#[derive(Clone, Deserialize)]
pub struct Ticket {
    pub id: String,
    pub version: String,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CommandReply {
    #[cfg_attr(test, ts(type = "'ok' | 'failed' | 'partial' | 'unknown'"))]
    pub outcome: &'static str,
    pub record: Option<OperationRecord>,
    pub next: String,
    /// The worker belongs to an earlier process, or its ticket has been superseded.
    pub ended: bool,
    /// Current replay source, only in the window response. Never put the path in the journal.
    pub playing: Option<(String, f64)>,
}

pub fn command_status(
    log: &OperationLog,
    kind: CommandKind,
    original: Option<&Ticket>,
) -> CommandReply {
    let record = log.record.as_ref().filter(|r| {
        r.target == "local"
            && r.fields == [kind.field()]
            && original.is_none_or(|t| t.id == r.id && t.version == r.version)
    });
    let outcome = record.map_or_else(
        || {
            if original.is_none() && log.readable && log.record.is_none() {
                "ok"
            } else {
                "unknown"
            }
        },
        OperationRecord::outcome,
    );
    let ended = if record.is_some() {
        log.expected.is_none()
    } else {
        original.is_some_and(|t| t.version != log.next)
    };
    CommandReply {
        outcome,
        record: record.cloned(),
        next: log.next.clone(),
        ended,
        playing: if kind == CommandKind::Replay {
            crate::dev::replay().map(|(p, s)| (p.display().to_string(), s))
        } else {
            None
        },
    }
}

/// Each local command consumes its own ticket before starting. Leave the mutex free for
/// read-only queries during adapter detection, replay startup or a download.
pub fn command_once(
    log: &Mutex<OperationLog>,
    kind: CommandKind,
    ticket: Ticket,
    execute: impl FnOnce(&mut OperationRecord),
) -> CommandReply {
    let mut record = OperationRecord {
        id: ticket.id.clone(),
        version: ticket.version.clone(),
        target: "local".into(),
        fields: vec![kind.field().into()],
        ..Default::default()
    };
    {
        let mut log = log.lock();
        if log.next != ticket.version || log.record.as_ref().is_some_and(|r| r.id == ticket.id) {
            return command_status(&log, kind, Some(&ticket));
        }
        if log.expected.is_some()
            && log.record.as_ref().is_some_and(|r| {
                r.outcome() == "unknown" || (kind == CommandKind::Update && r.applied)
            })
        {
            return command_status(&log, kind, None);
        }
        if !log.begin(record.clone()) {
            // No action was taken. Retire the refused ticket even if storage comes
            // back before a duplicate arrives. Only this process can attest to it.
            log.next = crate::web::new_key();
            record.rejected = true;
            log.record = Some(record);
            log.expected = Some(Default::default());
            return command_status(&log, kind, Some(&ticket));
        }
        // As in settings, an in-memory baseline distinguishes this process from a reopened file.
        // Independent commands have no form fields to compare.
        log.expected = Some(Default::default());
    }
    execute(&mut record);
    let mut log = log.lock();
    log.finish(record);
    command_status(&log, kind, Some(&ticket))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn combat_ids_return_in_detail_and_hit_queries() {
        use mmk_meter::entity::CombatantIds;
        let mut args = Args::parse(r#"{"have":[1,"1000000000000000001"],"who":["1000000000000000004","18446744073709551615"]}"#).unwrap();
        let have = args.get::<Option<CombatantIds>>("have").unwrap().unwrap();
        let who = args.get::<CombatantIds>("who").unwrap();
        assert_eq!(have.0, [1, 1000000000000000001]);
        assert_eq!(who.0, [1000000000000000004, u64::MAX]);
        for bad in [
            r#"["18446744073709551616"]"#,
            r#"["1e16"]"#,
            "[-1]",
            "[0.5]",
        ] {
            assert!(serde_json::from_str::<CombatantIds>(bad).is_err());
        }
    }

    #[test]
    fn arguments_come_by_name_and_one_left_out_is_null() {
        let mut a = Args::parse(r#"{"id":7,"have":[1,2]}"#).unwrap();
        assert_eq!(a.get::<u32>("id"), Ok(7));
        assert_eq!(a.get::<Option<Vec<u64>>>("have"), Ok(Some(vec![1, 2])));
        assert_eq!(a.get::<Option<u32>>("from"), Ok(None));
        assert!(matches!(a.get::<f64>("at"), Err(Refused::Args(_))));
    }

    #[test]
    fn settings_recovery_revocation_invalidates_previously_authorized_calls() {
        let mut c = crate::Config {
            web_enabled: true,
            web_admin: true,
            web_admin_key: "original".into(),
            ..Default::default()
        };
        let args = Args::parse(r#"{"admin":true,"key":"new"}"#).unwrap();
        assert!(!args.authorized(&c));
        let args = args.with_admin(Some("original"));
        assert!(args.authorized(&c));
        c.web_admin = false;
        assert!(!args.authorized(&c));
        c.web_admin = true;
        c.web_admin_key = "new".into();
        assert!(!args.authorized(&c));
    }

    #[test]
    fn no_body_is_no_arguments() {
        assert_eq!(Args::parse("").unwrap().get::<Option<u32>>("id"), Ok(None));
        assert!(matches!(Args::parse("[1]"), Err(Refused::Args(_))));
    }

    #[test]
    fn names_are_without_the_module_and_only_once() {
        let names: Vec<&str> = crate::COMMANDS.iter().map(|c| c.name).collect();
        assert!(
            names.contains(&"status")
                && !names
                    .iter()
                    .any(|n| n.starts_with("ext_") || *n == "extensions")
        );
        let mut once = names.clone();
        once.sort_unstable();
        once.dedup();
        assert_eq!(once.len(), names.len());
    }

    #[test]
    fn viewers_get_nothing_that_changes_anything() {
        for name in [
            "set_prefs",
            "delete_fights",
            "export_fight",
            "install_update",
            "command_result",
            "rotate_key",
            "dev_replay",
            "web_access",
            "open_records_dir",
        ] {
            assert!(find(name).is_some_and(|c| c.web.is_none()), "{name}");
        }
        // Only with the admin key (`Args::admin`).
        assert!(find("set_config").is_some_and(|c| c.web.is_some()));
        assert!(find("status").is_some_and(|c| c.web.is_some()));
        assert!(find("no_such_command").is_none());
    }
}
