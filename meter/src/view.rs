//! Serializable views of fights, as sent to UIs.

use crate::fight::{ActorStats, Fight};
use crate::{Fights, Roster, TICK};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

/// Hits, criticals, eligible player hits, rapid, powerful and double. Old recorded
/// views have only the first two counts and cannot give the other rates.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(untagged)]
pub enum HitPoint {
    Full([u32; 6]),
    Pair([u32; 2]),
}

impl Default for HitPoint {
    fn default() -> Self {
        Self::Full([0; 6])
    }
}

impl HitPoint {
    fn add(&mut self, rhs: Self) {
        match (self, rhs) {
            (Self::Full(a), Self::Full(b)) => {
                for (x, n) in a.iter_mut().zip(b) {
                    *x += n;
                }
            }
            (Self::Pair(a), Self::Pair(b)) => {
                a[0] += b[0];
                a[1] += b[1];
            }
            // A view produced by the meter uses a single shape throughout.
            (left, right) => {
                let pair = |p: Self| match p {
                    Self::Pair(v) => v,
                    Self::Full([a, b, ..]) => [a, b],
                };
                let [h, c] = pair(*left);
                let [x, y] = pair(right);
                *left = Self::Pair([h + x, c + y]);
            }
        }
    }
}

pub const MAX_ACTORS: usize = 32;
pub const MAX_SKILLS: usize = 48;
pub const MAX_TARGETS: usize = 16;
/// Per-actor timelines are only sent for the top N actors (our own character always): N by default.
pub const TIMELINE_ACTORS: usize = 6;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SkillView {
    pub id: u32,
    pub total: u64,
    pub hits: u32,
    pub crits: u32,
    /// Hits with the 強擊, 連擊 and 追擊 flag.
    pub powerful: u32,
    pub rapid: u32,
    pub double: u32,
    pub max: u64,
}

