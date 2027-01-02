<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useElementSize } from '@vueuse/core'
import ChallengeRing from './ChallengeRing.vue'
import DungeonOverview from './DungeonOverview.vue'
import UiIcon from './UiIcon.vue'
import { countdown } from '@/lib/format'
import { t } from '@/lib/i18n'
import { missionLanes } from '@/lib/missionLanes'
import { missionProgress, type dungeonRecords } from '@/lib/records'
import { useZoom } from '@/lib/zoom'
import type { MissionList, MissionEntry } from '@/types'

const props = defineProps<{
  now: number
  daily: MissionList
  weekly: MissionList
  missions: Record<number, MissionEntry>
  hide: boolean
  records: ReturnType<typeof dungeonRecords>
}>()

// Measure the scrollport's outer box. Its vertical scrollbar changes the inner
// width while reflowing the lanes and must not trigger another layout pass.
const { percent } = useZoom()
const frame = useTemplateRef<HTMLElement>('frame')
const { width, height } = useElementSize(
  computed(() => frame.value?.parentElement),
  undefined,
  { box: 'border-box' },
)
const lists = computed(() => {
  const rem = (16 * percent.value) / 100
  return (['daily', 'weekly'] as const).map((kind) => {
    const list = props[kind]
    const { rows, done } = missionProgress(list, props.hide)
    const missions = rows.map((row) => {
      const entry = props.missions[row.key]
      const title = entry?.title || t('progress.missionN', { n: row.key })
      const member = row.locked
        ? t('progress.noMembership', { name: entry?.membershipName || t('progress.member') })
        : row.membership
          ? t('progress.member')
          : undefined
      const state = row.rewarded ? 'claimed' : row.locked ? 'locked' : row.done ? 'ready' : 'active'
      const status = row.rewarded
        ? t('progress.claimed')
        : row.locked
          ? undefined
          : row.done
            ? t('altering.ready')
            : t('quests.progress')
      return { ...row, member, title, state, status }
    })
    return {
      kind,
      title: t(kind === 'daily' ? 'progress.dailyChallenges' : 'progress.weeklyChallenges'),
      done,
      total: rows.length,
      stale: list.stale,
      reset: list.reset,
      lanes: missionLanes(missions, width.value / rem, height.value / rem < 37.5),
    }
  })
})
function resetLabel(list: { stale: boolean; reset: number }) {
  if (list.stale || (list.reset && list.reset <= props.now)) return t('progress.reset')
  return list.reset ? t('progress.resetsIn', { time: countdown(list.reset - props.now) }) : ''
}
</script>

