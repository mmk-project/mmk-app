//! The core, `mmk_core.dll`: loaded at run time through the C ABI of `mmk_proto::abi` and spoken to with the
//! contract's messages. Where it comes from (downloaded, checked, kept) is `core_dl.rs`.
//!
//! The core hands its facts to [`Core::set_sink`]'s channel, on its own capture thread or on the thread
//! feeding it packets. Each callback copies the batch before returning.
use libloading::Library;
use mmk_proto::abi::{self, Buf};
use mmk_proto::wire::{self, request, response};
use mmk_proto::{CONTRACT_MAJOR, CONTRACT_MINOR, Message};
use parking_lot::Mutex;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, OnceLock};

/// What the core's callbacks reach (boxed: its address is the `ctx` the core keeps).
#[derive(Default)]
struct Ctx {
    sink: Mutex<Option<Sender<wire::Events>>>,
    lost: Lost,
    /// The counts of `lost` as last told ([`Core::lost_news`]): kept with the core, which outlives a capture.
    lost_told: Mutex<[u64; Lost::N]>,
}

/// What a callback could not pass on, counted. The callback only counts (it may run while the core holds a lock, so
/// no file is written there); the engine's loop reads the counts ([`Core::lost_news`]) and writes what grew to the log.
#[derive(Default)]
pub struct Lost {
    /// Events from the core that did not decode as the contract's (a core of another contract).
    pub events_undecodable: AtomicU64,
    /// Events decoded, and the receiver of the sink gone (it is set again by the next start).
    pub events_undelivered: AtomicU64,
}

fn lost(n: &AtomicU64) {
    n.fetch_add(1, Ordering::Relaxed);
}

impl Lost {
    /// How many counts there are (checked where they are listed, in [`Lost::news`]).
    pub const N: usize = 2;

    /// Each count that grew since `seen` (which is brought up to date), as a line: what, how many more, how many in
    /// all.
    pub fn news(&self, seen: &mut [u64; Lost::N]) -> Vec<String> {
        // Every field, by name: a count added to Lost fails to compile here until it is listed, and the list must
        // hold N of them.
        let Lost {
            events_undecodable,
            events_undelivered,
        } = self;
        let counts: [(&AtomicU64, &str); Lost::N] = [
            (events_undecodable, "events that do not decode, dropped"),
            (
                events_undelivered,
                "events with nobody to take them, dropped",
            ),
        ];
        let mut out = vec![];
        for ((n, what), seen) in counts.iter().zip(seen.iter_mut()) {
            let now = n.load(Ordering::Relaxed);
            if now > *seen {
                out.push(format!("{what}: {} more ({now} in all)", now - *seen));
                *seen = now;
            }
        }
        out
    }
}

unsafe extern "C" fn on_events(ctx: *mut c_void, ptr: *const u8, len: usize) {
    // SAFETY: `ctx` is the Ctx boxed in Core, alive until the core is closed; the bytes are the call's.
    let ctx = unsafe { &*(ctx as *const Ctx) };
    let Ok(e) = wire::Events::decode(unsafe { abi::slice(ptr, len) }) else {
        return lost(&ctx.lost.events_undecodable);
    };
    // No sink: nobody asked for facts (dropped by design, `set_sink`).
    if let Some(tx) = ctx.sink.lock().as_ref()
        && tx.send(e).is_err()
    {
        lost(&ctx.lost.events_undelivered);
    }
}

/// One packet fed ([`Core::feed`]): more to come.
fn feed_request(ts: f64, data: Vec<u8>, start: bool, port: u16) -> request::Kind {
    request::Kind::FeedPackets(wire::FeedPackets {
        packets: vec![wire::RawPacket { ts, data }],
        start,
        port: port as u32,
        end: false,
    })
}

/// The end of fed packets ([`EndFeed::end_feed`]).
fn end_feed_request() -> request::Kind {
    request::Kind::FeedPackets(wire::FeedPackets {
        end: true,
        ..Default::default()
    })
}

/// Fed packets end here (FeedPackets.end): the core hands over what it held back for packets to come, as
/// StopCapture does for a capture (which the core refuses while fed packets are not ended). A trait so that what
/// is done around it can be tested without a core (rebuild.rs).
pub trait EndFeed {
    fn end_feed(&self) -> Result<(), String>;
}

