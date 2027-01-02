// The fight analysis's numbers: each actor's damage per point, the time it did no damage, its best
// stretch, and its skills over any span of the fight.
// Plain functions of their inputs.
import { skillUses } from '@/lib/series'
import { t } from '@/lib/i18n'
import { compareCombatantIds, groupsOf } from '@/lib/party'
import type { CombatantId, ActorKind, ActorView, ActorSeries, HitPoint, MeterView, TimelineDetail } from '@/types'

/** Shortest stretch without damage counted as a gap, seconds. */
export const GAP_SECS = 3
/** Lines the DPS chart draws: for our whole side the players doing the most; at most so many compared. */
export const TEAM_LINES = 5
/** Length of the best stretch, seconds. */
export const BEST_SECS = 10

/** Points of one skill name: stages of a combo have ids of their own but one name. */
export interface SkillSeries {
  name: string
  /** Its skill ids, for icon and slot. */
  ids: number[]
  /** (point index, damage, hits, critical hits), sorted by index; a point may repeat. */
  points: [number, number, number, number][]
  /** Biggest hit over the whole fight. */
  max: number
}

export interface Who {
  id: CombatantId
  /** The actor as the view sends it (for its job's icon, its kind). */
  actor: ActorView
  name: string
  color: string
  self: boolean
  kind: ActorKind
  /** Job name (players), when known. */
  job: string
  /** A pet's owner. */
  owner: CombatantId | null
  samples?: ActorSeries['samples']
  dmg: Float64Array
  hits: Uint32Array
  crits: Uint32Array
  kinds?: ActorSeries['kinds']
  skills: SkillSeries[]
  /** Skill uses (combo stages merged); empty when the backend did not send them. */
  uses: { t: number; name: string }[]
  /** Biggest hit over the whole fight, and its skill. */
  maxHit: number
  maxSkill: string
  /** One made of several (an owner with its pets, see `withPets`): those it is made of. */
  parts?: Who[]
}

export interface Fight {
  /** Seconds per point, and points. */
  S: number
  n: number
  duration: number
  selection?: TimelineDetail['selection']
  /** Biggest damage first. */
  actors: Who[]
  /** Our whole side's damage, hits and critical hits per point: everyone, also those the view leaves out
   * (it sends at most so many actors). */
  team: Float64Array
  teamHits: Float64Array
  teamCrits: Float64Array
  hitTimeline?: HitPoint[]
  /** Everyone on our side. */
  count: number
  breaks: [number, number | null][]
}

export interface Naming {
  actorName(a: ActorView): string
  colorOf(a: ActorView): string
  skillName(id: number): string
  isSelf(a: ActorView): boolean
  jobName?(a: ActorView): string | undefined
  other: string
}

