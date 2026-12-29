//! The JSON boundary for combat entities. Only ids outside the safe integer range
//! need strings. Damage, skill keys, fight numbers and timestamps are unrelated.
use serde::{Deserialize, Deserializer, Serialize, Serializer, de::Error};
use serde_with::{As, DeserializeAs, SerializeAs};
use std::cell::Cell;

/// A combat entity id. Decimal string above Number.MAX_SAFE_INTEGER.
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(type = "number | string"))]
pub struct CombatantId;

impl SerializeAs<u64> for CombatantId {
    fn serialize_as<S: Serializer>(id: &u64, s: S) -> Result<S::Ok, S::Error> {
        if *id < 1 << 53 || ON_DISK.get() {
            s.serialize_u64(*id)
        } else {
            s.collect_str(id)
        }
    }
}

impl<'de> DeserializeAs<'de, u64> for CombatantId {
    fn deserialize_as<D: Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Id {
            Number(u64),
            Decimal(String),
        }
        match Id::deserialize(d)? {
            Id::Number(id) => Ok(id),
            Id::Decimal(s) if s.bytes().all(|b| b.is_ascii_digit()) => {
                s.parse().map_err(D::Error::custom)
            }
            Id::Decimal(_) => Err(D::Error::custom("expected an unsigned decimal entity id")),
        }
    }
}

/// Actors requested by the UI in a detail update or a hit query.
#[derive(Deserialize)]
pub struct CombatantIds(#[serde(with = "As::<Vec<CombatantId>>")] pub Vec<u64>);

/// A tail's list of actors sent whole.
pub type WholeActors = As<Option<Vec<CombatantId>>>;

// Records, the history index and JSON exports use the same view structs as the
// UI. Keep their integer format for this synchronous serialization only.
thread_local! {
    static ON_DISK: Cell<bool> = const { Cell::new(false) };
}

pub struct OnDisk<'a, T: ?Sized>(pub &'a T);

impl<T: Serialize + ?Sized> Serialize for OnDisk<'_, T> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        struct Restore(bool);
        impl Drop for Restore {
            fn drop(&mut self) {
                ON_DISK.set(self.0);
            }
        }
        let _restore = Restore(ON_DISK.replace(true));
        self.0.serialize(s)
    }
}
