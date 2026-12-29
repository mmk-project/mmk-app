<script setup lang="ts">
import type { CombatantId } from '@/types'
import { computed, ref, useTemplateRef, type ObjectDirective } from 'vue'
import { createReusableTemplate } from '@vueuse/core'
import {
  AvatarRoot,
  AvatarImage,
  AvatarFallback,
  CheckboxGroupRoot,
  CheckboxRoot,
  CheckboxIndicator,
  CollapsibleRoot,
  CollapsibleTrigger,
  CollapsibleContent,
  Toggle,
  ToggleGroupRoot,
  ToggleGroupItem,
  SelectRoot,
  SelectTrigger,
  SelectContent,
  SelectViewport,
  SelectItem,
  SelectItemText,
  SelectValue,
  SelectPortal,
  SelectItemIndicator,
} from 'reka-ui'
import MatchText from './MatchText.vue'
import UiIcon from './UiIcon.vue'
import Icon from './Icon.vue'
import {
  analysisRows,
  sideText,
  TEAM_LINES,
  total,
  selectedSeconds,
  type Fight,
  type Span,
  type Who,
} from '@/lib/analysis'
import { compareCombatantIds } from '@/lib/party'
import { compact, fmt, pct } from '@/lib/format'
import { t, lang } from '@/lib/i18n'
import { seriesInk, type CombatArt } from './combat'

const props = defineProps<{ fight: Fight; groups: Who[]; span: Span; art: CombatArt; live: boolean }>()
const focus = defineModel<CombatantId | null>('focus', { required: true })
const compared = defineModel<CombatantId[]>('compared', { required: true })
const emit = defineEmits<{ mark: [id: CombatantId] }>()
const exact = ref(false)
const exactLabel = computed(() => ({ 'zh-TW': '精確', ja: '詳細', en: 'Exact' })[lang.value])
const format = (value: number) => (exact.value ? fmt(value) : compact(value))
const query = ref('')
const job = ref('*')
const kind = ref('all')
const search = useTemplateRef('search')

