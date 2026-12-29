//! What the core reads out of the installed game client (names, the tables hits are worked out from,
//! icons), kept by MMK: read once per client update, then from MMK's own cache.
//!
//! - `<dir>/game.pb`: one line with `GameData.version`, then the contract's `GameData`.
//! - `<dir>/icons/<skill|job>/<name>.png`, and `<dir>/icons/stamp` for the completed batch.
use crate::mmk_core::Requests;
use crate::progress::AlterStation;
use crate::{log, tracker, web};
use mmk_proto::Message;
use mmk_proto::wire::{self, request, response};
use parking_lot::Mutex;
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use tauri::AppHandle;

const FILE: &str = "game.pb";

/// The game data of `region`'s installed client: from the cache in `dir` while the client is unchanged (handed to
/// the core), otherwise read by the core (a few seconds) and cached. Game data of another service is refused.
pub fn load(dec: &impl Requests, dir: &Path, region: &str) -> Result<wire::GameData, String> {
    let g = read(dec, dir, region)?;
    of_service(&g, region)?;
    Ok(g)
}

fn read(dec: &impl Requests, dir: &Path, region: &str) -> Result<wire::GameData, String> {
    let path = dir.join(FILE);
    let known = crate::fs::read("game data cache", &path)
        .and_then(|b| {
            Some(String::from_utf8_lossy(&b[..b.iter().position(|&c| c == b'\n')?]).into_owned())
        })
        .unwrap_or_default();
    let game = match dec.call(load_request(known.clone(), region))? {
        response::Kind::GameData(g) => g,
        _ => return Err("core: unexpected answer".into()),
    };
    if game.unchanged {
        if let Some(mut g) = cached(&path, &known) {
            g.icons_version = game.icons_version;
            dec.ask(request::Kind::UseGameData(wire::UseGameData {
                game: Some(g.clone()),
            }))?;
            return Ok(g);
        }
        // The cache went bad since: read it all.
        return match dec.call(load_request(String::new(), region))? {
            response::Kind::GameData(g) => keep(&path, g),
            _ => Err("core: unexpected answer".into()),
        };
    }
    keep(&path, game)
}

/// Asks for the game data of `region`'s client (`region::REGIONS`); `known`: the version of the copy kept, if any.
pub fn load_request(known: String, region: &str) -> request::Kind {
    request::Kind::LoadGameData(wire::LoadGameData {
        client_root: String::new(),
        service: crate::region::to_wire(region) as i32,
        known_version: known,
    })
}

/// Game data read from `region`'s client (`region::REGIONS`), not the other service's.
fn of_service(g: &wire::GameData, region: &str) -> Result<(), String> {
    if g.service() == crate::region::to_wire(region) && g.service() != wire::Region::Unspecified {
        return Ok(());
    }
    Err(format!(
        "the core read the {:?} client, not the {region} one; not used",
        crate::region::of_wire(g.service())
    ))
}

fn keep(path: &Path, game: wire::GameData) -> Result<wire::GameData, String> {
    if !game.version.is_empty() {
        let mut b = format!("{}\n", game.version).into_bytes();
        game.encode(&mut b).map_err(|e| e.to_string())?;
        if let Some(d) = path.parent() {
            std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
        }
        crate::fs::write_atomic(path, &b).map_err(|e| e.to_string())?;
    }
    Ok(game)
}

fn cached(path: &Path, version: &str) -> Option<wire::GameData> {
    let b = crate::fs::read("game data cache", path)?;
    let Some(nl) = b.iter().position(|&c| c == b'\n') else {
        crate::log::warn(format_args!(
            "game data cache: {}: no version line",
            path.display()
        ));
        return None;
    };
    // Another version's cache is not a failure: it is made again.
    (&b[..nl] == version.as_bytes())
        .then(|| {
            wire::GameData::decode(&b[nl + 1..])
                .map_err(|e| {
                    crate::log::warn(format_args!("game data cache: {}: {e}", path.display()))
                })
                .ok()
        })
        .flatten()
}

/// Where the icons are kept.
pub fn icon_dir(dir: &Path) -> PathBuf {
    dir.join("icons")
}

/// The item icons kept drawn in a neutral grey (`Png.dye_unknown`), as a JSON list of icon names, in the icon cache.
const DYE_UNKNOWN: &str = "dye-unknown.json";

/// Only transient failures are retried. Confirmed misses are covered by the stamp.
const MISSED: &str = "missed.json";

/// The item icons whose colours are not known: dyeable ones the cache holds drawn with no dye (empty: none, or the
/// icons not copied yet).
pub fn dye_unknown_icons(dir: &Path) -> Vec<String> {
    let path = icon_dir(dir).join(DYE_UNKNOWN);
    read_dye_unknown(&path).unwrap_or_else(|e| {
        crate::log::warn(format_args!("icons: {}: {e}", path.display()));
        Vec::new()
    })
}

