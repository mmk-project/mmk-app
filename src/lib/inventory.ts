import type {
  CharacterProgress,
  InventorySlice,
  InventoryState,
  StockLot,
  InventoryCatalog,
  GameNames,
  InventoryEntry,
} from '@/types'
import type { Place } from '@/lib/character'

export const places = ['bag', 'characterStorage', 'accountStorage'] as const
export const column = { bag: 'bag', characterStorage: 'personal', accountStorage: 'shared' } as const
type Position = keyof typeof column
type Amount = number | null
export type Source = { owner: string; name: string; place: Place; amount: number; time: number; lots: StockLot[] }
export type StockDetail = {
  id: string
  name: string
  bag: Amount
  personal: Amount
  total: Amount
  time: number
  bagTime: number
  personalTime: number
}
export type StockRow = {
  id: string
  bag: Amount
  personal: Amount
  shared: Amount
  total: Amount
  details: StockDetail[]
  sources: Source[]
  others: Source[]
}
export type StockIndex = {
  ids: ReadonlySet<string>
  rows: StockRow[]
  get: (id: string) => StockRow
  known: boolean
  sharedOwner?: string
}
export const sum = (values: Amount[]): Amount =>
  values.length
    ? values.reduce<Amount>((a, b) => (a === null || b === null || !Number.isSafeInteger(a + b) ? null : a + b), 0)
    : null
const pos = { bag: 'bag', characterChest: 'characterStorage', accountChest: 'accountStorage' } as const
function legacy(inv: InventoryState): InventorySlice[] {
  const pieces: InventorySlice[] = []
  for (const [place, p] of Object.entries(pos) as [keyof typeof pos, Place][]) {
    const base = { place, observedAt: 0, complete: true }
    const lot = { instance: null, enhance: 0, equipped: false, transferable: null, effects: [] }
    pieces.push({
      ...base,
      kind: 'item',
      lots: (inv.items ?? []).filter((x) => x[p] > 0).map((x) => ({ ...lot, id: 'item:' + x.key, count: x[p] })),
    })
    pieces.push({
      ...base,
      kind: 'equipment',
      lots: (inv.equipment ?? [])
        .filter((x) => x.place === place)
        .map((x) => ({
          ...lot,
          id: 'equipment:' + x.key,
          instance: x.id,
          count: 1,
          equipped: x.equipped,
          enhance: x.enhance,
        })),
    })
  }
  return pieces
}

