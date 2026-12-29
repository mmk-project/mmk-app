<script setup lang="ts">
import { countdown } from '@/lib/format'
import { computed, reactive, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import { TabsRoot, TabsList, TabsTrigger, TabsContent } from 'reka-ui'
import QuestFilter from './QuestFilter.vue'
import type { ArbeitBoard } from '@/types'
import type { QuestSection, QuestRow } from '@/lib/quests'
import { text, TABLES, type Lang } from '@/lib/localeText'
import QuestEntry from './QuestEntry.vue'

const props = defineProps<{
  locale: Lang
  phone: boolean
  now: number
  quests: QuestSection[] | null
  arbeit: ArbeitBoard | null
  jobs: QuestSection[] | null
  image: (key: string) => string | undefined
}>()
const labels = computed(() => TABLES[props.locale])
const root = ref<HTMLElement>()
const { width } = useElementSize(root)
const narrow = computed(
  () => props.phone || width.value < 40 * parseFloat(getComputedStyle(document.documentElement).fontSize),
)
const selected = reactive({ quest: 'all', job: 'all' })
const tab = ref('quest')
const filters = computed(() => ({
  quest: {
    open: labels.value['quests.notAccepted'],
    epic: labels.value['quests.epic'],
    character: labels.value['common.character'],
    guide: labels.value['quests.guide'],
    repeat: labels.value['quests.quests'],
    etc: labels.value['quests.regular'],
  },
  job: { easy: labels.value['quests.easy'], normal: labels.value['quests.normal'], hard: labels.value['quests.hard'] },
}))
const panes = computed(() => {
  const l = labels.value
  const names = (
    {
      'zh-TW': ['任務分類', '兼職難度'],
      ja: ['クエスト分類', 'アルバイト難易度'],
      en: ['Quest category', 'Job difficulty'],
    } as const
  )[props.locale]
  return (['quest', 'job'] as const).map((kind) => {
    const job = kind === 'job'
    const groups = (job ? props.jobs : props.quests)?.filter((group) => group.key !== 'done')
    const rows = groups?.flatMap((group) => group.rows)
    const matches = ({ source }: QuestRow, key: string) =>
      'difficulty' in source
        ? source.difficulty === key
        : key === 'open'
          ? source.status === 'open'
          : source.filter === key
    const options = [
      ['all', l['common.all']] as const,
      ...Object.entries(filters.value[kind]).filter(([key]) => rows?.some((row) => matches(row, key))),
    ]
    const choice = options.some(([key]) => key === selected[kind]) ? selected[kind] : 'all'
    const shown = (groups ?? [])
      .map((group) => ({
        id: group.key,
        title: l[group.title],
        rows: group.rows.filter((row) => choice === 'all' || matches(row, choice)),
      }))
      .filter((group) => group.rows.length)
    const count = !rows
      ? ''
      : job && props.arbeit
        ? props.arbeit.done + '/' + props.arbeit.rows.length
        : shown.reduce((n, group) => n + group.rows.length, 0)
    return {
      kind,
      choice,
      count,
      options,
      name: names[job ? 1 : 0],
      title: job ? l['quests.partTimeJobs'] : l['quests.quests'],
      empty: !rows ? (job ? l['quests.noJobData'] : l['common.noMissionData']) : !shown.length ? l['quests.empty'] : '',
      groups: shown,
    }
  })
})
</script>
<template>
  <div ref="root" class="h-full bg-panel">
    <TabsRoot v-model="tab" :unmount-on-hide="false" class="h-full flex flex-col">
      <div class="flex items-center border-b border-line-strong">
        <TabsList
          v-if="narrow"
          class="ctl-tabs flex min-w-0 max-w-62% shrink-0"
          :aria-label="labels['nav.questsAndJobs']"
        >
          <TabsTrigger v-for="pane in panes" :key="pane.kind" :value="pane.kind" class="ctl-tab !px-1.5 min-w-0"
            ><span class="truncate">{{ pane.title }}</span
            ><small class="tabular-nums">{{ pane.count }}</small></TabsTrigger
          >
        </TabsList>
        <template v-for="pane in panes" :key="pane.kind">
          <div
            v-show="!narrow || tab === pane.kind"
            class="flex items-center gap-2 px-2.5 py-1.5 min-w-0 flex-1"
            :class="{ 'even:border-l border-line-strong': !narrow }"
          >
            <h2 v-if="!narrow" class="shrink-0 font-semibold text-sm whitespace-nowrap">
              {{ pane.title }} <span class="text-accent">{{ pane.count }}</span>
            </h2>
            <QuestFilter
              v-if="pane.options.length > 1"
              :name="pane.name"
              :kind="pane.kind"
              :options="pane.options"
              :choice="pane.choice"
              @choose="selected[pane.kind] = $event"
            />
          </div>
        </template>
      </div>
      <div class="flex min-h-0 flex-1">
        <component
          :is="narrow ? TabsContent : 'section'"
          v-for="pane in panes"
          :key="pane.kind"
          v-bind="narrow ? { value: pane.kind, as: 'section' } : { 'aria-label': pane.title }"
          class="min-w-0 flex-1 flex flex-col"
          :class="{ 'border-l border-line-strong': !narrow && pane.kind === 'job' }"
        >
          <div :key="pane.choice" class="ui-scroll flex-1">
            <p v-if="pane.empty" class="hint p-3">{{ pane.empty }}</p>
            <p v-if="pane.kind === 'job' && arbeit?.stale" class="text-xs text-warn p-2">
              {{ labels['quests.boardRenewed'] }}
            </p>
            <section v-for="group in pane.groups" :key="group.id">
              <h3 class="ctl-row-compact px-3 flex items-center text-xs text-chip bg-raised border-b border-line gap-2">
                {{ group.title }} <span>{{ group.rows.length }}</span>
              </h3>
              <ul>
                <QuestEntry
                  v-for="row in group.rows"
                  :key="row.quest"
                  :row="row.source"
                  :locale="locale"
                  :now="now"
                  :image="image"
                  :distance="row.distance"
                  :filters="filters[pane.kind]"
                />
              </ul>
            </section>
          </div>
          <p v-if="pane.kind === 'job' && arbeit?.next" class="text-xs text-right p-2 text-muted border-t border-line">
            {{ text(locale, 'quests.renewsIn', { time: countdown(arbeit.next - now) }) }}
          </p>
        </component>
      </div>
    </TabsRoot>
  </div>
</template>
<style scoped>
[hidden] {
  display: none;
}
</style>