/// Who an actor on our side is (not the contract's `ActorKind`, which says what an actor is to the game).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(rename = "ActorKind"))]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// Our own character.
    #[serde(rename = "self")]
    Me,
    /// A named player.
    Player,
    /// An NPC fighting on our side.
    Companion,
    Pet,
    Unknown,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ActorView {
    pub id: u64,
    /// Character name, when the player was announced to us.
    pub name: Option<String>,
    pub kind: Role,
    /// Job key (players).
    pub job: Option<u32>,
    /// Monster key (NPCs).
    pub npc: Option<u32>,
    /// Companion table key (NPCs fighting with us).
    pub companion: Option<u32>,
    /// Pet table key and owner id (pets).
    pub pet: Option<(u32, u64)>,
    pub total: u64,
    pub hits: u32,
    pub crits: u32,
    /// Hits with the 強擊, the 連擊 and the 追擊 flag. 追擊 is taken to be the DoubleHit flag (INFERRED: a
    /// character's DoubleHit points go with its rate of it, r ≈ 0.55 against ≈ 0.05 for the Additional flag, but the game's
    /// 追擊 numbers are not yet matched to it hit by hit; the 追擊率 card says so; the core's hit notes say how to confirm).
    pub powerful: u32,
    pub rapid: u32,
    pub double: u32,
    pub max_hit: u64,
    pub dps: f64,
    pub share: f64,
    /// Seconds between this actor's first and last hit.
    pub active: f64,
    /// Its skills by damage, the first [`MAX_SKILLS`].
    pub skills: Vec<SkillView>,
    /// Skills past [`MAX_SKILLS`], not in `skills`.
    pub skills_left_out: u32,
    /// (entity id, damage, monster table key) by damage, the first [`MAX_TARGETS`].
    pub targets: Vec<(u64, u64, Option<u32>)>,
    /// Targets past [`MAX_TARGETS`], not in `targets`.
    pub targets_left_out: u32,
    /// Damage per `MeterView::step`; empty unless the actor is among the top ones charted (`chart`).
    pub timeline: Vec<u64>,
    /// (seconds since start, skill id) of each skill use; empty unless the timeline is sent.
    pub casts: Vec<(f64, u32)>,
    /// Skill uses past what a fight keeps of an actor ([`crate::fight::MAX_CASTS`]), not in `casts`; 0 unless the
    /// timeline is sent.
    pub casts_left_out: u32,
    /// Hit counts and player-only flags per chart step.
    pub hit_timeline: Vec<HitPoint>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct HealthPoint {
    /// Seconds since the first hit. A prior observation has a negative time.
    pub t: f64,
    pub target: u64,
    pub kind: Option<u32>,
    /// Observed integers can exceed JavaScript's safe range.
    pub current: Option<String>,
    pub maximum: Option<String>,
    pub unreadable: bool,
}

fn zero(n: &usize) -> bool {
    *n == 0
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TargetView {
    pub id: u64,
    pub npc: Option<u32>,
    pub name: Option<String>,
    pub current: Option<String>,
    pub maximum: Option<String>,
    pub effects: Vec<u32>,
}

impl TargetView {
    fn live(f: &Fights) -> Option<Self> {
        let id = f.target?;
        let h = f.health.get(&id).and_then(|seq| seq.back());
        Some(Self {
            id,
            npc: f.roster.npc_kinds.get(&id).copied(),
            name: f.roster.names.get(&id).cloned(),
            current: h
                .filter(|v| !v.unreadable)
                .and_then(|v| v.current)
                .map(|v| v.to_string()),
            maximum: h.and_then(|v| v.maximum).map(|v| v.to_string()),
            effects: f
                .target_effects
                .get(&id)
                .into_iter()
                .flatten()
                .map(|v| v.1)
                .collect(),
        })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MeterView {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub target: Option<TargetView>,
    // shortcut-ok(F24): live views omit this array when there are no observations.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<HealthPoint>>", optional))]
    pub health: Vec<HealthPoint>,
    // shortcut-ok(F24): an absent count means no observations in this view.
    #[serde(default, skip_serializing_if = "zero")]
    #[cfg_attr(feature = "ts", ts(as = "Option<usize>", optional))]
    pub health_count: usize,
    pub id: u32,
    /// Unix seconds of the first hit (packet time).
    pub start: f64,
    pub duration: f64,
    pub total: u64,
    pub hits: u32,
    pub crits: u32,
    pub dps: f64,
    pub actor_count: usize,
    /// Seconds covered by each timeline entry.
    pub step: f64,
    /// Our side's damage per `step`.
    pub timeline: Vec<u64>,
    /// Our side's (hits, critical hits) per `step`.
    pub hit_timeline: Vec<HitPoint>,
    pub actors: Vec<ActorView>,
    /// Zone key of the zone.
    pub zone: Option<u32>,
    /// (seconds since start, monster table key) of each target broken.
    pub breaks: Vec<(f64, Option<u32>)>,
    /// Breaks past what a fight keeps ([`crate::fight::MAX_BREAKS`]), not in `breaks`.
    pub breaks_left_out: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct FightSummary {
    pub id: u32,
    pub start: f64,
    pub duration: f64,
    pub total: u64,
    pub hits: u32,
    pub actors: usize,
    /// Zone key of the zone.
    pub zone: Option<u32>,
    pub top_actor: Option<u64>,
    pub top_name: Option<String>,
    /// Name of our own character in the fight.
    pub player: Option<String>,
    pub current: bool,
}

pub fn unix_now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64())
}

/// Sums of `k` consecutive slots.
fn regroup(tl: &[u64], k: usize) -> Vec<u64> {
    tl.chunks(k).map(|c| c.iter().sum()).collect()
}

fn hit_point([hits, crits, rapid, powerful, double]: [u16; 5], player: bool) -> HitPoint {
    let eligible = if player {
        [hits, rapid, powerful, double]
    } else {
        [0; 4]
    };
    HitPoint::Full(
        [
            hits,
            crits,
            eligible[0],
            eligible[1],
            eligible[2],
            eligible[3],
        ]
        .map(u32::from),
    )
}

fn regroup_hits(tl: &[HitPoint], k: usize) -> Vec<HitPoint> {
    tl.chunks(k)
        .map(|c| {
            c.iter()
                .copied()
                .reduce(|mut sum, p| {
                    sum.add(p);
                    sum
                })
                .unwrap()
        })
        .collect()
}

/// Timeline resolution from a requested step in seconds: a whole number of `TICK`s, 0.1–5 s.
pub fn step_ticks(step: f64) -> usize {
    ((step / TICK).round() as usize).clamp(1, 50)
}

#[allow(clippy::too_many_arguments)]
fn actor_view(
    r: &Roster,
    m: &Fight,
    id: u64,
    kind: Role,
    a: &ActorStats,
    total: u64,
    dur: f64,
    timeline_ticks: Option<usize>,
) -> ActorView {
    let with_timeline = timeline_ticks.is_some();
    let mut skills: Vec<SkillView> = a
        .skills
        .iter()
        .map(|(k, s)| SkillView {
            id: *k,
            total: s.total,
            hits: s.hits,
            crits: s.crits,
            powerful: s.powerful,
            rapid: s.rapid,
            double: s.double,
            max: s.max,
        })
        .collect();
    skills.sort_by_key(|s| Reverse(s.total));
    let skills_left_out = skills.len().saturating_sub(MAX_SKILLS) as u32;
    skills.truncate(MAX_SKILLS);
    let mut targets: Vec<(u64, u64, Option<u32>)> = a
        .targets
        .iter()
        .map(|(k, v)| (*k, *v, r.npc_kinds.get(k).copied()))
        .collect();
    targets.sort_by_key(|t| Reverse(t.1));
    let targets_left_out = targets.len().saturating_sub(MAX_TARGETS) as u32;
    targets.truncate(MAX_TARGETS);
    ActorView {
        id,
        name: r.names.get(&id).cloned(),
        kind,
        job: r.jobs.get(&id).copied(),
        npc: r.npc_kinds.get(&id).copied(),
        companion: r.companions.get(&id).copied(),
        pet: r.pets.get(&id).map(|&(owner, k)| (k, owner)),
        total: a.total,
        hits: a.hits,
        crits: a.crits,
        powerful: a.powerful,
        rapid: a.rapid,
        double: a.double,
        max_hit: a.max_hit,
        dps: a.total as f64 / dur,
        share: if total > 0 {
            a.total as f64 / total as f64
        } else {
            0.0
        },
        active: (a.last_ts - a.first_ts).max(0.0),
        skills,
        skills_left_out,
        targets,
        targets_left_out,
        timeline: timeline_ticks.map_or(vec![], |k| regroup(&a.timeline, k)),
        casts: match (with_timeline, m.start, m.casts.get(&id)) {
            (true, Some(start), Some(v)) => v
                .iter()
                .map(|&(t, s)| ((((t - start) * 10.0).round() / 10.0).max(0.0), s))
                .collect(),
            _ => vec![],
        },
        casts_left_out: match with_timeline {
            true => m.casts_left_out.get(&id).copied().unwrap_or(0),
            false => 0,
        },
        hit_timeline: match timeline_ticks {
            Some(k) => {
                let mut out = vec![HitPoint::default(); a.hit_timeline.len().div_ceil(k)];
                for (i, &point) in a.hit_timeline.iter().enumerate() {
                    out[i / k].add(hit_point(point, matches!(kind, Role::Me | Role::Player)));
                }
                out
            }
            _ => vec![],
        },
    }
}

/// Actors on our side of a fight, ranked, with their kind. Enemies are left out: whoever
/// known players hit, whoever hits a known player or another ally, and NPCs that do not fight
/// on our side.
pub(crate) fn party<'a>(r: &Roster, m: &'a Fight) -> Vec<(u64, Role, &'a ActorStats)> {
    let named = |aid: &u64| {
        r.names.contains_key(aid)
            || r.self_ids.contains(aid)
            || r.companions.contains_key(aid)
            || r.pets.contains_key(aid)
    };
    let mut enemies: HashSet<u64> = m
        .actors
        .iter()
        .filter(|(aid, _)| named(aid))
        .flat_map(|(_, a)| a.targets.keys().copied())
        .collect();
    enemies.extend(
        m.actors
            .iter()
            .filter(|(aid, a)| !named(aid) && a.targets.keys().any(named))
            .map(|(aid, _)| *aid),
    );
    let allies: HashSet<u64> = m
        .actors
        .iter()
        .filter(|(aid, a)| {
            !named(aid) && !enemies.contains(aid) && a.targets.keys().any(|t| enemies.contains(t))
        })
        .map(|(aid, _)| *aid)
        .collect();
    enemies.extend(
        m.actors
            .keys()
            .filter(|aid| r.npc_kinds.contains_key(aid) && !allies.contains(aid)),
    );
    enemies.extend(
        m.actors
            .iter()
            .filter(|(aid, a)| !named(aid) && a.targets.keys().any(|t| allies.contains(t)))
            .map(|(aid, _)| *aid),
    );
    m.ranking()
        .into_iter()
        .filter_map(|(aid, a)| {
            let kind = if r.self_ids.contains(&aid) {
                Role::Me
            } else if r.pets.contains_key(&aid) {
                Role::Pet
            } else if r.companions.contains_key(&aid) {
                Role::Companion
            } else if named(&aid) {
                Role::Player
            } else if enemies.contains(&aid) {
                return None;
            } else {
                Role::Unknown
            };
            Some((aid, kind, a))
        })
        .collect()
}

/// The host controls visibility. Scoring and recording always keep the full fight.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum DisplayScope {
    #[default]
    All,
    Personal(Vec<String>),
}

pub(crate) fn visible_party<'a>(
    r: &Roster,
    m: &'a Fight,
    scope: &DisplayScope,
) -> Vec<(u64, Role, &'a ActorStats)> {
    let mut side = party(r, m);
    let DisplayScope::Personal(names) = scope else {
        return side;
    };
    let manual = if r.self_ids.is_empty() {
        let mut ids = r
            .names
            .iter()
            .filter(|(id, name)| {
                !r.pets.contains_key(id)
                    && !r.companions.contains_key(id)
                    && !r.npc_kinds.contains_key(id)
                    && names.contains(name)
            })
            .map(|(&id, _)| id);
        ids.next().filter(|_| ids.next().is_none())
    } else {
        None
    };
    let mine = |id| r.self_ids.contains(&id) || manual == Some(id);
    side.retain_mut(|(id, role, _)| {
        if mine(*id) {
            *role = Role::Me;
            true
        } else {
            r.pets.get(id).is_some_and(|(owner, _)| mine(*owner))
        }
    });
    side
}

