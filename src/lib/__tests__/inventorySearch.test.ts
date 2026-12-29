import { it, expect } from 'vitest'
import { inventoryRootIcons } from '@/lib/inventoryRootIcons'
import { indexStock } from '@/lib/inventory'
import { byChoice, searchStock, stockColumns, trackingItems, trackingMatch, type Match } from '@/lib/inventorySearch'
import type { CharacterProgress, InventoryCatalog, InventoryEntry } from '@/types'
it('offers named materials regardless of script or ownership', () => {
  const material: InventoryEntry = {
    name: 'Iron',
    icon: '',
    rarity: 'unknown',
    rune: false,
    transferable: null,
    categories: [],
    material: true,
    contents: [],
  }
  const entries = {
    'item:1': material,
    'item:2': { ...material, material: false },
    'item:3': { ...material, name: '  ' },
    'money:4': material,
    'socketable:5': material,
    'item:6': { ...material, name: '混合 한글' },
    'item:7': {
      ...material,
      name: '素材箱',
      contents: [
        { id: 'item:6', count: 1, choice: false },
        { id: 'item:1', count: 1, choice: false },
      ],
    },
    'item:8': { ...material, rune: true },
    'item:9': { ...material, name: 'はがね' },
  }
  const catalog: InventoryCatalog = { entries, categories: [] }
  expect(trackingItems(catalog)).toEqual(['item:1', 'item:6', 'item:7', 'item:9'])
  expect(trackingMatch('item:7', '한글', catalog)).toBe(true)
  expect(trackingMatch('item:7', 'iron', catalog)).toBe(true)
})

it('finds fixed and choice boxes once, by content or own name, with filters intersected', () => {
  const chars = [
    {
      id: '1',
      records: {
        inventory: { items: [1, 2, 3, 4].map((key) => ({ key, bag: 1, accountStorage: 0, characterStorage: 0 })) },
      },
    },
  ] as CharacterProgress[]
  const catalog = {
    categories: [],
    entries: Object.fromEntries(
      ['Iron 鐵錠', '工具箱', '選擇箱', '隨機箱'].map((name, i) => [
        'item:' + (i + 1),
        {
          name,
          rarity: 'unknown',
          icon: '',
          rune: false,
          material: true,
          transferable: true,
          categories: ['mmk-items', i ? 'sample-boxes' : 'sample-materials'],
          contents: i === 1 || i === 2 ? [{ id: 'item:1', choice: i === 2, count: 5 }] : [],
        },
      ]),
    ),
  } as InventoryCatalog
  const index = indexStock(chars, null)
  const found = searchStock(index, catalog, { query: ' irON ' })
  expect(found.direct[0]?.id).toBe('item:1')
  expect(found.fromBoxes.map((x) => x.id)).toEqual(['item:2', 'item:3'])
  expect(searchStock(index, catalog, { query: '箱' }).direct).toHaveLength(3)
  expect(
    searchStock(index, catalog, { query: '鐵', category: 'sample-boxes', favorites: ['item:2'], place: 'bag' })
      .fromBoxes,
  ).toHaveLength(1)
  expect(searchStock(index, catalog, { query: '鐵', place: 'characterStorage' }).direct).toHaveLength(0)
})

it('uses numeric stable keys for ties, with only matching contents shown during a search', () => {
  const chars = [
    {
      id: '1',
      records: {
        inventory: {
          items: [
            { key: 10, bag: 3, characterStorage: 0, accountStorage: 0 },
            { key: 8, bag: 1, characterStorage: 2, accountStorage: 0 },
          ],
        },
      },
    },
  ] as CharacterProgress[]
  const iron = { id: 'item:7', count: 10, choice: false }
  const board = { id: 'item:9', count: 1, choice: false }
  const common = {
    categories: [],
    icon: '',
    rarity: 'common' as const,
    rune: false,
    material: true,
    transferable: true,
    contents: [],
  }
  const catalog: InventoryCatalog = {
    categories: [],
    entries: {
      'item:7': { ...common, name: '鐵錠' },
      'item:8': { ...common, name: '工坊補給箱', contents: [iron, board] },
      'item:9': { ...common, name: '木板' },
      'item:10': { ...common, name: '材料自選箱', contents: [{ ...iron, choice: true, count: 5 }] },
    },
  }
  const index = indexStock(chars, null)
  const found = searchStock(index, catalog, { query: '鐵' })
  expect(found.fromBoxes.map((row) => row.id)).toEqual(['item:8', 'item:10'])
  expect(found.fromBoxes[0]?.contents).toEqual([{ ...iron, name: '鐵錠' }])
  expect(searchStock(index, catalog, { query: '鐵', place: 'bag' }).fromBoxes.map((row) => row.id)).toEqual([
    'item:10',
    'item:8',
  ])
  expect(searchStock(index, catalog, {}).direct[0]?.contents).toEqual([
    { ...iron, name: '鐵錠' },
    { ...board, name: '木板' },
  ])
})

it('lists each kind of box yield once and keeps the catalog order within the kind', () => {
  const board = { id: 'item:9', name: '木板', count: 1, choice: false }
  const fixed = { id: 'item:7', name: '鐵錠', count: 10, choice: false }
  const pick = { ...fixed, count: 5, choice: true }
  expect(byChoice([pick, board, fixed])).toEqual([
    { choice: false, items: [board, fixed] },
    { choice: true, items: [pick] },
  ])
  expect(byChoice([pick])).toEqual([{ choice: true, items: [pick] }])
})

it.each([
  [1, 1, 2, ['1+2']],
  [2, 1, 2, ['1+0', '0+2']],
  [3, 1, 2, ['1+0', '0+2', '0+0']],
  [3, 5, 2, ['5+0', '0+2', '0+0']],
  [3, 6, 6, ['3+0', '3+0', '0+6']],
  [3, 5, 7, ['5+0', '0+4', '0+3']],
  [3, 0, 4, ['0+2', '0+1', '0+1']],
  [3, 1, 0, ['1+0', '0+0', '0+0']],
  [3, 0, 0, ['0+0', '0+0', '0+0']],
] as const)('lays out %i columns for %i direct and %i box matches in reading order', (cap, n, m, expected) => {
  const rows = (size: number, prefix: string) => Array.from({ length: size }, (_, i) => ({ id: prefix + i }) as Match)
  const direct = rows(n, 'item')
  const fromBoxes = rows(m, 'box')
  const columns = stockColumns({ direct, fromBoxes }, cap)
  expect(columns.map((g) => g.direct.length + '+' + g.fromBoxes.length)).toEqual(expected)
  expect(columns.flatMap((g) => [...g.direct, ...g.fromBoxes])).toEqual([...direct, ...fromBoxes])
})

it('maps root IDs to icons independently of order and language, leaving unknown IDs without an icon', () => {
  const ids = ['mmk-pets', 'mmk-gear', 'All', 'mmk-outfits', 'mmk-items', 'mmk-tools', 'fixture-other', 'constructor']
  expect(ids.map((id) => inventoryRootIcons.get(id))).toEqual([
    'pet',
    'weapon',
    'grid',
    'shirt',
    'flask',
    'pickaxe',
    undefined,
    undefined,
  ])
})