impl EndFeed for Core {
    fn end_feed(&self) -> Result<(), String> {
        self.ask(end_feed_request())
    }
}

/// Requests to the core and their answers: [`Core`], or a test's stand-in where what is done with the answers is
/// tested (game.rs).
pub trait Requests {
    /// One request; an Error response is `Err`.
    fn call(&self, k: request::Kind) -> Result<response::Kind, String>;

    /// A request answered with an Ack.
    fn ask(&self, k: request::Kind) -> Result<(), String> {
        self.call(k).map(|_| ())
    }
}

impl Requests for Core {
    fn call(&self, k: request::Kind) -> Result<response::Kind, String> {
        Core::call(self, k)
    }
}

pub struct Core {
    handle: *mut c_void,
    call: abi::CallFn,
    free: abi::FreeFn,
    close: abi::CloseFn,
    ctx: Box<Ctx>,
    /// What the core said of itself.
    pub info: wire::CoreInfo,
    pub path: PathBuf,
    // Last: unloaded after the core is closed.
    _lib: Library,
}

// SAFETY: the core takes calls from any thread (abi.rs); Ctx is behind locks.
unsafe impl Send for Core {}
unsafe impl Sync for Core {}

fn check_abi(found: u32) -> Result<(), String> {
    if found == abi::VERSION {
        Ok(())
    } else {
        Err(format!("expected ABI {}, got {found}", abi::VERSION))
    }
}

fn accept_info(reply: response::Kind) -> Result<wire::CoreInfo, String> {
    match reply {
        response::Kind::CoreInfo(i) if i.major == CONTRACT_MAJOR => Ok(i),
        response::Kind::CoreInfo(i) => Err(format!(
            "expected contract {CONTRACT_MAJOR}.x, got {}.{}",
            i.major, i.minor
        )),
        _ => Err("no CoreInfo".into()),
    }
}

fn check_request(info: &wire::CoreInfo, request: &request::Kind) -> Result<(), String> {
    if matches!(request, request::Kind::SetAbyssReporting(_)) && info.minor < 6 {
        return Err("abyss reporting requires core contract 3.6 or later".into());
    }
    Ok(())
}

impl Core {
    pub fn set_abyss_reporting(&self, enabled: bool) -> bool {
        matches!(
            self.call(request::Kind::SetAbyssReporting(wire::SetAbyssReporting {
                enabled
            })),
            Ok(response::Kind::Ack(_))
        )
    }

    /// Load the core at `path` and check it speaks this contract (its major version).
    ///
    /// # Safety
    /// `path` is a core built for this ABI (its signature checked, or a local build): loading runs its code.
    pub unsafe fn load(path: &Path) -> Result<Core, String> {
        let fail = |e: &dyn std::fmt::Display| format!("{}: {e}", path.display());
        let lib = unsafe { Library::new(path) }.map_err(|e| fail(&e))?;
        let (abi_fn, open, call, free, close) = unsafe {
            (
                *lib.get::<abi::AbiFn>(abi::SYM_ABI).map_err(|e| fail(&e))?,
                *lib.get::<abi::OpenFn>(abi::SYM_OPEN)
                    .map_err(|e| fail(&e))?,
                *lib.get::<abi::CallFn>(abi::SYM_CALL)
                    .map_err(|e| fail(&e))?,
                *lib.get::<abi::FreeFn>(abi::SYM_FREE)
                    .map_err(|e| fail(&e))?,
                *lib.get::<abi::CloseFn>(abi::SYM_CLOSE)
                    .map_err(|e| fail(&e))?,
            )
        };
        check_abi(unsafe { abi_fn() }).map_err(|e| fail(&e))?;
        let ctx = Box::<Ctx>::default();
        let host = abi::Host {
            ctx: &*ctx as *const Ctx as *mut c_void,
            events: on_events,
        };
        let handle = unsafe { open(&host) };
        if handle.is_null() {
            return Err(fail(&"failed to open"));
        }
        let mut d = Core {
            handle,
            call,
            free,
            close,
            ctx,
            info: Default::default(),
            path: path.to_path_buf(),
            _lib: lib,
        };
        d.info = d
            .call(request::Kind::Hello(wire::Hello {
                major: CONTRACT_MAJOR,
                minor: CONTRACT_MINOR,
            }))
            .and_then(accept_info)
            .map_err(|e| fail(&e))?;
        Ok(d)
    }