/// The numbers views show of a fight, in brief, for telling whether something changed them. Hits by
/// others (e.g. on us) leave it as it is.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shown {
    /// Actors on our side.
    pub actors: usize,
    /// Their hits, and those not yet put to a skill.
    pub hits: u32,
    pub unnamed: u32,
    /// Time of their last hit (`f64::MIN` with none).
    pub last_hit: f64,
    pub breaks: usize,
}

pub fn shown_numbers(fights: &Fights, e: &Fight) -> Shown {
    let side = party(fights.roster_of(e), e);
    Shown {
        actors: side.len(),
        hits: side.iter().map(|(_, _, a)| a.hits).sum(),
        unnamed: side
            .iter()
            .filter_map(|(_, _, a)| a.skills.get(&0))
            .map(|s| s.hits)
            .sum(),
        last_hit: side
            .iter()
            .map(|(_, _, a)| a.last_ts)
            .fold(f64::MIN, f64::max),
        breaks: e.breaks.len() + e.breaks_left_out.values().sum::<u32>() as usize,
    }
}

/// Seconds from the fight start to our side's last hit (at least 1 s), so hits by others
/// after we stopped (e.g. on us) do not stretch the fight.
fn party_duration(m: &Fight, side: &[(u64, Role, &ActorStats)]) -> f64 {
    let end = side
        .iter()
        .map(|(_, _, a)| a.last_ts)
        .fold(f64::MIN, f64::max);
    match m.start {
        Some(s) if end > f64::MIN => (end - s).max(1.0),
        _ => m.duration(),
    }
}

/// Fold only summons whose owner is also on our side.
pub fn owner_totals(
    sources: impl Iterator<Item = (u64, u64, Option<u64>)> + Clone,
) -> std::collections::HashMap<u64, u64> {
    let mut totals: std::collections::HashMap<_, _> =
        sources.clone().map(|(id, total, _)| (id, total)).collect();
    for (id, total, owner) in sources {
        if let Some(owner) = owner
            && owner != id
            && let Some(sum) = totals.get_mut(&owner)
        {
            *sum += total;
            totals.remove(&id);
        }
    }
    totals
}

/// One frame serves viewers with different pet settings. Include the sources
/// of the leaders in either order, plus our character and their pets.
fn chart_ids(
    sources: impl Iterator<Item = (u64, Role, u64, Option<u64>)> + Clone,
    chart: usize,
) -> HashSet<u64> {
    let mut ids: HashSet<_> = sources
        .clone()
        .enumerate()
        .filter_map(|(i, (id, role, _, _))| (i < chart || role == Role::Me).then_some(id))
        .collect();
    if sources.clone().any(|(_, _, _, owner)| owner.is_some()) {
        let mut groups: Vec<_> = owner_totals(
            sources
                .clone()
                .map(|(id, _, total, owner)| (id, total, owner)),
        )
        .into_iter()
        .collect();
        groups.sort_by_key(|&(id, total)| (Reverse(total), id));
        // Viewers may hide unowned pets after folding the rest into their owners.
        let pets: HashSet<_> = sources
            .clone()
            .filter(|s| s.1 == Role::Pet)
            .map(|s| s.0)
            .collect();
        ids.extend(
            groups
                .iter()
                .filter(|g| !pets.contains(&g.0))
                .take(chart)
                .map(|g| g.0),
        );
        ids.extend(groups.into_iter().take(chart).map(|g| g.0));
        ids.extend(
            sources
                .clone()
                .filter(|s| s.1 != Role::Pet)
                .take(chart)
                .map(|s| s.0),
        );
        for (id, _, _, owner) in sources {
            if owner.is_some_and(|o| ids.contains(&o)) {
                ids.insert(id);
            }
        }
    }
    ids
}

/// Keep exactly the same timelines on a cached view as on the live one.
pub fn cap_timelines(v: &mut MeterView, chart: usize) {
    let ids = chart_ids(
        v.actors
            .iter()
            .map(|a| (a.id, a.kind, a.total, a.pet.map(|p| p.1))),
        chart,
    );
    for a in v.actors.iter_mut().filter(|a| !ids.contains(&a.id)) {
        (a.timeline, a.casts, a.hit_timeline) = (vec![], vec![], vec![]);
        a.casts_left_out = 0;
    }
}

/// Filter before either view caps its rankings. Walk backwards so the live view
/// formats only one reading per target, even when several share a timestamp.
fn health_points(
    r: &Roster,
    m: &Fight,
    side: &[(u64, Role, &ActorStats)],
    latest: bool,
) -> (Vec<HealthPoint>, usize) {
    if m.health.is_empty() {
        return (vec![], 0);
    }
    let targets: HashSet<_> = side
        .iter()
        .flat_map(|(_, _, a)| a.targets.keys().copied())
        .collect();
    let mut seen = HashSet::new();
    let mut count = 0;
    let mut points = vec![];
    for h in m
        .health
        .iter()
        .rev()
        .filter(|h| targets.contains(&h.target))
    {
        count += 1;
        if latest && !seen.insert(h.target) {
            continue;
        }
        points.push(HealthPoint {
            t: h.t - m.start.unwrap_or(0.),
            target: h.target,
            kind: r.npc_kinds.get(&h.target).copied(),
            current: h.current.map(|v| v.to_string()),
            maximum: h.maximum.map(|v| v.to_string()),
            unreadable: h.unreadable,
        });
    }
    points.reverse();
    (points, count)
}

/// `step`: seconds per timeline entry (see [`step_ticks`]); `chart`: how many of the top actors get
/// their timeline (our own character always does).
pub fn meter_view(fights: &Fights, e: &Fight, step: f64, chart: usize) -> MeterView {
    meter_view_for(fights, e, step, chart, &DisplayScope::All)
}