/** Each actor in `shown` (those the meter lists) with detail in `d`. */
export function buildFight(d: TimelineDetail, v: MeterView, shown: ActorView[], k: Naming, selected = false): Fight | null {
  const S = d.step || 1
  const duration = d.selection?.duration ?? v.duration
  const selection = selected || !d.selection?.actors ? d.selection : undefined
  const series = selection?.actors ?? d.actors
  let n = Math.ceil(duration / S - 1e-9)
  for (const a of series) for (const s of a.skills) for (const p of s.points) n = Math.max(n, p[0] + 1)
  const byId = new Map(series.map((a) => [a.id, a]))
  const team = new Float64Array(n)
  const actors: Who[] = []
  for (const a of shown) {
    const s = byId.get(a.id)
    if (!s) continue
    const dmg = new Float64Array(n),
      hits = new Uint32Array(n),
      crits = new Uint32Array(n)
    const groups = new Map<string, SkillSeries & { total: number }>()
    const maxOf = new Map(a.skills.map((x) => [x.id, x.max]))
    for (const sk of s.skills) {
      const name = k.skillName(sk.id)
      let g = groups.get(name)
      if (!g) groups.set(name, (g = { name, ids: [], points: [], max: 0, total: 0 }))
      g.ids.push(sk.id)
      g.total += sk.total
      g.max = Math.max(g.max, maxOf.get(sk.id) ?? 0)
      for (const p of sk.points) {
        g.points.push(p)
        dmg[p[0]] = dmg[p[0]]! + p[1]
        hits[p[0]] = hits[p[0]]! + p[2]
        crits[p[0]] = crits[p[0]]! + p[3]
        team[p[0]] = team[p[0]]! + p[1]
      }
    }
    const skills = [...groups.values()].sort((x, y) => y.total - x.total)
    for (const g of skills) g.points.sort((x, y) => x[0] - y[0])
    let maxHit = 0,
      maxSkill = ''
    for (const x of a.skills)
      if (x.max > maxHit) {
        maxHit = x.max
        maxSkill = k.skillName(x.id)
      }
    actors.push({
      id: a.id,
      actor: a,
      name: k.actorName(a),
      color: k.colorOf(a),
      self: k.isSelf(a),
      kind: a.kind,
      job: a.kind === 'self' || a.kind === 'player' ? (k.jobName?.(a) ?? '') : '',
      owner: a.kind === 'pet' ? (a.pet?.[1] ?? null) : null,
      dmg,
      hits,
      crits,
      kinds: s.kinds,
      samples: s.samples,
      skills: skills.map(({ total: _, ...g }) => g),
      uses: skillUses(a.casts ?? [], k.skillName),
      maxHit,
      maxSkill,
    })
  }
  if (!actors.length) return null
  const sum = (w: Who) => w.dmg.reduce((t, x) => t + x, 0)
  const totals = new Map(actors.map((w) => [w.id, sum(w)]))
  actors.sort((x, y) => totals.get(y.id)! - totals.get(x.id)!)
  // Our whole side from the view's own timeline when it has the same points (it counts everyone); else the sum of those here.
  const teamHits = new Float64Array(n),
    teamCrits = new Float64Array(n)
  // The live view can already be ahead of this detail. Never mix two snapshots.
  const own = !d.selection && Math.abs((v.step || 1) - S) < 1e-9 && v.timeline.length > 0
  if (own) {
    team.fill(0)
    v.timeline.forEach((x, i) => i < n && (team[i] = x))
    v.hitTimeline.forEach(([h, c], i) => {
      if (i >= n) return
      teamHits[i] = h
      teamCrits[i] = c
    })
  } else
    for (const w of actors)
      for (let i = 0; i < n; i++) {
        teamHits[i] = teamHits[i]! + w.hits[i]!
        teamCrits[i] = teamCrits[i]! + w.crits[i]!
      }
  return {
    S,
    n,
    duration,
    selection,
    actors,
    team,
    teamHits,
    teamCrits,
    hitTimeline: own && v.hitTimeline[0]?.length === 6 ? v.hitTimeline : undefined,
    count: d.selection ? actors.length : Math.max(v.actorCount, actors.length),
    breaks: v.breaks ?? [],
  }
}

/** `w` with its `pets`' damage added: the numbers of both, the skills listed by whose they are (`parts`). */
export function withPets(w: Who, pets: Who[]): Who {
  if (!pets.length) return w
  const parts = [w, ...pets]
  const n = w.dmg.length
  const dmg = new Float64Array(n),
    hits = new Uint32Array(n),
    crits = new Uint32Array(n)
  for (const p of parts) {
    // A pet's hits that never crit tell nothing of critical hits (they come with none): left out of the rate.
    const rated = p === w || p.actor.crits > 0 || p.crits.some((c) => c > 0)
    for (let i = 0; i < n; i++) {
      dmg[i] = dmg[i]! + p.dmg[i]!
      if (!rated) continue
      hits[i] = hits[i]! + p.hits[i]!
      crits[i] = crits[i]! + p.crits[i]!
    }
  }
  const top = parts.reduce((m, p) => (p.maxHit > m.maxHit ? p : m), w)
  return { ...w, dmg, hits, crits, maxHit: top.maxHit, maxSkill: top.maxSkill, parts }
}

/** The fight's actors, with pets in their owners (`withPets`) when `fold`. */
export function folded(f: Fight, fold: boolean): Who[] {
  if (!fold) return f.actors
  const groups = groupsOf(f.actors, w => w.owner).map(parts => withPets(parts[0]!, parts.slice(1)))
  const sums = new Map(groups.map(w => [w.id, total(w.dmg, [0, f.n])]))
  return groups.sort((a, b) => sums.get(b.id)! - sums.get(a.id)! || compareCombatantIds(a.id, b.id))
}

