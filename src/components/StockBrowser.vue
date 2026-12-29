<script setup lang="ts">
import HeaderCharacterSelect from './HeaderCharacterSelect.vue'
import AutoFitText from './AutoFitText.vue'
import InfoTip from './InfoTip.vue'
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { useElementSize, useIntervalFn, useResizeObserver } from '@vueuse/core'
import {
  AvatarRoot,
  AvatarImage,
  AvatarFallback,
  ScrollAreaRoot,
  ScrollAreaViewport,
  ScrollAreaVirtualizer,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  CollapsibleRoot,
  CollapsibleContent,
  CollapsibleTrigger,
  Toggle,
  ToolbarRoot,
  ToolbarButton,
  PopoverRoot,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
  ListboxRoot,
  ListboxContent,
  ListboxItem,
  ToastRoot,
  ToastTitle,
  ToastDescription,
  ToastClose,
  ToastAction,
} from 'reka-ui'
import ItemTile from './ItemTile.vue'
import MatchText from './MatchText.vue'
import UiIcon from './UiIcon.vue'
import DyeUnknownMark from './DyeUnknownMark.vue'
import { inventoryRootIcons } from '@/lib/inventoryRootIcons'
import type { CharacterProgress, InventoryCatalog, InventoryEntry } from '@/types'
import { indexStock } from '@/lib/inventory'
import { searchStock, stockColumns, byChoice } from '@/lib/inventorySearch'
import { tileClass } from '@/lib/rarity'
import { TABLES, text, type Lang } from '@/lib/localeText'

const props = defineProps<{
  header: string
  locale: Lang
  characters: CharacterProgress[]
  catalog: InventoryCatalog
  generation: string
  favorites: string[]
  image: (entry: InventoryEntry) => string | undefined
  dyeUnknown: ReadonlySet<string>
  editable: boolean
  save: (id: string, favorite: boolean) => Promise<void>
}>()
const emit = defineEmits<{ iconLoaded: [src: string]; iconBroken: [src: string] }>()
const menu =
  'z-40 bg-panel border border-line-strong rounded-lg p-1.5 text-sm shadow-lg min-w-28 max-w-[92vw] overflow-auto max-h-[70dvh]'