pub fn meter_view_for(
    fights: &Fights,
    e: &Fight,
    step: f64,
    chart: usize,
    scope: &DisplayScope,
) -> MeterView {
    let k = step_ticks(step);
    let (id, m) = (e.id, e);
    let r = fights.roster_of(e);
    let side = visible_party(r, m, scope);
    let dur = party_duration(m, &side);
    let total: u64 = side.iter().map(|(_, _, a)| a.total).sum();
    let ids = chart_ids(
        side.iter()
            .map(|&(id, kind, a)| (id, kind, a.total, r.pets.get(&id).map(|p| p.0))),
        chart,
    );
    let actors: Vec<ActorView> = side
        .iter()
        .map(|&(aid, kind, a)| {
            actor_view(
                r,
                m,
                aid,
                kind,
                a,
                total,
                dur,
                ids.contains(&aid).then_some(k),
            )
        })
        .collect();
    let mut timeline = vec![
        0u64;
        side.iter()
            .map(|(_, _, a)| a.timeline.len().div_ceil(k))
            .max()
            .unwrap_or(0)
    ];
    for (_, _, a) in &side {
        for (i, v) in a.timeline.iter().enumerate() {
            timeline[i / k] += v;
        }
    }
    let mut hit_timeline = vec![HitPoint::default(); timeline.len()];
    for (_, kind, a) in &side {
        let player = matches!(kind, Role::Me | Role::Player);
        for (i, &point) in a.hit_timeline.iter().enumerate() {
            hit_timeline[i / k].add(hit_point(point, player));
        }
    }
    let ours: HashSet<u64> = side.iter().map(|&(aid, _, _)| aid).collect();
    let breaks = m
        .breaks
        .iter()
        .filter(|(_, t)| !ours.contains(t))
        .map(|&(s, t)| (s, r.npc_kinds.get(&t).copied()))
        .collect();
    let breaks_left_out = m
        .breaks_left_out
        .iter()
        .filter(|(t, _)| !ours.contains(t))
        .map(|(_, n)| n)
        .sum();
    let (health, health_count) = health_points(r, m, &side, true);
    MeterView {
        target: if std::ptr::eq(e, &fights.current) {
            TargetView::live(fights)
        } else {
            None
        },
        health,
        health_count,
        id,
        start: m.start.unwrap_or(0.0),
        duration: if m.is_empty() { 0.0 } else { dur },
        total,
        hits: side.iter().map(|(_, _, a)| a.hits).sum(),
        crits: side.iter().map(|(_, _, a)| a.crits).sum(),
        dps: if m.is_empty() {
            0.0
        } else {
            total as f64 / dur
        },
        actor_count: side.len(),
        step: (k as f64 * TICK * 10.0).round() / 10.0,
        timeline,
        hit_timeline,
        actors,
        zone: e.zone,
        breaks,
        breaks_left_out,
    }
}

/// The same view with `step` seconds per point; `v.step` must divide it (the finest view can be
/// turned into any other).
pub fn restep(mut v: MeterView, step: f64) -> MeterView {
    let k = ((step / v.step).round() as usize).max(1);
    if k > 1 {
        v.timeline = regroup(&v.timeline, k);
        v.hit_timeline = regroup_hits(&v.hit_timeline, k);
        for a in &mut v.actors {
            a.timeline = regroup(&a.timeline, k);
            a.hit_timeline = regroup_hits(&a.hit_timeline, k);
        }
        v.step = (v.step * k as f64 * 10.0).round() / 10.0;
    }
    v
}

/// Damage of one skill over time, for the fight timeline.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SkillSeries {
    pub id: u32,
    pub total: u64,
    /// (point index, damage, hits, critical hits), for points with hits only.
    pub points: Vec<(u32, u64, u32, u32)>,
    /// In a detail cut at a point ([`cut_detail`]): damage and hits of the points left out before it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub before: Option<(u64, u32)>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ActorSeries {
    pub id: u64,
    /// Sparse (slot, rapid, powerful, double). Absent if unavailable.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub kinds: Option<Vec<(u32, u32, u32, u32)>>,
    pub skills: Vec<SkillSeries>,
    /// Who it is, with its numbers (no timelines): also for those past the view's [`MAX_ACTORS`].
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub actor: Option<ActorView>,
}

/// The analysis client limits groups only after ranking within its interval.
#[cfg(test)]
const MAX_DETAIL_ACTORS: usize = 200;

/// Per-skill damage over time of each actor on our side (also those past the view's [`MAX_ACTORS`]), for
/// the fight analysis.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TimelineDetail {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub selection: Option<crate::selection::Selection>,
    // shortcut-ok(F24): empty detail omits the array on both sides of the same wire format.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<HealthPoint>>", optional))]
    pub health: Vec<HealthPoint>,
    /// Seconds per point.
    pub step: f64,
    /// All sources, before each viewer's grouping and display limit.
    pub actors: Vec<ActorSeries>,
    /// Sources omitted by a recorded detail, if any.
    pub actors_left_out: u32,
    /// Set when cut ([`cut_detail`]): the first point sent.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub from: Option<u32>,
}

/// Points of `slots` (TICK slots) grouped `k` to a point.
fn group_points<T: Copy + std::ops::Add<Output = T>>(
    slots: impl Iterator<Item = (u32, T, u32, u32)>,
    k: u32,
) -> Vec<(u32, T, u32, u32)> {
    let mut out: Vec<(u32, T, u32, u32)> = vec![];
    for (s, d, h, c) in slots {
        let p = s / k;
        match out.last_mut() {
            Some(l) if l.0 == p => *l = (p, l.1 + d, l.2 + h, l.3 + c),
            _ => out.push((p, d, h, c)),
        }
    }
    out
}

/// ``step``: seconds per point (see [``step_ticks``]).
pub fn timeline_detail(fights: &Fights, e: &Fight, step: f64) -> TimelineDetail {
    timeline_detail_for(fights, e, step, &DisplayScope::All)
}
pub fn timeline_detail_for(
    fights: &Fights,
    e: &Fight,
    step: f64,
    scope: &DisplayScope,
) -> TimelineDetail {
    detail_and_duration(fights, e, step, scope).0
}

fn detail_and_duration(
    fights: &Fights,
    e: &Fight,
    step: f64,
    scope: &DisplayScope,
) -> (TimelineDetail, f64) {
    let k = step_ticks(step);
    let (r, m) = (fights.roster_of(e), e);
    let side = visible_party(r, m, scope);
    let dur = party_duration(m, &side);
    let total: u64 = side.iter().map(|(_, _, a)| a.total).sum();
    let actors = side
        .iter()
        .map(|&(id, kind, a)| {
            let mut skills: Vec<SkillSeries> = a
                .skills
                .iter()
                .map(|(sid, s)| SkillSeries {
                    id: *sid,
                    total: s.total,
                    points: group_points(
                        s.slots
                            .iter()
                            .map(|&(sl, d, h, c)| (sl, d, h as u32, c as u32)),
                        k as u32,
                    ),
                    before: None,
                })
                .collect();
            skills.sort_by_key(|s| Reverse(s.total));
            ActorSeries {
                id,
                kinds: matches!(kind, Role::Me | Role::Player).then(|| {
                    group_points(
                        a.hit_timeline
                            .iter()
                            .enumerate()
                            .filter_map(|(i, &[_, _, r, p, d])| {
                                (r | p | d != 0).then_some((i as u32, r as u32, p as u32, d as u32))
                            }),
                        k as u32,
                    )
                }),
                skills,
                actor: Some({
                    let mut actor = actor_view(r, m, id, kind, a, total, dur, None);
                    // A cast close to a selection boundary must not cross it through rounding.
                    let start = m.start.unwrap_or_default();
                    actor.casts = m
                        .casts
                        .get(&id)
                        .into_iter()
                        .flatten()
                        .map(|&(t, skill)| ((t - start).max(0.), skill))
                        .filter(|(t, _)| *t <= dur)
                        .collect();
                    actor.casts_left_out = m.casts_left_out.get(&id).copied().unwrap_or(0);
                    actor
                }),
            }
        })
        .collect();
    let detail = TimelineDetail {
        selection: None,
        health: health_points(r, m, &side, false).0,
        step: (k as f64 * TICK * 10.0).round() / 10.0,
        actors,
        actors_left_out: 0,
        from: None,
    };
    (detail, dur)
}