/// The list written by `extract_icons`. Not there yet (icons not extracted) is an empty list; any other read or
/// parse failure is an error, so the caller logs it instead of passing it off as "no dyed icons".
fn read_dye_unknown(path: &Path) -> Result<Vec<String>, String> {
    let b = match crate::fs::read_file(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    serde_json::from_slice(&b).map_err(|e| e.to_string())
}

/// Of `names`, those listed in `missed` (`[IconKind, name]` as kept in [`MISSED`]).
fn still_missing<'a>(
    names: &[(wire::IconKind, &'a str)],
    missed: &[(i32, String)],
) -> Vec<(wire::IconKind, &'a str)> {
    names
        .iter()
        .copied()
        .filter(|(k, n)| missed.iter().any(|(mk, mn)| *mk == *k as i32 && mn == n))
        .collect()
}

/// The item layer checksums also identify which ordinary icons can be recoloured.
#[derive(Default, serde::Serialize, serde::Deserialize)]
struct IconStamp {
    key: u64,
    layers: BTreeMap<String, u64>,
}

fn fingerprint(value: impl std::hash::Hash) -> u64 {
    use std::hash::{DefaultHasher, Hasher};
    let mut hasher = DefaultHasher::new();
    value.hash(&mut hasher);
    hasher.finish()
}

fn icon_stamp(dir: &Path) -> Option<IconStamp> {
    serde_json::from_slice(&crate::fs::read("icon cache", &dir.join("stamp"))?).ok()
}

/// Copy the client's icons into the cache unless they are current (the core reads them all once: tens of
/// seconds). Returns how many were written.
pub fn extract_icons(
    dec: &impl Requests,
    game: &wire::GameData,
    dir: &Path,
) -> Result<usize, String> {
    let dir = icon_dir(dir);
    let stamp = dir.join("stamp");
    if game.icons_version.is_empty() {
        // An index can disappear during an update. Do not reuse the old dye inputs.
        crate::fs::remove("icon cache", &stamp, false);
        return Ok(0);
    }
    // The givers of quests and jobs: every portrait the client has for an NPC.
    let portraits: Vec<&str> = game.npc_icons.values().map(String::as_str).collect();
    let mut names: Vec<(wire::IconKind, &str)> = game
        .skill_icons
        .values()
        .map(|n| (wire::IconKind::Skill, n.as_str()))
        .collect();
    names.extend(
        game.job_icons
            .values()
            .map(|n| (wire::IconKind::Job, n.as_str())),
    );
    names.extend(
        game.buff_icons
            .values()
            .map(|n| (wire::IconKind::Buff, n.as_str())),
    );
    names.extend(
        game.rune_icons
            .values()
            .map(|n| (wire::IconKind::Rune, n.as_str())),
    );
    names.extend(
        game.abyss_groups
            .values()
            .filter(|g| !g.icon.is_empty())
            .map(|g| (wire::IconKind::Abyss, g.icon.as_str())),
    );
    names.extend(
        game.raid_groups
            .values()
            .filter(|g| !g.icon.is_empty())
            .map(|g| (wire::IconKind::Raid, g.icon.as_str())),
    );
    names.extend(
        [&game.dimension_hole_icon, &game.summon_circle_icon]
            .into_iter()
            .filter(|n| !n.is_empty())
            .map(|n| (wire::IconKind::Field, n.as_str())),
    );
    // Section icons share the existing field cache with the two hunting ground activities.
    if !game.dimension_hole_icon.is_empty() || !game.summon_circle_icon.is_empty() {
        names.push((wire::IconKind::Field, "location"));
    }
    if !game.raid_groups.is_empty() {
        names.push((wire::IconKind::Field, "raid"));
    }
    if !game.abyss_groups.is_empty() {
        names.push((wire::IconKind::Field, "abyss"));
    }
    for s in &game.barter_shops {
        names.push((wire::IconKind::Npc, s.npc_icon.as_str()));
        names.extend(
            s.products
                .iter()
                .flat_map(|p| [&p.item_icon, &p.price_icon])
                .map(|n| (wire::IconKind::Item, n.as_str())),
        );
    }
    names.extend(portraits.iter().map(|n| (wire::IconKind::Npc, *n)));
    names.extend(
        game.altering_items
            .values()
            .map(|x| (wire::IconKind::Item, x.icon.as_str())),
    );
    names.extend(
        game.altering_facility_icons
            .values()
            .map(|n| (wire::IconKind::Facility, n.as_str())),
    );
    names.extend(
        game.items
            .values()
            .chain(game.moneys.values())
            .map(|x| (item_icon_kind(x), x.icon.as_str())),
    );
    names.extend(
        game.socketables
            .values()
            .map(|x| (socketable_icon_kind(x), x.icon.as_str())),
    );
    if let Some(c) = &game.inventory_catalog {
        names.extend(c.entries.values().filter(|x| !x.icon.is_empty()).map(|x| {
            (
                if x.icon_kind() == wire::IconKind::Rune {
                    wire::IconKind::Rune
                } else {
                    wire::IconKind::Item
                },
                x.icon.as_str(),
            )
        }));
    }
    names.sort_unstable();
    names.dedup();
    let key = fingerprint(("layers-1", game.service, &game.icons_version, &names));
    let mut cache = icon_stamp(&dir).unwrap_or_default();
    let (ask, mut dye_unknown) = if cache.key == key {
        let retry = crate::fs::read_file(dir.join(MISSED)).map_err(|e| e.to_string())?;
        let mut missed: Vec<(i32, String)> =
            serde_json::from_slice(&retry).map_err(|e| e.to_string())?;
        for name in cache.layers.keys() {
            if !dir.join("item").join(format!("{name}.layers")).is_file() {
                missed.push((wire::IconKind::Item as i32, name.clone()));
            }
        }
        if missed.is_empty() {
            return Ok(0);
        }
        (
            still_missing(&names, &missed),
            read_dye_unknown(&dir.join(DYE_UNKNOWN))?,
        )
    } else {
        cache = IconStamp {
            key,
            ..Default::default()
        };
        (names, Vec::new())
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Do not serve a previous version while files are being replaced.
    if !crate::fs::remove("icon cache", &stamp, false) {
        return Err("could not invalidate icon cache".into());
    }
    let n = if ask.is_empty() {
        0
    } else {
        let written = write_icons(dec, &dir, ask, &mut cache, &mut dye_unknown);
        let finished = dec.ask(request::Kind::FinishIcons(wire::FinishIcons {}));
        let n = written?;
        finished?;
        n
    };
    let list = serde_json::to_vec(&dye_unknown).map_err(|e| e.to_string())?;
    crate::fs::write_atomic(&dir.join(DYE_UNKNOWN), &list).map_err(|e| e.to_string())?;
    let bytes = serde_json::to_vec(&cache).map_err(|e| e.to_string())?;
    crate::fs::write_atomic(&stamp, &bytes).map_err(|e| e.to_string())?;
    Ok(n)
}

fn write_icons(
    dec: &impl Requests,
    dir: &Path,
    ask: Vec<(wire::IconKind, &str)>,
    cache: &mut IconStamp,
    dye_unknown: &mut Vec<String>,
) -> Result<usize, String> {
    let mut n = 0;
    let mut unnamed = 0usize;
    let mut missed: Vec<(i32, String)> = Vec::new();
    let mut why: Vec<String> = Vec::new();
    for (kind, name) in ask {
        let sub = match kind {
            wire::IconKind::Skill => "skill",
            wire::IconKind::Job => "job",
            wire::IconKind::Abyss => "abyss",
            wire::IconKind::Raid => "raid",
            wire::IconKind::Field => "field",
            wire::IconKind::Item => "item",
            wire::IconKind::Npc => "npc",
            wire::IconKind::Buff => "buff",
            wire::IconKind::Rune => "rune",
            wire::IconKind::Facility => "facility",
            // Every icon above is asked for with its kind; one that comes without is told and left out, not a
            // reason to stop the others.
            wire::IconKind::Unspecified => {
                crate::log::warn(format_args!("icons: {name}: no kind; not asked for"));
                continue;
            }
        };
        // Only names a file can have (they come from the client).
        if name.is_empty()
            || !name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'.')
            || name.contains("..")
        {
            unnamed += 1;
            continue;
        }
        if kind == wire::IconKind::Item {
            cache.layers.remove(name);
            dye_unknown.retain(|d| d != name);
        }
        match dec.call(request::Kind::GetIcon(wire::GetIcon {
            kind: kind as i32,
            name: name.into(),
            ..Default::default()
        })) {
            Ok(response::Kind::Png(p)) => {
                std::fs::create_dir_all(dir.join(sub)).map_err(|e| e.to_string())?;
                std::fs::write(dir.join(sub).join(format!("{name}.png")), p.data)
                    .map_err(|e| e.to_string())?;
                if let Some(layers) = p.layers {
                    let bytes = layers.encode_to_vec();
                    let path = dir.join(sub).join(format!("{name}.layers"));
                    crate::fs::write_atomic(&path, &bytes).map_err(|e| e.to_string())?;
                    cache.layers.insert(name.into(), fingerprint(&bytes));
                }
                if p.dye_unknown {
                    dye_unknown.push(name.to_string());
                }
                n += 1;
            }
            Ok(response::Kind::IconMissing(_)) => {
                crate::fs::remove(
                    "missing icon",
                    &dir.join(sub).join(format!("{name}.png")),
                    false,
                );
            }
            Ok(_) => {
                missed.push((kind as i32, name.to_string()));
                why.push(format!("{sub}/{name}: not an image"));
            }
            Err(e) => {
                missed.push((kind as i32, name.to_string()));
                why.push(format!("{sub}/{name}: {e}"));
            }
        }
    }
    if unnamed > 0 {
        crate::log::warn(format_args!(
            "icons: {unnamed} names are not file names; not asked for"
        ));
    }
    if !missed.is_empty() {
        crate::log::warn(format_args!(
            "icons: {} not given (asked for again at the next start); first: {}",
            missed.len(),
            why.iter().take(5).cloned().collect::<Vec<_>>().join("; ")
        ));
    }
    let list = serde_json::to_vec(&missed).map_err(|e| e.to_string())?;
    crate::fs::write_atomic(&dir.join(MISSED), &list).map_err(|e| e.to_string())?;
    Ok(n)
}

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct InventoryCategory {
    pub id: String,
    pub name: String,
    pub parent: String,
    pub hide_when_empty: bool,
}

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct BoxContent {
    pub id: String,
    pub count: u32,
    pub choice: bool,
}

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct InventoryEntry {
    pub name: String,
    pub icon: String,
    pub rune: bool,
    pub rarity: Rarity,
    pub categories: Vec<String>,
    pub material: bool,
    pub transferable: Option<bool>,
    pub contents: Vec<BoxContent>,
}

#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct InventoryCatalog {
    pub categories: Vec<InventoryCategory>,
    pub entries: HashMap<String, InventoryEntry>,
}

impl From<&wire::InventoryCatalog> for InventoryCatalog {
    fn from(c: &wire::InventoryCatalog) -> Self {
        Self {
            categories: c
                .categories
                .iter()
                .map(|x| InventoryCategory {
                    id: x.id.clone(),
                    name: x.name.clone(),
                    parent: x.parent.clone(),
                    hide_when_empty: x.hide_when_empty,
                })
                .collect(),
            entries: c
                .entries
                .iter()
                .map(|(id, v)| {
                    (
                        id.clone(),
                        InventoryEntry {
                            name: v.name.clone(),
                            icon: v.icon.clone(),
                            rune: v.icon_kind() == wire::IconKind::Rune,
                            rarity: v.rarity().into(),
                            categories: v.categories.clone(),
                            material: v.material,
                            transferable: v.transferable,
                            contents: v
                                .contents
                                .iter()
                                .map(|x| BoxContent {
                                    id: x.id.clone(),
                                    count: x.count,
                                    choice: x.choice,
                                })
                                .collect(),
                        },
                    )
                })
                .collect(),
        }
    }
}

/// Names as the UI reads them (`game_names`).
#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct GameNames {
    pub inventory_catalog: InventoryCatalog,
    pub skills: HashMap<u32, String>,
    pub monsters: HashMap<u32, String>,
    pub boss_monsters: Vec<u32>,
    pub jobs: HashMap<u32, String>,
    pub companions: HashMap<u32, String>,
    pub pets: HashMap<u32, String>,
    /// Zone names by zone key.
    pub zones: HashMap<u32, String>,
    /// Skill button ("1".."6") by skill key, for skills that sit on one.
    pub slots: HashMap<u32, String>,
    /// Icon name (`icon://localhost/skill/<name>.png`) by skill key.
    pub skill_icons: HashMap<u32, String>,
    /// Icon name (`icon://localhost/job/<name>.png`) by job key.
    pub job_icons: HashMap<u32, String>,
    /// Names of all status effects, by Status effect key.
    pub buffs: HashMap<u32, String>,
    /// Status effects whose icon the game hides (`GameData.hidden_buffs`), by key.
    pub hidden_buffs: Vec<u32>,
    pub debuffs: Vec<u32>,
    /// Daily and weekly missions by mission key.
    pub missions: HashMap<u32, MissionEntry>,
    /// Abyss dungeon seasons' names by key.
    pub abyss_seasons: HashMap<u32, String>,
    /// Raid groups (one boss, all its difficulties) by key.
    pub raid_groups: HashMap<u32, RaidGroupInfo>,
    /// Raids (a boss at one difficulty) by key.
    pub raids: HashMap<u32, RaidInfo>,
    /// Abyss dungeon groups (one place of a season, at every tier) by key.
    pub abyss_groups: HashMap<u32, AbyssGroupInfo>,
    /// Abyss dungeons (a group at one tier, party or solo) by key.
    pub abyss_dungeons: HashMap<u32, AbyssStageInfo>,
    /// When each abyss season runs, a week at a time, earliest first.
    pub abyss_schedules: Vec<AbyssSchedule>,
    /// When each raid rotation runs, a week at a time, earliest first.
    pub raid_schedules: Vec<RaidRotation>,
    /// Limits of black hole entries, once read.
    pub dimension_hole: Option<DimensionHoleLimits>,
    /// Summoning barrier rewards a character can hold (0: not read).
    pub summon_circle_max_rewards: u32,
    /// Abyss difficulties by tier (`AbyssStageInfo.tier`).
    pub abyss_difficulties: HashMap<u32, AbyssDifficulty>,
    /// Icons of black holes and summoning barriers: icon `field/<name>.png` (empty: none).
    pub dimension_hole_icon: String,
    pub summon_circle_icon: String,
    /// Part-time jobs by quest (`ArbeitJobState.quest`).
    pub arbeits: HashMap<u64, ArbeitInfo>,
    /// How often the job board is renewed (minutes; 0: not known).
    pub arbeit_renew_minutes: u32,
    /// NPC names as the game shows them, by internal name (`ArbeitJobState.npc`).
    pub npcs: HashMap<String, String>,
    /// Where the NPCs who give part-time jobs and the moon gates they name stand, by internal name.
    pub place_spots: HashMap<String, PlaceSpot>,
    /// Barter shops and what they sell.
    pub barter_shops: Vec<BarterShop>,
    /// The client's icons as they were read (`GameData.icons_version`): another client (the other service, or this
    /// one updated) may hold another image under the same icon name, so icon URLs carry it and none is kept from
    /// before.
    pub icons_version: String,
    /// Icon name (`icon://localhost/buff/<name>.png`) by status effect key.
    pub buff_icons: HashMap<u32, String>,
    /// Icon name (`icon://localhost/rune/<name>.png`) by status effect key, for the effects a rune puts on.
    pub rune_icons: HashMap<u32, String>,
    /// What the altering facilities make, by `AlterStationWork.item`.
    pub altering_items: HashMap<u32, AlteringItem>,
    /// The altering facilities' names as the game shows them, by `AlterStation` (missing: not known).
    #[cfg_attr(test, ts(type = "Partial<Record<AlterStation, string>>"))]
    pub altering_facilities: HashMap<AlterStation, String>,
    /// The altering facilities' icons (`icon://localhost/facility/<name>.png`), by `AlterStation` (missing: none read).
    #[cfg_attr(test, ts(type = "Partial<Record<AlterStation, string>>"))]
    pub altering_facility_icons: HashMap<AlterStation, String>,
    /// Words in a quest's text as the game shows them, by the marker's kind and the argument that names it
    /// (`wire::QuestWord`). Read by the rules here only, not sent to the UI.
    #[serde(skip)]
    #[cfg_attr(test, ts(skip))]
    pub quest_words: HashMap<(wire::QuestWordKind, String), String>,
    /// The side quests' categories (`Epic`, `Guide`, …), by `QuestState.name`.
    pub quest_categories: HashMap<String, String>,
    /// Every consumable (`ItemStockState.key`): its name and icon.
    pub items: HashMap<u32, ItemLabel>,
    /// The moneys (`MoneyStockState.money`): name and icon.
    pub moneys: HashMap<u32, ItemLabel>,
    /// The client's own words for the app's labels, by term id (`GameData.ui_terms`).
    pub ui_terms: HashMap<String, String>,
    /// How each item is made (`GameData.recipes`), by the item's key: the ways to make it (missing: not made).
    pub recipes: HashMap<u32, Vec<Recipe>>,
    /// Gems and runes (`SocketableStock.key`) by key.
    pub socketables: HashMap<u32, Socketable>,
    /// The kinds of game data whose entries' start times (when they open) were not all read, by kind
    /// (`GameData.unread_start_rows`: `raid_schedule`, `shop_product`, …): how many. An official build left those
    /// entries out, a local build kept them.
    pub unread_start_rows: HashMap<String, u32>,
}

