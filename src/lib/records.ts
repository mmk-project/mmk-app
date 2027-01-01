// What a character has left of the content with limited rewards: raids by group, the abyss season running now,
// black holes and summoning barriers. Counts are what was used of a limit, so a full bar means none is left.
import type { CharacterNow, GameNames, MissionList, Records } from '@/types'
import { t } from '@/lib/i18n'

type Names = Pick<
  GameNames,
  | 'raidGroups'
  | 'raids'
  | 'abyssSeasons'
  | 'abyssGroups'
  | 'abyssDungeons'
  | 'abyssSchedules'
  | 'raidSchedules'
  | 'abyssDifficulties'
  | 'summonCircleMaxRewards'
>

export type RaidRow = {
  key: number
  name: string
  /** Distinct difficulties rewarded this rotation. The game only reports lifetime clears. */
  difficulties: { name: string; color: string }[]
  /** Its boss thumbnail (icon name; empty: none). */
  icon: string
}

/**
 * The raid groups the character has a record of (others are not open to it, or not in the game yet) that the
 * rotation running at `now` (Unix seconds) opens. Without a rotation known for `now`, every one with a record.
 */
export function raidRows(
  r: Records,
  names: Pick<Names, 'raidGroups' | 'raids' | 'raidSchedules' | 'abyssDifficulties'>,
  now: number,
  stale = false,
): RaidRow[] {
  const s = (names.raidSchedules ?? []).find((x) => x.start <= now && (!x.end || now < x.end))
  const open = s ? new Set(s.groups) : null
  const current = !stale && (!s || r.updated >= s.start)
  // Raids share difficulty names with the abyss, but supply no tier or color of their own.
  const colors = new Map<string, string>()
  for (const { name, color } of Object.values(names.abyssDifficulties ?? {})) {
    if (name && /^#[\da-f]{6}$/i.test(color)) colors.set(name, color)
  }
  return r.raidGroups
    .filter((g) => names.raidGroups[g.key] && (!open || open.has(g.key)))
    .map((g) => {
      const info = names.raidGroups[g.key]!
      const difficulties = new Set<string>()
      if (current) {
        for (const row of r.raids) {
          const raid = names.raids[row.key]
          if (raid?.group === g.key && row.rewardsTaken > 0) difficulties.add(raid.difficulty)
        }
      }
      return {
        key: g.key,
        name: info.name,
        difficulties: [...difficulties].map((name) => ({ name, color: colors.get(name) ?? '' })),
        icon: info.icon ?? '',
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

export type AbyssGroupRow = {
  key: number
  name: string
  /** Cleared since the season's weekly cycle began. */
  clearedThisWeek: boolean
  /** Highest tier ever cleared, party or solo (null: none): of every season, this week's or not. */
  bestTier: number | null
  /** That tier as the game shows it: its name and color. */
  best: { name: string; color: string } | null
  /** Highest tier cleared this week (null: none), as the game shows it. */
  week: { name: string; color: string } | null
  /** Its boss thumbnail (icon name; empty: none). */
  icon: string
}

export type AbyssWeek = {
  season: number
  name: string
  /** Cycle rewards taken and the most there are this week. */
  taken: number
  max: number
  groups: AbyssGroupRow[]
}

/**
 * The abyss season running at `now` (Unix seconds), with the character's record of it. Past the weekly reset
 * (`stale`: the character has not been on since) nothing counts as this week's.
 */
export function abyssWeek(r: Records, names: Names, now: number, stale = false): AbyssWeek | null {
  const s = names.abyssSchedules.find((x) => x.start <= now && now < x.end)
  if (!s) return null
  const season = r.abyssSeasons.find((x) => x.key === s.season)
  const groups = s.groups.map((g) => {
    let best: number | null = null
    let week: number | null = null
    for (const d of r.abyssDungeons) {
      const info = names.abyssDungeons[d.key]
      if (info?.group !== g) continue
      if (d.clears > 0 && (best == null || info.tier > best)) best = info.tier
      if (!stale && d.cycleClears > 0 && (week == null || info.tier > week)) week = info.tier
    }
    const tier = (n: number | null) => {
      if (n == null) return null
      const d = names.abyssDifficulties[n]
      return d ? { name: d.name, color: d.color } : { name: t('progress.tierN', { best: n }), color: '' }
    }
    return {
      key: g,
      name: names.abyssGroups[g]?.name ?? t('progress.abyssGroup', { g }),
      clearedThisWeek: week != null,
      bestTier: best,
      best: tier(best),
      week: tier(week),
      icon: names.abyssGroups[g]?.icon ?? '',
    }
  })
  return {
    season: s.season,
    name: names.abyssSeasons[s.season] ?? t('progress.abyss'),
    taken: stale ? 0 : (season?.rewardsTaken ?? 0),
    max: s.maxWeeklyRewards,
    groups,
  }
}

export type Limit = { used: number; max: number }

/**
 * Black hole entries (shared by every black hole) as used of today's and the whole: the game tells what is
 * left, and how many were entered today and this week. The limit is taken as left plus entered (INFERRED: it
 * matched the game while none were entered).
 */
export function blackHoles(
  r: Records,
  stale: { daily?: boolean; weekly?: boolean } = {},
): { today: Limit; total: Limit } | null {
  const d = r.dimension
  if (!d) return null
  // Past a reset (the character has not been on since) what was entered starts over; the limits stay.
  return {
    today: { used: stale.daily ? 0 : d.daily, max: d.availableToday + d.daily },
    total: { used: stale.weekly ? 0 : d.weekly, max: d.availableTotal + d.weekly },
  }
}

/** Summoning barrier rewards taken of those the character can hold. */
export function summonBarrier(r: Records, names: Pick<Names, 'summonCircleMaxRewards'>): Limit | null {
  const left = r.summonCircleRewards
  if (left == null) return null
  const max = Math.max(names.summonCircleMaxRewards, left)
  return { used: max - left, max }
}

export function missionProgress(list: MissionList, hideLocked: boolean) {
  const rows = hideLocked ? list.rows.filter((row) => !row.locked) : list.rows
  return { rows, done: rows.filter((row) => row.done).length }
}

export function dungeonRecords(r: Records | null | undefined, names: GameNames, current: CharacterNow | null, now: number) {
  if (!r || !current) return null
  const daily = current.daily.stale
  const weekly = current.weekly.stale
  return {
    raids: raidRows(r, names, now, weekly),
    holes: blackHoles(r, { daily, weekly }),
    summon: summonBarrier(r, names),
    abyss: abyssWeek(r, names, now, weekly),
    dimensionHoleIcon: names.dimensionHoleIcon,
    summonCircleIcon: names.summonCircleIcon,
  }
}

/** The overview and its summary count the same rotations and reward limits. */
export function dungeonProgress(records: ReturnType<typeof dungeonRecords>) {
  if (!records) return null
  const { raids, holes, summon, abyss } = records
  const completed = raids.map((raid) => raid.difficulties.length > 0)
  if (holes) completed.push(holes.today.used >= holes.today.max)
  if (summon) completed.push(summon.used >= summon.max)
  if (abyss) completed.push(abyss.taken >= abyss.max)
  if (!completed.length) return null
  return { count: completed.filter(Boolean).length, max: completed.length }
}
