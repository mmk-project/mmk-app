//! Verified identity and current location for quests, plus shared inventory values.

use mmk_proto::wire::{self, event::Kind};
use serde::Serialize;

/// How much is carried, and how much can be (either not known yet: None).
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Load {
    pub weight: Option<f32>,
    pub capacity: Option<f32>,
}

impl From<&wire::Load> for Load {
    fn from(l: &wire::Load) -> Self {
        Self {
            weight: l.weight,
            capacity: l.capacity,
        }
    }
}

/// A dye as a name: `dye` and each channel's colour in hex; '' when none is dyed.
pub fn dye_name(dye: &[u32]) -> String {
    if dye.iter().all(|&c| c == 0) {
        return String::new();
    }
    std::iter::once("dye".to_string())
        .chain(dye.iter().map(|c| format!("{c:08x}")))
        .collect()
}

/// The dye a name made by [`dye_name`] tells.
pub fn dye_of(name: &str) -> Option<Vec<u32>> {
    let hex = name.strip_prefix("dye")?;
    (hex.len() % 8 == 0 && hex.len() <= 6 * 8 && !hex.is_empty())
        .then(|| {
            hex.as_bytes()
                .chunks(8)
                .map(|c| {
                    std::str::from_utf8(c)
                        .ok()
                        .and_then(|c| u32::from_str_radix(c, 16).ok())
                })
                .collect()
        })
        .flatten()
}

/// Our character now (`character` command, `character` web event).
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Character {
    /// Its key (`SelfIdentity.character_id`, in decimal; `CharacterProgress.id`), once told.
    pub id: Option<String>,
    /// Zone key (`GameNames.zones`; 0: in a zone not known).
    pub zone: Option<u32>,
}

#[derive(Debug, Default)]
pub struct Book {
    pub now: Character,
    /// The fixed places the core saw (places.rs).
    pub places: crate::places::Places,
    /// Where we stand in the zone (metres), asked for apart from `now`: a walk must not re-send the character.
    pub at: Option<(f32, f32)>,
}

impl Book {
    /// Only a change of verified identity or zone needs a new snapshot.
    pub fn event(&mut self, e: &wire::Event) -> bool {
        let c = &mut self.now;
        match e.kind.as_ref() {
            Some(Kind::Zone(z)) => {
                // The plane starts over with the zone.
                self.at = None;
                self.places.visit();
                c.zone.replace(z.zone) != Some(z.zone)
            }
            Some(Kind::PlaceSeen(p)) => {
                if let Some(z) = c.zone {
                    self.places.seen(
                        &p.name,
                        crate::game::PlaceSpot {
                            zone: z,
                            x: p.x,
                            y: p.y,
                            gate: p.gate,
                        },
                    );
                }
                false
            }
            Some(Kind::Positions(p)) => {
                let Some(me) = p.positions.iter().rev().find(|e| e.is_self) else {
                    return false;
                };
                self.at = Some((me.x, me.y));
                false
            }
            Some(Kind::SelfIdentity(i)) => {
                let id = i.character_id.to_string();
                if c.id.as_ref() == Some(&id) {
                    return false;
                }
                if c.id.replace(id).is_some() {
                    self.at = None;
                }
                true
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_dye_is_named_and_read_back() {
        assert_eq!(dye_name(&[]), "");
        assert_eq!(dye_name(&[0; 6]), "");
        let n = dye_name(&[0xff37_2128, 0, 0, 0, 0, 0]);
        assert_eq!(n, format!("dyeff372128{}", "0".repeat(40)));
        assert_eq!(dye_of(&n), Some(vec![0xff37_2128, 0, 0, 0, 0, 0]));
        assert_eq!(dye_of("dyexyz"), None);
        assert_eq!(dye_of("coloredicon"), None);
    }

    fn ev(k: Kind) -> wire::Event {
        wire::Event { kind: Some(k) }
    }

    #[test]
    fn a_moon_gate_seen_is_kept_as_one() {
        let mut b = Book::default();
        b.event(&ev(Kind::Zone(wire::Zone {
            zone: 7,
            ..Default::default()
        })));
        let seen = |name: &str, gate| {
            ev(Kind::PlaceSeen(wire::PlaceSeen {
                name: name.into(),
                x: 1.0,
                y: 2.0,
                gate,
                ..Default::default()
            }))
        };
        b.event(&seen("Gate", true));
        b.event(&seen("Giver", false));
        let m = b.places.merged(&Default::default());
        assert!(m["Gate"].gate && !m["Giver"].gate);
        assert_eq!(m["Gate"].zone, 7);
    }

    fn identity(character_id: u64) -> wire::Event {
        ev(Kind::SelfIdentity(wire::SelfIdentity {
            t: 0.0,
            character_id,
            realm: 0,
        }))
    }

    #[test]
    fn its_key_is_told_and_another_key_is_another_character() {
        let mut b = Book::default();
        assert!(b.event(&ev(Kind::Zone(wire::Zone { t: 0.0, zone: 7 }))));
        b.at = Some((1.0, 2.0));
        assert!(b.event(&identity(10)));
        assert_eq!(b.now.id.as_deref(), Some("10"));
        assert!(!b.event(&identity(10)));
        assert_eq!(b.at, Some((1.0, 2.0)));
        assert!(b.event(&identity(11)));
        assert_eq!(b.now.id.as_deref(), Some("11"));
        assert_eq!(b.now.zone, Some(7));
        assert_eq!(b.at, None);
    }

    #[test]
    fn position_is_ours_on_a_grid_and_starts_over_with_a_zone() {
        let at = |x, y, is_self| {
            ev(Kind::Positions(wire::Positions {
                t: 0.0,
                positions: vec![wire::EntityPosition {
                    id: 1,
                    is_self,
                    x,
                    y,
                    heading: None,
                }],
            }))
        };
        let mut b = Book::default();
        assert!(!b.event(&at(12.0, 9.0, false)));
        // A walk does not change what is shown (the character is not sent again), only where we stand.
        assert!(!b.event(&at(12.4, -9.0, true)));
        assert_eq!(b.at, Some((12.4, -9.0)));
        assert!(b.event(&ev(Kind::Zone(wire::Zone { t: 0.0, zone: 7 }))));
        assert_eq!(b.at, None);
    }
}
