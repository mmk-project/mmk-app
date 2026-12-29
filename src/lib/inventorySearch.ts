import type { InventoryCatalog, BoxContent, InventoryEntry } from '@/types'
import type { Place } from '@/lib/character'
import { column, type StockIndex, type StockRow } from './inventory'
export const normalized = (s: string) => s.trim().toLowerCase()
export type ContentHit = BoxContent & { name: string }
export function byChoice(contents: readonly ContentHit[]) {
  return [false, true]
    .map((choice) => ({ choice, items: contents.filter((h) => h.choice === choice) }))
    .filter((g) => g.items.length)
}

function boxContents(id: string, q: string, catalog: InventoryCatalog): ContentHit[] {
  return (catalog.entries[id]?.contents ?? []).flatMap((x) => {
    const name = catalog.entries[x.id]?.name
    return !q || (name && normalized(name).includes(q)) ? [{ ...x, name: name || x.id }] : []
  })
}
export function matchContents(id: string, query: string, catalog: InventoryCatalog): ContentHit[] {
  const q = normalized(query)
  return q ? boxContents(id, q, catalog) : []
}
function trackable(id: string, entry?: InventoryEntry) {
  return id.startsWith('item:') && !!entry?.material && !entry.rune && !!entry.name.trim()
}

export function trackingItems(catalog: InventoryCatalog) {
  return Object.keys(catalog.entries).filter((id) => trackable(id, catalog.entries[id]))
}

export function trackingMatch(id: string, query: string, catalog: InventoryCatalog) {
  const entry = catalog.entries[id]!
  return (
    normalized(entry.name).includes(query) ||
    entry.contents.some(({ id }) => {
      const content = catalog.entries[id]
      return trackable(id, content) && normalized(content!.name).includes(query)
    })
  )
}

export type StockFilter = { query?: string; category?: string; place?: Place | null; favorites?: readonly string[] }
export type Match = StockRow & { name: string; entry: InventoryEntry | undefined; contents: ContentHit[] }
export type StockResults = { direct: Match[]; fromBoxes: Match[] }
const idOrder = new Intl.Collator('en', { numeric: true })
export function searchStock(index: StockIndex, catalog: InventoryCatalog, filter: StockFilter): StockResults {
  const q = normalized(filter.query ?? '')
  const fav = filter.favorites ? new Set(filter.favorites) : null
  const key = filter.place ? column[filter.place] : 'total'
  const direct: Match[] = [],
    fromBoxes: Match[] = []
  for (const row of index.rows) {
    const id = row.id,
      entry = catalog.entries[id]
    if (fav && !fav.has(id)) continue
    if (filter.category && filter.category !== 'All' && !entry?.categories.includes(filter.category)) continue
    if (filter.place && !(row[key] ?? 0)) continue
    const name = entry?.name || id
    const contents = boxContents(id, q, catalog)
    if (normalized(name).includes(q)) direct.push({ ...row, name, entry, contents })
    else if (contents.length) fromBoxes.push({ ...row, name, entry, contents })
  }
  const sort = (a: Match, b: Match) => (b[key] ?? -1) - (a[key] ?? -1) || idOrder.compare(a.id, b.id)
  return { direct: direct.sort(sort), fromBoxes: fromBoxes.sort(sort) }
}

/** Both kinds of matches get a column before either can use a second one. */
export function stockColumns(results: StockResults, capacity: 1 | 2 | 3): StockResults[] {
  if (capacity === 1) return [results]
  const { direct, fromBoxes } = results
  const groups: StockResults[] = Array.from({ length: capacity }, () => ({ direct: [], fromBoxes: [] }))
  const split = (key: keyof StockResults, start: number, count: number) => {
    const rows = results[key]
    for (let i = 0; i < count; i++) {
      groups[start + i]![key] = rows.slice(
        Math.ceil((i * rows.length) / count),
        Math.ceil(((i + 1) * rows.length) / count),
      )
    }
  }
  if (direct.length && fromBoxes.length) {
    // Leave the third column empty for small groups, including a single item and its two boxes.
    const extra = capacity === 3 && Math.max(direct.length, fromBoxes.length) > 5
    const left = extra && direct.length >= fromBoxes.length ? 2 : 1
    split('direct', 0, left)
    split('fromBoxes', left, extra && left === 1 ? 2 : 1)
  } else split(direct.length ? 'direct' : 'fromBoxes', 0, capacity)
  return groups
}
