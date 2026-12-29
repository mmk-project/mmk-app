import type { TrackSnapshot, TrackPatch, BarterTrack } from '@/types'
export type TrackingTab = 'shops' | 'items'
export type TrackingDraft = {
  snapshot: TrackSnapshot
  tab: TrackingTab
  edits: Map<string, string>
}
export const startDraft = (snapshot: TrackSnapshot, tab: TrackingTab): TrackingDraft => ({
  snapshot,
  tab,
  edits: new Map(),
})
// A zero shop limit means the shop places no additional restriction.
const MAX_QUANTITY = 10_000
export const maxQuantity = (limit?: number) => Math.min(limit || MAX_QUANTITY, MAX_QUANTITY)
export function validQuantity(value: string, limit?: number) {
  return /^\d+$/.test(value) && Number(value) <= maxQuantity(limit)
}
export function quantity(track: BarterTrack, tab: TrackingTab, id: string) {
  if (tab === 'items') return String(track.custom[id] ?? 0)
  const k = Number(id)
  if (!track.tracked.includes(k)) return '0'
  return String(track.targets[k]?.times ?? 'all')
}
export function editDraft(d: TrackingDraft, id: string, value: string) {
  const before = quantity(d.snapshot.track, d.tab, id)
  if ((validQuantity(value) ? String(Number(value)) : value) === before) d.edits.delete(id)
  else d.edits.set(id, value)
}
export function invalid(d: TrackingDraft, limits?: ReadonlyMap<string, number>) {
  for (const [id, v] of d.edits) {
    if (d.tab === 'shops' && v === 'all') continue
    if (!validQuantity(v, limits?.get(id))) return true
  }
  return false
}
export function draftPatch(d: TrackingDraft, limits?: ReadonlyMap<string, number>): TrackPatch {
  const { scope, track } = d.snapshot
  if (!scope || invalid(d, limits)) throw new Error('Invalid tracking edit')
  const patch: TrackPatch = { scope, revision: track.revision }
  if (d.tab === 'items') patch.custom = Object.fromEntries([...d.edits].map(([id, v]) => [id, Number(v) || null]))
  else
    patch.products = Object.fromEntries(
      [...d.edits].map(([key, v]) => [
        Number(key),
        v === 'all' ? { times: null } : Number(v) ? { times: Number(v) } : null,
      ]),
    )
  return patch
}