export const analysisRows = (groups: Who[]) => groups.slice(0, 200)

export function groupAverage(f: Fight, groups: Who[], points: Float64Array) {
  const count = groups.length + Math.max(0, f.count - f.actors.length)
  return points.map(x => count ? x / count : 0)
}

/** Who our whole side is, e.g. "19 人＋11 召喚物": players (also those the view left out), pets, others. */
export function sideText(f: Fight): string {
  const players = f.actors.filter((w) => w.kind === 'self' || w.kind === 'player').length + Math.max(0, f.count - f.actors.length)
  const pets = f.actors.filter((w) => w.kind === 'pet').length
  const rest = f.actors.length - players - pets + Math.max(0, f.count - f.actors.length)
  return t('common.peopleN', { n: players }) + (pets ? t('analysis.plusSummons', { n: pets }) : '') + (rest ? t('analysis.plusNpcs', { n: rest }) : '')
}

/** A span of the fight as points [a, z). */
export type Span = readonly [number, number]

/** Only a range reaching the current end includes its right endpoint. */
export const inRange = (t: number, [from, to]: Span, duration: number) =>
  from < to && t >= from && (t < to || (to === duration && t === to))

/** Chart bins touched by the interval. Hit membership is already decided by Rust. */
export const spanOf = (f: Pick<Fight, 'S' | 'n' | 'duration'>, from: number, to: number): Span => [
  Math.max(0, Math.min(f.n, Math.floor(from / f.S + 1e-9))),
  to >= f.duration ? f.n : Math.min(f.n, Math.max(Math.floor(from / f.S + 1e-9) + 1, Math.ceil(to / f.S - 1e-9))),
]

export const spanSecs = (f: Pick<Fight, 'S' | 'n' | 'duration'>, [a, z]: Span) =>
  Math.max(0, Math.min(z * f.S, f.duration) - a * f.S)

export const selectedSeconds = (f: Fight, span: Span) =>
  f.selection ? f.selection.to - f.selection.from : spanSecs(f, span)

/** The sum of `x` over a span. */
export const total = (x: ArrayLike<number>, [a, z]: Span) => {
  let s = 0
  for (let i = a; i < z; i++) s += x[i]!
  return s
}

/** Stretches of at least `min` points with no damage within `span`, as [a, z). */
export function gaps(dmg: ArrayLike<number>, span: Span, min: number): Span[] {
  const out: Span[] = []
  let start = -1
  for (let i = span[0]; i <= span[1]; i++) {
    const quiet = i < span[1] && !(dmg[i]! > 0)
    if (quiet && start < 0) start = i
    else if (!quiet && start >= 0) {
      if (i - start >= min) out.push([start, i])
      start = -1
    }
  }
  return out
}

/** The best interval is chosen before chart sampling. */
export function best(f: Fight, who: Who | null, secs: number, dmg: number): Stats['best'] {
  if (!dmg || !secs) return null
  const s = f.selection
  if (secs <= BEST_SECS) return { from: s?.from ?? 0, secs, dps: dmg / secs }
  const actor = who && s?.byActor.find(([id]) => id === who.id)
  const b = who ? actor?.[who.parts ? 2 : 1] : s?.best
  return b ? { from: b[0], secs: BEST_SECS, dps: b[1] / BEST_SECS } : null
}

export interface Stats {
  dmg: number
  dps: number
  /** Of our whole side's damage in the span, and place among it (1 = most). */
  share: number | null
  rank: number
  of: number
  crit: number | null
  hits: number
  /** Shares of eligible hits. Unknown if the recording lacks per-point counts. */
  powerful: number | null
  rapid: number | null
  double: number | null
  /** Whole fight only (not known per point). */
  maxHit: number | null
  maxSkill: string
  /** Whose it was, for our whole side. */
  maxWho: string
  /** Best BEST_SECS seconds: start, seconds, DPS. */
  best: { from: number; secs: number; dps: number } | null
  /** Gaps of at least GAP_SECS: how many, seconds and part of the span. */
  gaps: Span[]
  gapSecs: number
  gapShare: number
}

type PlayerHits = [hits: number, rapid: number, powerful: number, double: number]

