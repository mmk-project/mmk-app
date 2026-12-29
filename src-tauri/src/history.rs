//! Fights saved to disk, listed and shown across runs.
//!
//! Each fight is one record file (`<start>_<id>.mmkr`): what the fight's numbers are made from, the core's
//! facts (see `mmk_meter::record`), so views are worked out when a fight is shown, by the rules of the version
//! showing it. What the UI lists comes from the summaries in `index.json`, so starting up reads one
//! small file; the index can be made again from the files.
//!
//! A file: header (magic, container and codec versions, metadata JSON, the snapshot the events start
//! from, CRC), blocks of events (length, zlib or not, count, CRC, payload), then a trailer (the summary,
//! the event count, an end marker and CRC). While a fight goes on, its events are appended to
//! `<start>_<id>.mmkr.part` in small uncompressed blocks; when it closes, the file is written again
//! whole, compressed, and the `.part` file removed. One left behind (MMK did not end normally) is
//! finished on the next start, up to its last whole block.
//!
//! Older recordings are imported once before indexing. Only current files enter playback and retention.

mod migrate;

use crate::fs::Lock;
use crate::msg::Msg;
use mmk_meter::entity::OnDisk;
use mmk_meter::record::{self, CODEC_VERSION, Out, RULES_VERSION};
use mmk_meter::view::{self, FightSummary, MeterView, TimelineDetail, unix_now};
use mmk_meter::{Fights, TICK};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};

const INDEX: &str = "index.json";
const EXT: &str = "mmkr";
const PART: &str = "mmkr.part";
const MAGIC: &[u8; 4] = b"MMKR";
const END: &[u8; 4] = b"MMKE";
const CONTAINER_VERSION: u16 = 1;
/// Length field of the trailer, where a block's length would be.
const TRAILER: u32 = u32::MAX;
const FLAG_RAW: u8 = 0;
const FLAG_ZLIB: u8 = 1;
/// Events a file may hold, unpacked: far more than any fight, so a file made to unpack without end is not.
const MAX_EVENT_BYTES: usize = 256 << 20;
const LEVEL: u8 = 9;
/// A fight in progress is appended to its `.part` file this often, or every so many events.
const BLOCK_EVERY: Duration = Duration::from_secs(1);
const BLOCK_EVENTS: u32 = 256;

/// Captured at fight start and preserved when a record is rewritten.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub core_version: Option<String>,
    pub contract_version: Option<String>,
    pub protocol_version: Option<String>,
    pub client_version: Option<String>,
}

impl Source {
    pub fn new(core: &mmk_proto::wire::CoreInfo, info: mmk_proto::wire::SourceInfo) -> Self {
        Self {
            core_version: Some(core.core_version.clone()),
            contract_version: Some(format!("{}.{}", core.major, core.minor)),
            protocol_version: info.protocol_version,
            client_version: info.client_version,
        }
    }
}

/// About a record, kept in its file as JSON.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    #[serde(flatten)]
    pub source: Source,
    /// Version of MMK that made it.
    pub app: String,
    /// `mmk_meter::record::RULES_VERSION` of that version.
    pub rules: u64,
    pub id: u32,
    /// Unix seconds of the first hit.
    pub start: f64,
    pub zone: Option<u32>,
    /// Settings it was made with.
    pub idle: f64,
    pub record_fields: bool,
    /// Names of other players were taken out (an exported copy).
    pub anonymized: bool,
    /// The game's service it was recorded on ("tw", "jp"; `region`).
    pub region: String,
}

/// A saved fight's content.
#[derive(Serialize, Deserialize)]
struct Fight {
    // The one cached recording is also used for range queries, never exported as a hit log.
    #[serde(skip)]
    hits: Vec<mmk_meter::Hit>,
    view: MeterView,
    detail: TimelineDetail,
}

#[derive(Clone, Serialize, Deserialize)]
struct Saved {
    file: String,
    summary: FightSummary,
    /// Codec and rules versions it was made with, its number of events and size.
    codec: u16,
    rules: u64,
    events: u32,
    bytes: u64,
}

fn crc32(parts: &[&[u8]]) -> u32 {
    static TABLE: std::sync::OnceLock<[u32; 256]> = std::sync::OnceLock::new();
    let t = TABLE.get_or_init(|| {
        let mut t = [0u32; 256];
        for (i, x) in t.iter_mut().enumerate() {
            let mut c = i as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 {
                    0xEDB8_8320 ^ (c >> 1)
                } else {
                    c >> 1
                };
            }
            *x = c;
        }
        t
    });
    let mut c = !0u32;
    for p in parts {
        for &b in *p {
            c = t[((c ^ b as u32) & 0xff) as usize] ^ (c >> 8);
        }
    }
    !c
}

fn put_u16(b: &mut Vec<u8>, v: u16) {
    b.extend_from_slice(&v.to_le_bytes());
}

fn put_u32(b: &mut Vec<u8>, v: u32) {
    b.extend_from_slice(&v.to_le_bytes());
}

fn header(meta: &Meta, codec: u16, snapshot: &[u8]) -> Vec<u8> {
    let json = serde_json::to_vec(meta).expect("meta");
    let mut b = MAGIC.to_vec();
    put_u16(&mut b, CONTAINER_VERSION);
    put_u16(&mut b, codec);
    put_u32(&mut b, json.len() as u32);
    b.extend_from_slice(&json);
    put_u32(&mut b, snapshot.len() as u32);
    b.extend_from_slice(snapshot);
    let crc = crc32(&[&b]);
    put_u32(&mut b, crc);
    b
}

fn block(events: &[u8], count: u32, zlib: bool) -> Vec<u8> {
    let compressed;
    let (flag, payload) = if zlib {
        compressed = miniz_oxide::deflate::compress_to_vec_zlib(events, LEVEL);
        (FLAG_ZLIB, compressed.as_slice())
    } else {
        (FLAG_RAW, events)
    };
    let mut b = Vec::with_capacity(payload.len() + 13);
    put_u32(&mut b, payload.len() as u32);
    b.push(flag);
    put_u32(&mut b, count);
    put_u32(&mut b, crc32(&[&[flag], &count.to_le_bytes(), payload]));
    b.extend_from_slice(payload);
    b
}

fn trailer(summary: &FightSummary, count: u32) -> Vec<u8> {
    let json = serde_json::to_vec(&OnDisk(summary)).expect("summary");
    let mut b = vec![];
    put_u32(&mut b, TRAILER);
    put_u32(&mut b, json.len() as u32);
    b.extend_from_slice(&json);
    put_u32(&mut b, count);
    b.extend_from_slice(END);
    let crc = crc32(&[&b]);
    put_u32(&mut b, crc);
    b
}

/// A whole record file.
/// A record file of `meta` and `summary`, with no events: for the e2e data generator's tests (records to read).
#[cfg(all(test, feature = "fixture-gen"))]
pub(crate) fn encoded(meta: &Meta, summary: &FightSummary) -> Vec<u8> {
    encode(meta, &[], &[], 0, summary)
}

fn encode(
    meta: &Meta,
    snapshot: &[u8],
    events: &[u8],
    count: u32,
    summary: &FightSummary,
) -> Vec<u8> {
    let mut b = header(meta, CODEC_VERSION, snapshot);
    b.extend(block(events, count, true));
    b.extend(trailer(summary, count));
    b
}

/// A record file as read: all of it, or up to its last whole block.
#[derive(Debug)]
pub struct Parsed {
    pub meta: Meta,
    pub codec: u16,
    pub snapshot: Vec<u8>,
    pub events: Vec<u8>,
    pub count: u32,
    /// From the trailer, when the file has one.
    pub summary: Option<FightSummary>,
    /// Reading stopped at a damaged block (not at the end of the file).
    pub damaged: bool,
}

impl Parsed {
    fn continues(&self, old: &Self) -> bool {
        old.codec == self.codec
            && old.meta == self.meta
            && self.events.starts_with(&old.events)
            && (old.snapshot == self.snapshot
                || record::trim(&self.snapshot, &old.events).is_ok_and(|s| s == old.snapshot))
    }
}

fn take<'a>(b: &'a [u8], pos: &mut usize, n: usize) -> Option<&'a [u8]> {
    let s = b.get(*pos..pos.checked_add(n)?)?;
    *pos += n;
    Some(s)
}

fn take_u32(b: &[u8], pos: &mut usize) -> Option<u32> {
    take(b, pos, 4).map(|s| u32::from_le_bytes(s.try_into().unwrap()))
}

/// Read a record file; an error when even its header cannot be. Blocks after one that is cut short or
/// damaged are left out.
pub fn parse(b: &[u8]) -> Result<Parsed, Msg> {
    parse_within(b, MAX_EVENT_BYTES)
}

