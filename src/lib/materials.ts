import type { InventoryCatalog, MoneyStockState, Recipe } from '@/types'
import { chosen, expand, type Pick } from './recipes'
import type { Need, ShopStock } from './barter'
import type { Source, StockIndex } from './inventory'

export type MaterialInput = {
  stocks: ShopStock[]
  custom: Readonly<Record<string, number>>
  shopsPending?: boolean
  index: StockIndex
  catalog: InventoryCatalog
  wallet: MoneyStockState[]
  recipes: Record<number, Recipe[]>
  pick: Pick
  now: number
  includeFixed: boolean
  includeOthers: boolean
}
export type DemandSource = {
  kind: 'shop' | 'custom' | 'craft'
  amount: number
  estimated: boolean
  parent?: string
  name?: string
  shop?: string
  region?: string
  times?: number
  price?: number
  conditional?: boolean
}
export type SupplyBox = Source & {
  id: string
  label: string
  choice: boolean
  other: boolean
  count: number
  open: number
}
type BoxLine = Omit<SupplyBox, 'place' | 'lots'> & { sources: Source[] }
export type MaterialRow = Need & {
  actual: number | null
  available: number | null
  personal: number | null
  shared: number | null
  sources: DemandSource[]
  boxes: BoxLine[]
  others: Source[]
  move: number
  open: number
  fixed: number
  made: boolean
  estimated: boolean
}
export type RecipeDetail = { key: number; amount: number; ingredients: Recipe['ingredients']; estimated: boolean }
export type MaterialResult = {
  direct: MaterialRow[]
  base: MaterialRow[]
  choices: number[]
  recipes: RecipeDetail[]
  shopsPending: boolean
}
type Demand = Map<string, DemandSource[]>
const numberOf = (id: string) => Number(id.split(':')[1])
const item = (key: number) => 'item:' + key
const amount = (parts: DemandSource[]) => parts.reduce((n, s) => n + s.amount, 0)
const add = (m: Demand, id: string, s: DemandSource) => m.set(id, [...(m.get(id) ?? []), s])

/** Allocate whole boxes first. One unreserved package credits all its guaranteed outputs together. */
function unpack(input: MaterialInput, reserve: Map<number, number>) {
  const boxes = new Map<string, SupplyBox[]>()
  for (const id of input.index.ids) {
    const e = input.catalog.entries[id]
    if (!e?.contents.length) continue
    const r = input.index.get(id)
    if (r.total === null) continue
    let keep = reserve.get(numberOf(id)) ?? 0
    for (const other of [false, true]) {
      if (other && !input.includeOthers) continue
      for (const source of other ? r.others : r.sources) {
        const available = Math.max(0, source.amount - keep)
        keep = Math.max(0, keep - source.amount)
        if (!available) continue
        for (const part of e.contents) {
          if (!part.count || part.id === id || (other && input.catalog.entries[part.id]?.transferable !== true))
            continue
          const group = boxes.get(part.id) ?? []
          group.push({
            ...source,
            id,
            label: e.name,
            choice: part.choice,
            count: part.count,
            amount: available,
            other,
            open: 0,
          })
          boxes.set(part.id, group)
        }
      }
    }
  }
  return boxes
}
function supply(input: MaterialInput, id: string, need: number, contents: Map<string, SupplyBox[]>) {
  const money = id.startsWith('money:')
  const r = input.index.get(id)
  const actual = money ? (input.wallet.find((x) => x.money === numberOf(id))?.amount ?? null) : r.total
  const boxes = (contents.get(id) ?? []).map((b) => ({ ...b }))
  const others = money ? [] : r.others
  let available = actual ?? 0,
    open = 0,
    fixed = 0,
    move = 0
  const takeBoxes = (other: boolean) => {
    for (const b of boxes) {
      if (b.choice || b.other !== other) continue
      const n = b.amount * b.count
      fixed += n
      if (!input.includeFixed) continue
      const used = Math.min(n, Math.max(0, need - available))
      b.open = Math.ceil(used / b.count)
      open += b.open
      if (other) move += used
      available += n
    }
  }
  takeBoxes(false)
  if (input.includeOthers) {
    const n = others.reduce((n, l) => n + l.amount, 0)
    move += Math.min(n, Math.max(0, need - available))
    available += n
    takeBoxes(true)
  }
  const known = actual !== null && Number.isSafeInteger(available) && Number.isSafeInteger(need)
  return {
    actual,
    available: known ? available : null,
    boxes,
    others,
    move: known ? move : 0,
    open: known ? open : 0,
    fixed,
    bag: money ? null : r.bag,
    personal: money ? null : r.personal,
    shared: money ? null : r.shared,
    storage: money || r.shared === null || r.personal === null ? null : r.personal + r.shared,
    missing: known ? Math.max(0, need - available) : null,
  }
}

// Group locations for display only, after whole-box reservations and transfers have been allocated.
function boxLines(boxes: SupplyBox[]) {
  const lines = new Map<string, BoxLine>()
  for (const b of boxes) {
    const key = [b.id, b.choice, b.count, b.other ? b.owner : ''].join('/')
    const line = lines.get(key)
    if (!line) lines.set(key, { ...b, sources: [b] })
    else {
      line.amount += b.amount
      line.open += b.open
      line.time = Math.max(line.time, b.time)
      line.sources.push(b)
    }
  }
  return [...lines.values()].sort((a, b) => Number(a.choice) - Number(b.choice))
}