/** Count player hits before division. A summary uses one bin, a sparkline at most 512. */
function playerHits(f: Fight, who: Who | null, [a, z]: Span, length: number) {
  const bins = Array.from({ length }, (): PlayerHits => [0, 0, 0, 0])
  if (!length || a >= z) return bins
  const bin = (i: number) => bins[Math.floor(((i - a) * length) / (z - a))]!
  if (!who && f.hitTimeline) {
    for (let i = a; i < z; i++) {
      const point = f.hitTimeline[i]
      if (point?.length !== 6) continue
      const b = bin(i)
      b[0] += point[2]
      b[1] += point[3]
      b[2] += point[4]
      b[3] += point[5]
    }
    return bins
  }
  const players = (who ? [who.parts?.[0] ?? who] : f.actors).filter(w => w.kind === 'player' || w.kind === 'self')
  if (!players.every(w => w.kinds)) return bins
  for (const w of players) {
    for (let i = a; i < z; i++) bin(i)[0] += w.hits[i]!
    for (const [i, rapid, powerful, double] of w.kinds!) {
      if (i < a || i >= z) continue
      const b = bin(i)
      b[1] += rapid
      b[2] += powerful
      b[3] += double
    }
  }
  return bins
}

const binEnd = (a: number, z: number, j: number, length: number) =>
  a + Math.ceil(((j + 1) * (z - a)) / length)

/** Running DPS from the timeline alone, including the final partial interval. */
export function dpsLine(
  damage: ArrayLike<number>,
  step: number,
  duration: number,
  span: Span = [0, damage.length],
  start = span[0] * step,
) {
  const [a, z] = span
  const length = Math.min(512, Math.max(0, z - a))
  const dps = new Float64Array(length)
  let dmg = 0, i = a
  for (let j = 0; j < length; j++) {
    const end = binEnd(a, z, j, length)
    for (; i < end; i++) dmg += damage[i]!
    const elapsed = Math.min(duration, end * step - start)
    dps[j] = elapsed > 0 ? dmg / elapsed : 0
  }
  return dps
}

/** Each card traces its running value since the selection began. Include every
 * hit, even when several timeline slots share a pixel. */
export function statLines(f: Fight, who: Who | null, span: Span) {
  const [a, z] = span
  const dps = dpsLine(who?.dmg ?? f.team, f.S, selectedSeconds(f, span), span, f.selection?.from)
  const length = dps.length
  const bins = playerHits(f, who, span, length)
  const hits = who?.hits ?? f.teamHits
  const crits = who?.crits ?? f.teamCrits
  const crit: number[] = [], rapid: number[] = [], powerful: number[] = [], double: number[] = []
  let hit = 0, critical = 0, eligible = 0, r = 0, p = 0, d = 0
  let i = a
  for (let j = 0; j < length; j++) {
    const end = binEnd(a, z, j, length)
    for (; i < end; i++) {
      hit += hits[i]!
      critical += crits[i]!
    }
    const b = bins[j]!
    eligible += b[0]
    r += b[1]
    p += b[2]
    d += b[3]
    crit.push(hit ? critical / hit : NaN)
    rapid.push(eligible ? r / eligible : NaN)
    powerful.push(eligible ? p / eligible : NaN)
    double.push(eligible ? d / eligible : NaN)
  }
  return { dps, crit, rapid, powerful, double }
}

function spanRates([hits, rapid, powerful, double]: PlayerHits) {
  return hits ? { rapid: rapid / hits, powerful: powerful / hits, double: double / hits } : null
}

export function hitKindRates(actors: ActorView[]): { powerful: number; rapid: number; double: number } | null {
  const rated = actors.filter((a) => a.kind === 'self' || a.kind === 'player')
  const hits = rated.reduce((t, a) => t + a.hits, 0)
  if (!hits) return null
  const share = (n: (a: ActorView) => number) => rated.reduce((t, a) => t + n(a), 0) / hits
  return { powerful: share((a) => a.powerful), rapid: share((a) => a.rapid), double: share((a) => a.double) }
}

/** Numbers of one actor, or of our whole side (null), over `span`; its place among `peers` (as listed: with
 * pets in their owners or not) and those the view left out. */
