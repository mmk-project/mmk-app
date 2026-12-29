//! One authoritative, versioned list per game account across desktop and web.
use crate::{
    BarterTrack,
    game::{BarterScope, GameNames},
    msg::Msg,
    profile::Store,
    progress::Progress,
    rules,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};

const MAX_TRACK_QUANTITY: u32 = 10_000;

pub fn generation() -> u64 {
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos() as u64;
    let mut n = LAST.load(Ordering::Relaxed);
    loop {
        let next = now.max(n.saturating_add(1));
        match LAST.compare_exchange_weak(n, next, Ordering::Relaxed, Ordering::Relaxed) {
            Ok(_) => return next,
            Err(current) => n = current,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ProfileScope {
    pub key: String,
    pub generation: String,
}

#[derive(Clone, Default, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TrackSnapshot {
    pub scope: Option<ProfileScope>,
    pub generation: String,
    pub unreadable: bool,
    pub track: BarterTrack,
}

#[derive(Clone, Serialize)]
pub struct Scoped<T> {
    pub generation: String,
    #[serde(flatten)]
    pub value: T,
}

#[derive(Default, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TrackPatch {
    pub scope: ProfileScope,
    pub revision: String,
    #[cfg_attr(test, ts(optional))]
    pub favorites: Option<BTreeMap<String, bool>>,
    #[cfg_attr(test, ts(optional))]
    pub custom: Option<BTreeMap<String, Option<u32>>>,
    #[cfg_attr(test, ts(optional))]
    pub order: Option<Vec<u32>>,
    #[cfg_attr(test, ts(optional))]
    pub by_area: Option<bool>,
    #[cfg_attr(test, ts(optional))]
    pub need_order: Option<Vec<String>>,
    #[cfg_attr(test, ts(optional))]
    pub products: Option<BTreeMap<u32, Option<GoalInput>>>,
}

#[derive(Clone, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GoalInput {
    /// None follows all remaining stock, as opposed to a fixed per-cycle count.
    pub times: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PurchaseGoal {
    pub times: Option<u32>,
    pub set_at: f64,
    pub baselines: BTreeMap<String, Baseline>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Baseline {
    pub start: f64,
    pub count: u32,
    pub effective_at: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PlannedCount {
    pub times: u32,
    pub estimated: bool,
    pub pending: bool,
    pub done: bool,
    pub effective_at: Option<f64>,
}

struct PurchaseFacts {
    scope: String,
    start: Option<f64>,
    limit: u32,
    last: Option<(f64, u32)>,
    observed_at: Option<f64>,
}
impl PurchaseFacts {
    fn purchased(&self) -> Option<u32> {
        let start = self.start?;
        self.observed_at?;
        Some(self.last.filter(|(t, _)| *t >= start).map_or(0, |(_, n)| n))
    }
    fn baseline(&self, g: &PurchaseGoal) -> Option<Baseline> {
        let start = self.start?;
        if start > g.set_at {
            return Some(Baseline {
                start,
                count: 0,
                effective_at: start,
            });
        }
        if let Some(b) = g.baselines.get(&self.scope).filter(|b| b.start == start) {
            return Some(b.clone());
        }
        let count = self.purchased()?;
        // When the first reliable count arrives late, do not guess how many happened before the edit.
        let effective_at = if self.last.is_some_and(|(t, _)| t > g.set_at) {
            self.observed_at?.max(g.set_at)
        } else {
            g.set_at
        };
        Some(Baseline {
            start,
            count,
            effective_at,
        })
    }
}

fn remaining(g: &PurchaseGoal, f: &PurchaseFacts) -> PlannedCount {
    let used = f.purchased();
    let left = (f.limit != 0).then(|| f.limit.saturating_sub(used.unwrap_or(0)));
    let base = f.baseline(g);
    let fixed = g.times.or_else(|| (f.limit == 0).then_some(1));
    let pending = fixed.is_some() && base.is_none() && !g.baselines.contains_key(&f.scope);
    let estimated = used.is_none();
    let wanted = match fixed {
        Some(n) => n.saturating_sub(
            used.unwrap_or(0)
                .saturating_sub(base.as_ref().map_or(0, |b| b.count)),
        ),
        None => f.limit,
    };
    let times = left.map_or(wanted, |l| l.min(wanted));
    PlannedCount {
        times,
        estimated,
        pending,
        done: !estimated && wanted == 0 && left != Some(0),
        effective_at: base
            .filter(|b| fixed.is_some() && b.start <= g.set_at && b.effective_at > g.set_at)
            .map(|b| b.effective_at),
    }
}

fn observed(c: &crate::progress::CharacterProgress) -> Option<f64> {
    let r = c.records.as_ref()?;
    r.barter.as_ref()?;
    if r.barter_complete == Some(false) {
        return None;
    }
    r.barter_observed_at.filter(|t| *t > 0.0)
}

fn visit(
    keys: Option<&[u32]>,
    p: &Progress,
    names: &GameNames,
    at: f64,
    mut action: impl FnMut(usize, u32, &PurchaseFacts),
) {
    if keys.is_some_and(<[u32]>::is_empty) {
        return;
    }
    let keys = keys.map(|v| v.iter().copied().collect::<std::collections::HashSet<_>>());
    let account = rules::latest_purchases(&p.characters);
    let account_time = p.characters.iter().filter_map(observed).reduce(f64::max);
    for (i, c) in p.characters.iter().enumerate() {
        let own = rules::own_purchases(c);
        for shop in &names.barter_shops {
            for pr in shop.products.iter().filter(|pr| {
                keys.as_ref().is_none_or(|ids| ids.contains(&pr.key)) && rules::on_sale(pr, at)
            }) {
                let shared = pr.scope == BarterScope::Account;
                let source = if shared { account_time } else { observed(c) };
                let last = rules::last_of(pr, &own, &account);
                // A product-specific update proves that product's purchases even before a full login list.
                let observed_at = match last {
                    Some((t, _)) if t > 0.0 => Some(source.unwrap_or(t).max(t)),
                    _ => source,
                };
                let cycle = if shared {
                    p.characters.iter().find_map(|x| rules::cycle(shop, x, at))
                } else {
                    rules::cycle(shop, c, at)
                };
                let facts = PurchaseFacts {
                    scope: if shared {
                        "account".into()
                    } else {
                        c.id.clone()
                    },
                    start: cycle.map(|(end, period)| end - period),
                    limit: pr.limit,
                    last,
                    observed_at,
                };
                action(i, pr.key, &facts)
            }
        }
    }
}

/// Record each first trustworthy same-cycle observation once, even when no window shows the list.
pub fn reconcile(track: &mut BarterTrack, p: &Progress, names: &GameNames, at: f64) {
    visit(Some(&track.tracked), p, names, at, |_, id, f| {
        let goal = track.targets.entry(id).or_insert_with(|| PurchaseGoal {
            times: (f.limit == 0).then_some(1),
            set_at: at,
            baselines: BTreeMap::new(),
        });
        if goal.times.is_some()
            && !goal.baselines.contains_key(&f.scope)
            && let Some(b) = f.baseline(goal)
            && b.start <= goal.set_at
        {
            goal.baselines.insert(f.scope.clone(), b);
        }
    })
}

/// Keep actual availability for stock displays and notifications separate from the preparation plan.
pub fn project(
    now: &mut rules::ProgressNow,
    track: &BarterTrack,
    p: &Progress,
    names: &GameNames,
    at: f64,
) {
    now.track_revision = Some(track.revision.clone());
    let tracked: std::collections::HashSet<_> = track.tracked.iter().copied().collect();
    let mut rows = now
        .characters
        .iter_mut()
        .enumerate()
        .flat_map(|(i, c)| {
            c.shops
                .iter_mut()
                .flat_map(|s| s.rows.iter_mut())
                .map(move |row| ((i, row.key), row))
        })
        .collect::<std::collections::HashMap<_, _>>();
    // The picker and the main list share the same evidence for a product's balance.
    visit(None, p, names, at, |i, id, f| {
        let Some(row) = rows.get_mut(&(i, id)) else {
            return;
        };
        if f.limit > 0 {
            row.left = f.purchased().map(|n| f.limit.saturating_sub(n))
        }
        if tracked.contains(&id) {
            let fallback = PurchaseGoal {
                times: (f.limit == 0).then_some(1),
                set_at: at,
                baselines: BTreeMap::new(),
            };
            row.planned = Some(remaining(track.targets.get(&id).unwrap_or(&fallback), f));
        }
    })
}

pub fn advance_revision(track: &mut BarterTrack) {
    track.revision = track
        .revision
        .parse::<u64>()
        .unwrap_or(0)
        .saturating_add(1)
        .to_string();
}

pub fn current(store: &Store, saved: &mut TrackSnapshot) -> TrackSnapshot {
    let generation = store.generation.to_string();
    if saved.generation != generation || saved.unreadable {
        let scope = store.edit_scope();
        let kept = if scope.is_some() {
            crate::fs::load_json::<BarterTrack>(
                "barter",
                &crate::profile::barter(store.dir()),
                store.found(),
            )
        } else {
            crate::fs::Kept::Missing
        };
        let unreadable = !kept.writable();
        let mut track = kept.or_default();
        if unreadable {
            // No edit made against this placeholder may match a legacy file at revision "0".
            track.revision.clear();
        }
        *saved = TrackSnapshot {
            scope,
            generation,
            unreadable,
            track,
        };
    }
    saved.clone()
}

#[cfg(test)]
fn apply(current: &TrackSnapshot, patch: TrackPatch) -> Result<BarterTrack, Msg> {
    apply_at(current, patch, &Progress::default(), None, 0.0)
}
pub fn apply_at(
    current: &TrackSnapshot,
    patch: TrackPatch,
    p: &Progress,
    names: Option<&GameNames>,
    at: f64,
) -> Result<BarterTrack, Msg> {
    if current.scope.as_ref() != Some(&patch.scope) {
        return Err(Msg::key("err.config.accountUnknown"));
    }
    if current.unreadable {
        return Err(Msg::key("err.barter.unreadable"));
    }
    if patch.revision != current.track.revision {
        return Err(Msg::key("err.barter.changed"));
    }
    let mut next = current.track.clone();
    if let Some(v) = patch.order {
        next.order = v;
    }
    if let Some(v) = patch.by_area {
        next.by_area = v;
    }
    if let Some(v) = patch.need_order {
        next.need_order = v;
    }
    for (key, v) in patch.products.unwrap_or_default() {
        match v {
            None => {
                next.targets.remove(&key);
                next.tracked.retain(|id| *id != key);
            }
            Some(GoalInput { times: Some(n) }) if !(1..=MAX_TRACK_QUANTITY).contains(&n) => {
                return Err(Msg::key("err.barter.quantity"));
            }
            Some(GoalInput { times }) => {
                if next.targets.get(&key).is_some_and(|g| g.times == times) {
                    continue;
                }
                if !next.tracked.contains(&key) {
                    next.tracked.push(key)
                }
                next.targets.insert(
                    key,
                    PurchaseGoal {
                        times,
                        set_at: at,
                        baselines: BTreeMap::new(),
                    },
                );
            }
        }
    }
    for (id, on) in patch.favorites.unwrap_or_default() {
        if on && !next.favorites.contains(&id) {
            next.favorites.push(id);
        } else if !on {
            next.favorites.retain(|v| v != &id);
        }
    }
    for (id, n) in patch.custom.unwrap_or_default() {
        match n {
            Some(n) if !(1..=MAX_TRACK_QUANTITY).contains(&n) => {
                return Err(Msg::key("err.barter.quantity"));
            }
            Some(n) => {
                next.custom.insert(id, n);
            }
            None => {
                next.custom.remove(&id);
            }
        }
    }
    if let Some(n) = names {
        reconcile(&mut next, p, n, at)
    }
    if next != current.track {
        advance_revision(&mut next)
    }
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn unreadable_file_is_retried_before_any_edit() {
        use std::os::windows::fs::OpenOptionsExt;

        let tmp = tempfile::tempdir().unwrap();
        let mut store = Store::open(tmp.path().to_path_buf(), "tw", 30, Default::default());
        store.identity(0x1234_5678_0001, 1);
        assert!(store.settle(&mut crate::tracker::Tracker::new(20.0)));
        let path = crate::profile::barter(store.dir());
        let original = BarterTrack {
            tracked: vec![1001],
            order: vec![7],
            favorites: vec!["item:9".into()],
            revision: "0".into(),
            ..Default::default()
        };
        std::fs::write(&path, serde_json::to_vec(&original).unwrap()).unwrap();
        let lock = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();
        let mut saved = TrackSnapshot::default();
        let blocked = current(&store, &mut saved);
        let edit = TrackPatch {
            scope: store.edit_scope().unwrap(),
            revision: blocked.track.revision.clone(),
            favorites: Some([("item:7".into(), true)].into()),
            ..Default::default()
        };
        assert!(apply(&blocked, edit).is_err());
        drop(lock);
        let restored = current(&store, &mut saved);
        assert_eq!(restored.track, original);
        assert_eq!(saved.track, original);
        assert!(
            apply(
                &restored,
                TrackPatch {
                    scope: store.edit_scope().unwrap(),
                    revision: blocked.track.revision.clone(),
                    favorites: Some([("item:7".into(), true)].into()),
                    ..Default::default()
                }
            )
            .is_err()
        );
    }

    #[test]
    fn legacy_replacement_is_not_a_scoped_edit() {
        let update = r#"{"scope":{"key":"tw-1","generation":"3"},"revision":"0","tracked":[]}"#;
        assert!(serde_json::from_str::<TrackPatch>(update).is_err());
    }

    #[test]
    fn blank_profile_stays_empty() {
        let scope = ProfileScope {
            key: "tw-1".into(),
            generation: "3".into(),
        };
        let cur = TrackSnapshot {
            scope: Some(scope.clone()),
            generation: "3".into(),
            ..Default::default()
        };
        let old: BarterTrack =
            serde_json::from_str(r#"{"tracked":[1001],"byArea":true,"order":[7],"needOrder":[]}"#)
                .unwrap();
        assert_eq!(old.tracked, [1001]);
        assert!(old.favorites.is_empty() && cur.track.tracked.is_empty());
        for (key, epoch, rev) in [
            ("tw-1", "1", "0"),
            ("jp-1", "3", "0"),
            ("tw-2", "3", "0"),
            ("tw-1", "3", "9"),
        ] {
            assert!(
                apply(
                    &cur,
                    TrackPatch {
                        scope: ProfileScope {
                            key: key.into(),
                            generation: epoch.into()
                        },
                        revision: rev.into(),
                        ..Default::default()
                    }
                )
                .is_err()
            );
        }
        let fresh = apply(
            &cur,
            TrackPatch {
                scope,
                revision: "0".into(),
                favorites: Some([("item:7".into(), true)].into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(fresh.favorites, ["item:7"]);
        assert_eq!(fresh.revision, "1");
    }

    use crate::game::{BarterCycle, BarterProduct, BarterScope, BarterShop, GameNames};
    use crate::progress::{BarterPurchaseState, CharacterProgress, Progress, Records};
    use crate::rules::{DAY, progress_now};
    const AT: f64 = DAY * 10.0 + 500.0;
    fn world() -> (GameNames, Progress, TrackSnapshot) {
        let names = GameNames {
            barter_shops: vec![BarterShop {
                key: 90,
                cycle: BarterCycle::Daily,
                products: vec![
                    (1, 7, BarterScope::Account),
                    (2, 7, BarterScope::Character),
                    (3, 0, BarterScope::Character),
                ]
                .into_iter()
                .map(|(key, limit, scope)| BarterProduct {
                    key,
                    limit,
                    scope,
                    ..Default::default()
                })
                .collect(),
                ..Default::default()
            }],
            ..Default::default()
        };
        let p = Progress {
            characters: ["a", "b"]
                .into_iter()
                .map(|id| CharacterProgress {
                    id: id.into(),
                    daily_reset: 11.0 * DAY,
                    weekly_reset: 17.0 * DAY,
                    records: Some(Records {
                        barter: Some(vec![]),
                        barter_complete: Some(true),
                        barter_observed_at: Some(AT - 1.0),
                        ..Default::default()
                    }),
                    ..Default::default()
                })
                .collect(),
        };
        let snap = TrackSnapshot {
            scope: Some(ProfileScope::default()),
            ..Default::default()
        };
        (names, p, snap)
    }
    #[test]
    fn fixed_quantity_limits_apply_only_to_edited_goals() {
        let (_, _, mut current) = world();
        current.track.custom.insert("item:old".into(), 20_000);
        let patch = |product, item| TrackPatch {
            revision: current.track.revision.clone(),
            products: Some(
                [(
                    3,
                    Some(GoalInput {
                        times: Some(product),
                    }),
                )]
                .into(),
            ),
            custom: Some([("item:1".into(), Some(item))].into()),
            ..Default::default()
        };
        let saved = apply(&current, patch(10_000, 10_000)).unwrap();
        assert_eq!(saved.targets[&3].times, Some(10_000));
        assert_eq!(saved.custom["item:1"], 10_000);
        assert_eq!(saved.custom["item:old"], 20_000);
        for invalid in [0, 10_001, u32::MAX] {
            assert!(apply(&current, patch(invalid, 1)).is_err());
            assert!(apply(&current, patch(1, invalid)).is_err());
        }
    }

    fn buy(p: &mut Progress, count: u32, at: f64) {
        let r = p.characters[0].records.as_mut().unwrap();
        r.barter = Some(
            (1..=3)
                .map(|product| BarterPurchaseState {
                    product,
                    last_buy: at,
                    count,
                })
                .collect(),
        );
        r.barter_observed_at = Some(at);
    }
    fn set(
        s: &mut TrackSnapshot,
        n: &GameNames,
        p: &Progress,
        at: f64,
        times: Option<Option<u32>>,
    ) {
        let v = times.map(|times| GoalInput { times });
        s.track = apply_at(
            s,
            TrackPatch {
                scope: s.scope.clone().unwrap(),
                revision: s.track.revision.clone(),
                products: Some((1..=3).map(|id| (id, v.clone())).collect()),
                ..Default::default()
            },
            p,
            Some(n),
            at,
        )
        .unwrap();
    }
    fn now(s: &TrackSnapshot, n: &GameNames, p: &Progress, at: f64) -> crate::rules::ProgressNow {
        let mut now = progress_now(p, n, at);
        project(&mut now, &s.track, p, n, at);
        now
    }
    #[test]
    fn untracked_products_do_not_assume_a_full_shop_on_incomplete_login() {
        let (names, mut p, saved) = world();
        let records = p.characters[0].records.as_mut().unwrap();
        records.barter_complete = Some(false);
        records.barter = None;
        let result = now(&saved, &names, &p, AT);
        let rows = &result.characters[0].shops[0].rows;
        assert_eq!(rows[1].left, None);
        assert!(rows[1].planned.is_none());
        assert_eq!(rows[0].left, Some(7));
        assert_eq!(result.characters[1].shops[0].rows[1].left, Some(7));
    }

    #[test]
    fn goal_advances_only_on_purchases() {
        let (n, mut p, mut s) = world();
        buy(&mut p, 2, AT - 1.0);
        set(&mut s, &n, &p, AT, Some(Some(2)));
        let mut times = vec![];
        for count in 2..=4 {
            if count > 2 {
                buy(&mut p, count, AT + count as f64);
            }
            let row = &now(&s, &n, &p, AT + 10.0).characters[0].shops[0].rows[0];
            let plan = row.planned.as_ref().unwrap();
            times.push(plan.times);
            if count == 4 {
                assert_eq!(row.left, Some(3));
                assert!(plan.done);
            }
            let saved = serde_json::to_string(&s.track).unwrap();
            s.track = serde_json::from_str(&saved).unwrap();
            set(&mut s, &n, &p, AT + 11.0, Some(Some(2)));
            assert_eq!(s.track.revision, "1");
        }
        times.push(
            now(&s, &n, &p, AT + DAY).characters[0].shops[0].rows[0]
                .planned
                .as_ref()
                .unwrap()
                .times,
        );
        assert_eq!(times, [2, 1, 0, 2]);
        set(&mut s, &n, &p, AT + 12.0, Some(Some(3)));
        assert_eq!(s.track.targets[&1].baselines["account"].count, 4);
        set(&mut s, &n, &p, AT + 13.0, None);
        assert!(s.track.tracked.is_empty() && s.track.targets.is_empty());
        set(&mut s, &n, &p, AT + 14.0, Some(Some(2)));
        assert_eq!(s.track.targets[&1].set_at, AT + 14.0);
        set(&mut s, &n, &p, AT + 15.0, Some(None));
        assert!(s.track.targets[&1].baselines.is_empty());
        assert_eq!(
            now(&s, &n, &p, AT + 16.0).characters[0].shops[0].rows[0]
                .planned
                .as_ref()
                .unwrap()
                .times,
            3
        );
    }
    #[test]
    fn goals_share_targets_not_character_counts() {
        let (mut n, mut p, mut s) = world();
        n.barter_shops[0].cycle = BarterCycle::Weekly;
        set(&mut s, &n, &p, AT, Some(Some(2)));
        buy(&mut p, 1, AT + 1.0);
        let counts = |v: &crate::rules::ProgressNow, i: usize| {
            v.characters
                .iter()
                .map(|c| c.shops[0].rows[i].planned.as_ref().unwrap().times)
                .collect::<Vec<_>>()
        };
        let v = now(&s, &n, &p, AT + 2.0);
        assert_eq!(counts(&v, 0), [1, 1]);
        assert_eq!(counts(&v, 1), [1, 2]);
        set(&mut s, &n, &p, AT + 3.0, Some(Some(5)));
        buy(&mut p, 2, AT + 4.0);
        assert_eq!(counts(&now(&s, &n, &p, AT + 5.0), 2), [4, 5]);
        buy(&mut p, 1, AT + 14.0 * DAY);
        assert_eq!(counts(&now(&s, &n, &p, AT + 14.0 * DAY + 1.0), 1), [4, 5]);
        buy(&mut p, 7, AT + 14.0 * DAY + 2.0);
        n.barter_shops[0].products[2].end = AT + 10.0;
        let v = now(&s, &n, &p, AT + 14.0 * DAY + 3.0);
        assert_eq!(v.characters[0].shops[0].rows.len(), 2);
        assert_eq!(v.characters[0].shops[0].rows[0].left, Some(0));
    }
    #[test]
    fn pending_goal_uses_first_trustworthy_observation_and_survives_a_gap() {
        let (n, mut p, mut s) = world();
        p.characters[0].records = None;
        set(&mut s, &n, &p, AT, Some(Some(2)));
        let get = |s: &TrackSnapshot, p: &Progress| {
            now(s, &n, p, AT + 10.0).characters[0].shops[0].rows[1]
                .planned
                .clone()
                .unwrap()
        };
        let unknown = get(&s, &p);
        assert!(unknown.pending && unknown.estimated && !unknown.done);
        p.characters[0].records = p.characters[1].records.clone();
        buy(&mut p, 2, AT + 1.0);
        reconcile(&mut s.track, &p, &n, AT + 2.0);
        assert_eq!(get(&s, &p).effective_at, Some(AT + 1.0));
        assert_eq!(get(&s, &p).times, 2);
        buy(&mut p, 3, AT + 3.0);
        assert_eq!(get(&s, &p).times, 1);
        let r = p.characters[0].records.take();
        assert!(get(&s, &p).estimated);
        p.characters[0].records = r;
        assert_eq!(get(&s, &p).times, 1);
    }
}
