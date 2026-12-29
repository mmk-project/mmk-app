<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { drawBreaks, drawXLabels, drawYGrid } from '@/lib/chart/axes'
import { useCanvas } from '@/lib/chart/canvas'
import { useTimeGestures, type Point } from '@/lib/chart/timeGestures'
import {
  panValues,
  panView,
  timeAxis,
  valueAxis,
  zoomValues,
  zoomView,
  type TimeView,
  type ValueView,
} from '@/lib/chart/view'
import { inRange, type Fight, type Span, type Who } from '@/lib/analysis'
import { fmt, dur } from '@/lib/format'
import type { conversionMap } from '@/lib/hits'
import { alpha, theme } from '@/lib/theme'
import type { HitView } from '@/types'
import { lang, t } from '@/lib/i18n'
import { axisLabels } from './combat'

const props = defineProps<{
  fight: Fight
  who: Who
  hits: HitView[]
  filtered: HitView[]
  picked: HitView
  range: Span | null
  conversions: ReturnType<typeof conversionMap>
}>()
const emit = defineEmits<{ pick: [hit: HitView] }>()
const canvas = useTemplateRef('canvas')
const view = shallowRef<TimeView | null>(null)
const scale = shallowRef<ValueView | null>(null)
const label = ref<{ left: number; top: number }>()
const inspect = ref(true)
const colors = computed(() => new Map((props.who.parts ?? [props.who]).map((w) => [w.id, w.color])))
const selected = computed(() => new Set(props.filtered))
const sources = computed(
  () => new Set(props.conversions.of.get(props.picked.seq)?.flatMap((c) => c.from.map((f) => f.hit))),
)
const targets = computed(() => new Set(props.conversions.into.get(props.picked.seq)?.map((f) => f.hit)))
const peak = computed(() => props.hits.reduce((max, h) => Math.max(max, h.amount), 1) * 1.08)
// Recorded hits are rounded to milliseconds and can slightly outlast the frame clock.
const end = computed(() => props.hits.reduce((latest, hit) => Math.max(latest, hit.t), props.fight.duration))
function axes() {
  const width = canvas.value?.clientWidth ?? 1
  const height = canvas.value?.clientHeight ?? 1
  const { left, bottom, reserve } = axisLabels(theme().numFont)
  const plot = { left, right: width - 10, top: 10, height: Math.max(1, height - 10 - reserve) }
  const x = timeAxis(view.value, end.value, plot.left, plot.right)
  const [low, high] = scale.value ?? [0, peak.value]
  return { plot, x, bottom, y: valueAxis(low, high, plot.top, plot.height) }
}
function reset() {
  view.value = scale.value = null
}
watch(
  () => props.picked,
  (hit) => {
    inspect.value = true
    const { x, y } = axes()
    if (hit.t < x.from || hit.t > x.to || hit.amount < y.lo || hit.amount > y.hi) reset()
  },
)
const { schedule } = useCanvas(canvas, ({ begin, h, w }) => {
  const ctx = begin(),
    palette = theme()
  const sourceColor =
    getComputedStyle(canvas.value!).getPropertyValue('--colors-stock-trial').trim() || palette.hitSource
  const { plot, x, y, bottom } = axes()
  canvas.value!.dataset.plot = JSON.stringify({ ...plot, from: x.from, to: x.to, lo: y.lo, hi: y.hi })
  drawYGrid(ctx, plot, y.hi, 3, palette, y.lo)
  drawXLabels(ctx, x.from, x.to, x.X, h - bottom, palette, true)
  ctx.save()
  ctx.beginPath()
  ctx.rect(plot.left - 6, 0, plot.right - plot.left + 12, h - bottom)
  ctx.clip()
  drawBreaks(ctx, props.fight.breaks, x.from, x.to, x.X, plot, palette)
  const cx = x.X(props.picked.t),
    cy = y.Y(props.picked.amount)
  for (const hit of props.hits) {
    const ax = x.X(hit.t),
      ay = y.Y(hit.amount)
    const source = sources.value.has(hit),
      target = targets.value.has(hit)
    const linked = source || target
    const muted = !selected.value.has(hit) || (props.range && !inRange(hit.t, props.range, props.fight.duration))
    const color = source
      ? sourceColor
      : target
        ? palette.hitTarget
        : hit.crit
          ? palette.accent
          : (colors.value.get(hit.src) ?? palette.other)
    if (linked) {
      const dx = source ? cx - ax : ax - cx,
        dy = source ? cy - ay : ay - cy
      const len = Math.hypot(dx, dy) - 6
      if (len > 6) {
        ctx.save()
        ctx.translate(source ? ax : cx, source ? ay : cy)
        ctx.rotate(Math.atan2(dy, dx))
        ctx.strokeStyle = color
        ctx.beginPath()
        ctx.moveTo(4, 0)
        ctx.lineTo(len, 0)
        ctx.lineTo(len - 5, -3)
        ctx.moveTo(len, 0)
        ctx.lineTo(len - 5, 3)
        ctx.stroke()
        ctx.restore()
      }
    }
    // Keep normal and critical hits legible over the panel, including darker pet colours.
    ctx.fillStyle = alpha(color, linked ? 1 : muted ? 0.15 : 0.9)
    ctx.beginPath()
    if (props.conversions.of.has(hit.seq)) {
      ctx.moveTo(ax, ay - 4)
      ctx.lineTo(ax + 4, ay)
      ctx.lineTo(ax, ay + 4)
      ctx.lineTo(ax - 4, ay)
      ctx.closePath()
    } else ctx.arc(ax, ay, linked ? 3 : hit.crit ? 2.5 : 2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(cx, cy, 5.5, 0, Math.PI * 2)
  ctx.fillStyle = palette.accent
  ctx.fill()
  ctx.strokeStyle = palette.textStrong
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.restore()
  label.value =
    cx >= plot.left && cx <= plot.right && cy >= plot.top && cy <= plot.top + plot.height
      ? { left: Math.min(w - 78, Math.max(78, cx)), top: cy > 36 ? cy - 30 : cy + 10 }
      : undefined
})
watch(() => [view.value, scale.value, props.fight, props.picked, props.filtered, props.range, lang.value], schedule)
function choose(point: Point, touch: boolean) {
  const { x, y } = axes()
  let nearest: HitView | undefined
  let distance = touch ? 24 : 12
  for (const hit of props.filtered) {
    const d = Math.hypot(x.X(hit.t) - point.x, y.Y(hit.amount) - point.y)
    if (d < distance) {
      nearest = hit
      distance = d
    }
  }
  if (nearest) {
    inspect.value = true
    emit('pick', nearest)
  }
}
const gestures = useTimeGestures(canvas, {
  zoom: (factor, px) => {
    view.value = zoomView(view.value, end.value, factor, axes().x.T(px))
  },
  pan: (dx) => {
    view.value = panView(view.value, end.value, -dx * axes().x.perPx)
  },
  zoomY: (factor, py) => {
    scale.value = zoomValues(scale.value ?? [0, peak.value], peak.value, factor, axes().y.V(py))
  },
  panY: (dy) => {
    if (scale.value) scale.value = panValues(scale.value, peak.value, dy * axes().y.perPx)
  },
  yAxis: 48,
  reset,
  tap: choose,
  hover: (p) => {
    if (p && gestures.busy()) choose(p, true)
  },
})
function keys(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    inspect.value = false
    return
  }
  const index = props.filtered.indexOf(props.picked)
  const to: Record<string, number> = {
    Home: 0,
    End: props.filtered.length - 1,
    ArrowRight: index + 1,
    ArrowLeft: index - 1,
  }
  const next = to[event.key]
  if (next == null) return
  event.preventDefault()
  inspect.value = true
  const hit = props.filtered[next]
  if (hit) emit('pick', hit)
}
</script>
<template>
  <div class="relative min-h-0 flex-1">
    <canvas
      data-testid="hit-dots"
      tabindex="0"
      ref="canvas"
      :aria-label="t('analysis.hitDotsHint')"
      aria-keyshortcuts="ArrowLeft ArrowRight Home End Escape"
      class="absolute inset-0 size-full block cursor-pointer touch-pan-y select-none ctl-focus focus-visible:-outline-offset-2"
      @keydown="keys"
    />
    <span
      v-if="label && inspect"
      data-testid="hit-tip"
      role="status"
      class="absolute pointer-events-none rounded -translate-x-1/2 px-1 py-0.5 bg-accent text-bg text-xs font-mono whitespace-nowrap"
      :style="{ left: label.left + 'px', top: label.top + 'px' }"
      >{{ dur(picked.t) }} · {{ fmt(picked.amount) }}</span
    >
    <button v-if="view || scale" class="ctl-button ctl-compact absolute top-1 right-2" @click="reset">
      {{ t('analysis.resetZoom') }}
    </button>
  </div>
</template>