const labels = computed(() => TABLES[props.locale])
const owner = ref('all')
const query = ref('')
const only = ref(false)
const path = ref<string[]>([])
const expanded = ref(false)
const openRow = ref('')
const field = ref<HTMLInputElement>()
const viewport = ref<InstanceType<typeof ScrollAreaViewport>>()
const list = computed(() => viewport.value?.viewportElement)
const headerRow = ref<HTMLElement>()
const targets = useId()
const { width, height } = useElementSize(headerRow)
// The standard controls are 2rem tall, including after the root font size changes.
const available = computed(() => (height.value ? (width.value * 32) / height.value : 0))
const inline = computed(() => available.value >= 865)
const summary = computed(() => available.value >= 570)
const owners = computed(() => [
  { id: 'all', name: text(props.locale, 'items.allChars', { n: props.characters.length }) },
  ...props.characters,
])
const stock = computed(() => indexStock(props.characters, owner.value === 'all' ? null : owner.value, props.catalog))
// Per-piece effects belong to the owner, even when two characters share a name.
// Shared storage uses the empty owner and has no character row.
const attributes = computed(() => {
  const lines = new Map<string, string[]>()
  if (!openRow.value) return lines
  for (const source of stock.value.get(openRow.value).sources) {
    for (const piece of source.lots) {
      const line = [
        piece.enhance ? '+' + piece.enhance : '',
        piece.equipped ? labels.value['items.worn'] : '',
        ...piece.effects.map((effect) => effect.text),
      ]
        .filter(Boolean)
        .join(labels.value['common.sep'])
      if (!line) continue
      const list = lines.get(source.owner)
      if (list) list.push(line)
      else lines.set(source.owner, [line])
    }
  }
  return lines
})
const results = computed(() =>
  searchStock(stock.value, props.catalog, {
    query: query.value,
    category: path.value.at(-1),
    favorites: only.value ? props.favorites : undefined,
  }),
)
const count = computed(() => results.value.direct.length + results.value.fromBoxes.length)
// All quantities are non-negative integers with tabular digits. Only the largest
// value per field needs measuring, even if that row is outside the virtual window.
const capacity = computed(() => (available.value >= 1060 ? 3 : available.value >= 690 ? 2 : 1))
const columns = computed(() =>
  stockColumns(results.value, capacity.value).map(({ direct, fromBoxes }) => {
    const rows = direct.concat(fromBoxes)
    const widest = { total: 0, bag: 0, personal: 0, shared: 0 }
    for (const row of rows) {
      widest.total = Math.max(widest.total, row.total ?? 0)
      widest.bag = Math.max(widest.bag, row.bag ?? 0)
      widest.personal = Math.max(widest.personal, row.personal ?? 0)
      widest.shared = Math.max(widest.shared, row.shared ?? 0)
      // An unknown aggregate may still have known per-character counts.
      if (row.total === null) {
        for (const d of row.details) {
          widest.total = Math.max(widest.total, d.total ?? 0)
          widest.bag = Math.max(widest.bag, d.bag ?? 0)
          widest.personal = Math.max(widest.personal, d.personal ?? 0)
        }
      }
    }
    return { rows, widest, boxStart: direct.length, boxCount: fromBoxes.length }
  }),
)
const measures = ref<HTMLElement[]>([])
useResizeObserver(measures, (entries) => {
  for (const { target, contentRect } of entries) {
    const probe = target as HTMLElement
    probe.parentElement?.style.setProperty('--stock-' + probe.dataset.field, Math.ceil(contentRect.width) + 'px')
  }
})
const filtering = computed(() => path.value.length > 0 || only.value || !!query.value)
// An incomplete snapshot can have no lots at all. Only a complete index can establish emptiness.
const sharedPending = computed(
  () =>
    stock.value.rows.some((row) => row.shared === null) ||
    (!stock.value.known &&
      !stock.value.rows.length &&
      props.characters.some(
        (c) =>
          c.id === stock.value.sharedOwner &&
          c.records?.inventory?.slices.some((s) => s.kind === 'item' && s.place === 'accountChest' && !s.complete),
      )),
)
const pending = computed(() => props.characters.length > 0 && (!stock.value.known || sharedPending.value))
const countLabel = computed(() => {
  if (pending.value && !count.value) return ''
  if (props.locale === 'en' && count.value === 1) return '1 item'
  return text(props.locale, 'items.count', { n: count.value })
})
const messages = {
  'zh-TW': {
    shared: '共通倉庫尚未同步，該欄與合計以「?」表示。',
    pending: '庫存尚未同步。',
    addFailure: '加入最愛失敗',
    removeFailure: '移除最愛失敗',
    unchanged: (name: string) => '連線中斷，' + name + '的最愛狀態未變。',
    retry: '重試',
    alternative: '再按物品星號重試',
  },
  en: {
    shared: 'Shared storage has not synced. Its count and the total are shown as “?”.',
    pending: 'Inventory has not synced.',
    addFailure: 'Could not add favorite',
    removeFailure: 'Could not remove favorite',
    unchanged: (name: string) => 'Connection lost. The favorite status of ' + name + ' has not changed.',
    retry: 'Retry',
    alternative: 'Select the item’s star again to retry.',
  },
  ja: {
    shared: '共用倉庫は未同期です。共用倉庫の個数と合計は「?」で表示されます。',
    pending: '所持品は未同期です。',
    addFailure: 'お気に入りに追加できませんでした',
    removeFailure: 'お気に入りから削除できませんでした',
    unchanged: (name: string) => '接続が切れました。' + name + 'のお気に入りの状態は変わっていません。',
    retry: '再試行',
    alternative: 'アイテムの星をもう一度押すと再試行できます。',
  },
}
const copy = computed(() => messages[props.locale])
const format = (n: number | null) => n?.toLocaleString(props.locale, { maximumFractionDigits: 2 }) ?? '?'
const now = ref(Date.now())
useIntervalFn(() => (now.value = Date.now()), 1000)
const stale = (time: number) => time > 0 && Math.floor(now.value / 1000) - time > 86400
const places = [
  { field: 'bag', label: 'common.bag', icon: 'bag' },
  { field: 'personal', label: 'items.characterStorage', icon: 'person' },
  { field: 'shared', label: 'items.accountStorage', icon: 'shared' },
] as const
function clearQuery() {
  query.value = ''
  field.value?.focus()
}
function reset() {
  path.value = []
  only.value = false
  clearQuery()
}
watch([owner, query, path, only], () => {
  if (list.value) list.value.scrollTop = 0
})
watch(owner, () => (openRow.value = ''))
async function reveal(id: string, open: boolean) {
  openRow.value = open ? id : ''
  if (!open) return
  await nextTick()
  list.value?.querySelector('article[data-state=open]')?.closest('article')?.scrollIntoView({ block: 'nearest' })
}

