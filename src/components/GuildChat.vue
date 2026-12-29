<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectPortal,
  SelectContent,
  SelectViewport,
  SelectItem,
  SelectItemText,
  SelectItemIndicator,
  FormRoot,
  FieldRoot,
  FieldControl,
  ToastRoot,
  ToastTitle,
  ToastDescription,
  ToastClose,
  ToastViewport,
  useToastManager,
  DatePickerRoot,
  DatePickerTrigger,
  DatePickerContent,
  DatePickerField,
  DatePickerInput,
  DatePickerClose,
  DatePickerCalendar,
  DatePickerHeader,
  DatePickerPrev,
  DatePickerHeading,
  DatePickerNext,
  DatePickerGrid,
  DatePickerGridHead,
  DatePickerGridRow,
  DatePickerHeadCell,
  DatePickerGridBody,
  DatePickerCell,
  DatePickerCellTrigger,
} from 'reka-ui'
import { parseDate, type DateValue } from '@internationalized/date'
import MatchText from './MatchText.vue'
import UiIcon from './UiIcon.vue'
import type { ChatLine, ChatPage, ChatQuery } from '@/types'
import { text, TABLES, type Lang } from '@/lib/localeText'
import { rows, dayRange, nameHue, join } from '@/lib/chat'
import { chatKey } from '@/stores/chat'
import { menu, option } from './activity'
import { guildText } from './guildText'

const props = defineProps<{
  header: string
  locale: Lang
  guilds: { id: string; region: string; name: string }[]
  day: string
  search: string
  query: (q: ChatQuery) => Promise<ChatPage>
  heard: Record<string, ChatLine[]>
  missed: number
}>()
const l = computed(() => TABLES[props.locale])
const copy = computed(() => guildText(props.locale))
const choices = computed(() =>
  props.guilds.map((g) => ({
    ...g,
    key: chatKey(g.region, g.id),
    service: g.region === 'jp' ? l.value['common.regionJp'] : g.region === 'tw' ? l.value['common.regionTw'] : g.region,
  })),
)
const guild = defineModel<string>('selected', { required: true })
const scope = computed(() => choices.value.find((g) => g.key === guild.value)!)
const label = computed(() => scope.value.name + l.value['common.sep'] + scope.value.service)
const heard = computed(() => props.heard[guild.value])
const day = ref(props.day)
const dateDraft = shallowRef<DateValue>()
function openDate(open: boolean) {
  if (open) dateDraft.value = day.value ? parseDate(day.value) : undefined
}
function setDay(value: string) {
  if (value === day.value) return
  day.value = value
  void load()
}
const input = ref<HTMLInputElement>()
const draft = ref(props.search)
const search = ref(props.search)
const pending = computed(() => draft.value.trim() !== search.value)
const filtered = computed(() => !!(day.value || search.value))
const composing = ref(false)
function submit() {
  if (composing.value || !pending.value) return
  search.value = draft.value.trim()
  void load()
}
function guard(event: KeyboardEvent) {
  if (composing.value || event.isComposing || event.keyCode === 229) event.preventDefault()
}
watch(draft, (value) => {
  if (!value && !composing.value && search.value) submit()
})
function clear(all = false) {
  draft.value = ''
  input.value?.focus()
  if (all) {
    search.value = day.value = ''
    void load()
  }
}