// Reserve the remaining width for the name. Refit on a resize or new character,
// without letting a smaller font change the row's line box.
const observers = new WeakMap<HTMLElement, ResizeObserver>()
function fitName(el: HTMLElement) {
  const name = el.title
  el.textContent = name
  el.style.fontSize = ''
  if (!el.clientWidth || el.scrollWidth <= el.clientWidth) return
  let size = parseFloat(getComputedStyle(el).fontSize)
  while (size > 10 && el.scrollWidth > el.clientWidth) {
    size = Math.max(10, size - 1)
    el.style.fontSize = size + 'px'
  }
  if (el.scrollWidth <= el.clientWidth) return
  const chars = Array.from(name)
  for (let n = chars.length - 1; n >= 2; n--) {
    el.textContent = chars.slice(0, Math.ceil(n / 2)).join('') + '…' + chars.slice(-Math.floor(n / 2)).join('')
    if (el.scrollWidth <= el.clientWidth) break
  }
}
const vLiveName: ObjectDirective<HTMLElement, boolean> = {
  mounted(el) {
    const observer = new ResizeObserver(() => fitName(el))
    observers.set(el, observer)
    observer.observe(el)
    fitName(el)
  },
  updated(el, { value, oldValue }, _, previous) {
    // Selection can change font weight even when the allocated width stays fixed.
    if (value !== oldValue || el.title !== previous?.props?.title) fitName(el)
  },
  unmounted(el) {
    observers.get(el)?.disconnect()
    observers.delete(el)
  },
}
const player = (w: Who) => w.kind === 'player' || w.kind === 'self'
const actors = computed(() => analysisRows(props.groups))
const others = computed(() => analysisRows(props.fight.actors.filter((w) => !player(w))))
const jobs = computed(() => [...new Set(actors.value.map((w) => w.job).filter(Boolean))].sort())
const categories = computed(() => [
  { id: 'all', label: t('common.all'), values: actors.value },
  { id: 'players', label: t('analysis.players'), values: actors.value.filter(player) },
  { id: 'others', label: t('analysis.summonsNpcs'), values: others.value },
])
const team = computed(() => total(props.fight.team, props.span))
const seconds = computed(() => selectedSeconds(props.fight, props.span) || 1)
function numbers(w: Who) {
  const damage = total(w.dmg, props.span)
  const hits = total(w.hits, props.span)
  return {
    w,
    damage,
    dps: damage / seconds.value,
    share: team.value ? damage / team.value : null,
    hits,
    crit: hits ? total(w.crits, props.span) / hits : null,
  }
}
const rows = computed(() => {
  const q = query.value.trim().toLowerCase()
  const list = categories.value.find((c) => c.id === kind.value)!.values
  return list
    .filter((w) => {
      if (job.value !== '*' && w.job !== job.value) return false
      if (!q) return true
      const owner = w.owner == null ? null : actors.value.find((a) => a.id === w.owner)
      return [w.name, w.job, owner?.name, ...(w.parts ?? []).map((a) => a.name)].some((value) =>
        value?.toLowerCase().includes(q),
      )
    })
    .map(numbers)
    .sort((a, b) => b.damage - a.damage || compareCombatantIds(a.w.id, b.w.id))
})
type Row = ReturnType<typeof numbers>
const [DefineCells, Cells] = createReusableTemplate<{ row: Row; part?: boolean; passive?: boolean }>()
function line(row: Row) {
  return { '--bar': row.w.color, '--fraction': Math.min(100, (100 * row.damage) / (rows.value[0]?.damage || 1)) + '%' }
}
function choose(event: MouseEvent, id: CombatantId | null) {
  if ((event.target as Element).closest('button,input,[role=checkbox]')) return
  focus.value = props.live && focus.value === id ? null : id
}
function clearQuery() {
  query.value = ''
  search.value?.focus()
}
function showAll() {
  kind.value = 'all'
  job.value = '*'
  clearQuery()
}
</script>
<template>
  <section class="flex flex-col min-h-0 min-w-0 @container">
    <div v-if="!live" class="grid gap-1.5 px-2 pt-2 min-w-0">
      <div class="flex gap-1.5">
        <label class="ctl-field ctl-standard flex-1 gap-1 pl-1.5 bg-bg">
          <UiIcon name="search" :size="16" class="text-muted" />
          <input
            ref="search"
            v-model="query"
            type="search"
            class="flex-1 w-0 outline-none text-xs"
            :aria-label="t('analysis.searchPlaceholder')"
            :placeholder="t('analysis.searchPlaceholder')"
          />
          <button
            v-if="query"
            data-testid="clear-fight-query"
            class="grid place-items-center ctl-focus ctl-icon-compact rounded hover:bg-hover cursor-pointer"
            :aria-label="t('common.close')"
            @click="clearQuery"
          >
            <UiIcon name="close" />
          </button>
        </label>
        <SelectRoot v-model="job">
          <SelectTrigger
            class="ctl-field ctl-standard w-28 max-w-42% justify-between px-2 text-xs gap-1 cursor-pointer bg-bg"
            data-testid="fight-job"
            :aria-label="t('analysis.job')"
            ><SelectValue class="truncate" /><UiIcon name="chevron" :size="14"
          /></SelectTrigger>
          <SelectPortal
            ><SelectContent
              position="popper"
              align="end"
              :side-offset="3"
              :collision-padding="6"
              class="z-50 bg-panel rounded-lg border border-line-strong overflow-auto max-h-[var(--reka-select-content-available-height)]"
            >
              <SelectViewport
                ><SelectItem
                  v-for="name in ['*', ...jobs]"
                  :key="name"
                  :value="name"
                  class="ctl-option flex items-center justify-between gap-2 text-sm px-3 data-[highlighted]:bg-hover cursor-pointer"
                >
                  <SelectItemText>{{ name === '*' ? t('analysis.jobAll') : name }}</SelectItemText><SelectItemIndicator
                    >✓</SelectItemIndicator
                  >
                </SelectItem></SelectViewport
              >
            </SelectContent></SelectPortal
          >
        </SelectRoot>
      </div>
      <ToggleGroupRoot
        class="ctl-segments ctl-standard w-full"
        type="single"
        :model-value="kind"
        :aria-label="t('analysis.type')"
        @update:model-value="
          (value) => {
            if (typeof value === 'string' && value) kind = value
          }
        "
      >
        <ToggleGroupItem
          v-for="c in categories"
          :key="c.id"
          class="ctl-segment flex-auto text-xs px-1 whitespace-nowrap"
          :value="c.id"
          >{{ c.label }} {{ c.values.length }}</ToggleGroupItem
        >
      </ToggleGroupRoot>
    </div>
    <DefineCells v-slot="{ row: r, part, passive }">
      <td>
        <div class="flex items-center gap-0.5">
          <div
            class="identity flex items-center gap-0.5 min-w-0 flex-1"
            :title="[r.w.name, r.w.job].filter(Boolean).join(' · ')"
          >
            <AvatarRoot
              v-if="r.w.job"
              data-testid="job"
              role="img"
              :aria-label="r.w.job"
              class="size-4 shrink-0 grid place-items-center"
            >
              <AvatarImage
                v-if="art.job(r.w.actor.job)"
                :src="art.job(r.w.actor.job)!"
                :alt="r.w.job"
                class="size-full object-contain"
              />
              <AvatarFallback as-child><UiIcon name="person" class="!size-75% text-muted" /></AvatarFallback>
            </AvatarRoot>
            <UiIcon v-else-if="r.w.kind === 'pet'" name="pet" :size="15" />
            <Icon v-else-if="r.w.kind === 'companion'" name="companion" :size="15" />
            <Toggle
              v-if="!part && player(r.w)"
              data-testid="self"
              :model-value="r.w.self"
              :disabled="r.w.kind === 'self'"
              :aria-label="r.w.kind === 'self' ? t('meter.autoSelf') : t('meter.markSelf')"
              class="ctl-focus text-muted enabled:hover:text-strong aria-pressed:text-accent enabled:cursor-pointer p-0.5"
              @update:model-value="emit('mark', r.w.id)"
            >
              <UiIcon name="star" :size="12" :class="{ 'fill-current': r.w.self }" />
            </Toggle>
            <span v-if="passive" class="truncate">{{ t('analysis.self') }}</span>
            <button
              v-else
              :title="r.w.name"
              :aria-label="r.w.name"
              :class="{ 'flex-1 min-w-0': live }"
              class="series-name ctl-focus truncate cursor-pointer text-left hover:underline aria-[current=true]:(underline font-bold)"
              :aria-current="focus === r.w.id || undefined"
              :style="{ '--series-ink': seriesInk }"
              @click="focus = live && focus === r.w.id ? null : r.w.id"
            >
              <span
                v-if="live"
                v-live-name="focus === r.w.id"
                :title="r.w.name"
                class="block text-sm leading-4 whitespace-nowrap"
              />
              <MatchText v-else :text="r.w.name" :query="query" />
            </button>
            <CollapsibleTrigger
              v-if="!live && r.w.parts"
              data-testid="summons"
              class="summons ctl-focus rounded shrink-0 text-accent border border-line-strong px-0.5 cursor-pointer aria-expanded:bg-raised"
              :aria-label="r.w.name + ' ' + t('analysis.summonsN', { n: r.w.parts.length - 1 })"
              ><span aria-hidden="true" class="inline-block">▸</span> {{ r.w.parts.length - 1 }}</CollapsibleTrigger
            >
          </div>
          <span data-testid="damage" class="font-mono ml-auto" :title="fmt(r.damage)">{{ format(r.damage) }}</span>
        </div>
      </td>
      <td>{{ pct(r.share) }}</td>
      <td data-testid="dps" :title="fmt(r.dps)">{{ format(r.dps) }}</td>
      <td v-if="live" class="wide">{{ fmt(r.hits) }}</td>
      <td class="wide">{{ pct(r.crit) }}</td>
      <td v-if="live" class="desktop">{{ compact(r.w.maxHit) }}</td>
    </DefineCells>
    <CheckboxGroupRoot
      v-model="compared"
      :max="TEAM_LINES"
      :roving-focus="false"
      class="overflow-auto flex-1 min-h-0 scroll-pt-9"
      :aria-label="live ? t('meter.damageRanking') : t('analysis.compare')"
    >
      <table
        data-testid="ranking"
        :class="{ live }"
        class="w-full text-xs text-right whitespace-nowrap border-separate border-spacing-0"
        :aria-label="t('meter.damageRanking')"
      >
        <thead class="sticky top-0 bg-raised z-1 text-chip">
          <tr>
            <th v-if="live" class="desktop">#</th>
            <th v-else>
              <span class="sr-only">{{ t('analysis.compare') }}</span>
            </th>
            <th class="text-left">
              <div class="flex items-center gap-1">
                <span class="truncate">{{ t('common.characterDamage') }}</span>
                <Toggle
                  v-model="exact"
                  class="ctl-action ctl-compact shrink-0 text-xs px-1 aria-pressed:(text-accent font-semibold bg-panel)"
                  data-testid="precision"
                  :aria-label="exactLabel + ' · ' + t('common.damage') + ' / DPS'"
                  >{{ exactLabel }}</Toggle
                >
                <span v-if="!live" class="font-normal"
                  >{{ t('analysis.compare') }} {{ compared.length }}/{{ TEAM_LINES }}</span
                >
              </div>
            </th>
            <th>{{ t('common.share') }}</th>
            <th>DPS</th>
            <th v-if="live" class="wide">{{ t('common.hits') }}</th>
            <th class="wide">{{ t('common.crit') }}</th>
            <th v-if="live" class="desktop">{{ t('common.max') }}</th>
          </tr>
        </thead>
        <tbody v-if="!live">
          <tr
            data-testid="combat-team"
            :data-viewing="focus === null || undefined"
            class="cursor-pointer hover:bg-hover"
            @click="choose($event, null)"
          >
            <td />
            <td>
              <div class="flex items-center gap-1">
                <button
                  :aria-current="focus === null || undefined"
                  class="ctl-focus font-semibold hover:underline cursor-pointer"
                  @click="focus = null"
                >
                  {{ t('analysis.team') }}
                </button>
                <span class="text-muted truncate wide">{{ sideText(fight) }}</span>
                <span data-testid="damage" :title="fmt(team)" class="ml-auto font-mono">{{ format(team) }}</span>
              </div>
            </td>
            <td />
            <td data-testid="dps">{{ format(team / seconds) }}</td>
            <td class="wide" />
          </tr>
        </tbody>
        <CollapsibleRoot v-for="(r, index) in rows" :key="r.w.id" as="tbody">
          <tr
            data-testid="combat-actor"
            :data-viewing="focus === r.w.id || undefined"
            class="damage-line cursor-pointer hover:bg-hover"
            :style="line(r)"
            @click="choose($event, r.w.id)"
          >
            <td v-if="live" class="desktop text-chip">{{ index + 1 }}</td>
            <td v-else>
              <CheckboxRoot
                :value="r.w.id"
                :aria-label="t('analysis.addToTrend', { name: r.w.name })"
                :disabled="compared.length >= TEAM_LINES && !compared.includes(r.w.id)"
                class="ctl-focus ctl-check grid place-items-center rounded-sm border border-muted cursor-pointer aria-checked:(bg-accent border-accent text-panel) disabled:(opacity-35 cursor-not-allowed)"
              >
                <CheckboxIndicator data-testid="compared" :data-name="r.w.name">✓</CheckboxIndicator>
              </CheckboxRoot>
            </td>
            <Cells :row="r" />
          </tr>
          <CollapsibleContent v-if="!live && r.w.parts" as-child>
            <tr>
              <td colspan="5" class="p-0">
                <table class="w-full bg-raised text-right">
                  <tbody>
                    <tr
                      v-for="(p, i) in r.w.parts.map(numbers)"
                      :key="p.w.id"
                      :data-testid="i ? 'combat-pet' : undefined"
                      :data-viewing="(i && p.w.id === focus) || undefined"
                      class="damage-line"
                      :class="{ 'cursor-pointer hover:bg-hover': i }"
                      :style="line(p)"
                      @click="i && choose($event, p.w.id)"
                    >
                      <td class="w-6" />
                      <Cells :row="p" part :passive="!i" />
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </CollapsibleContent>
        </CollapsibleRoot>
      </table>
      <p v-if="!rows.length" class="p-2 text-center text-sm text-muted">
        {{ t('analysis.noMatches') }}
        <button class="ctl-button ctl-compact" @click="showAll">
          {{ t('analysis.showAll') }}
        </button>
      </p>
    </CheckboxGroupRoot>
  </section>