/// One way to make an item: what it takes, and how many it gives.
#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Recipe {
    /// What it takes: item key and amount.
    pub ingredients: Vec<RecipeIngredient>,
    /// How many one making gives.
    pub amount: u32,
    /// The altering facility (`AlterStation` number) it is made at; 0: crafting.
    pub facility: u32,
    /// Seconds since 1970 it can be made from (0: always).
    pub start: f64,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RecipeIngredient {
    pub key: u32,
    pub amount: u32,
}

/// An item's or a money's name and icon.
#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ItemLabel {
    /// As the game shows it ('': not known).
    pub name: String,
    /// Its icon ('': none), of the kind `rune` says: a rune's (`IconKind::Rune`) or else an item's.
    pub icon: String,
    pub rune: bool,
    /// Its rarity (`unknown`: not told).
    pub rarity: Rarity,
}

/// An item's rarity, lowest first (the game's own order).
#[derive(Default, Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Rarity {
    #[default]
    Unknown,
    Common,
    Uncommon,
    Rare,
    Elite,
    Epic,
    Legendary,
    Mythic,
    Unique,
}

impl From<wire::Rarity> for Rarity {
    fn from(r: wire::Rarity) -> Self {
        use wire::Rarity as R;
        match r {
            R::Unspecified => Self::Unknown,
            R::Common => Self::Common,
            R::Uncommon => Self::Uncommon,
            R::Rare => Self::Rare,
            R::Elite => Self::Elite,
            R::Epic => Self::Epic,
            R::Legendary => Self::Legendary,
            R::Mythic => Self::Mythic,
            R::Unique => Self::Unique,
        }
    }
}

impl From<&wire::ItemLabel> for ItemLabel {
    fn from(x: &wire::ItemLabel) -> Self {
        Self {
            name: x.name.clone(),
            icon: x.icon.clone(),
            rune: item_icon_kind(x) == wire::IconKind::Rune,
            rarity: x.rarity().into(),
        }
    }
}

/// Where an item's icon is kept: with the runes, or the items.
fn item_icon_kind(x: &wire::ItemLabel) -> wire::IconKind {
    if x.icon_kind() == wire::IconKind::Rune {
        wire::IconKind::Rune
    } else {
        wire::IconKind::Item
    }
}

/// Which kind of icon a socketable's is.
fn socketable_icon_kind(x: &wire::Socketable) -> wire::IconKind {
    if x.icon_kind() == wire::IconKind::Rune {
        wire::IconKind::Rune
    } else {
        wire::IconKind::Item
    }
}

/// What a gem's, a rune's or an enchantment's effect does to damage, where that is worked out.
#[derive(Default, Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum GearEffectKind {
    /// Shown as words only.
    #[default]
    Text,
    Attack,
    AttackFlat,
    Damage,
    Final,
    CritRate,
    CritDamage,
    PowerfulDamage,
    RapidDamage,
}

