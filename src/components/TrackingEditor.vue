<script setup lang="ts">
import AutoFitText from './AutoFitText.vue'
import InfoTip from './InfoTip.vue'
import { countdown } from '@/lib/format'
import { computed, ref, useId, watch } from 'vue'
import { createReusableTemplate, useIntervalFn } from '@vueuse/core'
import {
  AlertDialogRoot,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogTitle,
  DialogClose,
  TabsRoot,
  TabsList,
  TabsTrigger,
  TabsContent,
  ComboboxRoot,
  ComboboxAnchor,
  ComboboxInput,
  ComboboxContent,
  ComboboxViewport,
  ComboboxVirtualizer,
  ScrollAreaRoot,
  ScrollAreaViewport,
  ScrollAreaVirtualizer,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ComboboxItem,
  NumberFieldRoot,
  NumberFieldInput,
  NumberFieldIncrement,
  NumberFieldDecrement,
  AvatarRoot,
  AvatarImage,
  AvatarFallback,
} from 'reka-ui'
import ItemTile from './ItemTile.vue'
import MatchText from './MatchText.vue'
import UiIcon from './UiIcon.vue'
import type { InventoryCatalog, TrackSnapshot, TrackPatch } from '@/types'
import type { BarterRow, ShopStock } from '@/lib/barter'
import {
  startDraft,
  editDraft,
  draftPatch,
  invalid,
  quantity,
  maxQuantity,
  validQuantity,
  type TrackingTab,
} from '@/lib/trackingDraft'
import { TABLES, text, type Lang } from '@/lib/localeText'
import { tileClass } from '@/lib/rarity'
import { normalized, trackingMatch, trackingItems } from '@/lib/inventorySearch'

const props = defineProps<{
  initial: TrackingTab
  locale: Lang
  catalog: InventoryCatalog
  stocks: ShopStock[]
  snapshot: TrackSnapshot
  image: (icon: string) => string | undefined
  save: (patch: TrackPatch) => Promise<void>
}>()
const emit = defineEmits<{ close: [] }>()
const labels = computed(() => TABLES[props.locale])
const copy = computed(
  () =>
    ({
      'zh-TW': {
        title: '修改追蹤',
        product: '商品／兌換材料',
        left: '剩餘',
        ok: '確定',
        retry: '重試',
        changed: '已改',
        suggestions: '搜尋建議',
      },
      en: {
        title: 'Edit tracking',
        product: 'Product / cost',
        left: 'Left',
        ok: 'OK',
        retry: 'Retry',
        changed: 'Edited',
        suggestions: 'Suggestions',
      },
      ja: {
        title: '追跡を編集',
        product: '商品／交換材料',
        left: '残り',
        ok: '確定',
        retry: '再試行',
        changed: '変更済み',
        suggestions: '検索候補',
      },
    })[props.locale],
)
const draft = ref(startDraft(props.snapshot, props.initial))
const tab = computed(() => draft.value.tab)
const products = computed(() => props.stocks.flatMap((s) => s.rows))
const limits = computed(() => new Map(products.value.map((r) => [String(r.key), r.limit])))
const names = computed(() => new Map(products.value.map((r) => [String(r.key), r.item])))
const count = computed(() => draft.value.edits.size)
const hasError = computed(() => invalid(draft.value, limits.value))
const errorId = useId()
function before(id: string) {
  return quantity(draft.value.snapshot.track, tab.value, id)
}
function value(id: string) {
  const v = draft.value.edits.get(id) ?? before(id)
  if (v === 'all') return unlimitedGoal(id) ? undefined : limits.value.get(id)
  return v === '' ? undefined : Number(v)
}
function unlimitedGoal(id: string) {
  const limit = limits.value.get(id)
  return (!limit || limit > maxQuantity()) && !draft.value.edits.has(id) && before(id) === 'all'
}
function fieldInvalid(id: string) {
  const change = draft.value.edits.get(id)
  return change !== undefined && !validQuantity(change, limits.value.get(id))
}
// The footer grows when a field becomes invalid. Keep the active control inside the scrolling panel.
const activeInput = ref<HTMLInputElement>()
watch(
  [activeInput, count, hasError],
  () => {
    const input = activeInput.value
    if (input && input === document.activeElement) {
      input.closest('.ctl-field')?.scrollIntoView({ block: 'nearest' })
    }
  },
  { flush: 'post' },
)
function update(id: string, v: number | string | undefined) {
  if (busy.value) return
  // Blurring an untouched, unlimited "all" target is not an edit. Explicit zero always cancels.
  if (v === undefined && unlimitedGoal(id)) return
  const limit = limits.value.get(id)
  if (limit && limit <= maxQuantity() && before(id) === 'all' && Number(v) === limit) v = 'all'
  failed.value = undefined
  editDraft(draft.value, id, String(v ?? ''))
}
const query = ref('')
const suggesting = ref(false)
const q = computed(() => normalized(query.value))
const matches = (term: string) => normalized(term).includes(q.value)
const candidates = computed(() => trackingItems(props.catalog))
const filtered = computed(() =>
  !q.value ? candidates.value : candidates.value.filter((id) => trackingMatch(id, q.value, props.catalog)),
)
const regionOpen = ref<Record<string, boolean>>({})
const shopOpen = ref<Record<number, boolean>>({})
const now = ref(Date.now() / 1000)
useIntervalFn(() => (now.value = Date.now() / 1000), 1000)
const shopTerms = (s: ShopStock) => [s.shop.region, s.shop.name, s.shop.npc]
const groups = computed(() => {
  const regions = new Map<string, ShopStock[]>()
  for (const stock of props.stocks) {
    const rows = shopTerms(stock).some(matches)
      ? stock.rows
      : stock.rows.filter((r) => matches(r.item) || matches(r.priceItem))
    if (!rows.length) continue
    const key = stock.shop.regionKey
    if (!regions.has(key)) regions.set(key, [])
    regions.get(key)!.push({ ...stock, rows })
  }
  return regions
})
type ShopLine =
  | { kind: 'region'; key: string; region: string; name: string; count: number; open: boolean }
  | { kind: 'shop'; key: string; shop: ShopStock['shop']; reset: number; open: boolean }
  | { kind: 'product'; key: string; product: BarterRow }

