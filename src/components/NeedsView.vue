<script setup lang="ts">
import TabStrip from './TabStrip.vue'
import SearchField from './SearchField.vue'
import ChoiceSegments from './ChoiceSegments.vue'
import OptionSwitch from './OptionSwitch.vue'
import ChoiceSelect from './ChoiceSelect.vue'
import HeaderCharacterSelect from './HeaderCharacterSelect.vue'
import AutoFitText from './AutoFitText.vue'
import InfoTip from './InfoTip.vue'
import RegionHeading from './RegionHeading.vue'
import ShopHeading from './ShopHeading.vue'
import { computed, ref, watch, useId } from 'vue'
import { useDisplayTime } from '@/lib/displayTime'
import { createReusableTemplate, useElementSize } from '@vueuse/core'
import {
  AccordionRoot,
  AccordionHeader,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
  CollapsibleRoot,
  CollapsibleTrigger,
  CollapsibleContent,
  TabsRoot,
  TabsContent,
} from 'reka-ui'
import InventoryArt from './InventoryArt.vue'
import UiIcon from './UiIcon.vue'
import MatchText from './MatchText.vue'
import type { BarterTrack, CharacterProgress, InventoryCatalog, Recipe } from '@/types'
import type { ShopStock, BarterRow } from '@/lib/barter'
import type { MaterialResult, MaterialRow } from '@/lib/materials'
import { recipeId } from '@/lib/recipes'
import type { TrackingTab } from '@/lib/trackingDraft'
import { places, type Source, type StockIndex } from '@/lib/inventory'
import { normalized, matchContents } from '@/lib/inventorySearch'
import { TABLES, text, type Lang } from '@/lib/localeText'

const props = defineProps<{
  header: string
  readOnly?: boolean
  locale: Lang
  characters: CharacterProgress[]
  catalog: InventoryCatalog
  index: StockIndex
  result: MaterialResult
  choices: { key: number; pick: number }[]
  track: BarterTrack
  stocks: ShopStock[]
  recipes: Record<number, Recipe[]>
  image: (icon: string) => string | undefined
}>()
const emit = defineEmits<{
  edit: [tab: TrackingTab]
  cancel: [tab: TrackingTab, id: string]
  recipe: [key: number, id: string]
}>()
const owner = defineModel<string | undefined>('owner', { required: true })
const fixed = defineModel<boolean>('fixed', { required: true })
const others = defineModel<boolean>('others', { required: true })
const expanding = defineModel<boolean>('expanding', { required: true })
const labels = computed(() => TABLES[props.locale])
const copy = computed(
  () =>
    ({
      'zh-TW': {
        edit: '修改追蹤',
        left: '剩餘',
        balance: '數量',
        provided: '提供量',
        boxes: '箱內物品',
        transfer: '需移倉',
        sync: '同步',
        shared: '共通倉庫尚未同步，該欄與數量以「?」表示。',
        pending: '庫存尚未同步，未知數量以「?」表示。',
        open: (n: number) => '待開 ' + n + ' 箱',
      },
      en: {
        edit: 'Edit tracking',
        left: 'Left',
        balance: 'Quantity',
        provided: 'Provided',
        boxes: 'Box contents',
        transfer: 'To transfer',
        sync: 'Sync',
        shared: 'Shared storage has not synced. Unknown counts are shown as “?”.',
        pending: 'Inventory has not synced. Unknown counts are shown as “?”.',
        open: (n: number) => 'Open ' + n + ' boxes',
      },
      ja: {
        edit: '追跡を編集',
        left: '残り',
        balance: '数量',
        provided: '提供量',
        boxes: '箱の中身',
        transfer: '移動が必要',
        sync: '同期',
        shared: '共通倉庫が未同期です。不明な数量は「?」で表示します。',
        pending: '所持品が未同期です。不明な数量は「?」で表示します。',
        open: (n: number) => n + ' 箱を開封',
      },
    })[props.locale],
)
const [DefineCancel, Cancel] = createReusableTemplate<{ tab: TrackingTab; item: string; name: string }>({
  inheritAttrs: false,
})
const toolbar = ref<HTMLElement>(),
  root = ref<HTMLElement>(),
  search = ref<InstanceType<typeof SearchField>>(),
  list = ref<HTMLElement>()
