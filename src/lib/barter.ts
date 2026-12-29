// The barter shops' stock as the page shows it. What is left of each product in the cycle now running the app works
// out by the game's rules (src-tauri/src/rules.rs, `ShopStock`); here it gets the products' names and prices, and
// what the products still to buy cost against what is held.
import type {
  BarterProduct,
  PlannedCount,
  BarterShop,
  InventoryState,
  ItemStockState,
  ShopStock as ShopNow,
} from '@/types'

export type BarterRow = {
  planned?: PlannedCount
  rewardId?: string
  key: number
  /** What is got, with how many. */
  item: string
  itemIcon: string
  amount: number
  price: number
  priceItem: string
  priceIcon: string
  scope: BarterProduct['scope']
  /** What is paid, as in `BarterProduct`: an item's key, or a money's (1-based) row; 0 for the other. */
  priceKey: number
  priceMoney: number
  conditional: boolean
  limit: number
  /** Times it can still be bought this cycle (1 if no limit is set: nothing to count; null: not known, the shop's
   * cycle not being known). */
  left: number | null
}

/** A shop and the products of it that are followed, with what is left of each. */
export type ShopStock = {
  shop: BarterShop
  rows: BarterRow[]
  /** When the cycle ends (Unix seconds; 0: not known). */
  reset: number
}

/** `stock` (one shop's, as it stands) with its products' names and prices, of `shop`; those in `only` if given. */
export function shopView(stock: ShopNow, shop: BarterShop, only?: ReadonlySet<number>): ShopStock {
  const products = new Map(shop.products.map((p) => [p.key, p]))
  const rows = stock.rows
    .filter((x) => !only || only.has(x.key))
    .flatMap((x): BarterRow[] => {
      const p = products.get(x.key)
      if (!p) return []
      return [
        {
          key: p.key,
          rewardId: p.rewardId,
          planned: x.planned,
          item: p.item,
          itemIcon: p.itemIcon,
          amount: p.amount,
          price: p.price,
          priceItem: p.priceItem,
          priceIcon: p.priceIcon,
          scope: p.scope,
          priceKey: p.priceKey,
          priceMoney: p.priceMoney,
          conditional: p.conditional,
          limit: p.limit,
          left: x.left,
        },
      ]
    })
  return { shop, rows, reset: stock.reset }
}

/** What is wanted for the products still to buy, against what is held. */
export type Need = {
  /** `item:<key>` or `money:<row>`: a stable name for the row (the player's order keeps it). */
  id: string
  /** What is paid: an item, or a money. */
  kind: 'item' | 'money'
  /** The item's key, or the money's number. */
  key: number
  name: string
  icon: string
  /** All that is needed for every purchase still to make. */
  need: number
  /** Held in the bag, in the storages, and of money in the wallet; `null`: the amount held is not known. */
  bag: number | null
  storage: number | null
  /** What is lacking (0: enough; `null`: not known). */
  missing: number | null
}

/** The inventory's items by key: built once, for looking many of them up (see `heldIn`). */
export function itemIndex(inventory: InventoryState | null | undefined): Map<number, ItemStockState> {
  return new Map(inventory?.items.map((x) => [x.key, x]))
}

/** Held in bags and in account and character storage combined. */
export function heldIn(index: Map<number, ItemStockState>, key: number): { bag: number; storage: number } {
  return heldItem(index.get(key))
}

function heldItem(it: ItemStockState | undefined): { bag: number; storage: number } {
  return { bag: it?.bag ?? 0, storage: (it?.accountStorage ?? 0) + (it?.characterStorage ?? 0) }
}

/** What the products in `stocks` still to buy cost, by what is paid, against `inventory` (an item not in it is held
    none; a money not in its wallet is not known). The ones with something lacking, or not known, come first. */
export function needs(stocks: ShopStock[], inventory: InventoryState | null | undefined): Need[] {
  const all = new Map<string, Need>()
  for (const { rows } of stocks) {
    for (const r of rows) {
      // Not known what is left (the shop's cycle not known): all it can be bought, at most (the row shows it as
      // not known).
      const times = r.planned?.times ?? (r.limit > 0 ? (r.left ?? r.limit) : 1)
      if (times <= 0 || r.price <= 0 || (!r.priceKey && !r.priceMoney)) continue
      const kind = r.priceKey ? 'item' : 'money'
      const key = r.priceKey || r.priceMoney
      const id = `${kind}:${key}`
      const n = all.get(id) ?? {
        id,
        kind,
        key,
        name: r.priceItem,
        icon: r.priceIcon,
        need: 0,
        bag: null,
        storage: null,
        missing: null,
      }
      n.need += r.price * times
      all.set(id, n)
    }
  }
  const items = itemIndex(inventory)
  for (const n of all.values()) {
    if (!inventory) continue
    if (n.kind === 'item') {
      const h = heldIn(items, n.key)
      n.bag = h.bag
      n.storage = h.storage
    } else {
      const w = inventory.wallet.find((x) => x.money === n.key)
      if (w) n.bag = w.amount
      n.storage = w ? 0 : null
    }
    if (n.bag !== null && n.storage !== null) n.missing = Math.max(n.need - n.bag - n.storage, 0)
  }
  const rank = (n: Need) => (n.missing === null ? 1 : n.missing > 0 ? 0 : 2)
  return [...all.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}
