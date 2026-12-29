//! Saved fights played again, for each viewer on its own: a viewer keeps its own clock and speed and asks
//! for the fight as it stood a number of seconds in. Nothing here touches what is captured live or what
//! other viewers show; a few fights in play are kept, so a viewer going forward continues where it was.
use std::path::Path;

use mmk_meter::view::{self, MeterView, TimelineDetail};
use mmk_meter::{Fights, record};
use mmk_proto::wire::{self, event::Kind};
use parking_lot::Mutex;
use serde::Serialize;

use crate::history::playable;

/// Fights kept in play at once (a few viewers, or one going back and forth).
const KEEP: usize = 4;

/// A saved fight as it stood `at` seconds in.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS, serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct ReplayFrame {
    pub view: MeterView,
    /// Seconds from the fight's first hit (no further than the end).
    pub at: f64,
    /// Seconds from the fight's first hit to the last change of its numbers. What follows, while the fight
    /// waits to be over, is left out: it shows nothing new (skill uses after the last hit aside).
    pub end: f64,
    /// Time of the next recorded update, used for event-paced playback.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub next_at: Option<f64>,
}

/// A fight in play: tracked up to `pos` of its events.
struct Play {
    id: u32,
    path: std::path::PathBuf,
    fights: Fights,
    events: Vec<wire::Event>,
    /// Earliest cursor at which the entire prefix is available, in delivery order.
    times: Vec<f64>,
    pos: usize,
    /// Time of the fight's first hit (what comes before is shown from the start).
    t0: f64,
    /// Seconds in at which the fight's numbers are final.
    end: f64,
}

impl Play {
    fn open(id: u32, path: &Path) -> Result<Play, String> {
        let p = playable(path)?;
        let start = || -> Result<Fights, String> {
            let mut f = Fights::new(p.idle);
            f.number_from(p.id);
            for e in record::decode(&p.snapshot)? {
                f.event(&e);
            }
            Ok(f)
        };
        let events = record::decode(&p.events)?;
        let mut last = events.iter().find_map(record::time).unwrap_or(0.0);
        let times: Vec<f64> = events
            .iter()
            .map(|e| {
                // A delayed hit retains its original damage time. It cannot move the
                // playback clock back past an observation already in this prefix.
                last = last.max(record::time(e).unwrap_or(last));
                last
            })
            .collect();
        // Played through once on its own to find where the numbers stop changing: after it come hits by
        // others (on us, say), players told of again and skill uses past what the chart shows, none of it shown.
        let mut probe = start()?;
        let shown = |f: &Fights, e: &wire::Event| match &e.kind {
            Some(Kind::Actor(a)) => Some(format!(
                "{:?}",
                (
                    f.roster.names.get(&a.id),
                    f.roster.jobs.get(&a.id),
                    f.roster.npc_kinds.get(&a.id),
                    f.roster.pets.get(&a.id),
                    f.roster.companions.get(&a.id),
                    f.roster.self_ids.contains(&a.id)
                )
            )),
            Some(Kind::SelfNamed(_)) => Some(format!(
                "{:?}",
                f.roster
                    .self_ids
                    .iter()
                    .map(|i| f.roster.names.get(i))
                    .collect::<Vec<_>>()
            )),
            Some(Kind::Hit(_) | Kind::HitCorrected(_)) => {
                Some(format!("{:?}", view::shown_numbers(f, &f.current)))
            }
            _ => None,
        };
        let mut casts = vec![];
        let last = events
            .iter()
            .zip(&times)
            .filter(|(e, ts)| {
                let before = shown(&probe, e);
                let updated = probe.event(e).updated;
                if updated && matches!(e.kind, Some(Kind::Cast(_))) {
                    casts.push(**ts);
                    return false;
                }
                updated && (before.is_none() || before != shown(&probe, e))
            })
            .last()
            .map(|(_, ts)| *ts);
        let t0 = probe
            .current
            .start
            .or(times.first().copied())
            .unwrap_or(0.0);
        let mut end = last
            .or(times.last().copied())
            .map_or(0.0, |ts| (ts - t0).max(0.0));
        // Skill uses are shown to the tenth of a second, up to our side's last hit.
        let hit = view::shown_numbers(&probe, &probe.current).last_hit;
        let span = (hit - t0).max(1.0);
        if let Some(c) = casts
            .iter()
            .rev()
            .find(|&&ts| ((ts - t0) * 10.0).round() / 10.0 <= span)
        {
            end = end.max(c - t0);
        }
        let mut fights = start()?;
        fights.keep_hits();
        Ok(Play {
            id,
            path: path.to_owned(),
            fights,
            events,
            times,
            pos: 0,
            t0,
            end,
        })
    }