const { width } = useElementSize(root)
const { width: toolWidth, height } = useElementSize(toolbar)
const wide = computed(() => height.value > 0 && (width.value * 32) / height.value >= 742)
const available = computed(() => (height.value ? (toolWidth.value * 32) / height.value : 0))
const compactTabs = computed(() => !wide.value && available.value < 415)
const tabsId = useId(),
  compactTabsId = useId(),
  toolsId = useId()
const source = ref<TrackingTab>('shops')
const tab = ref<TrackingTab | 'needs'>('needs')
const selected = computed(() => (wide.value ? source.value : tab.value))
function selectTab(value: unknown) {
  if (value === 'items' || value === 'shops') source.value = tab.value = value
  else if (value === 'needs') tab.value = value
}
const canExpand = computed(() => Object.keys(props.recipes).length > 0)
const mode = computed(() => (expanding.value && canExpand.value ? 'base' : 'direct'))
const query = ref('')
const ready = ref(false)
const opened = ref<string[]>([])
const now = useDisplayTime()

const regionOpen = ref<Record<string, boolean>>({})
const shopOpen = ref<Record<number, boolean>>({})
const regions = computed(() => {
  const groups = new Map<string, ShopStock[]>()
  for (const s of props.stocks) {
    const k = s.shop.regionKey
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(s)
  }
  return groups
})
const items = computed(() => Object.entries(props.track.custom).filter(([, n]) => n > 0))
const tabs = computed(() => [
  ...(wide.value ? [] : [{ value: 'needs', title: labels.value['barter.missingMaterials'] }]),
  {
    value: 'shops',
    title: labels.value['barter.products'],
    count: props.stocks.reduce((n, s) => n + s.rows.length, 0),
  },
  { value: 'items', title: labels.value['barter.items'], count: items.value.length },
])
const rows = computed(() => props.result[mode.value])
const sharedPending = computed(() => rows.value.some((r) => r.kind !== 'money' && r.shared === null))
const pending = computed(() => rows.value.some((r) => r.available === null))
const q = computed(() => normalized(query.value))
const displayed = computed(() =>
  rows.value.filter((r) => ready.value || r.missing !== 0 || r.move || r.open || r.estimated),
)
const visible = computed(() =>
  displayed.value.filter(
    (r) => !q.value || normalized(r.name).includes(q.value) || matchContents(r.id, q.value, props.catalog).length,
  ),
)
const note = computed(
  () => labels.value[others.value ? 'barter.othersNote' : fixed.value ? 'barter.boxesNote' : 'barter.heldNote'],
)
const columns = [
  { field: 'bag', icon: 'bag', label: 'common.bag' },
  { field: 'personal', icon: 'person', label: 'items.characterStorage' },
  { field: 'shared', icon: 'shared', label: 'items.accountStorage' },
] as const
const switches = [
  { key: 'fixed', label: 'barter.includeFixed', checked: fixed },
  { key: 'others', label: 'barter.includeOthers', checked: others },
  { key: 'ready', label: 'barter.showReady', checked: ready },
] as const
const tags = {
  shop: { label: 'barter.sourceShop', tone: 'bg-transfer/12 text-transfer' },
  custom: { label: 'barter.sourceOwn', tone: 'bg-hit-target/6 text-hit-target' },
  craft: { label: 'barter.sourceCraft', tone: 'bg-accent/12 text-accent' },
} as const
function totals(row: MaterialRow) {
  const amounts = new Map<keyof typeof tags, number>()
  for (const s of row.sources) amounts.set(s.kind, (amounts.get(s.kind) ?? 0) + s.amount)
  return amounts
}
function name(id: string) {
  return props.catalog.entries[id]?.name || id
}
function selectRecipe(key: number, value: unknown) {
  const recipe = typeof value === 'number' && props.recipes[key]?.[value]
  if (recipe) emit('recipe', key, recipeId(recipe))
}
function ingredients(parts: Recipe['ingredients']) {
  return parts.map((i) => name('item:' + i.key) + ' × ' + i.amount).join(' + ')
}
function hints(r: BarterRow) {
  const notes = []
  if (r.limit && r.scope !== 'unknown')
    notes.push({
      id: 'limit',
      icon: r.scope === 'account' ? ('shared' as const) : ('person' as const),
      detail: text(props.locale, r.scope === 'account' ? 'barter.limitPerAccount' : 'barter.limitPerCharacter', {
        n: r.limit,
      }),
    })
  if (r.conditional)
    notes.push({ id: 'condition', icon: 'lastSeen' as const, detail: labels.value['barter.conditionNote'] })
  return notes
}
function detailAvailable(row: MaterialRow) {
  return (others.value && row.others.length > 0) || (fixed.value && row.boxes.length > 0)
}
function transfers(row: MaterialRow) {
  const groups = new Map<string, Source[]>()
  for (const s of row.others) {
    if (!groups.has(s.owner)) groups.set(s.owner, [])
    groups.get(s.owner)!.push(s)
  }
  return [...groups].map(([id, sources]) => ({
    id,
    name: sources[0]!.name,
    counts: amounts(sources).slice(0, 2),
    total: sources.reduce((sum, s) => sum + s.amount, 0),
  }))
}
function amounts(sources: Source[]) {
  return places.map((p) => sources.reduce((sum, s) => sum + (s.place === p ? s.amount : 0), 0))
}
function state(row: MaterialRow) {
  if (row.missing === null) return '?'
  if (row.missing) return '(-' + row.missing + ')'
  if (row.move) return labels.value['barter.needsMove']
  if (row.open) return labels.value['barter.needsOpen']
  return ''
}
watch([mode, owner], () => {
  opened.value = []
})
watch([q, ready, owner, mode], () => {
  if (list.value) list.value.scrollTop = 0
})
watch(
  () => rows.value.filter(detailAvailable).map((r) => r.id),
  (ids) => {
    opened.value = opened.value.filter((id) => ids.includes(id))
  },
)
function clearFilters() {
  search.value?.clear()
  ready.value = false
}
</script>
<template>
  <DefineCancel v-slot="{ tab: kind, item, name: title }">
    <button
      type="button"
      class="ctl-focus ctl-icon grid place-items-center text-muted hover:text-strong cursor-pointer disabled:opacity-50"
      :disabled="readOnly"
      :aria-label="text(locale, 'barter.untrack', { name: title })"
      @click="emit('cancel', kind, item)"
    >
      <UiIcon name="close" />
    </button>
  </DefineCancel>
  <div ref="root" class="h-full flex flex-col min-w-0 bg-panel">
    <TabsRoot :model-value="selected" @update:model-value="selectTab" class="flex flex-col flex-1 min-h-0">
      <Teleport defer :to="header">
        <div ref="toolbar" class="ctl-standard flex items-center min-w-0 w-full gap-1">
          <HeaderCharacterSelect v-model="owner" :people="characters" :locale="locale" />
          <div :id="toolsId" class="contents" />
          <Teleport defer :to="'#' + (wide ? tabsId : compactTabsId)" :disabled="!wide && !compactTabs">
            <TabStrip
              :tabs="tabs"
              compact
              :aria-label="labels['barter.source']"
              class="min-w-0 overflow-x-auto scrollbar-none"
              :class="wide || compactTabs ? 'shrink-0' : 'flex-1 -mb-2'"
              :button-class="compactTabs ? 'flex-1 !text-xs !px-1' : 'flex-1'"
              v-slot="{ item: t }"
            >
              {{ t.title }}<span v-if="'count' in t && (wide || available > 415)" class="text-xs">{{ t.count }}</span>
            </TabStrip>
          </Teleport>
          <button
            data-testid="edit-tracking"
            :disabled="readOnly"
            class="ctl-primary ml-auto"
            :class="available > 455 ? 'ctl-standard' : 'icon-only ctl-icon'"
            :aria-label="copy.edit"
            @click="emit('edit', source)"
          >
            <UiIcon name="edit" :size="18" />
            <span v-if="available > 455">{{ copy.edit }}</span>
          </button>
        </div>
      </Teleport>
      <div :id="compactTabsId" class="contents" />
      <div class="grid min-h-0 flex-1" :class="{ split: wide }">
        <div class="flex flex-col min-w-0 min-h-0" v-show="selected !== 'needs'">
          <div :id="tabsId" class="contents" />
          <TabsContent value="shops" class="ui-scroll flex-1">
            <p v-if="!stocks.length" class="ui-empty-list">
              {{ labels[result.shopsPending ? 'barter.noStock' : 'barter.noShop'] }}
            </p>
            <template v-else>
              <div class="product-grid ui-product-head">
                <span>{{ labels['items.name'] }}</span><span>{{ copy.left }}</span
                ><span>{{ labels['barter.targetQty'] }}</span>
              </div>
              <CollapsibleRoot
                v-for="[k, shops] in regions"
                :key="k"
                as="section"
                :open="regionOpen[k] ?? true"
                @update:open="regionOpen[k] = $event"
              >
                <CollapsibleTrigger class="heading group/shop bg-raised" data-testid="region">
                  <RegionHeading :name="shops[0]!.shop.region" :count="shops.length" :locale="locale" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <CollapsibleRoot
                    v-for="{ shop, reset, rows: products } in shops"
                    :key="shop.key"
                    :open="shopOpen[shop.key] ?? true"
                    @update:open="shopOpen[shop.key] = $event"
                  >
                    <CollapsibleTrigger
                      class="heading group/shop bg-accent/10 border-l-3 border-l-accent"
                      data-testid="shop"
                    >
                      <ShopHeading
                        :shop="shop"
                        :remaining="reset ? reset - now : null"
                        :locale="locale"
                        :image="image"
                      />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div
                        v-for="r in products"
                        :key="r.key"
                        class="product-grid ctl-target entry"
                        data-testid="product"
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <InventoryArt
                            :entry="catalog.entries[r.rewardId ?? '']"
                            :image="image"
                            :icon="r.itemIcon"
                            :size="32"
                          />
                          <div class="flex-1 min-w-0">
                            <AutoFitText
                              class="text-sm font-semibold leading-tight"
                              :text="r.item + ' × ' + r.amount"
                            />
                            <AutoFitText
                              :text="r.priceItem + ' × ' + r.price"
                              :extra-width="'calc(1.5em + 0.125rem + ' + hints(r).length * 1.125 + 'rem)'"
                              class="text-muted text-xs leading-4"
                            >
                              <span class="flex items-center gap-0.5">
                                <span class="flex shrink-0 size-[1.5em] [&>*]:!size-full">
                                  <InventoryArt
                                    :entry="
                                      catalog.entries[r.priceKey ? 'item:' + r.priceKey : 'money:' + r.priceMoney]
                                    "
                                    :image="image"
                                    :icon="r.priceIcon"
                                    :size="18"
                                  />
                                </span>
                                <span class="min-w-0">{{ r.priceItem }} × {{ r.price }}</span>
                                <InfoTip
                                  v-for="hint in hints(r)"
                                  :key="hint.id"
                                  :text="hint.detail"
                                  :data-testid="hint.id"
                                  :aria-label="hint.detail"
                                  class="ui-focus size-4 grid place-items-center shrink-0 cursor-help text-accent"
                                >
                                  <UiIcon :name="hint.icon" class="!size-[1.333em]" />
                                </InfoTip>
                              </span>
                            </AutoFitText>
                          </div>
                        </div>
                        <span data-testid="left">{{ r.limit ? (r.left ?? '?') : '—' }}</span>
                        <span>{{ track.targets[r.key]?.times ?? labels['common.all'] }}</span>
                        <Cancel tab="shops" :item="String(r.key)" :name="r.item" />
                      </div>
                    </CollapsibleContent>
                  </CollapsibleRoot>
                </CollapsibleContent>
              </CollapsibleRoot>
            </template>
          </TabsContent>
          <TabsContent value="items" class="ui-scroll flex-1">
            <p v-if="!items.length" class="ui-empty-list">{{ labels['barter.noGoals'] }}</p>
            <template v-else>
              <div class="product-grid ui-product-head">
                <span>{{ labels['items.name'] }}</span><span></span><span>{{ labels['barter.targetQty'] }}</span>
              </div>
              <div v-for="[id, n] in items" :key="id" class="product-grid ctl-target entry" data-testid="goal">
                <div class="flex min-w-0 gap-2 items-center col-span-2">
                  <InventoryArt :entry="catalog.entries[id]" :image="image" :size="32" />
                  <div class="min-w-0 flex-1">
                    <AutoFitText class="font-medium" :text="name(id)" />
                    <p class="text-xs text-muted">
                      {{ text(locale, 'barter.has', { n: index.get(id).total ?? '?' }) }}
                    </p>
                  </div>
                </div>
                <span>{{ n }}</span>
                <Cancel tab="items" :item="id" :name="name(id)" />
              </div>
            </template>
          </TabsContent>
        </div>
        <component
          :is="wide ? 'section' : TabsContent"
          value="needs"
          :aria-label="labels['barter.missingMaterials']"
          class="needs flex flex-col min-h-0 min-w-0 @container/needs"
        >
          <Teleport defer :to="'#' + toolsId" :disabled="!wide">
            <div class="flex items-center min-w-0 gap-2" :class="wide ? 'flex-1' : 'px-2 pt-2'">
              <SearchField
                ref="search"
                v-model="query"
                class="flex-1 px-1.5 gap-1"
                :label="labels['barter.needSearch']"
                :placeholder="labels['items.search']"
                :clear-label="labels['items.clear']"
              >
                <template #count
                  ><small v-if="q && wide" class="text-muted"
                    >{{ visible.length }} / {{ displayed.length }}</small
                  ></template
                >
              </SearchField>
              <ChoiceSegments
                :model-value="mode"
                :disabled="!canExpand"
                class="shrink-0"
                :aria-label="labels['barter.missingMaterials']"
                :item-class="wide ? 'whitespace-nowrap' : 'whitespace-nowrap !text-xs !px-1'"
                :choices="[
                  { value: 'direct', testId: 'direct', text: labels['barter.direct'] },
                  { value: 'base', testId: 'base', text: labels['barter.base'] },
                ]"
                @update:model-value="expanding = $event === 'base'"
              />
            </div>
          </Teleport>
          <div class="grid grid-cols-3 gap-1 px-2 py-1 ctl-row text-3.25 @min-[31rem]/needs:(flex gap-2 px-2.5)">
            <label
              v-for="s in switches"
              :key="s.key"
              class="flex items-center min-w-0 gap-1 cursor-pointer @min-[31rem]/needs:last:ml-auto"
            >
              <OptionSwitch
                v-model="s.checked.value"
                :data-testid="s.key"
                :aria-label="labels[s.label]"
                size="medium"
              />
              <AutoFitText :text="labels[s.label]" class="leading-tight" />
            </label>
          </div>
          <div v-if="pending" role="status" class="flex items-center p-2 gap-2 text-sm bg-raised">
            <span class="flex-1">{{ sharedPending ? copy.shared : copy.pending }}</span><slot
              name="pending"
              :sync-label="copy.sync"
            />
          </div>
          <div ref="list" class="ui-scroll flex-1">
            <div class="cols ui-table-head ctl-row sticky top-0 z-2">
              <span class="text-left"
                >{{ labels['items.name'] }}
                <small class="text-muted">{{
                  q
                    ? visible.length + ' / ' + displayed.length
                    : pending
                      ? labels['barter.pending']
                      : text(locale, 'barter.needCount', { n: rows.filter((r) => r.missing).length })
                }}</small></span
              >
              <span class="sources">{{ labels['barter.source'] }}</span>
              <InfoTip
                v-for="col in [...columns, { icon: null, label: null, field: 'balance' }]"
                :key="col.field"
                :text="col.label ? labels[col.label] : note"
                class="ui-focus cursor-help flex items-center justify-center"
                :aria-label="col.label ? labels[col.label] : copy.balance"
              >
                <template v-if="col.label">
                  <span class="storage-text">{{ labels[col.label] }}</span>
                  <UiIcon class="storage-icon" :name="col.icon" :size="16" />
                </template>
                <template v-else>{{ copy.balance }}</template>
              </InfoTip>
            </div>
            <AccordionRoot v-model="opened" type="multiple">
              <AccordionItem
                v-for="r in visible"
                :key="r.id"
                :value="r.id"
                :disabled="!detailAvailable(r)"
                as="article"
                class="border-b border-line-strong/50"
              >
                <AccordionHeader class="font-normal">
                  <AccordionTrigger
                    data-testid="need-row"
                    class="group/need cols ui-focus py-1 text-chip text-3.25 ctl-row enabled:hover:bg-hover enabled:cursor-pointer aria-expanded:bg-inventory-open"
                  >
                    <span class="flex min-w-0 gap-1.5 items-center text-left">
                      <InventoryArt :entry="catalog.entries[r.id]" :image="image" :icon="r.icon" :size="22" />
                      <span class="min-w-0 flex-1"
                        ><AutoFitText :text="r.name"><MatchText :text="r.name" :query="query" /></AutoFitText>
                        <span v-if="r.made" class="ui-badge bg-accent/12 text-accent">{{
                          labels['barter.craft']
                        }}</span>
                        <span v-if="r.estimated" class="ui-badge bg-accent/12 text-accent">{{
                          labels['barter.estimate']
                        }}</span>
                      </span>
                    </span>
                    <span class="sources flex flex-wrap gap-1"
                      ><span v-for="[kind, n] in totals(r)" :key="kind" class="ui-badge" :class="tags[kind].tone"
                        >{{ labels[tags[kind].label] }} {{ n }}</span
                      ></span
                    >
                    <span
                      v-for="c in columns"
                      :key="c.field"
                      data-testid="held"
                      :class="{ 'text-muted': r[c.field] === 0 }"
                      >{{ r.kind === 'money' ? '—' : (r[c.field] ?? '?') }}</span
                    >
                    <span data-testid="balance" class="flex justify-center flex-wrap items-center gap-x-1"
                      ><span
                        ><b :class="r.available !== r.actual ? 'text-stock-trial' : 'text-strong'">{{
                          r.available ?? '?'
                        }}</b>
                        / {{ r.need }}</span
                      >
                      <strong
                        :class="
                          r.missing === 0
                            ? 'text-guaranteed'
                            : 'text-warn group-hover/need:text-[var(--colors-selected-text)] group-aria-expanded/need:text-[var(--colors-selected-text)]'
                        "
                        ><UiIcon v-if="!r.estimated && !state(r)" name="check" :size="15" /><template v-else>{{
                          state(r)
                        }}</template></strong
                      ></span
                    >
                    <UiIcon v-if="detailAvailable(r)" name="chevron" class="arrow" :size="14" />
                  </AccordionTrigger>
                </AccordionHeader>
                <AccordionContent
                  v-if="detailAvailable(r)"
                  class="text-xs bg-raised text-chip py-1"
                  data-testid="details"
                >
                  <section v-if="others && r.others.length">
                    <div class="cols text-muted py-1">
                      <b class="label">{{ copy.transfer }}</b><span class="provided">{{ copy.provided }}</span>
                    </div>
                    <div v-for="other in transfers(r)" :key="other.id" class="cols py-1">
                      <span class="label" data-testid="other-name"
                        ><UiIcon name="person" :size="16" />{{ other.name }}</span
                      >
                      <span v-for="(n, i) in other.counts" :key="i">{{ n }}</span><span>—</span>
                      <b class="text-transfer" data-testid="other-provided">{{ other.total }}</b>
                    </div>
                  </section>
                  <section v-if="fixed && r.boxes.length">
                    <div class="cols text-muted py-1">
                      <b class="label">{{ copy.boxes }}</b><span class="provided">{{ copy.provided }}</span>
                    </div>
                    <div
                      v-for="b in r.boxes"
                      :key="[b.id, b.owner, b.choice, b.count].join('/')"
                      class="cols py-1"
                      data-testid="box"
                    >
                      <span class="label"
                        ><span class="flex min-w-0 flex-1 items-center gap-1"
                          ><InventoryArt :entry="catalog.entries[b.id]" :image="image" :size="18" /><AutoFitText
                            class="flex-1"
                            :text="b.label" /></span
                        ><span v-if="b.other" class="text-muted">{{ b.name }}</span>
                        <span v-if="b.choice" class="text-hit-target">{{ labels['barter.choice'] }}</span>
                        <span v-else-if="b.open" class="text-muted">{{ copy.open(b.open) }}</span>
                      </span>
                      <span v-for="(n, i) in amounts(b.sources)" :key="i" data-testid="box-count">{{ n }}</span>
                      <b :class="b.choice ? 'text-hit-target' : 'text-guaranteed'" data-testid="provided">{{
                        b.amount * b.count
                      }}</b>
                    </div>
                  </section>
                </AccordionContent>
              </AccordionItem>
            </AccordionRoot>
            <div v-if="!visible.length" class="grid justify-items-center py-14 gap-4 text-chip">
              {{
                labels[
                  q
                    ? 'barter.noMatches'
                    : result.shopsPending
                      ? 'barter.noStock'
                      : !rows.length
                        ? 'barter.emptyHint'
                        : 'barter.enough'
                ]
              }}
              <button v-if="q" class="ctl-button ctl-standard" @click="clearFilters()">
                {{ labels['items.clearFilters'] }}
              </button>
            </div>
            <CollapsibleRoot
              v-if="mode === 'base' && !q && (result.recipes.length || choices.length)"
              class="bg-raised px-3 py-2"
            >
              <CollapsibleTrigger class="ui-row ctl-focus text-accent cursor-pointer ctl-row" data-testid="craft"
                ><UiIcon name="chevron" class="arrow" />{{
                  text(locale, 'barter.recipeDetails', { n: result.recipes.length })
                }}</CollapsibleTrigger
              >
              <CollapsibleContent>
                <div v-for="r in result.recipes" :key="r.key" class="ui-row py-1">
                  <InventoryArt :entry="catalog.entries['item:' + r.key]" :image="image" :size="24" /><AutoFitText
                    class="flex-1"
                    :text="ingredients(r.ingredients) + ' → ' + name('item:' + r.key) + ' × ' + r.amount"
                  />
                </div>
                <div v-for="{ key, pick } in choices" :key="key" class="ui-row flex-wrap mt-2">
                  <AutoFitText class="max-w-full" :text="name('item:' + key) + ' ' + labels['barter.recipes']" />
                  <ChoiceSelect
                    :model-value="pick"
                    data-testid="recipe"
                    menu-class="z-40 !max-w-[92vw] !max-h-[70dvh]"
                    :collision-padding="10"
                    :arrow-size="16"
                    :aria-label="name('item:' + key) + labels['barter.recipes']"
                    class="max-w-full px-2"
                    :choices="(recipes[key] ?? []).map((r, value) => ({ value, text: ingredients(r.ingredients) }))"
                    @update:model-value="selectRecipe(key, $event)"
                  >
                    <template #item="{ text }"><AutoFitText :text="text" /></template>
                  </ChoiceSelect>
                </div>
              </CollapsibleContent>
            </CollapsibleRoot>
          </div>
        </component>
      </div>
    </TabsRoot>
  </div>