const categories = computed(() => {
  const held = new Set(stock.value.rows.flatMap((row) => props.catalog.entries[row.id]?.categories ?? []))
  return props.catalog.categories.filter((c) => !c.hideWhenEmpty || held.has(c.id) || path.value.includes(c.id))
})
const nameOf = (id: string) => categories.value.find((c) => c.id === id)?.name ?? labels.value['common.all']
const children = (id: string) => categories.value.filter((c) => c.parent === id)
const trail = computed(() => path.value.map(nameOf).join(' › '))
const main = computed(() => (path.value[0] && children(path.value[0]).length ? path.value[0] : ''))
const all = computed(() => ({ id: 'All', name: labels.value['common.all'] }))
const buttons = computed(() => (main.value ? [all.value, ...children(main.value)] : children('')))
const selected = computed(() => path.value[main.value ? 1 : 0] ?? 'All')
const toolbar = ref<HTMLElement>()
const menus = ref<{ highlightItem: (id: string) => void }[]>([])
const levels = ref<string[]>([])
const parent = computed(() => levels.value.at(-1) ?? '')
const current = computed(() =>
  path.value.includes(parent.value) ? (path.value[path.value.indexOf(parent.value) + 1] ?? 'All') : 'All',
)
const options = computed(() => [all.value, ...children(parent.value)])
watch(inline, () => (levels.value = []))
async function switchLevel(id: string) {
  const back = !!main.value
  const landing = back ? main.value : 'All'
  path.value = back ? [] : [id]
  await nextTick()
  const row = toolbar.value
  if (row) {
    row.scrollLeft = 0
    Array.from(row.querySelectorAll('button'))
      .find((b) => b.dataset.kind === landing)
      ?.focus()
  }
}
function activate(id: string) {
  if (!main.value && children(id).length) return switchLevel(id)
  path.value = [...(main.value ? [main.value] : []), ...(id === 'All' ? [] : [id])]
}
async function highlight(id?: string) {
  await nextTick()
  menus.value[0]?.highlightItem(id ?? current.value)
}
function back() {
  if (levels.value.length > 1) highlight(levels.value.pop())
}
function pick(id: string) {
  if (id !== 'All' && children(id).length) {
    levels.value.push(id)
    highlight()
  } else {
    path.value = [main.value, ...levels.value, ...(id === 'All' ? [] : [id])]
    levels.value = []
  }
}

type Failure = { id: string; name: string; favorite: boolean; button: HTMLElement }
const failure = shallowRef<Failure>()
const saving = ref(new Set<string>())
const onlyButton = ref<{ $el: HTMLElement }>()
watch(
  () => props.generation,
  () => {
    saving.value.clear()
    failure.value = undefined
    openRow.value = ''
    owner.value = 'all'
    expanded.value = false
    levels.value = []
    path.value = []
    only.value = false
    query.value = ''
  },
)
async function favorite(change: Failure) {
  const { id, button, favorite } = change
  const generation = props.generation
  if (!props.editable || saving.value.has(id)) return
  if (failure.value?.id === id) failure.value = undefined
  button.focus({ preventScroll: true })
  saving.value.add(id)
  try {
    await props.save(id, favorite)
    await nextTick()
    if (generation !== props.generation) return
    if (only.value && !favorite && openRow.value === id) openRow.value = ''
    if (!button.isConnected && document.activeElement === document.body)
      onlyButton.value?.$el.focus({ preventScroll: true })
  } catch {
    if (generation === props.generation) failure.value = change
  } finally {
    if (generation === props.generation) saving.value.delete(id)
  }
}
</script>

