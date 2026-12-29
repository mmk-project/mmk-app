//! Generate reproducible inputs for comparison tests. Keep recordings and game data out of this crate.
//!
//! - [`events`]: builders of the core's events (`wire::Event`).
//! - [`sessions`]: proptest strategies of event streams that look like a session (a few players and monsters, zone
//!   changes, long idle gaps), for state-aware tests.
//!
//! This crate is only ever a dev-dependency.

pub mod events;
pub mod sessions;

/// The core a test runs against: the file `MMK_CORE_DLL` names (the variable the app reads too), if it is there.
/// Set this before explicitly running the ignored DLL integration tests.
pub fn core_dll() -> Option<std::path::PathBuf> {
    std::env::var_os("MMK_CORE_DLL")
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_file())
}