</template>
<style scoped>
.split {
  grid-template-columns: clamp(22.375rem, 41%, 31rem) minmax(0, 1fr);
}
.split .needs {
  @apply border-l border-line-strong;
}
.needs {
  container-type: inline-size;
}
.icon-only {
  padding: 0;
}
.heading {
  @apply ui-row w-full ctl-row ui-focus cursor-pointer border-b border-b-line px-2 text-chip;
}
[aria-expanded='false'] > .arrow {
  transform: rotate(-90deg);
}
.product-grid {
  @apply grid items-center text-center px-2 wrap-anywhere;
  grid-template-columns: minmax(0, 1fr) 3rem 4rem 2rem;
}
.product-grid > :first-child {
  text-align: left;
}
.entry {
  @apply text-sm;
  box-shadow: inset 0 -1px var(--colors-line);
}
.cols {
  @apply grid w-full items-center text-center px-2 wrap-anywhere;
  grid-template-columns: minmax(0, 1fr) 18% [bag] repeat(3, 10%) [provided] 25% 1rem;
}
.label {
  @apply flex gap-x-1.5 items-center text-left flex-wrap;
  grid-column: 1 / bag;
}
.provided {
  grid-column: provided;
}
.storage-icon {
  display: none;
}
@container (width < 37rem) {
  .cols {
    grid-template-columns: minmax(0, 1fr) [bag] repeat(3, 10%) [provided] minmax(5.5rem, 29%) 1rem;
  }
  .sources {
    display: none;
  }
}
@container (width < 33rem) {
  .storage-text {
    display: none;
  }
  .storage-icon {
    display: block;
  }
}
@container (width < 27rem) {
  .cols,
  .needs > .ui-row {
    font-size: 0.75rem;
    padding-inline: 0.375rem;
  }
}
</style>
