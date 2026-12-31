<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { ToolbarRoot, ToolbarButton } from 'reka-ui'
import ChartTip from './ChartTip.vue'
import { drawBreaks, drawXLabels, drawYGrid } from '@/lib/chart/axes'
import { useCanvas } from '@/lib/chart/canvas'
import type { Tip } from '@/lib/chart/tip'
import { useTimeGestures } from '@/lib/chart/timeGestures'
import { panView, timeAxis, valueAxis, zoomView, type TimeView } from '@/lib/chart/view'
import { frameGrid, frameDps, type CombatFrames } from '@/lib/combatFrames'
import { GAP_SECS, TEAM_LINES, gaps, groupAverage, type Fight, type Who, type Span } from '@/lib/analysis'
import { compact, dur } from '@/lib/format'
import { alpha, theme } from '@/lib/theme'
import { lang, t } from '@/lib/i18n'
import { axisLabels, type CombatArt } from './combat'

const props = defineProps<{
  fight: Fight
  smoothFrames: number
  hz: number
  feed?: CombatFrames
  frameStamp?: number
  groups: Who[]
  who: Who | null
  compare: Who[]
  live: boolean
  art: CombatArt
  range: Span | null
}>()
const emit = defineEmits<{ range: [range: Span | null]; clearCompare: [] }>()
const canvas = useTemplateRef('canvas')
const view = shallowRef<TimeView | null>(null)
const tip = shallowRef<Tip | null>(null)
const width = ref(0)
let hover: number | null = null
let anchor: number | null = null
let drag: Span | null = null

const grid = computed(() => {
  // The FIFO accumulator is deliberately non-reactive. Its host timestamp
  // invalidates the plot once per new frame without proxying hit arrays.
  void props.frameStamp
  return frameGrid(props.fight, props.hz, props.feed)
})
const lines = computed(() => {
  const { fight: f, groups, who, compare, live } = props
  const { from, to } = axis()
  const scale = grid.value
  const first = Math.max(0, scale.index(from) - 1)
  const last = Math.min(scale.count, scale.index(to) + 2)
  const points = (actors: Who[]) => frameDps(scale, actors, f.S, props.smoothFrames, first, last)
  const actors =
    who && !live
      ? [who, ...compare.filter((a) => a.id !== who.id)]
      : compare.length
        ? compare
        : groups.slice(0, TEAM_LINES)
  const result = actors.map((a) => ({
    name: a.name,
    color: a.color,
    pts: points(a.parts ?? [a]),
    dashed: false,
  }))
  if (!live && (who || compare.length) && groups.length > 1) {
    result.push({
      name: t('analysis.teamAverage'),
      color: theme().muted,
      pts: groupAverage(f, groups, points(f.actors)),
      dashed: true,
    })
  }
  return { first, last, result }
})
const quiet = computed(() =>
  props.live
    ? []
    : gaps(props.who?.dmg ?? props.fight.team, [0, props.fight.n], Math.max(1, Math.round(GAP_SECS / props.fight.S))),
)
const gutter = () => (props.live ? axisLabels(theme().numFont).left : 0)
function axis() {
  const { duration } = grid.value
  const initial: TimeView | null = props.live ? [Math.max(0, duration - 13), duration] : null
  return timeAxis(view.value ?? initial, duration, gutter(), width.value)
}
const seconds = (x: number) => Math.min(grid.value.duration, Math.max(0, axis().T(x)))
const point = (x: number) => grid.value.index(seconds(x))
const { schedule } = useCanvas(canvas, ({ w, h, begin }) => {
  width.value = w
  const ctx = begin(),
    colors = theme(),
    f = props.fight
  const { from, to, X } = axis()
  const { bottom, reserve } = axisLabels(colors.numFont)
  const plot = { left: gutter(), right: w, top: 14, height: Math.max(1, h - 14 - reserve) }
  const { first, last, result } = lines.value
  const scale = grid.value
  let max = 1
  for (const line of result) for (const amount of line.pts) max = Math.max(max, amount)
  const { Y, hi } = valueAxis(0, max * 1.08, plot.top, plot.height)
  const x = (i: number) => X(scale.time(i))
  drawYGrid(ctx, plot, hi, 4, colors, 0, !props.live)
  drawXLabels(ctx, from, to, X, h - bottom, colors, true)
  ctx.save()
  ctx.beginPath()
  ctx.rect(plot.left, 0, w - plot.left, h - bottom - 2)
  ctx.clip()
  for (const [a, b] of quiet.value)
    for (let i = a; i < b; i++) {
      ctx.fillStyle = alpha(props.who && f.team[i]! > 0 ? colors.bad : colors.muted, 0.15)
      ctx.fillRect(X(i * f.S), plot.top, X((i + 1) * f.S) - X(i * f.S), plot.height)
    }
  ctx.lineJoin = 'round'
  for (const line of [...result].reverse()) {
    ctx.beginPath()
    ctx.strokeStyle = line.color
    ctx.setLineDash(line.dashed ? [5, 4] : [])
    ctx.lineWidth = line.dashed ? 1.5 : 2
    for (let i = first; i < last; i++) ctx.lineTo(x(i), Y(line.pts[i - first]!))
    ctx.stroke()
  }
  ctx.setLineDash([])
  drawBreaks(ctx, f.breaks, from, to, X, plot, colors)
  const selection = drag ?? props.range
  if (selection) {
    const left = X(selection[0]),
      right = X(selection[1])
    ctx.fillStyle = alpha(colors.accent, 0.14)
    ctx.fillRect(left, plot.top, right - left, plot.height)
    ctx.strokeStyle = colors.accent
    ctx.strokeRect(left, plot.top, right - left, plot.height)
  }
  ctx.restore()
  const i = hover
  if (i === null || i < first || i >= last || drag) {
    tip.value = null
    return
  }
  const left = Math.min(w, Math.max(plot.left, x(i)))
  ctx.fillStyle = colors.muted
  ctx.fillRect(left, plot.top, 1, plot.height)
  for (const line of result) {
    ctx.fillStyle = line.color
    ctx.beginPath()
    ctx.arc(left, Y(line.pts[i - first]!), 3, 0, 2 * Math.PI)
    ctx.fill()
  }
  tip.value = {
    left,
    time: dur(scale.time(i)),
    rows: result.map((l) => ({ color: l.color, name: l.name, value: compact(l.pts[i - first]!) })),
    breaks: f.breaks.filter(([s]) => scale.index(s) === i).map(([, id]) => props.art.monster(id) ?? t('common.target')),
  }
})
watch(() => [lines.value, props.range, view.value, lang.value], schedule)
function inspect(i: number | null) {
  hover = i
  anchor = null
  schedule()
}
function brush(a: number, b: number): Span {
  return [seconds(Math.min(a, b)), seconds(Math.max(a, b))]
}
useTimeGestures(canvas, {
  zoom: (k, x) => {
    view.value = zoomView([axis().from, axis().to], grid.value.duration, k, seconds(x))
    inspect(null)
  },
  pan: (dx) => {
    const { from, to, perPx } = axis()
    // Keep the default full view when there is no room to pan.
    if (to - from >= grid.value.duration) return
    view.value = panView([from, to], grid.value.duration, -dx * perPx)
  },
  reset: () => {
    if (view.value) view.value = null
    else if (props.range) emit('range', null)
  },
  tap: (p, touch) => {
    if (touch) inspect(hover === point(p.x) ? null : point(p.x))
  },
  hover: (p) => inspect(p ? point(p.x) : null),
  select: props.live
    ? undefined
    : {
        move: (a, b) => {
          drag = brush(a, b)
          inspect(null)
        },
        end: (a, b) => {
          drag = null
          const value = brush(a, b)
          if (value[1] > value[0]) emit('range', value)
          schedule()
        },
        cancel: () => {
          drag = null
          schedule()
        },
      },
})