export function stats(f: Fight, who: Who | null, span: Span, whole: boolean, peers: Who[] = f.actors): Stats {
  const secs = selectedSeconds(f, span)
  const teamDmg = total(f.team, span)
  const dmgOf = (w: Who) => total(w.dmg, span)
  const dmg = who ? dmgOf(who) : teamDmg
  const series = who ? who.dmg : f.team
  const hits = total(who ? who.hits : f.teamHits, span)
  const crits = total(who ? who.crits : f.teamCrits, span)
  const rank = who ? 1 + peers.filter((w) => w.id !== who.id && !who.parts?.includes(w) && dmgOf(w) > dmg).length : 0
  const g = gaps(series, span, Math.max(1, Math.round(GAP_SECS / f.S)))
  const gapSecs = g.reduce((s, [a, z]) => s + spanSecs(f, [a, z]), 0)
  let maxHit: number | null = null,
    maxSkill = '',
    maxWho = ''
  if (whole)
    for (const w of who ? (who.parts ?? [who]) : f.actors)
      if (w.maxHit > (maxHit ?? 0)) {
        maxHit = w.maxHit
        maxSkill = w.maxSkill
        // Whose: for our whole side, and a pet's of a player with them.
        maxWho = who?.id === w.id ? '' : w.name
      }
  const kinds = !f.selection && whole && (who || !f.hitTimeline)
    ? hitKindRates(who ? [who.actor] : f.actors.map(w => w.actor))
    : spanRates(playerHits(f, who, span, 1)[0]!)
  return {
    dmg,
    dps: secs ? dmg / secs : 0,
    share: teamDmg ? dmg / teamDmg : null,
    rank,
    of: peers.length + Math.max(0, f.count - f.actors.length),
    crit: hits ? crits / hits : null,
    hits: who?.parts?.reduce((n, p) => n + total(p.hits, span), 0) ?? hits,
    powerful: kinds && kinds.powerful,
    rapid: kinds && kinds.rapid,
    double: kinds && kinds.double,
    maxHit,
    maxSkill,
    maxWho,
    best: best(f, who, secs, dmg),
    gaps: g,
    gapSecs,
    gapShare: secs ? gapSecs / secs : 0,
  }
}

export interface SkillRow {
  key: string
  name: string
  ids: number[]
  /** Whose skill: its color, and its name in our whole side's list. */
  color: string
  owner: string
  ownerId: CombatantId
  dmg: number
  /** Of the damage listed. */
  share: number | null
  hits: number
  crit: number
  avg: number
  /** Whole fight only. */
  max: number | null
  /** Times used in the span; null when uses are not known. */
  uses: number | null
}

/** Skills of `who` (or of everyone, each row one actor's skill) over `span`, biggest first; include zero-damage hits. */
export function skillRows(f: Fight, who: Who | null, span: Span, whole: boolean): SkillRow[] {
  const [a, z] = span
  const times: Span = f.selection ? [f.selection.from, f.selection.to] : [a * f.S, Math.min(z * f.S, f.duration)]
  const rows: SkillRow[] = []
  for (const w of who ? (who.parts ?? [who]) : f.actors) {
    const counts = new Map<string, number>()
    for (const u of w.uses) if (inRange(u.t, times, f.duration)) counts.set(u.name, (counts.get(u.name) ?? 0) + 1)
    for (const g of w.skills) {
      let dmg = 0,
        hits = 0,
        crits = 0
      for (const p of g.points) {
        if (p[0] < a || p[0] >= z) continue
        dmg += p[1]
        hits += p[2]
        crits += p[3]
      }
      if (!hits) continue
      rows.push({
        key: `${w.id}:${g.name}`,
        name: g.name,
        ids: g.ids,
        color: w.color,
        owner: w.name,
        ownerId: w.id,
        dmg,
        share: null,
        hits,
        crit: hits ? crits / hits : 0,
        avg: hits ? dmg / hits : 0,
        max: whole ? g.max : null,
        uses: w.uses.length ? (counts.get(g.name) ?? 0) : null,
      })
    }
  }
  const all = rows.reduce((s, r) => s + r.dmg, 0)
  if (all) for (const r of rows) r.share = r.dmg / all
  return rows.sort((x, y) => y.dmg - x.dmg)
}
