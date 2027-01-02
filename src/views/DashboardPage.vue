<script setup lang="ts">
import { computed } from 'vue'
import { useWindowSize } from '@vueuse/core'
import ActivityHeader from '@/components/ActivityHeader.vue'
import ChallengeRing from '@/components/ChallengeRing.vue'
import DashboardCombat from '@/components/DashboardCombat.vue'
import DashboardJobs from '@/components/DashboardJobs.vue'
import DashboardStations from '@/components/DashboardStations.vue'
import DungeonOverview from '@/components/DungeonOverview.vue'
import RiftSchedule from '@/components/RiftSchedule.vue'
import UiIcon from '@/components/UiIcon.vue'
import { useActivityPage } from '@/lib/activityPage'
import { facilities, latestAltering } from '@/lib/altering'
import { countdown } from '@/lib/format'
import { lang, t } from '@/lib/i18n'
import { dungeonRecords, missionProgress } from '@/lib/records'
import { BREAKPOINTS, effective, useZoom } from '@/lib/zoom'
import { useAppStore } from '@/stores/app'
import { useNamesStore } from '@/stores/names'
import { usePrefsStore } from '@/stores/prefs'

const { chars, char, pick, charNow, now } = useActivityPage()
const app = useAppStore()
const names = useNamesStore()
const prefs = usePrefsStore()
const { width, height } = useWindowSize()
const { percent } = useZoom()
const phonePortrait = computed(
  () => width.value <= height.value && effective(width.value, height.value, percent.value).w < BREAKPOINTS.sm,
)
const received = computed(() => app.status.received)
// Missions, general records and the processing queue can arrive independently.
const people = computed(() =>
  chars.value.map(({ id, name, updated, records }) => ({
    id,
    name: name || t('common.nameUnknown'),
    updated: Math.max(updated, records?.updated ?? 0, records?.alteringUpdated ?? 0),
  })),
)
const challenges = computed(() => {
  const current = charNow.value
  if (!received.value?.missions || !current) return
  return (['daily', 'weekly'] as const).map((key) => {
    const list = current[key]
    const { rows, done } = missionProgress(list, prefs.hideMembershipMissions)
    return {
      key,
      title: t(key === 'daily' ? 'progress.dailyChallenges' : 'progress.weeklyChallenges'),
      count: done,
      total: rows.length,
      reset: list.reset,
      stale: list.stale,
    }
  })
})
const records = computed(() =>
  received.value?.missions ? dungeonRecords(char.value?.records, names.names, charNow.value, now.value) : null,
)
const quests = computed(() => {
  const rows = received.value?.quests && charNow.value?.quests
  if (!rows) return
  return {
    accepted: rows.filter((row) => row.status === 'accepted').length,
    open: rows.filter((row) => row.status === 'open').length,
  }
})
const jobs = computed(() => received.value?.quests && charNow.value?.arbeit)
const stale = computed(
  () => !!jobs.value && (jobs.value.stale || (jobs.value.next > 0 && jobs.value.next <= now.value)),
)
const work = computed(() => {
  if (!received.value?.altering) return
  const latest = latestAltering(chars.value, char.value)
  if (!latest) return
  const { all } = facilities(latest.altering, names.names, now.value)
  return { rows: all, ready: all.reduce((sum, row) => sum + row.done, 0) }
})
</script>

