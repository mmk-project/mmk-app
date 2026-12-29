//! Exact combat windows. Sparse damage samples retain sub-tick timing for the UI.
use crate::entity::CombatantId;
use crate::fight::{DOUBLE, POWERFUL, RAPID};
use crate::view::{ActorSeries, Role, SkillSeries, TimelineDetail, step_ticks};
use crate::{Hit, TICK};
use serde::{Deserialize, Serialize};
use serde_with::{As, Same};
use std::collections::HashMap;

/// (start in seconds, damage). The duration is min(10, selected seconds).
type Best = Option<(f64, u64)>;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub duration: f64,
    pub from: f64,
    pub to: f64,
    pub best: Best,
    /// Source id, best alone, best with its pets (when present).
    #[serde(with = "As::<Vec<(CombatantId, Same, Same)>>")]
    #[cfg_attr(feature = "ts", ts(as = "Vec<(CombatantId, Best, Best)>"))]
    pub by_actor: Vec<(u64, Best, Best)>,
    /// Only needed for a proper subset. Whole selections reuse the chart data.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub actors: Option<Vec<ActorSeries>>,
}

type Timed<'a> = (f64, &'a Hit);

/// The sorted hits are already clipped at the selection's right edge. Only
/// the last possible window can include a hit right on the fight's end.
fn best_window(hits: &[Timed<'_>], from: f64, to: f64) -> Best {
    let last = (to - 10.).max(from);
    let mut best = None;
    let (mut lo, mut hi, mut sum) = (0, 0, 0u64);
    let candidates = std::iter::once(from)
        .chain(hits.iter().map(|p| p.0).take_while(|t| *t < last))
        .chain(std::iter::once(last));
    for start in candidates {
        while hi < hits.len() && (start == last || hits[hi].0 < start + 10.) {
            sum += hits[hi].1.amount;
            hi += 1;
        }
        while lo < hi && hits[lo].0 < start {
            sum -= hits[lo].1.amount;
            lo += 1;
        }
        if sum > best.map_or(0, |(_, n)| n) {
            best = Some((start, sum));
        }
    }
    best
}

fn sample(&(time, hit): &Timed<'_>) -> (f64, u64, u8) {
    let flags = u8::from(hit.crit)
        | (u8::from(hit.flags & RAPID != 0) << 1)
        | (u8::from(hit.flags & POWERFUL != 0) << 2)
        | (u8::from(hit.flags & DOUBLE != 0) << 3);
    (time, hit.amount, flags)
}

fn series(id: u64, player: bool, hits: &[Timed<'_>], ticks: u32) -> ActorSeries {
    let mut skills = HashMap::new();
    let mut kinds = player.then(Vec::<(u32, u32, u32, u32)>::new);
    for &(t, h) in hits {
        let slot = (t * (1. / TICK)) as u32 / ticks;
        let skill = skills.entry(h.skill).or_insert_with(|| SkillSeries {
            id: h.skill,
            total: 0,
            points: vec![],
            before: None,
        });
        skill.total += h.amount;
        if skill.points.last().is_none_or(|p| p.0 != slot) {
            skill.points.push((slot, 0, 0, 0));
        }
        let p = skill.points.last_mut().unwrap();
        p.1 += h.amount;
        p.2 += 1;
        p.3 += u32::from(h.crit);
        if let Some(k) = &mut kinds
            && h.flags & (RAPID | POWERFUL | DOUBLE) != 0
        {
            if k.last().is_none_or(|p| p.0 != slot) {
                k.push((slot, 0, 0, 0));
            }
            let p = k.last_mut().unwrap();
            p.1 += u32::from(h.flags & RAPID != 0);
            p.2 += u32::from(h.flags & POWERFUL != 0);
            p.3 += u32::from(h.flags & DOUBLE != 0);
        }
    }
    let mut skills: Vec<_> = skills.into_values().collect();
    skills.sort_by_key(|s| (std::cmp::Reverse(s.total), s.id));
    ActorSeries {
        id,
        samples: hits.iter().map(sample).collect(),
        kinds,
        skills,
        actor: None,
    }
}

impl TimelineDetail {
    /// Filter only after the fight has established our side. Never reorder the
    /// delivery log: corrections address its original indices.
    pub fn select(&mut self, hits: &[Hit], start: f64, duration: f64, range: Option<[f64; 2]>) {
        let [a, b] = range.unwrap_or([0., duration]);
        let from = a.min(b).clamp(0., duration);
        let to = a.max(b).clamp(0., duration);
        let partial = from > 0. || to < duration;
        let mut sources: HashMap<_, Vec<Timed<'_>>> =
            self.actors.iter().map(|a| (a.id, vec![])).collect();
        let mut pets = HashMap::<_, Vec<u64>>::new();
        for actor in self.actors.iter().filter_map(|a| a.actor.as_ref()) {
            if actor.kind == Role::Pet
                && let Some((_, owner)) = actor.pet
                && sources.contains_key(&owner)
            {
                pets.entry(owner).or_default().push(actor.id);
            }
        }
        let mut side: Vec<_> = hits
            .iter()
            .filter_map(|h| {
                let t = (h.t - start).max(0.);
                sources.contains_key(&h.src).then_some((t, h))
            })
            .collect();
        side.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        for &p in &side {
            sources.get_mut(&p.1.src).unwrap().push(p);
        }
        // Reuse the sorted hit list. The chart stays complete when only the
        // ranking is filtered to a selected interval.
        for actor in &mut self.actors {
            actor.samples = sources[&actor.id].iter().map(sample).collect();
        }
        if partial {
            let inside = |&(t, _): &Timed<'_>| {
                from < to && t >= from && (t < to || (to == duration && t == to))
            };
            side.retain(inside);
            for own in sources.values_mut() {
                own.retain(inside);
            }
        }
        let mut actors = partial.then(Vec::new);
        let mut by_actor = Vec::with_capacity(self.actors.len());
        let ticks = step_ticks(self.step) as u32;
        for a in &self.actors {
            let own = &sources[&a.id];
            if let Some(rows) = &mut actors {
                rows.push(series(a.id, a.kinds.is_some(), own, ticks));
            }
            let group = pets.get(&a.id).and_then(|ids| {
                let mut all = own.clone();
                for id in ids {
                    all.extend_from_slice(&sources[id]);
                }
                all.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
                best_window(&all, from, to)
            });
            by_actor.push((a.id, best_window(own, from, to), group));
        }
        self.selection = Some(Selection {
            duration,
            from,
            to,
            best: best_window(&side, from, to),
            by_actor,
            actors,
        });
    }
}