    fn at(&self) -> f64 {
        if self.pos == 0 {
            f64::MIN
        } else {
            self.times[self.pos - 1] - self.t0
        }
    }

    fn end(&self) -> f64 {
        self.end
    }

    /// Handle the events up to `at` seconds in.
    fn advance(&mut self, at: f64) {
        let until = self.t0 + at;
        while let Some(e) = self.events.get(self.pos) {
            if self.times[self.pos] > until {
                break;
            }
            self.fights.event(e);
            self.pos += 1;
        }
    }
}

#[derive(Default)]
pub struct Replays {
    /// Most recently used last.
    plays: Mutex<Vec<Play>>,
}

impl Replays {
    /// Run `f` on fight `id` (its record at `path`) tracked up to `at` seconds in. The fight is played on
    /// while the lock is held, so viewers wait for each other; at most [KEEP] fights in play are kept (one
    /// per viewer, for a few viewers).
    fn with<T>(
        &self,
        id: u32,
        path: &Path,
        at: f64,
        f: impl FnOnce(&Play) -> T,
    ) -> Result<T, String> {
        let at = at.max(0.0);
        let mut plays = self.plays.lock();
        // The one nearest before `at` continues (several viewers may play the same fight); with none, the
        // fight starts over.
        let i = plays
            .iter()
            .enumerate()
            .filter(|(_, p)| p.id == id && p.path == path && p.at() <= at)
            .max_by(|a, b| a.1.at().total_cmp(&b.1.at()))
            .map(|(i, _)| i);
        let mut play = match i {
            Some(i) => plays.remove(i),
            None => Play::open(id, path)?,
        };
        // No further than the end, so what is shown is what `at` says (later events show nothing new).
        play.advance(at.min(play.end));
        let out = f(&play);
        plays.push(play);
        if plays.len() > KEEP {
            plays.remove(0);
        }
        Ok(out)
    }

    /// The fight's view `at` seconds in, at `step` seconds per point with `chart` actors' timelines.
    pub fn view(
        &self,
        id: u32,
        path: &Path,
        at: f64,
        step: f64,
        chart: usize,
    ) -> Result<ReplayFrame, String> {
        self.with(id, path, at, |p| ReplayFrame {
            view: view::meter_view(&p.fights, &p.fights.current, step, chart),
            at: at.clamp(0.0, p.end()),
            end: p.end(),
            next_at: p.times.get(p.pos).map(|t| (t - p.t0).min(p.end())),
        })
    }

    /// The fight's per-skill timeline `at` seconds in.
    pub fn detail(
        &self,
        id: u32,
        path: &Path,
        at: f64,
        step: f64,
        range: Option<[f64; 2]>,
    ) -> Result<TimelineDetail, String> {
        self.with(id, path, at, |p| {
            view::analysis_detail(&p.fights, &p.fights.current, step, range)
        })
    }

