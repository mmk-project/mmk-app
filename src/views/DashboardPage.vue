<script setup lang="ts">
import { computed } from 'vue'
import { AvatarFallback, AvatarImage, AvatarRoot } from 'reka-ui'
import ActivityHeader from '@/components/ActivityHeader.vue'
import ActivityMeter from '@/components/ActivityMeter.vue'
import RiftSchedule from '@/components/RiftSchedule.vue'
import UiIcon from '@/components/UiIcon.vue'
import { workBoard } from '@/components/widgets'
import { useActivityPage } from '@/lib/activityPage'
import { countdown } from '@/lib/format'
import { lang, t } from '@/lib/i18n'
import { activeGroups, questLog } from '@/lib/quests'
import { dungeonProgress, dungeonRecords, missionProgress } from '@/lib/records'
import { useAppStore } from '@/stores/app'
import { useNamesStore } from '@/stores/names'
import { usePrefsStore } from '@/stores/prefs'

const { store, chars, char, pick, charNow, now } = useActivityPage()
const app = useAppStore()
const names = useNamesStore()
const prefs = usePrefsStore()
const received = computed(() => app.status.received)
// Missions, general records and the processing queue can arrive independently.
const people = computed(() =>
  chars.value.map(({ id, name, updated, records }) => ({
    id,
    name: name || t('common.nameUnknown'),
    updated: Math.max(updated, records?.updated ?? 0, records?.alteringUpdated ?? 0),
  })),
)
const progress = computed(() => {
  const current = charNow.value
  if (!received.value?.missions || !current) return
  const rows = (['daily', 'weekly'] as const).map((key) => {
    const list = current[key]
    const { rows, done } = missionProgress(list, prefs.hideMembershipMissions)
    return {
      title: t(key === 'daily' ? 'progress.dailyMissions' : 'progress.weeklyMissions'),
      count: done,
      max: rows.length,
      reset: list.reset,
      stale: list.stale,
    }
  })
  const dungeons = dungeonProgress(dungeonRecords(char.value?.records, names.names, current, now.value))
  rows.push({
    title: t('progress.dungeons'),
    count: dungeons?.count ?? 0,
    max: dungeons?.max ?? 0,
    reset: 0,
    stale: false,
  })
  return rows
})
const quests = computed(() => {
  if (!received.value?.quests) return
  const active = activeGroups(questLog(charNow.value?.quests ?? null))
  if (!active) return
  return {
    accepted: active.find((group) => group.key === 'accepted')?.rows.length ?? 0,
    open: active.find((group) => group.key === 'open')?.rows.length ?? 0,
  }
})
const jobs = computed(() => received.value?.quests && charNow.value?.arbeit)
const work = computed(() => {
  if (!received.value?.altering) return
  const { latest, facilities, board } = workBoard(store.progress, names.names, names.iconsReady, now.value)
  if (!latest) return
  return board.all.map(({ facility, done, left }, index) => ({ ...facilities[index]!, facility, done, left }))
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
    />
    <strong v-else>{{ t('nav.dashboard') }}</strong>
  </Teleport>
  <div class="dashboard mx-auto max-w-360 h-full text-sm tabular-nums short:text-xs" data-testid="dashboard">
    <div class="board grid grid-cols-1 gap-px bg-line-strong">
      <RiftSchedule class="col-span-full bg-panel p-3 lg:px-5 lg:py-5 short:py-1.5" />
      <section>
        <h2>
          <a href="#/progress" draggable="false">
            <UiIcon name="tasks" />{{ t('nav.dailyWeekly') }}<UiIcon name="chevron" class="-rotate-90 ml-auto" />
          </a>
        </h2>
        <div v-if="progress" class="rows">
          <div v-for="row in progress" :key="row.title" class="summary">
            <div class="flex items-center flex-wrap gap-x-2">
              <span>{{ row.title }}</span>
              <span v-if="row.reset" class="text-xs text-muted">
                {{ t('progress.resetsIn', { time: countdown(row.reset - now) }) }}
              </span>
              <strong v-if="row.max" class="ml-auto text-base short:text-sm text-accent"
                >{{ row.count }}/{{ row.max }}</strong
              >
              <span v-else class="ml-auto text-xs text-muted">{{ t('common.waitingUpdate') }}</span>
            </div>
            <ActivityMeter
              v-if="row.max"
              class="h-1 mt-1.5 short:mt-1 bg-line-strong rounded overflow-hidden"
              :count="row.count"
              :max="row.max"
              :done="row.count === row.max"
              :aria-label="row.title"
            />
            <p v-if="row.stale" class="mt-1 text-warn text-xs">{{ t('progress.resetPending') }}</p>
          </div>
        </div>
        <p v-else class="ui-empty">{{ t(received?.missions ? 'common.noMissionData' : 'common.waitingUpdate') }}</p>
      </section>

      <section>
        <h2>
          <a href="#/quests" draggable="false">
            <UiIcon name="list" />{{ t('nav.questsAndJobs') }}<UiIcon name="chevron" class="-rotate-90 ml-auto" />
          </a>
        </h2>
        <div v-if="received?.quests" class="rows">
          <div v-if="quests" class="summary flex items-center gap-x-3 flex-wrap">
            <span class="mr-auto">{{ t('quests.quests') }}</span>
            <span class="text-chip"
              >{{ t('quests.progress') }} <strong>{{ quests.accepted }}</strong></span
            >
            <span class="text-chip"
              >{{ t('quests.notAccepted') }} <strong>{{ quests.open }}</strong></span
            >
          </div>
          <p v-else class="ui-empty">{{ t('common.noMissionData') }}</p>
          <div v-if="jobs" class="summary">
            <div class="flex items-center gap-x-2 flex-wrap">
              <span>{{ t('quests.partTimeJobs') }}</span>
              <span v-if="jobs.next" class="text-xs text-muted">
                {{ t('quests.renewsIn', { time: countdown(jobs.next - now) }) }}
              </span>
              <span class="ml-auto text-chip">
                {{ t('quests.completed') }} <strong>{{ jobs.done }}/{{ jobs.rows.length }}</strong>
              </span>
            </div>
            <p v-if="jobs.stale" class="text-warn text-xs">{{ t('quests.boardRenewed') }}</p>
          </div>
          <p v-else class="ui-empty">{{ t('quests.noJobData') }}</p>
        </div>
        <p v-else class="ui-empty">{{ t('common.waitingUpdate') }}</p>
      </section>

      <section class="processing">
        <h2>
          <a href="#/altering" :aria-label="t('common.processing')" draggable="false">
            <UiIcon name="hammer" />{{ t('common.processing') }}
            <span class="text-xs font-normal text-muted">{{ t('common.accountWide') }}</span>
            <UiIcon name="chevron" class="-rotate-90 ml-auto" />
          </a>
        </h2>
        <div v-if="work" class="rows">
          <div
            v-for="row in work"
            :key="row.facility"
            data-testid="station"
            class="station summary flex items-center gap-2"
          >
            <AvatarRoot class="grid place-items-center size-6 short:size-5 shrink-0 text-muted" aria-hidden="true">
              <AvatarImage v-if="row.image" :src="row.image" alt="" class="size-full object-contain" />
              <AvatarFallback as-child><UiIcon name="pickaxe" /></AvatarFallback>
            </AvatarRoot>
            <span class="flex-1 min-w-0 wrap-anywhere">{{ row.name }}</span>
            <span v-if="row.capacity != null || row.works.length" class="text-muted text-xs">
              {{ t('dashboard.slots') }}
              <span class="text-chip">{{ row.works.length }}/{{ row.capacity == null ? '?' : row.displaySlots }}</span>
            </span>
            <div class="end text-right">
              <strong v-if="row.done" class="block text-guaranteed">{{
                t('dashboard.ready', { count: row.done })
              }}</strong>
              <span v-if="row.left" class="text-accent">{{ countdown(row.left) }}</span>
              <span v-else-if="!row.done" class="text-muted">{{
                t(row.capacity == null ? 'altering.unknownSlots' : 'dashboard.idle')
              }}</span>
            </div>
          </div>
        </div>
        <p v-else class="ui-empty">{{ t(received?.altering ? 'dashboard.noWorkData' : 'common.waitingUpdate') }}</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.dashboard {
  container: dashboard / inline-size;
}
.board > section {
  @apply min-w-0 bg-panel;
}
.board > section:not(:first-child) {
  @apply flex flex-col;
}
h2 > a {
  @apply flex gap-2 items-center px-3 py-2 ctl-row text-strong font-semibold bg-raised hover:bg-hover ui-focus short:(py-1 ctl-row-compact text-sm);
}
h2 svg:first-child {
  @apply text-accent;
}
h2 svg:last-child {
  @apply text-muted;
}
.rows {
  @apply grid auto-rows-fr flex-1;
}
.summary {
  @apply px-3 py-2 content-center border-b border-line last:border-b-0 short:(px-2 py-1);
}
.end {
  @apply w-20 text-3.25;
}
[data-theme='warm'] .station img {
  filter: brightness(0.26) sepia(0.36);
}
@container dashboard (width >= 40rem) {
  .board {
    @apply grid-cols-2;
  }
  .board:has(.station) {
    grid-template-rows: auto 3fr 2fr;
    min-height: min(100%, 43rem);
  }
  .processing {
    grid-area: 2 / 2 / 4 / 3;
  }
  .station {
    @apply short:py-0.5;
  }
  .end {
    @apply short:(text-xs leading-tight);
  }
}
@container dashboard (width >= 55rem) {
  .summary {
    @apply py-3 px-4;
  }
  h2 > a {
    @apply px-4 py-3 text-base;
  }
  .end {
    @apply w-25 text-sm;
  }
}
</style>