/// A consistent snapshot of the graph and the requested time interval.
pub fn analysis_detail(
    fights: &Fights,
    e: &Fight,
    step: f64,
    range: Option<[f64; 2]>,
) -> TimelineDetail {
    analysis_detail_for(fights, e, step, range, &DisplayScope::All)
}
pub fn analysis_detail_for(
    fights: &Fights,
    e: &Fight,
    step: f64,
    range: Option<[f64; 2]>,
    scope: &DisplayScope,
) -> TimelineDetail {
    let (mut d, duration) = detail_and_duration(fights, e, step, scope);
    if let Some(hits) = &e.hits {
        let start = e.start.unwrap_or_default();
        d.select(hits, start, duration, range);
    }
    d
}

/// `d` from point `from` on only, for a receiver that has it up to there: each skill keeps its points
/// from `from` and carries the sums of those it leaves out, for the receiver to check that what it has
/// before `from` is still so (damage can be moved between skills after the fact). Actors not in `have`
/// (new among those shown, or back after dropping out) are sent whole.
pub fn cut_detail(d: &mut TimelineDetail, from: u32, have: &[u64]) {
    let known = d.actors.iter_mut().filter(|a| have.contains(&a.id));
    for a in known {
        if let Some(points) = &mut a.kinds {
            points.retain(|p| p.0 >= from);
        }
        for s in &mut a.skills {
            let n = s.points.partition_point(|p| p.0 < from);
            let (dmg, hits) = s.points[..n]
                .iter()
                .fold((0u64, 0u32), |(d, h), p| (d + p.1, h + p.2));
            s.points.drain(..n);
            s.before = Some((dmg, hits));
        }
    }
    d.from = Some(from);
}

/// The same detail with ``step`` seconds per point; ``d.step`` must divide it.
pub fn restep_detail(mut d: TimelineDetail, step: f64) -> TimelineDetail {
    let k = ((step / d.step).round() as u32).max(1);
    if k > 1 {
        for a in &mut d.actors {
            if let Some(points) = &mut a.kinds {
                *points = group_points(points.iter().copied(), k);
            }
            for s in &mut a.skills {
                s.points = group_points(s.points.iter().copied(), k);
            }
        }
        d.step = (d.step * k as f64 * 10.0).round() / 10.0;
    }
    d
}

/// One fight's summary.
pub fn summary(fights: &Fights, e: &Fight) -> FightSummary {
    summaries_of(fights, std::iter::once(e), &DisplayScope::All).remove(0)
}

pub fn summaries(fights: &Fights) -> Vec<FightSummary> {
    summaries_for(fights, &DisplayScope::All)
}
pub fn summaries_for(fights: &Fights, scope: &DisplayScope) -> Vec<FightSummary> {
    summaries_of(fights, fights.all(), scope)
}

