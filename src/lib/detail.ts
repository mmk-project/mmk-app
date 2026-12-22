// The live fight's per-skill detail is fetched again as it grows; after the first time, only from the
// last point on (`fight_detail` with `from`, meter/src/view.rs `cut_detail`), and joined
// onto what was fetched before.
import type { HealthPoint, MeterView, TimelineDetail } from '@/types'

/** The last displayed frame may still be ahead of a seek until the next reply arrives. */
export function bossHealth(points: readonly HealthPoint[] | undefined, bosses: ReadonlySet<number>, at = Infinity) {
  return points?.filter((p) => p.t <= at && p.kind != null && bosses.has(p.kind)) ?? []
}

/** Include the count even if a heal leaves the last reading unchanged. A target may also be renamed. */
export function detailStamp(v: MeterView, at?: number, range?: [number, number] | null): string {
  const targets = v.health?.map((p) => `${p.target}:${p.kind}`).join(',')
  const roster = v.actors.map(a => [a.id, a.kind, a.name, a.job, a.pet, a.companion, a.npc, a.skills.find(s => s.id === 0)?.hits, a.casts.length].join(':'))
  return [v.hits, v.healthCount ?? 0, targets, at, range, roster].join('/')
}

/** The last observation at or before this time, in wire order for equal timestamps. */
export function healthAt(points: readonly HealthPoint[], target: number, at: number): HealthPoint | undefined {
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]!
    if (p.target === target && p.t <= at) return p
  }
}

export function healthText(p: HealthPoint | undefined): string {
  if (!p) return ''
  if (p.unreadable) return 'HP ?'
  return `HP ${p.current ?? '—'}${p.maximum == null ? '' : '/' + p.maximum}`
}

/** The whole fight includes observations after the last hit. A selection ends at its own boundary. */
export function healthRange(points: readonly HealthPoint[], range: [number, number] | null, at = Infinity) {
  const [start, end] = range ?? [0, Infinity]
  const last = new Map<number, HealthPoint>()
  if (start <= at) {
    for (const p of points) if (p.t <= end && p.t <= at) last.set(p.target, p)
  }
  return [...last.values()].map((p) => [healthAt(points, p.target, start), p] as const)
}

/** Where to have the next fetch of `d` start: its last point, which may still grow. */
export function detailFrom(d: TimelineDetail | null): number | undefined {
  if (!d) return undefined
  let last = -1
  for (const a of d.actors) for (const s of a.skills) for (const p of s.points) if (p[0] > last) last = p[0]
  return last < 0 ? undefined : last
}

/** The actors `d` has: the next fetch sends the others whole (those new among the shown, or back). */
export function detailActors(d: TimelineDetail | null): number[] | undefined {
  return d?.actors.map((a) => a.id)
}

/** `u` completed with the points before `u.from` from `old`; null when `old` cannot complete it (other
 * resolution, or what it has before `u.from` is no longer so) and the whole detail is needed. */
export function joinDetail(old: TimelineDetail | null, u: TimelineDetail): TimelineDetail | null {
  if (u.from == null) return u
  if (!old || old.step !== u.step) return null
  const from = u.from
  const had = new Map(old.actors.map((a) => [a.id, a]))
  const actors = []
  for (const a of u.actors) {
    const prev = had.get(a.id)
    // A newly identified player needs the flags from before the cut too.
    if (from > 0 && prev && !prev.kinds && a.kinds) return null
    const points = new Map(prev?.skills.map(s => [s.id, s.points]))
    const skills = []
    for (const s of a.skills) {
      const kept = points.get(s.id)?.filter(p => p[0] < from) ?? []
      const [dmg, hits] = s.before ?? [0, 0]
      let d = 0
      let h = 0
      for (const p of kept) {
        d += p[1]
        h += p[2]
      }
      if (d !== dmg || h !== hits) return null
      const { before: _, ...rest } = s
      skills.push({ ...rest, points: kept.concat(s.points) })
    }
    const kinds = prev?.kinds && a.kinds ? prev.kinds.filter(p => p[0] < from).concat(a.kinds) : a.kinds
    actors.push({ ...a, skills, kinds })
  }
  const { from: _, ...rest } = u
  return { ...rest, actors }
}
