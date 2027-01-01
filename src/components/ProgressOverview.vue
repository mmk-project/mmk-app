<script setup lang="ts">
import OptionSwitch from './OptionSwitch.vue'
import ActivityMeter from './ActivityMeter.vue'
import UiIcon from './UiIcon.vue'
import { countdown } from '@/lib/format'
import { computed, onBeforeUnmount, ref, useTemplateRef, type ObjectDirective } from 'vue'
import AutoFitText from './AutoFitText.vue'
import { createReusableTemplate, useElementSize } from '@vueuse/core'
import { AvatarRoot, AvatarImage } from 'reka-ui'
import { text, TABLES, type Lang } from '@/lib/localeText'
import type { MissionList, MissionEntry, MissionRow } from '@/types'
import { dungeonProgress, missionProgress, type dungeonRecords } from '@/lib/records'

const props = defineProps<{
  phone: boolean
  locale: Lang
  now: number
  daily: MissionList
  weekly: MissionList
  missions: Record<number, MissionEntry>
  image: (key: string) => string | undefined
  records: ReturnType<typeof dungeonRecords>
}>()
const hide = defineModel<boolean>('hide', { required: true })
const lacking = computed(() => [props.daily, props.weekly].some((list) => list.rows.some((row) => row.locked)))
const [DefineGroupIcon, GroupIcon] = createReusableTemplate<{ name: 'location' | 'raid' | 'abyss' }>()
const labels = computed(() => TABLES[props.locale])
const claimed = computed(() => ({ 'zh-TW': '已領取', ja: '受取済み', en: 'Claimed' })[props.locale])
function status(row: MissionRow, entry?: MissionEntry) {
  if (row.locked)
    return {
      key: 'member',
      text: text(props.locale, 'progress.noMembership', {
        name: entry?.membershipName || labels.value['progress.member'],
      }),
    }
  if (row.rewarded) return { key: 'claimed', text: claimed.value }
  if (row.done) return { key: 'claim', text: labels.value['altering.ready'] }
}
const lists = computed(() =>
  (['daily', 'weekly'] as const).map((kind) => {
    const list = props[kind]
    const progress = missionProgress(list, hide.value)
    const rows = progress.rows.map((m) => {
      const entry = props.missions[m.key]
      return {
        ...m,
        title: entry?.title || text(props.locale, 'progress.missionN', { n: m.key }),
        status: status(m, entry),
      }
    })
    const remaining = countdown(list.reset - props.now)
    return {
      kind,
      title: labels.value[kind === 'daily' ? 'progress.dailyMissions' : 'progress.weeklyMissions'],
      rows,
      done: progress.done,
      stale: list.stale,
      reset: list.reset ? text(props.locale, 'progress.resetsIn', { time: remaining }) : '',
    }
  }),
)
const dungeons = computed(() => {
  const r = props.records
  const summary = dungeonProgress(r)
  if (!r || !summary) return
  const fields = []
  if (r.holes) {
    const name = labels.value['progress.blackHoles']
    const icon = r.dimensionHoleIcon && 'field/' + r.dimensionHoleIcon
    fields.push(
      { key: 'today', name, icon, ...r.holes.today, value: text(props.locale, 'progress.today', r.holes.today) },
      { key: 'week', name, icon, ...r.holes.total, value: text(props.locale, 'progress.week', r.holes.total) },
    )
  }
  if (r.summon) {
    fields.push({
      key: 'summon',
      ...r.summon,
      name: labels.value['progress.summoningBarrier'],
      value: text(props.locale, 'progress.week', r.summon),
      icon: r.summonCircleIcon && 'field/' + r.summonCircleIcon,
    })
  }
  return {
    ...r,
    ...summary,
    fields: fields.map((field) => ({ ...field, full: field.max > 0 && field.used >= field.max })),
  }
})
// Parallel columns use their longest list. In the stacked layout, the two
// upper dungeon groups share a row and abyss entries are paired below them.
const { height: riftHeight } = useElementSize(useTemplateRef<HTMLElement>('riftContent'), undefined, {
  box: 'border-box',
})
const tracks = computed(() => {
  const missions = Math.max(...lists.value.map((l) => l.rows.length + (l.stale ? 1 : 0)))
  const d = dungeons.value
  if (!d) return { wide: Math.max(2, missions), stacked: 2 + missions }
  const fields = d.fields.length + 1
  const raids = d.raids.length ? d.raids.length + 1 : 0
  return {
    wide: Math.max(missions, fields + raids + (d.abyss ? 1 + d.abyss.groups.length : 0)),
    stacked: missions + Math.max(fields, raids) + (d.abyss ? 1 + Math.ceil(d.abyss.groups.length / 2) : 0),
  }
})
const missionHeaders = useTemplateRef<HTMLElement[]>('missionHeaders')
const { height: missionHeader } = useElementSize(
  computed(() => missionHeaders.value?.[0]),
  undefined,
  { box: 'border-box' },
)
const { height: dungeonHeader } = useElementSize(useTemplateRef<HTMLElement>('dungeonHeader'), undefined, {
  box: 'border-box',
})

