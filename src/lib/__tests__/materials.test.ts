import { expect, it } from 'vitest'
import { sampleCatalog, withStock } from '@/dev/inventory'
import { sampleProgress, SAMPLE_BARTER_SHOPS } from '@/dev/progress'
import { indexStock } from '@/lib/inventory'
import { shopView } from '@/lib/barter'
import { materialNeeds, type MaterialInput } from '@/lib/materials'
import type { Recipe } from '@/types'
const recipe = (amount: number, ...ingredients: [number, number][]): Recipe => ({
  amount,
  ingredients: ingredients.map(([key, amount]) => ({ key, amount })),
  start: 0,
  facility: 0,
})
function sample() {
  const { characters: chars } = withStock(sampleProgress())
  const catalog = sampleCatalog()
  const shop = structuredClone(SAMPLE_BARTER_SHOPS[1]!)
  Object.assign(shop.products[0]!, {
    item: '金工補給箱',
    amount: 2,
    price: 5,
    priceItem: '鐵錠',
    priceKey: 7,
    rewardId: 'item:8',
  })
  const stock = shopView(
    {
      shop: shop.key,
      reset: 900,
      rows: [
        { key: 1101, left: 5, planned: { times: 2, pending: false, done: false, estimated: false, effectiveAt: null } },
      ],
    },
    shop,
  )
  const custom = { 'item:7': 8 }
  function get(extra: Partial<MaterialInput> = {}) {
    return materialNeeds({
      stocks: [stock],
      custom,
      index: indexStock(chars, chars[0]!.id, catalog),
      catalog,
      wallet: [{ money: 7, amount: 3 }],
      recipes: { 7: [recipe(1, [13, 2])] },
      pick: () => 0,
      now: 100,
      includeFixed: false,
      includeOthers: false,
      ...extra,
    })
  }
  return { get, chars, catalog, stock }
}
it('merges_before_expanding and traces amounts from purchases through recipes', () => {
  const { get, stock } = sample()
  const { direct, base } = get()
  expect(stock.rows[0]!.rewardId).toBe('item:8')
  expect(direct).toHaveLength(1)
  expect(direct[0]).toMatchObject({ need: 18, actual: 12, missing: 6, bag: 4, personal: 2, shared: 6 })
  expect(direct[0]!.sources.map((x) => x.amount)).toEqual([10, 8])
  expect(direct[0]!.sources[0]).toMatchObject({ region: '地區甲', shop: '乙的武器店', name: '金工補給箱' })
  expect(base.filter((x) => x.missing)).toMatchObject([{ id: 'item:13', need: 12, actual: 5, missing: 7 }])
  expect(base[0]!.sources[0]).toMatchObject({ kind: 'craft', parent: 'item:7', amount: 12 })
  expect(get({ custom: {} }).direct[0]?.need).toBe(10)
  stock.rows.push({ ...stock.rows[0]!, priceMoney: 7, priceKey: 0 })
  expect(get().direct.find((x) => x.id === 'money:7')).toMatchObject({ need: 10, actual: 3, missing: 7 })
  stock.rows[0]!.planned!.estimated = true
  expect(get().base.find((x) => x.id === 'item:13')?.estimated).toBe(true)
  expect(get({ stocks: [], shopsPending: true })).toMatchObject({
    shopsPending: true,
    direct: [{ id: 'item:7', need: 8 }],
  })
})
it('shows every selected recipe from ingredients to product, with whole batches and the actual output', () => {
  const { get } = sample()
  const plan = get({
    stocks: [],
    custom: { 'item:30': 3 },
    recipes: {
      30: [recipe(2, [31, 3], [12, 5])],
      31: [recipe(1, [14, 2]), recipe(4, [13, 2])],
    },
    pick: (key) => (key === 31 ? 1 : 0),
  })
  expect(plan.recipes).toMatchObject([
    { key: 31, amount: 8, ingredients: [{ key: 13, amount: 4 }] },
    {
      key: 30,
      amount: 4,
      ingredients: [
        { key: 31, amount: 6 },
        { key: 12, amount: 10 },
      ],
    },
  ])
  expect(get({ includeFixed: true }).recipes).toEqual([])
})
it('reserves_boxes_before_counting_contents and uses actual stock before alternate characters', () => {
  const { get } = sample()
  const available = [false, true].flatMap((includeOthers) =>
    [false, true].map((includeFixed) => get({ includeOthers, includeFixed }).direct[0]?.available),
  )
  expect(available).toEqual([12, 22, 22, 32])
  expect(get({ includeOthers: true }).direct[0]?.move).toBe(6)
  expect(get({ includeOthers: true, includeFixed: true }).direct[0]).toMatchObject({
    move: 0,
    open: 1,
    missing: 0,
    actual: 12,
  })
  const custom = { 'item:7': 8, 'item:9': 1, 'item:13': 9 }
  const fixed = get({ includeFixed: true, custom })
  expect(fixed.direct.find((x) => x.id === 'item:9')?.available).toBe(1)
  expect(fixed.direct[0]?.boxes.map((b) => b.choice).sort()).toEqual([false, true])
  expect(fixed.base.find((x) => x.id === 'item:13')).toMatchObject({ need: 9, missing: 4 })
  expect(fixed.base.find((x) => x.id === 'item:7')?.open).toBe(1)
  expect(get({ includeFixed: true, custom: { ...custom, 'item:8': 1 } }).direct[0]?.available).toBe(12)
  const viaRecipe = get({
    includeFixed: true,
    custom: { ...custom, 'item:80': 1 },
    recipes: { 80: [recipe(1, [8, 1])], 7: [recipe(1, [13, 2])] },
  })
  expect(viaRecipe.base.find((x) => x.id === 'item:13')?.missing).toBe(16)
})
it('excludes bound stock, never spends choices and refreshes when stock moves', () => {
  const { get, chars } = sample()
  const metal = chars[1]!.records!.inventory!.slices![1]!.lots[0]!
  metal.transferable = false
  expect(get({ includeOthers: true }).direct[0]).toMatchObject({ available: 15, move: 3, missing: 3 })
  const chest = chars[0]!.records!.inventory!.slices![2]!
  chest.lots = chest.lots.filter((l) => l.id !== 'item:8')
  chest.lots[0]!.count += 10
  expect(get({ includeOthers: true, includeFixed: true }).direct[0]).toMatchObject({
    actual: 22,
    available: 25,
    open: 0,
    move: 0,
  })
})
it('groups each available box across personal and shared locations after reserving whole boxes', () => {
  const { get, chars } = sample()
  const slices = chars[0]!.records!.inventory!.slices!
  const shared = slices[2]!.lots.find((l) => l.id === 'item:8')!
  slices[0]!.lots.push({ ...shared, count: 2 })
  chars[1]!.records!.inventory!.slices![0]!.lots.push({ ...shared, count: 3 })
  const plan = get({ custom: { 'item:7': 8, 'item:8': 1 }, includeFixed: true, includeOthers: true })
  const iron = plan.direct[0]!
  expect(iron.boxes).toMatchObject([
    { id: 'item:8', other: false, amount: 2, open: 1, sources: [{ place: 'bag' }, { place: 'accountStorage' }] },
    { id: 'item:8', other: true, name: '小麥', amount: 3, open: 0, sources: [{ place: 'bag' }] },
    { id: 'item:10', choice: true, amount: 1, open: 0 },
  ])
  expect(iron.available).toBe(72)
})
it('does not infer missing materials or readiness from unknown inventory', () => {
  const { get, chars } = sample()
  chars[0]!.records!.inventory!.slices![0]!.complete = false
  const result = get({ includeOthers: true, includeFixed: true })
  expect(result.direct[0]?.missing).toBeNull()
  expect(result.base.find((x) => x.id === 'item:13')).toBeUndefined()
  expect(result.base[0]?.missing).toBeNull()
})
it('pools common intermediates before rounding, keeps blocked recipe choices and handles cycles', () => {
  const { get } = sample()
  const part = recipe(2, [13, 4])
  const opts = {
    stocks: [],
    custom: { 'item:30': 1, 'item:31': 1, 'item:32': 2 },
    recipes: { 30: [recipe(1, [32, 1])], 31: [recipe(1, [32, 1])], 32: [part, recipe(1, [13, 1])] },
  }
  expect(get(opts).base.filter((x) => x.missing)).toMatchObject([{ id: 'item:13', need: 8, missing: 3 }])
  expect(get(opts).choices).toEqual([32])
  expect(
    get({ ...opts, pick: (k) => (k === 32 ? 1 : 0) })
      .base.filter((x) => x.made)
      .map((x) => x.key)
      .sort(),
  ).toEqual([30, 31, 32])
  part.start = 200
  expect(get(opts).base.filter((x) => x.missing)).toMatchObject([{ id: 'item:32', missing: 4 }])
  expect(
    get({
      stocks: [],
      custom: { 'item:30': 1 },
      recipes: { 30: [recipe(1, [31, 1])], 31: [recipe(1, [30, 1])] },
    }).base.some((x) => x.missing),
  ).toBe(true)
})

it('shows intermediate crafts first when a short chain and two longer chains are mixed', () => {
  const { get } = sample()
  const plan = get({
    stocks: [],
    custom: { 'item:40': 1, 'item:41': 1, 'item:42': 1, 'item:43': 1 },
    recipes: {
      40: [recipe(1, [44, 1])],
      41: [recipe(1, [45, 1])],
      42: [recipe(1, [46, 1])],
      43: [recipe(1, [41, 1])],
      46: [recipe(1, [47, 1])],
    },
  })
  const steps = plan.recipes.map((r) => r.key)
  expect(steps.slice(0, 2).sort()).toEqual([41, 46])
  expect(steps.slice(2).sort()).toEqual([40, 42, 43])
})
