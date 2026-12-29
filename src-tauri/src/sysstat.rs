//! CPU / memory of this app and the processes reported by WebView2.

mod webview;
pub use webview::WebViews;

use crate::engine::Status;
use parking_lot::{Condvar, Mutex};
use std::collections::HashMap;
use std::mem::{size_of, zeroed};
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    CloseHandle, FILETIME, HANDLE, INVALID_HANDLE_VALUE, WAIT_TIMEOUT,
};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetCurrentProcessId, GetProcessTimes, OpenProcess,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, WaitForSingleObject,
};

#[derive(Clone, Copy, Debug, Default, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    /// Percent of the whole machine (all cores = 100).
    pub app_cpu: f32,
    pub webview_cpu: f32,
    /// Private bytes, MB.
    pub app_mb: f32,
    pub webview_mb: f32,
    pub webview_procs: u32,
}

struct Sampler {
    // CPU time by (PID, creation time). A recycled PID starts with no baseline.
    last: Option<(Instant, HashMap<(u32, u64), u64>)>,
    cpus: f32,
}

fn ft(f: FILETIME) -> u64 {
    ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
}

struct ProcessInfo {
    created: u64,
    cpu: u64, // 100 ns units
    private: u64,
    exited: bool,
}

fn private_bytes(h: HANDLE) -> Option<u64> {
    unsafe {
        let mut m: PROCESS_MEMORY_COUNTERS_EX = zeroed();
        m.cb = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
        (GetProcessMemoryInfo(h, &mut m as *mut _ as *mut _, m.cb) != 0)
            .then_some(m.PrivateUsage as u64)
    }
}

fn mb(bytes: u64) -> f32 {
    bytes as f32 / 1_048_576.0
}

/// The icon cache test needs an immediate reading at each step.
#[cfg(test)]
pub fn app_mb() -> Option<f32> {
    private_bytes(unsafe { GetCurrentProcess() }).map(mb)
}

pub struct UsageWorker(Arc<(Mutex<bool>, Condvar)>);

impl UsageWorker {
    /// Wake a waiting worker. A query in progress can finish on its own.
    pub fn stop(&self) {
        let (stopped, wake) = self.0.as_ref();
        *stopped.lock() = true;
        wake.notify_one();
    }
}

pub fn start(status: Arc<Mutex<Status>>, views: WebViews) -> std::io::Result<UsageWorker> {
    let worker = UsageWorker(Arc::default());
    let signal = worker.0.clone();
    std::thread::Builder::new()
        .name("mmk-usage".into())
        .spawn(move || {
            let mut sampler = Sampler::new();
            let (stop, wake) = signal.as_ref();
            let mut stopped = stop.lock();
            while !*stopped {
                drop(stopped);
                let next = Instant::now() + Duration::from_secs(1);
                let usage = sampler.sample(&views);
                // Serialize publication with stop, never waiting for a busy status.
                stopped = stop.lock();
                if *stopped {
                    break;
                }
                if let Some(mut s) = status.try_lock() {
                    s.usage = usage;
                }
                wake.wait_until(&mut stopped, next);
            }
        })?;
    Ok(worker)
}

#[cfg(test)]
pub static BEFORE_QUERY: Mutex<Option<Box<dyn FnOnce() + Send>>> = Mutex::new(None);

fn proc_info(pid: u32, me: u32) -> Option<ProcessInfo> {
    #[cfg(test)]
    {
        let hook = BEFORE_QUERY.lock().take();
        if let Some(pause) = hook {
            pause();
        }
    }
    // SAFETY: keep one handle throughout the query. Only the opened handles are ours to close.
    unsafe {
        let h = if pid == me {
            GetCurrentProcess()
        } else {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                0,
                pid,
            )
        };
        if h.is_null() {
            return None;
        }
        let (mut c, mut e, mut k, mut u): (FILETIME, FILETIME, FILETIME, FILETIME) =
            (zeroed(), zeroed(), zeroed(), zeroed());
        let times = GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u) != 0;
        let private = private_bytes(h);
        let exited = WaitForSingleObject(h, 0) != WAIT_TIMEOUT;
        if pid != me {
            CloseHandle(h);
        }
        times.then_some(ProcessInfo {
            created: ft(c),
            cpu: ft(k) + ft(u),
            private: private?,
            exited,
        })
    }
}

struct Proc {
    pid: u32,
    /// Executable file name, lowercase.
    exe: String,
}

/// The running processes, cached briefly for game detection only.
fn processes() -> Arc<Vec<Proc>> {
    static LAST: Mutex<Option<(Instant, Arc<Vec<Proc>>)>> = Mutex::new(None);
    let mut last = LAST.lock();
    if let Some((_, p)) = last
        .as_ref()
        .filter(|(t, _)| t.elapsed() < Duration::from_millis(900))
    {
        return p.clone();
    }
    let mut out = vec![];
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap != INVALID_HANDLE_VALUE {
            let mut e: PROCESSENTRY32W = zeroed();
            e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
            if Process32FirstW(snap, &mut e) != 0 {
                loop {
                    let len = e
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(e.szExeFile.len());
                    let exe = String::from_utf16_lossy(&e.szExeFile[..len]).to_lowercase();
                    out.push(Proc {
                        pid: e.th32ProcessID,
                        exe,
                    });
                    if Process32NextW(snap, &mut e) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snap);
        }
    }
    let p = Arc::new(out);
    *last = Some((Instant::now(), p.clone()));
    p
}

impl Sampler {
    fn new() -> Self {
        let cpus = std::thread::available_parallelism().map_or(1, |n| n.get()) as f32;
        Self { last: None, cpus }
    }

    fn sample(&mut self, views: &WebViews) -> Usage {
        let me = unsafe { GetCurrentProcessId() };
        self.sample_with(views, Instant::now(), me, |pid| proc_info(pid, me))
    }