// Observe intrinsic content only. Measuring the equalized rows would prevent them from shrinking.
const rowHeight = ref(0)
const heights = new Map<Element, number>()
function syncHeight() {
  rowHeight.value = Math.ceil(Math.max(0, ...heights.values()))
}
const observer = new ResizeObserver((entries) => {
  for (const entry of entries) {
    heights.set(entry.target, entry.borderBoxSize[0]!.blockSize)
  }
  syncHeight()
})
const vMeasureRow: ObjectDirective<HTMLElement> = {
  mounted(el) {
    observer.observe(el, { box: 'border-box' })
  },
  unmounted(el) {
    observer.unobserve(el)
    heights.delete(el)
    syncHeight()
  },
}
onBeforeUnmount(() => observer.disconnect())

</script>
<template>
  <DefineGroupIcon v-slot="{ name }">
    <AvatarRoot
      v-if="image('field/' + name)"
      class="inline-grid size-4 shrink-0 place-items-center empty:hidden"
      aria-hidden="true"
    >
      <AvatarImage :src="image('field/' + name)!" alt="" class="field-art size-full object-contain" />
    </AvatarRoot>
  </DefineGroupIcon>
  <div
    :class="{ phone }"
    :style="{
      '--content-height': rowHeight + 'px',
      '--mission-header': missionHeader + 'px',
      '--dungeon-header': dungeonHeader + 'px',
      '--rift-height': riftHeight + 1 + 'px',
      '--wide-rows': tracks.wide,
      '--stacked-rows': tracks.stacked,
    }"
    class="overview h-full min-w-0 bg-panel tabular-nums text-sm"
  >
    <div class="board grid grid-cols-6 gap-x-px bg-muted/50" data-testid="overview">
      <section data-testid="dungeons" class="dungeons">
        <header ref="dungeonHeader">
          <h2>{{ labels['progress.dungeons'] }}</h2>
          <template v-if="dungeons"
            ><strong class="text-accent">{{ dungeons.count }}/{{ dungeons.max }}</strong>
            <ActivityMeter
              class="level"
              :count="dungeons.count"
              :max="dungeons.max"
              :aria-label="labels['progress.dungeons']"
            />
          </template>
          <label
            v-if="lacking"
            class="ml-auto flex items-center gap-1 text-2.5 text-chip cursor-pointer font-normal leading-tight"
          >
            <OptionSwitch
              data-testid="hide-locked"
              size="small"
              v-model="hide"
              :aria-label="labels['settings.progress.hideMembership']"
            />
            {{ labels['settings.progress.hideMembership'] }}
          </label>
        </header>
        <div class="dungeon-groups">
          <div class="fields">
            <h3>
              <span v-measure-row class="row-content"
                ><GroupIcon name="location" />{{ labels['progress.huntingGrounds'] }}</span
              >
            </h3>
            <ul v-if="dungeons">
              <li v-for="field in dungeons.fields" :key="field.key" :class="{ 'text-muted': field.full }">
                <span v-measure-row class="row-content relative">
                  <ActivityMeter
                    v-if="field.max > 0"
                    class="level bg-line-strong bg-clip-content [padding-inline:inherit]"
                    :count="field.used"
                    :max="field.max"
                    :muted="field.full"
                    :aria-label="field.name + ' ' + field.value"
                  />
                  <AvatarRoot class="thumb" :class="{ 'grayscale opacity-60': field.full }" aria-hidden="true"
                    ><AvatarImage
                      v-if="field.icon && image(field.icon)"
                      :src="image(field.icon)!"
                      alt=""
                      class="field-art size-full object-contain"
                  /></AvatarRoot>
                  <AutoFitText class="flex-1" :text="field.name" :title="field.name" /><span>{{ field.value }}</span>
                </span>
              </li>
            </ul>
          </div>
          <div v-if="$slots.rift" class="rift-row col-span-full border-b border-line-strong bg-panel grid items-center">
            <div ref="riftContent" class="min-w-0 py-1 px-1.5">
              <slot name="rift" />
            </div>
          </div>
          <p v-if="!dungeons" class="empty col-span-full text-muted text-2.5">
            <span class="row-content" v-measure-row>{{ labels['progress.noDungeonData'] }}</span>
          </p>
          <div v-if="dungeons?.raids.length" class="raids">
            <h3>
              <span v-measure-row class="row-content"><GroupIcon name="raid" />{{ labels['progress.raids'] }}</span>
            </h3>
            <ul>
              <li v-for="raid in dungeons.raids" :key="raid.key">
                <span v-measure-row class="row-content">
                  <AvatarRoot class="thumb" aria-hidden="true"
                    ><AvatarImage
                      v-if="raid.icon && image('raid/' + raid.icon)"
                      :src="image('raid/' + raid.icon)!"
                      class="size-full object-cover object-[60%_20%] [object-view-box:inset(0_23%_52%_43%)]"
                      alt=""
                  /></AvatarRoot>
                  <AutoFitText class="flex-1" :text="raid.name" :title="raid.name" />
                  <span class="wrap-anywhere" :title="raid.difficulties.map((d) => d.name).join(' / ') || undefined">
                    <template v-if="!raid.difficulties.length">{{ labels['progress.notCleared'] }}</template>
                    <template v-for="({ name, color }, i) in raid.difficulties" :key="name">
                      {{ i ? ' / ' : '' }}<span :class="{ difficulty: color }" :style="{ '--difficulty': color }">{{
                        name || (raid.difficulties.length === 1 ? claimed : '')
                      }}</span>
                    </template>
                  </span>
                </span>
              </li>
            </ul>
          </div>
          <div v-if="dungeons?.abyss" class="col-span-full">
            <h3>
              <span v-measure-row class="row-content">
                <GroupIcon name="abyss" />{{ labels['progress.abyss']
                }}<span class="ml-auto"
                  >{{ labels['progress.weeklyReward'] }} {{ dungeons.abyss.taken }}/{{ dungeons.abyss.max }}</span
                >
              </span>
            </h3>
            <ul class="depths">
              <li v-for="area in dungeons.abyss.groups" :key="area.key">
                <span v-measure-row class="row-content">
                  <AvatarRoot class="thumb" aria-hidden="true"
                    ><AvatarImage
                      v-if="area.icon && image('abyss/' + area.icon)"
                      :src="image('abyss/' + area.icon)!"
                      alt=""
                      class="size-full object-cover"
                  /></AvatarRoot>
                  <AutoFitText class="flex-1" :text="area.name" :title="area.name" /><span>{{
                    area.week?.name ?? labels['progress.notCleared']
                  }}</span>
                </span>
              </li>
            </ul>
          </div>
        </div>
      </section>
      <section v-for="list in lists" :key="list.kind" :data-testid="list.kind" class="period">
        <header ref="missionHeaders">
          <h2>{{ list.title }}</h2>
          <strong class="text-accent">{{ list.done }}/{{ list.rows.length }}</strong>
          <span class="ml-auto text-2.5 text-muted font-normal">{{ list.reset }}</span>
          <ActivityMeter
            v-if="list.rows.length"
            :aria-label="list.title"
            class="level"
            :max="list.rows.length"
            :count="list.done"
          />
        </header>
        <ul>
          <li v-if="list.stale" class="text-warn text-2.5" :title="labels['progress.resetPending']">
            <span v-measure-row class="row-content">
              <span class="entry">{{ labels['progress.resetPending'] }}</span>
            </span>
          </li>
          <li
            v-for="row in list.rows"
            :key="row.key"
            data-mission
            :class="{ 'text-muted': row.rewarded || row.locked, 'bg-guaranteed/5': row.status?.key === 'claim' }"
            :title="row.status?.text"
          >
            <span v-measure-row class="row-content">
              <span class="relative flex items-center gap-1 min-w-0 flex-1 pb-0.5">
                <span class="inline-flex min-w-0 flex-1 items-baseline" :title="row.title"
                  ><span
                    v-if="row.membership || row.locked"
                    data-membership
                    class="mark mr-1 align-middle rounded-sm bg-chest text-on-accent font-bold leading-none"
                    :class="{ 'opacity-60': row.locked }"
                    role="img"
                    :title="row.locked ? row.status?.text : labels['progress.member']"
                    :aria-label="row.locked ? row.status?.text : labels['progress.member']"
                    ><UiIcon name="member" class="size-full! stroke-3" /></span
                  ><AutoFitText class="flex-1" :text="row.title"
                /></span>
                <span class="text-right shrink-0" :class="{ 'text-guaranteed': row.status?.key === 'claim' }"
                  >{{ row.count }}/{{ row.goal ?? '?' }}</span
                >
                <ActivityMeter
                  v-if="row.goal"
                  class="level bg-line-strong"
                  :count="row.count"
                  :max="row.goal"
                  :aria-label="row.title"
                  :aria-valuetext="row.status?.text"
                  :done="row.done"
                  :muted="row.locked || row.rewarded"
                />
              </span>
            </span>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
