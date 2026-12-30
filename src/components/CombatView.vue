<script setup lang="ts">
import type { CombatantId } from '@/types'
import { computed, ref, shallowRef, useTemplateRef } from 'vue'
import { useElementSize, useMediaQuery } from '@vueuse/core'
import { useZoom } from '@/lib/zoom'
import {
  TabsRoot,
  TabsList,
  TabsTrigger,
  TabsContent,
  ComboboxRoot,
  ComboboxAnchor,
  ComboboxInput,
  ComboboxTrigger,
  ComboboxPortal,
  ComboboxContent,
  ComboboxViewport,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxItemIndicator,
  SplitterGroup,
  SplitterPanel,
  SplitterResizeHandle,
} from 'reka-ui'
import UiIcon from './UiIcon.vue'
import Icon from './Icon.vue'
import StatTiles from './StatTiles.vue'
import {
  folded,
  sideText,
  skillRows,
  spanOf,
  statLines,
  stats,
  type Fight,
  type SkillRow,
  type Span,
} from '@/lib/analysis'
import { t } from '@/lib/i18n'
import CombatRoster from './CombatRoster.vue'
import CombatSkills from './CombatSkills.vue'
import type { CombatFrames } from '@/lib/combatFrames'
import FightTrend from './FightTrend.vue'
import CombatTarget from './CombatTarget.vue'
import type { CombatArt, TargetSnapshotView } from './combat'

const props = defineProps<{
  fight: Fight
  chart: Fight
  applied: Span | null
  smoothFrames: number
  hz: number
  feed?: CombatFrames
  frameStamp?: number
  foldPets: boolean
  art: CombatArt
  live?: boolean
  historic?: boolean
  target?: TargetSnapshotView | null
  personal?: boolean
}>()
const focus = defineModel<CombatantId | null>('focus', { required: true })
const range = defineModel<Span | null>('range', { required: true })
const tab = defineModel<'trend' | 'hits'>('tab', { default: 'trend' })
const emit = defineEmits<{ mark: [id: CombatantId]; skill: [row: SkillRow] }>()
const compared = ref<CombatantId[]>([])
const groups = computed(() => folded(props.fight, props.foldPets))
// Keep the interval ranking, but always draw each actor across the complete timeline.
const chartGroups = computed(() => {
  if (props.chart === props.fight) return groups.value
  const all = new Map(folded(props.chart, props.foldPets).map((w) => [w.id, w]))
  return groups.value.flatMap((w) => all.get(w.id) ?? [])
})
const chartActor = (id: CombatantId | null) =>
  chartGroups.value.find((w) => w.id === id) ?? props.chart.actors.find((w) => w.id === id)
const lookup = (id: CombatantId | null) =>
  groups.value.find((w) => w.id === id) ?? props.fight.actors.find((w) => w.id === id)
