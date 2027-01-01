//! What capturing tracks and saves.
//!
//! [`Tracker::connect`] and [`apply_at`] are the one way the core's output becomes fights and saved
//! records: live capture (engine.rs), a history made again from captures (rebuild.rs) and the history tests all
//! go through them, so a history made again is what live would have saved.

use crate::history::{History, Pending};
use crate::mmk_core::Core;
use mmk_meter::view::{MeterView, meter_view};
use mmk_meter::{Fight, Fights};
use mmk_proto::wire::{self, event::Kind, request};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::mpsc::Receiver;

/// What handling a message changed.
#[derive(Clone, Copy, Debug, Default)]
pub struct Change {
    /// Numbers of the fight going on or the live target.
    pub updated: bool,
    /// A fight closed.
    pub closed: bool,
    /// Where we are or who is who (worth saving for the next run).
    pub world: bool,
    /// Our characters' missions (worth saving and showing).
    pub progress: bool,
    /// Lines said in the guild channel, new to the log.
    pub chat: bool,
    /// The verified character key or zone changed.
    pub character: bool,
    /// What the minimap shows.
    pub map: bool,
}

impl Change {
    fn add(&mut self, e: &wire::Event, c: mmk_meter::Change) {
        self.updated |= c.updated;
        self.closed |= c.closed;
        self.world |= matches!(
            e.kind,
            Some(
                Kind::Zone(_)
                    | Kind::Actor(_)
                    | Kind::IdChanged(_)
                    | Kind::SelfNamed(_)
                    | Kind::CoreReset(_)
            )
        );
    }
}

/// What the core sent besides facts.
#[derive(Debug, Default)]
pub struct News {
    /// How it goes, the latest.
    pub status: Option<wire::Status>,
    /// Captured packets, to record (`SetOptions.tap`).
    pub raw: Vec<wire::RawPacket>,
    /// Capturing ended with this error.
    pub ended: Option<String>,
    /// Times the core started over after a fault of its own (`CoreReset`).
    pub core_resets: u64,
}

/// What [`apply`] changed, and what it leaves to save once the tracker is unlocked ([`Applied::save`]).
#[derive(Default)]
pub struct Applied {
    /// Small, ordered facts for the notification worker. Never from a replay.
    pub abyss: Vec<crate::abyss::Input>,
    pub change: Change,
    /// Packet time of the last facts.
    pub last_t: Option<f64>,
    /// Our characters' missions, when they changed.
    pub progress: Option<crate::progress::Progress>,
    /// Whether `progress` may be written (the file it was read from could be opened).
    pub progress_writable: bool,
    /// Guild channel lines new to the log (to keep and show).
    pub chat: Vec<crate::chat::Fresh>,
    /// The current character key and zone when either changed.
    pub character: Option<crate::character::Character>,
    /// The minimap's view, when it changed.
    pub map: Option<crate::map::MapView>,
    pending: Option<Pending>,
    named: Vec<(u32, String, Option<u32>)>,
}

impl Applied {
    /// The saved fights changed (one closed, or ours was named).
    pub fn history_changed(&self) -> bool {
        self.change.closed || !self.named.is_empty()
    }

    /// Write what the facts closed or named to `history` (its own thread does the writing).
    pub fn save(&mut self, history: &History) {
        if let Some(p) = self.pending.take() {
            history.record(p);
        }
        let named = std::mem::take(&mut self.named);
        if !named.is_empty() {
            history.name_self(named);
        }
    }
}

/// Only the display facts absent from the meter. Kept in memory until the effect ends.
#[derive(Clone, Copy)]
struct ObservedEffect {
    caster: u64,
    stacks: u32,
}

impl From<&wire::Effect> for ObservedEffect {
    fn from(e: &wire::Effect) -> Self {
        Self {
            caster: e.caster,
            stacks: e.stacks,
        }
    }
}

#[derive(Default)]
struct LiveEffects {
    by_entity: HashMap<u64, HashMap<u64, ObservedEffect>>,
    past_update: Option<u64>,
}