    /// One request; an Error response is `Err`.
    pub fn call(&self, k: request::Kind) -> Result<response::Kind, String> {
        check_request(&self.info, &k)?;
        let req = wire::Request { kind: Some(k) }.encode_to_vec();
        let mut out = Buf::EMPTY;
        // SAFETY: a live handle; `out` is given back to the core that filled it.
        let code = unsafe { (self.call)(self.handle, req.as_ptr(), req.len(), &mut out) };
        let bytes = unsafe { out.as_slice() }.to_vec();
        unsafe { (self.free)(out) };
        if code != abi::OK {
            return Err(format!("core failed: {}", String::from_utf8_lossy(&bytes)));
        }
        match wire::Response::decode(&bytes[..])
            .map_err(|e| e.to_string())?
            .kind
        {
            Some(response::Kind::Error(e)) => Err(e.message),
            Some(k) => Ok(k),
            None => Err("core: unknown response".into()),
        }
    }

    /// A request answered with an Ack.
    pub fn ask(&self, k: request::Kind) -> Result<(), String> {
        self.call(k).map(|_| ())
    }

    /// Where the core's facts go (none: dropped).
    /// One captured packet (time, Ethernet frame) read as if captured; `start`: a capture of its own begins with it
    /// (connections followed so far are forgotten), on game server port `port`.
    pub fn feed(&self, ts: f64, data: Vec<u8>, start: bool, port: u16) -> Result<(), String> {
        self.ask(feed_request(ts, data, start, port))
    }

    /// What the callbacks could not pass on since this was last asked, as lines for the log ([`Lost::news`]).
    pub fn lost_news(&self) -> Vec<String> {
        self.ctx.lost.news(&mut self.ctx.lost_told.lock())
    }

    pub fn set_sink(&self, tx: Option<Sender<wire::Events>>) {
        *self.ctx.sink.lock() = tx;
    }

    pub fn check_source(
        &self,
        sample: Option<wire::FeedPackets>,
    ) -> Result<wire::SourceInfo, String> {
        match self.call(request::Kind::CheckSource(wire::CheckSource { sample }))? {
            response::Kind::SourceInfo(info) => Ok(info),
            _ => Err("core: missing source information".into()),
        }
    }

    pub fn devices(&self, k: request::Kind) -> Result<Vec<wire::Device>, String> {
        match self.call(k)? {
            response::Kind::Devices(d) => Ok(d.devices),
            _ => Err("core: unexpected answer".into()),
        }
    }

    /// Who is who and where, to keep for the next run.
    pub fn resume_state(&self) -> Option<wire::Resume> {
        match self.call(request::Kind::GetResume(wire::GetResume {})) {
            Ok(response::Kind::Resume(r)) => Some(r),
            _ => None,
        }
    }
}

impl Drop for Core {
    fn drop(&mut self) {
        // SAFETY: the handle is not used after this; the library outlives it (field order).
        unsafe { (self.close)(self.handle) };
    }
}

static CORE: OnceLock<Arc<Core>> = OnceLock::new();

/// The core, once there is one (loaded at start, or as soon as it is first downloaded).
pub fn get() -> Option<Arc<Core>> {
    CORE.get().cloned()
}

/// Make `d` the core of this run (the first one only: a newer one waits for the next start).
pub fn set(d: Core) -> bool {
    CORE.set(Arc::new(d)).is_ok()
}