const compare = computed(() => compared.value.flatMap((id) => chartActor(id) ?? []))
const who = computed(() => lookup(focus.value) ?? null)
const summary = computed(() =>
  props.live ? (props.personal ? (groups.value.find((w) => w.self) ?? null) : null) : who.value,
)
// The requested bounds can be newer than the statistics, or extend past a replay cursor.
const span = computed<Span>(() => (props.applied ? spanOf(props.fight, ...props.applied) : [0, props.fight.n]))
const metrics = computed(() => stats(props.fight, summary.value, span.value, !props.applied, groups.value))
const lines = computed(() => statLines(props.fight, summary.value, span.value))
const skills = computed(() => skillRows(props.fight, who.value, span.value, !props.applied))
const skill = shallowRef<SkillRow | null>(null)
// A skill pick changes focus too. Only a separate actor pick should discard its skill.
function selectActor(id: CombatantId | null) {
  if (focus.value !== id) skill.value = null
  focus.value = id
}
function pick(row: SkillRow) {
  focus.value =
    groups.value.find((w) => w.id === row.ownerId || w.parts?.some((p) => p.id === row.ownerId))?.id ?? row.ownerId
  skill.value = row
  tab.value = 'hits'
  emit('skill', row)
}
const candidates = computed(() => [
  { id: 'team', name: t('analysis.team'), job: '' },
  ...groups.value,
  ...(who.value && !groups.value.includes(who.value) ? [who.value] : []),
])
const display = (id: string | number) => candidates.value.find((w) => w.id === id)?.name ?? ''
const frame = useTemplateRef('frame')
const { width } = useElementSize(frame)
const landscape = useMediaQuery('(orientation: landscape)')
// The top row follows orientation. Skills and the target only need enough space
// for the 13rem card beside a 23rem skill list, at the current app zoom.
const { percent } = useZoom()
const narrow = computed(() => props.live && width.value < (36 * 16 * percent.value) / 100)
const stacked = computed(() => props.live && (!landscape.value || narrow.value))
const height = computed(() => (!props.live ? 235 : stacked.value ? 325 : 170))
const upper = useTemplateRef('upper')
// A flexible lower panel absorbs changes when the summary measures into one or two rows.
// Reka preserves the upper panel's pixel height only when its sibling uses percentages.
const { height: available } = useElementSize(useTemplateRef('split'))
const lowerMin = computed(() => {
  const minimum = !props.live ? 120 : narrow.value ? 320 : 176
  return available.value ? (100 * minimum) / available.value : 10
})
</script>
<template>
  <div ref="frame" class="@container bg-panel h-full min-w-0">
    <TabsRoot
      v-model="tab"
      class="h-full min-w-0"
      :class="live ? 'flex flex-col' : tab === 'trend' ? 'analysis' : 'flex flex-col'"
    >
      <StatTiles v-if="live" :stats="metrics" :lines="lines" :one="!!summary" :team="sideText(fight)" />
      <section v-else class="trend flex flex-col min-h-0 min-w-0 @container">
        <div class="flex flex-wrap gap-x-1 items-center border-b border-line-strong">
          <TabsList :aria-label="t('analysis.analysis')" class="ctl-tabs-compact flex">
            <TabsTrigger value="trend" class="ctl-tab px-2"
              ><Icon name="analysis" :size="15" />{{ t('analysis.trend') }}</TabsTrigger
            >
            <TabsTrigger value="hits" class="ctl-tab px-2"
              ><Icon name="meter" :size="15" />{{ t('analysis.hitDetails') }}</TabsTrigger
            >
          </TabsList>
          <div class="flex flex-1 items-center justify-end gap-1 min-w-30 pr-1">
            <i v-if="who" class="size-2 rounded-full shrink-0" :style="{ background: who.color }" />
            <ComboboxRoot
              open-on-click
              :model-value="focus ?? 'team'"
              class="w-36 min-w-0"
              @update:model-value="(id) => selectActor(id === 'team' ? null : (id ?? null))"
            >
              <ComboboxAnchor class="ctl-field ctl-standard px-1.5 w-full bg-bg">
                <ComboboxInput
                  :aria-label="t('analysis.changePlayer')"
                  data-testid="fight-player"
                  class="text-xs flex-1 w-0 outline-none truncate"
                  :display-value="display"
                  @focus="($event.target as HTMLInputElement).select()"
                />
                <ComboboxTrigger class="cursor-pointer" :aria-label="t('analysis.changePlayer')"
                  ><UiIcon name="chevron" :size="14"
                /></ComboboxTrigger>
              </ComboboxAnchor>
              <ComboboxPortal
                ><ComboboxContent
                  position="popper"
                  align="end"
                  :collision-padding="6"
                  :side-offset="3"
                  class="z-50 bg-panel rounded-lg border border-line-strong overflow-auto max-h-[min(18rem,var(--reka-combobox-content-available-height))] max-w-[var(--reka-combobox-content-available-width)]"
                >
                  <ComboboxViewport>
                    <ComboboxEmpty class="text-muted text-sm p-2">{{ t('analysis.noMatches') }}</ComboboxEmpty>
                    <ComboboxItem
                      v-for="w in candidates"
                      :key="w.id"
                      :value="w.id"
                      :text-value="w.name + ' ' + w.job"
                      class="flex items-center gap-2 px-3 ctl-option text-sm cursor-pointer data-[highlighted]:bg-hover"
                    >
                      <span>{{ w.name }}</span><span class="text-muted ml-auto text-xs">{{ w.job }}</span
                      ><ComboboxItemIndicator>✓</ComboboxItemIndicator>
                    </ComboboxItem>
                  </ComboboxViewport>
                </ComboboxContent></ComboboxPortal
              >
            </ComboboxRoot>
            <button
              v-if="who"
              class="ctl-icon-compact ctl-focus grid place-items-center rounded hover:bg-hover cursor-pointer"
              :aria-label="t('analysis.clearTeam')"
              @click="selectActor(null)"
            >
              <UiIcon name="close" :size="14" />
            </button>
          </div>
        </div>
        <TabsContent value="trend" class="flex flex-col min-h-0 flex-1">
          <StatTiles :stats="metrics" :lines="lines" :one="!!who" :team="sideText(fight)" />
          <FightTrend
            class="flex-1"
            :live="false"
            :fight="chart"
            :groups="chartGroups"
            :smooth-frames="smoothFrames"
            :hz="hz"
            :feed="feed"
            :frame-stamp="frameStamp"
            :art="art"
            :who="chartActor(focus) ?? null"
            :compare="compare"
            :range="range"
            @range="range = $event"
            @clear-compare="compared = []"
          />
        </TabsContent>
        <TabsContent value="hits" data-testid="hit-panel" class="flex-1 min-h-0">
          <p v-if="!who" class="text-center p-4 text-sm text-muted">{{ t('analysis.pickPlayer') }}</p>
          <slot
            v-else
            name="hits"
            :who="who"
            :skill="skill"
            :range="applied"
            :fight="fight"
            :clear-skill="() => (skill = null)"
          >
            <p class="p-3 text-sm">{{ who.name }} · {{ skill?.name ?? t('analysis.hitDetails') }}</p>
          </slot>
        </TabsContent>
      </section>
      <div ref="split" v-show="tab === 'trend'" class="split flex-1 min-w-0" :class="{ live, stacked, narrow }">
        <SplitterGroup v-if="width" direction="vertical" :keyboard-resize-by="4">
          <SplitterPanel
            ref="upper"
            class="panel upper"
            size-unit="px"
            :default-size="height"
            :min-size="!live ? 190 : stacked ? 245 : 110"
          >
            <CombatRoster
              :live="!!live"
              :fight="fight"
              :art="art"
              :span="span"
              :groups="groups"
              :focus="focus"
              @update:focus="selectActor"
              v-model:compared="compared"
              @mark="emit('mark', $event)"
            />
            <FightTrend
              v-if="live"
              live
              class="plot"
              :fight="chart"
              :groups="chartGroups"
              :smooth-frames="smoothFrames"
              :hz="hz"
              :feed="feed"
              :frame-stamp="frameStamp"
              :who="chartActor(focus) ?? null"
              :art="art"
              :compare="[]"
              :range="null"
            />
          </SplitterPanel>
          <SplitterResizeHandle
            class="ctl-focus focus-visible:-outline-offset-2 grid place-items-center bg-raised cursor-row-resize touch-none border-y border-line-strong py-0.75 pointer-coarse:py-1.5"
            data-testid="rank-height"
            :hit-area-margins="{ coarse: 0, fine: 0 }"
            :aria-label="t('meter.resizeHint')"
            :title="t('meter.resizeHint')"
            @dblclick="upper?.resize(height)"
            @keydown.enter.prevent="upper?.resize(height)"
          >
            <i class="rounded-full bg-muted w-11 h-0.75 pointer-events-none" />
          </SplitterResizeHandle>
          <SplitterPanel class="panel lower" :min-size="lowerMin">
            <CombatTarget
              v-if="live"
              class="target"
              :target="historic ? null : (target ?? null)"
              :historic="!!historic"
            />
            <CombatSkills :whole="!applied" :rows="skills" :live="!!live" :who="who" :art="art" @pick="pick" />
          </SplitterPanel>
        </SplitterGroup>
      </div>
    </TabsRoot>
  </div>