impl LiveEffects {
    // Keep observations that precede selection. The meter alone decides which target
    // and effects are visible. A partial health marker is not an effect snapshot.
    // Report a caster handover even when no combat actor or target was renamed.
    fn observe(&mut self, e: &wire::Event) -> bool {
        let mut caster_moved = false;
        let past = self.past_update.take();
        match e.kind.as_ref() {
            Some(Kind::Zone(_) | Kind::CoreReset(_)) => self.by_entity.clear(),
            Some(Kind::TargetStatus(s)) => {
                if s.past_update_follows {
                    self.past_update = Some(s.entity);
                } else if s.gone || s.identity_lost {
                    self.by_entity.remove(&s.entity);
                } else if s.health_part() == wire::target_status::HealthPart::Full {
                    self.by_entity.remove(&s.entity);
                    for effect in &s.effects {
                        self.by_entity
                            .entry(s.entity)
                            .or_default()
                            .insert(effect.instance, effect.into());
                    }
                }
            }
            Some(Kind::Effect(effect)) if past != Some(effect.entity) => {
                self.by_entity
                    .entry(effect.entity)
                    .or_default()
                    .insert(effect.instance, effect.into());
            }
            Some(Kind::EffectEnd(end)) if past != Some(end.entity) => {
                if let Some(effects) = self.by_entity.get_mut(&end.entity) {
                    effects.remove(&end.instance);
                    if effects.is_empty() {
                        self.by_entity.remove(&end.entity);
                    }
                }
            }
            Some(Kind::IdChanged(id)) if id.old != id.new => {
                self.by_entity.remove(&id.new);
                if let Some(effects) = self.by_entity.remove(&id.old) {
                    self.by_entity.insert(id.new, effects);
                }
                for effect in self
                    .by_entity
                    .values_mut()
                    .flat_map(|effects| effects.values_mut())
                {
                    if effect.caster == id.old {
                        effect.caster = id.new;
                        caster_moved = true;
                    }
                }
            }
            _ => {}
        }
        caster_moved
    }
}

#[derive(Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct EffectInfo {
    mine: bool,
    stacks: u32,
}

/// The selected target's display data travels with its exact frame, including when
/// the web feed coalesces several frames. No source IDs are sent to viewers.
#[derive(Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MeterDisplay {
    #[serde(flatten)]
    pub view: MeterView,
    /// Monotonic host seconds, shared by desktop and web for FIFO frame timing.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub frame_time: Option<f64>,
    /// By effect instance on the target in this frame.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    target_effects: Option<HashMap<String, EffectInfo>>,
}

impl From<MeterView> for MeterDisplay {
    fn from(view: MeterView) -> Self {
        Self {
            view,
            frame_time: None,
            target_effects: None,
        }
    }
}

pub struct Tracker {
    pub fights: Fights,
    effects: LiveEffects,
    pub source: crate::history::Source,
    /// Our characters' daily and weekly missions.
    pub progress: crate::progress::Book,
    /// The guild channel's lines heard.
    pub chat: crate::chat::ChatBook,
    /// Our character now.
    pub character: crate::character::Book,
    /// Where we and our party are.
    pub map: crate::map::Book,
    /// Whose game it is, as the core last told (character key, realm), until taken (`take_identity`). Not kept in fights.
    identity: Option<(u64, u32)>,
    /// Verified on the current live connection only, never restored from the saved character list.
    live_since: Option<f64>,
}

impl Tracker {
    pub fn new(idle: f64) -> Self {
        Self {
            fights: Fights::new(idle),
            effects: LiveEffects::default(),
            source: Default::default(),
            progress: Default::default(),
            chat: Default::default(),
            character: Default::default(),
            map: Default::default(),
            identity: None,
            live_since: None,
        }
    }

    pub fn live_login(&self) -> Option<(String, f64)> {
        Some((self.character.now.id.clone()?, self.live_since?))
    }

    pub fn clear_login(&mut self) {
        self.live_since = None;
    }

    pub fn reset_live_targets(&mut self) -> bool {
        self.effects = LiveEffects::default();
        self.fights.reset_live_targets()
    }

    pub fn display(&self, fight: &Fight, step: f64, chart: usize) -> MeterDisplay {
        let view = meter_view(&self.fights, fight, step, chart);
        let target_effects = view.target.as_ref().and_then(|target| {
            let known = self.effects.by_entity.get(&target.id)?;
            Some(
                target
                    .effects
                    .iter()
                    .filter_map(|effect| {
                        let id = effect.instance.parse::<u64>().ok()?;
                        let fact = known.get(&id)?;
                        Some((
                            effect.instance.clone(),
                            EffectInfo {
                                mine: fact.caster != 0
                                    && self.fights.roster.self_ids.contains(&fact.caster),
                                stacks: fact.stacks,
                            },
                        ))
                    })
                    .collect(),
            )
        });
        MeterDisplay {
            view,
            frame_time: None,
            target_effects,
        }
    }

    /// Whose game it is, if the core told it since last asked: (character key, realm).
    pub fn take_identity(&mut self) -> Option<(u64, u32)> {
        self.identity.take()
    }

    /// Receive all batches. The recording preference controls only captured packets.
    pub fn connect(dec: &Core, tap: bool) -> Result<Receiver<wire::Events>, String> {
        let (tx, rx) = std::sync::mpsc::channel();
        dec.ask(request::Kind::SetOptions(wire::SetOptions { tap }))?;
        dec.set_sink(Some(tx));
        Ok(rx)
    }

