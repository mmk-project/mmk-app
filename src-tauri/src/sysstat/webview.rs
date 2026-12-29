//! Only the PID lists cross threads. Tauri dispatches both with_webview and
//! the window's Destroyed event on the UI thread that owns WebView2.

use parking_lot::Mutex;
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment, ICoreWebView2Environment8,
};
use webview2_com::ProcessInfosChangedEventHandler;
use windows_core::{Interface, Result};
use windows_sys::Win32::Foundation::FILETIME;
use windows_sys::Win32::System::SystemInformation::GetSystemTimePreciseAsFileTime;

#[derive(Default)]
struct Listing {
    observed: u64,
    pids: Vec<u32>,
}

#[derive(Clone, Default)]
pub struct WebViews(Arc<Mutex<HashMap<u64, Listing>>>);

struct Subscription {
    environment: ICoreWebView2Environment8,
    token: i64,
}

thread_local! {
    static SUBSCRIPTIONS: RefCell<HashMap<u64, Subscription>> = RefCell::default();
}

impl Drop for Subscription {
    fn drop(&mut self) {
        // SAFETY: the environment and its token stay together on the UI thread.
        if let Err(e) = unsafe { self.environment.remove_ProcessInfosChanged(self.token) } {
            crate::log::warn(format_args!("WebView2: remove ProcessInfosChanged: {e}"));
        }
    }
}

impl WebViews {
    pub fn observe(&self, window: &tauri::WebviewWindow) {
        let id = self.add();
        let views = self.clone();
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                views.remove(id);
            }
        });

        let views = self.clone();
        if let Err(e) = window.with_webview(move |webview| {
            if let Err(e) = views.subscribe(id, webview.environment()) {
                views.remove(id);
                crate::log::warn(format_args!(
                    "WebView2: subscribe to ProcessInfosChanged: {e}"
                ));
            }
        }) {
            self.remove(id);
            crate::log::warn(format_args!("WebView2: access environment: {e}"));
        }
    }

    fn subscribe(&self, id: u64, environment: ICoreWebView2Environment) -> Result<()> {
        let environment: ICoreWebView2Environment8 = environment.cast()?;
        let views = self.clone();
        let handler = ProcessInfosChangedEventHandler::create(Box::new(move |_, _| {
            views.refresh(id);
            Ok(())
        }));
        let mut token = 0;
        // SAFETY: with_webview runs on the environment's thread. Subscribe before the first read.
        unsafe { environment.add_ProcessInfosChanged(&handler, &mut token)? };
        let subscription = Subscription { environment, token };
        if self.0.lock().contains_key(&id) {
            SUBSCRIPTIONS.with_borrow_mut(|subs| subs.insert(id, subscription));
            self.refresh(id);
        }
        Ok(())
    }

    fn refresh(&self, id: u64) {
        // Look up the environment instead of keeping it alive through its own callback.
        let Some(environment) =
            SUBSCRIPTIONS.with_borrow(|subs| subs.get(&id).map(|sub| sub.environment.clone()))
        else {
            return;
        };
        // A process born after this snapshot cannot be the instance WebView2 listed.
        let mut time = FILETIME::default();
        unsafe { GetSystemTimePreciseAsFileTime(&mut time) };
        self.update(id, super::ft(time), process_ids(&environment));
    }

    pub(super) fn add(&self) -> u64 {
        // Labels are reused when a window reopens. Subscription IDs are not.
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        self.0.lock().insert(id, Listing::default());
        id
    }

    pub(super) fn remove(&self, id: u64) {
        self.0.lock().remove(&id);
        // Release the RefCell borrow before dropping the subscription (a COM call).
        drop(SUBSCRIPTIONS.with_borrow_mut(|subs| subs.remove(&id)));
    }

    pub(super) fn update(&self, id: u64, observed: u64, result: Result<Vec<u32>>) {
        let pids = result.unwrap_or_else(|e| {
            crate::log::warn(format_args!("WebView2: GetProcessInfos: {e}"));
            Vec::new()
        });
        if let Some(listing) = self.0.lock().get_mut(&id) {
            *listing = Listing { observed, pids };
        }
    }

    /// The most recent observation of each PID across all live windows.
    pub(super) fn pids(&self) -> BTreeMap<u32, u64> {
        let mut pids = BTreeMap::new();
        for listing in self.0.lock().values() {
            for &pid in &listing.pids {
                let last = pids.entry(pid).or_insert(0);
                *last = listing.observed.max(*last);
            }
        }
        pids
    }
}

fn process_ids(environment: &ICoreWebView2Environment8) -> Result<Vec<u32>> {
    // SAFETY: all COM access is on the UI thread. GetProcessInfos covers the shared
    // user data folder and excludes Crashpad.
    unsafe {
        let infos = environment.GetProcessInfos()?;
        let mut count = 0;
        infos.Count(&mut count)?;
        let mut pids = Vec::new();
        for index in 0..count {
            let mut pid = 0;
            infos.GetValueAtIndex(index)?.ProcessId(&mut pid)?;
            if pid > 0 {
                pids.push(pid as u32);
            }
        }
        Ok(pids)
    }
}