// Give the whole panel one scroll area, including search results across shops.
const shopLines = computed(() => {
  const lines: ShopLine[] = []
  for (const [region, shops] of groups.value) {
    const expanded = !!q.value || (regionOpen.value[region] ?? true)
    lines.push({
      kind: 'region',
      key: 'region:' + region,
      region,
      name: shops[0]!.shop.region,
      count: shops.length,
      open: expanded,
    })
    if (!expanded) continue
    for (const { shop, rows, reset } of shops) {
      const open = !!q.value || (shopOpen.value[shop.key] ?? shop.key === props.stocks[0]?.shop.key)
      lines.push({ kind: 'shop', key: 'shop:' + shop.key, shop, reset, open })
      if (open) for (const product of rows) lines.push({ kind: 'product', key: 'product:' + product.key, product })
    }
  }
  return lines
})
const suggestions = computed(() => {
  if (!q.value) return []
  const terms =
    tab.value === 'shops'
      ? props.stocks.flatMap((s) => [...shopTerms(s), ...s.rows.flatMap((r) => [r.item, r.priceItem])])
      : filtered.value.map((id) => props.catalog.entries[id]!.name)
  return [...new Set(terms.filter(matches))]
})
const showSuggestions = computed(() => suggesting.value && suggestions.value.length > 0)
function clear(event: MouseEvent) {
  query.value = ''
  suggesting.value = false
  ;(event.currentTarget as HTMLButtonElement).parentElement?.querySelector('input')?.focus()
}