<template>
  <div ref="frame" class="overview h-full min-w-0 bg-panel tabular-nums">
    <div class="board grid grid-cols-1 bg-panel" data-testid="overview">
      <DungeonOverview :records="records">
        <template v-if="$slots.rift" #rift><slot name="rift" /></template>
        <slot />
      </DungeonOverview>
      <section
        v-for="list in lists"
        :key="list.kind"
        :data-testid="list.kind"
        class="period min-w-0 border-t border-line"
      >
        <header class="flex items-center gap-x-2 flex-wrap">
          <UiIcon name="tasks" class="text-accent size-[1.15em]!" />
          <h2 class="font-bold">{{ list.title }}</h2>
          <strong
            :role="list.total ? 'progressbar' : undefined"
            :aria-label="list.title"
            :aria-valuenow="list.done"
            :aria-valuemax="list.total"
            class="text-accent"
          >
            {{ list.done }}<small class="text-chip">/{{ list.total }}</small>
          </strong>
          <div v-if="list.kind === 'daily'" class="legend flex items-center flex-wrap">
            <span class="text-guaranteed">{{ t('altering.ready') }}</span>
            <span class="text-accent">{{ t('quests.progress') }}</span>
            <span class="text-muted">{{ t('progress.claimed') }}</span>
            <span class="text-chip"
              ><UiIcon name="member" class="bg-chest text-on-accent rounded-sm size-[1.12em]!" />{{
                t('progress.member')
              }}</span
            >
          </div>
          <span
            class="reset ml-auto"
            :class="list.stale ? 'text-warn' : 'text-muted'"
            :title="list.stale ? t('progress.resetPending') : undefined"
          >
            {{ resetLabel(list) }}
          </span>
        </header>
        <div class="trails grid grid-cols-1">
          <ol v-for="lane in list.lanes" :key="lane[0]!.key" class="lane grid grid-flow-col auto-cols-fr">
            <li
              v-for="row in lane"
              :key="row.key"
              :data-mission="row.key"
              class="node"
              :class="row.state"
              :title="row.member && row.locked ? row.member : row.status"
            >
              <svg class="wire" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
                <path
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  vector-effect="non-scaling-stroke"
                  d="M0 40C44 40 56 0 100 0"
                />
              </svg>
              <ChallengeRing
                class="milestone"
                :count="row.count"
                :goal="row.goal"
                :label="row.title"
                :status="row.status"
                :member="row.member"
              />
              <span data-title class="text-center wrap-anywhere" :class="{ long: row.title.length >= 9 }">{{
                row.title
              }}</span>
            </li>
          </ol>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.overview {
  container: overview / size;
}
@media (orientation: portrait) {
  :global(.iphone-app .frame-insets:has(.overview)) {
    padding-inline: env(safe-area-inset-left) env(safe-area-inset-right);
  }
}
.board {
  --activity-pad: clamp(0.625rem, 2cqw, 2rem);
  --rift-height: min(8.5rem, 14cqh);
  --ring-size: clamp(2.65rem, min(4.05cqw, 7.4cqh), 6.5rem);
  --rise: calc(var(--ring-size) * 0.45);
  height: 100%;
  grid-template-rows: 47fr 26.5fr 26.5fr;
  font-size: clamp(0.8125rem, min(1.2cqw, 2.05cqh), 1.625rem);
  line-height: 1.18;
}
.period {
  @apply flex flex-col;
  padding: 0.35em var(--activity-pad) 0.55em;
}
header {
  min-height: 1.75em;
  font-size: 1.18em;
}
small {
  font-size: max(0.625rem, 0.82em);
}
.legend,
.reset {
  font-size: max(0.625rem, 0.76em);
}
.legend {
  @apply ml-4 gap-x-[1em];
}
.legend span {
  @apply flex items-center gap-[.25em];
}
.legend span:not(:last-child)::before {
  content: '';
  @apply inline-block rounded-full size-[.72em] border-2 border-current;
}
.trails {
  @apply flex-1 content-evenly;
  gap: 1.5em;
}
.lane {
  grid-template-rows: auto var(--rise) calc(var(--ring-size) - var(--rise)) var(--rise) auto;
}
.node {
  @apply min-w-0 grid grid-cols-1 justify-items-center relative;
  grid-template-rows: subgrid;
  grid-row: 1 / -1;
}
.wire {
  @apply absolute w-full text-line-strong;
  grid-row: 2 / 5;
  height: var(--rise);
  left: -50%;
  top: calc((100% - var(--rise)) / 2);
}
.node:first-child .wire {
  display: none;
}
.node:nth-child(odd) .wire {
  scale: 1 -1;
}
.milestone {
  @apply z-1;
  grid-row: 3 / 5;
}
[data-title] {
  width: calc(200% - 0.35em);
  grid-row: 5;
  padding-top: 0.4em;
  text-wrap: balance;
}
.node:is(:first-child, :last-child) [data-title] {
  width: calc(100% + var(--activity-pad) * 1.4);
}
.node:nth-child(even) .milestone {
  grid-row: 2 / 4;
}
.node:nth-child(even) [data-title] {
  @apply self-end pt-0;
  grid-row: 1;
  padding-bottom: 0.4em;
}
.ready {
  --ring-color: var(--colors-guaranteed);
  color: var(--ring-color);
}
.ready .milestone {
  box-shadow:
    0 0 0 0.22em var(--colors-panel),
    0 0 1.5em color-mix(in srgb, var(--ring-color), transparent 64%);
}
.claimed,
.locked {
  --ring-color: var(--colors-muted);
  color: var(--ring-color);
}
@container overview (width < 35rem) {
  .board {
    @apply relative text-xs leading-tight;
    height: auto;
    --rift-height: 5.4rem;
    --ring-size: clamp(2.5rem, 11cqw, 3rem);
    grid-template-rows: auto;
    padding-bottom: 3.5em;
  }
  .period {
    padding-block: 1em 1.5em;
  }
  .legend {
    @apply absolute bottom-4 inset-x-1 justify-center m-0;
    font-size: 0.75rem;
  }
  .trails {
    padding-top: 1.3em;
    gap: 2em;
  }
}
@container overview (width < 23rem) {
  .board {
    font-size: 0.6875rem;
  }
  [data-title] {
    font-size: clamp(0.625rem, 3.31cqw, 0.6875rem);
  }
}
@container overview (height < 37.5rem) and (width >= 35rem) {
  .board {
    --ring-size: clamp(2.3rem, 5.15cqw, 2.65rem);
    font-size: 0.75rem;
  }
  .period {
    padding-block: 0.35em;
  }
  .trails {
    gap: 0.5em;
  }
}
@container overview (height < 30rem) and (width >= 31rem) {
  .board {
    height: 100%;
    --ring-size: clamp(1.875rem, 4.15cqw, 2.2rem);
    --rise: 0.5em;
    --activity-pad: 0.5rem;
    font-size: 0.6875rem;
    line-height: 1.1;
    grid-template-rows: 40fr 30fr 30fr;
    padding-bottom: 0;
  }
  .period {
    padding-block: 0.2em;
  }
  header {
    min-height: 1.5em;
    font-size: 1.08em;
  }
  .legend {
    @apply static ml-2;
    font-size: 0.625rem;
  }
  .trails {
    @apply pt-0;
  }
  [data-title] {
    padding-top: 0.2em;
  }
  .node:nth-child(even) [data-title] {
    padding-bottom: 0.2em;
  }
}
@container overview (height < 18rem) and (width >= 31rem) {
  .board {
    --ring-size: 1.8rem;
    --activity-pad: 0.35rem;
    font-size: 0.625rem;
  }
  .period {
    padding-block: 0.08em;
  }
  header {
    @apply gap-x-1;
    min-height: 1.35em;
  }
  .legend {
    gap: 0.55em;
  }
  [data-title] {
    width: calc(200% - 0.2em);
    padding-top: 0.1em;
  }
  .node:nth-child(even) [data-title] {
    padding-bottom: 0.1em;
  }
}
@container overview (height < 30rem) and (31rem <= width < 42rem) {
  [data-title].long {
    letter-spacing: -0.08em;
  }
}
</style>
