<script setup lang="ts">
import { computed } from 'vue'
import { AvatarFallback, AvatarImage, AvatarRoot } from 'reka-ui'
import ActivityHeader from '@/components/ActivityHeader.vue'
import ActivityMeter from '@/components/ActivityMeter.vue'
import RiftSchedule from '@/components/RiftSchedule.vue'
import UiIcon from '@/components/UiIcon.vue'
import { workBoard } from '@/components/widgets'
import { useActivityPage } from '@/lib/activityPage'
import { shortStationName } from '@/lib/altering'
import { countdown } from '@/lib/format'
import { lang, t } from '@/lib/i18n'
import { activeGroups, arbeitLog, questLog, type QuestRow } from '@/lib/quests'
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

const previewLimit = 6
type Detail = { title: string; value: string; secondary?: boolean; member?: string; locked?: boolean }

// ProgressNow refreshes periodically. A deadline can pass between two replies.
function stale(list: { stale: boolean; reset: number }) {
  return list.stale || (list.reset > 0 && list.reset <= now.value)
}

function pending(rows: QuestRow[]) {
  const visible = []
  for (const row of rows) {
    if (!row.title || row.expired || (row.deadline && row.deadline <= now.value)) continue
    visible.push(row)
    if (visible.length === previewLimit) break
  }
  return visible
}

