<script setup lang="ts">
// Why a hit did what it did: each hit of the player (and their pets) as a dot over the fight (height its
// damage, critical ones in the accent color), and for the one picked (the biggest at first) what was on its
// target and on the player then (with stacks), the stacks it used up and the hits that had put them on (their dots
// in cyan), and what the player did in the five seconds before. Hits that used up stacks are diamonds.
// Tap or click a dot to pick it; hold a finger and move it to run along the dots; zoom with two fingers or the wheel,
// drag to move along. The damage zooms too: the wheel over its axis (or with alt), two fingers spread up and down;
// a drag moves up and down (lib/chart/timeGestures.ts).
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { drawBreaks, drawXLabels, drawYGrid } from '@/lib/chart/axes'
import { useCanvas } from '@/lib/chart/canvas'
import { useTimeGestures, type Point } from '@/lib/chart/timeGestures'
import { panValues, panView, timeAxis, useLocalView, valueAxis, zoomValues, zoomView, type TimeView, type ValueView } from '@/lib/chart/view'
import { inRange, type Fight, type SkillRow, type Who } from '@/lib/analysis'
import { compact, fmt, units } from '@/lib/format'
import IconOrSlot from '@/components/IconOrSlot.vue'
import HitReceipt from '@/components/analysis/HitReceipt.vue'
import { calcOf, effectSkills, tagName, tagsOf } from '@/lib/hitCalc'
import { BEFORE_SECS, biggest, chainBefore, conversionMap, effectsAt } from '@/lib/hits'
import { alpha, theme } from '@/lib/theme'
import { useNamesStore } from '@/stores/names'
import { healthAt, healthText } from '@/lib/detail'
import type { HealthPoint, HitLog, HitView } from '@/types'
import { lang, N, t } from '@/lib/i18n'

const props = defineProps<{
  fight: Fight
  who: Who
  log: HitLog
  health: HealthPoint[]
  /** Seconds picked on the DPS chart: hits outside it dimmed. */
  range: [number, number] | null
  /** Name of anyone in the fight (targets too). */
  nameOf: (id: number) => string
  /** One skill's hits only (its ids), the others faint; null for all. */
  skill: SkillRow | null
  /** Seconds shown (zoomed into), or null for all. */
  view: TimeView | null
  /** Damage shown (zoomed into), or null for the scale of what is in view. */
  yView: ValueView | null
}>()
const emit = defineEmits<{ clearSkill: []; view: [value: TimeView | null]; yView: [value: ValueView | null] }>()
const lv = useLocalView(() => props.view, (v) => emit('view', v))
const ly = useLocalView<ValueView>(() => props.yView, (v) => emit('yView', v))
const names = useNamesStore()

const PAD = { l: 48, r: 10, t: 10, b: 22 }
const canvas = useTemplateRef('canvas')
const picked = shallowRef<HitView | null>(null)
/** The hits looked at: of the skill picked, or all. */
function matches(hit: HitView) {
  const skill = props.skill
  return !skill || (hit.src === skill.ownerId && skill.ids.includes(hit.skill))
}
const hits = computed(() => (props.skill ? props.log.hits.filter(matches) : props.log.hits))
function initialHit(list: HitView[]) {
  const { view, range } = props
  const visible = view ? list.filter(h => h.t >= view[0] && h.t <= view[1]) : list
  const selected = range && biggest(list.filter(h => inRange(h.t, range, props.fight.duration)))
  return selected ?? biggest(visible) ?? biggest(list)
}
watch(hits, (l) => {
  const seq = picked.value?.seq
  picked.value = l.find((h) => h.seq === seq) ?? initialHit(l)
}, { immediate: true })
const index = computed(() => hits.value.findIndex(h => h.seq === picked.value?.seq))
const detail = useTemplateRef('detail')
watch(picked, () => detail.value?.scrollTo(0, 0), { flush: 'post' })
const pickedHealth = computed(() => {
  const hit = picked.value
  return hit ? healthText(healthAt(props.health, hit.dst, hit.t)) : ''
})

const colorOf = computed(() => new Map((props.who.parts ?? [props.who]).map((w) => [w.id, w.color])))
/** The player and their pets: whose effects come first. */
const mine = computed(() => new Set((props.who.parts ?? [props.who]).map((w) => w.id)))
const conv = computed(() => conversionMap(props.log, mine.value))
/** Stacks the picked hit used up, and the hits that had put them on. */
const used = computed(() => (picked.value ? (conv.value.of.get(picked.value.seq) ?? []) : []))
const sources = computed(() => new Set(used.value.flatMap((c) => c.from.map((f) => f.hit.seq))))
/** Where the stacks the picked hit put on went. */
const into = computed(() => (picked.value ? (conv.value.into.get(picked.value.seq) ?? []) : []))

