//! Daily and weekly missions of each of our characters, and their abyss, raid and dimension hole records,
//! as last told, kept between runs.
//!
//! Each is kept by the character's key (`SelfIdentity`), not its name. The core tells whose game it is
//! (`SelfIdentity`) before the missions and records of the personal state that says so, and tells each whole
//! again after each change; those told before any `SelfIdentity` (a capture begun on a connection already open)
//! are held until it comes.

use crate::game::GearEffect;
use mmk_proto::wire::{self, ActorKind, event::Kind};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

/// One mission: its mission key (names and goals are in `GameNames::missions`).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MissionProgress {
    pub key: u32,
    pub count: u32,
    /// Its reward was taken.
    pub rewarded: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StockLoads {
    pub bag: Option<crate::character::Load>,
    pub account_storage: Option<crate::character::Load>,
    pub character_storage: Option<crate::character::Load>,
}

/// A character's missions as last told.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct CharacterProgress {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub loads: Option<StockLoads>,
    /// The character's key (`SelfIdentity.character_id`, in decimal): what the entry is found by.
    pub id: String,
    /// Its name as last told (empty until told).
    pub name: String,
    /// When they were last told (Unix seconds).
    pub updated: f64,
    pub daily: Vec<MissionProgress>,
    pub weekly: Vec<MissionProgress>,
    /// Milestone rewards taken (milestone numbers).
    pub daily_milestones: Vec<u32>,
    pub weekly_milestones: Vec<u32>,
    /// When daily and weekly missions start over (Unix seconds; 0: not known). Past it, what is here is
    /// of the time before.
    pub daily_reset: f64,
    pub weekly_reset: f64,
    /// Abyss, raid and dimension hole records, once told.
    pub records: Option<Records>,
}

/// A character's abyss, raid and dimension hole records as last told (names in `GameNames`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Records {
    /// When they were last told (Unix seconds).
    pub updated: f64,
    pub abyss_seasons: Vec<AbyssSeasonState>,
    pub abyss_dungeons: Vec<AbyssStageState>,
    pub raid_groups: Vec<RaidGroupState>,
    pub raids: Vec<RaidState>,
    pub dimension: Option<DimensionState>,
    /// The account's memberships (one that includes others is listed with them).
    pub memberships: Vec<MembershipState>,
    /// Summoning barrier rewards the character can still take.
    pub summon_circle_rewards: Option<u32>,
    /// The part-time job board, once told.
    pub arbeit: Option<ArbeitBoardState>,
    /// What was bought in the barter shops, once told.
    pub barter: Option<Vec<BarterPurchaseState>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub barter_observed_at: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub barter_complete: Option<bool>,
    /// What the character holds, once told.
    pub inventory: Option<InventoryState>,
    /// What the altering (processing) facilities are making, once told.
    pub altering: Option<AlterStationState>,
    /// Quest updates must not make a character's stale processing board look newer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub altering_updated: Option<f64>,
    /// The quests the game's quest log lists (not the part-time jobs), once told.
    pub quests: Option<Vec<QuestState>>,
}

/// A quest of the character's, as the game told it (text may hold the game's own markers).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct QuestState {
    /// Its active quest.
    pub instance: u64,
    /// Its quest (the client's id).
    pub quest: u64,
    pub kind: QuestKind,
    /// The client's own name for it.
    pub name: String,
    pub title: String,
    pub description: String,
    /// Who gives it (internal name; shown as `GameNames::npcs` names it).
    pub npc: String,
    pub status: QuestStatus,
    /// When it was accepted (Unix seconds; 0: not yet).
    pub accepted: f64,
    /// When it must be done by (Unix seconds; 0: no limit or not accepted).
    pub deadline: f64,
    /// Its reward was taken.
    pub rewarded: bool,
    /// The step it is at (0-based; -1: not accepted) and its title.
    pub step: i32,
    pub step_title: String,
    /// What the step asks, with the progress.
    pub objectives: Vec<QuestObjectiveState>,
    /// It can be done again.
    pub repeatable: bool,
    /// Its giver's portrait (`IconKind::Npc`; empty: none).
    pub npc_icon: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct QuestObjectiveState {
    pub text: String,
    pub count: i64,
    /// What it takes (0: not known).
    pub goal: i64,
}

/// The quest kinds (`main`, `side`, `subMain`, `event`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum QuestKind {
    #[default]
    Unknown,
    Main,
    Side,
    SubMain,
    Event,
}

/// Where a quest is (`open`: not accepted).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum QuestStatus {
    #[default]
    Open,
    Accepted,
    Done,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StockLot {
    pub id: String,
    pub instance: Option<String>,
    pub count: u32,
    pub equipped: bool,
    pub transferable: Option<bool>,
    pub enhance: u32,
    pub effects: Vec<GearEffect>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct InventorySlice {
    pub place: ItemPlace,
    pub kind: String,
    pub observed_at: f64,
    pub complete: bool,
    pub lots: Vec<StockLot>,
}

impl From<&wire::InventorySlice> for InventorySlice {
    fn from(x: &wire::InventorySlice) -> Self {
        Self {
            place: match x.place() {
                wire::ItemPlace::Bag => ItemPlace::Bag,
                wire::ItemPlace::CharacterChest => ItemPlace::CharacterChest,
                wire::ItemPlace::AccountChest => ItemPlace::AccountChest,
                _ => ItemPlace::Unknown,
            },
            kind: x.kind.clone(),
            observed_at: x.observed_at,
            complete: x.complete,
            lots: x
                .lots
                .iter()
                .map(|l| StockLot {
                    id: l.id.clone(),
                    instance: l.instance.map(|id| id.to_string()),
                    count: l.count,
                    equipped: l.equipped,
                    transferable: l.transferable,
                    enhance: l.enhance,
                    effects: l.effects.iter().map(GearEffect::from).collect(),
                })
                .collect(),
        }
    }
}

// An empty complete slice is a real clear. Do not use the enclosing record's
// timestamp: a mission or quest event may carry an old inventory again.
fn merge_inventory(
    old: Option<&InventoryState>,
    incoming: Option<&InventoryState>,
) -> Option<InventoryState> {
    let (Some(old), Some(new)) = (old, incoming) else {
        return incoming.or(old).cloned();
    };
    let mut result = new.clone();
    for prev in &old.slices {
        let Some(now) = result
            .slices
            .iter_mut()
            .find(|s| s.place == prev.place && s.kind == prev.kind)
        else {
            result.slices.push(prev.clone());
            continue;
        };
        if now.observed_at < prev.observed_at {
            *now = prev.clone();
        } else if !now.complete {
            *now = prev.clone();
            now.complete = false;
        } else if now.observed_at == prev.observed_at && prev.complete && now.lots != prev.lots {
            // Worn slots are sent separately, with the same inventory observation.
            let same =
                now.lots.len() == prev.lots.len()
                    && now.lots.iter().zip(&prev.lots).all(|(a, b)| {
                        a.id == b.id && a.instance == b.instance && a.count == b.count
                    });
            if !same {
                now.complete = false;
            }
        }
    }
    Some(result)
}

/// What the character holds: items by kind, and money.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct InventoryState {
    #[serde(default)]
    pub slices: Vec<InventorySlice>,
    pub items: Vec<ItemStockState>,
    pub wallet: Vec<MoneyStockState>,
    /// Gems and runes held.
    pub socketables: Vec<SocketableStockState>,
    /// Every piece of equipment held, worn or not.
    pub equipment: Vec<HeldEquipmentState>,
}

/// One piece of equipment held (catalog id `equipment:<key>`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct HeldEquipmentState {
    /// Its instance, as a decimal string (it does not fit a JS number).
    pub id: String,
    pub key: u32,
    pub enhance: u32,
    pub place: ItemPlace,
    /// Worn now.
    pub equipped: bool,
}