// Keep names and game text off the countdown tick.
const missions = computed(() => {
  const current = charNow.value
  if (!received.value?.missions || !current) return
  return (['daily', 'weekly'] as const).map((key) => {
    const list = current[key]
    const { rows, done } = missionProgress(list, prefs.hideMembershipMissions)
    const available = rows.filter((row) => names.names.missions[row.key]?.title)
    // Tall desktops append completed, then locked missions after actionable rows.
    const details: Detail[] = available
      .sort((a, b) => Number(a.locked) - Number(b.locked) || Number(a.done) - Number(b.done))
      .slice(0, 2 * previewLimit)
      .map((row) => {
        const entry = names.names.missions[row.key]!
        const member = row.locked
          ? t('progress.noMembership', { name: entry.membershipName || t('progress.member') })
          : row.membership
            ? t('progress.member')
            : undefined
        return {
          title: entry.title,
          value:
            row.done && !row.locked
              ? t(row.rewarded ? 'quests.completed' : 'altering.ready')
              : row.count + ' / ' + (row.goal ?? '?'),
          secondary: row.done || row.locked,
          member,
          locked: row.locked,
        }
      })
    return {
      title: t(key === 'daily' ? 'progress.dailyMissions' : 'progress.weeklyMissions'),
      count: done,
      max: rows.length,
      reset: list.reset,
      stale: list.stale,
      details,
    }
  })
})
const progress = computed(() => {
  const current = charNow.value
  if (!missions.value || !current) return
  const records = dungeonRecords(char.value?.records, names.names, current, now.value)
  const dungeons = dungeonProgress(records)
  const details: Detail[] = []
  if (records?.holes && !stale(current.daily)) {
    details.push({ title: t('progress.blackHoles'), value: t('progress.today', records.holes.today) })
  }
  if (records && !stale(current.weekly)) {
    const { summon, abyss, raids } = records
    if (summon) details.push({ title: t('progress.summoningBarrier'), value: t('progress.week', summon) })
    if (abyss)
      details.push({ title: t('progress.abyss'), value: t('progress.week', { used: abyss.taken, max: abyss.max }) })
    for (const raid of raids) {
      if (details.length >= previewLimit) break
      if (raid.name)
        details.push({
          title: raid.name,
          value: raid.difficulties.length
            ? raid.difficulties.map((d) => d.name).join(' / ') || t('quests.completed')
            : t('progress.notCleared'),
        })
    }
  }
  return [
    ...missions.value,
    {
      title: t('progress.dungeons'),
      count: dungeons?.count ?? 0,
      max: dungeons?.max ?? 0,
      reset: 0,
      stale: false,
      details,
    },
  ]
})
const quests = computed(() => {
  if (!received.value?.quests) return
  const active = activeGroups(questLog(charNow.value?.quests ?? null))
  if (!active) return
  return {
    accepted: active.find((group) => group.key === 'accepted')?.rows ?? [],
    open: active.find((group) => group.key === 'open')?.rows.length ?? 0,
  }
})
const jobs = computed(() => received.value?.quests && charNow.value?.arbeit)
const acceptedJobs = computed(() => {
  if (!jobs.value || jobs.value.stale) return []
  return arbeitLog(jobs.value).find((group) => group.key === 'accepted')?.rows ?? []
})
const work = computed(() => {
  if (!received.value?.altering) return
  const { latest, facilities, board } = workBoard(store.progress, names.names, names.iconsReady, now.value)
  if (!latest) return
  return board.all.map(({ facility, done, left, works }, index) => {
    // Use named works directly. The widget falls back to numeric item IDs.
    const counts = new Map<string, number>()
    for (const { name } of works) {
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    const station = facilities[index]!
    return {
      ...station,
      facility,
      done,
      left,
      items: [...counts].slice(0, previewLimit),
      shortName: shortStationName(station.name, lang.value),
    }
  })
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
    <RiftSchedule dashboard class="bg-panel px-3 py-2 short:py-1" />
    <div class="board grid grid-cols-1 border-t border-line-strong bg-panel">
      <div class="activities min-w-0">
        <section>
          <h2>
            <a href="#/progress" draggable="false">
              <UiIcon name="tasks" />{{ t('nav.dailyWeekly') }}<UiIcon name="chevron" class="-rotate-90 ml-auto" />
            </a>
          </h2>
          <div v-if="progress">
            <div v-for="row in progress" :key="row.title" class="summary">
              <div class="flex items-center flex-wrap gap-x-2">
                <span class="font-medium text-strong">{{ row.title }}</span>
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
                class="h-1 mt-0.5 bg-line-strong rounded overflow-hidden"
                :count="row.count"
                :max="row.max"
                :done="row.count === row.max"
                :aria-label="row.title"
              />
              <p v-if="stale(row)" class="mt-1 text-warn text-xs">{{ t('progress.resetPending') }}</p>
              <ul v-else-if="row.details.length">
                <li v-for="(item, i) in row.details" :key="i" class="detail" :class="{ secondary: item.secondary }">
                  <span
                    v-if="item.member"
                    role="img"
                    :title="item.member"
                    :aria-label="item.member"
                    class="rounded-sm bg-chest text-on-accent self-center"
                    :class="{ 'opacity-60': item.locked }"
                  >
                    <UiIcon name="member" :size="14" class="stroke-3" />
                  </span>
                  <span class="flex-1 min-w-0 wrap-anywhere">{{ item.title }}</span>
                  <span class="text-muted text-right max-w-1/2 wrap-anywhere">{{ item.value }}</span>
                </li>
              </ul>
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
          <div v-if="received?.quests">
            <div v-if="quests" class="summary">
              <div class="flex items-center gap-x-3 flex-wrap">
                <span class="mr-auto font-medium text-strong">{{ t('quests.quests') }}</span>
                <span class="text-chip"
                  >{{ t('quests.progress') }} <strong>{{ quests.accepted.length }}</strong></span
                >
                <span class="text-chip"
                  >{{ t('quests.notAccepted') }} <strong>{{ quests.open }}</strong></span
                >
              </div>
              <ul v-if="quests.accepted.length">
                <li v-for="quest in pending(quests.accepted)" :key="quest.instance" class="detail flex-wrap">
                  <div class="flex-1 min-w-0 wrap-anywhere">
                    <span>{{ quest.title }}</span>
                    <span v-if="quest.phase === 'ready'" class="ml-2 text-guaranteed">{{ t('quests.ready') }}</span>
                    <p v-if="quest.sub" class="extra text-muted text-xs">{{ quest.sub }}</p>
                  </div>
                  <span v-if="quest.deadline" class="text-muted">{{
                    t('quests.timeLeft', { time: countdown(quest.deadline - now) })
                  }}</span>
                  <p
                    v-for="(goal, i) in quest.objectives.slice(0, 2)"
                    :key="i"
                    class="objective basis-full text-xs text-muted gap-2"
                  >
                    <span class="flex-1 min-w-0 wrap-anywhere">{{ goal.text }}</span>
                    <span
                      >{{ goal.count }}<template v-if="goal.goal"> / {{ goal.goal }}</template></span
                    >
                  </p>
                </li>
              </ul>
            </div>
            <p v-else class="ui-empty">{{ t('common.noMissionData') }}</p>
            <div v-if="jobs" class="summary">
              <div class="flex items-center gap-x-2 flex-wrap">
                <span class="font-medium text-strong">{{ t('quests.partTimeJobs') }}</span>
                <span v-if="jobs.next" class="text-xs text-muted">
                  {{ t('quests.renewsIn', { time: countdown(jobs.next - now) }) }}
                </span>
                <span class="ml-auto text-chip">
                  {{ t('quests.completed') }} <strong>{{ jobs.done }}/{{ jobs.rows.length }}</strong>
                </span>
              </div>
              <p v-if="jobs.stale || (jobs.next && jobs.next <= now)" class="text-warn text-xs">
                {{ t('quests.boardRenewed') }}
              </p>
              <ul v-else-if="acceptedJobs.length">
                <li v-for="job in pending(acceptedJobs)" :key="job.quest" class="detail">
                  <div class="flex-1 min-w-0 wrap-anywhere">
                    <span>{{ job.title }}</span>
                    <p v-if="job.sub" class="extra text-muted text-xs">{{ job.sub }}</p>
                  </div>
                  <span v-if="job.deadline" class="text-muted">{{
                    t('quests.timeLeft', { time: countdown(job.deadline - now) })
                  }}</span>
                </li>
              </ul>
            </div>
            <p v-else class="ui-empty">{{ t('quests.noJobData') }}</p>
          </div>
          <p v-else class="ui-empty">{{ t('common.waitingUpdate') }}</p>
        </section>
      </div>
      <section class="processing">
        <h2>
          <a href="#/altering" :aria-label="t('common.processing')" draggable="false">
            <UiIcon name="hammer" />{{ t('common.processing') }}
            <span class="text-xs font-normal text-muted">{{ t('common.accountWide') }}</span>
            <UiIcon name="chevron" class="-rotate-90 ml-auto" />
          </a>
        </h2>
        <div v-if="work">
          <div v-for="row in work" :key="row.facility" data-testid="station" class="station summary">
            <div class="flex items-center gap-2">
              <AvatarRoot class="grid place-items-center size-5 shrink-0 text-muted" aria-hidden="true">
                <AvatarImage v-if="row.image" :src="row.image" alt="" class="size-full object-contain" />
                <AvatarFallback as-child><UiIcon name="pickaxe" /></AvatarFallback>
              </AvatarRoot>
              <span class="station-name flex-1 min-w-0 wrap-anywhere font-medium text-strong" :title="row.name">
                <template v-if="row.shortName">
                  <span class="full">{{ row.name }}</span>
                  <span class="short">{{ row.shortName }}</span>
                </template>
                <template v-else>{{ row.name }}</template>
              </span>
              <span v-if="row.capacity != null || row.works.length" class="text-muted text-xs">
                {{ t('dashboard.slots') }}
                <span class="text-chip"
                  >{{ row.works.length }}/{{ row.capacity == null ? '?' : row.displaySlots }}</span
                >
              </span>
              <div class="end flex flex-wrap gap-x-2 items-center justify-end text-right">
                <strong v-if="row.done" class="block text-guaranteed">{{
                  t('dashboard.ready', { count: row.done })
                }}</strong>
                <span v-if="row.left" class="text-accent whitespace-nowrap">{{ countdown(row.left) }}</span>
                <span v-else-if="!row.done" class="text-muted">{{
                  t(row.capacity == null ? 'altering.unknownSlots' : 'dashboard.idle')
                }}</span>
              </div>
            </div>
            <ul v-if="row.items.length" class="pl-7">
              <li v-for="[name, count] in row.items" :key="name" class="detail">
                <span class="flex-1 min-w-0 wrap-anywhere">{{ name }}</span>
                <span class="text-muted">× {{ count }}</span>
              </li>
            </ul>
          </div>
        </div>
        <p v-else class="ui-empty">{{ t(received?.altering ? 'dashboard.noWorkData' : 'common.waitingUpdate') }}</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.dashboard {
  container: dashboard / size;
}
.board section {
  @apply min-w-0;
}
h2 > a {
  @apply flex gap-2 items-center px-3 py-1 ctl-row text-strong font-semibold bg-raised hover:bg-hover ui-focus short:(ctl-row-compact text-sm);
}
h2 svg:first-child {
  @apply text-accent;
}
h2 svg:last-child {
  @apply text-muted;
}
.summary {
  @apply px-3 py-1.5 border-b border-line last:border-b-0 short:(px-2 py-1);
}
.detail {
  @apply hidden gap-x-2 items-baseline pt-1 text-3.25 text-chip;
}
.objective,
.extra {
  @apply hidden;
}
.station-name {
  container: station / inline-size;
}
.station-name .short {
  @apply hidden;
}
@container station (width < 9.5rem) {
  .station-name .full {
    @apply hidden;
  }
  .station-name .short {
    @apply inline;
  }
}
.end {
  @apply w-20 text-3.25 leading-tight shrink-0;
}
[data-theme='warm'] .station img {
  filter: brightness(0.26) sepia(0.36);
}
@container dashboard (width < 38rem) {
  .summary {
    @apply py-1;
  }
}
@container dashboard (width >= 38rem) {
  .board {
    grid-template-columns: 1fr 1.1fr;
  }
  .processing {
    @apply border-l border-line-strong;
  }
}
@container dashboard (width >= 64rem) {
  .board {
    grid-template-columns: 1fr 1fr 1.12fr;
  }
  .activities {
    display: contents;
  }
  .activities > section + section {
    @apply border-l border-line-strong;
  }
}
@container dashboard (width >= 48rem) {
  .end {
    @apply w-36 text-sm;
  }
}
/* Keep summaries first on phones. Larger boards expose more rows in place. */
@container dashboard (height >= 46rem) or ((width >= 38rem) and (height >= 30rem)) {
  .detail:first-child {
    @apply flex;
  }
}
@container dashboard (width >= 38rem) and (height >= 35rem) {
  .detail:nth-child(-n + 2) {
    @apply flex;
  }
}
@container dashboard (width >= 38rem) and (height >= 41rem) {
  .detail:nth-child(-n + 3) {
    @apply flex;
  }
  .extra {
    @apply block;
  }
}
@container dashboard ((width >= 38rem) and (height >= 52rem)) or ((width >= 64rem) and (height >= 41rem)) {
  .detail:nth-child(-n + 6) {
    @apply flex;
  }
}
.detail.secondary {
  @apply hidden text-muted;
}
@container dashboard (width >= 64rem) and (height >= 56rem) {
  .detail,
  .detail.secondary,
  .objective {
    @apply flex;
  }
}
</style>