    /// Undo [`Tracker::connect`].
    pub fn disconnect(dec: &Core) {
        dec.set_sink(None);
    }

    /// What [`apply_at`] gathers once every batch is counted: the fight going on closed once idle `now` (if given),
    /// and what changed made ready to show and save.
    fn applied(&mut self, a: &mut Applied, now: Option<f64>, map: bool) {
        if let Some(now) = now {
            a.change.closed |= self.fights.close_idle(now);
        }
        a.map = map.then(|| self.map.view());
        a.character = a.change.character.then(|| self.character.now.clone());
        a.progress = a.change.progress.then(|| self.progress.progress.clone());
        a.progress_writable = self.progress.writable();
        a.chat = self.chat.take_new();
        a.named = self.fights.take_named();
        let outs = self.fights.take_records();
        a.pending = (!outs.is_empty()).then(|| History::pending(outs, &self.fights, &self.source));
    }

    /// As the app starts anew (rebuild.rs): the fight going on closes, and who is who is not known until told
    /// again. What it closed is to be saved.
    pub fn restart(&mut self) -> Applied {
        self.effects = LiveEffects::default();
        self.fights.restart();
        let outs = self.fights.take_records();
        Applied {
            pending: (!outs.is_empty()).then(|| History::pending(outs, &self.fights, &self.source)),
            ..Default::default()
        }
    }

    /// The end of capturing for good (rebuild.rs): the fight going on closes, to be saved.
    pub fn finish(&mut self) -> Applied {
        self.fights.split();
        let outs = self.fights.take_records();
        Applied {
            pending: (!outs.is_empty()).then(|| History::pending(outs, &self.fights, &self.source)),
            ..Default::default()
        }
    }

    /// The game's tables came: which zones are open-world fields (not counted unless `record_fields`), which are the
    /// fields' boss maps (always counted; split as fields are, see `Fights::keeps_going`), and which
    /// monsters are bosses (a fight starts anew at one, see `Fights::bosses`). Live
    /// (game.rs) and rebuild.rs both go through here, so a history made again from captures leaves out the
    /// fights live leaves out.
    pub fn use_game(&mut self, g: &wire::GameData) {
        self.fights.fields = g.field_zones.iter().copied().collect();
        self.fights.field_boss_zones = g.field_boss_zones.iter().copied().collect();
        self.fights.bosses = g.boss_monsters.iter().copied().collect();
        self.fights.field_bosses = g.field_boss_monsters.iter().copied().collect();
    }

    /// [`apply_at`] for tests without a profile store.
    #[cfg(test)]
    pub fn apply(
        &mut self,
        batches: impl IntoIterator<Item = wire::Events>,
        news: &mut News,
    ) -> Applied {
        let t = Mutex::new(std::mem::replace(self, Tracker::new(0.0)));
        let a = apply_at(&t, batches, news, None, |_| false);
        *self = t.into_inner();
        a
    }

    /// Facts made by hand (tests), counted as the core's.
    #[cfg(test)]
    pub fn facts(&mut self, evs: Vec<wire::Event>) -> Change {
        self.count(evs, None, |_| false)
    }

    pub(crate) fn count(
        &mut self,
        evs: Vec<wire::Event>,
        live: Option<f64>,
        mut identified: impl FnMut(&mut Self) -> bool,
    ) -> Change {
        let mut c = Change::default();
        for e in &evs {
            if let Some(Kind::SelfIdentity(s)) = &e.kind {
                // The key belongs to personal state only. Apply it between the snapshots it separates.
                if self
                    .character
                    .now
                    .id
                    .as_ref()
                    .is_some_and(|id| *id != s.character_id.to_string())
                {
                    c.updated |= self.reset_live_targets();
                    self.clear_login();
                }
                if self.live_since.is_none() {
                    self.live_since = live;
                }
                self.identity = Some((s.character_id, s.realm));
                c.progress |= identified(self);
                c.world = true;
            } else {
                if matches!(e.kind, Some(Kind::CoreReset(_))) {
                    self.clear_login();
                }
                c.updated |= self.effects.observe(e);
                // The caster of a live effect may be reclassified before combat starts.
                if let Some(Kind::Actor(a)) = &e.kind {
                    c.updated |= self.fights.roster.self_ids.contains(&a.id);
                }
                let x = self.fights.event(e);
                c.add(e, x);
                c.chat |= self.chat.event(e);
                c.map |= self.map.event(e);
                // A tentative combat actor cannot name a personal profile.
                if matches!(&e.kind, Some(Kind::Actor(a)) if a.kind == wire::ActorKind::Self_ as i32)
                {
                    continue;
                }
            }
            c.progress |= self.progress.event(e);
            c.character |= self.character.event(e);
        }
        c
    }
}

