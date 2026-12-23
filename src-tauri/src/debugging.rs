//! Remove WebView2 switches before startup unless the user enables WebView debugging.
//! Remote debugging can expose the UI to other processes. WebView2 may also read
//! switches from registry policy, which this guard does not change.

/// The variable WebView2 reads its extra switches from.
pub const VAR: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";

/// Detect debugging switches for logging.
fn opens(arg: &str) -> bool {
    let a = arg
        .trim_matches(|c| c == '"' || c == '\'')
        .to_ascii_lowercase();
    let name = a.trim_start_matches(['-', '/']);
    let name = name.split('=').next().unwrap_or_default();
    matches!(
        name,
        "remote-debugging-port" | "remote-debugging-pipe" | "remote-allow-origins"
    )
}

/// The switches in the variable that open the WebView (split on spaces), for the log.
pub fn opening(args: &str) -> Vec<&str> {
    args.split_whitespace().filter(|a| opens(a)).collect()
}

/// What became of the variable at start, for the log once it is open.
#[derive(Debug, PartialEq, Eq)]
pub enum Debugging {
    /// No variable or no debugging switches in an allowed value.
    Off,
    /// Original value removed when debugging is disabled.
    Removed(String),
    /// Debugging switches kept by user preference.
    On(String),
}

/// First thing at start, before any thread or WebView: remove [`VAR`] unless `allowed` (the `webview_debugging` setting).
pub fn guard(allowed: bool) -> Debugging {
    let Some(value) = std::env::var_os(VAR) else {
        return Debugging::Off;
    };
    let value = value.to_string_lossy().into_owned();
    if allowed {
        let open = opening(&value);
        return match open.is_empty() {
            true => Debugging::Off,
            false => Debugging::On(open.join(" ")),
        };
    }
    // SAFETY: called at the start of `run`, before the app starts any thread (std::env::remove_var's condition).
    unsafe { std::env::remove_var(VAR) };
    Debugging::Removed(value)
}

/// The log line for it, if any.
pub fn told(d: &Debugging) -> Option<String> {
    match d {
        Debugging::Off => None,
        Debugging::Removed(s) => Some(format!("webview: {VAR} removed ({s})")),
        Debugging::On(s) => Some(format!(
            "webview: remote debugging on, by the setting ({s})"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_spelling_the_browser_reads_is_seen() {
        for s in [
            "--remote-debugging-port=9333",
            "-remote-debugging-port=9333",
            "/remote-debugging-port=9333",
            "--REMOTE-DEBUGGING-PORT=9333",
            "\"--remote-debugging-port=9333\"",
            "--remote-debugging-pipe",
            "--remote-allow-origins=*",
        ] {
            assert!(opens(s), "{s}");
        }
        for s in [
            "--disable-gpu",
            "--remote-debugging-portx=1",
            "--lang=zh-TW",
        ] {
            assert!(!opens(s), "{s}");
        }
        assert_eq!(
            opening("--disable-gpu -Remote-Debugging-Port=1 --lang=zh-TW"),
            ["-Remote-Debugging-Port=1"]
        );
    }

    #[test]
    fn the_variable_is_removed_whatever_it_holds_unless_the_setting_allows_it() {
        // The only test that touches the variable.
        // SAFETY: no other test reads or writes VAR.
        unsafe { std::env::set_var(VAR, "--disable-gpu /REMOTE-DEBUGGING-PORT=9333") };
        assert_eq!(
            guard(false),
            Debugging::Removed("--disable-gpu /REMOTE-DEBUGGING-PORT=9333".into())
        );
        assert!(std::env::var_os(VAR).is_none());
        unsafe { std::env::set_var(VAR, "--disable-gpu /REMOTE-DEBUGGING-PORT=9333") };
        assert_eq!(
            guard(true),
            Debugging::On("/REMOTE-DEBUGGING-PORT=9333".into())
        );
        assert!(std::env::var_os(VAR).is_some());
        // Allowed, but nothing in it opens the WebView: left alone, nothing said.
        unsafe { std::env::set_var(VAR, "--disable-gpu") };
        assert_eq!(guard(true), Debugging::Off);
        assert!(std::env::var_os(VAR).is_some());
        // Not allowed: even that is removed.
        assert_eq!(guard(false), Debugging::Removed("--disable-gpu".into()));
        assert!(std::env::var_os(VAR).is_none());
        assert_eq!(guard(false), Debugging::Off);
    }

    #[test]
    fn the_log_says_which_way_it_went() {
        assert_eq!(told(&Debugging::Off), None);
        assert!(
            told(&Debugging::Removed("x".into()))
                .unwrap()
                .contains("removed")
        );
        assert!(
            told(&Debugging::On("--remote-debugging-port=1".into()))
                .unwrap()
                .contains("setting")
        );
    }
}