/// [parse], unpacking max bytes of events at most.
fn parse_within(b: &[u8], max: usize) -> Result<Parsed, Msg> {
    let mut pos = 0;
    let bad = || Msg::key("err.replay.invalid");
    if take(b, &mut pos, 4) != Some(MAGIC) {
        return Err(bad());
    }
    let v = take(b, &mut pos, 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or_else(bad)?;
    if v > CONTAINER_VERSION {
        return Err(Msg::key("err.replay.newer"));
    }
    let codec = take(b, &mut pos, 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or_else(bad)?;
    let n = take_u32(b, &mut pos).ok_or_else(bad)? as usize;
    let meta: Meta =
        serde_json::from_slice(take(b, &mut pos, n).ok_or_else(bad)?).map_err(|_| bad())?;
    let n = take_u32(b, &mut pos).ok_or_else(bad)? as usize;
    let snapshot = take(b, &mut pos, n).ok_or_else(bad)?.to_vec();
    let crc = crc32(&[&b[..pos]]);
    if take_u32(b, &mut pos) != Some(crc) {
        return Err(bad());
    }
    let mut p = Parsed {
        meta,
        codec,
        snapshot,
        events: vec![],
        count: 0,
        summary: None,
        damaged: false,
    };
    loop {
        let start = pos;
        if start == b.len() {
            break;
        }
        // From here on, stopping early means the rest is damaged.
        p.damaged = true;
        let Some(len) = take_u32(b, &mut pos) else {
            break;
        };
        if len == TRAILER {
            let summary = (|| {
                let n = take_u32(b, &mut pos)? as usize;
                let json = take(b, &mut pos, n)?;
                let count = take_u32(b, &mut pos)?;
                (take(b, &mut pos, 4)? == END).then_some(())?;
                let crc = crc32(&[&b[start..pos]]);
                (take_u32(b, &mut pos)? == crc && count == p.count).then_some(())?;
                serde_json::from_slice(json).ok()
            })();
            p.damaged = summary.is_none() || pos != b.len();
            p.summary = summary;
            break;
        }
        let Some(flag) = take(b, &mut pos, 1).map(|s| s[0]) else {
            break;
        };
        let (Some(count), Some(crc)) = (take_u32(b, &mut pos), take_u32(b, &mut pos)) else {
            break;
        };
        let Some(payload) = take(b, &mut pos, len as usize) else {
            break;
        };
        if crc32(&[&[flag], &count.to_le_bytes(), payload]) != crc {
            break;
        }
        let Some(total) = p.count.checked_add(count) else {
            break;
        };
        let room = max.saturating_sub(p.events.len());
        match flag {
            FLAG_RAW if payload.len() <= room => p.events.extend_from_slice(payload),
            FLAG_ZLIB => {
                match miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(payload, room) {
                    Ok(d) => p.events.extend(d),
                    Err(_) => break,
                }
            }
            _ => break,
        }
        p.count = total;
        p.damaged = false;
    }
    Ok(p)
}

/// The fight a record holds, tracked to its end.
fn replay(p: &Parsed) -> Result<Fights, Msg> {
    readable(p)?;
    Ok(record::replay(
        &p.snapshot,
        &p.events,
        p.meta.id,
        p.meta.idle,
    )?)
}

/// Whether this version reads `p`'s events.
fn readable(p: &Parsed) -> Result<(), Msg> {
    match p.codec {
        CODEC_VERSION => Ok(()),
        c if c > CODEC_VERSION => Err(Msg::key("err.replay.newer")),
        _ => Err(Msg::key("err.replay.older")),
    }
}

fn summary_of(fights: &Fights, e: &mmk_meter::Fight) -> FightSummary {
    let mut s = view::summary(fights, e);
    s.current = false;
    s
}

/// A fight in which no player (nor their pets, companions or allies) hit anything, only others hit them: it would
/// list as a row of nothing, so it is not saved.
fn empty(s: &FightSummary) -> bool {
    s.hits == 0
}

fn file_name(start: f64, id: u32) -> String {
    format!("{}_{id}.{EXT}", start as u64)
}

/// A fight being recorded: its events so far, also appended to its `.part` file (by the writing thread: see
/// [`Job::Append`]).
struct LiveRecord {
    meta: Meta,
    snapshot: Vec<u8>,
    events: Vec<u8>,
    count: u32,
    part: PathBuf,
    /// Events not yet handed on for the `.part` file: from this byte, this many.
    unwritten: usize,
    unwritten_count: u32,
    last_block: Instant,
}

impl LiveRecord {
    /// The events not handed on yet, as a block to append to the `.part` file; none if there are none.
    fn take_block(&mut self) -> Option<Job> {
        if self.unwritten_count == 0 {
            return None;
        }
        let b = block(&self.events[self.unwritten..], self.unwritten_count, false);
        self.unwritten = self.events.len();
        self.unwritten_count = 0;
        self.last_block = Instant::now();
        Some(Job::Append {
            part: self.part.clone(),
            block: b,
        })
    }
}

/// What recording produced, ready to be written (see [`History::pending`]).
pub struct Pending(Vec<Step>);

enum Step {
    Open {
        meta: Meta,
        snapshot: Vec<u8>,
    },
    Events(Out),
    Close {
        id: u32,
        summary: Option<FightSummary>,
    },
    Discard {
        id: u32,
    },
}

/// Scope is for the open history only. Never persist it or send an account key.
#[derive(Clone, Serialize)]
pub struct HistoryRow {
    pub scope: String,
    #[serde(flatten)]
    pub summary: FightSummary,
}

#[derive(Clone, Copy, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct FightKey {
    pub id: u32,
    pub start: f64,
}

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DeleteReport {
    pub removed: Vec<u32>,
    pub failed: Vec<u32>,
    pub index_saved: bool,
}

enum Removal {
    Confirmed(Vec<FightKey>),
    Expired(f64),
    Discard(Vec<u32>),
}

/// Work for the writing thread, done in order. All of a fight's file work goes through it, so what is recorded is
/// taken under `live` and reaches the disk after, with nothing locked (E21), in the order it was taken.
enum Job {
    /// Start a fight's `.part` file with its header; it stays open for [`Job::Append`].
    Open {
        part: PathBuf,
        header: Vec<u8>,
    },
    /// Append a block of events to a `.part` file opened before (none if it could not be: logged then).
    Append {
        part: PathBuf,
        block: Vec<u8>,
    },
    /// Close a `.part` file and remove it: the fight is not kept.
    Drop {
        part: PathBuf,
    },
    /// Write a fight's file; then close and remove its `.part` file, if given.
    Write {
        meta: Meta,
        snapshot: Vec<u8>,
        events: Vec<u8>,
        count: u32,
        summary: FightSummary,
        part: Option<PathBuf>,
    },
    /// Give our own character in a saved fight the name learned after it (see `Fights::take_named`).
    Name {
        id: u32,
        name: String,
        job: Option<u32>,
    },
    Remove(Removal, mpsc::Sender<DeleteReport>),
    /// Tell when everything before is done.
    Barrier(mpsc::Sender<()>),
}

pub struct History {
    pub scope: String,
    retry_index: AtomicBool,
    dir: PathBuf,
    /// The service its fights are of (`Meta::region`).
    region: String,
    saved: Lock<Vec<Saved>>,
    keep_days: AtomicU32,
    /// The fight read last: a fight's view and its per-skill timeline are asked for one after the other.
    last: Lock<Option<(u32, Arc<Fight>)>>,
    /// Fights deleted or discarded this run. Locked after `saved`.
    deleted: Lock<HashSet<u32>>,
    /// Fights being recorded, by id.
    live: Lock<HashMap<u32, LiveRecord>>,
    jobs: Lock<mpsc::Sender<Job>>,
    /// Writes `index.json`, with no lock held while the disk is written: its content is taken under `saved`.
    index: crate::fs::Writer,
}

impl History {
    pub fn open(dir: PathBuf, keep_days: u32, region: &str, found: &crate::fs::Found) -> Arc<Self> {
        let (current, imported) = migrate::directory(&dir);
        // One that does not read is set aside and logged; the fights it listed are found again from their files below.
        let index = crate::fs::load_json::<Vec<Saved>>("history index", &dir.join(INDEX), found);
        let mut saved = index.or_default();
        let before = saved.len();
        saved.retain(|s| {
            s.codec == CODEC_VERSION && current.contains(&s.file) && !imported.contains_key(&s.file)
        });
        let mut found = saved.len() < before || !imported.is_empty();
        saved.extend(imported.into_values());
        // Files the index does not list (it was lost, or MMK ended before writing it): from their trailers.
        let listed: HashSet<String> = saved.iter().map(|s| s.file.clone()).collect();
        for name in current.difference(&listed) {
            let path = dir.join(name);
            match crate::fs::read_file(&path)
                .map_err(Msg::text)
                .and_then(|b| parse(&b).map(|p| (p, b.len())))
            {
                Ok((p, _)) if p.codec != CODEC_VERSION => continue,
                Ok((p, bytes)) => {
                    let summary = p.summary.clone().or_else(|| {
                        replay(&p)
                            .ok()
                            .filter(|e| !e.current.is_empty())
                            .map(|e| summary_of(&e, &e.current))
                    });
                    if let Some(summary) = summary {
                        saved.push(Saved {
                            file: name.clone(),
                            summary,
                            codec: p.codec,
                            rules: p.meta.rules,
                            events: p.count,
                            bytes: bytes as u64,
                        });
                        found = true;
                    }
                }
                Err(e) => crate::log::warn(format_args!("history: {name}: {e}")),
            }
        }
        saved.sort_by(|a, b| a.summary.start.total_cmp(&b.summary.start));
        let (tx, rx) = mpsc::channel();
        let h = Arc::new(Self {
            scope: crate::tracking::generation().to_string(),
            retry_index: AtomicBool::new(false),
            index: crate::fs::Writer::new(dir.join(INDEX)),
            dir,
            region: region.into(),
            saved: Lock::new(saved),
            keep_days: AtomicU32::new(keep_days.max(1)),
            last: Lock::new(None),
            deleted: Lock::default(),
            live: Lock::default(),
            jobs: Lock::new(tx),
        });
        {
            let h = Arc::downgrade(&h);
            std::thread::Builder::new()
                .name("mmk-history".into())
                .spawn(move || {
                    // The `.part` files being written, open.
                    let mut parts = HashMap::new();
                    for job in rx {
                        let Some(h) = h.upgrade() else { break };
                        h.run(job, &mut parts);
                    }
                })
                .expect("spawn history thread");
        }
        h.recover();
        if found {
            let taken = h.take_index(&h.saved.lock());
            h.keep_index(taken);
        }
        h.prune();
        // No writes from this run can be pending before open returns. The first new
        // fight may reuse a number freed by startup pruning (see next_id).
        h.deleted.lock().clear();
        if h.saved.lock().iter().any(|s| s.rules != RULES_VERSION) {
            let h = h.clone();
            std::thread::spawn(move || h.recount());
        }
        h
    }

    /// Finish the fights MMK was recording when it last ended without closing them.
    fn recover(&self) {
        for part in files_with(&self.dir, &format!(".{PART}")) {
            let bytes = match crate::fs::read_file(&part) {
                Ok(bytes) => bytes,
                Err(e) => {
                    crate::log::warn(format_args!("history: {}: {e}", part.display()));
                    continue;
                }
            };
            // A different codec belongs to import, even if its last write was interrupted.
            if bytes.get(6..8) != Some(CODEC_VERSION.to_le_bytes().as_slice()) {
                continue;
            }
            let p = match parse(&bytes) {
                Ok(p) => p,
                Err(e) => {
                    crate::fs::set_aside(&part, "history", &e);
                    continue;
                }
            };
            match replay(&p) {
                Ok(e) if !e.current.is_empty() => {
                    // A checkpoint of this fight may already exist. Never replace an unimported
                    // record or a different fight when finishing an interrupted current recording.
                    let dest = self.dir.join(file_name(p.meta.start, p.meta.id));
                    if e.current.id != p.meta.id
                        || self.path(p.meta.id).is_some_and(|other| other != dest)
                        || (dest.exists()
                            && !self.parsed(p.meta.id).is_some_and(|old| p.continues(&old)))
                    {
                        crate::log::warn(format_args!(
                            "history: keeping conflicting {}",
                            part.file_name().unwrap().to_string_lossy()
                        ));
                        continue;
                    }
                    let summary = summary_of(&e, &e.current);
                    crate::log::info(format_args!(
                        "history: finished fight {} from {} events left over",
                        p.meta.id, p.count
                    ));
                    self.run(
                        Job::Write {
                            meta: p.meta,
                            snapshot: p.snapshot,
                            events: p.events,
                            count: p.count,
                            summary,
                            part: Some(part),
                        },
                        &mut HashMap::new(),
                    );
                }
                Ok(_) => {
                    crate::fs::remove("history", &part, false);
                }
                Err(e) => {
                    crate::fs::set_aside(&part, "history", &e);
                }
            }
        }
    }

    /// Work out the summaries of fights saved by other rules again. One that does not read is left as it was, logged.
    fn recount(&self) {
        let old: Vec<(u32, String)> = self
            .saved
            .lock()
            .iter()
            .filter(|s| s.rules != RULES_VERSION)
            .map(|s| (s.summary.id, s.file.clone()))
            .collect();
        let mut done = 0;
        for (id, file) in old {
            // Read only: a fight that does not read stays as it is (logged), and keeps its summary.
            let path = self.dir.join(&file);
            let Some(b) = crate::fs::read("history", &path) else {
                continue;
            };
            let e = match parse(&b).and_then(|p| replay(&p)) {
                Ok(e) => e,
                Err(e) => {
                    crate::log::warn(format_args!(
                        "history: {}: not worked out again by the current rules: {e}",
                        path.display()
                    ));
                    continue;
                }
            };
            let summary = summary_of(&e, &e.current);
            let mut saved = self.saved.lock();
            if let Some(s) = saved
                .iter_mut()
                .find(|s| s.summary.id == id && s.file == file)
            {
                s.summary = summary;
                s.rules = RULES_VERSION;
                done += 1;
            }
        }
        if done > 0 {
            *self.last.lock() = None;
            let taken = self.take_index(&self.saved.lock());
            self.keep_index(taken);
            crate::log::info(format_args!(
                "history: worked out {done} fights again by the current rules"
            ));
        }
    }

    /// First id for this run's fights, after the saved ones.
    pub fn next_id(&self) -> u32 {
        self.saved
            .lock()
            .iter()
            .map(|s| s.summary.id)
            .max()
            .map_or(1, |m| m + 1)
    }

    /// The saved fights' list, held (tests: a history busy, as while it writes or drops fights).
    #[cfg(test)]
    pub fn hold(&self) -> impl Sized + '_ {
        self.saved.lock()
    }

    pub fn set_keep_days(&self, days: u32) -> DeleteReport {
        self.keep_days.store(days.max(1), Ordering::Relaxed);
        self.prune()
    }

    fn send(&self, job: Job) {
        if self.jobs.lock().send(job).is_err() {
            crate::log::error(format_args!(
                "history: the writer has stopped; a save is dropped"
            ));
            #[cfg(test)]
            panic!("history: the writer has stopped");
        }
    }

    fn send_some(&self, job: Option<Job>) {
        if let Some(job) = job {
            self.send(job);
        }
    }

    /// Wait until every save asked for so far is written.
    pub fn wait(&self) {
        let (tx, rx) = mpsc::channel();
        self.send(Job::Barrier(tx));
        if let Err(e) = rx.recv_timeout(Duration::from_secs(30)) {
            crate::log::error(format_args!(
                "history: saves not written after waiting: {e}"
            ));
            #[cfg(test)]
            panic!("history: saves not written after waiting: {e}");
        }
    }

    /// What recording produced (`Fights::take_records`), with what it needs of `fights` (which has the
    /// fights it names): taken while the tracker is locked, written by [`History::record`] after.
    pub fn pending(outs: Vec<Out>, fights: &Fights, source: &Source) -> Pending {
        let steps = outs
            .into_iter()
            .map(|o| match o {
                Out::Open {
                    id,
                    start,
                    snapshot,
                } => Step::Open {
                    meta: Meta {
                        source: source.clone(),
                        app: env!("CARGO_PKG_VERSION").into(),
                        rules: RULES_VERSION,
                        id,
                        start,
                        zone: fights.get(id).and_then(|e| e.zone),
                        idle: fights.idle,
                        record_fields: fights.record_fields,
                        anonymized: false,
                        region: String::new(),
                    },
                    snapshot,
                },
                Out::Close { id } => Step::Close {
                    id,
                    summary: fights.get(id).map(|e| summary_of(fights, e)),
                },
                Out::Discard { id } => Step::Discard { id },
                o => Step::Events(o),
            })
            .collect();
        Pending(steps)
    }

    /// Hand what recording produced (see [`History::pending`]) on to be written.
    pub fn record(&self, p: Pending) {
        let mut discarded = vec![];
        let mut live = self.live.lock();
        for step in p.0 {
            match step {
                Step::Open { mut meta, snapshot } => {
                    meta.region.clone_from(&self.region);
                    let part = self
                        .dir
                        .join(format!("{}_{}.{PART}", meta.start as u64, meta.id));
                    self.send(Job::Open {
                        part: part.clone(),
                        header: header(&meta, CODEC_VERSION, &snapshot),
                    });
                    live.insert(
                        meta.id,
                        LiveRecord {
                            meta,
                            snapshot,
                            events: vec![],
                            count: 0,
                            part,
                            unwritten: 0,
                            unwritten_count: 0,
                            last_block: Instant::now(),
                        },
                    );
                }
                Step::Events(Out::Events { id, bytes, count }) => {
                    if let Some(r) = live.get_mut(&id) {
                        r.events.extend_from_slice(&bytes);
                        r.count += count;
                        r.unwritten_count += count;
                        if r.unwritten_count >= BLOCK_EVENTS {
                            self.send_some(r.take_block());
                        }
                    }
                }
                Step::Events(_) => {}
                Step::Close { id, summary } => {
                    if let (Some(r), Some(s)) = (live.remove(&id), summary) {
                        self.finish(r, s);
                    }
                }
                Step::Discard { id } => {
                    if let Some(r) = live.remove(&id) {
                        self.send(Job::Drop { part: r.part });
                    }
                    discarded.push(id);
                }
            }
        }
        drop(live);
        if !discarded.is_empty() {
            // Also what `save_current` saved of them meanwhile, written or still to be.
            self.queue_removal(Removal::Discard(discarded));
        }
    }

    /// Hand on what is left of a fight no longer recorded: saved, unless there is nothing in it.
    fn finish(&self, mut r: LiveRecord, summary: FightSummary) {
        if empty(&summary) {
            self.send(Job::Drop { part: r.part });
            return;
        }
        // Written whole from `events`: what was not appended yet is in it.
        r.take_block();
        let LiveRecord {
            meta,
            snapshot,
            events,
            count,
            part,
            ..
        } = r;
        self.send(Job::Write {
            meta,
            snapshot,
            events,
            count,
            summary,
            part: Some(part),
        });
    }

    /// A fight is being recorded.
    pub fn recording(&self) -> bool {
        !self.live.lock().is_empty()
    }
    /// Append the events of fights in progress to their `.part` files, when due.
    pub fn tick(&self) {
        for r in self.live.lock().values_mut() {
            if r.unwritten_count > 0 && r.last_block.elapsed() >= BLOCK_EVERY {
                self.send_some(r.take_block());
            }
        }
    }

    /// The fight in progress, for [`History::save_current`]: taken while the tracker is locked.
    pub fn current(fights: &Fights) -> Option<(u32, FightSummary)> {
        let e = &fights.current;
        (!e.is_empty()).then(|| (e.id, summary_of(fights, e)))
    }

    /// Save the fight in progress (see [`History::current`]) as it is so far; it goes on being recorded.
    pub fn save_current(&self, current: Option<(u32, FightSummary)>) {
        let Some((id, summary)) = current.filter(|c| !empty(&c.1)) else {
            return;
        };
        let mut live = self.live.lock();
        if let Some(r) = live.get_mut(&id) {
            self.send_some(r.take_block());
            self.send(Job::Write {
                meta: r.meta.clone(),
                snapshot: r.snapshot.clone(),
                events: r.events.clone(),
                count: r.count,
                summary,
                part: None,
            });
        }
    }

    /// Name our own character in the saved fights given, from a later fight (`Fights::take_named`).
    pub fn name_self(&self, fights: Vec<(u32, String, Option<u32>)>) {
        for (id, name, job) in fights {
            self.send(Job::Name { id, name, job });
        }
    }

    /// Save the fights in progress and stop recording them (MMK is ending).
    pub fn finish_all(&self, fights: &Fights) {
        let mut live = self.live.lock();
        for (_, r) in live.drain() {
            match fights.get(r.meta.id).filter(|e| !e.is_empty()) {
                Some(e) => self.finish(r, summary_of(fights, e)),
                None => self.send(Job::Drop { part: r.part }),
            }
        }
    }

    /// Do `job`, on the writing thread (or before it starts: [`History::recover`]); `parts` holds the `.part` files
    /// open for appending.
    fn run(&self, job: Job, parts: &mut HashMap<PathBuf, File>) {
        match job {
            Job::Open { part, header } => {
                crate::fs::no_lock_held(&part);
                match std::fs::create_dir_all(&self.dir)
                    .and_then(|()| File::create(&part))
                    .and_then(|mut f| f.write_all(&header).map(|()| f))
                {
                    Ok(f) => {
                        parts.insert(part, f);
                    }
                    Err(e) => crate::log::warn(format_args!("history: {}: {e}", part.display())),
                }
            }
            Job::Append { part, block } => {
                crate::fs::no_lock_held(&part);
                if let Some(f) = parts.get_mut(&part) {
                    if let Err(e) = f.write_all(&block) {
                        crate::log::warn(format_args!("history: {}: {e}", part.display()));
                        // No more appended: the file ends with the last block written whole.
                        parts.remove(&part);
                    }
                }
            }
            Job::Drop { part } => {
                parts.remove(&part);
                crate::fs::remove("history", &part, false);
            }
            Job::Remove(removal, tx) => {
                let _ = tx.send(self.remove_where(removal));
            }
            Job::Barrier(tx) => {
                let _ = tx.send(());
            }
            Job::Name { id, name, job } => {
                if let Err(e) = self.name(id, &name, job) {
                    crate::log::warn(format_args!("history: fight {id}: {e}"));
                }
            }
            Job::Write {
                meta,
                snapshot,
                events,
                count,
                summary,
                part,
            } => {
                // Closed first: on Windows an open file is not removed.
                if let Some(p) = &part {
                    parts.remove(p);
                }
                if let Err(e) = self.write(&meta, &snapshot, &events, count, summary) {
                    crate::log::error(format_args!("saving fight: {e}"));
                    // The .part file stays, to be finished on the next start.
                    return;
                }
                if let Some(p) = part {
                    crate::fs::remove("history", &p, false);
                }
            }
        }
    }

    fn write(
        &self,
        meta: &Meta,
        snapshot: &[u8],
        events: &[u8],
        count: u32,
        summary: FightSummary,
    ) -> Result<(), Msg> {
        // The writer also runs removals, so a delayed save cannot recreate a deleted file.
        if self.deleted.lock().contains(&summary.id) {
            return Ok(());
        }
        // Only who takes part in the fight is kept (the `.part` file has everyone known when it started).
        let trimmed = record::trim(snapshot, events)
            .map_err(|e| crate::log::warn(format_args!("history: fight {}: {e}", meta.id)));
        let snapshot = trimmed.as_deref().unwrap_or(snapshot);
        let data = encode(meta, snapshot, events, count, &summary);
        let file = file_name(meta.start, meta.id);
        // `write_atomic` makes the folder.
        crate::fs::write_atomic(&self.dir.join(&file), &data).map_err(Msg::text)?;
        let mut saved = self.saved.lock();
        // A file it was saved in before, under another name: deleted once nothing is locked.
        let mut replaced = None;
        if let Some(i) = saved.iter().position(|s| s.summary.id == summary.id) {
            let old = saved.remove(i);
            if old.file != file {
                replaced = Some(self.dir.join(old.file));
            }
        }
        let mut last = self.last.lock();
        if last.as_ref().is_some_and(|(id, _)| *id == summary.id) {
            *last = None;
        }
        drop(last);
        saved.push(Saved {
            file,
            summary,
            codec: CODEC_VERSION,
            rules: meta.rules,
            events: count,
            bytes: data.len() as u64,
        });
        saved.sort_by(|a, b| a.summary.start.total_cmp(&b.summary.start));
        let taken = self.take_index(&saved);
        drop(saved);
        if let Some(old) = replaced {
            crate::fs::remove("history", &old, false);
        }
        // The record itself is durable. An index error must not leave a .part that
        // could be recovered after this fight was deleted.
        self.keep_index(taken);
        Ok(())
    }

    fn name(&self, id: u32, name: &str, job: Option<u32>) -> Result<(), Msg> {
        let Some(file) = self
            .saved
            .lock()
            .iter()
            .find(|s| s.summary.id == id)
            .map(|s| s.file.clone())
        else {
            return Ok(());
        };
        let p = parse(&crate::fs::read_file(self.dir.join(&file)).map_err(Msg::text)?)?;
        if readable(&p).is_err() || p.meta.anonymized {
            return Ok(());
        }
        let Some((snapshot, events)) = record::name_self(&p.snapshot, &p.events, name, job)? else {
            return Ok(());
        };
        let e = record::replay(&snapshot, &events, id, p.meta.idle)?;
        let summary = summary_of(&e, e.get(id).unwrap_or(&e.current));
        self.write(&p.meta, &snapshot, &events, p.count, summary)
    }

    /// The index's content and its place in the order of writes: taken with `saved` locked.
    fn take_index(&self, saved: &[Saved]) -> Result<(u64, Vec<u8>), Msg> {
        Ok((
            self.index.ticket(),
            serde_json::to_vec(&OnDisk(saved)).map_err(Msg::text)?,
        ))
    }

    /// Write what [`History::take_index`] took, with nothing locked; a failure is logged.
    fn keep_index(&self, taken: Result<(u64, Vec<u8>), Msg>) -> bool {
        let result = taken.and_then(|(n, b)| self.index.write(n, b).map_err(Msg::text));
        self.retry_index.store(result.is_err(), Ordering::Relaxed);
        if let Err(e) = result {
            crate::log::warn(format_args!("history: index: {e}"));
            return false;
        }
        true
    }

    pub fn index_saved(&self) -> bool {
        !self.retry_index.load(Ordering::Relaxed)
    }

    /// Called at first profile identification, after waiting for queued writes.
    /// A cancelled save can have a tombstone even if removal failed, so keep listed fights.
    pub fn forget_removed(&self, fights: &mut Fights) {
        let saved = self.saved.lock();
        let deleted = self.deleted.lock();
        let ids: Vec<_> = fights
            .done
            .iter()
            .map(|f| f.id)
            .filter(|id| deleted.contains(id) && !saved.iter().any(|s| s.summary.id == *id))
            .collect();
        fights.forget(&ids);
    }

    fn queue_removal(&self, removal: Removal) -> mpsc::Receiver<DeleteReport> {
        let (tx, rx) = mpsc::channel();
        self.send(Job::Remove(removal, tx));
        rx
    }

    /// Enqueue while the caller still owns the profile. Wait only after releasing it.
    pub fn delete_confirmed(&self, keys: Vec<FightKey>) -> mpsc::Receiver<DeleteReport> {
        self.queue_removal(Removal::Confirmed(keys))
    }

    fn prune(&self) -> DeleteReport {
        let cutoff = unix_now() - self.keep_days.load(Ordering::Relaxed) as f64 * 86_400.0;
        self.queue_removal(Removal::Expired(cutoff))
            .recv()
            .unwrap_or(DeleteReport {
                removed: vec![],
                failed: vec![],
                index_saved: false,
            })
    }

    /// Only the history writer removes files. Snapshot under the lock, do I/O unlocked, then
    /// publish just the successes. Reads and capture can continue while the disk is busy.
    fn remove_where(&self, removal: Removal) -> DeleteReport {
        let mut report = DeleteReport {
            removed: vec![],
            failed: vec![],
            index_saved: self.index_saved(),
        };
        let live = self.live.lock().keys().copied().collect::<HashSet<_>>();
        let mut files = vec![];
        let saved = self.saved.lock();
        match &removal {
            Removal::Confirmed(keys) => {
                let by_id: HashMap<_, _> = saved.iter().map(|s| (s.summary.id, s)).collect();
                let mut seen = HashSet::new();
                for key in keys {
                    if !seen.insert(key.id) {
                        continue;
                    }
                    if let Some(s) = by_id.get(&key.id)
                        && s.summary.start == key.start
                        && !s.summary.current
                        && !live.contains(&key.id)
                    {
                        files.push((key.id, self.dir.join(&s.file)));
                    } else {
                        report.failed.push(key.id);
                    }
                }
            }
            Removal::Expired(cutoff) => {
                for s in saved
                    .iter()
                    .filter(|s| s.summary.start < *cutoff && !live.contains(&s.summary.id))
                {
                    files.push((s.summary.id, self.dir.join(&s.file)));
                }
            }
            Removal::Discard(ids) => {
                // Discard also cancels a save that has not arrived yet.
                self.deleted.lock().extend(ids);
                for s in saved.iter().filter(|s| ids.contains(&s.summary.id)) {
                    files.push((s.summary.id, self.dir.join(&s.file)));
                }
            }
        }
        drop(saved);
        for (id, path) in files {
            // A pending recovery file can bring the fight back. Leave both for recovery.
            if matches!(path.with_extension(PART).try_exists(), Ok(false))
                && crate::fs::remove("history", &path, false)
            {
                report.removed.push(id);
            } else {
                report.failed.push(id);
            }
        }
        if !report.removed.is_empty() {
            let removed: HashSet<_> = report.removed.iter().copied().collect();
            let mut saved = self.saved.lock();
            saved.retain(|s| !removed.contains(&s.summary.id));
            self.deleted.lock().extend(&removed);
            let mut last = self.last.lock();
            if last.as_ref().is_some_and(|(id, _)| removed.contains(id)) {
                *last = None;
            }
        }
        if !report.removed.is_empty()
            || (!report.index_saved
                && matches!(removal, Removal::Confirmed(ref keys) if keys.is_empty()))
        {
            let taken = self.take_index(&self.saved.lock());
            report.index_saved = self.keep_index(taken);
        }
        report
    }

    pub fn rows(&self, live: Vec<FightSummary>) -> Vec<HistoryRow> {
        self.summaries(live)
            .into_iter()
            .map(|summary| HistoryRow {
                scope: self.scope.clone(),
                summary,
            })
            .collect()
    }

    /// Saved fights not among `live` (this run's), then `live`, oldest first.
    pub fn summaries(&self, live: Vec<FightSummary>) -> Vec<FightSummary> {
        let ids: HashSet<u32> = live.iter().map(|s| s.id).collect();
        let saved = self.saved.lock();
        let mut out: Vec<FightSummary> = saved
            .iter()
            .filter(|s| !ids.contains(&s.summary.id))
            .map(|s| s.summary.clone())
            .collect();
        out.extend(live);
        out.sort_by(|a, b| a.start.total_cmp(&b.start));
        out
    }

    /// Where a saved fight's file is.
    pub fn path(&self, id: u32) -> Option<PathBuf> {
        let file = self
            .saved
            .lock()
            .iter()
            .find(|s| s.summary.id == id)?
            .file
            .clone();
        Some(self.dir.join(file))
    }

    /// A saved fight's record, read.
    pub fn parsed(&self, id: u32) -> Option<Parsed> {
        let path = self.path(id)?;
        let p = parse(&crate::fs::read("history", &path)?)
            .map_err(|e| crate::log::warn(format_args!("history: {}: {e}", path.display())))
            .ok()?;
        if p.damaged {
            crate::log::warn(format_args!(
                "history: fight {id}: damaged part of the file left out"
            ));
        }
        Some(p)
    }

    fn read(&self, id: u32) -> Option<Arc<Fight>> {
        if let Some((_, f)) = self.last.lock().as_ref().filter(|(i, _)| *i == id) {
            return Some(f.clone());
        }
        let p = self.parsed(id)?;
        let mut e = replay(&p)
            .map_err(|err| crate::log::warn(format_args!("history: fight {id}: {err}")))
            .ok()?;
        let fight = Arc::new(Fight {
            view: view::meter_view(&e, &e.current, TICK, view::MAX_ACTORS),
            detail: view::timeline_detail(&e, &e.current, TICK),
            hits: e.current.hits.take().unwrap_or_default(),
        });
        // A slow read can finish after removal invalidated this cache.
        let saved = self.saved.lock();
        if !saved.iter().any(|s| s.summary.id == id) {
            return None;
        }
        *self.last.lock() = Some((id, fight.clone()));
        Some(fight)
    }

    /// A saved fight's view at `step` seconds per point.
    pub fn load(&self, id: u32, step: f64, chart: usize) -> Option<MeterView> {
        let mut v = view::restep(self.read(id)?.view.clone(), step);
        view::cap_timelines(&mut v, chart);
        Some(v)
    }

    /// A saved fight's per-skill timeline at `step` seconds per point.
    pub fn load_detail(
        &self,
        id: u32,
        step: f64,
        range: Option<[f64; 2]>,
    ) -> Option<TimelineDetail> {
        let cached = self.read(id)?;
        let mut d = view::restep_detail(cached.detail.clone(), step);
        d.select(&cached.hits, cached.view.start, cached.view.duration, range);
        Some(d)
    }

    /// Keep closed fights queryable while the writer is still saving them.
    pub fn release_saved_hits(&self, fights: &mut Fights) {
        for fight in &mut fights.done {
            if fight.hits.is_some() && self.path(fight.id).is_some() {
                fight.hits = None;
            }
        }
    }

    /// A saved fight's numbers as plain JSON.
    pub fn export(&self, id: u32) -> Option<Vec<u8>> {
        serde_json::to_vec(&OnDisk(&*self.read(id)?)).ok()
    }

    /// The folder the record files are in.
    pub fn dir(&self) -> &Path {
        &self.dir
    }
}