    fn sample_with(
        &mut self,
        views: &WebViews,
        now: Instant,
        me: u32,
        query: impl Fn(u32) -> Option<ProcessInfo>,
    ) -> Usage {
        let mut pids = views.pids();
        pids.insert(me, u64::MAX);
        let mut times = HashMap::new();
        let mut u = Usage::default();
        let prev = self.last.take();
        let wall = prev
            .as_ref()
            .map(|(t, _)| now.duration_since(*t).as_secs_f32())
            .unwrap_or(0.0);
        for (pid, listed_at) in pids {
            let Some(info) = query(pid) else {
                continue;
            };
            if info.exited || info.created > listed_at {
                continue;
            }
            let key = (pid, info.created);
            times.insert(key, info.cpu);
            let pct = match (&prev, wall > 0.0) {
                (Some((_, old)), true) => old.get(&key).map_or(0.0, |o| {
                    (info.cpu.saturating_sub(*o)) as f32 / 1e7 / wall / self.cpus * 100.0
                }),
                _ => 0.0,
            };
            let mb = mb(info.private);
            if pid == me {
                u.app_cpu = pct;
                u.app_mb = mb;
            } else {
                u.webview_cpu += pct;
                u.webview_mb += mb;
                u.webview_procs += 1;
            }
        }
        self.last = Some((now, times));
        u
    }
}

/// Whether a process with this executable name (case-insensitive) is running.
pub fn process_running(exe: &str) -> bool {
    let exe = exe.to_lowercase();
    processes().iter().any(|p| p.exe == exe)
}

/// Ids of the running processes with this executable name (case-insensitive).
pub fn pids(exe: &str) -> Vec<u32> {
    let exe = exe.to_lowercase();
    processes()
        .iter()
        .filter(|p| p.exe == exe)
        .map(|p| p.pid)
        .collect()
}

/// Full paths of the running processes with this executable name (case-insensitive). Limited query access is
/// enough, and is given where the game's protection refuses more.
pub fn image_paths(exe: &str) -> Vec<std::path::PathBuf> {
    use windows_sys::Win32::System::Threading::{PROCESS_NAME_WIN32, QueryFullProcessImageNameW};
    let exe = exe.to_lowercase();
    let mut out = vec![];
    for p in processes().iter().filter(|p| p.exe == exe) {
        // SAFETY: plain Win32 calls; the handle is closed before going on.
        unsafe {
            let h: HANDLE = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, p.pid);
            if h.is_null() {
                continue;
            }
            let mut buf = [0u16; 1024];
            let mut n = buf.len() as u32;
            if QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut n) != 0 {
                out.push(std::path::PathBuf::from(String::from_utf16_lossy(
                    &buf[..n as usize],
                )));
            }
            CloseHandle(h);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_only_without_views() {
        let usage = Sampler::new().sample(&WebViews::default());
        assert!(usage.app_mb > 0.0);
        assert!(app_mb().unwrap() > 0.0);
        assert_eq!(
            (usage.webview_procs, usage.webview_cpu, usage.webview_mb),
            (0, 0.0, 0.0)
        );
    }

    #[test]
    fn shared_and_reopened_views() {
        let views = WebViews::default();
        let pids = || views.pids().into_keys().collect::<Vec<_>>();
        let main = views.add();
        let overlay = views.add();
        views.update(main, 100, Ok(vec![11, 12]));
        views.update(overlay, 110, Ok(vec![12, 13]));
        assert_eq!(pids(), [11, 12, 13]);
        views.remove(main);
        assert_eq!(pids(), [12, 13]);
        let reopened = views.add();
        views.update(reopened, 120, Ok(vec![14]));
        views.update(main, 130, Ok(vec![11]));
        assert_eq!(pids(), [12, 13, 14]);
        views.update(overlay, 140, Ok(vec![13]));
        assert_eq!(pids(), [13, 14]);
        views.remove(overlay);
        views.remove(reopened);
        assert!(pids().is_empty());
    }

    #[test]
    fn sample_only_live_instances() {
        let views = WebViews::default();
        let main = views.add();
        views.update(main, 100, Ok(vec![11, 12, 13, 14, 14]));
        let mut sampler = Sampler {
            last: None,
            cpus: 4.0,
        };
        let start = Instant::now();
        let mut sample = |second, created| {
            sampler.sample_with(&views, start + Duration::from_secs(second), 1, |pid| {
                let mut info = ProcessInfo {
                    created: 50,
                    cpu: second * 10_000_000,
                    private: 2_097_152,
                    exited: false,
                };
                match pid {
                    1 => info.private = 3_145_728,
                    11 => return None,
                    12 => info.exited = true,
                    13 => info.created = 101,
                    14 => info.created = created,
                    _ => panic!("unexpected PID {pid}"),
                }
                Some(info)
            })
        };
        let first = sample(0, 50);
        assert_eq!((first.app_cpu, first.webview_cpu), (0.0, 0.0));
        let usage = sample(1, 50);
        assert_eq!(
            (usage.webview_procs, usage.webview_cpu, usage.webview_mb),
            (1, 25.0, 2.0)
        );
        assert_eq!((usage.app_cpu, usage.app_mb), (25.0, 3.0));
        // Same PID, newer instance confirmed by the next list: begin a fresh CPU baseline.
        views.update(main, 150, Ok(vec![14]));
        let replaced = sample(2, 120);
        assert_eq!((replaced.webview_procs, replaced.webview_cpu), (1, 0.0));
        views.update(main, 160, Err(windows_core::Error::empty()));
        let unavailable = sample(3, 120);
        assert_eq!((unavailable.webview_procs, unavailable.app_mb), (0, 3.0));
    }
}
