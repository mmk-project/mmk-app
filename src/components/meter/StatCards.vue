<script setup lang="ts">
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { useResizeObserver } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import FitNumber from '@/components/ui/FitNumber.vue'
import type { Stats } from '@/lib/analysis'
import type { ChartWindow } from '@/stores/chartView'
import { compact, fmt, pct } from '@/lib/format'
import { t } from '@/lib/i18n'
import StatSpark from './StatSpark.vue'

type Metric = 'dps' | 'crit' | 'rapid' | 'powerful' | 'double'
const props = defineProps<{
  stats: Pick<Stats, Metric | 'dmg' | 'hits'> | null
  lines: Record<Metric, ArrayLike<number>> | null
  step?: number
  win?: ChartWindow | null
  damageNote?: string
  dpsNote?: string
}>()
const cards = computed(() => {
  const s = props.stats
  const big = (n?: number) => n == null ? { text: '—', full: undefined } : { text: compact(n), full: fmt(n) }
  const rate = (n?: number | null) => n == null ? '—' : pct(n)
  const immune = t('meter.immuneHitsNote')
  const hits = s ? t('analysis.hitRatesNote', { n: fmt(s.hits) }) : ''
  return [
    { label: t('common.totalDamage'), ...big(s?.dmg), note: props.damageNote },
    { label: 'DPS', ...big(s?.dps), spark: 'dps', note: props.dpsNote },
    { label: t('common.critRate'), text: rate(s?.hits ? s.crit : null), spark: 'crit', note: immune, sub: hits },
    { label: t('meter.rapidRate'), text: rate(s?.rapid), spark: 'rapid', note: immune, sub: hits },
    { label: t('meter.strongRate'), text: rate(s?.powerful), spark: 'powerful', note: immune, sub: hits },
    { label: t('meter.doubleRate'), text: rate(s?.double), spark: 'double', sub: t('analysis.inferred'), note: t('meter.doubleRateNote') + ' ' + immune },
  ] as { label: string; text: string; full?: string; spark?: Metric; note?: string; sub?: string }[]
})

const row = useTemplateRef('row')
const one = ref(false)
const beside = ref(false)
const range = document.createRange()
function need(x: HTMLElement) {
  const short = x.querySelector('[data-short]')
  if (short) return short.getBoundingClientRect().width
  range.selectNodeContents(x)
  return range.getBoundingClientRect().width
}
// Prefer a stacked, full value over abbreviating it just to fit beside the label.
function measure() {
  const el = row.value
  if (!el) return
  let across = 0, stacked = 0
  for (const box of el.querySelectorAll<HTMLElement>('[data-fit]')) {
    const cs = getComputedStyle(box)
    const edge = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 1
    const label = need(box.firstElementChild as HTMLElement)
    const value = need(box.lastElementChild as HTMLElement)
    const full = box.querySelector('[data-full]')?.getBoundingClientRect().width ?? value
    across = Math.max(across, edge + label + full + parseFloat(cs.columnGap))
    stacked = Math.max(stacked, edge + Math.max(label, value))
  }
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
  one.value = el.clientWidth >= Math.max(42 * rem, stacked * 6)
  beside.value = el.clientWidth >= across * (one.value ? 6 : 3)
}
let frame = 0
function schedule() {
  frame ||= requestAnimationFrame(() => {
    frame = 0
    measure()
  })
}
watch(cards, schedule, { flush: 'post' })
useResizeObserver(row, schedule)
onBeforeUnmount(() => cancelAnimationFrame(frame))
</script>

<template>
  <section ref="row" grid shrink-0 overflow-hidden class="@container" :class="one ? 'grid-cols-6' : 'grid-cols-3'" data-stat-cards>
    <PopoverRoot v-for="(c, i) in cards" :key="c.label">
      <PopoverTrigger
        data-stat relative overflow-hidden text-left cursor-pointer border-line
        :class="{ 'border-l': i % (one ? 6 : 3), 'border-t': !one && i >= 3 }"
      >
        <StatSpark v-if="c.spark && lines" :kind="c.spark" :points="lines[c.spark]" :step="step ?? 1" :win="win" />
        <div data-fit relative flex gap-x-1.5 px-1.5 py-1 :class="beside ? 'items-baseline justify-between' : 'flex-col'">
          <span text-text whitespace-nowrap truncate :class="{ 'shrink-0': beside }">{{ c.label }}</span>
          <span font-mono font-bold min-w-0 truncate :class="[c.spark === 'dps' ? 'text-accent' : 'text-strong', { 'flex-1 text-right': beside }]">
            <FitNumber v-if="c.full" :short="c.text" :full="c.full" />
            <template v-else>{{ c.text }}</template>
          </span>
        </div>
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent side="bottom" align="start" :side-offset="4" :collision-padding="8" class="pop" z-50 px-2 py-1 flex flex-col max-w-72 text-xs>
          <span text-muted>{{ c.label }}</span>
          <b font-mono text-strong>{{ c.full ?? c.text }}</b>
          <span v-if="c.sub">{{ c.sub }}</span>
          <span v-if="c.note" text-muted>{{ c.note }}</span>
        </PopoverContent>
      </PopoverPortal>
    </PopoverRoot>
  </section>
</template>

<style>
[data-stat] [data-fit] > span:first-child { @apply text-xs; }
[data-stat] [data-fit] > span:last-child { @apply text-base; }
@container (min-width: 25rem) {
  :root:not([data-height="compact"]) [data-stat] [data-fit] > span:first-child { @apply text-sm; }
  :root:not([data-height="compact"]) [data-stat] [data-fit] > span:last-child { @apply text-lg; }
}
@container (min-width: 45rem) {
  :root:not([data-height="compact"]) [data-stat] [data-fit] > span:last-child { @apply text-xl; }
}
</style>