export function materialNeeds(input: MaterialInput): MaterialResult {
  const { catalog, stocks, custom, recipes, pick, now } = input
  const direct = new Map<string, DemandSource[]>()
  const labels = new Map<string, { name: string; icon: string }>()
  for (const { shop, rows } of stocks)
    for (const r of rows) {
      const times = r.planned?.times ?? (r.limit ? (r.left ?? r.limit) : 1)
      if (!times || !r.price || (!r.priceKey && !r.priceMoney)) continue
      const id = r.priceKey ? item(r.priceKey) : 'money:' + r.priceMoney
      labels.set(id, { name: r.priceItem, icon: r.priceIcon })
      add(direct, id, {
        kind: 'shop',
        region: shop.region,
        shop: shop.name,
        name: r.item || '#' + r.key,
        times,
        price: r.price,
        amount: times * r.price,
        estimated: r.planned?.estimated ?? r.left === null,
        conditional: r.conditional,
      })
    }
  for (const [id, n] of Object.entries(custom))
    if (n > 0) add(direct, id, { kind: 'custom', amount: n, estimated: false })
  const want = new Map<number, number>()
  for (const [id, parts] of direct) if (id.startsWith('item:')) want.set(numberOf(id), amount(parts))
  const directBoxes = unpack(input, want)
  const label = (id: string) => catalog.entries[id] ?? labels.get(id)
  function row(id: string, sources: DemandSource[], boxes: Map<string, SupplyBox[]>, made = false): MaterialRow {
    const need = amount(sources),
      key = numberOf(id)
    const held = supply(input, id, need, boxes)
    return {
      id,
      key,
      kind: id.startsWith('money:') ? 'money' : 'item',
      name: label(id)?.name || '#' + key,
      icon: label(id)?.icon ?? '',
      sources,
      need,
      made,
      estimated: sources.some((s) => s.estimated),
      ...held,
      boxes: boxLines(held.boxes),
    }
  }
  const rows = Array.from(direct, ([id, parts]) => row(id, parts, directBoxes))
  const calc = (boxes: Map<string, SupplyBox[]>) =>
    expand(
      want,
      (k) => supply(input, item(k), 0, boxes).available,
      recipes,
      pick,
      (r) => r.start <= now,
    )
  let boxes = directBoxes,
    out = calc(boxes)
  // A recipe can demand a package itself as an ingredient. Do not also spend its contents.
  const reserve = new Map(want)
  const packages = [...input.index.ids].filter((id) => catalog.entries[id]?.contents.length).map(numberOf)
  for (let step = 0; step <= packages.length; step++) {
    let changed = false
    for (const key of packages) {
      const needed = out.demand.get(key) ?? 0
      if (needed > (reserve.get(key) ?? 0)) {
        reserve.set(key, step === packages.length ? Infinity : needed)
        changed = true
      }
    }
    if (!changed) break
    boxes = unpack(input, reserve)
    if (!input.includeFixed) break
    out = calc(boxes)
  }
  const sources: Demand = new Map(direct)
  // A recipe used by several goals must be made before all of its parents.
  // Record the deepest use, keeping siblings together in the order encountered.
  const depth = new Map<number, number>()
  const details = new Map<number, RecipeDetail>()
  for (const [key, m] of out.made) {
    const level = depth.get(key) ?? 0
    depth.set(key, level)
    const r = chosen(recipes, key, pick)!
    const times = Math.ceil(m.short / r.amount),
      parent = item(key)
    const estimated = sources.get(parent)?.some((s) => s.estimated) ?? false
    const ingredients: Recipe['ingredients'] = []
    for (const ing of r.ingredients) {
      if (ing.amount <= 0) continue
      const amount = times * ing.amount
      ingredients.push({ key: ing.key, amount })
      if (out.made.has(ing.key)) depth.set(ing.key, Math.max(level + 1, depth.get(ing.key) ?? 0))
      add(sources, item(ing.key), {
        kind: 'craft',
        parent,
        name: label(parent)?.name || '#' + key,
        times,
        price: ing.amount,
        amount,
        estimated,
      })
    }
    details.set(key, { key, amount: times * r.amount, ingredients, estimated })
  }
  const base: MaterialRow[] = []
  for (const [id, parts] of sources) {
    const k = numberOf(id)
    const made = id.startsWith('item:') && out.made.has(k)
    if (made && out.blocked.has(k) && !out.total.has(k)) continue
    const v = row(id, parts, boxes, made && !out.blocked.has(k))
    if (made && out.blocked.has(k) && out.base.has(k)) v.missing = out.base.get(k)!
    base.push(v)
  }
  const steps = [...depth]
    .reverse()
    .sort((a, b) => b[1] - a[1])
    .map(([key]) => details.get(key)!)
  return { direct: rows, base, choices: out.choices, recipes: steps, shopsPending: !!input.shopsPending }
}