<template>
  <CollapsibleRoot :open="inline || expanded" class="flex flex-col h-full min-h-0" @update:open="expanded = $event">
    <Teleport defer :to="header">
      <div ref="headerRow" class="flex items-center w-full gap-1 min-w-0">
        <HeaderCharacterSelect v-model="owner" :people="owners" :locale="locale" />
        <div :id="targets + '-bar'" class="contents"></div>
        <div :id="targets + '-count'" class="contents"></div>
        <div class="ctl-field ctl-standard bg-bg grow shrink-0 basis-22 gap-1 px-1" @click.self="field?.focus()">
          <UiIcon v-if="available >= 260" name="search" :size="16" class="text-muted shrink-0 pointer-events-none" />
          <input
            ref="field"
            v-model="query"
            type="search"
            class="flex-1 w-0 outline-none"
            :aria-label="labels['items.search']"
            :placeholder="available >= 650 ? labels['items.find'] : labels['items.search']"
            autocomplete="off"
          />
          <button
            v-if="query"
            data-testid="stock-clear-query"
            :aria-label="labels['items.clear']"
            class="ctl-focus ctl-icon-compact grid place-items-center hover:bg-hover rounded cursor-pointer"
            @mousedown.prevent
            @click="clearQuery"
          >
            <UiIcon name="close" :size="16" />
          </button>
        </div>
        <CollapsibleTrigger
          v-if="!inline"
          data-testid="stock-filter"
          class="ctl-action ctl-icon stock-toggle"
          :data-active="!!path.length"
          :aria-label="labels['items.category'] + ' ' + trail"
        >
          <svg
            class="size-5"
            viewBox="0 0 24 24"
            aria-hidden="true"
            :fill="path.length ? 'currentColor' : 'none'"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linejoin="round"
          >
            <path d="M3 4h18v2.3l-7 8V20l-4 1v-6.7l-7-8z" />
          </svg>
        </CollapsibleTrigger>
        <Toggle
          ref="onlyButton"
          v-model="only"
          data-testid="stock-only"
          class="ctl-action ctl-icon stock-toggle"
          :data-active="only"
          :aria-label="labels['items.favorites']"
          :title="labels['items.favorites']"
        >
          <UiIcon name="star" :class="{ 'fill-current': only }" />
        </Toggle>
      </div>
    </Teleport>
    <Teleport defer :to="'#' + targets + '-bar'" :disabled="!inline">
      <CollapsibleContent as-child>
        <ToolbarRoot loop as-child>
          <div
            ref="toolbar"
            :aria-label="[labels['items.category'], ...path.map(nameOf)].join(' › ')"
            class="flex shrink-0 items-center bg-panel gap-1 whitespace-nowrap overflow-x-auto scrollbar-none"
            :class="inline ? 'border-x border-line-strong px-2 w-122' : 'px-3 py-1.75'"
          >
            <ToolbarButton
              v-if="main"
              class="ctl-focus ctl-standard text-3.25 font-semibold cursor-pointer px-1 focus-visible:-outline-offset-2"
              :aria-label="labels['items.back'] + ' · ' + nameOf(main)"
              @click="switchLevel('')"
              >{{ nameOf(main) }} 》</ToolbarButton
            >
            <PopoverRoot
              v-slot="{ open, close }"
              v-for="k in buttons"
              :key="k.id"
              :open="levels[0] === k.id"
              @update:open="levels = $event ? [k.id] : []"
            >
              <ToolbarButton as-child>
                <component
                  :is="main && children(k.id).length ? PopoverTrigger : 'button'"
                  :data-kind="k.id"
                  class="ctl-standard category"
                  :class="inline ? 'text-3.25 px-2' : 'text-xs bg-raised px-1.5'"
                  :aria-pressed="selected === k.id"
                  :aria-label="selected === k.id && path.length > 2 ? k.name + '，' + nameOf(path.at(-1)!) : undefined"
                  @click="!(main && children(k.id).length) && activate(k.id)"
                  @keydown.down.prevent="main && children(k.id).length && (levels = [k.id])"
                >
                  <UiIcon
                    v-if="!main && available > 950 && inventoryRootIcons.has(k.id)"
                    :name="inventoryRootIcons.get(k.id)!"
                    :size="16"
                  />
                  {{ selected === k.id && k.id !== 'All' ? nameOf(path.at(-1)!) : k.name }}
                  <UiIcon
                    v-if="main && children(k.id).length"
                    name="chevron"
                    :size="16"
                    :class="{ 'rotate-180': levels[0] === k.id }"
                  />
                </component>
              </ToolbarButton>
              <PopoverPortal v-if="main && children(k.id).length">
                <div v-if="open" aria-hidden="true" class="fixed inset-0 z-39 cursor-pointer" @click="close"></div>
                <PopoverContent
                  :side-offset="5"
                  :collision-padding="6"
                  :class="menu"
                  @open-auto-focus.prevent="highlight()"
                >
                  <ListboxRoot
                    ref="menus"
                    :model-value="current"
                    selection-behavior="replace"
                    :aria-label="levels.map(nameOf).join(' › ')"
                  >
                    <ListboxContent @keydown.left.prevent="back">
                      <ListboxItem v-if="levels.length > 1" class="stock-option" value="__back" @select.prevent="back"
                        >‹ {{ nameOf(parent) }}</ListboxItem
                      >
                      <ListboxItem
                        v-for="c in options"
                        :key="c.id"
                        :value="c.id"
                        class="stock-option"
                        @select.prevent="pick(c.id)"
                        @keydown.right.prevent="children(c.id).length && pick(c.id)"
                      >
                        {{ c.name }}<span v-if="children(c.id).length">›</span>
                      </ListboxItem>
                    </ListboxContent>
                  </ListboxRoot>
                </PopoverContent>
              </PopoverPortal>
            </PopoverRoot>
          </div>
        </ToolbarRoot>
      </CollapsibleContent>
    </Teleport>
    <Teleport defer :to="'#' + targets + '-count'" :disabled="!summary">
      <div
        v-if="summary || filtering"
        class="flex items-center gap-2 text-xs text-chip bg-panel whitespace-nowrap px-2 shrink-0"
      >
        <span>{{ countLabel }}</span>
        <span v-if="!summary && !expanded && trail" class="truncate" :title="trail">{{ trail }}</span>
        <button
          v-if="filtering && (count || pending)"
          class="ctl-focus ctl-compact text-accent ml-auto cursor-pointer hover:underline"
          data-testid="stock-reset"
          @click="reset"
        >
          {{ labels['items.clearFilters'] }}
        </button>
      </div>
    </Teleport>
    <div v-if="pending" role="status" class="bg-raised py-2 px-3 text-sm flex items-center gap-2">
      <span class="flex-1">{{ sharedPending ? copy.shared : copy.pending }}</span>
    </div>

    <ScrollAreaRoot as="section" type="auto" class="flex-1 min-h-0">
      <ScrollAreaViewport ref="viewport" data-testid="stock-list" class="size-full scroll-pt-8 overscroll-contain">
        <div
          class="grid gap-x-1.5"
          :class="columns.length === 3 ? 'grid-cols-3' : columns.length === 2 ? 'grid-cols-2' : 'grid-cols-1'"
        >
          <div
            v-for="(column, i) in columns"
            :key="i"
            class="@container relative min-w-0 bg-panel border-line-strong"
            :class="{ 'border-l': i, 'border-r': i < columns.length - 1, single: columns.length === 1 }"
          >
            <span
              v-for="(n, field) in column.widest"
              :key="field"
              ref="measures"
              :data-field="field"
              aria-hidden="true"
              class="absolute top-0 left-0 invisible pointer-events-none w-max min-w-[2ch] text-sm tabular-nums whitespace-nowrap"
            >
              <template v-if="field === 'total'"
                ><b>{{ format(n) }}</b
                ><span class="block text-xs">{{ labels['items.total'] }}</span></template
              >
              <template v-else>{{ format(n) }}</template>
            </span>
            <div class="line ctl-standard bg-raised sticky top-0 z-3 text-xs text-center border-y border-line-strong">
              <span class="text-left"
                >{{ labels['items.name'] }}
                <small v-if="!summary && !filtering && i === 0" class="text-xs text-muted">{{
                  countLabel
                }}</small></span
              >
              <span class="text-accent" :title="labels['items.scopeTotal']">{{ labels['items.total'] }}</span>
              <InfoTip
                v-for="place in places"
                :key="place.field"
                :text="labels[place.label]"
                :data-testid="'stock-' + place.field + '-heading'"
                class="ctl-focus cursor-default flex min-w-0 items-center h-full focus-visible:-outline-offset-2"
                :aria-label="labels[place.label]"
              >
                <AutoFitText class="w-full" :text="labels[place.label]">
                  <template #overflow><UiIcon class="mx-auto" :name="place.icon" :size="16" /></template>
                </AutoFitText>
              </InfoTip>
            </div>
            <ScrollAreaVirtualizer
              :options="column.rows"
              :estimate-size="37"
              :overscan="4"
              v-slot="{ option: row, virtualItem, virtualizer }"
            >
              <div :key="row.id" :ref="(el) => virtualizer.measureElement(el as HTMLElement | null)">
                <div v-if="virtualItem.index === column.boxStart" class="text-info text-xs bg-raised py-1 px-2">
                  {{ text(locale, 'items.boxGroup', { n: column.boxCount }) }}
                </div>
                <CollapsibleRoot
                  as="article"
                  :open="row.id === openRow"
                  @update:open="reveal(row.id, $event)"
                  data-testid="stock-row"
                  class="border-b border-line"
                >
                  <div class="relative">
                    <CollapsibleTrigger
                      class="line group/stock ctl-row ctl-focus focus-visible:-outline-offset-2 w-full text-center text-sm cursor-pointer hover:bg-hover aria-expanded:bg-raised wrap-anywhere"
                      data-testid="stock-expand"
                    >
                      <span class="flex items-center gap-1.5 min-w-0 text-left pl-5.5">
                        <AvatarRoot :as="ItemTile" :size="22" :class="tileClass(row.entry?.rarity)" aria-hidden="true">
                          <AvatarImage
                            v-if="row.entry && image(row.entry)"
                            :src="image(row.entry)!"
                            :alt="row.name"
                            @load="emit('iconLoaded', ($event.target as HTMLImageElement).getAttribute('src')!)"
                            @error="emit('iconBroken', ($event.target as HTMLImageElement).getAttribute('src')!)"
                          />
                          <AvatarFallback as-child><UiIcon name="box" class="!size-75% text-muted" /></AvatarFallback>
                        </AvatarRoot>
                        <span class="flex-1 min-w-0 leading-tight">
                          <AutoFitText class="font-medium" :text="row.name"
                            ><MatchText :text="row.name" :query="query"
                          /></AutoFitText>
                          <template v-if="query.trim() || openRow === row.id">
                            <small
                              class="block text-xs text-info"
                              v-for="group in byChoice(row.contents)"
                              :key="String(group.choice)"
                            >
                              {{ labels[group.choice ? 'items.boxChoice' : 'items.boxFixed'] }}
                              <template v-for="(hit, k) in group.items" :key="hit.id"
                                >{{ k ? '、' : ' ' }}<MatchText :text="hit.name" :query="query" /> ×
                                {{ hit.count }}</template
                              >
                            </small>
                          </template>
                          <small
                            v-if="row.sources.some((s) => s.lots.some((l) => l.equipped))"
                            class="block text-xs text-warn"
                            >{{ labels['items.worn'] }}</small
                          >
                        </span>
                      </span>
                      <b
                        class="text-accent group-hover/stock:text-[var(--colors-selected-text)]"
                        data-testid="stock-total"
                        >{{ format(row.total) }}</b
                      >
                      <span
                        v-for="place in places"
                        :key="place.field"
                        :data-testid="'stock-' + place.field"
                        :class="row[place.field] === 0 ? 'text-muted group-hover/stock:text-strong' : 'text-chip'"
                        >{{ format(row[place.field]) }}</span
                      >
                      <UiIcon
                        class="arrow text-muted"
                        name="chevron"
                        :class="{ 'rotate-180': openRow === row.id }"
                        :size="14"
                      />
                    </CollapsibleTrigger>
                    <!-- The hint shares the icon's grid inset but is a separate button from the row trigger. -->
                    <div
                      v-if="row.entry && dyeUnknown.has(row.entry.icon) && image(row.entry)"
                      class="line absolute inset-0 pointer-events-none"
                    >
                      <span class="relative ml-5.5 size-5.5">
                        <DyeUnknownMark :label="labels['character.dyeUnknown']" />
                      </span>
                    </div>
                    <Toggle
                      data-testid="stock-star"
                      class="star ctl-focus focus-visible:-outline-offset-2 absolute left-0 top-1/2 -translate-y-1/2 ctl-icon-compact text-chip grid place-items-center enabled:cursor-pointer disabled:opacity-50"
                      :disabled="!editable"
                      :aria-disabled="saving.has(row.id)"
                      :model-value="favorites.includes(row.id)"
                      :aria-label="
                        text(locale, favorites.includes(row.id) ? 'items.removeStar' : 'items.addStar', {
                          name: row.name,
                        })
                      "
                      @click="
                        favorite({
                          id: row.id,
                          name: row.name,
                          favorite: !favorites.includes(row.id),
                          button: $event.currentTarget as HTMLElement,
                        })
                      "
                    >
                      <UiIcon name="star" class="fill-panel stroke-2" :size="14" />
                    </Toggle>
                  </div>
                  <CollapsibleContent data-testid="stock-detail" class="text-xs text-chip bg-raised">
                    <div v-if="attributes.has('')" class="flex items-center gap-1 px-3 py-1 text-muted">
                      <span role="img" :aria-label="labels['items.accountStorage']">
                        <UiIcon name="shared" :size="14" />
                      </span>
                      <div class="min-w-0 wrap-anywhere">
                        <div v-for="(line, i) in attributes.get('')" :key="i">{{ line }}</div>
                      </div>
                    </div>
                    <div
                      v-for="d in row.details"
                      :key="d.id"
                      class="line ctl-row border-t border-line-strong text-center"
                    >
                      <span class="flex items-center min-w-0 pl-1">
                        <span class="wrap-anywhere">{{ d.name }}</span>
                        <InfoTip
                          v-if="stale(d.time)"
                          :text="labels['items.updated'] + ' ' + new Date(d.time * 1000).toLocaleString(locale)"
                          data-testid="stock-stale"
                          class="ctl-focus ctl-icon-compact grid place-items-center cursor-help text-warn"
                          :aria-label="text(locale, 'items.updatedFor', { name: d.name })"
                        >
                          <UiIcon name="lastSeen" :size="16" />
                        </InfoTip>
                      </span>
                      <span class="font-medium">{{ format(d.total) }}</span>
                      <span>{{ format(d.bag) }}</span>
                      <span>{{ format(d.personal) }}</span>
                      <span>—</span>
                      <div
                        v-if="attributes.has(d.id)"
                        class="col-span-full text-left pl-1 pb-1 text-muted wrap-anywhere"
                      >
                        <div v-for="(line, i) in attributes.get(d.id)" :key="i">{{ line }}</div>
                      </div>
                    </div>
                  </CollapsibleContent>
                </CollapsibleRoot>
              </div>
            </ScrollAreaVirtualizer>
          </div>
        </div>
        <div v-if="!count && !pending" role="status" class="flex flex-col items-center gap-2 py-8 text-chip">
          {{
            labels[
              !characters.length
                ? 'items.afterLogin'
                : !stock.rows.length
                  ? 'items.empty'
                  : only
                    ? favorites.length
                      ? 'items.noStarMatches'
                      : 'items.noStarsTitle'
                    : 'items.noMatches'
            ]
          }}
          <button v-if="filtering" data-testid="stock-reset" class="ctl-button ctl-standard" @click="reset">
            {{ labels['items.clearFilters'] }}
          </button>
        </div>
      </ScrollAreaViewport>
      <ScrollAreaScrollbar orientation="vertical" class="w-1.5"
        ><ScrollAreaThumb class="rounded-full bg-line-strong"
      /></ScrollAreaScrollbar>
    </ScrollAreaRoot>
  </CollapsibleRoot>
  <ToastRoot
    v-if="failure"
    :key="failure.id"
    data-testid="stock-error"
    class="relative rounded-lg bg-panel border border-line-strong shadow-lg p-3"
    @update:open="!$event && (failure = undefined)"
  >
    <ToastTitle class="flex items-center gap-2 text-bad font-semibold pr-7">
      <svg
        role="img"
        :aria-label="labels['status.error']"
        class="size-5"
        viewBox="0 0 24 24"
        stroke="currentColor"
        fill="none"
        stroke-width="2"
      >
        <path d="M8 2h8l6 6v8l-6 6H8l-6-6V8zM8 8l8 8M16 8l-8 8" />
      </svg>
      {{ failure.favorite ? copy.addFailure : copy.removeFailure }}
    </ToastTitle>
    <ToastClose
      class="ctl-focus ctl-icon-compact absolute top-1 right-1 grid place-items-center rounded cursor-pointer hover:bg-hover"
      :aria-label="labels['common.close']"
      ><UiIcon name="close"
    /></ToastClose>
    <ToastDescription class="my-2 text-sm wrap-anywhere">{{ copy.unchanged(failure.name) }}</ToastDescription>
    <ToastAction
      :alt-text="copy.alternative"
      data-testid="stock-retry"
      class="ctl-button ctl-standard !flex ml-auto"
      :close-on-click="false"
      @click="favorite(failure)"
      >{{ copy.retry }}</ToastAction
    >
  </ToastRoot>