<style scoped>
.overview {
  container: overview / size;
}
.difficulty {
  color: color-mix(in srgb, var(--difficulty), var(--colors-strong) 10%);
}
[data-theme='warm'] .difficulty {
  color: color-mix(in srgb, var(--difficulty), var(--colors-strong) 50%);
}
[data-theme='warm'] .field-art {
  filter: brightness(0.42) sepia(0.2);
}
section {
  @apply min-w-0 grid-cols-1 bg-panel;
  grid-column: span 2;
  --target-row-height: 2.5rem;
  --row-height: max(calc(var(--content-height) + 1px), var(--target-row-height));
}
.phone {
  --grid-line: color-mix(in srgb, var(--colors-muted), var(--colors-panel));
}
.phone :is(header, h3, li, .empty) {
  border-color: var(--grid-line);
}
.phone .board {
  background-color: var(--grid-line);
}
.phone section {
  --target-row-height: calc((100cqh - var(--mission-header)) / var(--wide-rows));
}
/* Close short columns on the final row edge without adding another pixel. */
.phone :is(section, .fields, .raids) {
  box-shadow: inset 0 -1px var(--grid-line);
}
header,
.row-content {
  @apply flex items-center px-3 gap-2;
}
.row-content {
  @apply w-full min-w-0 py-0.5;
}
header {
  @apply relative border-b border-line-strong bg-bg font-semibold flex-wrap gap-y-0 py-1 leading-tight col-span-full ctl-target;
}
h2 {
  @apply flex items-center gap-1;
}
h3 {
  @apply text-chip text-3.25 font-semibold bg-bg/50;
}
.empty,
h3,
li {
  @apply flex items-center leading-tight border-b border-line-strong;
  min-height: var(--row-height);
}
.entry {
  @apply flex-1 min-w-0 wrap-anywhere;
}
.mark,
.thumb {
  @apply inline-grid place-items-center size-4 shrink-0 text-2.5;
}
.thumb {
  @apply size-5 rounded overflow-hidden;
}
.level {
  @apply absolute bottom-0 left-0 w-full h-0.5;
}
@container overview (width >= 37rem) {
  .rift-row {
    min-height: round(up, var(--rift-height), var(--row-height));
  }
  section {
    display: grid;
    grid-template-rows: subgrid;
    grid-row: 1 / 3;
  }
  .overview:not(.phone) .period > ul,
  .overview:not(.phone) .dungeon-groups {
    background: linear-gradient(to top, var(--colors-line-strong) 1px, transparent 1px) 0 0 / 100% var(--row-height);
  }
  .dungeons li .row-content {
    @apply grid;
    grid-template-columns: 1.25rem minmax(0, 1fr) minmax(7ch, max-content);
  }
  .row-content > .thumb {
    justify-self: center;
  }
  .dungeons li .row-content > :last-child {
    max-width: 8em;
    text-align: right;
  }
}
@container overview (width<54rem) {
  section {
    @apply text-3.25;
  }
  header,
  .row-content {
    @apply px-1.5 gap-x-1;
  }
}
@container overview (height<23rem) {
  .phone .row-content {
    @apply py-px;
  }
  .phone .fields .row-content {
    @apply pt-0 pb-0.5;
  }
  .overview:not(.phone) :is(li, h3) {
    @apply text-2.5;
  }
}
@container overview (width<37rem) {
  .phone section {
    --target-row-height: calc((100cqh - var(--mission-header) - var(--dungeon-header) - var(--rift-height)) / var(--stacked-rows));
  }
  .phone .dungeons {
    @apply border-b-0;
    box-shadow: inset 0 -2px var(--grid-line);
  }
  /* Both halves reserve the same one-pixel gutter as the mission columns. */
  .phone .board,
  .phone .dungeons,
  .phone .depths {
    @apply grid-cols-2 gap-x-px;
  }
  .phone .period {
    grid-column: span 1;
  }
  .fields:not(:has(~ .raids)) {
    @apply col-span-full;
  }
  .raids {
    grid-area: 2 / 2;
  }
  .phone .fields:has(~ .raids),
  .phone .depths li:nth-child(odd) {
    @apply -mr-px border-r;
    border-right-color: var(--grid-line);
  }
  .dungeon-groups {
    display: contents;
  }
  .period {
    display: grid;
    grid-template-rows: subgrid;
    grid-row: 2 / 4;
    grid-column: span 3;
  }
  .period header > span {
    @apply basis-full;
  }
  .dungeons {
    @apply col-span-full grid grid-cols-2 border-b border-muted/50;
  }
  .overview:not(.phone) .fields ~ .raids {
    @apply border-l border-l-line-strong;
  }
  .depths {
    @apply grid grid-cols-2;
  }
}
@container overview (width<23rem) {
  .overview:not(.phone) section {
    @apply text-2.5;
  }
  header,
  .row-content {
    @apply px-1 gap-x-0.75;
  }
  .mark {
    @apply size-3.5 leading-none;
  }
}
</style>