    /// Forget fights `ids` (deleted).
    pub fn forget(&self, dir: &Path, ids: &[u32]) {
        self.plays
            .lock()
            .retain(|p| p.path.parent() != Some(dir) || !ids.contains(&p.id));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Isolated local records. No actor names or game identifiers leave the test.
    #[test]
    fn saved_selection_matches_live() {
        use std::collections::{BTreeMap, HashMap};
        let Some(dir) = std::env::var_os("MMK_TEST_RECORDS") else {
            return;
        };
        for p in std::fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x == "mmkr"))
        {
            let mut play = Play::open(0, &p).unwrap();
            let recorded = playable(&p).unwrap();
            let live =
                record::replay(&recorded.snapshot, &recorded.events, 0, recorded.idle).unwrap();
            let e = &live.current;
            let v = view::meter_view(&live, e, 1., 6);
            let hits = e.hits.as_ref().unwrap();
            let plain = view::timeline_detail(&live, e, 1.);
            let roles: HashMap<_, _> = plain
                .actors
                .iter()
                .map(|a| (a.id, a.actor.as_ref().unwrap().kind))
                .collect();
            let mut others = [0u64; 4];
            for h in hits
                .iter()
                .filter(|h| roles.get(&h.src) == Some(&view::Role::Player))
            {
                others[0] += 1;
                others[1] += h.amount;
                if h.estimated {
                    others[2] += 1;
                    others[3] += h.amount;
                }
            }
            let totals = |d: &TimelineDetail| {
                let rows = d
                    .selection
                    .as_ref()
                    .and_then(|s| s.actors.as_ref())
                    .unwrap_or(&d.actors);
                rows.iter()
                    .flat_map(|a| {
                        a.skills.iter().map(move |s| {
                            let n: u64 = s.points.iter().map(|p| u64::from(p.2)).sum();
                            ((a.id, s.id), (s.total, n))
                        })
                    })
                    .collect::<BTreeMap<_, _>>()
            };
            let full = totals(&plain);
            assert_eq!(full.values().map(|x| x.0).sum::<u64>(), v.total);
            assert_eq!(full.values().map(|x| x.1).sum::<u64>(), u64::from(v.hits));
            // Feed the live meter only what has arrived by the midpoint. A
            // selection extending beyond the cursor cannot pull in later hits.
            let at = play.end / 2.;
            let mut prefix = Fights::new(recorded.idle);
            for event in record::decode(&recorded.snapshot).unwrap().iter().chain(
                play.events
                    .iter()
                    .take_while(|e| record::time(e).is_none_or(|t| t <= play.t0 + at)),
            ) {
                prefix.event(event);
            }
            play.advance(at);
            let before = view::timeline_detail(&prefix, &prefix.current, 1.);
            let at_cursor = view::analysis_detail(
                &play.fights,
                &play.fights.current,
                1.,
                Some([0., v.duration]),
            );
            assert_eq!(totals(&at_cursor), totals(&before));
            play.advance(play.end);
            let q = |range| view::analysis_detail(&play.fights, &play.fights.current, 1., range);
            assert_eq!(totals(&q(None)), full);
            assert_eq!(totals(&q(Some([0., v.duration]))), full);
            let mid = v.duration / 2.;
            let mut both = totals(&q(Some([0., mid])));
            for (key, (dmg, n)) in totals(&q(Some([mid, v.duration]))) {
                let counts = both.entry(key).or_default();
                counts.0 += dmg;
                counts.1 += n;
            }
            assert_eq!(both, full);
            let elapsed = |make: &mut dyn FnMut() -> TimelineDetail| {
                let start = std::time::Instant::now();
                for _ in 0..5 {
                    std::hint::black_box(make());
                }
                start.elapsed().as_micros() / 5
            };
            let base =
                elapsed(&mut || view::timeline_detail(&play.fights, &play.fights.current, 1.));
            let now = elapsed(&mut || q(None));
            let part = elapsed(&mut || q(Some([0.2, mid])));
            eprintln!(
                "MMK08 {} {} {} {} {} {} {} {} {} {}",
                others[0],
                others[1],
                others[2],
                others[3],
                v.hits,
                v.total,
                hits.capacity() * std::mem::size_of::<mmk_meter::Hit>(),
                base,
                now,
                part
            );
        }
    }

    /// Record files in the folder named by `MMK_TEST_RECORDS` (local files, not in the repository): each
    /// fight played to its end shows what it shows once all of it is played, but for skill uses after its
    /// last hit.
    #[test]
    fn saved_fights_are_final_at_their_end() {
        let Some(dir) = std::env::var_os("MMK_TEST_RECORDS") else {
            return;
        };
        let mut files: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x == "mmkr"))
            .collect();
        files.sort();
        assert!(!files.is_empty());
        fn json(v: &impl Serialize) -> serde_json::Value {
            serde_json::to_value(v).unwrap()
        }
        for (i, path) in files.iter().enumerate() {
            let p = Play::open(0, path).unwrap();
            let all = p.times.last().map_or(0.0, |ts| ts - p.t0);
            let r = Replays::default();
            let id = i as u32;
            let at = |at: f64| {
                (
                    r.view(id, path, at, 1.0, 6).unwrap(),
                    r.detail(id, path, at, 1.0, None).unwrap(),
                )
            };
            let (mut a, c) = at(p.end);
            // All of it played.
            let mut q = Play::open(id, path).unwrap();
            q.advance(all + 1.0);
            let (mut b, d) = (
                view::meter_view(&q.fights, &q.fights.current, 1.0, 6),
                view::analysis_detail(&q.fights, &q.fights.current, 1.0, None),
            );
            for v in [&mut a.view, &mut b] {
                let last = v.duration;
                v.actors
                    .iter_mut()
                    .for_each(|a| a.casts.retain(|c| c.0 <= last));
            }
            // Targets that took as much are in no set order (each play keeps its own maps).
            let even = |v: &MeterView| {
                let mut v = json(v);
                v["actors"]
                    .as_array_mut()
                    .unwrap()
                    .iter_mut()
                    .for_each(|a| {
                        a["targets"]
                            .as_array_mut()
                            .unwrap()
                            .sort_by_key(|t| t.to_string())
                    });
                v
            };
            assert_eq!(even(&a.view), even(&b), "{}", path.display());
            assert_eq!(json(&c), json(&d), "{}", path.display());
            assert_eq!(a.end, p.end);
            eprintln!(
                "{}: end {:.1} of {all:.1}",
                path.file_name().unwrap().to_string_lossy(),
                p.end
            );
        }
    }
}