/// What the UI says while there is no core.
pub fn missing() -> crate::msg::Msg {
    crate::msg::Msg::key("err.core.missing")
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::pcap;
    use mmk_proto::wire::event::Kind;
    use std::{
        fs::{self, File},
        io::{BufReader, Read},
        sync::mpsc::{self, Receiver},
        time::Instant,
    };

    fn with_source(
        paths: &[PathBuf],
        port: u16,
        run: impl FnOnce(&Core, &Receiver<wire::Events>, &str),
    ) {
        let path = mmk_testkit::core_dll().expect("MMK_CORE_DLL must point to the test build");
        // SAFETY: this integration test loads the explicitly selected local build.
        let core = unsafe { Core::load(&path) }.unwrap();
        let (tx, rx) = mpsc::channel();
        core.set_sink(Some(tx));
        assert_eq!(
            (core.info.major, core.info.minor),
            (CONTRACT_MAJOR, CONTRACT_MINOR)
        );
        assert_eq!(core.info.core_version, "3.6.0");
        assert!(
            core.call(request::Kind::Hello(wire::Hello { major: 2, minor: 0 }))
                .is_err()
        );
        let info = pcap::preflight(paths, port, |f| core.check_source(Some(f)));
        assert!(matches!(rx.try_recv(), Err(mpsc::TryRecvError::Empty)));
        let info = info.expect("recording version unrecognized, received 0 batches");
        assert!(info.client_version.is_none());
        run(&core, &rx, info.protocol_version.as_deref().unwrap());
        assert!(core.lost_news().is_empty());
        drop(core);
        assert!(matches!(
            rx.try_recv(),
            Err(mpsc::TryRecvError::Disconnected)
        ));
    }

    fn check_sample(path: &Path) {
        with_source(&[path.to_path_buf()], 9000, |core, rx, _| {
            let mut input = pcap::Reader::new(BufReader::new(File::open(path).unwrap())).unwrap();
            let mut first = true;
            while let Some((t, data)) = input.next_packet().unwrap() {
                core.feed(t, data, std::mem::take(&mut first), 9000)
                    .unwrap();
            }
            core.end_feed().unwrap();
            let batches: Vec<_> = rx.try_iter().collect();
            let frames: Vec<_> = batches
                .iter()
                .filter_map(|b| b.decoded.as_ref().map(|f| (b, f)))
                .collect();
            assert_eq!(frames.len(), 3);
            assert_eq!(
                frames.iter().map(|(b, _)| b.t).collect::<Vec<_>>(),
                [1., 2., 3.]
            );
            let flow = frames[0].1.flow.as_ref().unwrap();
            assert!(frames.iter().all(|(_, f)| f.flow.as_ref() == Some(flow)));
            for (idx, op) in [(0, 0x00ff_ff01), (2, 0x00ff_ff02)] {
                let (b, f) = frames[idx];
                assert_eq!(f.opcode, op);
                assert_eq!(f.status(), wire::DecodeStatus::Unknown);
                assert!(b.events.is_empty() && f.content.is_none());
            }
            let (batch, f) = frames[1];
            assert_eq!(f.status(), wire::DecodeStatus::Complete);
            assert!(f.content.is_none() && f.name.is_some());
            assert!(
                f.fields
                    .iter()
                    .any(|v| !v.type_name.is_empty() && v.value.is_some())
            );
            let hit = |e: &wire::Event| matches!(&e.kind,Some(Kind::Hit(h)) if (h.src,h.dst,h.amount)==(5,9,300));
            assert!(batch.events.iter().any(hit));
            assert_eq!(
                batches
                    .iter()
                    .flat_map(|b| &b.events)
                    .filter(|e| hit(e))
                    .count(),
                1
            );
            eprintln!("synthetic: 3 batches in order, one hit, no loss");
        })
    }

    #[derive(Default, Clone, Copy)]
    struct Stats {
        frames: u64,
        bytes: usize,
        total_ns: u128,
        max_ns: u128,
        feed_ns: u128,
        status: [u64; 6],
    }

    fn check_recordings(paths: &[PathBuf], file: File) {
        fn take<const N: usize>(f: &mut impl Read) -> [u8; N] {
            let mut b = [0; N];
            f.read_exact(&mut b).expect("incomplete recording evidence");
            b
        }
        let mut expected = BufReader::new(file);
        with_source(paths, 16000, |core, rx, version| {
            assert_eq!(take::<64>(&mut expected), version.as_bytes());
            let mut files = pcap::Files::new(paths.iter().cloned()).unwrap();
            let mut proof = Delivery::default();
            let mut stats = [Stats::default(); 8];
            let mut previous = None;
            let mut batches = vec![];
            let started = Instant::now();
            while let Some((ts, data, first)) = files.next_packet().unwrap() {
                let idx = usize::from(take::<1>(&mut expected)[0]);
                assert_eq!(ts, f64::from_le_bytes(take(&mut expected)));
                assert_eq!(first, previous != Some(idx));
                if first {
                    eprintln!(
                        "file {} begins at {:.2}s",
                        idx + 1,
                        started.elapsed().as_secs_f64()
                    );
                }
                let count = u32::from_le_bytes(take(&mut expected));
                let s = &mut stats[idx];
                let sent = Instant::now();
                core.feed(ts, data, previous.is_none(), 16000).unwrap();
                s.feed_ns += sent.elapsed().as_nanos();
                previous = Some(idx);
                // Drain first, so checking an earlier batch cannot inflate a later one's latency.
                batches.extend(rx.try_iter().map(|b| (sent.elapsed().as_nanos(), b)));
                let mut received = 0;
                for (latency, b) in batches.drain(..) {
                    s.bytes += b.encoded_len();
                    if let Some(f) = &b.decoded {
                        s.total_ns += latency;
                        s.max_ns = s.max_ns.max(latency);
                        s.status[f.status() as usize] += 1;
                    }
                    if let Some(hash) = proof.observe(b) {
                        assert_eq!(
                            hash,
                            u64::from_le_bytes(take(&mut expected)),
                            "file {} frame {}",
                            idx + 1,
                            s.frames + 1
                        );
                        received += 1;
                        s.frames += 1;
                    }
                }
                assert_eq!(
                    received,
                    count,
                    "missing or repeated frame in file {}",
                    idx + 1
                );
            }
            core.end_feed().unwrap();
            for b in rx.try_iter() {
                stats[previous.unwrap()].bytes += b.encoded_len();
                assert!(proof.observe(b).is_none());
            }
            assert_eq!(take::<1>(&mut expected), [255]);
            let mut total = 0;
            for (i, s) in stats.iter().enumerate() {
                assert_eq!(s.frames, u64::from_le_bytes(take(&mut expected)));
                total += s.frames;
                let per_second = s.frames as f64 * 1e9 / s.feed_ns.max(1) as f64;
                let mean = s.total_ns as f64 / 1000. / s.frames.max(1) as f64;
                eprintln!(
                    "file {}: {} frames, status {:?}, {:.0} frames/s in feed, {} callback bytes, mean {:.2} us, max {:.2} us",
                    i + 1,
                    s.frames,
                    s.status,
                    per_second,
                    s.bytes,
                    mean,
                    s.max_ns as f64 / 1000.
                );
            }
            for count in proof.counts() {
                assert_eq!(count, u64::from_le_bytes(take(&mut expected)));
            }
            assert_eq!(expected.read(&mut [0]).unwrap(), 0);
            assert!(total > 0 && proof.known_hp > 0 && proof.damage > 0);
            eprintln!(
                "received {total} frames, by tag {:?}, controls {:?}, known HP {}, damage {}, elapsed {:?}",
                proof.framed,
                proof.controls,
                proof.known_hp,
                proof.damage,
                started.elapsed()
            );
        })
    }

    #[test]
    // shortcut-ok(C10): requires an explicitly selected DLL and private recording evidence.
    #[ignore] // shortcut-ok(C13): run loads_core_and_receives_frames with --ignored for paired DLL verification.
    fn loads_core_and_receives_frames() {
        let sample = PathBuf::from(std::env::var_os("MMK_TEST_PCAP").expect("MMK_TEST_PCAP"));
        check_sample(&sample);
        let dir = std::env::var_os("MMK_TEST_RECORDINGS").expect("MMK_TEST_RECORDINGS");
        let mut paths: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .map(|p| p.unwrap().path())
            .filter(|p| p.extension().is_some_and(|e| e == "pcap"))
            .collect();
        paths.sort();
        assert_eq!(paths.len(), 8);
        check_recordings(
            &paths,
            File::open(sample.with_file_name("delivery.expected")).unwrap(),
        );
    }

    #[test]
    fn delivery_counts_preserve_old_fields_and_append_new_tags() {
        let mut proof = Delivery::default();
        for (framed, changes, targets) in [(true, 1, 2), (false, 3, 4)] {
            let mut kinds = vec![
                Kind::Status(Default::default()),
                Kind::Hit(wire::Hit {
                    amount: 7,
                    ..Default::default()
                }),
                Kind::TargetHealth(wire::TargetHealth {
                    current: Some(0),
                    ..Default::default()
                }),
            ];
            kinds.extend((0..changes).map(|_| Kind::AlteringChange(Default::default())));
            kinds.extend((0..targets).map(|_| Kind::AttackTarget(Default::default())));
            proof.observe(wire::Events {
                decoded: framed.then(Default::default),
                events: kinds
                    .into_iter()
                    .map(|kind| wire::Event { kind: Some(kind) })
                    .collect(),
                ..Default::default()
            });
        }
        let counts = proof.counts().collect::<Vec<_>>();
        let mut legacy = [0; 64];
        legacy[1] = 1; // Framed status.
        legacy[5] = 1; // Framed hit.
        legacy[28] = 1; // Framed target health.
        legacy[35] = 1; // Control hit.
        legacy[58] = 1; // Control target health.
        legacy[62] = 2; // Known HP.
        legacy[63] = 14; // Damage.
        assert_eq!(&counts[..64], legacy);
        assert_eq!(&counts[64..], [1, 2, 3, 4]);
    }

    // Compare deterministic content separately from events with unordered maps.
    // Frame and control counts keep tags 32 and 33 after the original evidence.
    #[derive(Default)]
    struct Delivery {
        framed: [u64; 32],
        controls: [u64; 32],
        framed_extra: [u64; 2],
        controls_extra: [u64; 2],
        known_hp: u64,
        damage: u64,
        bytes: Vec<u8>,
    }
    impl Delivery {
        fn observe(&mut self, mut batch: wire::Events) -> Option<u64> {
            let (counts, extra) = if batch.decoded.is_some() {
                (&mut self.framed, &mut self.framed_extra)
            } else {
                (&mut self.controls, &mut self.controls_extra)
            };
            batch.events.retain(|e| {
                match e.kind.as_ref().unwrap() {
                    Kind::Hit(h) => self.damage += h.amount,
                    Kind::TargetHealth(h) if h.current.is_some() => {
                        assert!(!h.unreadable);
                        self.known_hp += 1;
                    }
                    Kind::CoreReset(_) => panic!("unexpected reset during feed"),
                    _ => {}
                }
                // Event keys are length-delimited with tags 1..=33.
                self.bytes.clear();
                e.encode(&mut self.bytes).unwrap();
                let key = self.bytes[0] as usize;
                let tag = if key < 128 {
                    key >> 3
                } else {
                    ((key & 127) >> 3) | ((self.bytes[1] as usize) << 4)
                };
                if tag < counts.len() {
                    counts[tag] += 1;
                } else {
                    extra[tag - counts.len()] += 1;
                }
                matches!(e.kind, Some(Kind::Hit(_) | Kind::TargetHealth(_)))
            });
            batch.decoded.as_ref()?;
            self.bytes.clear();
            batch.encode(&mut self.bytes).unwrap();
            Some(self.bytes.iter().fold(0xcbf29ce484222325u64, |h, &b| {
                (h ^ u64::from(b)).wrapping_mul(0x100000001b3)
            }))
        }
        fn counts(&self) -> impl Iterator<Item = u64> + '_ {
            // Status is clock-driven, so its count is reported separately.
            self.framed
                .iter()
                .chain(&self.controls[2..])
                .copied()
                .chain([self.known_hp, self.damage])
                .chain(self.framed_extra)
                .chain(self.controls_extra)
        }
    }

    #[test]
    fn decoded_only_reaches_rust() {
        let ctx = Ctx::default();
        let (tx, rx) = std::sync::mpsc::channel();
        *ctx.sink.lock() = Some(tx);
        let batch = wire::Events {
            t: 9.,
            events: vec![],
            decoded: Some(wire::DecodedFrame {
                opcode: 42,
                ..Default::default()
            }),
        };
        events(&ctx, &batch.encode_to_vec());
        assert_eq!(rx.try_recv().unwrap(), batch);
    }

    #[test]
    fn rejects_incompatible_loader_versions() {
        assert!(check_abi(1).is_err());
        assert!(check_abi(3).is_ok());
        let reply = |major| {
            response::Kind::CoreInfo(wire::CoreInfo {
                major,
                minor: 0,
                ..Default::default()
            })
        };
        assert!(accept_info(reply(2)).is_err());
        assert!(accept_info(response::Kind::Ack(wire::Ack {})).is_err());
        assert_eq!(accept_info(reply(3)).unwrap().major, 3);
    }

    #[test]
    fn abyss_reporting_requires_contract_3_6() {
        let old = wire::CoreInfo {
            major: 3,
            minor: 5,
            ..Default::default()
        };
        let current = wire::CoreInfo {
            minor: 6,
            ..old.clone()
        };
        assert!(accept_info(response::Kind::CoreInfo(old.clone())).is_ok());
        assert!(
            check_request(
                &old,
                &request::Kind::SetOptions(wire::SetOptions { tap: true })
            )
            .is_ok()
        );
        for enabled in [false, true] {
            let request = request::Kind::SetAbyssReporting(wire::SetAbyssReporting { enabled });
            assert!(check_request(&old, &request).is_err());
            assert!(check_request(&current, &request).is_ok());
        }
    }

    #[test]
    fn fed_packets_say_whether_more_come() {
        let fed = |k| match k {
            request::Kind::FeedPackets(f) => f,
            k => panic!("{k:?}"),
        };
        let f = fed(feed_request(1.5, vec![7], true, 16000));
        assert_eq!(
            (f.packets.len(), f.start, f.port, f.end),
            (1, true, 16000, false)
        );
        let f = fed(end_feed_request());
        assert!(f.end && f.packets.is_empty() && !f.start);
    }

    fn events(ctx: &Ctx, bytes: &[u8]) {
        // SAFETY: `ctx` lives for the call; the bytes are this call's.
        unsafe {
            on_events(
                ctx as *const Ctx as *mut c_void,
                bytes.as_ptr(),
                bytes.len(),
            )
        }
    }

    #[test]
    fn what_a_callback_cannot_pass_on_is_counted() {
        let ctx = Ctx::default();
        // 0xFF…: not a protobuf message.
        events(&ctx, &[0xff; 8]);
        assert_eq!(ctx.lost.events_undecodable.load(Ordering::Relaxed), 1);
        // No sink: nobody asked, nothing lost.
        let ok = wire::Events::default().encode_to_vec();
        events(&ctx, &ok);
        assert_eq!(ctx.lost.events_undelivered.load(Ordering::Relaxed), 0);
        // A sink whose receiver is gone.
        let (tx, rx) = std::sync::mpsc::channel();
        drop(rx);
        *ctx.sink.lock() = Some(tx);
        events(&ctx, &ok);
        events(&ctx, &ok);
        assert_eq!(ctx.lost.events_undelivered.load(Ordering::Relaxed), 2);
        // A receiver: delivered, nothing counted.
        let (tx, rx) = std::sync::mpsc::channel();
        *ctx.sink.lock() = Some(tx);
        events(&ctx, &ok);
        assert!(rx.try_recv().is_ok());
        assert_eq!(ctx.lost.events_undelivered.load(Ordering::Relaxed), 2);

        // What the engine reads and logs: every count that grew, once.
        let mut seen = [0; Lost::N];
        let news = ctx.lost.news(&mut seen);
        assert_eq!(news.len(), 2, "{news:?}");
        assert!(news[1].ends_with(": 2 more (2 in all)"), "{news:?}");
        assert_eq!(seen, [1, 2]);
        assert!(ctx.lost.news(&mut seen).is_empty());
        events(&ctx, &[0xff; 8]);
        assert_eq!(
            ctx.lost.news(&mut seen),
            ["events that do not decode, dropped: 1 more (2 in all)"]
        );
    }
}