const destinations = computed(() => new Set(into.value.map(x => x.hit.seq)))
const end = () => props.fight.duration
const axis = (w = canvas.value?.clientWidth ?? 1) => timeAxis(lv.get(), end(), PAD.l, w - PAD.r)
/** The top of the scale: the biggest hit shown; with `all`, of the whole fight (as far as the values zoom out). */
const peak = (all: boolean) => {
  const [a, z] = (!all && props.view) || [0, Infinity]
  let m = 1
  for (const h of props.log.hits) if (h.t >= a && h.t <= z && h.amount > m) m = h.amount
  return m * 1.08
}
const ymax = computed(() => peak(false))
const ytop = computed(() => peak(true))
const yaxis = (h = canvas.value?.clientHeight ?? 1) => {
  const [lo, hi] = ly.get() ?? [0, ymax.value]
  return valueAxis(lo, hi, PAD.t, h - PAD.t - PAD.b)
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, diamond: boolean) {
  ctx.beginPath()
  if (diamond) {
    r *= 1.5
    ctx.moveTo(x, y - r)
    ctx.lineTo(x + r, y)
    ctx.lineTo(x, y + r)
    ctx.lineTo(x - r, y)
    ctx.closePath()
  } else ctx.arc(x, y, r, 0, Math.PI * 2)
}

const { schedule } = useCanvas(canvas, ({ w, h, begin }) => {
  const ctx = begin()
  const t = theme()
  const ph = h - PAD.t - PAD.b
  const ax = axis(w)
  const X = ax.X
  const ya = yaxis(h)
  const Y = ya.Y
  const plot = { left: PAD.l, right: w - PAD.r, top: PAD.t, height: ph }
  // Where it drew, for tests to find a hit's dot with the chart's own geometry (e2e/lib.ts plotOf): the plot in CSS
  // px of the canvas, as drawn at this size, and the seconds and damage at its edges.
  canvas.value!.dataset.plot = JSON.stringify({ w, h, ...plot, from: ax.from, to: ax.to, lo: ya.lo, hi: ya.hi })
  drawYGrid(ctx, plot, ya.hi, 3, t, ya.lo)
  drawXLabels(ctx, ax.from, ax.to, X, h - PAD.b + 6, t)
  ctx.save()
  ctx.beginPath()
  // Zoomed into the damage, dots past the plot's top or bottom are cut off.
  if (ly.get()) ctx.rect(PAD.l - 6, PAD.t - 4, w - PAD.l - PAD.r + 12, ph + 8)
  else ctx.rect(PAD.l - 6, 0, w - PAD.l - PAD.r + 12, h - PAD.b)
  ctx.clip()
  drawBreaks(ctx, props.fight.breaks, ax.from, ax.to, X, plot, t)
  const r = props.range
  const src = sources.value
  const of = conv.value.of
  // Ordinary hits under the critical ones, those that led to the one picked on top.
  for (const layer of [0, 1, 2])
    for (const hit of props.log.hits) {
      const lead = src.has(hit.seq) || destinations.value.has(hit.seq)
      if ((lead ? 2 : hit.crit ? 1 : 0) !== layer || hit.t < ax.from - 1 || hit.t > ax.to + 1) continue
      const out = (r && !inRange(hit.t, r, props.fight.duration)) || !matches(hit)
      const color = src.has(hit.seq) ? t.hitSource : destinations.value.has(hit.seq) ? t.hitTarget : hit.crit ? t.accent : (colorOf.value.get(hit.src) ?? t.other)
      ctx.fillStyle = alpha(color, lead ? 1 : out ? 0.15 : hit.crit ? 0.9 : 0.55)
      dot(ctx, X(hit.t), Y(hit.amount), lead ? 3 : hit.crit ? 2.5 : 2, of.has(hit.seq))
      ctx.fill()
    }
  const p = picked.value
  if (p) {
    const arrow = (from: HitView, to: HitView, color: string) => {
      const x = X(from.t), y = Y(from.amount)
      const dx = X(to.t) - x, dy = Y(to.amount) - y
      const length = Math.hypot(dx, dy) - 6
      if (length < 6) return
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(Math.atan2(dy, dx))
      ctx.strokeStyle = color
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(4, 0)
      ctx.lineTo(length, 0)
      ctx.moveTo(length - 5, -3)
      ctx.lineTo(length, 0)
      ctx.lineTo(length - 5, 3)
      ctx.stroke()
      ctx.restore()
    }
    for (const c of used.value) for (const f of c.from) arrow(f.hit, p, t.hitSource)
    for (const target of into.value) arrow(p, target.hit, t.hitTarget)
    const x = X(p.t), y = Y(p.amount)
    ctx.fillStyle = t.accent
    dot(ctx, x, y, 5.5, false)
    ctx.fill()
    ctx.strokeStyle = t.textStrong
    ctx.lineWidth = 1.5
    ctx.stroke()
    if (x >= plot.left && x <= plot.right && y >= PAD.t && y <= PAD.t + ph) {
      const label = clock(p.t) + '  ' + fmt(p.amount)
      ctx.font = t.numFont
      const width = ctx.measureText(label).width + 12
      const left = Math.max(PAD.l, Math.min(w - PAD.r - width, x - width / 2))
      const top = y > PAD.t + 30 ? y - 30 : y + 10
      ctx.beginPath()
      ctx.roundRect(left, top, width, 20, 4)
      ctx.fill()
      ctx.fillStyle = t.bg
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, left + 6, top + 10)
    }
  }
  ctx.restore()
})
watch(() => [props.log, props.range, props.skill, props.view, props.yView, picked.value, units.value, props.who, lang.value], schedule)