/// A fight in a record file, ready to be played: what it starts from and its events, and the settings it was
/// made with.
pub struct Playable {
    pub snapshot: Vec<u8>,
    pub events: Vec<u8>,
    pub id: u32,
    pub idle: f64,
}

/// Read the record file at `path` for playing it.
pub fn playable(path: &Path) -> Result<Playable, Msg> {
    let p = parse(&crate::fs::read_file(path).map_err(|e| format!("{}: {e}", path.display()))?)?;
    readable(&p)?;
    Ok(Playable {
        snapshot: p.snapshot,
        events: p.events,
        id: p.meta.id,
        idle: p.meta.idle,
    })
}

fn files_with(dir: &Path, suffix: &str) -> Vec<PathBuf> {
    let Some(rd) = crate::fs::read_dir("history", &dir) else {
        return vec![];
    };
    let mut v: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .is_some_and(|n| n.to_string_lossy().ends_with(suffix))
        })
        .collect();
    v.sort();
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tracker::Tracker;
    use mmk_proto::wire::{self, event::Kind};
    use std::sync::atomic::{AtomicU64, Ordering};

    /// What the core tells, made by hand (as it would tell it of messages with no flow).
    enum Msg {
        /// A player came into view.
        Player(u64, &'static str, Option<u32>),
        /// A hit with no skill told.
        Damage {
            src: u64,
            dst: u64,
            amount: u64,
        },
        Cast {
            src: u64,
            skill: u32,
        },
        /// Hit points told: the core makes nothing of them alone.
        Hp,
    }

    /// Microseconds as packet time.
    fn from_us(us: i64) -> f64 {
        us.div_euclid(1_000_000) as f64 + us.rem_euclid(1_000_000) as f64 / 1e6
    }

    fn fact(t: f64, m: &Msg) -> Option<wire::Event> {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let k = match *m {
            Msg::Player(id, name, job) => Kind::Actor(wire::Actor {
                t,
                id,
                kind: wire::ActorKind::Player as i32,
                name: Some(name.into()),
                job,
                ..Default::default()
            }),
            Msg::Damage { src, dst, amount } => Kind::Hit(wire::Hit {
                seq: SEQ.fetch_add(1, Ordering::Relaxed),
                t,
                src,
                dst,
                amount,
                ..Default::default()
            }),
            Msg::Cast { src, skill } => Kind::Cast(wire::Cast { t, src, skill }),
            Msg::Hp => return None,
        };
        Some(wire::Event { kind: Some(k) })
    }

    /// A folder for one test, removed when it is dropped.
    fn temp_dir() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    /// Packet time `us` microseconds from about now, as captured.
    fn t(us: i64) -> f64 {
        from_us((unix_now() as i64 - 600) * 1_000_000 + us)
    }

    fn dmg(src: u64, amount: u64) -> Msg {
        Msg::Damage {
            src,
            dst: 9,
            amount,
        }
    }

    /// Feeds messages as the engine does, handing what is recorded to `h`.
    fn feed(h: &History, tracker: &mut Tracker, msgs: &[(f64, Msg)]) {
        // As live and rebuild.rs: through tracker::apply.
        for (ts, m) in msgs {
            let b = wire::Events {
                t: *ts,
                events: fact(*ts, m).into_iter().collect(),
                decoded: None,
            };
            tracker.apply([b], &mut Default::default()).save(h);
        }
    }

    fn tracker(h: &History) -> Tracker {
        let mut tracker = Tracker::new(20.0);
        tracker.fights.number_from(h.next_id());
        tracker.fights.set_recording(true);
        tracker
    }

    fn files(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        v.sort();
        v
    }

    #[test]
    fn source_survives_save() {
        let tmp = temp_dir();
        let h = History::open(tmp.path().into(), 30, "tw", &crate::fs::Found::default());
        let mut tr = tracker(&h);
        tr.source = Source::new(
            &wire::CoreInfo {
                core_version: "3.0.0".into(),
                major: 3,
                minor: 0,
                ..Default::default()
            },
            wire::SourceInfo {
                protocol_version: Some("game-layout".into()),
                ..Default::default()
            },
        );
        let check = |meta: &Meta| {
            let v = serde_json::to_value(meta).unwrap();
            assert_eq!(v["coreVersion"], "3.0.0");
            assert_eq!(v["contractVersion"], "3.0");
            assert_eq!(v["protocolVersion"], "game-layout");
            assert!(v.get("clientVersion").unwrap().is_null());
        };
        feed(&h, &mut tr, &[(t(0), dmg(1, 10)), (t(500_000), dmg(1, 20))]);
        h.wait();
        let part = files_with(tmp.path(), ".mmkr.part").pop().unwrap();
        check(&parse(&std::fs::read(part).unwrap()).unwrap().meta);
        tr.source = Source::default();
        feed(&h, &mut tr, &[(t(60_000_000), dmg(1, 10))]);
        h.wait();
        check(&h.parsed(1).unwrap().meta);
        h.name_self(vec![(1, "player".into(), None)]);
        h.wait();
        let reopened = History::open(tmp.path().into(), 30, "tw", &crate::fs::Found::default());
        check(&reopened.parsed(1).unwrap().meta);
    }

    #[test]
    fn combat_ids_stay_numeric_in_records_index_and_exports_only() {
        let tmp = temp_dir();
        let dir = tmp.path();
        let h = History::open(dir.into(), 30, "tw", &crate::fs::Found::default());
        let mut tr = tracker(&h);
        let id = 1000000000000000004;
        feed(
            &h,
            &mut tr,
            &[
                (t(0), Msg::Player(id, "player", None)),
                (t(0), dmg(id, 10)),
                (t(500_000), dmg(id, 20)),
                (t(60_000_000), dmg(id, 5)),
            ],
        );
        h.wait();
        let record = std::fs::read(h.path(1).unwrap()).unwrap();
        let number = format!(r#""topActor":{id}"#);
        assert!(record.windows(number.len()).any(|w| w == number.as_bytes()));
        let index: serde_json::Value =
            serde_json::from_slice(&std::fs::read(dir.join(INDEX)).unwrap()).unwrap();
        assert_eq!(index[0]["summary"]["topActor"], id);
        let export: serde_json::Value = serde_json::from_slice(&h.export(1).unwrap()).unwrap();
        assert_eq!(export["view"]["actors"][0]["id"], id);
        assert_eq!(export["detail"]["actors"][0]["id"], id);
        let rows = serde_json::to_value(h.rows(vec![])).unwrap();
        assert_eq!(rows[0]["topActor"], id.to_string());
        let loaded = serde_json::to_value(h.load(1, 1., 6)).unwrap();
        assert_eq!(loaded["actors"][0]["id"], id.to_string());
    }

    #[test]
    fn saved_fights_come_back() {
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let h = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let mut tracker = tracker(&h);
        feed(
            &h,
            &mut tracker,
            &[
                (t(0), dmg(1, 10)),
                (t(500_000), dmg(1, 20)),
                (t(1_200_000), dmg(1, 30)),
                (t(60_000_000), dmg(1, 5)),
            ],
        );
        h.wait();
        let start = tracker.fights.done[0].start.unwrap() as u64;
        assert_eq!(h.saved.lock()[0].file, format!("{start}_1.mmkr"));
        assert!(
            !files(&dir)
                .iter()
                .any(|f| f.ends_with(".part") && f.contains("_1.")),
            "{:?}",
            files(&dir)
        );
        let live = view::meter_view(
            &tracker.fights,
            &tracker.fights.done[0],
            1.0,
            view::TIMELINE_ACTORS,
        );
        let again = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        assert_eq!(again.next_id(), 2);
        let list = again.summaries(vec![]);
        assert_eq!((list.len(), list[0].total, list[0].current), (1, 60, false));
        let v = again.load(1, 1.0, view::TIMELINE_ACTORS).unwrap();
        assert_eq!((v.step, v.timeline.clone()), (1.0, vec![30, 30]));
        // The same as live.
        assert_eq!(
            serde_json::to_value(&v).unwrap(),
            serde_json::to_value(&live).unwrap()
        );
        let d = again.load_detail(1, 1.0, None).unwrap();
        assert_eq!(
            d.actors[0].skills[0].points,
            vec![(0, 30, 2, 0), (1, 30, 1, 0)]
        );
        assert!(serde_json::from_slice::<serde_json::Value>(&again.export(1).unwrap()).unwrap()["detail"].is_object());
        // Saved again under another name (its start moved): the file of before goes.
        let old = dir.join(format!("{start}_1.mmkr"));
        let p = parse(&std::fs::read(&old).unwrap()).unwrap();
        let mut meta = p.meta.clone();
        meta.start += 1.0;
        let summary = again.summaries(vec![])[0].clone();
        again
            .write(&meta, &p.snapshot, &p.events, p.count, summary)
            .unwrap();
        assert!(!old.exists(), "{:?}", files(&dir));
        assert!(dir.join(file_name(meta.start, 1)).exists());
        assert_eq!(
            again
                .queue_removal(Removal::Discard(vec![1]))
                .recv()
                .unwrap()
                .removed,
            [1]
        );
        assert!(again.load(1, 1.0, view::TIMELINE_ACTORS).is_none());
        // The index says so too (not only the file being gone).
        let index: Vec<Saved> =
            serde_json::from_slice(&std::fs::read(dir.join(INDEX)).unwrap()).unwrap();
        assert!(index.is_empty());
        assert_eq!(
            History::open(dir.clone(), 30, "tw", &crate::fs::Found::default())
                .summaries(vec![])
                .len(),
            0
        );
    }

    #[test]
    fn a_fight_no_player_hit_in_is_not_saved() {
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let h = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let mut tracker = tracker(&h);
        let hit_on_us = || Msg::Damage {
            src: 9,
            dst: 1,
            amount: 10,
        };
        feed(
            &h,
            &mut tracker,
            &[
                (t(0), Msg::Player(1, "fighter", None)),
                (t(1), hit_on_us()),
                (t(2), hit_on_us()),
            ],
        );
        h.save_current(History::current(&tracker.fights));
        feed(
            &h,
            &mut tracker,
            &[
                (t(60_000_000), dmg(1, 5)),
                (t(61_000_000), dmg(1, 5)),
                (t(120_000_000), dmg(1, 5)),
            ],
        );
        h.wait();
        let list = h.summaries(vec![]);
        assert_eq!(
            list.iter().map(|s| s.id).collect::<Vec<_>>(),
            [2],
            "{:?}",
            files(&dir)
        );
        assert!(
            !files(&dir).iter().any(|f| f.contains("_1.")),
            "{:?}",
            files(&dir)
        );
    }

    #[test]
    fn a_fight_of_one_hit_is_not_saved() {
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let h = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let mut tracker = tracker(&h);
        feed(&h, &mut tracker, &[(t(0), dmg(1, 10))]);
        // Saved as it is so far (as when the app is asked to), then over with nothing more.
        h.save_current(History::current(&tracker.fights));
        h.wait();
        assert_eq!(h.summaries(vec![]).len(), 1);
        feed(
            &h,
            &mut tracker,
            &[
                (t(60_000_000), dmg(1, 5)),
                (t(61_000_000), dmg(1, 5)),
                (t(120_000_000), dmg(1, 5)),
            ],
        );
        h.wait();
        assert_eq!(
            h.summaries(vec![]).iter().map(|s| s.id).collect::<Vec<_>>(),
            [2],
            "{:?}",
            files(&dir)
        );
        assert!(
            !files(&dir).iter().any(|f| f.contains("_1.")),
            "{:?}",
            files(&dir)
        );
        assert!(tracker.fights.get(1).is_none());
    }

    #[test]
    fn saved_fights_keep_only_who_took_part() {
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let h = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let mut tracker = tracker(&h);
        let who = |id, name: &'static str| Msg::Player(id, name, None);
        feed(
            &h,
            &mut tracker,
            &[
                (t(0), who(1, "fighter")),
                (t(0), who(7, "passer-by")),
                (t(1), dmg(1, 10)),
            ],
        );
        h.tick();
        std::thread::sleep(BLOCK_EVERY);
        feed(&h, &mut tracker, &[(t(500_000), dmg(1, 20))]);
        h.tick();
        let part = files(&dir)
            .into_iter()
            .find(|f| f.ends_with(".mmkr.part"))
            .unwrap();
        let text = |b: &[u8]| String::from_utf8_lossy(b).into_owned();
        // While it goes on, from everyone known when it started.
        assert!(text(&std::fs::read(dir.join(&part)).unwrap()).contains("passer-by"));
        feed(&h, &mut tracker, &[(t(60_000_000), dmg(1, 5))]);
        h.wait();
        let saved = std::fs::read(h.path(1).unwrap()).unwrap();
        assert!(text(&saved).contains("fighter") && !text(&saved).contains("passer-by"));
        let v = h.load(1, 1.0, view::TIMELINE_ACTORS).unwrap();
        assert_eq!(
            (v.total, v.actors[0].name.as_deref()),
            (30, Some("fighter"))
        );
    }

    #[test]
    fn delayed_hit_keeps_the_last_health_and_rewinds_without_future_values() {
        let tmp = temp_dir();
        let h = History::open(tmp.path().into(), 30, "tw", &crate::fs::Found::default());
        let mut tr = tracker(&h);
        let start = t(0);
        feed(&h, &mut tr, &[(start, dmg(5, 20))]);
        for (ts, current) in [(start + 10., 80), (start + 10.0005, 0)] {
            tr.apply(
                [wire::Events {
                    t: ts,
                    events: vec![wire::Event {
                        kind: Some(Kind::TargetHealth(wire::TargetHealth {
                            t: ts,
                            target: 9,
                            current: Some(current),
                            ..Default::default()
                        })),
                    }],
                    decoded: None,
                }],
                &mut Default::default(),
            )
            .save(&h);
        }
        feed(&h, &mut tr, &[(start + 10., dmg(5, 80))]);
        tr.finish().save(&h);
        h.wait();
        let path = h.path(1).unwrap();
        let replay = crate::replay::Replays::default();
        let frame = replay.view(1, &path, 20., 1., 6).unwrap();
        assert_eq!((frame.view.hits, frame.view.duration), (2, 10.));
        assert_eq!(frame.view.health[0].current.as_deref(), Some("0"));
        let before = replay.view(1, &path, 10., 1., 6).unwrap();
        assert_eq!(before.view.health[0].current.as_deref(), Some("80"));
    }

    #[test]
    fn replay_includes_pet_owner_identified_after_the_last_hit() {
        let tmp = temp_dir();
        let h = History::open(tmp.path().into(), 30, "tw", &crate::fs::Found::default());
        let mut tr = tracker(&h);
        let start = t(0);
        feed(
            &h,
            &mut tr,
            &[(start, dmg(5, 20)), (start + 1., dmg(6, 10))],
        );
        tr.apply(
            [wire::Events {
                t: start + 5.,
                events: vec![wire::Event {
                    kind: Some(Kind::Actor(wire::Actor {
                        t: start + 5.,
                        id: 6,
                        kind: wire::ActorKind::Pet as i32,
                        pet: Some(30),
                        owner: Some(5),
                        ..Default::default()
                    })),
                }],
                decoded: None,
            }],
            &mut Default::default(),
        )
        .save(&h);
        tr.finish().save(&h);
        h.wait();
        let path = h.path(1).unwrap();
        let replay = crate::replay::Replays::default();
        let frame = replay.view(1, &path, 100., 1., 6).unwrap();
        assert_eq!(
            (frame.end, frame.view.duration, frame.view.total),
            (5., 1., 30)
        );
        let pet = |view: &MeterView| view.actors.iter().find(|a| a.id == 6).and_then(|a| a.pet);
        assert_eq!(pet(&frame.view), Some((30, 5)));
        let earlier = replay.view(1, &path, 2., 1., 6).unwrap();
        assert_eq!(pet(&earlier.view), None);
        assert_eq!(earlier.view.total, 30);
    }

    #[test]
    fn replay_includes_a_monster_identified_after_its_last_hit() {
        let tmp = temp_dir();
        let h = History::open(tmp.path().into(), 30, "tw", &crate::fs::Found::default());
        let mut tr = tracker(&h);
        let start = t(0);
        feed(
            &h,
            &mut tr,
            &[(start, dmg(5, 20)), (start + 1., dmg(5, 10))],
        );
        let event = |k| wire::Event { kind: Some(k) };
        tr.apply(
            [wire::Events {
                t: start + 5.,
                events: vec![
                    event(Kind::TargetHealth(wire::TargetHealth {
                        t: start + 2.,
                        target: 9,
                        current: Some(80),
                        ..Default::default()
                    })),
                    event(Kind::Actor(wire::Actor {
                        t: start + 5.,
                        id: 9,
                        npc: Some(51),
                        ..Default::default()
                    })),
                ],
                decoded: None,
            }],
            &mut Default::default(),
        )
        .save(&h);
        tr.finish().save(&h);
        h.wait();
        let path = h.path(1).unwrap();
        let replay = crate::replay::Replays::default();
        let frame = replay.view(1, &path, 100., 1., 6).unwrap();
        assert_eq!(frame.end, 5.);
        assert_eq!(frame.view.health[0].kind, Some(51));
        assert_eq!(
            replay.detail(1, &path, 3., 1., None).unwrap().health[0].kind,
            None
        );
    }

    #[test]
    fn replay_health_stops_at_cursor() {
        let tmp = temp_dir();
        let open = || History::open(tmp.path().into(), 30, "tw", &crate::fs::Found::default());
        let h = open();
        let mut tr = tracker(&h);
        let start = t(0);
        let health = |sec: i64, current| {
            let ts = start + sec as f64;
            wire::Events {
                t: ts,
                events: vec![wire::Event {
                    kind: Some(Kind::TargetHealth(wire::TargetHealth {
                        t: ts,
                        target: 9,
                        current: Some(current),
                        maximum: Some(100),
                        unreadable: false,
                    })),
                }],
                decoded: None,
            }
        };
        tr.apply([health(-1, 100)], &mut Default::default())
            .save(&h);
        for sec in [0, 10, 20, 30] {
            feed(&h, &mut tr, &[(start + sec as f64, dmg(5, 300))]);
            if sec == 10 {
                tr.apply([health(10, 80), health(12, 90)], &mut Default::default())
                    .save(&h);
            }
        }
        tr.apply([health(32, 0)], &mut Default::default()).save(&h);
        let live = view::meter_view(&tr.fights, &tr.fights.current, 1., 6);
        assert_eq!((live.duration, live.dps), (30., 40.));
        tr.finish().save(&h);
        h.wait();
        drop(h);
        let h = open();
        check_health_replay(&h, &live);
    }

    fn check_health_replay(h: &History, live: &MeterView) {
        let id = live.id;
        let view = h.load(id, 1., 6).unwrap();
        let detail = h.load_detail(id, 1., None).unwrap();
        assert_eq!(view.duration, 30.);
        assert_eq!((view.hits, view.total, view.dps), (4, 1200, 40.));
        assert_eq!((view.actors[0].id, view.actors[0].total), (5, 1200));
        assert_eq!(
            serde_json::to_value(&view).unwrap(),
            serde_json::to_value(live).unwrap()
        );
        assert_eq!(
            detail
                .health
                .iter()
                .map(|h| (h.t, h.current.as_deref()))
                .collect::<Vec<_>>(),
            [
                (-1., Some("100")),
                (10., Some("80")),
                (12., Some("90")),
                (32., Some("0"))
            ]
        );
        let path = h.path(id).unwrap();
        let replay = crate::replay::Replays::default();
        for (at, value, count) in [(31., "90", 3), (32., "0", 4), (31., "90", 3)] {
            let frame = replay.view(id, &path, at, 1., 6).unwrap();
            let d = replay.detail(id, &path, at, 1., None).unwrap();
            assert_eq!((frame.end, frame.view.duration), (32., 30.));
            assert_eq!(
                (frame.view.hits, frame.view.total, frame.view.dps),
                (4, 1200, 40.)
            );
            assert_eq!(frame.view.health[0].current.as_deref(), Some(value));
            assert_eq!(d.health.len(), count);
            assert_eq!(d.health.last().unwrap().current.as_deref(), Some(value));
        }
    }

    #[test]
    // shortcut-ok(C10): the paired DLL and capture are local integration inputs.
    #[ignore] // shortcut-ok(C13): run explicitly with the isolated rebuild, outside the portable suite.
    fn controlled_combat_matches_rebuild() {
        use crate::mmk_core::{Core, EndFeed};
        let input = |key| PathBuf::from(std::env::var_os(key).unwrap());
        let paths = vec![input("MMK_TEST_COMBAT")];
        // SAFETY: the caller provides the paired, trusted local build.
        let dec = unsafe { Core::load(&input("MMK_CORE_DLL")) }.unwrap();
        let source = crate::pcap::preflight(&paths, 16000, |p| dec.check_source(Some(p))).unwrap();
        let rx = Tracker::connect(&dec, false).unwrap();
        let mut files = crate::pcap::Files::new(paths).unwrap();
        let mut tr = Tracker::new(20.);
        let mut news = crate::tracker::News::default();
        tr.fights.number_from(1);
        while let Some((ts, bytes, start)) = files.next_packet().unwrap() {
            dec.feed(ts, bytes, start, 16000).unwrap();
            tr.apply(rx.try_iter(), &mut news);
        }
        dec.end_feed().unwrap();
        tr.apply(rx.try_iter(), &mut news);
        Tracker::disconnect(&dec);
        let live = view::meter_view(&tr.fights, &tr.fights.current, 1., 6);
        let h = History::open(
            input("MMK_TEST_RECORDS"),
            100_000,
            "tw",
            &crate::fs::Found::default(),
        );
        assert_eq!(
            h.parsed(1).unwrap().meta.source.protocol_version,
            source.protocol_version
        );
        check_health_replay(&h, &live);
    }

    #[test]
    fn saved_fights_play_again_for_each_viewer() {
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let h = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let mut tracker = tracker(&h);
        tracker.fights.keep_hits();
        // After its last hit, the fight goes on being recorded (waiting to be over) with nothing new to show
        // but a skill use: hits on us are not shown.
        let hp = |_hp: u64| Msg::Hp;
        let late = (t(3_000_000), Msg::Cast { src: 1, skill: 7 });
        let on_us = (
            t(4_000_000),
            Msg::Damage {
                src: 9,
                dst: 1,
                amount: 50,
            },
        );
        let me = (t(0), Msg::Player(1, "a", None));
        feed(
            &h,
            &mut tracker,
            &[
                me,
                (t(0), dmg(1, 10)),
                (t(500_000), dmg(1, 20)),
                (t(1_200_000), dmg(1, 30)),
                late,
                on_us,
                (t(5_000_000), hp(100)),
                (t(20_000_000), hp(90)),
                (t(60_000_000), dmg(1, 5)),
            ],
        );
        h.wait();
        let live_id = tracker.fights.current.id;
        let path = h.path(1).unwrap();
        let range = Some([0.2, 1.1]);
        let live =
            view::analysis_detail(&tracker.fights, tracker.fights.get(1).unwrap(), 1., range);
        assert_eq!(live.selection.as_ref().unwrap().best, Some((0.2, 20)));
        h.release_saved_hits(&mut tracker.fights);
        assert!(tracker.fights.get(1).unwrap().hits.is_none());
        assert!(tracker.fights.current.hits.is_some());
        let selected = h.load_detail(1, 1., range).unwrap();
        assert_eq!(
            serde_json::to_value(&live.selection).unwrap(),
            serde_json::to_value(&selected.selection).unwrap()
        );
        let replay = crate::replay::Replays::default();
        let cursor = |t| {
            replay
                .detail(1, &path, t, 1., range)
                .unwrap()
                .selection
                .unwrap()
                .best
        };
        assert_eq!(cursor(1.2), Some((0.2, 20)));
        assert_eq!(cursor(0.1), None);
        assert_eq!(cursor(0.6), Some((0.2, 20)));
        // Its hits, the skill use and the hit on us; the hit points told say nothing of their own.
        assert_eq!(
            record::decode(&playable(&path).unwrap().events)
                .unwrap()
                .len(),
            5
        );
        let r = crate::replay::Replays::default();
        let total = |at: f64| r.view(1, &path, at, 1.0, view::TIMELINE_ACTORS).unwrap();
        let f = total(0.0);
        assert_eq!((f.view.id, f.view.total, f.at), (1, 10, 0.0));
        assert!((f.end - 1.2).abs() < 1e-3, "{}", f.end);
        // Two viewers, each at its own time, going forward and back.
        assert_eq!(total(0.6).view.total, 30);
        assert_eq!(total(0.1).view.total, 10);
        assert_eq!(total(0.7).view.total, 30);
        assert_eq!(total(0.2).view.total, 10);
        let end = total(5.0);
        assert_eq!((end.view.total, end.at), (60, end.end));
        // Asked for past its end, shown at its end, as the time it gives back says.
        let past = total(1e9);
        assert_eq!(past.at, past.end);
        assert_eq!(
            serde_json::to_value(&past.view).unwrap(),
            serde_json::to_value(&end.view).unwrap()
        );
        assert!(past.view.actors[0].casts.is_empty());
        // At its end, the same as the saved fight but for the skill use after its last hit.
        let mut saved = h.load(1, 1.0, view::TIMELINE_ACTORS).unwrap();
        assert_eq!(saved.actors[0].casts.len(), 1);
        saved.actors[0].casts.clear();
        assert_eq!(
            serde_json::to_value(&end.view).unwrap(),
            serde_json::to_value(saved).unwrap()
        );
        let d = r.detail(1, &path, 5.0, 1.0, None).unwrap();
        assert_eq!(
            serde_json::to_value(&d).unwrap(),
            serde_json::to_value(h.load_detail(1, 1.0, None).unwrap()).unwrap()
        );
        assert_eq!(
            r.detail(1, &path, 0.0, 1.0, None).unwrap().actors[0].skills[0].points,
            vec![(0, 10, 1, 0)]
        );
        // What is tracked live is left as it was.
        assert_eq!(tracker.fights.current.id, live_id);
        r.forget(&dir, &[1]);
        assert!(r.view(9, &dir.join("none.mmkr"), 0.0, 1.0, 6).is_err());
    }

    #[test]
    fn delete_report_startup_prune_allows_a_new_fight_with_the_same_number() {
        let tmp = temp_dir();
        let open = || History::open(tmp.path().into(), 7, "tw", &Default::default());
        let old = open();
        let mut tr = tracker(&old);
        let start = t(0) - 10. * 86_400.;
        feed(
            &old,
            &mut tr,
            &[(start, dmg(1, 10)), (start + 1., dmg(1, 20))],
        );
        tr.finish().save(&old);
        old.wait();
        let expired = old.path(1).unwrap();
        drop(old);
        let current = open();
        assert!(!expired.exists());
        assert_eq!(current.next_id(), 1);
        let mut tr = tracker(&current);
        let now = t(0);
        feed(
            &current,
            &mut tr,
            &[(now, dmg(1, 30)), (now + 1., dmg(1, 40))],
        );
        tr.finish().save(&current);
        current.wait();
        assert!(current.path(1).is_some_and(|p| p.is_file()));
        drop(current);
        let reopened = open();
        let rows = reopened.summaries(vec![]);
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].id, rows[0].start, rows[0].total), (1, now, 70));
    }

    #[test]
    fn delete_report_waits_for_saves_and_only_forgets_removed_files() {
        let tmp = temp_dir();
        let h = History::open(tmp.path().into(), 30, "tw", &Default::default());
        let mut tr = tracker(&h);
        tr.fights.number_from(102);
        let start = t(0);
        feed(
            &h,
            &mut tr,
            &[(start, dmg(1, 10)), (start + 1., dmg(1, 20))],
        );
        tr.finish().save(&h);
        h.wait();
        let first = FightKey { id: 102, start };
        let mut second = FightKey {
            id: 123,
            start: start + 2.,
        };
        tr.fights.number_from(123);
        feed(
            &h,
            &mut tr,
            &[(second.start, dmg(1, 5)), (second.start + 1., dmg(1, 8))],
        );
        tr.finish().save(&h);
        h.wait();
        let path = h.path(123).unwrap();
        assert!(h.load(123, 1., 1).is_some());
        let backup = path.with_extension("backup");
        std::fs::rename(&path, &backup).unwrap();
        std::fs::create_dir(&path).unwrap();
        let report = h.delete_confirmed(vec![first, second]).recv().unwrap();
        assert_eq!(report.removed, [102]);
        assert_eq!(report.failed, [123]);
        assert!(report.index_saved);
        assert!(h.load(123, 1., 1).is_some());
        assert!(h.path(102).is_none());
        let indexed: Vec<Saved> =
            serde_json::from_slice(&std::fs::read(tmp.path().join(INDEX)).unwrap()).unwrap();
        assert_eq!(indexed.len(), 1);
        assert_eq!(indexed[0].summary.id, 123);
        std::fs::remove_dir(&path).unwrap();
        std::fs::rename(backup, &path).unwrap();
        second.start += 1.;
        assert_eq!(
            h.delete_confirmed(vec![second]).recv().unwrap().failed,
            [123]
        );
        assert!(path.is_file());
        second.start -= 1.;
        assert_eq!(
            h.delete_confirmed(vec![second]).recv().unwrap().removed,
            [123]
        );
        assert!(!path.exists());
        assert!(h.load(123, 1., 1).is_none());
    }

    #[test]
    fn delete_report_queued_write_and_index_only_retry() {
        let tmp = temp_dir();
        let h = History::open(tmp.path().into(), 30, "tw", &Default::default());
        let mut tr = tracker(&h);
        let start = t(0);
        feed(
            &h,
            &mut tr,
            &[(start, dmg(1, 10)), (start + 1., dmg(1, 20))],
        );
        // Hold publication until the deletion has definitely joined the queue.
        let busy = h.hold();
        tr.finish().save(&h);
        let deleting = h.delete_confirmed(vec![FightKey { id: 1, start }]);
        assert!(matches!(
            deleting.try_recv(),
            Err(mpsc::TryRecvError::Empty)
        ));
        drop(busy);
        let report = deleting.recv().unwrap();
        assert_eq!(report.removed, [1]);
        assert!(h.path(1).is_none());
        let stale = start - 10. * 86400.;
        feed(
            &h,
            &mut tr,
            &[(stale, dmg(1, 10)), (stale + 1., dmg(1, 20))],
        );
        tr.finish().save(&h);
        h.wait();
        let index = tmp.path().join(INDEX);
        std::fs::remove_file(&index).unwrap();
        std::fs::create_dir(&index).unwrap();
        let report = h.set_keep_days(7);
        assert_eq!(report.removed, [2]);
        assert!(!report.index_saved);
        assert!(h.summaries(vec![]).is_empty());
        std::fs::remove_dir(&index).unwrap();
        let retry = h.delete_confirmed(vec![]).recv().unwrap();
        assert!(retry.index_saved && retry.removed.is_empty() && retry.failed.is_empty());
        assert_eq!(std::fs::read(&index).unwrap(), b"[]");
    }

    #[test]
    fn delete_report_index_failure_during_queued_save_cannot_restore_a_deleted_fight() {
        let tmp = temp_dir();
        let h = History::open(tmp.path().into(), 30, "tw", &Default::default());
        let mut tr = tracker(&h);
        let index = tmp.path().join(INDEX);
        std::fs::create_dir(&index).unwrap();
        let start = t(0);
        feed(
            &h,
            &mut tr,
            &[(start, dmg(1, 10)), (start + 1., dmg(1, 20))],
        );
        tr.finish().save(&h);
        let report = h
            .delete_confirmed(vec![FightKey { id: 1, start }])
            .recv()
            .unwrap();
        assert_eq!(report.removed, [1]);
        assert!(!report.index_saved);
        assert!(files_with(tmp.path(), ".mmkr.part").is_empty());
        std::fs::remove_dir(&index).unwrap();
        assert!(h.delete_confirmed(vec![]).recv().unwrap().index_saved);
        drop(h);
        let reopened = History::open(tmp.path().into(), 30, "tw", &Default::default());
        assert!(reopened.summaries(vec![]).is_empty());
    }

    #[test]
    fn a_fight_deleted_while_being_saved_stays_deleted() {
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let h = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let mut tracker = tracker(&h);
        // Deleted before its save, still on its way, gets there (as when it is written after).
        feed(&h, &mut tracker, &[(t(0), dmg(1, 10)), (t(1), dmg(1, 10))]);
        assert!(
            h.queue_removal(Removal::Discard(vec![1]))
                .recv()
                .unwrap()
                .removed
                .is_empty()
        );
        feed(&h, &mut tracker, &[(t(60_000_000), dmg(1, 10))]);
        h.wait();
        assert!(h.summaries(vec![]).is_empty());
        drop(h);
        assert!(
            History::open(dir.clone(), 30, "tw", &crate::fs::Found::default())
                .summaries(vec![])
                .iter()
                .all(|s| s.id != 1)
        );
        assert!(!files(&dir).iter().any(|f| f.ends_with("_1.mmkr")));
    }

    /// What a record file is made of, around its metadata and summary: a change of it (or of `Meta` or `FightSummary`)
    /// fails here, to be looked at. A changed layout needs a new `CONTAINER_VERSION`; a field more or less in the
    /// metadata or the summary does not (the bytes below are set to the new ones).
    #[test]
    fn a_change_of_the_file_layout_needs_a_new_container_version() {
        let meta = Meta {
            source: Source::default(),
            app: "1".into(),
            rules: 2,
            id: 3,
            start: 4.0,
            zone: Some(5),
            idle: 6.0,
            record_fields: true,
            anonymized: false,
            region: "tw".into(),
        };
        let summary = FightSummary {
            id: 3,
            start: 4.0,
            duration: 7.0,
            total: 8,
            hits: 9,
            actors: 1,
            zone: Some(5),
            top_actor: None,
            top_name: None,
            player: None,
            current: false,
        };
        let mut b = header(&meta, CODEC_VERSION, b"ss");
        b.extend(block(b"ee", 1, false));
        b.extend(trailer(&summary, 1));
        let hex: String = b.iter().map(|x| format!("{x:02x}")).collect();
        assert_eq!(
            (CONTAINER_VERSION, hex.as_str()),
            (1, LAYOUT),
            "see this test's doc"
        );
        let p = parse(&b).unwrap();
        assert_eq!(
            (
                p.snapshot.as_slice(),
                p.events.as_slice(),
                p.count,
                p.damaged
            ),
            (&b"ss"[..], &b"ee"[..], 1, false)
        );
    }
    const LAYOUT: &str = concat!(
        "4d4d4b5201000400c7000000", // MMKR, container 1, codec 4, metadata length
        "7b22636f726556657273696f6e223a6e756c6c2c22636f6e747261637456657273696f6e223a6e756c6c2c2270726f74",
        "6f636f6c56657273696f6e223a6e756c6c2c22636c69656e7456657273696f6e223a6e756c6c2c22617070223a223122",
        "2c2272756c6573223a322c226964223a332c227374617274223a342e302c227a6f6e65223a352c2269646c65223a362e",
        "302c227265636f72644669656c6473223a747275652c22616e6f6e796d697a6564223a66616c73652c22726567696f6e",
        "223a227477227d",
        "020000007373",               // snapshot length, snapshot
        "d906b92c",                   // header CRC
        "020000000001000000ee066273", // block: length, flag (raw), count, CRC
        "6565",                       // events
        "ffffffff87000000",           // trailer: marker, summary length
        "7b226964223a332c227374617274223a342e302c226475726174696f6e223a372e302c22746f74616c223a382c226869", // summary JSON
        "7473223a392c226163746f7273223a312c227a6f6e65223a352c22746f704163746f72223a6e756c6c2c22746f704e61",
        "6d65223a6e756c6c2c22706c61796572223a6e756c6c2c2263757272656e74223a66616c73657d",
        "010000004d4d4b45e3d90107", // count, MMKE, trailer CRC
    );

    #[test]
    fn files_made_to_unpack_without_end_are_cut_short() {
        let meta = Meta {
            source: Source::default(),
            app: String::new(),
            rules: RULES_VERSION,
            id: 1,
            start: 0.0,
            zone: None,
            idle: 20.0,
            record_fields: false,
            anonymized: false,
            region: "tw".into(),
        };
        let head = header(&meta, CODEC_VERSION, &[]);
        // A small block that unpacks to far more than allowed.
        let mut b = head.clone();
        b.extend(block(&[1; 4096], 1, false));
        b.extend(block(&vec![0; 1 << 20], 1, true));
        let p = parse_within(&b, 64 << 10).unwrap();
        assert_eq!((p.events.len(), p.count, p.damaged), (4096, 1, true));
        // Counts that add up past what a number holds.
        let mut b = head.clone();
        b.extend(block(&[1], u32::MAX, false));
        b.extend(block(&[1], 2, false));
        let p = parse(&b).unwrap();
        assert_eq!((p.count, p.damaged), (u32::MAX, true));
        // Ending where a block would start is not damage.
        let mut b = head;
        b.extend(block(&[1], 1, false));
        assert!(!parse(&b).unwrap().damaged);
    }

    #[test]
    fn a_fight_cut_off_is_finished_on_the_next_start() {
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let h = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let mut tracker = tracker(&h);
        let mut msgs = vec![];
        for i in 0..(BLOCK_EVENTS as i64 * 2 + 10) {
            msgs.push((t(i * 10_000), dmg(1 + (i as u64 % 3), 1 + i as u64)));
        }
        feed(&h, &mut tracker, &msgs);
        h.tick();
        // The writing thread appends the blocks.
        h.wait();
        // Ended without closing the fight: two whole blocks, then a third cut short and junk.
        let part = dir.join(
            files(&dir)
                .into_iter()
                .find(|f| f.ends_with(".mmkr.part"))
                .unwrap(),
        );
        drop(h);
        let whole = std::fs::read(&part).unwrap();
        let p = parse(&whole).unwrap();
        assert_eq!(p.count, BLOCK_EVENTS * 2, "two blocks");
        let mut cut = whole.clone();
        cut.extend(block(&[1, 2, 3, 4, 5, 6, 7, 8], 2, false));
        let n = cut.len();
        cut.truncate(n - 3);
        std::fs::write(&part, &cut).unwrap();
        let again = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        again.wait();
        assert!(!part.exists());
        let list = again.summaries(vec![]);
        assert_eq!(list.len(), 1);
        // As far as the blocks went.
        let want: u64 = (0..BLOCK_EVENTS as u64 * 2).map(|i| 1 + i).sum();
        assert_eq!(list[0].total, want);
        assert_eq!(again.next_id(), 2);
        // A damaged block in the middle: what comes before it.
        let mut bad = whole.clone();
        let at = bad.len() - 10;
        bad[at] ^= 0xff;
        std::fs::write(&part, &bad).unwrap();
        let p = parse(&bad).unwrap();
        assert_eq!(p.count, BLOCK_EVENTS);
        // A damaged magic number in our own codec is set aside.
        let mut bad = whole;
        bad[0] ^= 0xff;
        std::fs::write(&part, &bad).unwrap();
        drop(again);
        let again = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        again.wait();
        assert!(part.with_extension("part.bad").exists());
    }

    #[test]
    fn the_index_is_made_again_from_the_files() {
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let h = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let mut tracker = tracker(&h);
        feed(
            &h,
            &mut tracker,
            &[
                (t(0), dmg(1, 4)),
                (t(1), dmg(1, 6)),
                (t(60_000_000), dmg(1, 2)),
                (t(60_000_001), dmg(1, 3)),
                (t(120_000_000), dmg(2, 7)),
            ],
        );
        h.wait();
        assert_eq!(h.summaries(vec![]).len(), 2);
        drop(h);
        std::fs::remove_file(dir.join(INDEX)).unwrap();
        // Old files are not read, nor removed.
        std::fs::write(dir.join("1_99.json.zlib"), b"old").unwrap();
        let again = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let list = again.summaries(vec![]);
        // (The third was still going, with nothing written to its .part file yet.)
        assert_eq!(
            list.iter().map(|s| (s.id, s.total)).collect::<Vec<_>>(),
            [(1, 10), (2, 5)]
        );
        assert!(dir.join(INDEX).exists() && dir.join("1_99.json.zlib").exists());
        // Saved by other rules: worked out again.
        drop(again);
        let mut index: Vec<Saved> =
            serde_json::from_slice(&std::fs::read(dir.join(INDEX)).unwrap()).unwrap();
        index[0].rules = 0;
        index[0].summary.total = 1;
        std::fs::write(dir.join(INDEX), serde_json::to_vec(&index).unwrap()).unwrap();
        let again = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let index = current_index(&dir);
        assert_eq!(again.summaries(vec![])[0].total, 10);
        assert_eq!(
            (index[0].rules, index[0].summary.total),
            (RULES_VERSION, 10)
        );
    }

    // A current recording from a previous build can have a background recount in flight.
    fn current_index(dir: &Path) -> Vec<Saved> {
        for _ in 0..200 {
            let index: Vec<Saved> =
                serde_json::from_slice(&crate::fs::read_file(dir.join(INDEX)).unwrap()).unwrap();
            if index.iter().all(|s| s.rules == RULES_VERSION) {
                return index;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("index still uses the old rules");
    }

    #[test]
    fn checksums() {
        assert_eq!(crc32(&[b"123456789"]), 0xCBF4_3926);
        assert_eq!(crc32(&[b"1234", b"56789"]), 0xCBF4_3926);
    }

    /// When `path` was last written: `ago` before now.
    fn written_ago(path: &Path, ago: Duration) {
        let when = std::time::SystemTime::now() - ago;
        #[cfg(not(windows))]
        let f = std::fs::File::open(path);
        // A folder opens only with the flag for one; its times are set with the right to write attributes.
        #[cfg(windows)]
        let f = {
            use std::os::windows::fs::OpenOptionsExt;
            std::fs::OpenOptions::new()
                .access_mode(0x100) // FILE_WRITE_ATTRIBUTES
                .custom_flags(0x0200_0000) // FILE_FLAG_BACKUP_SEMANTICS
                .open(path)
        };
        f.unwrap().set_modified(when).unwrap();
    }

    const DAY: Duration = Duration::from_secs(86_400);

    fn old_fight(id: u32, start: f64, version: Option<&str>, count: u32) -> (Vec<u8>, Saved) {
        use mmk_proto::Message;
        let meta = Meta {
            source: Source {
                protocol_version: version.map(str::to_owned),
                ..Default::default()
            },
            app: "previous".into(),
            rules: 17,
            id,
            start,
            zone: Some(50),
            idle: 20.0,
            record_fields: true,
            anonymized: true,
            region: "tw".into(),
        };
        let snapshot = fact(start, &Msg::Player(5, "A", None))
            .unwrap()
            .encode_length_delimited_to_vec();
        let events = fact(start, &dmg(5, 20))
            .unwrap()
            .encode_length_delimited_to_vec();
        let f = record::replay(&snapshot, &events, id, meta.idle).unwrap();
        let summary = summary_of(&f, &f.current);
        let mut data = header(&meta, 3, &snapshot);
        data.extend(block(&events, count, false));
        data.extend(trailer(&summary, count));
        let saved = Saved {
            file: file_name(start, id),
            summary,
            codec: 3,
            rules: meta.rules,
            events: count,
            bytes: data.len() as u64,
        };
        (data, saved)
    }

    #[test]
    fn migration_replaces_index_once() {
        let tmp = temp_dir();
        let dir = tmp.path();
        let backup = dir.join("migration-backup");
        std::fs::create_dir(&backup).unwrap();
        let (original, row) = old_fight(7, 1_800_000_000., None, 1);
        let file = dir.join(&row.file);
        std::fs::write(&file, &original).unwrap();
        // Interrupted after making the backup.
        std::fs::write(backup.join(&row.file), &original).unwrap();
        let index = serde_json::to_vec(&[row]).unwrap();
        std::fs::write(dir.join(INDEX), &index).unwrap();
        let (mut part, row) = old_fight(8, 1_700_000_000., Some("explicit"), 1);
        part.truncate(part.len() - trailer(&row.summary, 1).len());
        part.extend_from_slice(&[5, 0, 0]);
        std::fs::write(dir.join("cut.mmkr.part"), &part).unwrap();
        let open = || History::open(dir.to_owned(), 5000, "tw", &crate::fs::Found::default());
        let h = open();
        h.wait();
        assert_eq!(h.summaries(vec![]).len(), 2);
        let p = h.parsed(7).unwrap();
        assert_eq!(p.codec, 4);
        let mut expected = parse(&original).unwrap();
        expected.meta.source.protocol_version = Some("pre-2026-12-16".into());
        assert_eq!(p.meta, expected.meta);
        assert_eq!(p.snapshot, expected.snapshot);
        assert_eq!(p.events, expected.events);
        assert_eq!(p.summary.unwrap().total, 20);
        let changed = std::fs::read(&file).unwrap();
        let json: serde_json::Value = serde_json::from_slice(
            &changed[12..12 + u32::from_le_bytes(changed[8..12].try_into().unwrap()) as usize],
        )
        .unwrap();
        assert_eq!(json["protocolVersion"], "pre-2026-12-16");
        for k in ["coreVersion", "contractVersion", "clientVersion"] {
            assert_eq!(json.get(k), Some(&serde_json::Value::Null));
        }
        let p = h.parsed(8).unwrap();
        assert_eq!(p.meta.source.protocol_version.as_deref(), Some("explicit"));
        assert_eq!(p.count, 1);
        assert!(!dir.join("cut.mmkr.part").exists());
        assert_eq!(std::fs::read(backup.join("cut.mmkr.part")).unwrap(), part);
        assert_eq!(h.path(8).unwrap(), dir.join(file_name(p.meta.start, 8)));
        drop(h);
        // Interrupted after replacement and before committing the index.
        std::fs::write(dir.join(INDEX), index).unwrap();
        std::fs::write(dir.join("cut.mmkr.part"), &part).unwrap();
        written_ago(&file, 2 * DAY);
        let modified = file.metadata().unwrap().modified().unwrap();
        let h = open();
        h.wait();
        assert_eq!(h.summaries(vec![]).len(), 2);
        assert!(h.load(7, 1., 6).is_some());
        assert_eq!(file.metadata().unwrap().modified().unwrap(), modified);
        assert_eq!(std::fs::read(&file).unwrap(), changed);
        assert!(!dir.join("cut.mmkr.part").exists());
        assert_eq!(files(&backup).len(), 2);
    }

    #[test]
    fn migration_protects_sources() {
        let tmp = temp_dir();
        let dir = tmp.path();
        let backup = dir.join("migration-backup");
        std::fs::create_dir(&backup).unwrap();
        let start = t(-3 * 86_400_000_000);
        let (valid, row) = old_fight(9, start, None, 1);
        let mut bad_crc = valid.clone();
        *bad_crc.last_mut().unwrap() ^= 1;
        let (wrong_count, _) = old_fight(10, start, None, 2);
        let end = valid.len() - trailer(&row.summary, 1).len();
        let final_name = file_name(start, 9);
        let parsed = parse(&wrong_count).unwrap();
        let mut interrupted = header(&parsed.meta, CODEC_VERSION, &parsed.snapshot);
        interrupted.extend(block(&parsed.events, 1, false));
        let failed = file_name(start, parsed.meta.id);
        let sources = [
            ("empty.mmkr.part", &[][..]),
            ("crc.mmkr", &bad_crc),
            ("no-trailer.mmkr", &valid[..end]),
            ("conflict.mmkr", &valid),
            (failed.as_str(), &wrong_count),
            ("current.mmkr.part", &interrupted),
            ("other.mmkr.part", &valid[..end]),
            (final_name.as_str(), b"another fight"),
        ];
        for (name, bytes) in sources {
            std::fs::write(dir.join(name), bytes).unwrap();
        }
        std::fs::write(backup.join("conflict.mmkr"), b"different").unwrap();
        std::fs::write(dir.join("expired.mmkr"), &valid).unwrap();
        crate::log::take_logged();
        let h = History::open(dir.to_owned(), 1, "tw", &crate::fs::Found::default());
        h.wait();
        let logs = crate::log::take_logged().join("\n");
        assert!(logs.contains("empty.mmkr.part"));
        assert!(!logs.contains(dir.to_string_lossy().as_ref()));
        assert!(h.summaries(vec![]).is_empty());
        assert!(!dir.join("expired.mmkr").exists());
        assert_eq!(std::fs::read(backup.join("expired.mmkr")).unwrap(), valid);
        assert_eq!(
            std::fs::read(backup.join("conflict.mmkr")).unwrap(),
            b"different"
        );
        for (name, bytes) in sources {
            assert_eq!(std::fs::read(dir.join(name)).unwrap(), bytes);
        }
    }

    fn same_v2(mut old: &[u8], new: &[u8]) -> bool {
        use mmk_proto::Message;
        // Look up the old tag directly, independently of the importer's message types.
        fn old_skill(mut event: &[u8], field: u32) -> u32 {
            use prost::encoding::{decode_key, decode_varint, skip_field};
            decode_key(&mut event).unwrap();
            let len = prost::decode_length_delimiter(&mut event).unwrap();
            let mut hit = &event[..len];
            while !hit.is_empty() {
                let (tag, ty) = decode_key(&mut hit).unwrap();
                if tag == field {
                    return decode_varint(&mut hit).unwrap().try_into().unwrap();
                }
                skip_field(ty, tag, &mut hit, Default::default()).unwrap();
            }
            0
        }
        for mut now in record::decode(new).unwrap() {
            if old.is_empty() {
                return false;
            }
            let len = prost::decode_length_delimiter(&mut old).unwrap();
            let (event, rest) = old.split_at(len);
            old = rest;
            let before = wire::Event::decode(event).unwrap();
            let source = match &mut now.kind {
                Some(Kind::Hit(h)) => Some((5, h.source.take())),
                Some(Kind::HitCorrected(c)) => Some((2, c.source.take())),
                _ => None,
            };
            if let Some((tag, source)) = source
                && old_skill(event, tag) != mmk_meter::skill_of(source.as_ref())
            {
                return false;
            }
            if before != now {
                return false;
            }
        }
        old.is_empty()
    }

    #[test]
    fn migration_comparison_checks_old_sources() {
        let old = [6, 42, 4, 8, 7, 40, 9, 6, 50, 4, 8, 7, 16, 1];
        let new = record::import_v2(&old).unwrap();
        assert!(same_v2(&old, &new));
        assert!(!same_v2(&old, &record::import_v2(&old[..7]).unwrap()));
        for i in [6, 13] {
            let mut wrong = old;
            wrong[i] = 3;
            assert!(!same_v2(&wrong, &new));
        }
    }

    #[test]
    // shortcut-ok(C10): requires local, isolated copies separated by profile and a current control.
    #[ignore] // shortcut-ok(C13): run explicitly with MMK_TEST_RECORDS outside the portable suite.
    fn migration_corpus() {
        use std::fs::{copy, read};

        fn snapshot(dir: &Path) -> Vec<(PathBuf, std::time::SystemTime, Vec<u8>)> {
            [dir.to_owned(), dir.join("migration-backup")]
                .into_iter()
                .filter(|d| d.is_dir())
                .flat_map(|d| files(&d).into_iter().map(move |name| d.join(name)))
                .filter(|f| f.is_file())
                .map(|f| {
                    let time = f.metadata().unwrap().modified().unwrap();
                    let bytes = read(&f).unwrap();
                    (f, time, bytes)
                })
                .collect()
        }

        let root =
            PathBuf::from(std::env::var_os("MMK_TEST_RECORDS").expect("isolated samples required"));
        let mut dirs = vec![root.join("reference")];
        for profile in files(&root) {
            for sub in ["fights.pre-rebuild-1211", "fights"] {
                let d = root.join(&profile).join(sub);
                if d.is_dir() {
                    dirs.push(d);
                }
            }
        }
        let mut totals = [(0, 0u64); 5];
        let (mut partials, mut empty) = (vec![], 0);
        for source in dirs {
            let tmp = temp_dir();
            let dir = tmp.path();
            let names: Vec<_> = files(&source)
                .into_iter()
                .filter(|n| n.ends_with(".mmkr") || n.ends_with(".mmkr.part"))
                .collect();
            assert!(!names.is_empty());
            for name in &names {
                copy(source.join(name), dir.join(name)).unwrap();
            }
            if source.join(INDEX).is_file() {
                copy(source.join(INDEX), dir.join(INDEX)).unwrap();
            }
            let open =
                || History::open(dir.to_owned(), 100_000, "tw", &crate::fs::Found::default());
            let start = Instant::now();
            let h = open();
            h.wait();
            let index = current_index(dir);
            let list = h.summaries(vec![]);
            eprintln!(
                "{} inputs, {} indexed in {:?}",
                names.len(),
                index.len(),
                start.elapsed()
            );
            assert_eq!(index.len(), list.len());
            let mut count = 0;
            let mut backups = 0;
            let mut control = None;
            for name in names {
                let original = read(source.join(&name)).unwrap();
                if original.is_empty() {
                    assert!(read(dir.join(&name)).unwrap().is_empty());
                    empty += 1;
                    continue;
                }
                let mut before = parse(&original).unwrap();
                let id = before.meta.id;
                let path = h.path(id).expect("missing imported fight");
                if name.ends_with(".part") {
                    assert_eq!(path, dir.join(file_name(before.meta.start, id)));
                    assert!(!dir.join(&name).exists());
                    partials.push(before.count);
                } else {
                    assert_eq!(path, dir.join(&name));
                    assert!(!before.damaged && before.summary.is_some());
                    let total = &mut totals[before.codec as usize];
                    total.0 += 1;
                    total.1 += u64::from(before.count);
                }
                if before.codec != CODEC_VERSION {
                    backups += 1;
                    assert!(read(dir.join("migration-backup").join(&name)).unwrap() == original);
                    before
                        .meta
                        .source
                        .protocol_version
                        .get_or_insert_with(|| "pre-2026-12-16".into());
                } else {
                    assert!(read(&path).unwrap() == original);
                    control = Some(h.load(id, 1., 6).unwrap());
                }
                let p = h.parsed(id).unwrap();
                assert_eq!((p.codec, p.count, p.damaged), (4, before.count, false));
                assert!(p.meta == before.meta);
                if before.codec == 2 {
                    assert!(same_v2(&before.snapshot, &p.snapshot));
                    assert!(same_v2(&before.events, &p.events));
                } else {
                    assert!(p.snapshot == before.snapshot && p.events == before.events);
                }
                let file = playable(&path).unwrap();
                assert_eq!(
                    record::decode(&file.events).unwrap().len(),
                    p.count as usize
                );
                let f = record::replay(&file.snapshot, &file.events, file.id, file.idle).unwrap();
                let actual = summary_of(&f, &f.current);
                let row = index.iter().find(|s| s.summary.id == id).unwrap();
                assert_eq!(dir.join(&row.file), path);
                assert_eq!(
                    (row.codec, row.rules, row.events, row.bytes),
                    (4, RULES_VERSION, p.count, path.metadata().unwrap().len())
                );
                for s in [
                    &row.summary,
                    list.iter().find(|s| s.id == id).unwrap(),
                    p.summary.as_ref().unwrap(),
                ] {
                    assert_eq!(
                        (s.id, s.hits, s.total),
                        (actual.id, actual.hits, actual.total)
                    );
                }
                count += 1;
            }
            assert_eq!(count, list.len());
            assert_eq!(
                files_with(&dir.join("migration-backup"), ".mmkr").len()
                    + files_with(&dir.join("migration-backup"), ".mmkr.part").len(),
                backups
            );
            drop(h);
            let state = snapshot(dir);
            let start = Instant::now();
            let h = open();
            h.wait();
            assert_eq!(h.summaries(vec![]).len(), count);
            eprintln!("{count} fights reopened in {:?}", start.elapsed());
            if let Some(live) = control {
                check_health_replay(&h, &live);
            }
            assert!(snapshot(dir) == state, "unexpected write on reopen");
        }
        eprintln!(
            "codec 2 {:?}, codec 3 {:?}, current {:?}, partials {partials:?}, empty {empty}",
            totals[2], totals[3], totals[4]
        );
        assert_eq!(totals[2], (293, 2_398_613));
        assert_eq!(totals[3], (537, 1_533_255));
        assert_eq!(totals[4].0, 1);
        assert_eq!(partials, [31]);
        assert_eq!(empty, 2);
    }

    #[test]
    fn migration_keeps_an_original_that_would_replay_as_two_fights() {
        use mmk_proto::Message;
        let tmp = temp_dir();
        let (bytes, mut row) = old_fight(7, t(0), None, 1);
        let mut p = parse(&bytes).unwrap();
        fact(p.meta.start + p.meta.idle + 1., &dmg(5, 2))
            .unwrap()
            .encode_length_delimited(&mut p.events)
            .unwrap();
        row.summary.hits += 1;
        row.summary.total += 2;
        let mut original = header(&p.meta, 3, &p.snapshot);
        original.extend(block(&p.events, 2, false));
        original.extend(trailer(&row.summary, 2));
        let path = tmp.path().join(row.file);
        std::fs::write(&path, &original).unwrap();
        let h = History::open(tmp.path().to_owned(), 30, "tw", &Default::default());
        h.wait();
        assert!(h.summaries(vec![]).is_empty());
        assert!(std::fs::read(path).unwrap() == original);
    }

    #[test]
    fn migration_recovery_checks_the_checkpoint_snapshot() {
        use mmk_proto::Message;
        let tmp = temp_dir();
        let dir = tmp.path();
        let start = t(0);
        let (bytes, row) = old_fight(12, start, None, 1);
        let p = parse(&bytes).unwrap();
        let path = dir.join(row.file);
        let saved = encode(&p.meta, &p.snapshot, &p.events, 1, &row.summary);
        std::fs::write(&path, &saved).unwrap();
        let part = path.with_extension(PART);
        for player in [5, 88] {
            let mut snapshot = if player == 5 {
                vec![]
            } else {
                p.snapshot.clone()
            };
            fact(start, &Msg::Player(player, "B", None))
                .unwrap()
                .encode_length_delimited(&mut snapshot)
                .unwrap();
            let mut data = header(&p.meta, CODEC_VERSION, &snapshot);
            data.extend(block(&p.events, 1, false));
            std::fs::write(&part, &data).unwrap();
            let h = History::open(dir.to_owned(), 30, "tw", &Default::default());
            h.wait();
            // Another participant name conflicts. An extra bystander is just a trimmed checkpoint.
            if player == 5 {
                assert!(part.exists());
                assert!(std::fs::read(&path).unwrap() == saved);
            } else {
                assert!(!part.exists());
                assert_eq!(h.parsed(12).unwrap().snapshot, p.snapshot);
            }
        }
    }

    #[test]
    fn other_codecs_are_left_for_import() {
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let meta = Meta {
            source: Source::default(),
            app: String::new(),
            rules: RULES_VERSION,
            id: 1,
            start: 0.0,
            zone: None,
            idle: 20.0,
            record_fields: false,
            anonymized: false,
            region: "tw".into(),
        };
        let other = header(&meta, CODEC_VERSION - 1, &[]);
        let ours = header(&meta, CODEC_VERSION, &[]);
        for (name, data, ago) in [
            ("other-old.mmkr", &other, 3 * DAY),
            ("other-new.mmkr", &other, Duration::ZERO),
            ("other.mmkr.part", &other, 3 * DAY),
            ("ours-old.mmkr", &ours, 3 * DAY),
        ] {
            std::fs::write(dir.join(name), data).unwrap();
            written_ago(&dir.join(name), ago);
        }
        std::fs::write(dir.join("cut.mmkr.part"), &other[..9]).unwrap();
        crate::log::take_logged();
        let h = History::open(dir.clone(), 1, "tw", &crate::fs::Found::default());
        h.wait();
        drop(h);
        let left: Vec<String> = files(&dir)
            .into_iter()
            .filter(|f| f.ends_with(".mmkr"))
            .collect();
        assert_eq!(left, ["other-new.mmkr", "other-old.mmkr", "ours-old.mmkr"]);
        assert_eq!(
            std::fs::read(dir.join("cut.mmkr.part")).unwrap(),
            &other[..9]
        );
        assert_eq!(std::fs::read(dir.join("other.mmkr.part")).unwrap(), other);
    }

    #[test]
    fn listed_records_of_another_codec_are_preserved_but_not_played() {
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let h = History::open(dir.clone(), 1, "tw", &crate::fs::Found::default());
        let mut tracker = tracker(&h);
        feed(
            &h,
            &mut tracker,
            &[
                (t(0), dmg(1, 4)),
                (t(1), dmg(1, 6)),
                (t(60_000_000), dmg(1, 2)),
                (t(60_000_001), dmg(1, 3)),
                (t(120_000_000), dmg(2, 7)),
            ],
        );
        h.wait();
        drop(h);
        let mut index: Vec<Saved> =
            serde_json::from_slice(&std::fs::read(dir.join(INDEX)).unwrap()).unwrap();
        let ours: Vec<String> = index.iter().map(|s| s.file.clone()).collect();
        assert_eq!(ours.len(), 2);
        for f in &ours {
            written_ago(&dir.join(f), 3 * DAY);
        }
        let meta = Meta {
            source: Source::default(),
            app: String::new(),
            rules: RULES_VERSION,
            id: 1,
            start: 0.0,
            zone: None,
            idle: 20.0,
            record_fields: false,
            anonymized: false,
            region: "tw".into(),
        };
        let other = header(&meta, CODEC_VERSION - 1, &[]);
        for (name, ago) in [
            ("other-old-1.mmkr", 3 * DAY),
            ("other-old-2.mmkr", 3 * DAY),
            ("other-new.mmkr", Duration::ZERO),
        ] {
            std::fs::write(dir.join(name), &other).unwrap();
            written_ago(&dir.join(name), ago);
            index.push(Saved {
                file: name.into(),
                codec: CODEC_VERSION - 1,
                ..index[0].clone()
            });
        }
        std::fs::write(dir.join(INDEX), serde_json::to_vec(&index).unwrap()).unwrap();
        crate::log::take_logged();
        let again = History::open(dir.clone(), 1, "tw", &crate::fs::Found::default());
        again.wait();
        assert_eq!(again.summaries(vec![]).len(), 2);
        drop(again);
        let mut want = ours.clone();
        want.extend(["other-new.mmkr", "other-old-1.mmkr", "other-old-2.mmkr"].map(String::from));
        want.sort();
        let left: Vec<String> = files(&dir)
            .into_iter()
            .filter(|f| f.ends_with(".mmkr"))
            .collect();
        assert_eq!(left, want);
    }

    /// The `.part` files are written straight with `std::fs` (kept open between blocks): each way checks that no
    /// [`Lock`] is held (E21).
    #[test]
    fn a_part_file_reached_with_a_lock_held_panics() {
        use std::panic::{AssertUnwindSafe, catch_unwind};
        let tmp = temp_dir();
        let dir = tmp.path().to_path_buf();
        let h = History::open(dir.clone(), 30, "tw", &crate::fs::Found::default());
        let part = dir.join("a.mmkr.part");
        let jobs: [(&str, &dyn Fn() -> Job); 2] = [
            ("Open", &|| Job::Open {
                part: part.clone(),
                header: b"head".to_vec(),
            }),
            ("Append", &|| Job::Append {
                part: part.clone(),
                block: b"block".to_vec(),
            }),
        ];
        let lock = Lock::new(());
        let mut parts = HashMap::new();
        for (name, job) in jobs {
            let held = lock.lock();
            assert!(
                catch_unwind(AssertUnwindSafe(|| h.run(job(), &mut parts))).is_err(),
                "{name}: no panic with a lock held"
            );
            drop(held);
            h.run(job(), &mut parts);
        }
        drop(parts);
        assert_eq!(std::fs::read(&part).unwrap(), b"headblock");
    }
}
