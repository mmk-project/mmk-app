import { expect, it } from 'vitest'
import { DEFAULT_BARTER, type TrackSnapshot } from '@/types'
import { startDraft, editDraft, draftPatch, validQuantity } from '@/lib/trackingDraft'
const s: TrackSnapshot = {
  unreadable: false,
  scope: { generation: '15', key: 'tw:one' },
  generation: '15',
  track: {
    ...DEFAULT_BARTER,
    revision: '6',
    tracked: [1002, 1003],
    targets: { 1003: { times: 4, setAt: 1, baselines: {} } },
    custom: { 'item:7': 3 },
  },
}
it('draft_keeps_hidden_changes and emits only affected keys using the original revision', () => {
  const d = startDraft(s, 'shops')
  editDraft(d, '1001', '2')
  editDraft(d, '1002', '0')
  editDraft(d, '1003', '04')
  expect(draftPatch(d)).toEqual({ scope: s.scope, revision: '6', products: { 1001: { times: 2 }, 1002: null } })
  editDraft(d, '1001', '0')
  editDraft(d, '1002', 'all')
  expect(d.edits.size).toBe(0)
  editDraft(d, '1003', 'all')
  expect(draftPatch(d).products).toEqual({ 1003: { times: null } })
  expect(s.track.tracked).toEqual([1002, 1003])
})
it('refuses invalid values, including a blank field, and never takes them as removal', () => {
  const d = startDraft(s, 'items')
  for (const v of ['', ' ', '-1', '1.5', '1e3', '10001', 'all']) {
    editDraft(d, 'item:7', v)
    expect(() => draftPatch(d)).toThrow()
  }
  editDraft(d, 'item:7', '0')
  editDraft(d, 'item:8', '10000')
  expect(validQuantity('10000')).toBe(true)
  expect(draftPatch(d).custom).toEqual({ 'item:7': null, 'item:8': 10000 })
  expect(() => draftPatch(startDraft({ ...s, scope: null }, 'items'))).toThrow()
})

it('caps edited products at the lower of the shop limit and 10000', () => {
  const d = startDraft(s, 'shops')
  const limits = new Map([
    ['1001', 2],
    ['1002', 0],
    ['1003', 1],
  ])
  editDraft(d, '1001', '3')
  expect(() => draftPatch(d, limits)).toThrow()
  editDraft(d, '1001', '2')
  editDraft(d, '1002', '10001')
  expect(() => draftPatch(d, limits)).toThrow()
  expect(validQuantity('10001', 20000)).toBe(false)
  expect(validQuantity('10000', 20000)).toBe(true)
  editDraft(d, '1002', '10000')
  expect(draftPatch(d, limits).products).toEqual({ 1001: { times: 2 }, 1002: { times: 10000 } })
  editDraft(d, '1001', 'all')
  expect(draftPatch(d, limits).products?.[1001]).toEqual({ times: null })
})

it('keeps the original version and only the outstanding quantity after undoing one edit', () => {
  const snapshot = { ...s, track: { ...s.track, custom: { 'item:7': 60, 'item:8': 12 } } }
  const d = startDraft(snapshot, 'items')
  editDraft(d, 'item:7', '72')
  editDraft(d, 'item:8', '16')
  expect(draftPatch(d).custom).toEqual({ 'item:7': 72, 'item:8': 16 })
  editDraft(d, 'item:7', '60')
  expect(draftPatch(d).revision).toBe(snapshot.track.revision)
  expect(draftPatch(d).custom).toEqual({ 'item:8': 16 })
})
