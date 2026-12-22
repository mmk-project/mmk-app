<script setup lang="ts">
// One panel on the page over the game (StageApp.vue): where its settings put it in the game's drawing area, as big as
// they say and as the drawing area has grown, and dragged by its handle (OverlayHandle.vue) while it is not pinned.
// A panel that is not placed yet starts in its corner (`PANELS`).
import { computed, inject, onMounted, onUnmounted, provide, ref, useTemplateRef, watch } from 'vue'
import { type OverlayWidget, api } from '@/lib/backend'
import { type Corner, type Grip, type Placement, PANEL, STAGE, anchorAxis, cornerAt, fitPanel, frameOf, restoreAxis, zoomOf } from './stage'

const props = defineProps<{
  widget: OverlayWidget
  corner: Corner
  /** The drawing area (css pixels) and its height in pixels. */
  size: { w: number; h: number; px: number }
}>()
const emit = defineEmits<{ hold: [boolean]; resize: [] }>()

const stage = inject(STAGE)!
const el = useTemplateRef<HTMLElement>('el')
const frame = computed(() => (stage.config.value ? frameOf(stage.config.value, props.widget) : null))
const pinned = computed(() => frame.value?.pinned ?? false)
const zoom = computed(() => (frame.value ? zoomOf(frame.value, props.size.px) : 1))

/** The saved point is the content's top left, independent of the grip's side or visibility. */
const drawn = ref({ w: 0, h: 0, grip: null as Grip | null })
// A pinned grip is measured outside the flow. Reopening or rescaling must preserve the same clamp.
function measure() {
  const e = el.value
  if (!e) return
  const bounds = e.getBoundingClientRect()
  const handle = e.querySelector<HTMLElement>('[data-overlay-grip]')
  const button = handle?.querySelector<HTMLElement>('[data-overlay-pin]')
  let grip: Grip | null = null
  if (handle && button) {
    const parent = handle.parentElement!
    const row = getComputedStyle(parent)
    const gap = parent.childElementCount > 1 ? parseFloat(row.rowGap) || 0 : 0
    const style = getComputedStyle(handle)
    const rect = handle.getBoundingClientRect()
    const z = zoom.value
    const padding = (parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth)) * z
    const pin = button.getBoundingClientRect().width
    const between = (parseFloat(style.columnGap) || 0) * z
    const left = parseFloat(row.paddingLeft) * z
    const right = parseFloat(row.paddingRight) * z + padding
    grip = {
      left, right, h: rect.height + gap * z,
      drag: bounds.width - left - right - pin - between, pin, gap: between,
    }
  }
  const h = pinned.value ? bounds.height : bounds.height - (grip?.h ?? 0)
  drawn.value = { w: bounds.width, h, grip }
  emit('resize')
}
const sizer = new ResizeObserver(measure)
onMounted(() => el.value && sizer.observe(el.value))
onUnmounted(() => sizer.disconnect())
watch([zoom, pinned], measure, { flush: 'post' })

/** Where a drag has it now (css pixels); null while not dragged. */
const dragged = ref<{ x: number; y: number } | null>(null)

const at = computed<Placement>((previous) => {
  const f = frame.value
  const s = props.size
  const p = dragged.value ?? (f?.relX != null && f.relY != null ? {
    x: restoreAxis(f.right ?? false, f.relX, drawn.value.w, s.w),
    y: restoreAxis(f.bottom ?? false, f.relY, drawn.value.h, s.h),
  } : cornerAt(props.corner, s, drawn.value))
  return fitPanel(p, s, drawn.value, drawn.value.grip, previous?.above ?? false)
})

const above = computed(() => !pinned.value && at.value.above)
const top = computed(() => at.value.y - (above.value ? drawn.value.grip!.h : 0))
const pinShift = computed(() => at.value.pinShift / zoom.value)
const hidePin = computed(() => at.value.hidePin)

function place(pin: boolean, moved = false) {
  const f = frame.value
  const s = props.size
  const { w, h } = drawn.value
  if (!f || s.w <= 0 || s.h <= 0 || w <= 0 || h <= 0) return
  const refH = f.refH ?? Math.round(s.px)
  // Only a new placement chooses sides. Never write back a temporary clamp on resize or on pin.
  if (moved || f.right == null || f.bottom == null || f.relX == null || f.relY == null) {
    const old = !moved && f.relX != null && f.relY != null
    const x = anchorAxis(old ? f.relX! * s.w : at.value.x, w, s.w)
    const y = anchorAxis(old ? f.relY! * s.h : at.value.y, h, s.h)
    f.right = x.end
    f.bottom = y.end
    f.relX = x.ratio
    f.relY = y.ratio
  }
  f.pinned = pin
  f.refH = refH
  void api.overlayPlace(props.widget, pin, f.relX, f.relY, refH, f.right, f.bottom)
}

// Convert a saved top-left point once, after content (including a late notice) can be measured.
watch([frame, drawn, () => props.size], () => {
  const f = frame.value
  if (f?.relX != null && f.relY != null && (f.right == null || f.bottom == null)) place(f.pinned)
}, { flush: 'post' })

function drag(e: PointerEvent) {
  if (e.button !== 0 || pinned.value) return
  const handle = e.currentTarget as HTMLElement
  handle.setPointerCapture(e.pointerId)
  let last = e
  emit('hold', true)
  const move = (m: PointerEvent) => {
    // For oversized content the valid ranges above and below are disjoint. Keep the movement
    // between them, dropping only the excess beyond the two outer limits.
    const y = (dragged.value?.y ?? at.value.y) + m.clientY - last.clientY
    dragged.value = {
      x: at.value.x + m.clientX - last.clientX,
      y: Math.max(-drawn.value.h, Math.min(props.size.h, y)),
    }
    last = m
  }
  const end = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', end)
    handle.removeEventListener('pointercancel', end)
    if (dragged.value) place(false, true)
    dragged.value = null
    emit('hold', false)
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', end)
  handle.addEventListener('pointercancel', end)
}

provide(PANEL, { widget: props.widget, pinned, above, pinShift, hidePin, pin: () => place(true), drag })
</script>

<template>
  <div
    ref="el"
    :data-panel="widget"
    :data-pinned="pinned || undefined"
    absolute
    left-0
    top-0
    origin-top-left
    :style="{ transform: `translate(${at.x}px, ${top}px) scale(${zoom})` }"
  >
    <slot />
  </div>
</template>