impl From<wire::GearEffectKind> for GearEffectKind {
    fn from(k: wire::GearEffectKind) -> Self {
        use wire::GearEffectKind as K;
        match k {
            K::GearEffectUnspecified => Self::Text,
            K::GearEffectAttack => Self::Attack,
            K::GearEffectAttackFlat => Self::AttackFlat,
            K::GearEffectDamage => Self::Damage,
            K::GearEffectFinal => Self::Final,
            K::GearEffectCritRate => Self::CritRate,
            K::GearEffectCritDamage => Self::CritDamage,
            K::GearEffectPowerfulDamage => Self::PowerfulDamage,
            K::GearEffectRapidDamage => Self::RapidDamage,
        }
    }
}

/// One effect, as the game words it, and what it does to damage where known.
#[derive(Default, Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct GearEffect {
    pub text: String,
    pub kind: GearEffectKind,
    /// A share (0.02: 2%), or attack power for `attackFlat`.
    pub value: f64,
}

impl From<&wire::GearEffect> for GearEffect {
    fn from(e: &wire::GearEffect) -> Self {
        Self {
            text: e.text.clone(),
            kind: e.kind().into(),
            value: e.value,
        }
    }
}

/// A gem or a rune that can be set into an item.
#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Socketable {
    /// As the game shows it ('': not known).
    pub name: String,
    /// Its icon ('': none), of the kind `rune` says.
    pub icon: String,
    pub rune: bool,
    /// Its rarity (`unknown`: not read, or one the contract has no value for).
    pub rarity: Rarity,
    pub effects: Vec<GearEffect>,
}

impl From<&wire::Socketable> for Socketable {
    fn from(x: &wire::Socketable) -> Self {
        Self {
            name: x.name.clone(),
            icon: x.icon.clone(),
            rune: socketable_icon_kind(x) == wire::IconKind::Rune,
            rarity: x.rarity().into(),
            effects: x.effects.iter().map(GearEffect::from).collect(),
        }
    }
}

/// What an altering facility makes.
#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AlteringItem {
    /// As the game shows it ('': not known).
    pub name: String,
    /// Its icon (`IconKind::Item`; '': none).
    pub icon: String,
}

/// One NPC's barter shop.
#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS, serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct BarterShop {
    /// Tells the shop apart (the game's key); the page keeps which ones it follows by it.
    pub key: u32,
    pub npc: String,
    pub name: String,
    pub cycle: BarterCycle,
    /// The area it is in, by name and by the client's key ('' for both: not known).
    pub region: String,
    pub region_key: String,
    /// The merchant's portrait (an icon name, `IconKind::Npc`).
    pub npc_icon: String,
    pub products: Vec<BarterProduct>,
}

/// How often a barter shop's stock comes back.
#[derive(Default, Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS, serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub enum BarterCycle {
    #[default]
    Unknown,
    Daily,
    Weekly,
}

/// Who a purchase limit counts for.
#[derive(Default, Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS, serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub enum BarterScope {
    #[default]
    Unknown,
    Character,
    Account,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS, serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct BarterProduct {
    pub reward_id: String,
    /// As in `BarterPurchaseState.product`.
    pub key: u32,
    /// What is got (empty: name not known) and how many.
    pub item: String,
    pub amount: u32,
    /// What is paid: how many of what.
    pub price: u32,
    pub price_item: String,
    /// Times it can be bought in a cycle (0: no limit).
    pub limit: u32,
    pub scope: BarterScope,
    /// Icon names (`IconKind::Item`) of what is got and what is paid.
    pub item_icon: String,
    pub price_icon: String,
    /// What is paid, to match with what is held: the item's key (0: not an item), or the money as its 1-based row
    /// (0: not money).
    pub price_key: u32,
    pub price_money: u32,
    /// When it is on sale (Unix seconds; 0: no start or no end).
    pub start: f64,
    pub end: f64,
    /// Can be bought only on a condition that is not checked.
    pub conditional: bool,
}

/// A part-time job as the client describes it.
#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS, serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct ArbeitInfo {
    #[cfg_attr(test, serde(default))]
    pub high_value: bool,
    /// As the game shows it (it may hold the game's own `$...$` markers).
    pub title: String,
    /// Who gives it.
    pub npc: String,
    /// Where.
    pub place: String,
    pub kind: ArbeitKind,
    pub difficulty: PartTimeLevel,
    /// What it is about (empty for some).
    pub reward: String,
}

/// A fixed place in a field zone (metres on the zone's plane, as `PlaceBook.at` is).
#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PlaceSpot {
    /// Zone key (`Character.zone`).
    pub zone: u32,
    pub x: f32,
    pub y: f32,
    /// A moon gate, not a person: a job's place in another zone is counted through them (`quests.ts`).
    pub gate: bool,
}

/// The places known and where we stand (`place_spots` command).
#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct PlaceBook {
    pub spots: HashMap<String, PlaceSpot>,
    /// Our own place (none until the zone tells it).
    pub at: Option<Standing>,
}

/// Where our own character stands: the zone's key and the metres on its plane.
#[derive(Default, Debug, Clone, Copy, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Standing {
    pub zone: u32,
    pub x: f32,
    pub y: f32,
}

/// A part-time job's kind (`dayOfWeek`: offered on given days of the week).
#[derive(Default, Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS, serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub enum ArbeitKind {
    #[default]
    Unknown,
    Basic,
    DayOfWeek,
    Special,
}