</template>

<style scoped>
input::-webkit-search-cancel-button {
  display: none;
}

.stock-option {
  @apply ctl-option flex items-center justify-between gap-2 text-sm rounded px-2 cursor-pointer data-highlighted:bg-hover focus-visible:(outline-2 -outline-offset-2 outline-[var(--colors-focus)]);
}
.category {
  @apply ctl-focus focus-visible:-outline-offset-2 flex items-center gap-1 flex-none rounded cursor-pointer hover:bg-hover aria-expanded:bg-hover;
}
.stock-option[aria-selected='true'],
.category[aria-pressed='true'],
.stock-toggle[data-active='true'] {
  @apply bg-[var(--colors-selected)] text-[var(--colors-selected-text)] font-semibold;
}
.star[aria-pressed='true'] svg {
  @apply text-accent fill-[var(--colors-primary)];
}
@media (hover: hover) {
  .stock-toggle:enabled:hover,
  .star:enabled:hover {
    @apply bg-hover text-strong;
  }
  .star:enabled:hover svg {
    @apply stroke-[2.5];
  }
}
.line {
  @apply grid items-center gap-y-0.75 px-2 tabular-nums;
  --qty-gap: max(10px, 0.625rem);
  --edge-gap: 0.5rem;
  --edge-offset: calc(var(--edge-gap) - var(--qty-gap));
  column-gap: var(--qty-gap);
  grid-template-columns:
    minmax(5rem, 1fr) minmax(1.5rem, var(--stock-total, 1.5rem)) minmax(1rem, var(--stock-bag, 1rem))
    minmax(1rem, var(--stock-personal, 1rem)) minmax(1rem, var(--stock-shared, 1rem))
    max(0px, calc(var(--arrow-width, 0.75rem) + var(--edge-offset)));
}
/* Only the three gaps between counts need the extra space. */
.line > :first-child {
  margin-inline-end: var(--edge-offset);
}
.line > .arrow {
  margin-inline-start: var(--edge-offset);
}
@container (max-width:29rem) {
  .line {
    @apply px-1.5;
    --edge-gap: 0.375rem;
    --arrow-width: 0.6875rem;
  }
}
@container (max-width:20.875rem) {
  .single .line {
    @apply px-1;
    --arrow-width: 0px;
  }
  .arrow {
    display: none;
  }
}
</style>