type Destination = TrackingTab | 'close'
const pending = ref<Destination>()
const busy = ref(false)
const failed = ref<'barter.nextTry' | 'err.barter.changed'>()
watch(
  () => props.snapshot.generation,
  () => emit('close'),
)
watch(
  () => props.snapshot.track.revision,
  () => {
    if (!busy.value && !count.value) draft.value = startDraft(props.snapshot, tab.value)
  },
)
function proceed(to: Destination) {
  pending.value = undefined
  failed.value = undefined
  if (to === 'close') return emit('close')
  query.value = ''
  suggesting.value = false
  draft.value = startDraft(props.snapshot, to)
}
function leave(to: unknown) {
  if (busy.value || pending.value || to === tab.value) return
  if (to !== 'items' && to !== 'shops' && to !== 'close') return
  if (count.value) pending.value = to
  else proceed(to)
}
async function apply() {
  if (busy.value || hasError.value) return
  const to = pending.value ?? 'close'
  if (!count.value) return proceed(to)
  const current = draft.value
  busy.value = true
  failed.value = undefined
  try {
    await props.save(draftPatch(current, limits.value))
    if (current.snapshot.generation === props.snapshot.generation) proceed(to)
  } catch {
    if (current.snapshot.generation !== props.snapshot.generation) return
    if (current.snapshot.track.revision !== props.snapshot.track.revision) {
      const next = startDraft(props.snapshot, current.tab)
      current.edits.forEach((v, id) => editDraft(next, id, v))
      draft.value = next
      failed.value = 'err.barter.changed'
    } else failed.value = 'barter.nextTry'
  } finally {
    busy.value = false
  }
}
const [DefineChanges, Changes] = createReusableTemplate()
const [DefineFailure, Failure] = createReusableTemplate()
const [DefineAmount, Amount] = createReusableTemplate<{ item: string; name: string; limit?: number }>({
  inheritAttrs: false,
})
const [DefineTile, Tile] = createReusableTemplate<{ item: string; icon?: string; size: number }>({
  inheritAttrs: false,
})
function artKey(id: string, icon?: string) {
  return icon || props.catalog.entries[id]?.icon || ''
}
</script>
<template>
  <DefineTile v-slot="{ item, icon, size }">
    <AvatarRoot
      :as="ItemTile"
      :size="size"
      :data-icon="artKey(item, icon)"
      :class="tileClass(catalog.entries[item]?.rarity)"
      aria-hidden="true"
    >
      <AvatarImage v-if="image(artKey(item, icon))" :src="image(artKey(item, icon))!" alt="" class="object-contain" />
      <AvatarFallback as-child><UiIcon name="box" class="!size-75% text-muted" /></AvatarFallback>
    </AvatarRoot>
  </DefineTile>
  <!-- An untouched legacy goal may exceed the current limit. Focus alone must not clamp it. -->
  <DefineAmount v-slot="{ item, name, limit }">
    <div class="flex flex-col items-end shrink-0 gap-1 text-sm tabular-nums">
      <NumberFieldRoot
        :model-value="value(item)"
        :min="0"
        :max="maxQuantity(limit)"
        :allow-invalid="!draft.edits.has(item) && (value(item) ?? 0) > maxQuantity(limit)"
        :format-options="{ useGrouping: false, maximumFractionDigits: 0 }"
        :locale="locale"
        :disabled="busy"
        disable-wheel-change
        class="ctl-number-field scroll-my-1.5"
        :starting-value="unlimitedGoal(item) ? 1 : undefined"
        :class="fieldInvalid(item) ? 'border-bad' : draft.edits.has(item) ? 'border-accent' : ''"
        @update:model-value="update(item, $event)"
      >
        <NumberFieldDecrement
          class="ctl-step border-r border-line-strong rounded-l-lg"
          :aria-label="text(locale, 'barter.decrease', { name })"
          >−</NumberFieldDecrement
        >
        <NumberFieldInput
          class="ctl-number scroll-mt-10"
          :placeholder="unlimitedGoal(item) ? labels['common.all'] : undefined"
          :aria-valuetext="unlimitedGoal(item) ? labels['common.all'] : undefined"
          :aria-label="name + ' ' + labels['barter.targetQty']"
          :data-testid="tab === 'shops' && item === String(products[0]?.key) ? 'quantity' : undefined"
          :aria-invalid="fieldInvalid(item)"
          :aria-describedby="fieldInvalid(item) ? errorId : undefined"
          @focus="activeInput = $event.target as HTMLInputElement"
          @blur="activeInput = undefined"
          @input="update(item, ($event.target as HTMLInputElement).value)"
        />
        <NumberFieldIncrement
          class="ctl-step border-l border-line-strong rounded-r-lg"
          :aria-label="text(locale, 'barter.increase', { name })"
          >＋</NumberFieldIncrement
        >
      </NumberFieldRoot>
      <small v-if="draft.edits.has(item) && (tab === 'shops' || value(item) === 0)" class="text-xs text-accent">{{
        value(item) === 0 ? labels['barter.willRemove'] : copy.changed
      }}</small>
    </div>
  </DefineAmount>
  <DefineChanges>
    <details v-if="count" class="text-xs text-chip min-w-0">
      <summary class="ctl-focus text-accent cursor-pointer">{{ text(locale, 'barter.changed', { n: count }) }}</summary>
      <div class="overflow-y-auto max-h-24">
        <p v-for="[id, v] in draft.edits" :key="id" class="wrap-anywhere pt-1">
          {{ tab === 'shops' ? names.get(id) : catalog.entries[id]?.name }}
          {{ before(id) === 'all' ? labels['common.all'] : before(id) }} → {{ v || '—' }}
        </p>
      </div>
    </details>
  </DefineChanges>
  <DefineFailure>
    <div v-if="failed" role="alert" class="text-sm text-bad flex items-center gap-2 py-1">
      {{ labels[failed] }}<button class="ctl-button ctl-standard" @click="apply">{{ copy.retry }}</button>
    </div>
  </DefineFailure>
  <DialogRoot :open="true" @update:open="!$event && leave('close')">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/45" />
      <DialogContent
        :aria-describedby="undefined"
        class="editor @container fixed inset-0 m-auto z-50 flex flex-col bg-panel border border-line-strong shadow-xl rounded-xl text-strong text-sm overflow-hidden outline-none"
      >
        <div class="flex items-center gap-2 border-b border-line px-3 py-1.5 shrink-0">
          <UiIcon name="target" class="text-muted" />
          <DialogTitle class="font-semibold flex-1">{{ copy.title }}</DialogTitle>
          <DialogClose
            class="ctl-focus ctl-icon grid place-items-center cursor-pointer text-muted hover:text-strong"
            :disabled="busy"
            :aria-label="labels['common.close']"
            ><UiIcon name="close"
          /></DialogClose>
        </div>
        <TabsRoot
          :model-value="tab"
          class="flex flex-col flex-1 min-h-0"
          activation-mode="manual"
          @update:model-value="leave"
        >
          <TabsList :aria-label="labels['barter.source']" class="flex ctl-tabs shrink-0 border-b border-line">
            <TabsTrigger
              v-for="source in ['shops', 'items'] as const"
              :key="source"
              :value="source"
              @keydown.enter.space.prevent="leave(source)"
              class="ctl-tab flex-1"
              :disabled="busy"
            >
              {{ labels[source === 'shops' ? 'barter.products' : 'barter.items'] }}
            </TabsTrigger>
          </TabsList>
          <div class="shrink-0 px-3 py-2 border-b border-line">
            <ComboboxRoot
              :key="tab"
              v-model="query"
              :open="showSuggestions"
              :open-on-click="!!q"
              ignore-filter
              :reset-search-term-on-blur="false"
              :reset-search-term-on-select="false"
              @update:open="suggesting = $event"
            >
              <ComboboxAnchor class="ctl-field ctl-standard w-full px-2 gap-1">
                <UiIcon name="search" :size="16" class="text-muted" />
                <ComboboxInput
                  v-model="query"
                  :placeholder="labels[tab === 'shops' ? 'barter.searchPlaceholder' : 'items.find']"
                  :aria-label="labels[tab === 'shops' ? 'barter.searchPlaceholder' : 'items.find']"
                  class="min-w-0 flex-1 outline-none"
                />
                <button
                  v-if="query"
                  class="ctl-focus ctl-icon-compact grid place-items-center cursor-pointer text-muted"
                  :aria-label="labels['items.clear']"
                  @mousedown.prevent
                  @click="clear"
                >
                  <UiIcon name="close" :size="16" />
                </button>
              </ComboboxAnchor>
              <ComboboxContent
                v-if="q"
                class="bg-panel border border-line-strong rounded-lg p-1 shadow-lg z-60 w-[var(--reka-combobox-trigger-width)]"
                position="popper"
                align="start"
                :side-offset="4"
                :aria-label="copy.suggestions"
              >
                <ComboboxViewport class="max-h-[30dvh] overflow-auto">
                  <ComboboxVirtualizer
                    :options="suggestions"
                    :estimate-size="32"
                    :overscan="4"
                    v-slot="{ option: term }"
                  >
                    <ComboboxItem
                      :key="term"
                      :value="term"
                      :aria-label="term"
                      :text-value="term"
                      class="ctl-option flex items-center cursor-pointer px-2 rounded data-[highlighted]:bg-hover"
                      ><MatchText :query="q" :text="term"
                    /></ComboboxItem>
                  </ComboboxVirtualizer>
                </ComboboxViewport>
              </ComboboxContent>
            </ComboboxRoot>
          </div>
          <TabsContent value="shops" class="min-h-0 flex-1">
            <div class="h-full flex flex-col">
              <p v-if="!groups.size" class="text-muted p-3">{{ labels['barter.noPickerMatches'] }}</p>
              <div
                v-if="groups.size"
                class="ui-table-head ctl-row shrink-0 flex flex-wrap items-center px-3 gap-2 @max-xs:px-1.5 @max-xs:gap-1"
              >
                <!-- Match the row's tile, gap and minimum product width so both columns wrap together. -->
                <span class="flex-1 min-w-18 @max-xs:min-w-17">{{ copy.product }}</span>
                <div class="ml-auto flex flex-wrap justify-end items-center gap-2 @max-xs:gap-1">
                  <span class="w-16 @max-xs:w-14 shrink-0 text-center">{{ copy.left }}</span>
                  <span class="ctl-number-width text-center text-xs">{{ labels['barter.targetQty'] }}</span>
                </div>
              </div>
              <ScrollAreaRoot v-if="shopLines.length" :key="q" type="auto" class="min-h-0 flex-1">
                <ScrollAreaViewport class="size-full overscroll-contain">
                  <ScrollAreaVirtualizer
                    :options="shopLines"
                    :estimate-size="48"
                    :overscan="4"
                    v-slot="{ option: row, virtualizer }"
                  >
                    <div :key="row.key" :ref="(el) => virtualizer.measureElement(el as HTMLElement | null)">
                      <button
                        v-if="row.kind === 'region'"
                        type="button"
                        :aria-expanded="row.open"
                        :disabled="!!q"
                        @click="regionOpen[row.region] = !row.open"
                        class="ctl-row ui-focus flex gap-2 px-3 w-full cursor-pointer items-center bg-raised"
                      >
                        <UiIcon name="pin" class="text-accent" />{{ row.name
                        }}<span class="ml-auto text-xs text-muted">{{
                          text(locale, 'barter.regionCount', { n: row.count })
                        }}</span
                        ><UiIcon name="chevron" class="arrow" />
                      </button>
                      <button
                        v-else-if="row.kind === 'shop'"
                        type="button"
                        :aria-expanded="row.open"
                        :disabled="!!q"
                        @click="shopOpen[row.shop.key] = !row.open"
                        class="ctl-row ui-focus flex gap-2 px-3 w-full cursor-pointer items-center bg-accent/10 border-l-3 border-l-accent"
                      >
                        <AvatarRoot
                          v-if="row.shop.npcIcon"
                          class="size-6 rounded-full overflow-hidden grid place-items-center bg-hover text-xs"
                          aria-hidden="true"
                        >
                          <AvatarImage
                            v-if="image('npc/' + row.shop.npcIcon)"
                            :src="image('npc/' + row.shop.npcIcon)!"
                            alt=""
                            class="size-full object-cover"
                          />
                          <AvatarFallback as-child
                            ><UiIcon name="person" class="!size-75% text-muted"
                          /></AvatarFallback>
                        </AvatarRoot>
                        <UiIcon v-else name="shop" /><b>{{ row.shop.name }}</b
                        >{{ row.shop.npc
                        }}<span class="ml-auto text-xs text-muted">{{
                          row.reset ? countdown(row.reset - now) : '?'
                        }}</span
                        ><span class="text-xs text-muted">{{
                          row.shop.cycle === 'unknown'
                            ? '?'
                            : text(locale, 'barter.reset', {
                                cycle: labels[row.shop.cycle === 'daily' ? 'common.daily' : 'common.weekly'],
                              })
                        }}</span
                        ><UiIcon name="chevron" class="arrow" />
                      </button>
                      <div
                        v-else
                        class="ctl-target flex flex-wrap items-center gap-2 px-3 py-1 border-b border-line @max-xs:px-1.5 @max-xs:gap-1"
                        data-testid="editor-row"
                      >
                        <Tile :item="row.product.rewardId ?? ''" :icon="row.product.itemIcon" :size="32" />
                        <div class="min-w-8 flex-1 wrap-anywhere">
                          <AutoFitText
                            :text="row.product.item + (row.product.amount > 1 ? ' × ' + row.product.amount : '')"
                          >
                            <MatchText :text="row.product.item" :query="q" /><span v-if="row.product.amount > 1">
                              × {{ row.product.amount }}</span
                            >
                          </AutoFitText>
                          <AutoFitText
                            :text="row.product.priceItem + ' × ' + row.product.price"
                            :extra-width="
                              row.product.conditional ? 'calc(1.333em + 2.25rem)' : 'calc(1.333em + 0.25rem)'
                            "
                            class="text-xs text-muted"
                          >
                            <span class="flex items-center gap-1">
                              <span class="flex shrink-0 size-[1.333em] [&>*]:!size-full">
                                <Tile
                                  :item="
                                    row.product.priceKey
                                      ? 'item:' + row.product.priceKey
                                      : 'money:' + row.product.priceMoney
                                  "
                                  :icon="row.product.priceIcon"
                                  :size="16"
                                />
                              </span>
                              <span class="min-w-0"
                                ><MatchText :text="row.product.priceItem" :query="q" /> × {{ row.product.price }}</span
                              >
                              <InfoTip
                                v-if="row.product.conditional"
                                :text="labels['barter.conditionNote']"
                                class="ctl-focus ctl-icon-compact shrink-0 grid place-items-center text-warn cursor-help"
                                :aria-label="labels['barter.condition']"
                                ><UiIcon name="lastSeen" class="!size-[1.333em]"
                              /></InfoTip>
                            </span>
                          </AutoFitText>
                        </div>
                        <div class="ml-auto flex flex-wrap justify-end items-center gap-2 @max-xs:gap-1">
                          <div class="flex items-center justify-center w-16 @max-xs:w-14 shrink-0">
                            <span v-if="row.product.limit" class="text-xs text-muted">{{
                              (row.product.left ?? '?') + ' / ' + row.product.limit
                            }}</span>
                          </div>
                          <Amount :item="String(row.product.key)" :name="row.product.item" :limit="row.product.limit" />
                        </div>
                      </div></div
                  ></ScrollAreaVirtualizer>
                </ScrollAreaViewport>
                <ScrollAreaScrollbar orientation="vertical" class="w-1.5"
                  ><ScrollAreaThumb class="rounded-full bg-line-strong"
                /></ScrollAreaScrollbar>
              </ScrollAreaRoot>
            </div>
          </TabsContent>
          <TabsContent value="items" class="min-h-0 flex-1">
            <p v-if="!filtered.length" class="text-muted p-3">{{ labels['items.noMatches'] }}</p>

            <ScrollAreaRoot v-else :key="q" type="auto" class="h-full">
              <ScrollAreaViewport class="size-full overscroll-contain">
                <ScrollAreaVirtualizer
                  :options="filtered"
                  :estimate-size="48"
                  :overscan="4"
                  v-slot="{ option: id, virtualizer }"
                >
                  <div
                    :key="id"
                    :ref="(el) => virtualizer.measureElement(el as HTMLElement | null)"
                    class="ctl-target flex items-center gap-2 px-3 py-1 border-b border-line @max-xs:px-1.5 @max-xs:gap-1"
                    data-testid="editor-row"
                  >
                    <Tile :item="id" :size="32" />
                    <span class="flex min-w-0 flex-1 items-center"
                      ><AutoFitText :text="catalog.entries[id]!.name"
                        ><MatchText :text="catalog.entries[id]!.name" :query="q" /></AutoFitText
                      ><small v-if="draft.edits.has(id) && value(id) !== 0" class="ml-1 text-xs text-accent">{{
                        copy.changed
                      }}</small></span
                    >
                    <Amount :item="id" :name="catalog.entries[id]!.name" />
                  </div>
                </ScrollAreaVirtualizer>
              </ScrollAreaViewport>
              <ScrollAreaScrollbar orientation="vertical" class="w-1.5"
                ><ScrollAreaThumb class="rounded-full bg-line-strong"
              /></ScrollAreaScrollbar>
            </ScrollAreaRoot>
          </TabsContent>
        </TabsRoot>
        <div v-if="failed && !pending" class="px-3"><Failure /></div>
        <p v-if="hasError" :id="errorId" role="alert" class="px-3 py-1 text-xs text-bad">
          {{ labels['barter.checkQty'] }}
        </p>
        <footer class="flex items-center gap-2 shrink-0 px-3 py-2 border-t border-line">
          <div class="flex-1 min-w-0"><Changes /></div>
          <button class="ctl-button ctl-standard" :disabled="busy" @click="proceed('close')">
            {{ labels['common.cancel'] }}
          </button>
          <button class="ctl-primary ctl-standard" :disabled="busy || hasError" @click="apply">{{ copy.ok }}</button>
        </footer>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
  <AlertDialogRoot :open="!!pending" @update:open="!$event && !busy && (pending = undefined)">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-70 bg-black/50" />
      <AlertDialogContent
        class="fixed z-70 inset-0 m-auto h-fit max-h-[90dvh] overflow-auto ui-panel w-95 max-w-[calc(100vw-2rem)] shadow-xl p-4 text-sm text-strong"
      >
        <AlertDialogTitle class="flex gap-2 items-center font-semibold">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            class="size-5 text-warn"
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-width="2"
          >
            <path d="M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3zM12 9v5m0 3v.1" />
          </svg>
          {{ labels['barter.confirm'] }}</AlertDialogTitle
        >
        <AlertDialogDescription class="my-2">{{ text(locale, 'barter.unsaved', { n: count }) }}</AlertDialogDescription>
        <Changes /><Failure />
        <div class="flex flex-wrap gap-2 justify-end mt-3">
          <AlertDialogCancel class="ctl-button ctl-standard" :disabled="busy">{{
            labels['barter.keepEditing']
          }}</AlertDialogCancel>
          <button class="ctl-button ctl-standard" :disabled="busy" @click="pending && proceed(pending)">
            {{ labels['barter.discard'] }}
          </button>
          <button v-if="!failed" class="ctl-primary ctl-standard" :disabled="busy || hasError" @click="apply">
            {{ labels['barter.apply'] }}
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
<style scoped>
.editor {
  width: min(768px, calc(100vw - 2rem));
  height: min(48rem, calc(100dvh - 2rem));
}
@media (max-width: 550px) {
  .editor {
    width: calc(100vw - 16px);
    height: calc(100dvh - 16px);
  }
}
[aria-expanded='false'] > .arrow {
  transform: rotate(-90deg);
}
</style>
