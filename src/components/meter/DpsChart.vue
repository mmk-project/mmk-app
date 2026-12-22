<script setup lang="ts">
// DPS over time of the top actors: canvas, drawn at most once per animation frame, and only when its inputs change.
// The x axis is in seconds; each point covers `view.step` seconds and is drawn as damage per second,
// optionally averaged over the last `smoothSecs`. The seconds shown come from the chart view store
// (stores/chartView.ts), which the summary cards' lines follow too. When several points share a pixel
// column, their lowest and highest are drawn. Hovering the plot shows that point's values. Targets broken are marked by a vertical line.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import ChartTip from '@/components/chart/ChartTip.vue'
import { drawBreaks, drawXLabels, drawYGrid } from '@/lib/chart/axes'
import { useCanvas } from '@/lib/chart/canvas'
import { useTimeGestures } from '@/lib/chart/timeGestures'
import type { Tip } from '@/lib/chart/tip'
import { bossHealth, healthText } from '@/lib/detail'
import { compact, fmt, units } from '@/lib/format'
import { at, scaleTop, smooth, smoothPoints } from '@/lib/series'
import { theme } from '@/lib/theme'
import { SCALE, useChartViewStore } from '@/stores/chartView'
import { useMeterStore } from '@/stores/meter'
import { useNamesStore } from '@/stores/names'
import { usePrefsStore } from '@/stores/prefs'
import { lang, t, t as text } from '@/lib/i18n'

const MAX_LINES = 6
const PAD = { l: 50, r: 12, t: 10, b: 22 }

const meter = useMeterStore()
const names = useNamesStore()
const prefs = usePrefsStore()
const cv = useChartViewStore()
const canvas = useTemplateRef('canvas')

const lines = computed(() => {
  const v = meter.view
  if (!v || !v.timeline.length) return []
  const s = v.step || 1
  const k = smoothPoints(prefs.smoothSecs, s)
  return meter.actors
    .filter((a) => a.timeline.length)
    .slice(0, MAX_LINES)
    .map((a) => ({
      a,
      color: meter.colorOf(a),
      name: names.actorName(a),
      pts: smooth(a.timeline, k, 1 / s),
      k,
    }))
})

const health = computed(() => {
  const view = meter.view
  if (meter.replay && meter.replay.id !== view?.id) return ''
  return bossHealth(view?.health, names.bosses, meter.replay?.at)
    .map((p) => names.targetName(p.target, p.kind) + ' ' + healthText(p))
    .join(' · ')
})
const breaksLeftOut = computed(() => meter.view?.breaksLeftOut ?? 0)

/** Point i of a line; past its data (a live fight's quiet seconds) the points are 0 damage, still averaged. */
function valueAt(l: (typeof lines.value)[number], i: number, s: number) {
  if (i < l.pts.length) return l.pts[i]!
  const tl = l.a.timeline
  let sum = 0
  for (let j = Math.max(0, i - l.k + 1); j < tl.length; j++) sum += tl[j]!
  return sum / Math.min(i + 1, l.k) / s
}

/** Pointer position over the canvas, CSS px. */
let mouse: { x: number; y: number } | null = null
/** The view can scroll or was zoomed. */
const movable = computed(() => (cv.win?.hidden ?? 0) > 0 || cv.scale !== SCALE)
const tip = shallowRef<Tip | null>(null)
const width = ref(0)