/// What the core sent, in order: its facts counted, the records of the fights they open, grow or close made ready
/// to save, and its other news set aside. At each verified key, `identified` selects the personal records.
/// With `now` (live only: the clock of the packets' times) the fight going on closes once it was
/// idle that long, as it would when the next hit came.
///
/// A batch with fields alone does not advance the fight clock.
pub fn apply_at(
    tracker: &Mutex<Tracker>,
    batches: impl IntoIterator<Item = wire::Events>,
    news: &mut News,
    now: Option<f64>,
    mut identified: impl FnMut(&mut Tracker) -> bool,
) -> Applied {
    let mut a = Applied::default();
    let mut progress = false;
    let mut character = false;
    let mut map = false;
    use crate::abyss::{Input, Origin};
    let origin = if now.is_some() {
        Origin::Live
    } else {
        Origin::Replay
    };
    for mut b in batches {
        b.events.retain_mut(|e| {
            // Preserve boundaries in the same pass that consumes status messages.
            if origin == Origin::Live {
                match &e.kind {
                    Some(Kind::Abyss(s)) => a.abyss.push(Input::Signal(s.clone(), origin)),
                    Some(Kind::SelfIdentity(i)) => a.abyss.push(Input::Identity(i.character_id)),
                    Some(Kind::Records(_)) => a.abyss.push(Input::Synced),
                    Some(Kind::CoreReset(_) | Kind::CaptureEnded(_)) => a.abyss.push(Input::Reset),
                    Some(Kind::Status(s)) if s.flows == 0 => a.abyss.push(Input::Reset),
                    _ => {}
                }
            }
            match &mut e.kind {
                Some(Kind::Status(s)) => {
                    if s.flows == 0 {
                        tracker.lock().clear_login();
                    }
                    news.status = Some(std::mem::take(s));
                    false
                }
                Some(Kind::RawPacket(p)) => {
                    news.raw.push(std::mem::take(p));
                    false
                }
                Some(Kind::CaptureEnded(c)) => {
                    news.ended = Some(std::mem::take(&mut c.error));
                    false
                }
                Some(Kind::CoreReset(r)) => {
                    // Kept for the meter and the minimap: each forgets who is who.
                    crate::log::warn(format_args!("core: started over: {}", r.error));
                    news.core_resets += 1;
                    true
                }
                _ => true,
            }
        });
        if b.events.is_empty() {
            continue;
        }
        a.last_t = Some(b.t);
        let mut t = tracker.lock();
        let c = t.count(b.events, now, &mut identified);
        a.change.updated |= c.updated;
        a.change.closed |= c.closed;
        a.change.world |= c.world;
        progress |= c.progress;
        character |= c.character;
        map |= c.map;
    }
    a.change.progress = progress;
    a.change.character = character;
    tracker.lock().applied(&mut a, now, map);
    a
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn our_missions_are_kept_by_the_key_the_core_tells_though_it_is_not_counted() {
        let mut tr = Tracker::new(10.0);
        let ev = |k| wire::Event { kind: Some(k) };
        let c = tr.facts(vec![
            ev(Kind::SelfIdentity(wire::SelfIdentity {
                t: 0.0,
                character_id: 10,
                realm: 1,
            })),
            ev(Kind::Missions(wire::Missions {
                t: 5.0,
                snapshot: true,
                daily: vec![wire::Mission {
                    key: 7,
                    count: 1,
                    rewarded: false,
                }],
                ..Default::default()
            })),
        ]);
        assert!(c.progress);
        assert_eq!(tr.take_identity(), Some((10, 1)));
        let p = &tr.progress.progress.characters;
        assert_eq!((p.len(), p[0].id.as_str()), (1, "10"));
    }

    fn zone(t: f64, zone: u32) -> wire::Event {
        wire::Event {
            kind: Some(Kind::Zone(wire::Zone { t, zone })),
        }
    }

    fn hit(seq: u64, t: f64) -> wire::Event {
        wire::Event {
            kind: Some(Kind::Hit(wire::Hit {
                seq,
                t,
                src: 1,
                dst: 9,
                source: Some(wire::HitSource {
                    of: Some(wire::hit_source::Of::Skill(5)),
                }),
                amount: 10,
                ..Default::default()
            })),
        }
    }

    fn aim() -> wire::Event {
        wire::Event {
            kind: Some(Kind::AimChange(wire::AimChange {
                target: Some(9),
                ..Default::default()
            })),
        }
    }

    pub(crate) fn confirmed() -> wire::Event {
        wire::Event {
            kind: Some(Kind::AttackTarget(wire::AttackTarget {
                target: Some(9),
                instance: 1,
                ..Default::default()
            })),
        }
    }

    #[test]
    fn attack_target_effects_ignore_delayed_and_health_only_updates() {
        use wire::target_status::HealthPart;
        let mut t = Tracker::new(5.);
        let ev = |kind| wire::Event { kind: Some(kind) };
        let effect = wire::Effect {
            entity: 9,
            instance: 1,
            key: 13,
            caster: 7,
            stacks: 4,
            ..Default::default()
        };
        let status = |s| ev(Kind::TargetStatus(s));
        let actor = |id, kind| {
            ev(Kind::Actor(wire::Actor {
                id,
                kind,
                ..Default::default()
            }))
        };
        let past = status(wire::TargetStatus {
            entity: 9,
            past_update_follows: true,
            ..Default::default()
        });
        let end = ev(Kind::EffectEnd(wire::EffectEnd {
            entity: 9,
            instance: 1,
            ..Default::default()
        }));
        let check = |t: &Tracker, mine, stacks| {
            let display = t.display(&t.fights.current, 1., 6);
            let effects = display.target_effects.unwrap();
            assert_eq!(effects.len(), 1);
            assert_eq!((effects["1"].mine, effects["1"].stacks), (mine, stacks));
        };
        let applied = t.apply(
            [wire::Events {
                events: vec![
                    aim(),
                    confirmed(),
                    ev(Kind::Effect(effect)),
                    status(wire::TargetStatus {
                        entity: 9,
                        health_part: HealthPart::CurrentOnly as i32,
                        ..Default::default()
                    }),
                    ev(Kind::TargetHealth(wire::TargetHealth {
                        target: 9,
                        current: Some(50),
                        ..Default::default()
                    })),
                    past.clone(),
                    ev(Kind::Effect(wire::Effect {
                        stacks: 99,
                        ..effect
                    })),
                    past,
                    end.clone(),
                ],
                ..Default::default()
            }],
            &mut News::default(),
        );
        assert!(applied.change.updated);
        check(&t, false, 4);
        // Late identification and corrections affect the existing instance without a new hit.
        assert!(
            t.facts(vec![actor(7, wire::ActorKind::Self_ as i32)])
                .updated
        );
        check(&t, true, 4);
        assert!(
            t.facts(vec![actor(7, wire::ActorKind::Player as i32)])
                .updated
        );
        check(&t, false, 4);
        t.facts(vec![
            ev(Kind::Effect(wire::Effect {
                caster: 8,
                stacks: 25,
                ..effect
            })),
            actor(8, wire::ActorKind::Self_ as i32),
        ]);
        check(&t, true, 25);
        let handover = |old, new| ev(Kind::IdChanged(wire::IdChanged { old, new, t: 3. }));
        assert!(t.facts(vec![handover(8, 10)]).updated);
        t.facts(vec![actor(10, wire::ActorKind::Player as i32)]);
        check(&t, false, 25);
        t.facts(vec![handover(9, 11)]);
        check(&t, false, 25);
        t.facts(vec![handover(11, 9), end]);
        assert!(t.display(&t.fights.current, 1., 6).target_effects.is_none());
    }

    #[test]
    fn attack_target_effects_drop_replaced_instances_and_clear_on_reset() {
        let ev = |kind| wire::Event { kind: Some(kind) };
        let effect = wire::Effect {
            entity: 9,
            instance: 12,
            key: 17,
            caster: 7,
            stacks: 4,
            ..Default::default()
        };
        let snapshot = |effects| {
            ev(Kind::TargetStatus(wire::TargetStatus {
                entity: 9,
                effects,
                ..Default::default()
            }))
        };
        let identity = |character_id| {
            ev(Kind::SelfIdentity(wire::SelfIdentity {
                character_id,
                ..Default::default()
            }))
        };
        let mut t = Tracker::new(5.);
        t.facts(vec![
            aim(),
            confirmed(),
            snapshot(vec![effect]),
            snapshot(vec![wire::Effect {
                instance: 13,
                ..effect
            }]),
        ]);
        let current = t.display(&t.fights.current, 1., 6).target_effects.unwrap();
        assert!(current.contains_key("13") && !current.contains_key("12"));
        for clear in [
            snapshot(vec![]),
            ev(Kind::TargetStatus(wire::TargetStatus {
                entity: 9,
                identity_lost: true,
                ..Default::default()
            })),
            ev(Kind::TargetStatus(wire::TargetStatus {
                entity: 9,
                gone: true,
                ..Default::default()
            })),
            identity(2),
            zone(4., 77),
            ev(Kind::CoreReset(Default::default())),
        ] {
            t.facts(vec![
                identity(1),
                aim(),
                confirmed(),
                snapshot(vec![effect]),
                clear,
            ]);
            assert!(t.effects.by_entity.is_empty());
            assert!(t.display(&t.fights.current, 1., 6).target_effects.is_none());
        }
        t.facts(vec![aim(), confirmed(), snapshot(vec![effect])]);
        t.reset_live_targets();
        assert!(t.effects.by_entity.is_empty());
        t.facts(vec![aim(), confirmed(), snapshot(vec![effect])]);
        t.restart();
        assert!(t.effects.by_entity.is_empty());
    }

    #[test]
    fn attack_target_without_hit() {
        let t = Mutex::new(Tracker::new(5.));
        t.lock().facts(vec![hit(1, 2.), aim()]);
        let clear = wire::Event {
            kind: Some(Kind::AttackTarget(Default::default())),
        };
        for event in [confirmed(), clear] {
            let batch = wire::Events {
                t: 90.,
                events: vec![event],
                ..Default::default()
            };
            let a = apply_at(&t, [batch], &mut News::default(), None, |_| false);
            assert!(a.change.updated && !a.change.closed && !a.history_changed());
            assert!(a.pending.is_none() && !a.change.world);
            assert_eq!(t.lock().fights.current.active, 2.);
        }
        let a = apply_at(&t, [], &mut News::default(), Some(90.), |_| false);
        assert!(a.change.closed);
    }

    #[test]
    fn attack_target_changes_character_only_on_a_different_key() {
        let mut t = Tracker::new(5.);
        let card =
            |t: &Tracker| mmk_meter::view::meter_view(&t.fights, &t.fights.current, 1., 6).target;
        let identity = |character_id, realm| wire::Event {
            kind: Some(Kind::SelfIdentity(wire::SelfIdentity {
                character_id,
                realm,
                t: 1.,
            })),
        };
        let hp = wire::Event {
            kind: Some(Kind::TargetHealth(wire::TargetHealth {
                target: 9,
                current: Some(42),
                ..Default::default()
            })),
        };
        t.facts(vec![aim(), hp, confirmed(), identity(11, 0)]);
        t.take_identity();
        t.facts(vec![identity(11, 1)]);
        assert_eq!(card(&t).unwrap().current.as_deref(), Some("42"));
        t.take_identity();
        assert!(t.facts(vec![identity(12, 1)]).updated);
        t.facts(vec![confirmed()]);
        assert!(card(&t).is_none());
        t.facts(vec![aim(), confirmed()]);
        assert!(card(&t).unwrap().current.is_none());
    }

    #[test]
    fn decoded_only_leaves_fight_alone() {
        let t = Mutex::new(Tracker::new(5.));
        t.lock().facts(vec![hit(1, 2.)]);
        let batch = wire::Events {
            t: 90.,
            events: vec![],
            decoded: Some(wire::DecodedFrame::default()),
        };
        let a = apply_at(&t, [batch.clone()], &mut News::default(), None, |_| false);
        assert_eq!(a.last_t, None);
        assert!(!a.change.updated && !a.change.closed);
        assert_eq!(t.lock().fights.current.active, 2.);
        let a = apply_at(&t, [batch], &mut News::default(), Some(90.), |_| false);
        assert!(a.change.closed);
    }

    #[test]
    fn the_games_field_zones_are_left_out_unless_recorded() {
        let game = wire::GameData {
            field_zones: vec![7],
            ..Default::default()
        };
        let mut t = Tracker::new(20.0);
        t.use_game(&game);
        t.facts(vec![zone(0.0, 7), hit(1, 1.0)]);
        assert!(t.fights.current.is_empty());
        t.facts(vec![zone(2.0, 8), hit(2, 3.0)]);
        assert_eq!(t.fights.current.total(), 10);

        let mut t = Tracker::new(20.0);
        t.use_game(&game);
        t.fights.record_fields = true;
        t.facts(vec![zone(0.0, 7), hit(1, 1.0)]);
        assert_eq!(t.fights.current.total(), 10);
    }

    #[test]
    fn identity_and_hits_are_consumed_together() {
        let mut t = Tracker::new(20.);
        let me = wire::Event {
            kind: Some(Kind::SelfIdentity(wire::SelfIdentity {
                t: 0.,
                character_id: 10,
                realm: 1,
            })),
        };
        let batch = wire::Events {
            t: 1.,
            events: vec![me, hit(1, 1.)],
            decoded: Some(wire::DecodedFrame::default()),
        };
        let applied = t.apply([batch], &mut News::default());
        assert_eq!(t.take_identity(), Some((10, 1)));
        assert_eq!(t.character.now.id.as_deref(), Some("10"));
        assert_eq!(applied.character.unwrap().id.as_deref(), Some("10"));
        assert!(applied.change.world);
        assert_eq!(t.fights.current.total(), 10);
    }

    fn me(id: u64) -> Kind {
        Kind::SelfIdentity(wire::SelfIdentity {
            character_id: id,
            ..Default::default()
        })
    }

    #[test]
    fn summon_login_requires_a_verified_live_identity() {
        let ev = |kind| wire::Event { kind: Some(kind) };
        let mut tracker = Tracker::new(20.);
        tracker.count(vec![ev(me(11))], None, |_| false);
        assert!(tracker.live_login().is_none());
        tracker.count(vec![ev(me(11))], Some(40.), |_| false);
        tracker.count(vec![ev(me(11))], Some(50.), |_| false);
        assert_eq!(tracker.live_login(), Some(("11".into(), 40.)));
        tracker.count(vec![ev(me(12))], Some(60.), |_| false);
        assert_eq!(tracker.live_login(), Some(("12".into(), 60.)));
        let tracker = Mutex::new(tracker);
        let status = wire::Events {
            events: vec![ev(Kind::Status(Default::default()))],
            ..Default::default()
        };
        apply_at(&tracker, [status], &mut News::default(), Some(61.), |_| {
            false
        });
        assert!(tracker.lock().live_login().is_none());
    }

    fn inventory(bag: u32) -> Kind {
        Kind::Records(wire::Records {
            t: 2.,
            inventory: Some(wire::InventoryRecords {
                items: vec![wire::ItemStock {
                    key: 7,
                    bag,
                    account_storage: 2,
                    character_storage: 3,
                }],
                wallet: vec![wire::MoneyStock {
                    money: 16,
                    amount: 22,
                }],
                ..Default::default()
            }),
            ..Default::default()
        })
    }

    fn facts(kinds: Vec<Kind>) -> wire::Events {
        wire::Events {
            t: 2.,
            events: kinds
                .into_iter()
                .map(|kind| wire::Event { kind: Some(kind) })
                .collect(),
            decoded: None,
        }
    }

    #[test]
    fn character_snapshot_separates_verified_identity_from_inventory_updates() {
        let mut t = Tracker::new(20.);
        let mut news = News::default();
        let key = u64::MAX - 1;
        let initial = t.apply(
            [facts(vec![
                me(key),
                Kind::Zone(wire::Zone { zone: 7, t: 1. }),
            ])],
            &mut news,
        );
        assert_eq!(
            serde_json::to_value(initial.character.unwrap()).unwrap(),
            serde_json::json!({"id": key.to_string(), "zone": 7})
        );

        let update = Kind::Character(wire::CharacterState {
            bag: Some(wire::Load {
                weight: Some(3.5),
                capacity: Some(12.),
            }),
            equipment_known: true,
            ..Default::default()
        });
        let changed = t.apply([facts(vec![update.clone()])], &mut news);
        assert!(changed.character.is_none());
        let progress = changed.progress.unwrap();
        let kept = &progress.characters[0];
        assert_eq!(kept.id, key.to_string());
        let bag = kept.loads.as_ref().unwrap().bag.unwrap();
        assert_eq!((bag.weight, bag.capacity), (Some(3.5), Some(12.)));
        let repeated = t.apply([facts(vec![update, me(key)])], &mut news);
        assert!(repeated.character.is_none() && repeated.progress.is_none());
    }

    #[test]
    fn inventory_follows_identity_in_event_order() {
        let mut t = Tracker::new(20.);
        let mut news = News::default();
        let before = t.apply([facts(vec![inventory(10)])], &mut news);
        assert!(before.progress.is_none());
        let late = t.apply([facts(vec![me(10)])], &mut news);
        assert_eq!(late.character.unwrap().id.as_deref(), Some("10"));
        assert!(!late.change.updated && late.change.world);
        let changes = t.apply([facts(vec![inventory(4), me(11), inventory(6)])], &mut news);
        let kept = changes.progress.unwrap().characters;
        assert_eq!(changes.character.unwrap().id.as_deref(), Some("11"));
        assert_eq!(kept.len(), 2);
        for (id, bag) in [("10", 4), ("11", 6)] {
            let records = kept
                .iter()
                .find(|c| c.id == id)
                .unwrap()
                .records
                .as_ref()
                .unwrap();
            let inventory = records.inventory.as_ref().unwrap();
            let row = &inventory.items[0];
            assert_eq!(
                (row.bag, row.account_storage, row.character_storage),
                (bag, 2, 3)
            );
            assert_eq!(inventory.wallet[0].amount, 22);
        }
        assert!(
            t.apply([facts(vec![me(11)])], &mut news)
                .character
                .is_none()
        );
    }

    #[test]
    fn provisional_actor_does_not_name_a_verified_character() {
        let mut t = Tracker::new(20.);
        let actor = Kind::Actor(wire::Actor {
            id: 1,
            kind: wire::ActorKind::Self_ as i32,
            name: Some("Nearby".into()),
            job: Some(4),
            ..Default::default()
        });
        let got = t.apply(
            [facts(vec![actor, me(10), inventory(4)])],
            &mut News::default(),
        );
        let character = got.character.unwrap();
        assert_eq!(character.id.as_deref(), Some("10"));
        assert_eq!(got.progress.unwrap().characters[0].name, "");
    }

    /// What changed comes back: our missions (also when whose game it is was told), the minimap's view.
    #[test]
    fn what_changed_comes_back_from_apply() {
        let mut t = Tracker::new(20.0);
        let me = wire::Event {
            kind: Some(Kind::SelfIdentity(wire::SelfIdentity {
                t: 0.0,
                character_id: 10,
                realm: 1,
            })),
        };
        let missions = wire::Event {
            kind: Some(Kind::Missions(wire::Missions {
                t: 5.0,
                snapshot: true,
                daily: vec![wire::Mission {
                    key: 7,
                    count: 1,
                    rewarded: false,
                }],
                ..Default::default()
            })),
        };
        let batch = |events| wire::Events {
            t: 1.0,
            events,
            decoded: None,
        };
        // Missions told before whose game it is: kept once it is told, in a batch of its own.
        let a = t.apply([batch(vec![missions])], &mut News::default());
        assert!(a.progress.is_none());
        let a = t.apply([batch(vec![me])], &mut News::default());
        assert!(a.change.progress && a.progress.is_some());
        let here = wire::Event {
            kind: Some(Kind::Positions(wire::Positions {
                positions: vec![wire::EntityPosition {
                    is_self: true,
                    x: 1.0,
                    ..Default::default()
                }],
                ..Default::default()
            })),
        };
        let a = t.apply([batch(vec![here])], &mut News::default());
        assert!(a.map.is_some());
        let a = t.apply([batch(vec![hit(1, 1.0)])], &mut News::default());
        assert!(a.map.is_none() && a.progress.is_none());
    }

    #[test]
    fn a_core_reset_reaches_the_meter() {
        let mut t = Tracker::new(20.0);
        let mut news = News::default();
        let reset = wire::Event {
            kind: Some(Kind::CoreReset(wire::CoreReset {
                t: 3.0,
                error: "x".into(),
            })),
        };
        let a = t.apply(
            [wire::Events {
                t: 3.0,
                events: vec![zone(0.0, 8), hit(1, 1.0), hit(2, 2.0), reset],
                decoded: None,
            }],
            &mut news,
        );
        assert!(a.change.closed && a.change.world);
        assert_eq!(t.fights.zone, None);
        assert_eq!(news.core_resets, 1, "counted for the status bar");
        // Alone in its batch: who is who changed all the same (worth saving).
        let reset = wire::Event {
            kind: Some(Kind::CoreReset(wire::CoreReset::default())),
        };
        let a = t.apply(
            [wire::Events {
                t: 4.0,
                events: vec![reset],
                decoded: None,
            }],
            &mut news,
        );
        assert!(a.change.world);
        assert_eq!(news.core_resets, 2);
    }

    #[test]
    fn the_games_field_boss_maps_are_counted_and_split_as_fields_are() {
        let game = wire::GameData {
            field_zones: vec![7],
            field_boss_zones: vec![9],
            ..Default::default()
        };
        let mut t = Tracker::new(20.0);
        t.use_game(&game);
        assert!(!t.fights.record_fields);
        let by = |seq, t, src| {
            let mut e = hit(seq, t);
            if let Some(Kind::Hit(h)) = &mut e.kind {
                h.src = src;
            }
            e
        };
        let me = wire::Event {
            kind: Some(Kind::Actor(wire::Actor {
                id: 1,
                kind: wire::ActorKind::Self_ as i32,
                ..Default::default()
            })),
        };
        // Counted with the setting off; another player's hit 14 s after our last does not keep the fight going, so
        // ours 29 s after it starts a new one.
        t.facts(vec![zone(0.0, 9), me, by(1, 1.0, 1), by(2, 2.0, 1)]);
        assert_eq!(t.fights.current.total(), 20);
        t.facts(vec![by(3, 16.0, 2), by(4, 31.0, 1), by(5, 32.0, 1)]);
        assert_eq!(t.fights.current.start, Some(31.0));
    }
}
