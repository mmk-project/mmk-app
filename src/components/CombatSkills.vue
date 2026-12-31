<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useElementSize, useRafFn, useResizeObserver } from '@vueuse/core'
import UiIcon from './UiIcon.vue'
import InfoTip from './InfoTip.vue'
import { AvatarRoot, AvatarImage, AvatarFallback } from 'reka-ui'
import type { SkillRow, Who } from '@/lib/analysis'
import { compact, fmt, pct } from '@/lib/format'
import { t } from '@/lib/i18n'
import { seriesInk, skillColumnCount, skillPanelWidth, skillWidths, useSkillWindow, type CombatArt } from './combat'
import SkillMark from './SkillMark.vue'

// Keycaps use the page background as their foreground. Keep the series hue
// while increasing its contrast with that foreground in either palette.
const keycap = 'color-mix(in srgb, ' + seriesInk + ', var(--colors-strong) 50%)'
const props = defineProps<{
  rows: SkillRow[]
  who: Who | null
  live: boolean
  whole: boolean
  art: CombatArt
  capacity?: number
}>()
const emit = defineEmits<{ pick: [row: SkillRow]; fullWidth: [width: number | undefined] }>()
const { viewport, rowHeight, start, end, onScroll } = useSkillWindow(
  () => (props.live ? props.rows.length : 0),
  () => (props.live ? props.who?.id : undefined),
)
const widths = computed(() => skillWidths(props.rows))
const headings = computed(() => [
  t('common.skill'),
  t('common.damage'),
  t('common.share'),
  t('meter.uses'),
  t('common.crit'),
  t('common.avg'),
  t('common.max'),
])
// The clipped strip sits inside the scrollport, independent of the table's
// intrinsic width. Its first cell reserves 11rem for the mark, icon and name.
const { width: available } = useElementSize(useTemplateRef('strip'))
const measures = ref<HTMLElement[]>([])
const measured = ref<number[]>([])
useResizeObserver(
  measures,
  (entries) => {
    for (const { target, borderBoxSize } of entries) {
      measured.value[Number((target as HTMLElement).dataset.column)] = borderBoxSize[0]!.inlineSize
    }
  },
  { box: 'border-box' },
)
// Compare the scrollport's outer box with the strip in its content area.
// Resize the parent on the next frame, outside ResizeObserver delivery.
const { width: outer } = useElementSize(viewport, undefined, { box: 'border-box' })
const columnCount = computed(() => skillColumnCount(available.value, measured.value, outer.value, props.capacity))
const fullWidth = computed(() => skillPanelWidth(measured.value, outer.value, available.value))
const { resume: reportWidth } = useRafFn(() => emit('fullWidth', fullWidth.value), { immediate: false, once: true })
watch(fullWidth, reportWidth)
const visible = computed(() => (props.live ? props.rows.slice(start.value, end.value) : props.rows))
const body = useTemplateRef('body')
useResizeObserver(body, () => {
  if (!props.live) return
  const height = body.value?.querySelector('tr.damage-line')?.getBoundingClientRect().height
  if (height) rowHeight.value = height
})

