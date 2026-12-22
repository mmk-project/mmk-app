//! Builders of the core's events.

use mmk_proto::wire::{self, ActorKind, event::Kind, hit_source::Of};

pub fn ev(k: Kind) -> wire::Event {
    wire::Event { kind: Some(k) }
}

/// What a hit says made it: a skill, or none for `0`.
pub fn skill_source(skill: u32) -> Option<wire::HitSource> {
    (skill != 0).then_some(wire::HitSource {
        of: Some(Of::Skill(skill)),
    })
}

#[allow(clippy::too_many_arguments)]
pub fn hit(
    seq: u64,
    t: f64,
    src: u64,
    dst: u64,
    skill: u32,
    amount: u64,
    flags: u64,
) -> wire::Event {
    ev(Kind::Hit(wire::Hit {
        seq,
        t,
        src,
        dst,
        source: skill_source(skill),
        amount,
        flags,
        ..Default::default()
    }))
}

pub fn zone(t: f64, zone: u32) -> wire::Event {
    ev(Kind::Zone(wire::Zone { t, zone }))
}

pub fn actor(t: f64, id: u64, kind: ActorKind, name: Option<&str>) -> wire::Event {
    ev(Kind::Actor(wire::Actor {
        t,
        id,
        kind: kind as i32,
        name: name.map(Into::into),
        ..Default::default()
    }))
}

pub fn self_named(t: f64, name: &str) -> wire::Event {
    ev(Kind::SelfNamed(wire::SelfNamed {
        t,
        name: name.into(),
        job: None,
    }))
}