</template>
<style scoped>
.analysis {
  display: grid;
  grid-template-rows: minmax(17rem, 2fr) minmax(23rem, 3fr);
}
.trend {
  flex: 1;
  border-bottom: 1px solid var(--colors-line-strong);
}
@media (orientation: landscape) {
  @container (min-width:44rem) {
    .analysis {
      grid-template-columns: minmax(22rem, 2fr) minmax(0, 3fr);
      grid-template-rows: minmax(22rem, 1fr);
    }
    .analysis > .trend {
      grid-column: 2;
      grid-row: 1;
      border-bottom: 0;
      border-left: 1px solid var(--colors-line-strong);
    }
  }
}
.split {
  min-height: 21rem;
}
.panel {
  display: grid;
  min-height: 0;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}
.live .upper {
  grid-template-columns: minmax(0, 8fr) minmax(0, 7fr);
}
.live .lower {
  grid-template-columns: minmax(0, 1fr) 13rem;
}
.target,
.plot {
  grid-area: 1/2;
  border-left: 1px solid var(--colors-line-strong);
}
.stacked {
  min-height: 28rem;
}
.stacked .upper {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: repeat(2, minmax(0, 1fr));
}
.narrow {
  min-height: 42rem;
}
.narrow .lower {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: min(12.7rem, 55%) minmax(0, 1fr);
}
.narrow .target {
  grid-area: 1/1;
  border: 0;
  border-bottom: 1px solid var(--colors-line-strong);
}
.stacked .plot {
  grid-area: 2/1;
  border: 0;
  border-top: 1px solid var(--colors-line-strong);
}
</style>