</template>
<style scoped>
.series-name {
  color: color-mix(in srgb, var(--series-ink), var(--colors-strong) 45%);
}
[data-theme='warm'] .damage-line:hover .series-name {
  color: color-mix(in srgb, var(--series-ink), var(--colors-strong) 50%);
}
[data-theme='warm'] .damage-line:hover .summons {
  color: var(--colors-selected-text);
}
[data-theme='warm'] .identity img {
  filter: brightness(0.26) sepia(0.36);
  opacity: 0.94;
}
td,
th {
  padding-inline: 0.25rem;
}
th {
  font-weight: 500;
}
td {
  font-variant-numeric: tabular-nums;
  padding-block: 0.25rem;
  height: calc(1.5rem + 2px);
}
td:has(.identity),
th.text-left {
  width: 100%;
  max-width: 0;
}
td:not(:has(.identity)) {
  font-family: var(--font-mono);
}
tr[data-viewing='true'] {
  background-color: var(--colors-selected);
}
[aria-expanded='true'] > span {
  transform: rotate(90deg);
}
@container (max-width:36rem) {
  .wide {
    display: none;
  }
}
@container (max-width:30rem) {
  .desktop {
    display: none;
  }
}
@container (max-width:21rem) {
  table:not(.live) .identity {
    flex-wrap: wrap;
  }
  table:not(.live) td:has(.identity) > div {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
