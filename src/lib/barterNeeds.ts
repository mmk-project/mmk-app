// One material plan for the selected character, built before searching or hiding fulfilled rows.
import { useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { type Ref, computed, ref, watch } from 'vue'
import { type ShopStock, shopView } from '@/lib/barter'
import { indexStock, catalogOf } from './inventory'
import { materialNeeds } from './materials'
import { useAppStore } from '@/stores/app'
import { useProgressStore } from '@/stores/progress'
import { defaultPicks, keptPicks, recipeId, recipeIndex } from '@/lib/recipes'
import { useBarterStore } from '@/stores/barter'
import { t } from '@/lib/i18n'
import { useNamesStore } from '@/stores/names'
import { useProgressNow } from '@/stores/progressNow'
import type { CharacterProgress } from '@/types'

export function useBarterNeeds(char: Ref<CharacterProgress | undefined>) {
  const names = useNamesStore()
  const progress = useProgressStore()
  const app = useAppStore()
  const received = computed(() => app.status.received)
  const includeFixed = ref(false),
    includeOthers = ref(false)
  const { tracked, custom, generation, revision, expand: expanding, recipePick } = storeToRefs(useBarterStore())
  watch(generation, () => {
    includeFixed.value = false
    includeOthers.value = false
  })
  /** What is left in the shops for the character, as it stands now by the game's rules (worked out by the app). */
  const standing = useProgressNow()
  /** Now, for the recipes open (asked again every half minute). */
  const now = ref(Date.now() / 1000)
  useIntervalFn(() => (now.value = Date.now() / 1000), 30_000)

  const ready = computed(() =>
    received.value?.barter && standing.now?.trackRevision === revision.value ? standing.of(char.value?.id) : null,
  )
  const allStocks = computed<ShopStock[]>(() => {
    const c = ready.value
    const shops = new Map(names.names.barterShops.map((s) => [s.key, s]))
    if (!c)
      return Array.from(shops.values(), (shop) =>
        shopView(
          {
            shop: shop.key,
            reset: 0,
            rows: shop.products
              .filter((p) => (!p.start || p.start <= now.value) && (!p.end || p.end > now.value))
              .map((p) => ({ key: p.key, left: null })),
          },
          shop,
        ),
      ).filter((s) => s.rows.length)
    return c.shops.flatMap((x) => {
      const shop = shops.get(x.shop)
      return shop ? [shopView(x, shop)] : []
    })
  })
  const stocks = computed<ShopStock[]>(() => {
    if (!ready.value) return []
    const only = new Set(tracked.value)
    return allStocks.value
      .map((x) => ({ ...x, key: x.shop.key, rows: x.rows.filter((r) => only.has(r.key)) }))
      .filter((x) => x.rows.length)
  })

  /** What the products still to buy cost, against what the character holds (bag and storages). */
  const inventory = computed(() => (received.value?.inventory ? (char.value?.records?.inventory ?? null) : null))
  const catalog = computed(() => catalogOf(names.names))
  const index = computed(() =>
    indexStock(received.value?.inventory ? progress.progress.characters : [], char.value?.id ?? '', catalog.value),
  )

  const recipes = computed(() => names.names.recipes ?? {})
  const canExpand = computed(() => Object.keys(recipes.value).length > 0)
  /** What the items made in more than one way start with (the fewest base materials), and the player's picks over it. */
  const starts = computed(() => defaultPicks(recipes.value))
  /** The recipe picked for `key` (an index), when it is still in the list; -1: none picked, or it is gone. */
  const pickedAt = (key: number) => {
    const id = recipePick.value[key]
    return id === undefined ? -1 : recipeIndex(recipes.value, key, id)
  }
  const pickOf = (key: number) => {
    const at = pickedAt(key)
    return at >= 0 ? at : (starts.value.get(key) ?? 0)
  }
  // A pick the game data no longer has (changed or gone) is dropped: the item goes back to its default.
  watch(
    recipes,
    (list) => {
      if (!Object.keys(list).length) return // not loaded yet: nothing to check against
      const kept = keptPicks(list, recipePick.value)
      if (kept === recipePick.value) return
      const gone = Object.keys(recipePick.value).filter((k) => !(k in kept))
      console.warn('recipe picks the game data no longer has, back to the default:', gone)
      recipePick.value = kept
    },
    { immediate: true },
  )
  // Keep shop costs first, followed by the catalog order used in the item picker.
  // An older goal absent from this catalog still belongs in the list.
  const catalogOrder = computed(() => new Map(Object.keys(catalog.value.entries).map((id, i) => [id, i])))
  const targets = computed(() => {
    const order = catalogOrder.value
    return Object.fromEntries(
      Object.entries(custom.value).sort(([a], [b]) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity)),
    )
  })
  const calculation = computed(() =>
    materialNeeds({
      stocks: stocks.value,
      custom: targets.value,
      index: index.value,
      catalog: catalog.value,
      wallet: inventory.value?.wallet ?? [],
      recipes: recipes.value,
      pick: pickOf,
      now: now.value,
      includeFixed: includeFixed.value,
      includeOthers: includeOthers.value,
      shopsPending: tracked.value.length > 0 && (!ready.value || !names.names.barterShops.length),
    }),
  )
  const rows = computed(() => (expanding.value ? calculation.value.base : calculation.value.direct))

  // Recipe selection must survive even when a shortage hides the row.
  const choices = computed(() =>
    (expanding.value ? calculation.value.choices : []).map((key) => ({
      key,
      name: names.names.items[key]?.name || t('items.itemLabel', { key }),
      ways: recipes.value[key]!.length,
      pick: pickOf(key),
    })),
  )
  /** Take the next recipe of an item made in more than one way (kept by what it is, not by its place). */
  function nextRecipe(key: number) {
    const list = recipes.value[key]
    if (!list?.length) return
    const r = list[(pickOf(key) + 1) % list.length]
    if (!r) return
    recipePick.value = { ...recipePick.value, [key]: recipeId(r) }
  }

  return {
    allStocks,
    stocks,
    now,
    index,
    catalog,
    calculation,
    rows,
    includeFixed,
    includeOthers,
    expanding,
    choices,
    nextRecipe,
    canExpand,
  }
}