/// Where an item is held (`unknown`: not told).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ItemPlace {
    #[default]
    Unknown,
    Bag,
    AccountChest,
    CharacterChest,
}

/// How many of a gem or a rune (`GameNames.socketables` key) are held.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SocketableStockState {
    pub key: u32,
    pub count: u32,
    /// What this one gives, its own rolls counted (gems of one key with other rolls are other stocks).
    pub effects: Vec<GearEffect>,
}

/// How many of an item (`BarterProduct.price_key`) are in the bag and in the storages.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ItemStockState {
    pub key: u32,
    pub bag: u32,
    /// The account's storage (the same for every character), and the character's own.
    pub account_storage: u32,
    pub character_storage: u32,
}

/// How much of a money (`BarterProduct.price_money`) is held.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MoneyStockState {
    pub money: u32,
    pub amount: i64,
}

/// The altering facilities, each with its queue (names in `GameNames::altering_items`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AlterStationState {
    pub queues: Vec<AlteringQueueState>,
    /// Only a layout lower bound, never a count of unlocked slots.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub observed_slots: Option<HashMap<AlterStation, usize>>,
    /// Known capacities for facilities omitted from a later board (including an explicit clear).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub known_slots: Option<HashMap<AlterStation, u32>>,
}

impl AlterStationState {
    /// Keep slot evidence independently of the jobs. A fresh capacity replaces either kind of evidence.
    fn keep_slots(&mut self, old: &Self) {
        let mut known = old.known_slots.clone().unwrap_or_default();
        let mut observed = old.observed_slots.clone().unwrap_or_default();
        for q in &old.queues {
            if let Some(n) = q.capacity {
                known.insert(q.facility, n);
            } else if !q.works.is_empty() {
                let count = observed.entry(q.facility).or_default();
                *count = (*count).max(q.works.len());
            }
        }
        known.extend(self.known_slots.take().unwrap_or_default());
        for (facility, n) in self.observed_slots.take().unwrap_or_default() {
            let count = observed.entry(facility).or_default();
            *count = (*count).max(n);
        }
        observed.retain(|f, _| !known.contains_key(f));
        for q in &mut self.queues {
            q.capacity = q.capacity.or(known.remove(&q.facility));
            if q.capacity.is_some()
                || observed
                    .get(&q.facility)
                    .is_some_and(|&n| n <= q.works.len())
            {
                observed.remove(&q.facility);
            }
        }
        self.known_slots = (!known.is_empty()).then_some(known);
        self.observed_slots = (!observed.is_empty()).then_some(observed);
    }
}

