import type { InventoryCatalog, InventoryEntry, Progress, InventorySlice } from '@/types'
import { SAMPLE_RECORD_NAMES } from './progress'

export function sampleCatalog(): InventoryCatalog {
  const entries: InventoryCatalog['entries'] = {}
  for (const [k, l] of Object.entries(SAMPLE_RECORD_NAMES.items)) {
    entries['item:' + k] = {
      ...l,
      rarity: l.rarity as InventoryEntry['rarity'],
      material: true,
      transferable: true,
      categories: ['mmk-items', 'sample-materials'],
      contents: [],
    }
  }
  function add(n: number, name: string, categories: string[], contents: InventoryEntry['contents'] = []) {
    entries['item:' + n] = {
      name,
      icon: '',
      rune: false,
      material: true,
      rarity: 'common',
      transferable: true,
      categories,
      contents,
    }
  }
  add(7, '鐵錠', ['mmk-items', 'sample-materials'])
  add(
    8,
    '金工補給箱',
    ['mmk-items', 'sample-boxes'],
    [
      { id: 'item:7', count: 10, choice: false },
      { id: 'item:9', count: 1, choice: false },
    ],
  )
  add(9, '木板', ['mmk-items', 'sample-materials'])
  add(10, '金工自選箱', ['mmk-items', 'sample-boxes'], [{ id: 'item:7', count: 5, choice: true }])
  add(21, '旅行帽', ['mmk-outfits', 'sample-clothing', 'sample-hats'])
  add(22, '旅行服', ['mmk-outfits', 'sample-clothing', 'sample-tops'])
  add(23, '花杖', ['mmk-outfits', 'sample-weapon-styles'])
  add(24, '隨機箱', ['mmk-items', 'sample-boxes'])
  for (let i = 100; i < 230; i++) add(i, '材料 ' + i, ['mmk-items', 'sample-materials'])
  const categories = [
    ['All', '全部', ''],
    ['mmk-gear', '裝備', ''],
    ['mmk-tools', '工具', ''],
    ['mmk-items', '道具', ''],
    ['mmk-outfits', '時裝', ''],
    ['mmk-pets', '寵物／坐騎', ''],
    ['sample-materials', '材料', 'mmk-items'],
    ['sample-boxes', '箱子', 'mmk-items'],
    ['sample-clothing', '服飾', 'mmk-outfits'],
    ['sample-hats', '帽子', 'sample-clothing'],
    ['sample-tops', '上衣', 'sample-clothing'],
    ['sample-bottoms', '下著', 'sample-clothing'],
    ['sample-gloves', '手套', 'sample-clothing'],
    ['sample-shoes', '鞋子', 'sample-clothing'],
    ['sample-robes', '長袍', 'sample-clothing'],
    ['sample-weapon-styles', '時裝武器', 'mmk-outfits'],
    ['sample-accessories', '裝飾', 'mmk-outfits'],
    ['sample-eyewear', '眼部裝飾', 'sample-accessories'],
    ['sample-glasses', '眼鏡', 'sample-eyewear'],
  ].map(([id, name, parent]) => ({ id: id!, name: name!, parent: parent!, hideWhenEmpty: id === 'sample-hats' }))
  return { entries, categories }
}
export function withStock(p: Progress): Progress {
  const first = p.characters[0]!
  const chars = ['琴音', '小麥', '青禾'].map((name, i) => {
    const records = structuredClone(first.records!)
    const inv = records.inventory!
    const values = [
      [4, 2, 6],
      [0, 7, 6],
      [1, 2, 6],
    ][i]!
    const slices: InventorySlice[] = (['bag', 'characterChest', 'accountChest'] as const).map((place, j) => {
      const lots: InventorySlice['lots'] = []
      const put = (n: number, count = 1) => {
        if (count)
          lots.push({
            id: 'item:' + n,
            count,
            equipped: false,
            instance: null,
            transferable: true,
            enhance: 0,
            effects: [],
          })
      }
      put(7, values[j])
      if (j === 2) put(8)
      if (!i && !j) {
        for (const k of [1, 2, 3, 10, 21, 22, 23, 24]) put(k)
        put(13, 5)
        for (let k = 100; k < 230; k++) put(k)
      }
      return { place, lots, kind: 'item', complete: true, observedAt: Date.now() / 1000 - i * 3600 }
    })
    inv.slices = slices
    return { ...first, name, id: String(Number(first.id) + i), records }
  })
  return { characters: chars }
}
