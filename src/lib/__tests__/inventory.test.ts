import { describe, it, expect } from 'vitest'
import type { CharacterProgress, InventorySlice } from '@/types'
import { indexStock } from '@/lib/inventory'

function character(id: string, counts: number[], observedAt = 10, complete = true): CharacterProgress {
  const slices: InventorySlice[] = (['bag', 'characterChest', 'accountChest'] as const).map((place, i) => ({
    place,
    kind: 'item',
    observedAt,
    complete,
    lots: counts[i]
      ? [
          {
            id: 'item:7',
            instance: null,
            count: counts[i]!,
            effects: [],
            equipped: false,
            transferable: true,
            enhance: 0,
          },
        ]
      : [],
  }))
  return { id, name: '同名', records: { inventory: { slices } } } as CharacterProgress
}
describe('account stock', () => {
  it('keeps simultaneous conflicting shared observations unknown in any character order', () => {
    const a = character('a', [0, 0, 6], 0)
    const b = character('b', [0, 0, 0], 0)
    const c = character('c', [0, 0, 6], 0)
    for (const chars of [
      [a, b, c],
      [b, a, c],
      [a, c, b],
    ]) {
      const stock = indexStock(chars, null)
      expect(stock.rows.map((row) => row.id)).toEqual(['item:7'])
      expect(stock.get('item:7').shared).toBeNull()
    }
  })
  it('keeps a partial shared reading pending without losing older item names', () => {
    const a = character('a', [0, 0, 6], 20)
    const b = character('b', [0, 0, 0], 30, false)
    for (const chars of [
      [b, a],
      [a, b],
    ]) {
      const stock = indexStock(chars, null)
      expect(stock.rows.map((row) => row.id)).toEqual(['item:7'])
      expect(stock.get('item:7').shared).toBeNull()
    }
    expect(indexStock([b], null).known).toBe(false)
    expect(indexStock([character('1', [0, 0, 0])], null).known).toBe(true)
  })
  it('counts_shared_once', () => {
    const chars = [character('1', [4, 2, 6], 20), character('2', [0, 7, 4]), character('3', [1, 2, 0])]
    const all = indexStock(chars, null).get('item:7')
    expect(all).toMatchObject({ total: 22, bag: 5, personal: 11, shared: 6 })
    expect(all.details.map((d) => d.id)).toEqual(['1', '2', '3'])
    const single = indexStock(chars, '1').get('item:7')
    expect(single.total).toBe(12)
    expect(single.details.map((d) => d.id)).toEqual(['1'])
    expect(single.others.reduce((n, x) => n + x.amount, 0)).toBe(10)
    expect(indexStock([character('1', [0, 0, 0], 30), chars[1]!], null).get('item:7').shared).toBe(0)
    expect(indexStock([character('1', [1, 0, 0], 40, false)], null).get('item:7').total).toBeNull()
    expect(indexStock([], null).get('item:7').total).toBeNull()
  })
  it('uses only the newer observation when a piece has moved and avoids guessing on a tie', () => {
    const a = character('1', [1, 0, 0], 10),
      b = character('2', [0, 1, 0], 20)
    for (const c of [a, b])
      for (const s of c.records!.inventory!.slices) for (const l of s.lots) l.instance = '9007199254740993'
    expect(indexStock([a, b], null).get('item:7').total).toBe(1)
    a.records!.inventory!.slices[0]!.observedAt = 20
    expect(indexStock([a, b], null).get('item:7').total).toBeNull()
  })
})