/** The hit nearest a point (within a finger's width), else none. */
function hitAt(p: Point, touch: boolean): HitView | null {
  const el = canvas.value
  if (!el) return null
  const X = axis().X
  const Y = yaxis().Y
  let best: HitView | null = null,
    dist = (touch ? 24 : 12) ** 2
  for (const h of hits.value) {
    const dx = X(h.t) - p.x
    const dy = Y(h.amount) - p.y
    if (dx * dx + dy * dy < dist) {
      dist = dx * dx + dy * dy
      best = h
    }
  }
  return best
}
const plotWidth = () => Math.max(1, (canvas.value?.clientWidth ?? 0) - PAD.l - PAD.r)
const gestures = useTimeGestures(canvas, {
  zoom: (k, x) => lv.set(zoomView(lv.get(), end(), k, axis().T(x))),
  pan: (dx) => {
    const v = lv.get()
    if (v) lv.set(panView(v, end(), (-dx * (v[1] - v[0])) / plotWidth()))
  },
  zoomY: (k, y) => ly.set(zoomValues(ly.get() ?? [0, ymax.value], ytop.value, k, yaxis().V(y))),
  panY: (dy) => {
    const v = ly.get()
    if (v) ly.set(panValues(v, ytop.value, dy * yaxis().perPx))
  },
  yAxis: PAD.l,
  reset: () => {
    lv.set(null)
    ly.set(null)
  },
  tap: (p, touch) => {
    const h = hitAt(p, touch)
    if (h) picked.value = h
  },
  // A finger held down runs along the dots (a mouse only points).
  hover: (p) => {
    if (!p || !gestures.busy()) return
    const h = hitAt(p, true)
    if (h) picked.value = h
  },
})

