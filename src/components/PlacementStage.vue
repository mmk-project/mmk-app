<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, watch, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import UiIcon from './UiIcon.vue'
import { GRIP_HEIGHT, GRIP_MIN_WIDTH, anchorAxis, cornerAt, fitPanel, restoreAxis, zoomOf, type Point } from '@/overlay/stage'
import { TABLES, type Lang } from '@/lib/localeText'
import type { Anchor, Appearance, Widget } from './widgets'

const props = defineProps<{ widget: Widget; look: Appearance; locale: Lang; nativeHeight: number }>()
const emit = defineEmits<{ pin: [point: Anchor]; hold: [active: boolean]; move: [point: Anchor]; cancel: [] }>()
const stage = ref<HTMLElement>()
const content = ref<HTMLElement>()
const grip = ref<HTMLButtonElement>()
const area = useElementSize(stage)
const source = useElementSize(content)
const l = computed(() => TABLES[props.locale])
const desired = ref<Point>()
const corners = { notice: 'topRight', rank: 'left', workshop: 'bottomLeft', map: 'right' } as const
const bounds = computed(() => {
  const w = area.width.value,
    h = area.height.value
  const saved = props.look.position
  const native = saved && 'right' in saved ? saved : undefined
  const frame = { scale: props.look.size, refH: native?.refH ?? null }
  const wanted = zoomOf(frame, props.nativeHeight)
  const scale = zoomOf(frame, props.nativeHeight, {
    area: { w, h },
    source: { w: source.width.value, h: source.height.value },
  })
  const size = { w: source.width.value * scale, h: source.height.value * scale }
  const ready = w > 0 && h > 0 && size.w > 0 && size.h > 0
  const clamp = (n: number, end: number) => Math.max(0, Math.min(end, n))
  // Save fractions of the available span so a resized preview restores the same relative position.
  const p =
    desired.value ??
    (native
      ? { x: restoreAxis(native.right, native.x, size.w, w), y: restoreAxis(native.bottom, native.y, size.h, h) }
      : saved
        ? { x: saved.x * (w - size.w), y: saved.y * (h - size.h) }
        : cornerAt(corners[props.widget], { w, h }, size))
  const width = Math.max(source.width.value, GRIP_MIN_WIDTH)
  const gripH = GRIP_HEIGHT * scale
  const pos = fitPanel(
    { x: clamp(p.x, w - size.w), y: clamp(p.y, h - size.h) },
    { w, h },
    size,
    { left: 0, right: size.w - width * scale, h: gripH, drag: 80 * scale, pin: 60 * scale, gap: 4 * scale },
    false,
  )
  // Small panels have a wider control row. Keep it in view independently of their size.
  return {
    ready,
    scale,
    fit: scale < wanted,
    size,
    x: clamp(pos.x, w - size.w),
    y: pos.y,
    width,
    gripH,
    shift: pos.pinShift,
    above: pos.above,
    // The native cancellation controls stay at the end opposite the grip.
    gripNearTop: (pos.above ? pos.y - gripH : pos.y + size.h) < h / 2,
  }
})
let drag: { id: number; x: number; y: number; initial: Point } | undefined
function start(e: PointerEvent) {
  if (drag || e.button !== 0 || !e.isPrimary) return
  if (grip.value?.hasPointerCapture(e.pointerId) === false && e.isTrusted) grip.value.setPointerCapture(e.pointerId)
  const { x, y } = bounds.value
  emit('hold', true)
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, initial: { x, y } }
}
function move(e: PointerEvent) {
  if (drag?.id !== e.pointerId) return
  desired.value = { x: drag.initial.x + e.clientX - drag.x, y: drag.initial.y + e.clientY - drag.y }
}
function stop(e: PointerEvent) {
  if (drag?.id !== e.pointerId) return
  if (e.type !== 'pointerup') desired.value = drag.initial
  drag = undefined
  emit('hold', false)
  if (props.nativeHeight) {
    if (e.type !== 'pointerup') emit('cancel')
    else if (bounds.value.ready) emit('move', nativeAnchor())
  }
}
onBeforeUnmount(() => {
  if (drag) emit('hold', false)
  drag = undefined
})
function nudge(e: KeyboardEvent) {
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
  e.preventDefault()
  const step = e.shiftKey ? 10 : 1
  const { x, y, size, gripH } = bounds.value
  const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
  const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
  // A tall preview may leave no room for the grip on either side in the middle.
  // Jump across that gap in the requested direction before fitPanel projects back.
  const belowEnd = area.height.value - size.h - gripH
  const next = y + dy
  const inGap = next > belowEnd && next < gripH
  desired.value = { x: x + dx, y: inGap ? (dy > 0 ? gripH : belowEnd) : next }
}
defineExpose({
  key(key: string, shiftKey: boolean) {
    if (!bounds.value.ready || drag) return
    if (key === 'Enter') pin()
    else nudge(new KeyboardEvent('keydown', { key, shiftKey }))
  },
})
function nativeAnchor(): Anchor {
  const { x, y, size } = bounds.value
  const saved = props.look.position
  const previous = saved && 'right' in saved ? saved : undefined
  if (!desired.value && previous) return previous
  const h = anchorAxis(x, size.w, area.width.value)
  const v = anchorAxis(y, size.h, area.height.value)
  return { x: h.ratio, y: v.ratio, right: h.end, bottom: v.end, refH: previous?.refH ?? props.nativeHeight }
}
function pin() {
  if (!bounds.value.ready) return
  emit('pin', nativeAnchor())
}
watch(
  () => bounds.value.ready,
  (ready) => {
    if (ready) void nextTick(() => grip.value?.focus({ preventScroll: true }))
  },
)
</script>
<template>
  <slot name="header" :fitted="bounds.ready && bounds.fit" :grip-near-top="bounds.gripNearTop" />
  <div
    ref="stage"
    data-testid="stage"
    class="relative flex-1 min-h-0 overflow-hidden h-full"
  >
    <div
      class="absolute"
      :style="{ left: bounds.x + 'px', top: bounds.y + 'px', visibility: bounds.ready ? 'visible' : 'hidden' }"
    >
      <div
        data-testid="panel"
        :data-overlay-hit="nativeHeight || undefined"
        class="relative pointer-events-auto"
        :style="{ width: bounds.size.w + 'px', height: bounds.size.h + 'px' }"
      >
        <div
          ref="content"
          class="absolute w-max origin-top-left"
          :style="{
            transform: 'scale(' + bounds.scale + ')',
          }"
        >
          <slot />
        </div>
      </div>
      <div
        class="absolute pointer-events-auto ctl-standard flex gap-1 items-center bg-panel border border-line-strong px-1"
        :class="bounds.above ? 'bottom-full origin-bottom-left' : 'top-full origin-top-left'"
        data-testid="grip-row"
        :data-overlay-hit="nativeHeight || undefined"
        :style="{ left: bounds.shift + 'px', width: bounds.width + 'px', transform: 'scale(' + bounds.scale + ')' }"
      >
        <button
          ref="grip"
          data-testid="grip"
          class="ctl-focus flex-1 ctl-compact touch-none cursor-grab active:cursor-grabbing select-none text-xs text-chip flex gap-1 items-center justify-start pl-1"
          :aria-label="l['common.dragMove']"
          @pointerdown="start"
          @pointermove="move"
          @pointerup="stop"
          @pointercancel="stop"
          @lostpointercapture="stop"
          @keydown="nudge"
        >
          <UiIcon name="grip" :size="14" />
          {{ l['common.dragMove'] }}
        </button>
        <button class="ctl-button ctl-compact" data-testid="pin" @click="pin">
          <UiIcon name="pin" :size="12" />{{ l['common.pin'] }}
        </button>
      </div>
    </div>
  </div>
</template>