#[derive(Default, Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS, serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub enum PartTimeLevel {
    #[default]
    Unknown,
    Easy,
    Normal,
    Hard,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AbyssDifficulty {
    /// As the game shows it.
    pub name: String,
    /// The color the game shows it in ("#RRGGBB").
    pub color: String,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AbyssGroupInfo {
    pub name: String,
    /// As in `abyss_seasons`.
    pub season: u32,
    /// Its boss thumbnail: icon `abyss/<icon>.png` (empty: none).
    pub icon: String,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AbyssStageInfo {
    /// As in `abyss_groups`.
    pub group: u32,
    /// Its tier, as the client numbers it (higher is harder).
    pub tier: u32,
    pub solo: bool,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AbyssSchedule {
    pub season: u32,
    /// When it runs (Unix seconds).
    pub start: f64,
    pub end: f64,
    /// The groups open in it.
    pub groups: Vec<u32>,
    /// Cycle rewards a character can take in it.
    pub max_weekly_rewards: u32,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RaidRotation {
    /// When it runs (Unix seconds).
    pub start: f64,
    pub end: f64,
    /// The raid groups open in it.
    pub groups: Vec<u32>,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DimensionHoleLimits {
    pub max_daily: u32,
    pub max_weekly: u32,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RaidGroupInfo {
    pub name: String,
    /// Rewards a character can take from its raids in one schedule, before extra ones.
    pub max_rewards: u32,
    /// Its boss thumbnail: icon `raid/<icon>.png` (empty: none).
    pub icon: String,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RaidInfo {
    pub group: u32,
    pub difficulty: String,
}

/// A daily or weekly mission as the client describes it.
#[derive(Default, Debug, Clone, serde::Serialize)]
#[cfg_attr(test, derive(ts_rs::TS, serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct MissionEntry {
    pub title: String,
    pub description: String,
    /// Count at which it is done.
    pub goal: u32,
    /// The membership it needs (membership key, as in `Records::memberships`; 0: none) and its name.
    pub membership: u32,
    pub membership_name: String,
    /// When it is open (Unix seconds; 0: no bound): the game shows only a mission open now.
    pub start: f64,
    pub end: f64,
}

/// The places the core ships with (`GameData.place_spots`), as the app keeps them: what the pages are given and what
/// learned places are checked against both come from here.
pub fn shipped_places(g: &wire::GameData) -> HashMap<String, PlaceSpot> {
    g.place_spots
        .iter()
        .map(|(k, p)| {
            (
                k.clone(),
                PlaceSpot {
                    zone: p.zone,
                    x: p.x,
                    y: p.y,
                    gate: p.gate,
                },
            )
        })
        .collect()
}

impl From<&wire::GameData> for GameNames {
    fn from(g: &wire::GameData) -> Self {
        let m = |m: &BTreeMap<u32, String>| unordered(m);
        Self {
            skills: m(&g.skills),
            monsters: m(&g.monsters),
            boss_monsters: g.boss_monsters.clone(),
            jobs: m(&g.jobs),
            companions: m(&g.companions),
            pets: m(&g.pets),
            zones: m(&g.zones),
            slots: m(&g.slots),
            skill_icons: m(&g.skill_icons),
            job_icons: m(&g.job_icons),
            buffs: m(&g.buffs),
            hidden_buffs: g.hidden_buffs.clone(),
            debuffs: g.debuffs.clone(),
            missions: g
                .missions
                .iter()
                .map(|(k, x)| {
                    (
                        *k,
                        MissionEntry {
                            title: x.title.clone(),
                            description: x.description.clone(),
                            goal: x.goal,
                            membership: x.membership,
                            membership_name: x.membership_name.clone(),
                            start: x.start,
                            end: x.end,
                        },
                    )
                })
                .collect(),
            abyss_seasons: m(&g.abyss_seasons),
            raid_groups: g
                .raid_groups
                .iter()
                .map(|(k, x)| {
                    (
                        *k,
                        RaidGroupInfo {
                            name: x.name.clone(),
                            max_rewards: x.max_rewards,
                            icon: x.icon.clone(),
                        },
                    )
                })
                .collect(),
            raids: g
                .raids
                .iter()
                .map(|(k, x)| {
                    (
                        *k,
                        RaidInfo {
                            group: x.group,
                            difficulty: x.difficulty.clone(),
                        },
                    )
                })
                .collect(),
            abyss_groups: g
                .abyss_groups
                .iter()
                .map(|(k, x)| {
                    (
                        *k,
                        AbyssGroupInfo {
                            name: x.name.clone(),
                            season: x.season,
                            icon: x.icon.clone(),
                        },
                    )
                })
                .collect(),
            abyss_dungeons: g
                .abyss_dungeons
                .iter()
                .map(|(k, x)| {
                    (
                        *k,
                        AbyssStageInfo {
                            group: x.group,
                            tier: x.tier,
                            solo: x.solo,
                        },
                    )
                })
                .collect(),
            abyss_schedules: g
                .abyss_schedules
                .iter()
                .map(|s| AbyssSchedule {
                    season: s.season,
                    start: s.start,
                    end: s.end,
                    groups: s.groups.clone(),
                    max_weekly_rewards: s.max_weekly_rewards,
                })
                .collect(),
            raid_schedules: g
                .raid_schedules
                .iter()
                .map(|s| RaidRotation {
                    start: s.start,
                    end: s.end,
                    groups: s.groups.clone(),
                })
                .collect(),
            dimension_hole: g.dimension_hole.map(|d| DimensionHoleLimits {
                max_daily: d.max_daily,
                max_weekly: d.max_weekly,
            }),
            summon_circle_max_rewards: g.summon_circle_max_rewards,
            dimension_hole_icon: g.dimension_hole_icon.clone(),
            summon_circle_icon: g.summon_circle_icon.clone(),
            abyss_difficulties: g
                .abyss_difficulties
                .iter()
                .map(|(k, d)| {
                    (
                        *k,
                        AbyssDifficulty {
                            name: d.name.clone(),
                            color: d.color.clone(),
                        },
                    )
                })
                .collect(),
            arbeits: g
                .arbeits
                .iter()
                .map(|(k, a)| (*k, ArbeitInfo::from(a)))
                .collect(),
            arbeit_renew_minutes: g.arbeit_renew_minutes,
            npcs: unordered(&g.npcs),
            place_spots: shipped_places(g),
            buff_icons: m(&g.buff_icons),
            rune_icons: m(&g.rune_icons),
            inventory_catalog: g
                .inventory_catalog
                .as_ref()
                .map(InventoryCatalog::from)
                .unwrap_or_default(),
            items: g
                .items
                .iter()
                .map(|(k, x)| (*k, ItemLabel::from(x)))
                .collect(),
            moneys: g
                .moneys
                .iter()
                .map(|(k, x)| (*k, ItemLabel::from(x)))
                .collect(),
            socketables: g
                .socketables
                .iter()
                .map(|(k, x)| (*k, Socketable::from(x)))
                .collect(),
            barter_shops: g
                .barter_shops
                .iter()
                .map(|s| BarterShop {
                    key: s.key,
                    region: s.region.clone(),
                    region_key: s.region_key.clone(),
                    npc_icon: s.npc_icon.clone(),
                    npc: s.npc.clone(),
                    name: s.name.clone(),
                    cycle: match s.cycle() {
                        wire::BarterCycle::Daily => BarterCycle::Daily,
                        wire::BarterCycle::Weekly => BarterCycle::Weekly,
                        wire::BarterCycle::Unspecified => BarterCycle::Unknown,
                    },
                    products: s
                        .products
                        .iter()
                        .map(|p| BarterProduct {
                            reward_id: p.reward_id.clone(),
                            key: p.key,
                            item: p.item.clone(),
                            amount: p.amount,
                            price: p.price,
                            price_item: p.price_item.clone(),
                            limit: p.limit,
                            scope: match p.scope() {
                                wire::BarterScope::Character => BarterScope::Character,
                                wire::BarterScope::Account => BarterScope::Account,
                                wire::BarterScope::Unspecified => BarterScope::Unknown,
                            },
                            item_icon: p.item_icon.clone(),
                            price_icon: p.price_icon.clone(),
                            price_key: p.price_key,
                            price_money: p.price_money,
                            start: p.start,
                            end: p.end,
                            conditional: p.conditional,
                        })
                        .collect(),
                })
                .collect(),
            icons_version: g.icons_version.clone(),
            altering_items: g
                .altering_items
                .iter()
                .map(|(k, x)| {
                    (
                        *k,
                        AlteringItem {
                            name: x.name.clone(),
                            icon: x.icon.clone(),
                        },
                    )
                })
                .collect(),
            altering_facilities: by_facility(&g.altering_facilities),
            altering_facility_icons: by_facility(&g.altering_facility_icons),
            quest_words: quest_words(&g.quest_words),
            quest_categories: unordered(&g.quest_categories),
            ui_terms: unordered(&g.ui_terms),
            recipes: g
                .recipes
                .iter()
                .map(|(k, l)| {
                    let list = l
                        .recipes
                        .iter()
                        .map(|r| Recipe {
                            ingredients: r
                                .ingredients
                                .iter()
                                .map(|i| RecipeIngredient {
                                    key: i.key,
                                    amount: i.amount,
                                })
                                .collect(),
                            amount: r.r#yield,
                            facility: r.facility,
                            start: r.start,
                        })
                        .collect();
                    (*k, list)
                })
                .collect(),
            unread_start_rows: unread_start_rows(&g.unread_starts),
        }
    }
}

/// Quest words by (kind, id). A kind this build does not know is left out (logged): its markers are then told
/// unknown (`rules::Drift`).
fn quest_words(words: &[wire::QuestWord]) -> HashMap<(wire::QuestWordKind, String), String> {
    let mut out = HashMap::new();
    let mut unknown = BTreeMap::<i32, usize>::new();
    for w in words {
        match wire::QuestWordKind::try_from(w.kind) {
            Ok(k) if k != wire::QuestWordKind::Unspecified => {
                out.insert((k, w.id.clone()), w.word.clone());
            }
            _ => *unknown.entry(w.kind).or_default() += 1,
        }
    }
    if !unknown.is_empty() {
        crate::log::warn(format_args!(
            "game data: quest words of kinds this build does not know, left out (kind: count): {unknown:?}"
        ));
    }
    out
}

/// Rows whose opening time was not read, by kind: keyed as before contract 1.22 (the kind's name in snake case,
/// `raid_schedule`, …) until the status bar takes the kinds themselves. A kind this build does not know (or none)
/// is `unknown_<value>`, each its own (the status bar counts those as "other"), and logged.
fn unread_start_rows(starts: &[wire::UnreadStart]) -> HashMap<String, u32> {
    let mut out = HashMap::<String, u32>::new();
    for u in starts {
        let key = match wire::UnreadKind::try_from(u.kind) {
            Ok(k) if k != wire::UnreadKind::Unspecified => k
                .as_str_name()
                .trim_start_matches("UNREAD_KIND_")
                .to_ascii_lowercase(),
            _ => {
                crate::log::warn(format_args!(
                    "game data: {} rows of an unread kind this build does not know ({})",
                    u.rows, u.kind
                ));
                format!("unknown_{}", u.kind)
            }
        };
        *out.entry(key).or_default() += u.rows;
    }
    out
}

/// The contract's maps are ordered (mmk-proto writes BTreeMap); the app's own are not, and need not be.
fn unordered<K: Clone + Eq + std::hash::Hash, V: Clone>(m: &BTreeMap<K, V>) -> HashMap<K, V> {
    m.iter().map(|(k, v)| (k.clone(), v.clone())).collect()
}

/// A map by wire::AlterStation number as one by AlterStation, those not known left out.
fn by_facility(m: &BTreeMap<u32, String>) -> HashMap<AlterStation, String> {
    m.iter()
        .filter_map(|(k, v)| {
            Some((
                AlterStation::from_proto(wire::AlterStation::try_from(*k as i32).ok()?),
                v.clone(),
            ))
        })
        .filter(|(f, _)| *f != AlterStation::Unknown)
        .collect()
}

impl From<&wire::ArbeitInfo> for ArbeitInfo {
    fn from(a: &wire::ArbeitInfo) -> Self {
        let kind = match a.kind() {
            wire::ArbeitKind::Basic => ArbeitKind::Basic,
            wire::ArbeitKind::DayOfWeek => ArbeitKind::DayOfWeek,
            wire::ArbeitKind::Special => ArbeitKind::Special,
            wire::ArbeitKind::Unspecified => ArbeitKind::Unknown,
        };
        let difficulty = match a.difficulty() {
            wire::PartTimeLevel::Easy => PartTimeLevel::Easy,
            wire::PartTimeLevel::Normal => PartTimeLevel::Normal,
            wire::PartTimeLevel::Hard => PartTimeLevel::Hard,
            wire::PartTimeLevel::Unspecified => PartTimeLevel::Unknown,
        };
        ArbeitInfo {
            title: a.title.clone(),
            npc: a.npc.clone(),
            place: a.place.clone(),
            kind,
            difficulty,
            reward: a.reward.clone(),
            high_value: a.high_value,
        }
    }
}

/// The game data and the UI's copy of its names.
pub struct Game {
    pub data: wire::GameData,
    pub names: GameNames,
}

impl From<wire::GameData> for Game {
    fn from(data: wire::GameData) -> Self {
        Self {
            names: GameNames::from(&data),
            data,
        }
    }
}

// ---------- in the app ----------

pub(crate) fn load_game(
    app: AppHandle,
    slot: Arc<OnceLock<Arc<Game>>>,
    dir: PathBuf,
    region: &'static str,
    icons: Arc<AtomicBool>,
    tracker: Arc<Mutex<tracker::Tracker>>,
) {
    std::thread::spawn(move || {
        let Some(dec) = crate::mmk_core::get() else {
            return;
        };
        let g = match load(&*dec, &dir, region) {
            Ok(g) => g,
            Err(e) => return log::warn(format_args!("game data ({region}): {e}")),
        };
        if let Some(c) = &g.calc
            && let Some(r) = &c.rules
        {
            let unknown = mmk_meter::calc::unknown_notes(r);
            if !unknown.is_empty() {
                log::warn(format_args!(
                    "game data: calculation notes this build does not know (shown as such): {unknown:?}"
                ));
            }
        }
        {
            let mut t = tracker.lock();
            t.use_game(&g);
            // What was seen of the places is kept per service, beside the game data.
            t.character.places.attach(
                dir.join(format!("places-{region}.json")),
                shipped_places(&g),
            );
        }
        let game = Arc::new(Game::from(g));
        let _ = slot.set(game.clone());
        crate::confirm_purchases(&app);
        web::emit(&app, "names", ());
        crate::overlay::data_ready(&app, "names");
        // A one-off copy per client update.
        match extract_icons(&*dec, &game.data, &dir) {
            Ok(_) => {
                icons.store(true, Ordering::Relaxed);
                web::emit(&app, "icons", ());
                crate::overlay::data_ready(&app, "icons");
            }
            Err(e) => log::warn(format_args!("icons: {e}")),
        }
    });
}

/// Where the game data is cached, icons included ([`game`]); set once at start.
pub(crate) static GAME_DIR: OnceLock<PathBuf> = OnceLock::new();

/// `<skill|job|abyss|raid|field|item|npc|buff|rune|facility>/<name>.png` from the icon cache.
pub(crate) fn icon_bytes(path: &str) -> Option<Vec<u8>> {
    let path = path.trim_start_matches('/');
    let ok = path.ends_with(".png")
        && path.split('/').count() == 2
        && path
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_/.".contains(&c))
        && !path.contains("..");
    if !ok {
        return None;
    }
    let dir = icon_dir(GAME_DIR.get()?);
    if let Some(stem) = path
        .strip_prefix("item/")
        .and_then(|p| p.strip_suffix(".png"))
        && let Some((name, colour)) = stem.rsplit_once('.')
        && let Some(dye) = crate::character::dye_of(colour)
    {
        return dyed_icon(&*crate::mmk_core::get()?, &dir, name, dye);
    }
    crate::fs::read("icon", &dir.join(path))
}

/// A new colour is rendered solely from this item's cached layers. Missing or damaged
/// layers fall back to the ordinary PNG and are picked up by the next extraction.
fn dyed_icon(dec: &impl Requests, dir: &Path, name: &str, dye: Vec<u32>) -> Option<Vec<u8>> {
    let item = dir.join("item");
    let ordinary = || crate::fs::read("icon", &item.join(format!("{name}.png")));
    let Some(cache) = icon_stamp(dir) else {
        return ordinary();
    };
    let Some(&checksum) = cache.layers.get(name) else {
        return ordinary();
    };
    let file = item.join(format!(
        "{name}.{}.{:x}.png",
        crate::character::dye_name(&dye),
        cache.key
    ));
    if let Some(png) = crate::fs::read("icon", &file) {
        return Some(png);
    }
    let path = item.join(format!("{name}.layers"));
    let Some(bytes) = crate::fs::read("icon layers", &path) else {
        return ordinary();
    };
    let Some(layers) = (fingerprint(&bytes) == checksum)
        .then(|| wire::DyeLayers::decode(bytes.as_slice()).ok())
        .flatten()
    else {
        crate::fs::remove("damaged icon layers", &path, false);
        return ordinary();
    };
    let Ok(response::Kind::Png(p)) = dec.call(request::Kind::GetIcon(wire::GetIcon {
        kind: wire::IconKind::Item as i32,
        name: name.into(),
        dye,
        layers: Some(layers),
    })) else {
        return ordinary();
    };
    crate::fs::logged("icon cache", &file, crate::fs::write_atomic(&file, &p.data));
    Some(p.data)
}

/// icon://localhost/<skill|job|abyss|raid|field|item|npc|buff|rune|facility>/<name>.png, from the icon cache.
pub(crate) fn icon_response(path: &str) -> tauri::http::Response<Vec<u8>> {
    match icon_bytes(path) {
        Some(body) => tauri::http::Response::builder()
            .header("Content-Type", "image/png")
            .header("Cache-Control", "max-age=86400")
            .body(body)
            .unwrap(),
        None => tauri::http::Response::builder()
            .status(404)
            .body(Vec::new())
            .unwrap(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boss_keys_travel_with_monster_names() {
        let g = wire::GameData {
            boss_monsters: vec![9, 10],
            field_boss_monsters: vec![10],
            monsters: [(9, "Boss".into()), (10, "Field".into())].into(),
            ..Default::default()
        };
        let names = GameNames::from(&g);
        assert_eq!(names.boss_monsters, [9, 10]);
        assert_eq!(names.monsters[&10], "Field");
    }

    #[test]
    fn a_shipped_moon_gate_stays_a_moon_gate_for_the_pages() {
        let spot = |gate| wire::PlaceSpot {
            zone: 1,
            x: 2.0,
            y: 3.0,
            gate,
        };
        let g = wire::GameData {
            place_spots: [
                ("Gate".to_string(), spot(true)),
                ("Giver".to_string(), spot(false)),
            ]
            .into_iter()
            .collect(),
            ..Default::default()
        };
        let n = GameNames::from(&g);
        assert!(n.place_spots["Gate"].gate && !n.place_spots["Giver"].gate);
        let s = shipped_places(&g);
        assert!(s["Gate"].gate && !s["Giver"].gate);
        assert_eq!((s["Gate"].zone, s["Gate"].x, s["Gate"].y), (1, 2.0, 3.0));
    }

    #[test]
    fn game_data_is_asked_for_and_taken_from_the_service_followed() {
        for (region, r) in [("tw", wire::Region::Tw), ("jp", wire::Region::Jp)] {
            let request::Kind::LoadGameData(l) = load_request("v9".into(), region) else {
                panic!()
            };
            assert_eq!((l.service(), l.known_version.as_str()), (r, "v9"));
            let g = wire::GameData {
                service: r as i32,
                ..Default::default()
            };
            assert_eq!(of_service(&g, region), Ok(()));
        }
        let tw = wire::GameData {
            service: wire::Region::Tw as i32,
            ..Default::default()
        };
        assert!(of_service(&tw, "jp").is_err());
        assert!(of_service(&wire::GameData::default(), "tw").is_err());
        // No service told, for one not known: not taken as a match.
        assert!(of_service(&wire::GameData::default(), "kr").is_err());
    }

    /// A core that answers LoadGameData with `0` and acks the rest.
    struct Answers(wire::GameData);

    impl Requests for Answers {
        fn call(&self, k: request::Kind) -> Result<response::Kind, String> {
            Ok(match k {
                request::Kind::LoadGameData(_) => response::Kind::GameData(self.0.clone()),
                _ => response::Kind::Ack(Default::default()),
            })
        }
    }

    #[test]
    fn game_data_of_another_service_is_not_loaded() {
        let dir = tempfile::tempdir().unwrap();
        let of = |r: wire::Region| {
            Answers(wire::GameData {
                version: "v1".into(),
                service: r as i32,
                ..Default::default()
            })
        };
        let g = load(&of(wire::Region::Tw), dir.path(), "tw").unwrap();
        assert_eq!(g.service(), wire::Region::Tw);
        let e = load(&of(wire::Region::Jp), dir.path(), "tw").unwrap_err();
        assert!(e.contains("not the tw one"), "{e}");
    }

    #[test]
    fn quest_words_are_kept_by_kind_and_id_and_kinds_not_known_left_out() {
        use wire::QuestWordKind as K;
        let w = |kind: i32, id: &str, word: &str| wire::QuestWord {
            kind,
            id: id.into(),
            word: word.into(),
        };
        let got = quest_words(&[
            w(K::World as i32, "1", "a"),
            w(K::FakeItem as i32, "1", "b"),
            w(K::Item as i32, "2", "c"),
            w(K::Unspecified as i32, "3", "d"),
            w(99, "4", "e"),
        ]);
        assert_eq!(
            got,
            [
                ((K::World, "1".to_string()), "a".to_string()),
                ((K::FakeItem, "1".to_string()), "b".to_string()),
                ((K::Item, "2".to_string()), "c".to_string()),
            ]
            .into()
        );
    }

    #[test]
    fn unread_rows_are_keyed_by_kind_and_kinds_not_known_do_not_take_each_others_place() {
        use wire::UnreadKind as K;
        let u = |kind: i32, rows| wire::UnreadStart { kind, rows };
        let got = unread_start_rows(&[
            u(K::Pet as i32, 2),
            u(K::ShopProduct as i32, 1),
            u(K::ShopProduct as i32, 4),
            u(98, 3),
            u(99, 5),
            u(K::Unspecified as i32, 6),
        ]);
        assert_eq!(
            got,
            [
                ("pet".to_string(), 2),
                ("shop_product".to_string(), 5),
                ("unknown_98".to_string(), 3),
                ("unknown_99".to_string(), 5),
                ("unknown_0".to_string(), 6),
            ]
            .into()
        );
    }

    #[test]
    fn rarities_are_each_their_own_on_items_and_socketables() {
        use wire::Rarity as R;
        for (r, want) in [
            (R::Unspecified, Rarity::Unknown),
            (R::Common, Rarity::Common),
            (R::Uncommon, Rarity::Uncommon),
            (R::Rare, Rarity::Rare),
            (R::Elite, Rarity::Elite),
            (R::Epic, Rarity::Epic),
            (R::Legendary, Rarity::Legendary),
            (R::Mythic, Rarity::Mythic),
            (R::Unique, Rarity::Unique),
        ] {
            assert_eq!(Rarity::from(r), want, "{r:?}");
            let label = wire::ItemLabel {
                rarity: r as i32,
                ..Default::default()
            };
            assert_eq!(ItemLabel::from(&label).rarity, want);
            let gem = wire::Socketable {
                rarity: r as i32,
                ..Default::default()
            };
            assert_eq!(Socketable::from(&gem).rarity, want);
        }
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires MMK_CORE_DLL and the installed client, run alone to measure private memory"]
    fn icon_cache_integration() {
        use crate::mmk_core::Core;
        use std::cell::{Cell, RefCell};
        use std::time::{Duration, Instant};

        const COLOUR: u32 = 0xff37_2128;
        let private = || crate::sysstat::app_mb().expect("read MMK private memory");
        struct Probe<'a> {
            core: &'a Core,
            scans: Cell<usize>,
            missing: Cell<usize>,
            renders: Cell<usize>,
            original: RefCell<Option<(String, Vec<u8>)>>,
        }
        impl Requests for Probe<'_> {
            fn call(&self, k: request::Kind) -> Result<response::Kind, String> {
                match &k {
                    request::Kind::GetIcon(i) if i.layers.is_some() => {
                        self.renders.set(self.renders.get() + 1);
                    }
                    request::Kind::GetIcon(_) => self.scans.set(self.scans.get() + 1),
                    request::Kind::FinishIcons(_) => {
                        eprintln!(
                            "before finish {:.2} MiB",
                            crate::sysstat::app_mb().expect("read MMK private memory")
                        );
                    }
                    _ => {}
                }
                let name = match &k {
                    request::Kind::GetIcon(i) => i.name.clone(),
                    _ => String::new(),
                };
                let result = self.core.call(k)?;
                match &result {
                    response::Kind::IconMissing(_) => self.missing.set(self.missing.get() + 1),
                    response::Kind::Png(p) if p.dye_unknown && self.original.borrow().is_none() => {
                        let response::Kind::Png(p) =
                            self.core.call(request::Kind::GetIcon(wire::GetIcon {
                                kind: wire::IconKind::Item as i32,
                                name: name.clone(),
                                dye: vec![COLOUR],
                                ..Default::default()
                            }))?
                        else {
                            panic!("expected a reference colour from the open batch")
                        };
                        self.original.replace(Some((name, p.data)));
                    }
                    _ => {}
                }
                Ok(result)
            }
        }
        let dll = mmk_testkit::core_dll().expect("set MMK_CORE_DLL to the test build");
        // SAFETY: the caller explicitly selects the trusted local test build.
        let open = || unsafe { Core::load(&dll) }.unwrap();
        let region = std::env::var("MMK_TEST_REGION").unwrap_or_else(|_| "tw".into());
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let icons = icon_dir(dir);
        let core = open();
        let game = load(&core, dir, &region).unwrap();
        fn probe(core: &Core) -> Probe<'_> {
            Probe {
                core,
                scans: Cell::new(0),
                missing: Cell::new(0),
                renders: Cell::new(0),
                original: Default::default(),
            }
        }
        let cold = probe(&core);
        let baseline = private();
        let start = Instant::now();
        let written = extract_icons(&cold, &game, dir).unwrap();
        let after = private();
        let retained_mib = after - baseline;
        eprintln!(
            "{region} cold {:?}, {written} written, {} absent, {} layers, tables {baseline:.2}, finished {after:.2}, delta {retained_mib:.2} MiB",
            start.elapsed(),
            cold.missing.get(),
            icon_stamp(&icons).unwrap().layers.len()
        );
        assert!(written > 0 && cold.scans.get() == written + cold.missing.get());
        assert!(retained_mib < 30.0);
        let (name, original) = cold.original.take().unwrap();
        assert!(dye_unknown_icons(dir).contains(&name));
        drop(cold);
        drop(game);
        drop(core);

        let core = open();
        let warm = probe(&core);
        let game = load(&core, dir, &region).unwrap();
        std::thread::sleep(Duration::from_secs(4));
        let before = private();
        let start = Instant::now();
        assert_eq!(extract_icons(&warm, &game, dir), Ok(0));
        let elapsed = start.elapsed();
        let ready = private();
        for _ in 0..2 {
            let png = dyed_icon(&warm, &icons, &name, vec![COLOUR]).unwrap();
            assert_eq!(png, original);
        }
        let coloured = private();
        let scans = warm.scans.get();
        eprintln!(
            "{region} warm {elapsed:?}, {scans} archive requests, tables {before:.2}, ready {ready:.2}, recoloured {coloured:.2} MiB"
        );
        assert_eq!(scans, 0);
        assert_eq!(warm.renders.get(), 1);
        assert!(coloured - before < 30.0);
        // A cache hit loads gear in the background. Report this separately from icon work.
        std::thread::sleep(Duration::from_secs(8));
        let settled = private();
        eprintln!("{region} warm at 12s {settled:.2} MiB");
        assert!(settled - baseline < 30.0);
    }

    #[derive(Default)]
    struct IconSource {
        calls: std::cell::RefCell<Vec<String>>,
        failed: std::cell::Cell<bool>,
    }

    impl Requests for IconSource {
        fn call(&self, k: request::Kind) -> Result<response::Kind, String> {
            use response::Kind::*;
            match k {
                request::Kind::FinishIcons(_) => {
                    self.calls.borrow_mut().push("finish".into());
                    Ok(Ack(wire::Ack {}))
                }
                request::Kind::GetIcon(i) => {
                    if let Some(l) = i.layers {
                        assert_eq!(l.base, [1]);
                        assert_eq!(l.mask0, [2]);
                        assert_eq!(l.mask1, [3]);
                        self.calls.borrow_mut().push("dye".into());
                        return Ok(Png(wire::Png {
                            data: vec![i.dye[0] as u8],
                            ..Default::default()
                        }));
                    }
                    assert!(i.dye.is_empty(), "reopened the archive for a colour");
                    self.calls.borrow_mut().push(i.name.clone());
                    if i.name == "absent" {
                        return Ok(IconMissing(wire::IconMissing {}));
                    }
                    if i.name == "retry" && !self.failed.replace(true) {
                        return Err("temporary read failure".into());
                    }
                    Ok(Png(wire::Png {
                        data: vec![42],
                        dye_unknown: i.name == "hat",
                        layers: (i.name == "hat").then(|| wire::DyeLayers {
                            base: vec![1],
                            mask0: vec![2],
                            mask1: vec![3],
                        }),
                    }))
                }
                _ => panic!("unexpected call"),
            }
        }
    }

    fn icon_game() -> wire::GameData {
        wire::GameData {
            icons_version: "v1".into(),
            inventory_catalog: Some(wire::InventoryCatalog {
                entries: [("equipment:1", "Hat", "hat"), ("item:2", "Plain", "plain")]
                    .into_iter()
                    .map(|(id, name, icon)| {
                        (
                            id.into(),
                            wire::InventoryEntry {
                                name: name.into(),
                                icon: icon.into(),
                                icon_kind: wire::IconKind::Item as i32,
                                ..Default::default()
                            },
                        )
                    })
                    .collect(),
                ..Default::default()
            }),
            ..Default::default()
        }
    }

    #[test]
    fn inventory_catalog_supplies_equipment_labels_and_icons() {
        let game = icon_game();
        let names = serde_json::to_value(GameNames::from(&game)).unwrap();
        let hat = &names["inventoryCatalog"]["entries"]["equipment:1"];
        assert_eq!(hat["name"], "Hat");
        assert_eq!(hat["icon"], "hat");
        assert!(names.get("equipment").is_none());
        assert!(names.get("equipmentIcons").is_none());
    }

    #[test]
    fn progress_group_icons_are_cached_once_alongside_the_activity_icons() {
        let source = IconSource::default();
        let dir = tempfile::tempdir().unwrap();
        let mut game = wire::GameData {
            icons_version: "v1".into(),
            dimension_hole_icon: "hole".into(),
            ..Default::default()
        };
        game.raid_groups.entry(1).or_default();
        game.abyss_groups.entry(2).or_default();
        assert_eq!(extract_icons(&source, &game, dir.path()), Ok(4));
        for name in ["location", "raid", "abyss", "hole"] {
            assert!(
                icon_dir(dir.path())
                    .join(format!("field/{name}.png"))
                    .is_file()
            );
        }
        source.calls.take();
        assert_eq!(extract_icons(&source, &game, dir.path()), Ok(0));
        assert!(source.calls.take().is_empty());
    }

    #[test]
    fn icon_cache_retries_only_errors() {
        let source = IconSource::default();
        let d = tempfile::tempdir().unwrap();
        let dir = d.path();
        let mut g = icon_game();
        g.skill_icons = [(1, "absent".into()), (2, "retry".into())].into();
        assert_eq!(extract_icons(&source, &g, dir), Ok(2));
        assert_eq!(
            source.calls.take(),
            ["absent", "retry", "hat", "plain", "finish"]
        );
        assert_eq!(extract_icons(&source, &g, dir), Ok(1));
        assert_eq!(source.calls.take(), ["retry", "finish"]);
        assert_eq!(extract_icons(&source, &g, dir), Ok(0));
        assert!(source.calls.take().is_empty());
        assert_eq!(dye_unknown_icons(dir), ["hat"]);
        g.skill_icons.insert(2, "renamed".into());
        assert_eq!(extract_icons(&source, &g, dir), Ok(3));
        assert_eq!(
            source.calls.take(),
            ["absent", "renamed", "hat", "plain", "finish"]
        );
        g.icons_version = "v2".into();
        assert_eq!(extract_icons(&source, &g, dir), Ok(3));
        assert_eq!(extract_icons(&source, &g, &dir.join("jp")), Ok(3));
    }

    #[test]
    fn icon_batch_finishes_after_write_failure() {
        let source = IconSource::default();
        let d = tempfile::tempdir().unwrap();
        let icons = icon_dir(d.path());
        std::fs::create_dir_all(&icons).unwrap();
        std::fs::write(icons.join("item"), b"blocked").unwrap();
        assert!(extract_icons(&source, &icon_game(), d.path()).is_err());
        assert_eq!(source.calls.take(), ["hat", "finish"]);
        assert!(!icons.join("stamp").exists());
    }

    #[test]
    fn dyed_icon_uses_cached_layers() {
        let source = IconSource::default();
        let d = tempfile::tempdir().unwrap();
        let dir = d.path();
        let mut game = icon_game();
        let icons = icon_dir(dir);
        let get = |name, dye| dyed_icon(&source, &icons, name, vec![dye]);
        assert_eq!(get("hat", 5), None);
        assert!(source.calls.take().is_empty());
        extract_icons(&source, &game, dir).unwrap();
        source.calls.take();
        assert_eq!(get("hat", 5), Some(vec![5]));
        assert_eq!(get("hat", 5), Some(vec![5]));
        assert_eq!(get("plain", 6), Some(vec![42]));
        assert_eq!(source.calls.take(), ["dye"]);
        game.icons_version = "v2".into();
        extract_icons(&source, &game, dir).unwrap();
        source.calls.take();
        assert_eq!(get("hat", 5), Some(vec![5]));
        assert_eq!(source.calls.take(), ["dye"]);
        std::fs::write(icons.join("item/hat.layers"), b"broken").unwrap();
        assert_eq!(get("hat", 7), Some(vec![42]));
        assert!(source.calls.take().is_empty());
        extract_icons(&source, &game, dir).unwrap();
        assert_eq!(source.calls.take(), ["hat", "finish"]);
        assert_eq!(get("hat", 7), Some(vec![7]));
        source.calls.take();
        game.icons_version.clear();
        assert_eq!(extract_icons(&source, &game, dir), Ok(0));
        assert_eq!(get("hat", 7), Some(vec![42]));
        assert_eq!(get("hat", 8), Some(vec![42]));
        assert!(source.calls.take().is_empty());
    }

    #[test]
    fn only_the_icons_not_given_last_time_are_asked_for_again() {
        use wire::IconKind::{Item, Skill};
        let names = [(Skill, "a"), (Item, "a"), (Item, "b")];
        let missed = vec![
            (Item as i32, "a".to_string()),
            (Skill as i32, "z".to_string()),
        ];
        assert_eq!(still_missing(&names, &missed), [(Item, "a")]);
        assert!(still_missing(&names, &[]).is_empty());
    }

    #[test]
    fn the_dye_unknown_list_is_empty_only_when_it_was_never_written() {
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("dye-unknown.json");
        assert_eq!(read_dye_unknown(&path), Ok(Vec::new()));
        std::fs::write(&path, br#"["a","b"]"#).unwrap();
        assert_eq!(
            read_dye_unknown(&path),
            Ok(vec!["a".to_string(), "b".to_string()])
        );
        std::fs::write(&path, b"not json").unwrap();
        assert!(read_dye_unknown(&path).is_err());
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(
            read_dye_unknown(&path).is_err(),
            "a folder in its place is a read error, not an empty list"
        );
    }

    #[test]
    fn the_cache_holds_while_the_version_does() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().to_path_buf();
        std::fs::create_dir_all(&dir).unwrap();
        let mut g = wire::GameData::default();
        g.jobs.insert(3, "法師".into());
        g.named_effects.push(9);
        let mut b = b"11-1-2\n".to_vec();
        g.encode(&mut b).unwrap();
        crate::fs::write_atomic(&dir.join(FILE), &b).unwrap();
        assert_eq!(cached(&dir.join(FILE), "11-1-2"), Some(g));
        assert_eq!(cached(&dir.join(FILE), "12-1-2"), None);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
    }
}