function clock(s: number) {
  const tenths = Math.round(s * 10)
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`
}
const rank = computed(() => (picked.value ? 1 + hits.value.filter((h) => h.amount > picked.value!.amount).length : 0))
const onTarget = computed(() => (picked.value ? effectsAt(props.log, picked.value.dst, picked.value, mine.value, names.buffName) : []))
const onSelf = computed(() => (picked.value ? effectsAt(props.log, picked.value.src, picked.value, mine.value, names.buffName) : []))
/** Rows of effects shown before the rest is asked for (a field boss carries dozens). */
const FEW = 6
const all = ref(false)
watch(picked, () => (all.value = false))
const chain = computed(() => (picked.value ? chainBefore(props.log, picked.value, props.who.uses) : []))
const calc = computed(() => (picked.value ? calcOf(picked.value) : null))
/** Whether the record has receipts at all (older ones do not). */
const hasCalc = computed(() => props.log.hits.some((h) => calcOf(h)))
/** The skill behind each effect, where a receipt names it. */
const skillOf = computed(() => effectSkills(props.log.hits))
/** Show a hit: pick it, and bring it into view when zoomed in away from it. */
function show(h: HitView) {
  if (!matches(h)) emit('clearSkill')
  picked.value = h
  const v = props.view
  if (v && (h.t < v[0] || h.t > v[1])) emit('view', panView(v, end(), h.t - (v[0] + v[1]) / 2))
  const y = props.yView
  if (y && (h.amount < y[0] || h.amount > y[1])) emit('yView', panValues(y, ytop.value, h.amount - (y[0] + y[1]) / 2))
}
</script>

<template>
  <div class="hit-layout" flex-1 min-h-0 gap-1.5>
    <div flex flex-col min-w-0 min-h-0>
      <p v-if="skill" flex items-center gap-1.5 px-3 text-xs>
        <span text-muted>{{ t('analysis.only') }}</span><b text-strong>{{ skill.name }}</b><span text-muted font-mono>{{ t('analysis.hitsN', { n: hits.length }) }}</span>
        <button type="button" class="btn" py-0 text-xs @click="emit('clearSkill')">{{ t('analysis.showAll') }}</button>
      </p>
      <div relative flex-1 min-h-0>
        <!-- Up and down swipes scroll the page; the rest is the chart's. -->
        <canvas ref="canvas" :aria-label="t('analysis.hitDotsHint')" absolute inset-0 size-full block cursor-pointer touch-pan-y select-none></canvas>
      </div>
    </div>
    <div v-if="picked" ref="detail" class="hit-detail" data-hit-detail :data-seq="picked.seq" min-w-0 min-h-0 overflow-auto border border-line rounded-lg>
      <header sticky top-0 z-1 bg-panel border-b border-line flex items-center gap-1 px-2 min-h-8>
        <b text-sm text-strong>{{ t('analysis.hitDetails') }}</b>
        <button type="button" data-hit-prev class="btn-ghost" :aria-label="t('analysis.hitPrev')" :disabled="index <= 0" @click="show(hits[index - 1]!)">‹</button>
        <span font-mono text-xs text-strong>{{ clock(picked.t) }}</span>
        <button type="button" data-hit-next class="btn-ghost" :aria-label="t('analysis.hitNext')" :disabled="index < 0 || index + 1 >= hits.length" @click="show(hits[index + 1]!)">›</button>
        <b ml-auto text-accent text-lg font-mono>{{ fmt(picked.amount) }}</b>
      </header>
      <div data-hit-summary flex items-center gap-2 p-2>
        <IconOrSlot :src="names.skillIcon(picked.skill)" size-9 shrink-0 rounded bg-raised object-contain>
          <span grid place-items-center size-9 shrink-0 rounded bg-raised text-hit-source font-bold>{{ names.skillName(picked.skill).slice(0, 1) }}</span>
        </IconOrSlot>
        <div flex-1 min-w-0>
          <div flex items-baseline gap-x-2 flex-wrap>
            <strong text-hit-source break-all>{{ names.skillName(picked.skill) }}</strong>
            <span text-xs text-strong break-all>{{ picked.src === who.id ? who.name : nameOf(picked.src) }}</span>
          </div>
          <p text-xs text-muted break-words>
            {{ skill ? t('analysis.biggestForSkill', { n: rank }) : t('analysis.biggestInFight', { n: rank }) }}
            → {{ nameOf(picked.dst) }} {{ pickedHealth }}
          </p>
        </div>
        <div flex flex-wrap justify-end gap-x-1 text-xs text-muted class="max-w-1/3">
          <span v-if="picked.crit">{{ t('common.crit') }}</span>
          <span v-for="tag in tagsOf(picked)" :key="tag">{{ tagName(tag) }}</span>
        </div>
      </div>
      <section v-for="c in used" :key="c.key">
        <h3 class="hit-head" text-hit-source>
          <span shrink-0>● {{ t('analysis.stackSource') }}</span>
          <span ml-auto text-right>{{ t('analysis.consumed') }} {{ names.buffName(c.key) }} {{ t('analysis.stacksN', { n: c.stacks }) }}{{ t('analysis.fromHits', { n: c.from.length }) }}</span>
        </h3>
        <button v-for="f in c.from" :key="f.hit.seq" type="button" :data-hit-source="f.hit.seq" class="hit-row" @click="show(f.hit)">
          <b text-hit-source font-mono>{{ clock(f.hit.t) }}</b>
          <span truncate :title="names.skillName(f.hit.skill)">{{ names.skillName(f.hit.skill) }}</span>
          <small ml-auto text-muted>{{ compact(f.hit.amount) }}</small>
          <small text-muted>{{ t('analysis.provided') }} {{ t('analysis.stacksN', { n: f.stacks }) }}</small>
          <span text-hit-source>↗</span>
        </button>
      </section>
      <section v-if="into.length">
        <h3 class="hit-head" text-hit-target>
          <span>● {{ t('analysis.stackTarget') }}</span>
          <span ml-auto>{{ t('analysis.stacksN', { n: into.reduce((total, x) => total + x.stacks, 0) }) }}</span>
        </h3>
        <button v-for="(x, i) in into" :key="i" type="button" :data-hit-target="x.hit.seq" class="hit-row" @click="show(x.hit)">
          <b text-hit-target font-mono>{{ clock(x.hit.t) }}</b>
          <span truncate :title="names.skillName(x.hit.skill)">{{ names.skillName(x.hit.skill) }}</span>
          <small ml-auto truncate text-muted>{{ names.buffName(x.key) }}</small>
          <small text-muted>{{ t('analysis.consumed') }} {{ t('analysis.stacksN', { n: x.stacks }) }}</small>
          <span text-hit-target>↗</span>
        </button>
      </section>
      <HitReceipt v-if="calc" :calc="calc" :skill="picked.skill" :amount="picked.amount" :absorbed="picked.absorbed ?? 0" :target="nameOf(picked.dst)" />
      <p v-else-if="hasCalc" text-muted class="hit-row">{{ t('analysis.noBreakdown') }}</p>
      <div grid grid-cols-2>
        <section v-for="[title, list] in [[N('analysis.target'), onTarget], [N('analysis.yourself'), onSelf]] as const" :key="title" min-w-0>
          <h3 class="hit-head">{{ t(title) }}</h3>
          <p v-if="!log.hasEffects || !list.length" class="hit-row" text-xs text-muted>{{ t(!log.hasEffects ? 'analysis.noEffectData' : 'analysis.noEffects') }}</p>
          <ul v-else>
            <li v-for="e in all ? list : list.slice(0, FEW)" :key="e.name" class="hit-row" whitespace-nowrap text-xs>
              <span truncate :class="e.mine ? 'text-text' : 'text-muted'" :title="e.name">{{ e.name }}</span>
              <b v-if="e.stacks > 1" shrink-0 font-mono text-strong>{{ t('analysis.stacksN', { n: e.stacks }) }}</b>
              <span v-if="skillOf.has(e.key)" text-muted truncate :title="names.skillName(skillOf.get(e.key)!)">← {{ names.skillName(skillOf.get(e.key)!) }}</span>
              <span v-if="e.count > 1" font-mono text-muted :title="t('analysis.sameNameEffects', { n: e.count })">{{ t('common.times', { n: e.count }) }}</span>
              <span v-if="!e.mine" text-muted>{{ t('analysis.others') }}</span>
              <span v-if="e.endedBy" text-accent>{{ t('analysis.goneAfterHit') }}</span>
            </li>
            <li v-if="!all && list.length > FEW" class="hit-row">
              <button type="button" class="btn-ghost" @click="all = true">{{ t('analysis.more', { n: list.length - FEW }) }}</button>
            </li>
          </ul>
        </section>
      </div>
      <section data-before>
        <h3 class="hit-head">{{ t('analysis.secondsBefore', { n: BEFORE_SECS }) }}</h3>
        <p v-if="!chain.length" class="hit-row" text-muted>{{ t('analysis.noOtherActions') }}</p>
        <ol v-else>
          <li v-for="(c, i) in chain" :key="i" class="hit-row" whitespace-nowrap>
            <span shrink-0 font-mono text-muted :title="c.dt.toFixed(1) + 's'">{{ clock(picked.t + c.dt) }}</span>
            <template v-if="c.use">
              <span truncate :title="c.use">{{ c.use }}</span>
              <small ml-auto text-muted>{{ t('analysis.cast') }}</small>
            </template>
            <template v-else-if="c.hit">
              <span shrink-0 :class="sources.has(c.hit.seq) ? 'text-hit-source' : 'text-text'">{{ names.skillName(c.hit.skill) }}</span>
              <small v-if="c.hit.dst !== picked.dst" truncate text-muted>→ {{ nameOf(c.hit.dst) }}</small>
              <b ml-auto font-mono :class="c.hit.crit ? 'text-accent' : 'text-strong'" :title="fmt(c.hit.amount)">{{ compact(c.hit.amount) }}</b>
            </template>
          </li>
        </ol>
      </section>
    </div>
  </div>
</template>