fn summaries_of<'a>(
    fights: &Fights,
    list: impl Iterator<Item = &'a Fight>,
    scope: &DisplayScope,
) -> Vec<FightSummary> {
    list.map(|e| {
        let r = fights.roster_of(e);
        let side = visible_party(r, e, scope);
        let top = side.first().map(|(id, _, _)| *id);
        FightSummary {
            id: e.id,
            start: e.start.unwrap_or(0.0),
            duration: party_duration(e, &side),
            total: side.iter().map(|(_, _, a)| a.total).sum(),
            hits: side.iter().map(|(_, _, a)| a.hits).sum(),
            actors: side.len(),
            zone: e.zone,
            top_actor: top,
            top_name: top.and_then(|id| r.names.get(&id).cloned()),
            player: side
                .iter()
                .find(|(_, k, _)| *k == Role::Me)
                .and_then(|(id, _, _)| r.names.get(id).cloned()),
            current: e.id == fights.current.id,
        }
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use mmk_proto::wire::{self, ActorKind as Kind, event::Kind as E};

    fn ev(k: E) -> wire::Event {
        wire::Event { kind: Some(k) }
    }

    fn hit(seq: u64, t: f64, src: u64, amount: u64) -> wire::Event {
        ev(E::Hit(wire::Hit {
            seq,
            t,
            src,
            dst: 9,
            source: crate::source_of(7),
            amount,
            flags: 1,
            ..Default::default()
        }))
    }

    fn health(t: f64, target: u64, current: Option<u64>) -> wire::Event {
        ev(E::TargetHealth(wire::TargetHealth {
            t,
            target,
            current,
            maximum: None,
            unreadable: current.is_none(),
        }))
    }

    #[test]
    fn target11_card_without_combat_or_recording() {
        for recording in [false, true] {
            let mut f = Fights::new(20.);
            f.set_recording(recording);
            let current = |f: &Fights| meter_view(f, &f.current, TICK, 6).target;
            let select = |target| ev(E::AimChange(wire::AimChange { t: 1., target }));
            let effect = |entity, instance| {
                ev(E::Effect(wire::Effect {
                    entity,
                    instance,
                    key: instance as u32,
                    ..Default::default()
                }))
            };
            f.event(&ev(E::TargetStatus(wire::TargetStatus {
                entity: 9,
                effects: vec![wire::Effect {
                    instance: 12,
                    key: 12,
                    ..Default::default()
                }],
                gone: false,
            })));
            f.event(&effect(10, 13));
            f.event(&health(0., 9, Some(77)));
            assert!(f.event(&select(Some(9))).updated);
            let v = current(&f).unwrap();
            assert_eq!(v.current.as_deref(), Some("77"));
            assert_eq!(v.effects, [12]);
            assert!(f.event(&effect(9, 14)).updated);
            f.event(&effect(9, 12));
            assert_eq!(current(&f).unwrap().effects, [12, 14]);
            assert!(
                f.event(&ev(E::EffectEnd(wire::EffectEnd {
                    entity: 9,
                    instance: 12,
                    t: 1.
                })))
                .updated
            );
            assert_eq!(current(&f).unwrap().effects, [14]);
            f.event(&select(Some(10)));
            assert_eq!(current(&f).unwrap().effects, [13]);
            assert!(f.event(&health(1., 10, Some(0))).updated);
            assert_eq!(current(&f).unwrap().current.as_deref(), Some("0"));
            f.event(&select(None));
            assert!(current(&f).is_none());
            f.event(&ev(E::TargetStatus(wire::TargetStatus {
                entity: 9,
                effects: vec![],
                gone: true,
            })));
            f.event(&select(Some(9)));
            let v = current(&f).unwrap();
            assert!(v.current.is_none() && v.effects.is_empty());
        }
    }

    #[test]
    fn health_of_engaged_targets() {
        let mut f = Fights::new(20.);
        for id in [9, 10] {
            f.event(&ev(E::Actor(wire::Actor {
                id,
                npc: Some(51),
                ..Default::default()
            })));
            f.event(&health(1., id, Some(100)));
        }
        f.event(&hit(1, 2., 4, 20));
        let live = meter_view(&f, &f.current, 1., 6);
        assert_eq!(live.health.len(), 1);
        assert_eq!((live.health[0].target, live.health[0].kind), (9, Some(51)));
        let mut other = hit(2, 3., 4, 10);
        if let Some(E::Hit(h)) = &mut other.kind {
            h.dst = 10;
        }
        f.event(&other);
        assert_eq!(meter_view(&f, &f.current, 1., 6).health.len(), 2);
        assert!(
            f.event(&ev(E::IdChanged(wire::IdChanged {
                t: 4.,
                old: 9,
                new: 11,
            })))
            .updated
        );
        let detail = timeline_detail(&f, &f.current, 1.);
        assert_eq!(
            detail.health.iter().map(|p| p.target).collect::<Vec<_>>(),
            [11, 10]
        );
        assert_eq!(detail.health[0].kind, Some(51));
        f.event(&ev(E::Zone(wire::Zone { t: 5., zone: 1 })));
        f.event(&hit(3, 6., 4, 1));
        let live = meter_view(&f, &f.current, 1., 6);
        assert!(live.health.is_empty());
        let json = serde_json::to_value(live).unwrap();
        assert!(json.get("health").is_none() && json.get("healthCount").is_none());
    }

    #[test]
    fn health_of_unengaged_targets_does_not_extend_the_replay() {
        let mut f = Fights::new(20.);
        f.event(&hit(1, 1., 4, 20));
        assert!(f.event(&health(2., 9, Some(80))).updated);
        assert!(!f.event(&health(8., 10, Some(90))).updated);
        assert_eq!(f.current.health.len(), 2);
    }

    #[test]
    fn health_late_monster_identity_refreshes_the_target() {
        let mut f = Fights::new(20.);
        f.event(&hit(1, 2., 4, 20));
        f.event(&health(3., 9, Some(80)));
        assert!(
            f.event(&ev(E::Actor(wire::Actor {
                id: 9,
                npc: Some(51),
                ..Default::default()
            })))
            .updated
        );
        assert_eq!(meter_view(&f, &f.current, 1., 6).health[0].kind, Some(51));
    }

    #[test]
    fn health_is_not_damage() {
        let mut f = Fights::new(20.);
        f.event(&health(1., 9, Some(100)));
        f.event(&hit(1, 2., 4, 20));
        let before = meter_view(&f, &f.current, 1., 6);
        for n in [80, 90, 0] {
            f.event(&health(4., 9, Some(n)));
        }
        let live = meter_view(&f, &f.current, 1., 6);
        assert_eq!(
            (live.hits, live.dps, live.total),
            (before.hits, before.dps, before.total)
        );
        assert_eq!(live.health_count, 4);
        assert_eq!(live.health[0].current.as_deref(), Some("0"));
        let detail = timeline_detail(&f, &f.current, 1.);
        assert_eq!(detail.health.len(), 4);
        assert_eq!(
            detail
                .health
                .iter()
                .map(|h| (h.t, h.current.as_deref()))
                .collect::<Vec<_>>(),
            [
                (-1., Some("100")),
                (2., Some("80")),
                (2., Some("90")),
                (2., Some("0"))
            ]
        );
        f.event(&health(5., 9, None));
        let unknown = meter_view(&f, &f.current, 1., 6);
        assert!(unknown.health[0].unreadable && unknown.health[0].current.is_none());
        f.event(&health(6., 9, Some(u64::MAX)));
        let restored = meter_view(&f, &f.current, 1., 6);
        let last = &restored.health[0];
        assert!(!last.unreadable && last.maximum.is_none());
        assert_eq!(last.current.as_deref(), Some("18446744073709551615"));
    }

    #[test]
    fn timeline_regrouped_to_the_step() {
        assert_eq!(step_ticks(1.0), 10);
        assert_eq!(step_ticks(0.2), 2);
        assert_eq!(step_ticks(0.0), 1);
        assert_eq!(regroup(&[1, 2, 3, 4, 5], 2), vec![3, 7, 5]);
    }

    #[test]
    fn only_the_top_actors_charted_and_our_own_always() {
        let mut f = Fights::new(20.0);
        // Us (id 4) last of four players, all hitting monster 9.
        f.event(&ev(E::Actor(wire::Actor {
            id: 4,
            kind: Kind::Self_ as i32,
            name: Some("me".into()),
            ..Default::default()
        })));
        for id in 1..4 {
            f.event(&ev(E::Actor(wire::Actor {
                id,
                kind: Kind::Player as i32,
                name: Some(format!("p{id}")),
                ..Default::default()
            })));
        }
        for (seq, (src, amount)) in [(1, 40), (2, 30), (3, 20), (4, 10)].into_iter().enumerate() {
            f.event(&hit(seq as u64, 0.1, src, amount));
            f.event(&ev(E::Cast(wire::Cast {
                t: 0.1,
                src,
                skill: 7,
            })));
        }
        let charted = |v: &MeterView| {
            v.actors
                .iter()
                .filter(|a| !a.timeline.is_empty())
                .map(|a| a.id)
                .collect::<Vec<_>>()
        };
        let all = meter_view(&f, &f.current, TICK, MAX_ACTORS);
        assert_eq!(charted(&all), [1, 2, 3, 4]);
        assert_eq!(all.actors[3].kind, Role::Me);
        assert_eq!(charted(&meter_view(&f, &f.current, TICK, 2)), [1, 2, 4]);
        // A saved view (made with all) capped when shown: the same as one made with the cap.
        let mut capped = all.clone();
        cap_timelines(&mut capped, 2);
        let made = meter_view(&f, &f.current, TICK, 2);
        assert_eq!(
            serde_json::to_value(&capped.actors).unwrap(),
            serde_json::to_value(&made.actors).unwrap()
        );
        let s = summaries(&f);
        assert_eq!(
            (
                s.len(),
                s[0].player.as_deref(),
                s[0].top_name.as_deref(),
                s[0].current
            ),
            (1, Some("me"), Some("p1"), true)
        );
    }

    #[test]
    fn scope10_identity_and_pet_control_every_projection() {
        let mut f = Fights::new(20.);
        f.keep_hits();
        for (id, name, kind, owner) in [
            (1, "me", Kind::Self_, None),
            (2, "other", Kind::Player, None),
            (3, "pet", Kind::Pet, Some(1)),
        ] {
            f.event(&ev(E::Actor(wire::Actor {
                id,
                name: Some(name.into()),
                kind: kind as i32,
                owner,
                pet: owner.map(|_| 30),
                ..Default::default()
            })));
        }
        for (seq, (src, amount)) in [(1, 100), (3, 20), (2, 50), (2, 30)]
            .into_iter()
            .enumerate()
        {
            let mut e = hit(seq as u64, 0.1, src, amount);
            if let Some(E::Hit(h)) = &mut e.kind {
                h.estimated = seq == 3;
            }
            f.event(&e);
        }
        let all = meter_view(&f, &f.current, TICK, MAX_ACTORS);
        let scope = DisplayScope::Personal(vec!["other".into()]);
        let personal = meter_view_for(&f, &f.current, TICK, MAX_ACTORS, &scope);
        assert_eq!((all.total, personal.total), (200, 120));
        assert_eq!(personal.actors.len(), 2);
        assert_eq!(
            analysis_detail_for(&f, &f.current, TICK, Some([0., 1.]), &scope)
                .actors
                .len(),
            2
        );
        assert_eq!(summaries_for(&f, &scope)[0].total, 120);
        std::sync::Arc::make_mut(&mut f.roster).self_ids.clear();
        assert_eq!(meter_view_for(&f, &f.current, TICK, 6, &scope).total, 80);
        assert!(visible_party(&f.roster, &f.current, &DisplayScope::Personal(vec![])).is_empty());
        std::sync::Arc::make_mut(&mut f.roster)
            .names
            .insert(1, "other".into());
        assert!(visible_party(&f.roster, &f.current, &scope).is_empty());
        assert_eq!(meter_view(&f, &f.current, TICK, 6).total, 200);
    }

    #[test]
    fn unreadable10_keeps_direct_hits_allies_and_replay() {
        let mut f = Fights::new(20.0);
        f.event(&ev(E::Actor(wire::Actor {
            id: 4,
            kind: Kind::Self_ as i32,
            name: Some("me".into()),
            ..Default::default()
        })));
        f.event(&ev(E::Actor(wire::Actor {
            id: 1,
            kind: Kind::Player as i32,
            name: Some("p1".into()),
            ..Default::default()
        })));
        f.event(&ev(E::Actor(wire::Actor {
            id: 5,
            kind: Kind::Pet as i32,
            pet: Some(30),
            owner: Some(4),
            ..Default::default()
        })));
        f.event(&ev(E::Actor(wire::Actor {
            id: 6,
            kind: Kind::Pet as i32,
            pet: Some(30),
            owner: Some(1),
            ..Default::default()
        })));
        for (seq, (src, amount)) in [(1, 10), (4, 40), (5, 5), (6, 7)].into_iter().enumerate() {
            f.event(&hit(seq as u64, 0.1, src, amount));
        }
        let v = meter_view(&f, &f.current, TICK, MAX_ACTORS);
        assert_eq!((v.actors.len(), v.total), (4, 62));
        // Monster 9, hit by all, turns out to hide its hit points.
        f.event(&ev(E::Actor(wire::Actor {
            id: 9,
            kind: Kind::Npc as i32,
            npc: Some(100),
            hp_hidden: Some(true),
            ..Default::default()
        })));
        let v = meter_view(&f, &f.current, TICK, MAX_ACTORS);
        assert_eq!((v.actors.len(), v.total), (4, 62));
        let s = summaries(&f);
        assert_eq!(
            (s[0].actors, s[0].total, s[0].top_name.as_deref()),
            (4, 62, Some("me"))
        );
        let mut old = f.snapshot(0.0);
        old.push(ev(E::Actor(wire::Actor {
            id: 9,
            kind: Kind::Npc as i32,
            hp_hidden: Some(true),
            ..Default::default()
        })));
        let inputs = [(1, 10), (4, 40), (5, 5), (6, 7)].map(|(src, n)| hit(src, 0.1, src, n));
        let saved = crate::record::replay(
            &crate::record::encode(&old),
            &crate::record::encode(&inputs),
            1,
            20.0,
        )
        .unwrap();
        assert_eq!(
            meter_view(&saved, &saved.current, TICK, MAX_ACTORS).total,
            v.total
        );
        f.event(&ev(E::TargetHealth(wire::TargetHealth {
            t: 0.3,
            target: 9,
            current: Some(0),
            ..Default::default()
        })));
        assert_eq!(meter_view(&f, &f.current, TICK, MAX_ACTORS).actors.len(), 4);
        assert!(
            !f.snapshot(0.4)
                .iter()
                .any(|e| matches!(&e.kind, Some(E::Actor(a)) if a.hp_hidden==Some(true)))
        );
    }

    #[test]
    fn finest_view_restepped() {
        let mut f = Fights::new(20.0);
        for (seq, (t, amount)) in [(0.0, 1), (0.15, 2), (1.05, 4)].into_iter().enumerate() {
            f.event(&hit(seq as u64, t, 1, amount));
        }
        let fine = meter_view(&f, &f.current, TICK, TIMELINE_ACTORS);
        assert_eq!(fine.timeline, vec![1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 4]);
        let d = restep_detail(timeline_detail(&f, &f.current, TICK), 1.0);
        assert_eq!(
            d.actors[0].skills[0].points,
            vec![(0, 3, 2, 2), (1, 4, 1, 1)]
        );
        let v = restep(fine, 1.0);
        assert_eq!(
            (v.step, v.timeline, v.hit_timeline),
            (
                1.0,
                vec![3, 4],
                vec![
                    HitPoint::Full([2, 2, 0, 0, 0, 0]),
                    HitPoint::Full([1, 1, 0, 0, 0, 0])
                ]
            )
        );
    }

    #[test]
    fn selection_exact_range() {
        let mut f = Fights::new(40.);
        f.keep_hits();
        f.event(&hit(1, 100., 1, 100));
        f.event(&hit(2, 110., 1, 900));
        let query = |f: &Fights, step, range| {
            let d = analysis_detail(f, &f.current, step, range);
            let s = d.selection.as_ref().unwrap();
            let amount = s
                .actors
                .as_ref()
                .unwrap_or(&d.actors)
                .iter()
                .flat_map(|a| &a.skills)
                .map(|sk| sk.total)
                .sum::<u64>();
            (amount, s.to - s.from, s.best)
        };
        for step in [0.1, 0.5, 1.] {
            assert_eq!(query(&f, step, None), (1000, 10., Some((0., 1000))));
            assert_eq!(query(&f, step, Some([10., 0.])), query(&f, step, None));
            assert_eq!(query(&f, step, Some([0.2, 1.2])), (0, 1., None));
        }
        assert_eq!(query(&f, 1., Some([12., 14.])), (0, 0., None));
        f.event(&hit(3, 105., 1, 300));
        f.event(&hit(4, 110., 1, 0));
        let left = query(&f, 1., Some([-1., 5.])).0;
        let right = query(&f, 1., Some([5., 20.])).0;
        assert_eq!((left, right), (100, 1200));
        f.event(&hit(5, 110., 1, 100));
        assert_eq!(
            query(&f, 0.5, Some([10., 5.])),
            (1300, 5., Some((5., 1300)))
        );
        f.event(&hit(6, 111., 1, 40));
        assert_eq!(query(&f, 0.5, Some([5., 10.])), (300, 5., Some((5., 300))));
    }

    #[test]
    fn selection_best_window() {
        let mut f = Fights::new(40.);
        f.keep_hits();
        for (i, (t, n)) in [(0., 1), (12., 100), (30., 1)].into_iter().enumerate() {
            f.event(&hit(i as u64 + 1, t, 1, n));
        }
        let pick = |range| {
            analysis_detail(&f, &f.current, 1., range)
                .selection
                .unwrap()
                .best
        };
        assert_eq!(pick(None), Some((12., 100)));
        assert_eq!(pick(Some([2., 12.])), None);
        assert_eq!(pick(Some([2., 12.5])), Some((2.5, 100)));
        assert_eq!(pick(Some([15., 30.])), Some((20., 1)));
    }

    #[test]
    fn detail_cut_at_a_point_carries_the_sums_before_it() {
        let mut d = TimelineDetail {
            selection: None,
            health: vec![],
            step: 1.0,
            actors: [1, 2]
                .map(|id| ActorSeries {
                    id,
                    kinds: None,
                    actor: None,
                    skills: vec![SkillSeries {
                        id: 7,
                        total: 15,
                        points: vec![(0, 3, 2, 0), (2, 4, 1, 1), (5, 8, 1, 0)],
                        before: None,
                    }],
                })
                .into(),
            actors_left_out: 0,
            from: None,
        };
        cut_detail(&mut d, 2, &[1, 3]);
        let s = &d.actors[0].skills[0];
        assert_eq!(
            (d.from, s.points.clone(), s.before),
            (Some(2), vec![(2, 4, 1, 1), (5, 8, 1, 0)], Some((3, 2)))
        );
        // An actor the receiver does not have: whole.
        let s = &d.actors[1].skills[0];
        assert_eq!((s.points.len(), s.before), (3, None));
        let json = serde_json::to_value(&d).unwrap();
        assert_eq!(
            (
                json["from"].clone(),
                json["actors"][0]["skills"][0]["before"].clone()
            ),
            (serde_json::json!(2), serde_json::json!([3, 2]))
        );
        // Uncut: neither is sent.
        let whole = serde_json::to_value(TimelineDetail {
            selection: None,
            health: vec![],
            from: None,
            actors: vec![],
            actors_left_out: 0,
            step: 1.0,
        })
        .unwrap();
        assert!(whole.get("from").is_none());
    }

    #[test]
    fn chart_includes_the_folded_leader_when_unowned_pets_are_hidden() {
        let sources = [
            (1, Role::Pet, 200, Some(99)),
            (2, Role::Player, 100, None),
            (3, Role::Player, 80, None),
            (4, Role::Pet, 70, Some(3)),
        ];
        let ids = chart_ids(sources.into_iter(), 1);
        assert!(ids.contains(&3) && ids.contains(&4));
    }

    #[test]
    fn owner_totals_determine_which_timelines_are_needed() {
        let mut f = Fights::new(20.);
        f.keep_hits();
        for id in 1..=35 {
            f.event(&ev(E::Actor(wire::Actor {
                id,
                kind: if id == 35 { Kind::Self_ } else { Kind::Player } as i32,
                name: Some(format!("p{id}")),
                ..Default::default()
            })));
        }
        std::sync::Arc::make_mut(&mut f.roster)
            .pets
            .extend([(36, (34, 8)), (37, (35, 7))]);
        for id in 1..=37 {
            let amount = match id {
                34 => 80,
                35 | 37 => 1,
                36 => 70,
                _ => 100,
            };
            f.event(&ev(E::Hit(wire::Hit {
                seq: id,
                t: 0.,
                src: id,
                dst: 400,
                amount,
                source: crate::source_of(7),
                ..Default::default()
            })));
        }
        let v = meter_view(&f, &f.current, 1., 1);
        let ids: Vec<_> = v
            .actors
            .iter()
            .filter(|a| !a.timeline.is_empty())
            .map(|a| a.id)
            .collect();
        assert_eq!(ids, [1, 34, 36, 35, 37]);
        let mut cached = meter_view(&f, &f.current, 1., MAX_ACTORS);
        cap_timelines(&mut cached, 1);
        assert_eq!(
            serde_json::to_value(&cached.actors).unwrap(),
            serde_json::to_value(&v.actors).unwrap()
        );
        let d = analysis_detail(&f, &f.current, 1., None).selection.unwrap();
        assert_eq!(
            d.by_actor.iter().find(|x| x.0 == 34).unwrap().2,
            Some((0., 150))
        );
    }

    #[test]
    fn what_a_view_leaves_out_is_counted() {
        let mut f = Fights::new(20.0);
        let mut actor = |id: u64, kind: Kind| {
            f.event(&ev(E::Actor(wire::Actor {
                id,
                kind: kind as i32,
                name: Some(format!("p{id}")),
                ..Default::default()
            })));
        };
        actor(1, Kind::Self_);
        for id in 2..=(MAX_DETAIL_ACTORS as u64 + 3) {
            actor(id, Kind::Player);
        }
        let (skills, targets) = (MAX_SKILLS as u32 + 2, MAX_TARGETS as u64 + 3);
        let mut seq = 0;
        let mut at = |f: &mut Fights, src: u64, skill: u32, dst: u64, amount: u64| {
            seq += 1;
            f.event(&ev(E::Hit(wire::Hit {
                seq,
                t: 0.1,
                src,
                dst: 1000 + dst,
                source: crate::source_of(skill),
                amount,
                ..Default::default()
            })));
        };
        // Us: the most damage, with more skills and targets than a view lists.
        for k in 0..skills.max(targets as u32) {
            at(&mut f, 1, 1 + k % skills, k as u64 % targets, 1000);
        }
        for id in 2..=(MAX_DETAIL_ACTORS as u64 + 3) {
            at(&mut f, id, 1, 0, 10);
        }
        // Breaks and our skill uses past what the fight keeps (one of the breaks on one of ours: not shown).
        f.current.breaks_left_out = [(1000, 2), (2, 5)].into();
        f.current.casts_left_out = [(1, 4), (3, 6)].into();
        let v = meter_view(&f, &f.current, TICK, 1);
        let me = &v.actors[0];
        assert_eq!(me.kind, Role::Me);
        assert_eq!((me.skills.len(), me.skills_left_out), (MAX_SKILLS, 2));
        assert_eq!((me.targets.len(), me.targets_left_out), (MAX_TARGETS, 3));
        assert_eq!(me.casts_left_out, 4);
        // 3 is not charted: neither its uses nor what was left out of them are sent.
        let p3 = v.actors.iter().find(|a| a.id == 3).unwrap();
        assert_eq!((p3.casts.len(), p3.casts_left_out), (0, 0));
        assert_eq!(v.breaks_left_out, 2);
        assert_eq!(v.actors.len(), MAX_DETAIL_ACTORS + 3);
        let d = timeline_detail(&f, &f.current, TICK);
        assert_eq!(
            (d.actors.len(), d.actors_left_out),
            (MAX_DETAIL_ACTORS + 3, 0)
        );
    }
}