const result = shallowRef<ChatPage>()
const shown = computed(() => rows(result.value?.lines ?? []))
const out = ref(search.value)
const busy = ref(false)
const failed = ref(false)
const { toasts, add, close } = useToastManager()
const feed = ref<HTMLElement>()
const log = ref<HTMLElement>()
const retry = ref<HTMLButtonElement>()
const error = computed(() => (result.value ? copy.value.failed : l.value['chat.loadFailed']))
const dayFormat = computed(
  () => new Intl.DateTimeFormat(props.locale, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }),
)
const timeFormat = computed(
  () => new Intl.DateTimeFormat(props.locale, { hour: '2-digit', minute: '2-digit', hour12: false }),
)
let resultDay = day.value
// Track the reader's position before a failure banner changes the log's visible height.
let atBottom = true
function trackBottom() {
  const el = log.value
  atBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 40
}
// The store retains recent lines across visits. Only append batches received since this read started.
function appendLive(page: ChatPage, previous: ChatLine[] | undefined) {
  const batch = heard.value
  if (!batch || batch === previous) return page
  const existing = new Set(previous?.map((line) => line.id))
  const lines = join(
    page.lines,
    batch.filter((line) => !existing.has(line.id)),
  )
  return lines === page.lines ? page : { ...page, lines, total: page.total + lines.length - page.lines.length }
}
let serial = 0
let failedBefore: string | null = null
async function load(before: string | null = null, focus = false) {
  const request = ++serial
  busy.value = true
  failed.value = false
  close()
  const range = dayRange(day.value)
  const { region, id } = scope.value
  const previous = heard.value
  const top = log.value?.scrollTop ?? 0
  // Live lines can arrive below the viewport during pagination. Keep the first visible batch anchored by its text.
  const anchor = before ? log.value?.querySelector('[data-bubble]') : null
  const position = () =>
    anchor && log.value ? anchor.getBoundingClientRect().top - log.value.getBoundingClientRect().top : 0
  const offset = position()
  // Changing guilds clears result before loading, so only a matching successful query can restore its position.
  const keepTop = result.value && out.value === search.value && resultDay === day.value && !atBottom
  try {
    const page = await props.query({
      region,
      guild: id,
      before,
      limit: 200,
      search: search.value || null,
      fromMs: range?.[0] ?? null,
      toMs: range?.[1] ?? null,
    })
    if (request !== serial) return
    if (page.guild !== id) throw new Error('Unexpected guild')
    const lines = join([], page.lines)
    if (before && result.value) {
      const tail = filtered.value ? result.value : appendLive(result.value, previous)
      result.value = { ...page, lines: join(lines, tail.lines), total: Math.max(tail.total, page.total) }
    } else {
      const latest = { ...page, lines }
      result.value = filtered.value ? latest : appendLive(latest, previous)
    }
    out.value = search.value
    resultDay = day.value
  } catch {
    if (request !== serial) return
    // A retry reads only older lines. Keep what arrived while the live watcher was paused.
    if (before && result.value && !filtered.value) result.value = appendLive(result.value, previous)
    failed.value = true
    add({ status: 'error', title: error.value, description: label.value + ' · ' + copy.value.timeout })
    failedBefore = before
  }
  if (request !== serial) return
  busy.value = false
  await nextTick()
  if (request !== serial) return
  if (log.value && !failed.value) {
    if (anchor) log.value.scrollTop += position() - offset
    else log.value.scrollTop = keepTop ? top : log.value.scrollHeight
    trackBottom()
  }
  if (focus) (failed.value ? retry.value : feed.value)?.focus({ preventScroll: true })
}
watch(guild, () => {
  result.value = undefined
  void load()
})
watch(
  () => props.missed,
  () => void load(),
)
watch([guild, heard], async ([key], [was, previous]) => {
  if (key !== was || busy.value || filtered.value || out.value || resultDay || !result.value) return
  const page = appendLive(result.value, previous)
  if (page === result.value) return
  trackBottom()
  result.value = page
  if (!atBottom) return
  await nextTick()
  if (result.value === page && log.value) log.value.scrollTop = log.value.scrollHeight
})
onMounted(() => {
  void load()
})
onBeforeUnmount(() => {
  serial++
})
</script>
<template>
  <Teleport defer :to="header">
    <div class="flex items-center w-full gap-1 min-w-0 @container/chat">
      <SelectRoot v-model="guild">
        <SelectTrigger
          class="ctl-field ctl-standard px-1.5 gap-1 max-w-30% shrink-0 cursor-pointer"
          :aria-label="l['chat.guild'] + ' · ' + label"
        >
          <SelectValue class="min-w-0 truncate text-3.25"
            ><span data-testid="guild">{{ scope.name }}</span
            >{{ l['common.sep'] + scope.service }}</SelectValue
          ><UiIcon name="chevron" :size="14" />
        </SelectTrigger>
        <SelectPortal
          ><SelectContent :class="menu" position="popper" :side-offset="4" :collision-padding="6"
            ><SelectViewport>
              <SelectItem v-for="choice in choices" :key="choice.key" :value="choice.key" :class="option"
                ><SelectItemText>{{ choice.name + l['common.sep'] + choice.service }}</SelectItemText
                ><SelectItemIndicator aria-hidden="true">✓</SelectItemIndicator></SelectItem
              >
            </SelectViewport></SelectContent
          ></SelectPortal
        >
      </SelectRoot>
      <FormRoot role="search" class="min-w-0 flex-1" @submit.prevent="submit">
        <FieldRoot name="query" class="ctl-standard ctl-field w-full">
          <button
            type="submit"
            data-testid="submit"
            :aria-label="copy.search"
            class="ctl-icon-compact ctl-focus shrink-0 grid place-items-center cursor-pointer disabled:(cursor-default text-muted)"
            :disabled="!pending"
          >
            <UiIcon name="search" :size="16" />
          </button>
          <FieldControl as-child
            ><input
              ref="input"
              type="search"
              v-model="draft"
              :aria-label="l['chat.searchPlaceholder']"
              :placeholder="l['chat.searchPlaceholder']"
              autocomplete="off"
              enterkeyhint="search"
              class="flex-1 min-w-0 text-sm outline-none truncate"
              @compositionstart="composing = true"
              @compositionend="composing = false"
              @keydown.enter="guard"
          /></FieldControl>
          <button
            v-if="draft"
            type="button"
            data-testid="clear-query"
            :aria-label="copy.clear"
            class="ctl-icon-compact ctl-focus grid place-items-center shrink-0 cursor-pointer"
            @mousedown.prevent
            @click="clear()"
          >
            <UiIcon name="close" :size="16" />
          </button>
        </FieldRoot>
      </FormRoot>
      <DatePickerRoot
        v-model="dateDraft"
        :locale="locale"
        granularity="day"
        prevent-deselect
        modal
        :close-on-select="false"
        @update:open="openDate"
      >
        <DatePickerTrigger
          data-testid="date"
          class="ctl-standard ctl-field shrink-0 text-3.25 cursor-pointer gap-1 tabular-nums px-2 @max-[32rem]/chat:(px-1 text-xs)"
          :aria-label="copy.date + ' · ' + (day || copy.all)"
        >
          <span class="@max-[32rem]/chat:hidden">{{ day ? day.replaceAll('-', '/') : copy.all }}</span>
          <span class="@min-[32rem]/chat:hidden">{{ day ? day.slice(5).replace('-', '/') : l['chat.date'] }}</span>
          <UiIcon class="@max-[16rem]/chat:hidden" name="chevron" :size="14" />
        </DatePickerTrigger>
        <DatePickerContent
          class="w-[min(18.5rem,calc(100vw-1rem))] max-h-[var(--reka-popover-content-available-height)] z-60 p-2 bg-panel border border-line-strong rounded-lg shadow-xl text-sm tabular-nums overflow-y-auto"
          align="end"
          :side-offset="5"
          :collision-padding="8"
          :aria-label="copy.date"
        >
          <div class="flex items-center gap-1 mb-2 flex-wrap">
            <DatePickerField
              v-slot="{ segments }"
              :aria-label="copy.date"
              class="ctl-standard ctl-field flex-1 justify-center px-1"
            >
              <DatePickerInput
                v-for="(part, index) in segments"
                :key="index"
                :part="part.part"
                class="rounded focus:(bg-raised outline-2 outline-accent)"
                >{{ part.value }}</DatePickerInput
              >
            </DatePickerField>
            <DatePickerClose data-testid="all-dates" class="ctl-button ctl-standard" @click="setDay('')">{{
              copy.all
            }}</DatePickerClose>
          </div>
          <DatePickerCalendar v-slot="{ weekDays, grid }" :aria-label="copy.date">
            <DatePickerHeader class="flex justify-between items-center">
              <DatePickerPrev class="ctl-action ctl-icon" :aria-label="copy.prev"
                ><UiIcon name="chevron" class="rotate-90"
              /></DatePickerPrev>
              <DatePickerHeading class="font-semibold" />
              <DatePickerNext class="ctl-action ctl-icon" :aria-label="copy.next"
                ><UiIcon name="chevron" class="-rotate-90"
              /></DatePickerNext>
            </DatePickerHeader>
            <DatePickerGrid v-for="month in grid" :key="month.value.toString()" class="w-full table-fixed text-center">
              <DatePickerGridHead
                ><DatePickerGridRow>
                  <DatePickerHeadCell v-for="(weekday, i) in weekDays" :key="i" class="text-muted text-xs py-1">{{
                    weekday
                  }}</DatePickerHeadCell>
                </DatePickerGridRow></DatePickerGridHead
              >
              <DatePickerGridBody
                ><DatePickerGridRow v-for="week in month.rows" :key="week[0]!.toString()">
                  <DatePickerCell v-for="date in week" :key="date.toString()" :date="date"
                    ><DatePickerCellTrigger
                      :day="date"
                      :month="month.value"
                      :data-testid="date.toString()"
                      class="ctl-standard ctl-focus grid place-items-center rounded cursor-pointer hover:bg-hover data-[outside-view]:text-muted data-[selected]:(bg-[var(--colors-selected)] text-[var(--colors-selected-text)] font-semibold)"
                  /></DatePickerCell> </DatePickerGridRow
              ></DatePickerGridBody>
            </DatePickerGrid>
          </DatePickerCalendar>
          <div class="flex justify-end gap-2 mt-2">
            <DatePickerClose class="ctl-button ctl-standard">{{ l['common.cancel'] }}</DatePickerClose>
            <DatePickerClose
              class="ctl-primary ctl-standard"
              data-testid="apply-date"
              :disabled="!dateDraft"
              @click="dateDraft && setDay(dateDraft.toString())"
              >{{ l['barter.apply'] }}</DatePickerClose
            >
          </div>
        </DatePickerContent>
      </DatePickerRoot>
    </div>
  </Teleport>
  <section
    ref="feed"
    data-testid="feed"
    :aria-label="copy.history"
    :aria-busy="busy"
    tabindex="-1"
    class="flex flex-col min-w-0 h-full bg-panel"
  >
    <div
      v-if="result"
      role="status"
      class="flex items-center flex-wrap ctl-row gap-x-2 px-3 text-xs border-b border-line-strong"
    >
      <strong class="max-w-1/2 truncate" :title="out">{{ out ? '「' + out + '」' : copy.messages }}</strong>
      <span>{{ copy.count(result.lines.length) }}</span>
      <span v-if="pending" class="text-warn">{{ copy.unsent }}</span>
      <span v-if="failed || busy" class="text-warn">{{ copy.previous }}</span>
      <span class="text-muted">{{ text(locale, 'chat.savedCount', { n: result.total }) }}</span>
      <button
        v-if="filtered && !failed && !busy && shown.length"
        class="ctl-focus ctl-standard text-accent ml-auto cursor-pointer"
        data-testid="clear-filters"
        @click="clear(true)"
      >
        {{ l['items.clearFilters'] }}
      </button>
    </div>
    <div class="flex flex-col flex-1 min-h-0 relative">
      <div
        v-if="failed"
        class="flex items-center justify-center gap-2 p-3 flex-wrap"
        :class="result ? 'bg-raised' : 'flex-1'"
      >
        <p class="text-sm text-bad">{{ error }}</p>
        <button ref="retry" data-testid="retry" class="ctl-button ctl-standard" @click="load(failedBefore, true)">
          {{ copy.retry }}
        </button>
      </div>
      <div
        v-else-if="result && !shown.length && !busy"
        class="flex flex-1 flex-col items-center justify-center gap-2 p-3 text-sm"
      >
        <p>{{ filtered ? l['chat.noMatches'] : l['chat.empty'] }}</p>
        <button v-if="filtered" data-testid="clear-filters" class="ctl-button ctl-standard" @click="clear(true)">
          {{ l['items.clearFilters'] }}
        </button>
      </div>
      <div
        v-if="result && shown.length"
        ref="log"
        class="ui-scroll flex-1 px-3 py-1"
        :inert="busy"
        @scroll="trackBottom"
      >
        <button
          v-if="result.more"
          :disabled="failed"
          class="ctl-button ctl-standard"
          @click="load(result.lines[0]!.id)"
        >
          {{ l['chat.loadEarlier'] }}
        </button>
        <template v-for="row in shown" :key="row.kind === 'day' ? row.key : row.line.id">
          <div
            v-if="row.kind === 'day'"
            data-day
            class="flex justify-center gap-3 items-center text-xs mt-3 text-muted"
          >
            <span class="border-b border-line flex-1" /><time :datetime="row.key">{{ dayFormat.format(row.ms) }}</time
            ><span class="border-b border-line flex-1" />
          </div>
          <div v-else :data-testid="'message-' + row.line.id">
            <p
              v-if="row.head"
              data-sender
              :data-id="row.line.sender"
              :style="{ '--hue': nameHue(row.line.sender) }"
              class="text-3.25 font-semibold mt-3 mb-1 wrap-anywhere"
            >
              <MatchText :query="out" :text="row.line.sender" />
            </p>
            <div class="flex items-end gap-2 my-1 min-w-0">
              <span
                data-bubble
                class="max-w-[min(78%,43rem)] min-w-0 bg-raised rounded-2.75 rounded-tl-0.5 px-3 py-1.25 text-sm leading-5.75 whitespace-pre-wrap wrap-anywhere"
                ><MatchText :query="out" :text="row.line.text"
              /></span>
              <time
                class="text-xs tabular-nums text-muted shrink-0"
                :datetime="new Date(row.line.timeMs).toISOString()"
                >{{ timeFormat.format(row.line.timeMs) }}</time
              >
            </div>
          </div>
        </template>
      </div>
      <div v-if="busy" role="status" class="absolute inset-0 flex justify-center items-center">
        <div v-if="result" data-testid="refresh-mask" class="absolute inset-0 bg-[var(--colors-mask)] opacity-70" />
        <span
          aria-hidden="true"
          class="relative size-6 rounded-full border-2 border-[var(--colors-refresh)] !border-t-transparent motion-safe:animate-spin motion-reduce:hidden"
        />
        <span class="relative text-[var(--colors-refresh)] motion-safe:sr-only">{{
          result ? copy.updating : copy.loading
        }}</span>
      </div>
    </div>
  </section>
  <ToastViewport
    :label="l['common.notifications']"
    class="fixed bottom-9 right-3 sm:(top-16 bottom-auto) short:(top-auto bottom-9) z-60 flex flex-col gap-2 w-80 max-w-[calc(100vw-1.5rem)]"
  />
  <ToastRoot
    v-for="toast in toasts"
    :key="toast.id"
    :toast="toast"
    data-testid="chat-error"
    class="relative ui-panel p-3 pr-10 shadow-lg"
  >
    <ToastTitle class="flex items-center gap-2 text-bad font-semibold text-sm">
      <svg
        role="img"
        :aria-label="l['status.error']"
        class="size-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
      >
        <path d="M8 2h8l6 6v8l-6 6H8l-6-6V8zM8 8l8 8M16 8l-8 8" />
      </svg>
      {{ toast.title }}
    </ToastTitle>
    <ToastDescription class="ml-7 text-xs text-chip mt-1 wrap-anywhere">{{ toast.description }}</ToastDescription>
    <ToastClose
      data-testid="close-chat-toast"
      class="ctl-focus ctl-icon-compact absolute top-1 right-1 grid place-items-center text-muted cursor-pointer"
      :aria-label="l['common.close']"
      ><UiIcon name="close"
    /></ToastClose>
  </ToastRoot>
</template>
<style scoped>
[data-sender] {
  color: hsl(var(--hue) 56% 29%);
}
[data-theme='dark'] [data-sender] {
  color: hsl(var(--hue) 64% 74%);
}
[data-sender] :deep(mark) {
  color: inherit;
  background: transparent;
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