function pick(event: MouseEvent, row: SkillRow) {
  if (!props.live && !(event.target as Element).closest('button')) emit('pick', row)
}
</script>
<template>
  <section class="min-w-0 min-h-0 flex flex-col @container bg-panel">
    <div
      v-if="!live || who"
      class="flex gap-2 justify-between items-center px-2 py-1.5 text-xs bg-raised border-b border-line-strong"
    >
      <strong :class="live ? 'break-all' : 'truncate'">{{
        who ? t('meter.ownerSkills', { name: who.name }) : t('meter.teamSkillBreakdown')
      }}</strong>
      <span v-if="!live" class="text-muted truncate">{{ t('analysis.tapSkillSeeEach') }}</span>
    </div>
    <div
      ref="viewport"
      class="overflow-auto min-h-0 flex-1 scroll-pt-7"
      :class="{ '[overflow-anchor:none]': live }"
      @scroll="onScroll"
    >
      <div v-if="live" ref="strip" aria-hidden="true" class="flex h-0 invisible overflow-hidden text-xs whitespace-nowrap">
        <div
          v-for="(heading, i) in headings"
          :key="i"
          ref="measures"
          :data-column="i"
          class="w-max shrink-0 px-1"
          :class="{ 'min-w-44': !i }"
        >
          <span class="font-medium">{{ heading }}</span>
          <span v-if="i" class="block font-mono whitespace-pre">{{ widths[i - 1] }}</span>
        </div>
      </div>
      <table
        data-testid="skills"
        :aria-rowcount="live ? rows.length + 1 : undefined"
        class="w-full text-right text-xs whitespace-nowrap border-separate border-spacing-0"
        :aria-label="who ? t('meter.ownerSkills', { name: who.name }) : t('meter.teamSkillBreakdown')"
      >
        <thead class="sticky top-0 z-1 bg-raised text-chip">
          <tr v-if="live">
            <th v-for="(heading, i) in headings.slice(0, columnCount)" :key="i" :class="{ 'text-left': !i }">
              {{ heading }}
            </th>
          </tr>
          <tr v-else>
            <th class="text-left">{{ t('common.skill') }}</th>
            <th>{{ t('common.damage') }}</th>
            <th>{{ t('common.share') }}</th>
            <th class="@max-sm:hidden">{{ t('analysis.cast') }}</th>
            <th class="@max-sm:hidden">{{ t('common.crit') }}</th>
            <th class="@max-lg:hidden">{{ t('common.hits') }}</th>
            <th class="@max-lg:hidden">{{ t('common.avg') }}</th>
            <th class="@max-md:hidden">{{ t('common.max') }}</th>
          </tr>
          <tr v-if="live && (start || end < rows.length)" aria-hidden="true" class="invisible whitespace-pre leading-0">
            <td class="!py-0" />
            <td v-for="(sample, i) in widths.slice(0, columnCount - 1)" :key="i" class="!py-0">
              {{ sample }}
            </td>
          </tr>
        </thead>
        <tbody ref="body">
          <tr v-if="live && start" aria-hidden="true">
            <td class="!p-0" :style="{ height: start * rowHeight + 'px' }" />
          </tr>
          <tr
            v-for="(row, index) in visible"
            :aria-rowindex="live ? start + index + 2 : undefined"
            :key="row.key"
            :data-testid="live ? undefined : 'skill-row'"
            class="damage-line hover:bg-hover"
            :class="{ 'cursor-pointer': !live }"
            :style="{ '--bar': row.color, '--fraction': (100 * row.dmg) / (rows[0]?.dmg || 1) + '%' }"
            @click="pick($event, row)"
          >
            <td class="w-full max-w-0" :title="row.owner + ' · ' + row.name">
              <div class="flex items-center gap-1">
                <InfoTip
                  v-if="!live && (!who || who.parts)"
                  :text="row.owner"
                  class="ctl-focus size-4 shrink-0 rounded flex items-center cursor-help"
                  :aria-label="t('analysis.ownerSkill', { owner: row.owner })"
                >
                  <SkillMark :keycap="art.slot(row.ids)" :color="keycap" />
                </InfoTip>
                <SkillMark v-else :keycap="art.slot(row.ids)" :color="keycap" />
                <AvatarRoot
                  aria-hidden="true"
                  class="grid place-items-center rounded-full shrink-0 overflow-hidden"
                  :class="live ? 'size-5' : 'size-4'"
                >
                  <AvatarImage
                    v-if="art.skill(row.ids)"
                    :src="art.skill(row.ids)!"
                    :alt="row.name"
                    class="size-full object-contain"
                  />
                  <AvatarFallback as-child><UiIcon name="weapon" class="!size-75% text-muted" /></AvatarFallback>
                </AvatarRoot>
                <span v-if="live" class="truncate text-sm">{{ row.name }}</span>
                <button
                  v-else
                  class="ctl-focus cursor-pointer truncate hover:underline"
                  :title="row.name"
                  @click="emit('pick', row)"
                >
                  {{ row.name }}
                </button>
              </div>
            </td>
            <td data-testid="skill-damage" :title="fmt(row.dmg)">{{ live ? fmt(row.dmg) : compact(row.dmg) }}</td>
            <td>{{ pct(row.share) }}</td>
            <td v-if="!live || columnCount >= 4" :class="{ '@max-sm:hidden': !live }">
              <span v-if="!live && row.uses === 0 && whole" :title="t('analysis.noCastRecord')">{{
                t('settings.general.auto')
              }}</span>
              <template v-else>{{ live ? fmt(row.hits) : row.uses === null ? '—' : fmt(row.uses) }}</template>
            </td>
            <td v-if="!live || columnCount >= 5" :class="{ '@max-sm:hidden': !live }">{{ pct(row.crit) }}</td>
            <td v-if="!live" class="@max-lg:hidden">{{ fmt(row.hits) }}</td>
            <td v-if="!live || columnCount >= 6" :class="{ '@max-lg:hidden': !live }">{{ compact(row.avg) }}</td>
            <td v-if="!live || columnCount >= 7" :class="{ '@max-md:hidden': !live }">
              {{ row.max === null ? '—' : compact(row.max) }}
            </td>
          </tr>
          <tr v-if="live && end < rows.length" aria-hidden="true">
            <td class="!p-0" :style="{ height: (rows.length - end) * rowHeight + 'px' }" />
          </tr>
        </tbody>
      </table>
      <p v-if="!rows.length" class="p-2 text-center text-muted text-sm">{{ t('analysis.noDamageInSpan') }}</p>
    </div>
  </section>
</template>
<style scoped>
th,
td {
  padding: 0.19rem 0.25rem;
}
th {
  font-weight: 500;
}
td:not(:first-child) {
  font-family: var(--font-mono);
}
</style>