/// Old saves can have the newest queues on one character and the last level on another.
/// Fold in board-time order before a join can discard either source.
fn restore_slots<'a>(characters: impl Iterator<Item = &'a mut CharacterProgress>) {
    let mut boards: Vec<_> = characters
        .filter_map(|c| {
            let account = crate::profile::account_of(c.id.parse().ok()?);
            let r = c.records.as_mut()?;
            Some((account, r.board_time(), r.altering.as_mut()?))
        })
        .collect();
    boards.sort_by(|a, b| a.1.total_cmp(&b.1));
    let mut latest = HashMap::<u64, &AlterStationState>::new();
    for (account, _, board) in boards {
        if let Some(previous) = latest.get(&account) {
            board.keep_slots(previous);
        }
        latest.insert(account, board);
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AlteringQueueState {
    pub facility: AlterStation,
    /// Unlocked slots. Older snapshots have only the occupied ones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub capacity: Option<u32>,
    /// In the order they are made: each starts when the one before it ends. One done stays until its result is taken.
    pub works: Vec<AlterStationWork>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AlterStationWork {
    /// What it makes (`GameNames::altering_items`).
    pub item: u32,
    /// When it starts and ends (Unix seconds).
    pub start: f64,
    pub end: f64,
}

/// An altering facility, by what it works.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum AlterStation {
    #[default]
    Unknown,
    Metal,
    Wood,
    Cloth,
    Leather,
    Medicine,
    Food,
}

impl AlterStation {
    pub fn from_proto(f: wire::AlterStation) -> Self {
        match f {
            wire::AlterStation::Metal => Self::Metal,
            wire::AlterStation::Wood => Self::Wood,
            wire::AlterStation::Cloth => Self::Cloth,
            wire::AlterStation::Leather => Self::Leather,
            wire::AlterStation::Medicine => Self::Medicine,
            wire::AlterStation::Food => Self::Food,
            wire::AlterStation::Unspecified => Self::Unknown,
        }
    }
}

/// The last purchase of a barter shop product (names in `GameNames::barter_shops`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct BarterPurchaseState {
    /// `BarterProduct.key`.
    pub product: u32,
    /// When it was last bought (Unix seconds), and how many times in the cycle that was in.
    pub last_buy: f64,
    pub count: u32,
}

/// The part-time job board (names in `GameNames::arbeits`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ArbeitBoardState {
    pub jobs: Vec<ArbeitJobState>,
    /// When it was last renewed (Unix seconds; 0: not known).
    pub renewed: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ArbeitJobState {
    #[serde(default)]
    pub instance: u64,
    /// Its quest, as in `GameNames::arbeits`.
    pub quest: u64,
    /// Its title as the game told it (for a job the names lack).
    pub title: String,
    pub status: ArbeitStatus,
    /// When it was accepted (Unix seconds; 0: not yet).
    pub accepted: f64,
    /// When it must be done by (Unix seconds; 0: no limit or not accepted).
    pub deadline: f64,
    /// Its reward was taken.
    pub rewarded: bool,
    /// Who gives it (internal name; shown as `GameNames::npcs` names it).
    pub npc: String,
    /// Its giver's portrait (`IconKind::Npc`; empty: none).
    pub npc_icon: String,
}

/// Where a part-time job is (`open`: on the board, not taken).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ArbeitStatus {
    #[default]
    Open,
    Accepted,
    Done,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct MembershipState {
    pub key: u32,
    /// When it began and ends (Unix seconds).
    pub start: f64,
    pub expire: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AbyssSeasonState {
    pub key: u32,
    /// When its reward cycle began (Unix seconds; 0: not known).
    pub cycle_start: f64,
    /// Cycle rewards taken in it.
    pub rewards_taken: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AbyssStageState {
    pub key: u32,
    pub clears: u32,
    pub cycle_clears: u32,
    /// Last entered in the current cycle (Unix seconds; 0: not in it).
    pub cycle_entered: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RaidGroupState {
    pub key: u32,
    /// Extra rewards on top of the group's own.
    pub extra_rewards: u32,
    pub extra_reward_increments: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RaidState {
    pub key: u32,
    pub clears: u32,
    /// Rewards taken from it in the current schedule.
    pub rewards_taken: u32,
}

/// Dimension hole entries, as the game counts them.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DimensionState {
    pub available_today: u32,
    pub available_total: u32,
    pub daily: u32,
    pub weekly: u32,
}

impl From<&wire::ArbeitJob> for ArbeitJobState {
    fn from(j: &wire::ArbeitJob) -> Self {
        ArbeitJobState {
            instance: j.instance,
            quest: j.quest,
            title: j.title.clone(),
            status: match j.status() {
                wire::ArbeitStatus::Accepted => ArbeitStatus::Accepted,
                wire::ArbeitStatus::Done => ArbeitStatus::Done,
                wire::ArbeitStatus::Open | wire::ArbeitStatus::Unspecified => ArbeitStatus::Open,
            },
            accepted: j.accepted,
            deadline: j.deadline,
            rewarded: j.rewarded,
            npc: j.npc.clone(),
            npc_icon: j.npc_icon.clone(),
        }
    }
}

impl From<&wire::QuestState> for QuestState {
    fn from(q: &wire::QuestState) -> Self {
        QuestState {
            instance: q.instance,
            quest: q.quest,
            kind: match q.kind() {
                wire::QuestKind::Main => QuestKind::Main,
                wire::QuestKind::Side => QuestKind::Side,
                wire::QuestKind::SubMain => QuestKind::SubMain,
                wire::QuestKind::Event => QuestKind::Event,
                wire::QuestKind::Unspecified => QuestKind::Unknown,
            },
            name: q.name.clone(),
            title: q.title.clone(),
            description: q.description.clone(),
            npc: q.npc.clone(),
            npc_icon: q.npc_icon.clone(),
            status: match q.status() {
                wire::QuestStatus::Accepted => QuestStatus::Accepted,
                wire::QuestStatus::Done => QuestStatus::Done,
                wire::QuestStatus::Open | wire::QuestStatus::Unspecified => QuestStatus::Open,
            },
            accepted: q.accepted,
            deadline: q.deadline,
            rewarded: q.rewarded,
            step: q.step,
            step_title: q.step_title.clone(),
            objectives: q
                .objectives
                .iter()
                .map(|o| QuestObjectiveState {
                    text: o.text.clone(),
                    count: o.count,
                    goal: o.goal,
                })
                .collect(),
            repeatable: q.repeatable,
        }
    }
}

impl Records {
    pub fn board_time(&self) -> f64 {
        self.altering_updated.unwrap_or(self.updated)
    }

    fn keep_stock(&mut self, old: &Self) {
        self.inventory = merge_inventory(old.inventory.as_ref(), self.inventory.as_ref());
        if self.barter.is_none() || old.barter_observed_at > self.barter_observed_at {
            self.barter = old.barter.clone();
            self.barter_observed_at = old.barter_observed_at;
            self.barter_complete = old.barter_complete;
        }
    }

    fn keep_board(&mut self, old: &Self) {
        if old.altering.is_some()
            && (self.altering.is_none() || self.board_time() < old.board_time())
        {
            self.altering = old.altering.clone();
            self.altering_updated = Some(old.board_time());
        }
    }
}

impl From<&wire::AlteringQueue> for AlteringQueueState {
    fn from(q: &wire::AlteringQueue) -> Self {
        Self {
            facility: AlterStation::from_proto(q.facility()),
            capacity: q.capacity,
            works: q
                .works
                .iter()
                .map(|w| AlterStationWork {
                    item: w.item,
                    start: w.start,
                    end: w.end,
                })
                .collect(),
        }
    }
}

impl From<&wire::Records> for Records {
    fn from(r: &wire::Records) -> Self {
        Records {
            updated: r.t,
            abyss_seasons: r
                .abyss_seasons
                .iter()
                .map(|x| AbyssSeasonState {
                    key: x.key,
                    cycle_start: x.cycle_start,
                    rewards_taken: x.rewards_taken,
                })
                .collect(),
            abyss_dungeons: r
                .abyss_dungeons
                .iter()
                .map(|x| AbyssStageState {
                    key: x.key,
                    clears: x.clears,
                    cycle_clears: x.cycle_clears,
                    cycle_entered: x.cycle_entered,
                })
                .collect(),
            raid_groups: r
                .raid_groups
                .iter()
                .map(|x| RaidGroupState {
                    key: x.key,
                    extra_rewards: x.extra_rewards,
                    extra_reward_increments: x.extra_reward_increments,
                })
                .collect(),
            raids: r
                .raids
                .iter()
                .map(|x| RaidState {
                    key: x.key,
                    clears: x.clears,
                    rewards_taken: x.rewards_taken,
                })
                .collect(),
            memberships: r
                .memberships
                .iter()
                .map(|m| MembershipState {
                    key: m.key,
                    start: m.start,
                    expire: m.expire,
                })
                .collect(),
            dimension: r.dimension.map(|d| DimensionState {
                available_today: d.available_today,
                available_total: d.available_total,
                daily: d.daily,
                weekly: d.weekly,
            }),
            summon_circle_rewards: r.summon_circle_rewards,
            arbeit: r.arbeit.as_ref().map(|b| ArbeitBoardState {
                jobs: b.jobs.iter().map(ArbeitJobState::from).collect(),
                renewed: b.renewed,
            }),
            quests: r
                .quests
                .as_ref()
                .map(|b| b.quests.iter().map(QuestState::from).collect()),
            barter_observed_at: r
                .barter
                .as_ref()
                .map(|b| b.observed_at)
                .filter(|&t| t > 0.0),
            barter_complete: r
                .barter
                .as_ref()
                .filter(|b| b.observed_at > 0.0)
                .map(|b| b.complete),
            barter: r.barter.as_ref().map(|b| {
                b.purchases
                    .iter()
                    .map(|p| BarterPurchaseState {
                        product: p.product,
                        last_buy: p.last_buy,
                        count: p.count,
                    })
                    .collect()
            }),
            inventory: r.inventory.as_ref().map(|i| InventoryState {
                slices: i.slices.iter().map(InventorySlice::from).collect(),
                items: i
                    .items
                    .iter()
                    .map(|x| ItemStockState {
                        key: x.key,
                        bag: x.bag,
                        account_storage: x.account_storage,
                        character_storage: x.character_storage,
                    })
                    .collect(),
                wallet: i
                    .wallet
                    .iter()
                    .map(|m| MoneyStockState {
                        money: m.money,
                        amount: m.amount,
                    })
                    .collect(),
                socketables: i
                    .socketables
                    .iter()
                    .map(|s| SocketableStockState {
                        key: s.key,
                        count: s.count,
                        effects: s.effects.iter().map(GearEffect::from).collect(),
                    })
                    .collect(),
                equipment: i
                    .equipment
                    .iter()
                    .map(|e| HeldEquipmentState {
                        id: e.id.to_string(),
                        key: e.key,
                        enhance: e.enhance,
                        place: match e.place() {
                            wire::ItemPlace::Bag => ItemPlace::Bag,
                            wire::ItemPlace::AccountChest => ItemPlace::AccountChest,
                            wire::ItemPlace::CharacterChest => ItemPlace::CharacterChest,
                            wire::ItemPlace::Unspecified => ItemPlace::Unknown,
                        },
                        equipped: e.equipped,
                    })
                    .collect(),
            }),
            altering_updated: r.altering.as_ref().map(|_| r.t),
            altering: r.altering.as_ref().map(|a| AlterStationState {
                queues: a.queues.iter().map(AlteringQueueState::from).collect(),
                ..Default::default()
            }),
        }
    }
}

/// Every character's, the one told of last first.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub characters: Vec<CharacterProgress>,
}

/// Data received from the game in this run. Loading progress from disk never populates these flags.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Received {
    pub missions: bool,
    pub inventory: bool,
    pub barter: bool,
    pub quests: bool,
    pub altering: bool,
}

#[derive(Debug, Default)]
pub struct Book {
    pub received: Received,
    pub progress: Progress,
    /// Missions and records told before whose game it is was told.
    pending: Option<wire::Missions>,
    pending_records: Option<wire::Records>,
    /// Our character's key on the connection in use, once told (`SelfIdentity`).
    me: Option<u64>,
    /// Its name, once told.
    name: Option<String>,
    /// The file it was read from could not be opened: it is not written over.
    unreadable: bool,
}

impl Book {
    pub fn new(kept: Kept) -> Self {
        let mut b = Self::default();
        b.replace(kept);
        b
    }

    /// What another profile keeps, in place of what is kept (what is waiting for our character's key stays).
    pub fn replace(&mut self, kept: Kept) {
        self.received = Received::default();
        self.unreadable = !kept.writable();
        self.progress = kept.or_default();
        restore_slots(self.progress.characters.iter_mut());
    }

    /// Whether what is kept may be written to the file it was read from.
    pub fn writable(&self) -> bool {
        !self.unreadable
    }

    /// The file that could not be opened, read again: once it opens, what it holds is joined with what was told since
    /// (each character from whichever told it last) and it may be written again. Returns what is kept now, when it may
    /// be written.
    pub fn reread(&mut self, kept: Kept) -> Option<Progress> {
        if !kept.writable() {
            return None;
        }
        self.unreadable = false;
        self.progress = join(kept.or_default(), std::mem::take(&mut self.progress));
        Some(self.progress.clone())
    }

    /// Write what is kept, unless the file it was read from could not be opened.
    pub fn save(&self, path: &Path) {
        if self.writable() {
            save(path, &self.progress);
        }
    }

    /// Our character's name on the connection in use, once told.
    pub fn me(&self) -> Option<&str> {
        self.name.as_deref()
    }

    /// Take in an event; true if what is kept changed, or (while the file could not be opened) missions or records
    /// were told at all: each is a chance to read the file again, since a snapshot told unchanged changes nothing.
    pub fn event(&mut self, e: &wire::Event) -> bool {
        let told = matches!(
            e.kind,
            Some(Kind::Missions(_) | Kind::Records(_) | Kind::AlteringChange(_))
        ) && self.me.is_some();
        self.take(e) || (self.unreadable && told)
    }

    fn take(&mut self, e: &wire::Event) -> bool {
        match e.kind.as_ref() {
            Some(Kind::SelfIdentity(i)) => self.identified(i.character_id),
            Some(Kind::Character(s))
                if self.me.is_some()
                    && (s.bag.is_some()
                        || s.account_storage.is_some()
                        || s.character_storage.is_some()) =>
            {
                let c = self.character(self.me.unwrap());
                let loads = StockLoads {
                    bag: s.bag.as_ref().map(Into::into),
                    account_storage: s.account_storage.as_ref().map(Into::into),
                    character_storage: s.character_storage.as_ref().map(Into::into),
                };
                if c.loads.as_ref() == Some(&loads) {
                    return false;
                }
                c.loads = Some(loads);
                true
            }
            Some(Kind::Missions(m)) => match self.me {
                Some(id) => self.put(id, m),
                None => {
                    self.pending = Some(m.clone());
                    false
                }
            },
            Some(Kind::QuestChange(delta)) => self.quest_change(delta),
            Some(Kind::AlteringChange(delta)) => self.altering_change(delta),
            Some(Kind::Records(r)) => match self.me {
                Some(id) => self.put_records(id, r),
                None => {
                    self.pending_records = Some(r.clone());
                    false
                }
            },
            Some(Kind::Actor(a)) if a.kind == ActorKind::Self_ as i32 => {
                a.name.as_deref().is_some_and(|n| self.named(n))
            }
            Some(Kind::SelfNamed(n)) => self.named(&n.name),
            _ => false,
        }
    }

    fn quest_change(&mut self, delta: &wire::QuestChange) -> bool {
        use wire::quest_change::Change;
        let Some(id) = self.me else { return false };
        let key = id.to_string();
        let Some(r) = self
            .progress
            .characters
            .iter_mut()
            .find(|c| c.id == key)
            .and_then(|c| c.records.as_mut())
        else {
            return false;
        };
        match delta.change.as_ref() {
            Some(Change::Job(job)) => {
                let Some(b) = r.arbeit.as_mut() else {
                    return false;
                };
                self.received.quests = true;
                let new = ArbeitJobState::from(job);
                if let Some(old) = b.jobs.iter_mut().find(|j| {
                    j.instance == job.instance || (j.instance == 0 && j.quest == job.quest)
                }) {
                    if *old == new {
                        return false;
                    }
                    *old = new;
                } else {
                    b.jobs.push(new)
                }
            }
            Some(Change::Quest(q)) => {
                let Some(qs) = r.quests.as_mut() else {
                    return false;
                };
                self.received.quests = true;
                let new = QuestState::from(q);
                if let Some(old) = qs.iter_mut().find(|j| j.instance == q.instance) {
                    if *old == new {
                        return false;
                    }
                    *old = new;
                } else {
                    qs.push(new)
                }
            }
            Some(Change::Removed(id)) => {
                if let Some(b) = &mut r.arbeit
                    && let Some(i) = b.jobs.iter().position(|j| j.instance == *id)
                {
                    b.jobs.remove(i);
                } else if let Some(qs) = &mut r.quests
                    && let Some(i) = qs.iter().position(|q| q.instance == *id)
                {
                    qs.remove(i);
                } else {
                    return false;
                }
            }
            None => return false,
        }
        self.received.quests = true;
        if r.altering.is_some() {
            r.altering_updated.get_or_insert(r.updated);
        }
        r.updated = delta.t;
        true
    }

    fn identified(&mut self, id: u64) -> bool {
        if let Some(previous) = self.me
            && previous != id
        {
            self.received = Received {
                altering: self.received.altering
                    && crate::profile::account_of(previous) == crate::profile::account_of(id),
                ..Default::default()
            };
            // Another character than the one known: its name is told anew. A name told before any key (a capture
            // begun on a connection already open) is of this one, and stays.
            self.name = None;
        }
        self.me = Some(id);
        let missions = self.pending.take().is_some_and(|m| self.put(id, &m));
        let records = self
            .pending_records
            .take()
            .is_some_and(|r| self.put_records(id, &r));
        missions || records
    }

    /// Our character's name: kept with its entry, if it has one (one is made only by what is told of it).
    fn named(&mut self, name: &str) -> bool {
        self.name = Some(name.to_string());
        let Some(id) = self.me.map(|k| k.to_string()) else {
            return false;
        };
        match self.progress.characters.iter_mut().find(|x| x.id == id) {
            Some(c) if c.name != name => {
                c.name = name.to_string();
                true
            }
            _ => false,
        }
    }

    /// `id`'s entry, moved first (made if new).
    fn character(&mut self, id: u64) -> &mut CharacterProgress {
        let key = id.to_string();
        let name = self.name.clone().unwrap_or_default();
        let v = &mut self.progress.characters;
        let mut c = v
            .iter()
            .position(|x| x.id == key)
            .map(|i| v.remove(i))
            .unwrap_or_else(|| CharacterProgress {
                id: key,
                ..Default::default()
            });
        if !name.is_empty() {
            c.name = name;
        }
        v.insert(0, c);
        &mut v[0]
    }

    fn latest_board(&self, id: u64) -> Option<(f64, &AlterStationState)> {
        let account = crate::profile::account_of(id);
        self.progress
            .characters
            .iter()
            .filter_map(|c| {
                let r = c.records.as_ref()?;
                (crate::profile::account_of(c.id.parse().ok()?) == account)
                    .then_some((r.board_time(), r.altering.as_ref()?))
            })
            .max_by(|a, b| a.0.total_cmp(&b.0))
    }

    fn altering_change(&mut self, delta: &wire::AlteringChange) -> bool {
        let (Some(id), Some(q)) = (self.me, &delta.queue) else {
            return false;
        };
        let next = AlteringQueueState::from(q);
        if next.facility == AlterStation::Unknown {
            return false;
        }
        // The queues are shared. Another character can have the newest state of the other stations.
        let previous = self.latest_board(id);
        if previous.is_some_and(|(t, _)| delta.t < t) {
            return false;
        }
        let mut board = previous.map(|(_, b)| b.clone()).unwrap_or_default();
        if let Some(old) = board
            .queues
            .iter_mut()
            .find(|q| q.facility == next.facility)
        {
            *old = next;
        } else {
            board.queues.push(next);
        }
        if let Some((_, old)) = previous {
            board.keep_slots(old);
        }
        let unchanged = previous.is_some_and(|(_, old)| board == *old);
        self.received.altering = true;
        if unchanged {
            return false;
        }
        let records = self
            .character(id)
            .records
            .get_or_insert_with(Records::default);
        records.altering = Some(board);
        records.altering_updated = Some(delta.t);
        true
    }

    fn put_records(&mut self, id: u64, r: &wire::Records) -> bool {
        self.received.inventory |= r.inventory.is_some();
        self.received.barter |= r.barter.is_some();
        self.received.quests |= r.quests.is_some() || r.arbeit.is_some();
        self.received.altering |= r.altering.is_some();
        let mut new = Records::from(r);
        let previous = self.latest_board(id);
        if let Some(board) = &mut new.altering
            && let Some((t, latest)) = previous
            && r.t >= t
        {
            board.keep_slots(latest);
        }
        // Returning to a character can confirm a clear even when its own previous board was empty.
        let unchanged = new
            .altering
            .as_ref()
            .is_some_and(|board| previous.is_some_and(|(_, latest)| latest == board));
        let c = self.character(id);
        if let Some(old) = &c.records {
            new.keep_stock(old);
            if unchanged && new.altering == old.altering {
                new.altering_updated = Some(old.board_time());
            } else {
                new.keep_board(old);
            }
        }
        let old = c.records.replace(new.clone());
        // Told again unchanged on each new connection: not worth saving again.
        old.is_none_or(|o| {
            Records {
                updated: new.updated,
                ..o.clone()
            } != new
                || o.updated + 3600.0 < new.updated
        })
    }

    fn put(&mut self, id: u64, m: &wire::Missions) -> bool {
        self.received.missions = true;
        let list = |v: &[wire::Mission]| {
            v.iter()
                .map(|x| MissionProgress {
                    key: x.key,
                    count: x.count,
                    rewarded: x.rewarded,
                })
                .collect()
        };
        let c = self.character(id);
        let old = c.clone();
        *c = CharacterProgress {
            loads: c.loads.clone(),
            id: old.id.clone(),
            name: old.name.clone(),
            records: old.records.clone(),
            updated: m.t,
            daily: list(&m.daily),
            weekly: list(&m.weekly),
            daily_milestones: m.daily_milestones.clone(),
            weekly_milestones: m.weekly_milestones.clone(),
            daily_reset: m.daily_reset,
            weekly_reset: m.weekly_reset,
        };
        // Told again unchanged on each new connection: not worth saving again.
        let changed = CharacterProgress {
            updated: c.updated,
            ..old.clone()
        } != *c;
        changed || old.updated + 3600.0 < m.t
    }
}

/// What reading the kept file found ([`crate::fs::Kept`]).
pub type Kept = crate::fs::Kept<Progress>;

/// Read what an earlier run kept ([`crate::fs::load_json`]: a file that does not read is set aside, one that cannot be
/// opened is left as it is; both logged).
pub fn load(path: &Path, found: &crate::fs::Found) -> Kept {
    crate::fs::load_json("progress", path, found)
}

/// Each character's progress (found by its key) from whichever told it last.
pub fn join(mut a: Progress, mut b: Progress) -> Progress {
    restore_slots(a.characters.iter_mut().chain(&mut b.characters));
    let mut all = a.characters;
    for c in b.characters {
        match all.iter().position(|x| x.id == c.id) {
            Some(i) => {
                let mut other = c;
                if all[i].updated < other.updated {
                    std::mem::swap(&mut all[i], &mut other);
                }
                if all[i].loads.is_none() {
                    all[i].loads = other.loads;
                }
                if let Some(r) = other.records {
                    if let Some(new) = &mut all[i].records {
                        new.keep_board(&r);
                        new.keep_stock(&r);
                    } else if r.altering.is_some() || r.inventory.is_some() || r.barter.is_some() {
                        let mut board = Records::default();
                        board.keep_board(&r);
                        board.keep_stock(&r);
                        all[i].records = Some(board);
                    }
                }
            }
            None => all.push(c),
        }
    }
    all.sort_by(|x, y| y.updated.total_cmp(&x.updated));
    Progress { characters: all }
}

/// What became of what was kept when it was to be saved.
#[derive(Debug, PartialEq)]
pub enum Saved {
    Written,
    /// Writing it failed (disk full, no rights …): logged.
    Unwritable,
    /// The file still does not open: not written.
    Unreadable,
    /// The file opens again: what it holds was joined with what is kept, and written.
    Reopened,
}

/// Save `p` to `path`; when the file could not be opened (`writable` false), read it again first and hand what was
/// found to `reread` (the book's [`Book::reread`]), which gives what is kept once it opens. Returns what is kept now.
pub fn keep(
    path: &Path,
    p: Progress,
    writable: bool,
    found: &crate::fs::Found,
    reread: impl FnOnce(Kept) -> Option<Progress>,
) -> (Progress, Saved) {
    if writable {
        return match try_save(path, &p) {
            Ok(()) => (p, Saved::Written),
            Err(_) => (p, Saved::Unwritable),
        };
    }
    crate::log::info(format_args!("progress: reading {} again", path.display()));
    match reread(load(path, found)) {
        Some(joined) => match try_save(path, &joined) {
            Ok(()) => (joined, Saved::Reopened),
            Err(_) => (joined, Saved::Unwritable),
        },
        None => (p, Saved::Unreadable),
    }
}

/// Write what is kept (see [`Book::save`] for a book read from a file).
pub fn save(path: &Path, p: &Progress) {
    let _ = try_save(path, p);
}

/// Write what is kept; a failure is logged and returned.
pub fn try_save(path: &Path, p: &Progress) -> std::io::Result<()> {
    let r = serde_json::to_vec(p)
        .map_err(std::io::Error::other)
        .and_then(|b| crate::fs::write_atomic(path, &b));
    if let Err(e) = &r {
        crate::log::warn(format_args!("progress: {}: {e}", path.display()));
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(k: Kind) -> wire::Event {
        wire::Event { kind: Some(k) }
    }

    fn missions(t: f64, snapshot: bool, count: u32) -> wire::Event {
        ev(Kind::Missions(wire::Missions {
            t,
            snapshot,
            daily: vec![wire::Mission {
                key: 7,
                count,
                rewarded: false,
            }],
            daily_reset: 100.0,
            ..Default::default()
        }))
    }

    /// Whose game it is, by key.
    fn id(character_id: u64) -> wire::Event {
        ev(Kind::SelfIdentity(wire::SelfIdentity {
            t: 0.0,
            character_id,
            realm: 0,
        }))
    }

    fn named(name: &str) -> wire::Event {
        ev(Kind::Actor(wire::Actor {
            id: 1,
            kind: ActorKind::Self_ as i32,
            name: Some(name.into()),
            ..Default::default()
        }))
    }

    fn counts(b: &Book) -> Vec<(&str, &str, u32)> {
        b.progress
            .characters
            .iter()
            .map(|c| (c.id.as_str(), c.name.as_str(), c.daily[0].count))
            .collect()
    }

    #[test]
    fn kept_by_the_characters_key() {
        let mut b = Book::default();
        // The core tells whose game it is before the personal state's missions.
        assert!(!b.event(&id(10)));
        assert!(b.event(&missions(1.0, true, 0)));
        assert!(b.event(&named("甲")));
        assert!(b.event(&missions(2.0, false, 1)));
        // Another character of the account.
        b.event(&id(11));
        assert!(b.event(&missions(3.0, true, 5)));
        assert!(b.event(&named("乙")));
        assert_eq!(counts(&b), [("11", "乙", 5), ("10", "甲", 1)]);
        // Back to the first, told unchanged: kept, not worth saving.
        b.event(&id(10));
        assert!(!b.event(&missions(4.0, true, 1)));
        assert_eq!(counts(&b), [("10", "甲", 1), ("11", "乙", 5)]);
        assert_eq!(b.progress.characters[0].updated, 4.0);
        assert_eq!(b.me(), None);
        // Renamed: the same entry, its name told anew.
        assert!(b.event(&named("丙")));
        assert_eq!(counts(&b), [("10", "丙", 1), ("11", "乙", 5)]);
    }

    #[test]
    fn two_characters_of_one_name_are_kept_apart() {
        let mut b = Book::default();
        b.event(&id(10));
        b.event(&named("甲"));
        b.event(&missions(1.0, true, 1));
        b.event(&id(20));
        b.event(&named("甲"));
        b.event(&missions(2.0, true, 2));
        assert_eq!(counts(&b), [("20", "甲", 2), ("10", "甲", 1)]);
    }

    #[test]
    fn what_is_told_before_the_key_waits_for_it() {
        let mut b = Book::default();
        // A capture begun on a connection already open: a change, then our name, then no key yet.
        assert!(!b.event(&missions(1.0, false, 2)));
        assert!(!b.event(&ev(Kind::SelfNamed(wire::SelfNamed {
            t: 1.5,
            name: "甲".into(),
            job: None
        }))));
        assert!(b.progress.characters.is_empty());
        assert_eq!(b.me(), Some("甲"));
        assert!(b.event(&id(10)));
        // The name told before the key is kept with it.
        assert_eq!(counts(&b), [("10", "甲", 2)]);
        // Another character's key: the name is not carried over.
        b.event(&id(11));
        assert_eq!(b.me(), None);
    }

    #[test]
    fn resumed_job_changes_only_touch_the_identified_characters_board() {
        use wire::quest_change::Change;
        let mut b = Book::default();
        let job = |instance| wire::ArbeitJob {
            instance,
            quest: instance + 10,
            ..Default::default()
        };
        let change = |change| {
            ev(Kind::QuestChange(wire::QuestChange {
                t: 9.0,
                change: Some(change),
            }))
        };
        b.event(&id(10));
        b.event(&ev(Kind::Records(wire::Records {
            arbeit: Some(wire::ArbeitBoard {
                jobs: (1..=6).map(job).collect(),
                renewed: 1.0,
            }),
            ..Default::default()
        })));
        b.me = None;
        assert!(!b.event(&change(Change::Removed(5))));
        b.event(&id(10));
        let mut accepted = job(6);
        accepted.deadline = 21601.0;
        assert!(b.event(&change(Change::Job(accepted))));
        for i in 1..=4 {
            assert!(b.event(&change(Change::Removed(i))));
        }
        let r = b.progress.characters[0].records.as_ref().unwrap();
        let jobs = &r.arbeit.as_ref().unwrap().jobs;
        assert_eq!((jobs.len(), jobs[1].deadline, r.updated), (2, 21601.0, 9.0));
    }

    fn records(t: f64, snapshot: bool, today: u32) -> wire::Event {
        let dimension = Some(wire::DimensionCounts {
            available_today: today,
            ..Default::default()
        });
        ev(Kind::Records(wire::Records {
            t,
            snapshot,
            raids: vec![wire::RaidClears {
                key: 3,
                clears: 1,
                rewards_taken: 1,
            }],
            dimension,
            ..Default::default()
        }))
    }

    #[test]
    fn saved_values_and_identity_cannot_confirm_a_session_update() {
        let mut b = Book::default();
        let full = ev(Kind::Records(wire::Records {
            t: 20.,
            snapshot: true,
            inventory: Some(Default::default()),
            barter: Some(Default::default()),
            quests: Some(Default::default()),
            altering: Some(Default::default()),
            ..Default::default()
        }));
        b.event(&id(1));
        b.event(&full);
        b.event(&missions(20., true, 2));

        let mut resumed = Book {
            progress: b.progress,
            ..Default::default()
        };
        resumed.event(&id(1));
        assert_eq!(resumed.received, Received::default());
        resumed.event(&missions(20., true, 2));
        assert!(resumed.received.missions);
        assert!(!resumed.received.altering);
        resumed.event(&full);
        let got = resumed.received;
        assert!(got.inventory && got.barter && got.quests && got.altering);
        resumed.event(&id(2));
        assert_eq!(
            resumed.received,
            Received {
                altering: true,
                ..Default::default()
            }
        );
        resumed.event(&id(70000));
        assert_eq!(resumed.received, Received::default());
    }

    #[test]
    fn an_empty_queue_confirms_only_processing_even_when_repeated() {
        let mut b = Book::default();
        b.event(&id(1));
        let clear = ev(Kind::AlteringChange(wire::AlteringChange {
            t: 2.,
            queue: Some(wire::AlteringQueue {
                facility: 5,
                ..Default::default()
            }),
        }));
        b.event(&clear);
        b.received = Received::default();
        b.event(&clear);
        assert_eq!(
            b.received,
            Received {
                altering: true,
                ..Default::default()
            }
        );
    }

    #[test]
    fn processing_resume_replaces_only_the_changed_account_queue() {
        let mut b = Book::default();
        let work = |item| wire::AlteringWork {
            item,
            start: 10.,
            end: 1210.,
        };
        let station = |facility, item| wire::AlteringQueue {
            facility,
            capacity: Some(6),
            works: vec![work(item)],
        };
        let delta = |t, works| {
            ev(Kind::AlteringChange(wire::AlteringChange {
                t,
                queue: Some(wire::AlteringQueue {
                    facility: 5,
                    capacity: None,
                    works,
                }),
            }))
        };
        assert!(!b.event(&delta(1., vec![work(77)])));
        for (key, t, item) in [(101, 1., 1), (102, 2., 2), (70000, 9., 3)] {
            b.put_records(
                key,
                &wire::Records {
                    t,
                    summon_circle_rewards: Some(4),
                    altering: Some(wire::AlteringBoard {
                        queues: vec![station(1, item), station(5, 4)],
                    }),
                    ..Default::default()
                },
            );
        }
        b.event(&id(101));
        assert!(b.event(&delta(3., vec![])));
        let r = b.progress.characters[0].records.as_ref().unwrap();
        assert_eq!(r.updated, 1.);
        assert_eq!(r.summon_circle_rewards, Some(4));
        assert_eq!(r.board_time(), 3.);
        let qs = &r.altering.as_ref().unwrap().queues;
        assert_eq!(qs[0].works[0].item, 2);
        assert_eq!(qs[1].capacity, Some(6));
        assert!(qs[1].works.is_empty());
        assert!(b.event(&delta(4., vec![work(5); 6])));
        assert!(!b.event(&delta(3., vec![])));
        let r = b.progress.characters[0].records.as_ref().unwrap();
        assert_eq!(r.altering.as_ref().unwrap().queues[1].works.len(), 6);
    }

    fn processing_board(t: f64, capacity: Option<u32>, jobs: usize) -> wire::Records {
        wire::Records {
            t,
            altering: Some(wire::AlteringBoard {
                queues: vec![wire::AlteringQueue {
                    facility: 5,
                    capacity,
                    works: vec![Default::default(); jobs],
                }],
            }),
            ..Default::default()
        }
    }

    #[test]
    fn processing_full_boards_reuse_only_the_accounts_latest_station_capacity() {
        let mut b = Book::default();
        b.put_records(101, &processing_board(1., Some(6), 6));
        b.put_records(70000, &processing_board(4., Some(7), 0));
        b.put_records(102, &processing_board(2., None, 5));
        let q = &b.latest_board(101).unwrap().1.queues[0];
        assert_eq!((q.capacity, q.works.len()), (Some(6), 5));
        b.put_records(102, &processing_board(3., Some(4), 0));
        b.put_records(101, &processing_board(4., None, 0));
        let q = &b.latest_board(101).unwrap().1.queues[0];
        assert_eq!((q.capacity, q.works.len()), (Some(4), 0));
        b.put_records(140000, &processing_board(5., None, 0));
        assert_eq!(b.latest_board(140000).unwrap().1.queues[0].capacity, None);
    }

    #[test]
    fn processing_observation_survives_collection_clear_and_reload_without_unlocking_slots() {
        let mut b = Book::default();
        b.put_records(101, &processing_board(1., None, 6));
        b.event(&id(102));
        let delta = |t, jobs| {
            ev(Kind::AlteringChange(wire::AlteringChange {
                t,
                queue: processing_board(t, None, jobs)
                    .altering
                    .unwrap()
                    .queues
                    .pop(),
            }))
        };
        assert!(b.event(&delta(2., 5)));
        for jobs in [5, 0] {
            if jobs == 0 {
                b.put_records(101, &processing_board(3., None, jobs));
            }
            let board = b.latest_board(101).unwrap().1;
            assert_eq!(board.queues[0].capacity, None);
            assert_eq!(board.queues[0].works.len(), jobs);
            assert_eq!(
                serde_json::to_value(board).unwrap()["observedSlots"]["medicine"],
                6
            );
            let saved = serde_json::to_vec(&b.progress).unwrap();
            b = Book::new(Kept::Read(serde_json::from_slice(&saved).unwrap()));
        }
        let mut clear = processing_board(4., None, 0);
        clear.altering.as_mut().unwrap().queues.clear();
        b.put_records(101, &clear);
        let board = b.latest_board(101).unwrap().1;
        assert!(board.queues.is_empty());
        assert_eq!(
            serde_json::to_value(board).unwrap()["observedSlots"]["medicine"],
            6
        );
        b.put_records(101, &processing_board(5., Some(3), 0));
        let board = b.latest_board(101).unwrap().1;
        assert!(board.observed_slots.is_none());
    }

    #[test]
    fn processing_join_keeps_latest_capacity_but_never_restores_taken_jobs() {
        let mut old = Book::default();
        old.put_records(101, &processing_board(1., Some(5), 5));
        old.put_records(102, &processing_board(2., Some(6), 6));
        let mut next = Book::default();
        next.put_records(101, &processing_board(3., None, 0));
        next.progress = join(next.progress, old.progress);
        let (t, board) = next.latest_board(101).unwrap();
        assert_eq!(t, 3.);
        assert_eq!(board.queues[0].capacity, Some(6));
        assert!(board.queues[0].works.is_empty());
    }

    #[test]
    fn processing_restore_and_delta_keep_capacity_only_for_the_correct_facility() {
        let mut old = Book::default();
        old.put_records(101, &processing_board(1., Some(6), 6));
        let mut recent = Book::default();
        recent.put_records(102, &processing_board(2., None, 5));
        old.progress.characters.extend(recent.progress.characters);
        let mut b = Book::new(Kept::Read(old.progress));
        let q = &b.latest_board(101).unwrap().1.queues[0];
        assert_eq!((q.capacity, q.works.len()), (Some(6), 5));
        assert!(!b.received.altering);

        let mut clear = processing_board(3., None, 0);
        clear.altering.as_mut().unwrap().queues.clear();
        b.put_records(101, &clear);
        let board = b.latest_board(101).unwrap().1;
        assert!(board.queues.is_empty());
        assert_eq!(
            board.known_slots.as_ref().unwrap()[&AlterStation::Medicine],
            6
        );

        b.event(&id(102));
        for (t, facility, capacity) in [(4., 1, None), (5., 5, None), (6., 5, Some(3))] {
            assert!(b.event(&ev(Kind::AlteringChange(wire::AlteringChange {
                t,
                queue: Some(wire::AlteringQueue {
                    facility,
                    capacity,
                    works: vec![]
                }),
            }))));
            let board = b.latest_board(101).unwrap().1;
            assert_eq!(board.queues[0].capacity, None);
            if facility == 5 {
                assert_eq!(board.queues[1].capacity, capacity.or(Some(6)));
                assert!(board.queues[1].works.is_empty());
            }
        }
    }

    #[test]
    fn processing_capacity_roundtrips_without_filling_legacy_slots() {
        let old: AlteringQueueState =
            serde_json::from_str(r#"{"facility":"metal","works":[]}"#).unwrap();
        assert_eq!(old.capacity, None);
        let records = Records::from(&wire::Records {
            altering: Some(wire::AlteringBoard {
                queues: vec![wire::AlteringQueue {
                    facility: 1,
                    capacity: Some(6),
                    works: vec![],
                }],
            }),
            ..Default::default()
        });
        let saved = serde_json::to_string(&records.altering.unwrap()).unwrap();
        let board: AlterStationState = serde_json::from_str(&saved).unwrap();
        assert_eq!(board.queues[0].capacity, Some(6));
        assert!(board.queues[0].works.is_empty());
    }

    #[test]
    fn processing12_board_keeps_its_own_clock_and_an_explicit_clear() {
        let mut b = Book::default();
        let board = |t: f64, empty: bool| wire::Records {
            t,
            altering: Some(wire::AlteringBoard {
                queues: if empty {
                    vec![]
                } else {
                    vec![wire::AlteringQueue {
                        facility: 1,
                        capacity: None,
                        works: vec![wire::AlteringWork {
                            item: 7,
                            start: 1.,
                            end: 50.,
                        }],
                    }]
                },
            }),
            ..Default::default()
        };
        b.put_records(101, &board(1., false));
        b.put_records(
            102,
            &wire::Records {
                t: 2.,
                ..Default::default()
            },
        );
        b.put_records(103, &board(3., false));
        b.put_records(103, &board(9., false));
        assert_eq!(
            b.progress.characters[0]
                .records
                .as_ref()
                .unwrap()
                .board_time(),
            3.
        );
        let old = b.progress.clone();
        b.put_records(101, &board(4., true));
        b.put_records(
            101,
            &wire::Records {
                t: 6.,
                ..Default::default()
            },
        );
        let latest = b.progress.characters[0].records.as_ref().unwrap();
        assert_eq!(latest.board_time(), 4.);
        assert!(
            latest
                .altering
                .as_ref()
                .is_some_and(|a| a.queues.is_empty())
        );
        let read: Progress =
            serde_json::from_slice(&serde_json::to_vec(&b.progress).unwrap()).unwrap();
        let joined = join(old, read);
        let a = joined
            .characters
            .iter()
            .find(|c| c.id == "101")
            .unwrap()
            .records
            .as_ref()
            .unwrap();
        assert!(a.altering.as_ref().is_some_and(|a| a.queues.is_empty()));
        assert_eq!(a.board_time(), 4.);

        b.put_records(102, &board(7., false));
        assert!(b.put_records(101, &board(8., true)));
        assert_eq!(
            b.progress.characters[0]
                .records
                .as_ref()
                .unwrap()
                .board_time(),
            8.
        );
    }

    #[test]
    fn processing12_join_does_not_restore_unrelated_records() {
        let mut b = Book::default();
        b.put_records(
            101,
            &wire::Records {
                t: 1.,
                ..Default::default()
            },
        );
        let mut newer = b.progress.clone();
        newer.characters[0].updated = 2.;
        newer.characters[0].records = None;
        assert!(join(b.progress, newer).characters[0].records.is_none());
    }

    #[test]
    fn records_are_kept_with_the_missions() {
        let mut b = Book::default();
        b.event(&missions(1.0, true, 0));
        assert!(!b.event(&records(1.0, true, 3)));
        assert!(b.event(&id(10)));
        assert!(b.event(&records(2.0, false, 2)));
        assert!(!b.event(&records(2.5, false, 2)));
        // The missions told again keep the records.
        b.event(&missions(3.0, false, 1));
        let c = &b.progress.characters[0];
        assert_eq!((c.id.as_str(), c.daily[0].count), ("10", 1));
        let r = c.records.as_ref().unwrap();
        assert_eq!(
            (
                r.dimension.as_ref().unwrap().available_today,
                r.raids[0].rewards_taken
            ),
            (2, 1)
        );
    }

    #[test]
    fn kept_between_runs() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().to_path_buf();
        let p = dir.join("progress.json");
        let mut b = Book::default();
        b.event(&id(10));
        b.event(&missions(1.0, true, 3));
        save(&p, &b.progress);
        assert_eq!(
            load(&p, &crate::fs::Found::default()),
            Kept::Read(b.progress)
        );
        assert_eq!(
            load(&dir.join("none.json"), &crate::fs::Found::default()),
            Kept::Missing
        );
        assert!(!dir.join("none.json.bad").exists());
    }

    #[test]
    fn a_file_that_does_not_read_is_set_aside_not_written_over() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("progress.json");
        // As kept by a build that kept characters by name (no `id`).
        let old = br#"{"characters":[{"name":"x","updated":1,"daily":[],"weekly":[],"dailyMilestones":[],"weeklyMilestones":[],"dailyReset":0,"weeklyReset":0}]}"#;
        std::fs::write(&p, old).unwrap();
        assert_eq!(
            load(&p, &crate::fs::Found::default()),
            Kept::SetAside(tmp.path().join("progress.json.bad"))
        );
        assert_eq!(
            std::fs::read(tmp.path().join("progress.json.bad")).unwrap(),
            old
        );
    }

    #[test]
    fn a_file_that_cannot_be_opened_is_left_and_not_written_over() {
        let tmp = tempfile::tempdir().unwrap();
        // A folder in its place: it is there, but does not open as a file.
        let p = tmp.path().join("progress.json");
        std::fs::create_dir(&p).unwrap();
        let b = Book::new(load(&p, &crate::fs::Found::default()));
        assert!(!b.writable());
        b.save(&p);
        assert!(p.is_dir());
        assert!(!tmp.path().join("progress.json.bad").exists());
        // Once it reads (here: gone), it is written again.
        std::fs::remove_dir(&p).unwrap();
        let b = Book::new(load(&p, &crate::fs::Found::default()));
        b.save(&p);
        assert!(p.is_file());
    }
    #[test]
    fn once_the_file_opens_again_what_it_holds_is_joined_with_what_came_since() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("progress.json");
        let mut kept = Book::default();
        kept.event(&id(20));
        kept.event(&missions(1.0, true, 3));
        std::fs::create_dir(&p).unwrap();
        let mut b = Book::new(load(&p, &crate::fs::Found::default()));
        assert!(!b.writable());
        b.event(&id(10));
        b.event(&missions(2.0, true, 1));
        // Still not open: nothing to write.
        assert_eq!(b.reread(load(&p, &crate::fs::Found::default())), None);
        std::fs::remove_dir(&p).unwrap();
        save(&p, &kept.progress);
        let now = b.reread(load(&p, &crate::fs::Found::default())).unwrap();
        assert!(b.writable());
        let mut ids: Vec<_> = now.characters.iter().map(|c| c.id.as_str()).collect();
        ids.sort();
        assert_eq!(ids, ["10", "20"]);
    }

    #[test]
    fn missions_told_while_the_file_cannot_be_opened_still_count_as_a_change() {
        let mut b = Book::new(Kept::Unreadable);
        b.event(&id(10));
        assert!(b.event(&missions(2.0, true, 1)));
        assert!(!b.writable());
    }

    #[test]
    fn kept_is_not_written_while_the_file_does_not_open_then_joined_and_written() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("progress.json");
        let mut on_disk = Book::default();
        on_disk.event(&id(20));
        on_disk.event(&missions(1.0, true, 3));
        std::fs::create_dir(&p).unwrap();
        let mut b = Book::new(load(&p, &crate::fs::Found::default()));
        b.event(&id(10));
        assert!(b.event(&missions(2.0, true, 1)));
        let (_, now) = keep(
            &p,
            b.progress.clone(),
            b.writable(),
            &crate::fs::Found::default(),
            |k| b.reread(k),
        );
        assert_eq!(now, Saved::Unreadable);
        assert!(p.is_dir());
        std::fs::remove_dir(&p).unwrap();
        save(&p, &on_disk.progress);
        let (kept, now) = keep(
            &p,
            b.progress.clone(),
            b.writable(),
            &crate::fs::Found::default(),
            |k| b.reread(k),
        );
        assert_eq!(now, Saved::Reopened);
        assert_eq!(
            load(&p, &crate::fs::Found::default()),
            Kept::Read(kept.clone())
        );
        assert_eq!(kept.characters.len(), 2);
        let (kept, now) = keep(&p, kept, b.writable(), &crate::fs::Found::default(), |k| {
            b.reread(k)
        });
        assert_eq!(now, Saved::Written);
        // A file where its folder should be: it cannot be written, and says so.
        std::fs::write(tmp.path().join("blocker"), b"").unwrap();
        let blocked = tmp.path().join("blocker").join("progress.json");
        let (_, now) = keep(&blocked, kept, true, &crate::fs::Found::default(), |k| {
            b.reread(k)
        });
        assert_eq!(now, Saved::Unwritable);
    }

    #[test]
    fn while_the_file_does_not_open_a_snapshot_told_again_unchanged_is_a_chance_to_read_it() {
        let mut b = Book::new(Kept::Unreadable);
        b.event(&id(10));
        assert!(b.event(&missions(2.0, true, 1)));
        // The same again: nothing changed, but the file is to be tried again.
        assert!(b.event(&missions(2.0, true, 1)));
        // Once it may be written, unchanged is unchanged.
        b.reread(Kept::Missing);
        assert!(!b.event(&missions(2.0, true, 1)));
    }

    #[test]
    fn inventory_join_preserves_newer_empty_and_time() {
        let sample = |at: f64, n: u32| InventoryState {
            slices: vec![InventorySlice {
                place: ItemPlace::AccountChest,
                kind: "item".into(),
                observed_at: at,
                complete: true,
                lots: if n == 0 {
                    vec![]
                } else {
                    vec![StockLot {
                        id: "item:7".into(),
                        count: n,
                        ..Default::default()
                    }]
                },
            }],
            ..Default::default()
        };
        let old = sample(10.0, 6);
        let empty = sample(20.0, 0);
        let merged = merge_inventory(Some(&empty), Some(&old)).unwrap();
        let shared = &merged.slices[0];
        assert!(shared.lots.is_empty());
        assert_eq!(shared.observed_at, 20.0);
        assert!(
            !merge_inventory(Some(&empty), Some(&sample(20.0, 1)))
                .unwrap()
                .slices[0]
                .complete
        );
        let character = |updated, inventory| Progress {
            characters: vec![CharacterProgress {
                id: "1".into(),
                updated,
                records: Some(Records {
                    updated,
                    inventory,
                    ..Default::default()
                }),
                ..Default::default()
            }],
        };
        let all = join(character(20., Some(empty.clone())), character(30., None));
        let restored: Progress =
            serde_json::from_str(&serde_json::to_string(&all).unwrap()).unwrap();
        assert_eq!(
            restored.characters[0]
                .records
                .as_ref()
                .unwrap()
                .inventory
                .as_ref(),
            Some(&empty)
        );
    }

    #[test]
    fn equipment_held_is_kept_with_its_place() {
        let held = |id, place: wire::ItemPlace, equipped| wire::HeldEquipment {
            id,
            key: 7,
            enhance: 3,
            place: place as i32,
            equipped,
        };
        let r = wire::Records {
            inventory: Some(wire::InventoryRecords {
                equipment: vec![
                    held(u64::MAX, wire::ItemPlace::Bag, true),
                    held(2, wire::ItemPlace::AccountChest, false),
                    held(3, wire::ItemPlace::CharacterChest, false),
                    held(4, wire::ItemPlace::Unspecified, false),
                ],
                ..Default::default()
            }),
            ..Default::default()
        };
        let got: Vec<(String, ItemPlace, bool)> = Records::from(&r)
            .inventory
            .unwrap()
            .equipment
            .into_iter()
            .map(|e| (e.id, e.place, e.equipped))
            .collect();
        assert_eq!(
            got,
            [
                // The whole instance, as a string: it does not fit a JS number.
                (u64::MAX.to_string(), ItemPlace::Bag, true),
                ("2".into(), ItemPlace::AccountChest, false),
                ("3".into(), ItemPlace::CharacterChest, false),
                ("4".into(), ItemPlace::Unknown, false),
            ]
        );
    }
}