<template>
  <Teleport defer to="#page-header">
    <ActivityHeader
      v-if="char"
      :model-value="char.id"
      @update:model-value="pick = $event"
      :people="people"
      :locale="lang"
      :now="now"
      :hide-time="phonePortrait"
    />
    <strong v-else>{{ t('nav.dashboard') }}</strong>
  </Teleport>
  <div class="home h-full tabular-nums" data-testid="dashboard">
    <div class="board grid grid-cols-1 bg-panel wrap-anywhere" :class="{ previous: stale }">
      <DashboardCombat />
      <RiftSchedule dashboard class="rift-area" />
      <section class="summaries grid items-center">
        <template v-if="challenges">
          <a
            v-for="row in challenges"
            :key="row.key"
            class="summary"
            href="#/progress"
            :aria-label="row.title"
            draggable="false"
          >
            <ChallengeRing
              v-if="row.total"
              :count="row.count"
              :goal="row.total"
              :label="row.title"
              :class="{ complete: row.count === row.total }"
            />
            <b>{{ row.title }}</b>
            <small v-if="!row.total">{{ t('common.waitingUpdate') }}</small>
            <small v-else-if="row.stale || (row.reset && row.reset <= now)" :title="t('progress.resetPending')">{{
              t('progress.reset')
            }}</small>
            <small v-else-if="row.reset">{{ t('progress.resetsIn', { time: countdown(row.reset - now) }) }}</small>
          </a>
        </template>
        <p v-else class="col-span-2 text-muted">
          {{ t(received?.missions ? 'common.noMissionData' : 'common.waitingUpdate') }}
        </p>
        <a class="summary" href="#/quests" :aria-label="t('dashboard.questProgress')" draggable="false">
          <span class="quest-icon grid place-items-center rounded-full text-accent">
            <UiIcon name="scroll" class="size-50%!" />
          </span>
          <b>{{ t('dashboard.questProgress') }}</b>
          <small v-if="quests" class="flex flex-wrap gap-x-1">
            <span
              >{{ t('quests.progress') }} <b class="text-accent">{{ quests.accepted }}</b></span
            >
            <span
              >{{ t('quests.notAccepted') }} <b class="text-accent">{{ quests.open }}</b></span
            >
          </small>
          <small v-else>{{ t(received?.quests ? 'common.noMissionData' : 'common.waitingUpdate') }}</small>
        </a>
      </section>
      <DungeonOverview :records="records" dashboard>
        <a
          href="#/progress"
          class="to-progress ml-auto ui-focus hover:text-accent text-muted"
          :aria-label="t('nav.dailyWeekly')"
          draggable="false"
        >
          <UiIcon name="arrowRight" class="size-[1.15em]!" />
        </a>
      </DungeonOverview>
      <section class="work panel border-t border-line-strong">
        <h2>
          <a href="#/altering" :aria-label="t('common.processing')" draggable="false">
            <UiIcon name="hammer" />{{ t('common.processing') }}
            <small v-if="work?.ready" class="inline-flex items-center gap-1 text-guaranteed! ml-auto">
              <UiIcon name="box" class="size-[1.1em]!" />{{ t('dashboard.ready', { count: work.ready }) }}
            </small>
            <UiIcon name="arrowRight" :class="{ 'ml-auto': !work?.ready }" />
          </a>
        </h2>
        <DashboardStations v-if="work" :rows="work.rows" :class="{ compact: stale }" />
        <p v-else class="ui-empty">{{ t(received?.altering ? 'dashboard.noWorkData' : 'common.waitingUpdate') }}</p>
      </section>
      <section class="jobs panel border-line-strong" data-testid="jobs">
        <h2>
          <a href="#/quests" :aria-label="t('nav.questsAndJobs')" draggable="false">
            <UiIcon name="shop" />{{ t('quests.partTimeJobs') }}
            <template v-if="jobs">
              <small v-if="stale" class="ml-auto text-warn!" :title="t('quests.boardRenewed')">{{
                t('dashboard.refreshed')
              }}</small>
              <template v-else>
                <span
                  ><b class="text-accent">{{ jobs.done }}</b
                  >/{{ jobs.rows.length }}</span
                >
                <small v-if="jobs.next" class="ml-auto">{{
                  t('dashboard.refresh', { time: countdown(jobs.next - now) })
                }}</small>
              </template>
            </template>
            <UiIcon v-if="!stale" name="arrowRight" :class="{ 'ml-auto': !jobs || !jobs.next }" />
          </a>
        </h2>
        <template v-if="jobs">
          <small v-if="stale">{{ t('dashboard.previous') }}</small>
          <DashboardJobs
            :rows="jobs.rows"
            :now="now"
            :stale="stale"
            :tabindex="effective(width, height, percent).short ? 0 : undefined"
          />
        </template>
        <p v-else class="ui-empty">{{ t(received?.quests ? 'quests.noJobData' : 'common.waitingUpdate') }}</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.home {
  container: dashboard / size;
}
@media (orientation: portrait) {
  :global(.iphone-app .frame-insets:has(.home)) {
    padding-inline: env(safe-area-inset-left) env(safe-area-inset-right);
  }
}
.board {
  --activity-pad: clamp(0.625rem, 2cqw, 2.25rem);
  --rift-height: clamp(5rem, 15cqh, 11.25rem);
  --ring-size: clamp(2.85rem, 5.5cqw, 6rem);
  --gap: clamp(0.65rem, 1.7cqh, 1.75rem);
  font-size: clamp(0.8125rem, min(1.2cqw, 2.12cqh), 1.375rem);
  line-height: 1.25;
  min-height: 100%;
  grid-template-areas: 'combat' 'rift' 'summary' 'dungeons' 'work' 'jobs';
  grid-template-rows: auto auto auto auto auto 1fr;
}
.rift-area {
  grid-area: rift;
}
.summaries {
  grid-area: summary;
  padding: var(--gap) var(--activity-pad);
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.12fr) minmax(0, 1fr);
  column-gap: 0.65em;
}
.summary {
  @apply ui-focus grid items-center min-w-0 hover:text-accent;
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 0.85em;
  row-gap: 0.35em;
}
.summary > :first-child:not(b) {
  @apply row-span-2;
}
.summary > b {
  font-size: 1.08em;
}
.summary > b:first-child,
.summary > b:first-child + small {
  grid-column: 1/-1;
}
.complete {
  --ring-color: var(--colors-guaranteed);
}
.quest-icon {
  width: var(--ring-size);
  aspect-ratio: 1;
  background: color-mix(in srgb, var(--colors-accent) 9%, transparent);
}
.to-progress::after {
  content: '';
  position: absolute;
  inset: 0;
}
.work {
  grid-area: work;
}
.jobs {
  grid-area: jobs;
  border-top-width: 1px;
  background: color-mix(in srgb, var(--colors-raised) 28%, var(--colors-panel));
}
.panel {
  @apply flex flex-col min-w-0;
  padding: var(--gap) var(--activity-pad);
  row-gap: var(--gap);
}
.work {
  justify-content: center;
}
h2 > a {
  @apply flex items-center flex-wrap ui-focus text-strong font-bold hover:text-accent;
  column-gap: 0.55em;
  font-size: 1.16em;
}
h2 a > svg:first-child {
  @apply text-accent size-[1.1em]!;
}
h2 a > svg:last-child {
  @apply text-muted size-[1.1em]!;
}
small {
  @apply text-chip font-normal;
  font-size: max(0.625rem, 0.85em);
}
h2 small {
  font-size: max(0.625rem, 0.73em);
}
h2 span {
  font-size: max(0.625rem, 0.87em);
}
@container dashboard (width < 45rem) {
  .board {
    --gap: 1rem;
    --rift-height: 5rem;
    font-size: 0.8125rem;
  }
}
@container dashboard (width < 31rem) {
  .summaries {
    gap: 0.25em;
  }
  .summary {
    @apply flex flex-col text-center self-start gap-1;
  }
  .summary b {
    font-size: 1em;
  }
  .summary small {
    @apply justify-center;
  }
}
@container dashboard (width < 22rem) {
  .board {
    font-size: 0.75rem;
  }
}
@container dashboard ((width >= 45rem) and (height < 47rem)) or (width >= 62rem) {
  .board {
    grid-template-areas: 'combat jobs' 'rift jobs' 'summary jobs' 'dungeons jobs' 'work work';
    grid-template-columns: minmax(0, 1fr) clamp(15rem, 29%, 26.25rem);
    grid-template-rows: auto auto auto 1fr auto;
  }
  .jobs {
    border-width: 0 0 0 1px;
  }
}
@container dashboard (width >= 45rem) {
  .board.previous {
    grid-template-columns: minmax(0, 1fr) clamp(15rem, 29%, 26.25rem);
    grid-template-rows: auto auto auto 1fr auto;
    grid-template-areas: 'combat combat' 'rift rift' 'summary summary' 'dungeons dungeons' 'work jobs';
  }
  .previous .jobs {
    border-width: 1px 0 0 1px;
  }
}
@container dashboard (45rem <= width < 62rem) and (height < 47rem) {
  .board {
    --activity-pad: 0.75rem;
    --gap: 0.65rem;
  }
  .board.previous {
    --gap: 0.35rem;
    --rift-height: 4.75rem;
  }
  .summary {
    column-gap: 0.4em;
  }
  h2 > a {
    column-gap: 0.4em;
    font-size: 1.08em;
  }
  .summary small {
    font-size: 0.625rem;
  }
}
@container dashboard (width >= 31rem) and (height >= 28rem) {
  .summary > b {
    align-self: end;
  }
  .summary small {
    align-self: start;
  }
}
@container dashboard (45rem <= width < 62rem) and (47rem <= height < 62rem) {
  .board:not(.previous) {
    --rift-height: 11.5cqh;
    --gap: 0.75rem;
  }
}
@container dashboard (width >= 99rem) {
  .rift-area {
    --rift-font: clamp(1.125rem, 2.4cqw, 1.625rem);
    --activity-pad: clamp(1.5rem, 3.8cqw, 2.25rem);
  }
  .board,
  .board.previous {
    /* Size both flexible rows from the available space, even when the fourth abyss needs a taller row. */
    height: 100%;
    grid-template-areas: 'rift summary' 'combat combat' 'dungeons dungeons' 'work jobs';
    grid-template-columns: minmax(0, 0.96fr) minmax(0, 1fr);
    grid-template-rows: auto auto 1fr 1fr;
    --rift-height: min(16.5cqh, 15rem);
  }
  .board.previous {
    grid-template-columns: minmax(0, 0.98fr) minmax(0, 0.32fr) minmax(0, 0.7fr);
    grid-template-areas: 'rift summary summary' 'combat combat combat' 'dungeons dungeons dungeons' 'work work jobs';
    grid-template-rows: auto auto 1fr auto;
  }
  .jobs {
    border-top-width: 1px;
  }
}
@container dashboard (width >= 31rem) {
  :root[data-short] .board {
    --gap: 0.35em;
    --activity-pad: 0.625rem;
    --ring-size: clamp(1.75rem, 8.8cqh, 2.25rem);
    font-size: 0.6875rem;
    line-height: 1.15;
    grid-template-areas: 'rift summary summary' 'dungeons combat jobs' 'dungeons work jobs';
    grid-template-columns: 40% 29% 31%;
    grid-template-rows: auto 1fr 1.1fr;
  }
  :root[data-short] .work {
    border-left-width: 1px;
  }
  :root[data-short] .jobs {
    @apply min-h-0;
    contain: size;
    border-width: 1px 0 0 1px;
  }
  :root[data-short] .summaries {
    padding-block: 0.18em;
    gap: 0.32em;
  }
  :root[data-short] .summary {
    gap: 0.05em 0.2em;
    justify-content: center;
    grid-template-columns: auto auto;
  }
  :root[data-short] .summary > :first-child {
    grid-row: auto;
  }
  :root[data-short] .summary small {
    grid-column: 1/-1;
    text-align: center;
    justify-content: center;
  }
  :root[data-short] .quest-icon {
    width: 1.7em;
  }
  :root[data-short] h2 > a {
    font-size: 1.1em;
    column-gap: 0.18em;
  }
}
@container dashboard (31rem <= width < 40rem) {
  :root[data-short] .board {
    --activity-pad: 0.35rem;
    font-size: 0.625rem;
  }
  :root[data-short] .summary {
    font-size: 0.625rem;
  }
  :root[data-short] .summary small {
    column-gap: 0.2em;
  }
}
@container dashboard (31rem <= width < 40rem) and (height < 17rem) {
  :root[data-short] .board {
    --gap: 0.2em;
  }
  :root[data-short] .summaries {
    @apply p-0.5 gap-0.5;
    grid-template-columns: 1fr 1fr 0.9fr;
  }
  :root[data-short] .summary > b {
    font-size: 1em;
  }
}
</style>