function keys(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (tip.value) {
      e.stopPropagation()
      inspect(null)
    }
    return
  }
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
  e.preventDefault()
  const { from, to } = axis()
  const scale = grid.value
  const lo = scale.index(from),
    hi = scale.index(to)
  const previous = hover
  const delta = e.key === 'ArrowLeft' ? -1 : 1
  const i =
    e.key === 'Home'
      ? lo
      : e.key === 'End'
        ? hi
        : previous === null
          ? delta < 0
            ? hi
            : lo
          : Math.min(hi, Math.max(lo, previous + delta))
  if (e.shiftKey && !props.live) {
    anchor ??= previous ?? i
    const begin = Math.min(anchor, i)
    const range: Span = [
      Math.max(from, begin ? scale.time(begin - 1) : 0),
      Math.min(to, scale.time(Math.max(anchor, i))),
    ]
    if (range[0] < range[1]) emit('range', range)
  } else anchor = null
  hover = i
  schedule()
}
</script>
<template>
  <div class="relative min-h-0 min-w-0">
    <canvas
      ref="canvas"
      tabindex="0"
      :aria-label="t('analysis.dpsTrend')"
      :aria-keyshortcuts="live ? 'ArrowLeft ArrowRight' : 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight'"
      data-testid="fight-trend"
      class="absolute inset-0 size-full block touch-pan-y cursor-crosshair select-none ctl-focus focus-visible:-outline-offset-2"
      @keydown="keys"
      @blur="inspect(null)"
    />
    <ChartTip v-if="tip" data-testid="trend-tip" role="status" :tip="tip" :width="width" class="tip" />
    <ToolbarRoot
      v-if="compare.length || range || view"
      :aria-label="t('analysis.dpsTrend')"
      class="absolute bottom-5 right-1 left-1 flex justify-end gap-1 flex-wrap pointer-events-none"
    >
      <ToolbarButton
        v-if="compare.length"
        class="ctl-button ctl-compact pointer-events-auto text-xs"
        @click="emit('clearCompare')"
        >{{ t('analysis.clearComparison') }}</ToolbarButton
      >
      <ToolbarButton v-if="view" class="ctl-button ctl-compact pointer-events-auto text-xs" @click="view = null">{{
        t('analysis.resetZoom')
      }}</ToolbarButton>
      <ToolbarButton
        v-if="range"
        data-testid="clear-range"
        class="ctl-button ctl-compact pointer-events-auto text-xs"
        @click="emit('range', null)"
        >{{ range.map(dur).join('–') }} {{ t('analysis.clearRange') }}</ToolbarButton
      >
    </ToolbarRoot>
  </div>
</template>
<style scoped>
.tip {
  max-width: min(15rem, calc(50% - 1rem));
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
