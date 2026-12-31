// Series colors: one per actor, shared by the ranking and the charts.
import { mix, type Theme } from '@/lib/theme'
import type { CombatantId, ActorView } from '@/types'

/** Colors by actor id: ours `self`, the others the series in rank order; pets take a darker or
 * lighter shade of their owner's. */
export function actorColors<A extends Pick<ActorView, 'id' | 'kind' | 'pet'>>(
  actors: A[],
  isSelf: (a: A) => boolean,
  t: Pick<Theme, 'series' | 'self' | 'other' | 'bg' | 'textStrong'>,
) {
  const out = new Map<CombatantId, string>()
  let k = 0
  for (const a of actors) {
    if (a.kind === 'pet') continue
    out.set(a.id, isSelf(a) ? t.self : (t.series[k++] ?? t.other))
  }
  const perOwner = new Map<CombatantId, number>()
  for (const a of actors) {
    if (a.kind !== 'pet') continue
    const owner = a.pet?.[1]
    const base = (owner != null && out.get(owner)) || t.other
    const n = owner != null ? (perOwner.get(owner) ?? 0) : 0
    if (owner != null) perOwner.set(owner, n + 1)
    const step = 0.3 + 0.15 * Math.floor(n / 2)
    out.set(a.id, n % 2 ? mix(base, t.textStrong, step) : mix(base, t.bg, step))
  }
  return out
}
