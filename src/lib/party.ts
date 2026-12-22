// Apply each viewer's grouping before sorting or hiding anything. A pet
// without an owner on our side stays a source of its own.
import type { ActorView, HitPoint, MeterView } from '@/types'

export function groupsOf<T extends { id: number }>(sources: T[], owner: (a: T) => number | null): T[][] {
  const groups = new Map(sources.map(a => [a.id, [a]]))
  for (const a of sources) {
    const id = owner(a)
    const group = id !== null && id !== a.id && groups.get(id)
    if (!group) continue
    group.push(a)
    groups.delete(a.id)
  }
  return [...groups.values()]
}

export type LiveActor = ActorView & { parts?: ActorView[]; ratedHits?: number }

function merged(parts: ActorView[], view: MeterView): LiveActor {
  const owner = parts[0]!
  if (parts.length === 1) return owner
  let total = 0, hits = 0, crits = 0, ratedHits = 0, maxHit = 0
  const timeline: number[] = []
  const hitTimeline: HitPoint[] = []
  for (const a of parts) {
    total += a.total
    hits += a.hits
    maxHit = Math.max(maxHit, a.maxHit)
    for (let i = 0; i < a.timeline.length; i++) timeline[i] = (timeline[i] ?? 0) + a.timeline[i]!
    // A pet that never crit contributes damage, but no eligible critical hits.
    if (a !== owner && a.crits === 0) continue
    ratedHits += a.hits
    crits += a.crits
    for (const [i, point] of a.hitTimeline.entries()) {
      const p = hitTimeline[i] ??= [0, 0, 0, 0, 0, 0]
      p[0] += point[0]
      p[1] += point[1]
      if (a === owner && p.length === 6 && point.length === 6) {
        p[2] += point[2]
        p[3] += point[3]
        p[4] += point[4]
        p[5] += point[5]
      }
    }
  }
  return { ...owner, parts, total, hits, ratedHits, crits, maxHit, timeline, hitTimeline,
    dps: view.duration ? total / view.duration : 0, share: view.total ? total / view.total : 0 }
}

/** Chart settings apply after grouping. Our own line survives the ranking cap. */
export function chartActors(rows: LiveActor[], me: LiveActor | null, count: number) {
  const leaders = rows.slice(0, count)
  if (me && !leaders.some(a => a.id === me.id)) leaders.push(me)
  return leaders.filter(a => a.timeline.length)
}

export function skillRates(kind: ActorView['kind'], s: Pick<ActorView, 'hits' | 'crits' | 'powerful' | 'rapid' | 'double'>) {
  const player = kind === 'self' || kind === 'player'
  return [s.crits, s.powerful, s.rapid, s.double].map((n, i) => s.hits && (!i || player) ? n / s.hits : null)
}

export function liveParty(view: MeterView | null, fold: boolean, showPets: boolean) {
  const groups: LiveActor[] = !view ? [] : !fold ? view.actors :
    groupsOf(view.actors, a => a.kind === 'pet' ? a.pet?.[1] ?? null : null)
      .map(parts => merged(parts, view))
      .sort((a, b) => b.total - a.total || a.id - b.id)
  const visible = showPets ? groups : groups.filter(a => a.kind !== 'pet')
  return { groups, rows: visible.slice(0, 32), count: visible.length }
}