let drawnKey = ''
const { schedule } = useCanvas(
  canvas,
  ({ w, h, dpr, begin }) => {
    const v = meter.view
    const win = cv.win
    const S = v?.step || 1
    const step = win?.scale ?? cv.scale
    const pw = w - PAD.l - PAD.r
    const top = PAD.t
    const ph = h - top - PAD.b
    const first = win?.from ?? 0
    const last = first + pw / step
    const full = win?.full ?? null
    const X = (t: number) => PAD.l + (t - first) * step
    const hi =
      mouse && mouse.x >= PAD.l && mouse.x <= w - PAD.r ? Math.floor((first + (mouse.x - PAD.l) / step) / S) : -1
    const key = `${w}x${h}@${dpr}:${first}:${full}:${step}:${hi}:${units.value}:${v ? v.id + ':' + v.hits + ':' + v.timeline.length + ':' + S : ''}:${lines.value.map((l) => l.color).join()}:${prefs.smoothSecs}`
    if (key === drawnKey) return
    drawnKey = key
    const ctx = begin()
    width.value = w
    if (!v || !v.timeline.length || !win) {
      tip.value = null
      return
    }
    const t = theme()
    const series = lines.value
    // Points drawn: from just left of the plot to just right of it.
    const a = Math.max(0, Math.floor(first / S) - 1)
    const stop = (l: (typeof series)[number]) => Math.min(full === null ? l.pts.length : full, Math.ceil(last / S) + 1)
    // The vertical scale fits the points drawn, so a part of the fight zoomed or scrolled to is not flattened by a
    // higher point elsewhere. The point just past each edge counts too: the line to it is partly in view.
    const ym = scaleTop(series, a, stop, (l, i) => valueAt(l, i, S))
    const Y = (y: number) => top + ph - (y / ym) * ph
    /** Center of point i. */
    const xs = (i: number) => X((i + 0.5) * S)
    const plot = { left: PAD.l, right: w - PAD.r, top, height: ph }

    drawYGrid(ctx, plot, ym, 4, t)
    // None at the very right edge.
    drawXLabels(ctx, first, last - 1e-9, X, h - PAD.b + 6, t)

    ctx.save()
    ctx.beginPath()
    ctx.rect(PAD.l, 0, pw, h)
    ctx.clip()

    // hovered point
    if (hi >= 0) {
      ctx.fillStyle = t.hover
      ctx.fillRect(X(hi * S), top, Math.max(1, step * S), ph)
    }

    // per-actor lines; points sharing a pixel column become one vertical stroke from their lowest to highest
    ctx.lineWidth = 2
    ctx.lineJoin = 'round'
    for (const l of series) {
      const { color } = l
      const b = stop(l)
      ctx.strokeStyle = color
      ctx.beginPath()
      let col = NaN,
        lo = 0,
        up = 0,
        end = 0
      for (let i = a; i < b; i++) {
        const x = xs(i),
          y = Y(valueAt(l, i, S))
        const c = Math.round(x)
        if (c === col) {
          lo = Math.max(lo, y)
          up = Math.min(up, y)
          end = y
          continue
        }
        if (lo !== up) {
          ctx.lineTo(col, lo)
          ctx.lineTo(col, up)
          ctx.lineTo(col, end)
        }
        if (i === a) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
        col = c
        lo = up = end = y
      }
      if (lo !== up) {
        ctx.lineTo(col, lo)
        ctx.lineTo(col, up)
        ctx.lineTo(col, end)
      }
      ctx.stroke()
    }

    drawBreaks(ctx, v.breaks ?? [], first, last, X, plot, t)

    // values at the hovered point
    if (hi >= 0) {
      for (const l of series) {
        if (hi >= (full === null ? l.pts.length : full)) continue
        ctx.fillStyle = l.color
        ctx.beginPath()
        ctx.arc(xs(hi), Y(valueAt(l, hi, S)), 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()

    if (hi < 0 || !mouse) tip.value = null
    else
      tip.value =
        hi < (full === null ? v.timeline.length : full)
          ? {
              left: xs(hi),
              time: at(hi * S, S),
              rows: series
                .filter((l) => hi < (full === null ? l.pts.length : full))
                .map((l) => ({ color: l.color, name: l.name, value: compact(valueAt(l, hi, S)) })),
              breaks: (v.breaks ?? [])
                .filter(([t]) => t >= hi * S && t < (hi + 1) * S)
                .map(([, k]) => names.monsterName(k) || text('common.target')),
            }
          : null
  },
  () => {
    drawnKey = ''
    const el = canvas.value
    if (el) cv.plotWidth = Math.max(1, el.clientWidth - PAD.l - PAD.r)
  },
)

// The same gestures as the analysis page's charts; a drag scrolls (there is nothing to select here).
useTimeGestures(canvas, {
  pan: (dx) => {
    // Values are of where the pointer was: gone while the chart moves under it.
    if (mouse) mouse = null
    cv.pan(dx)
    schedule()
  },
  zoom: (f, x) => cv.zoom(f, x - PAD.l, Math.max(1, (canvas.value?.clientWidth ?? 0) - PAD.l - PAD.r)),
  hover: (p) => {
    mouse = p
    schedule()
  },
  reset: () => cv.reset(),
})

watch([() => meter.view, () => cv.win, lines, units, lang], schedule)
let release = () => {}
onMounted(() => (release = cv.use()))
onBeforeUnmount(() => {
  release()
  cv.plotWidth = null
})
</script>

<template>
  <div class="card" flex flex-col relative>
    <p v-if="breaksLeftOut" px-3 class="hint" data-left-out>
      {{ t('chart.breaksLeftOut', { n: fmt(breaksLeftOut) }) }}
    </p>
    <!-- The pointer is handled in src/lib/chart/timeGestures.ts. -->
    <div flex-1 relative min-h-0>
      <canvas
        ref="canvas"
        aria-label="DPS"
        absolute
        inset-0
        size-full
        block
        touch-pan-y
        select-none
        :class="{ 'cursor-grab active:cursor-grabbing': movable }"
      ></canvas>
      <span v-if="health" class="plot-health">{{ health }}</span>
      <ChartTip v-if="tip" :tip="tip" :width="width" />
    </div>
  </div>
</template>