type Cell = { char: CharacterProgress; place: Position; slice: InventorySlice; byId: Map<string, StockLot[]> }
const cellKey = (owner: string, place: Position, kind: string) => [owner, place, kind].join('/')
const signature = (s: InventorySlice) => JSON.stringify(s.lots.map((x) => [x.id, x.instance, x.count]).sort())
export function indexStock(
  chars: readonly CharacterProgress[],
  owner: string | null,
  catalog?: InventoryCatalog,
): StockIndex {
  const readingsByPlace = new Map<string, Cell[]>()
  const cells = new Map<string, Cell>()
  const selected = chars.filter((c) => owner === null || owner === c.id)
  const visible = new Set(selected.map((c) => c.id))
  const ids = new Set<string>()
  const allIds = new Set<string>()
  const conflicts = new Set<string>()
  for (const char of chars) {
    const inv = char.records?.inventory
    if (!inv) continue
    const readings = inv.slices?.length ? inv.slices : legacy(inv)
    for (const slice of readings) {
      if (slice.place === 'unknown') continue
      const place = pos[slice.place]
      const key = cellKey(place === 'accountStorage' ? '' : char.id, place, slice.kind)
      const group = readingsByPlace.get(key) ?? []
      group.push({ char, place, slice, byId: new Map() })
      readingsByPlace.set(key, group)
    }
  }
  // Resolve each space as a group. A third copy of one reading cannot break a tie.
  for (const [key, readings] of readingsByPlace) {
    readings.sort((a, b) => b.slice.observedAt - a.slice.observedAt)
    const newest = readings[0]!
    const best = readings.find((r) => r.slice.complete) ?? newest
    const snapshot = best.slice
    const tied = readings.filter(
      (r) => r.slice.observedAt === snapshot.observedAt && r.slice.complete === snapshot.complete,
    )
    const uncertain =
      newest.slice.observedAt > snapshot.observedAt ||
      !snapshot.complete ||
      tied.some((r) => r !== best && signature(r.slice) !== signature(snapshot))
    if (uncertain) {
      // Retain item names and the last real timestamp, never use uncertain lots for transfers.
      best.slice = { ...snapshot, complete: false, lots: tied.flatMap((r) => r.slice.lots) }
    }
    cells.set(key, best)
  }
  const seen = new Map<string, Cell>()
  const sorted = [...cells.values()].sort((a, b) => b.slice.observedAt - a.slice.observedAt)
  for (const cell of sorted) {
    for (const lot of cell.slice.lots) {
      if (lot.count <= 0) continue
      if (!cell.slice.complete) {
        allIds.add(lot.id)
        if (cell.place === 'accountStorage' || visible.has(cell.char.id)) ids.add(lot.id)
        continue
      }
      if (lot.instance && lot.instance !== '0') {
        const k = cell.slice.kind + ':' + lot.instance
        const prev = seen.get(k)
        if (prev) {
          if (prev.slice.observedAt === cell.slice.observedAt) conflicts.add(lot.id)
          continue
        }
        seen.set(k, cell)
      }
      const group = cell.byId.get(lot.id) ?? []
      group.push(lot)
      cell.byId.set(lot.id, group)
      allIds.add(lot.id)
      if (cell.place === 'accountStorage' || visible.has(cell.char.id)) ids.add(lot.id)
    }
  }
  const cache = new Map<string, StockRow>()
  function get(id: string): StockRow {
    const cached = cache.get(id)
    if (cached) return cached
    const kind = id.split(':')[0]!
    const sources: Source[] = []
    const others: Source[] = []
    const read = (cid: string, p: Place, other = false) => {
      const cell = cells.get(cellKey(cid, p, kind))
      const time = cell?.slice.observedAt ?? 0
      if (!cell) return { amount: null, time }
      const all = cell.byId.get(id) ?? []
      const lots = other
        ? all.filter((l) => !l.equipped && (l.transferable ?? catalog?.entries[id]?.transferable) === true)
        : all
      const amount = lots.reduce((n, x) => n + x.count, 0)
      const valid = cell.slice.complete && !conflicts.has(id) && Number.isSafeInteger(amount)
      if (amount && (!other || valid))
        (other ? others : sources).push({ owner: cid, name: cell.char.name, place: p, amount, time, lots })
      return { amount: valid ? amount : null, time }
    }
    const details = selected.map((c) => {
      const a = read(c.id, 'bag'),
        b = read(c.id, 'characterStorage')
      return {
        id: c.id,
        name: c.name,
        bag: a.amount,
        personal: b.amount,
        total: sum([a.amount, b.amount]),
        time: Math.max(a.time, b.time),
        bagTime: a.time,
        personalTime: b.time,
      }
    })
    const shared = read('', 'accountStorage').amount
    const bag = sum(details.map((d) => d.bag))
    const personal = sum(details.map((d) => d.personal))
    if (owner !== null)
      for (const c of chars)
        if (!visible.has(c.id)) {
          read(c.id, 'bag', true)
          read(c.id, 'characterStorage', true)
        }
    const row = {
      id,
      bag,
      personal,
      shared,
      details,
      sources,
      others,
      total: sum([bag, personal, shared]),
    }
    cache.set(id, row)
    return row
  }
  return {
    ids: allIds,
    rows: [...ids].map(get),
    get,
    known:
      selected.length > 0 &&
      selected.every((c) =>
        places.every((p) => cells.get(cellKey(p === 'accountStorage' ? '' : c.id, p, 'item'))?.slice.complete),
      ),
    sharedOwner: cells.get(cellKey('', 'accountStorage', 'item'))?.char.id,
  }
}

// Labels in old host caches remain usable while a new catalog is loading.
export function catalogOf(names: GameNames): InventoryCatalog {
  const catalog = names.inventoryCatalog
  if (catalog && Object.keys(catalog.entries).length) return catalog
  const entries: Record<string, InventoryEntry> = {}
  for (const [kind, items] of [
    ['item', names.items],
    ['socketable', names.socketables],
    ['money', names.moneys],
  ] as const) {
    for (const [k, l] of Object.entries(items ?? {}))
      entries[kind + ':' + k] = { ...l, categories: [], contents: [], transferable: null, material: kind === 'item' }
  }
  return { categories: [], entries }
}
