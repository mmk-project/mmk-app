<script setup lang="ts">
// One panel on the page over the game (StageApp.vue): where its settings put it in the game's drawing area, as big as
// they say and as the drawing area has grown, and dragged by its handle (OverlayHandle.vue) while it is not pinned.
// A panel that is not placed yet starts in its corner (`PANELS`).
import { computed, inject, onMounted, onUnmounted, provide, ref, useTemplateRef, watch } from 'vue'
import { type OverlayWidget, api } from '@/lib/backend'
import { type Corner, PANEL, STAGE, cornerAt, frameOf, handleAbove, inside, zoomOf } from './stage'

const props = defineProps<{
  widget: OverlayWidget
  corner: Corner
  /** The drawing area (css pixels) and its height in pixels. */
  size: { w: number; h: number; px: number }
}>()
const emit = defineEmits<{ hold: [boolean] }>()

const stage = inject(STAGE)!
const el = useTemplateRef<HTMLElement>('el')
const frame = computed(() => (stage.config.value ? frameOf(stage.config.value, props.widget) : null))
const pinned = computed(() => frame.value?.pinned ?? false)
const zoom = computed(() => (frame.value ? zoomOf(frame.value, props.size.px) : 1))

/** The saved point is the content's top left, independent of the grip's side or visibility. */
const drawn = ref({ w: 0, h: 0, grip: 0 })
function measure() {
  const e = el.value
  if (!e) return
  const handle = e.querySelector<HTMLElement>('[data-overlay-handle]')
  const parent = handle?.parentElement
  const gap = parent && parent.childElementCount > 1 ? parseFloat(getComputedStyle(parent).rowGap) || 0 : 0
  const grip = (handle?.offsetHeight ?? 0) + gap
  const z = zoom.value
  drawn.value = { w: e.offsetWidth * z, h: (e.offsetHeight - grip) * z, grip: grip * z }
}
const sizer = new ResizeObserver(measure)
onMounted(() => el.value && sizer.observe(el.value))
onUnmounted(() => sizer.disconnect())
watch([zoom, pinned], measure, { flush: 'post' })

/** Where a drag has it now (css pixels); null while not dragged. */
const dragged = ref<{ x: number; y: number } | null>(null)

const at = computed(() => {
  const f = frame.value
  const s = props.size
  const p =
    dragged.value ??
    (f?.relX != null && f.relY != null ? { x: f.relX * s.w, y: f.relY * s.h } : cornerAt(props.corner, s, drawn.value))
  return inside(p, s, drawn.value)
})

const above = computed<boolean>((previous = false) =>
  handleAbove(at.value.y, props.size.h - drawn.value.h, drawn.value.grip, previous))
const top = computed(() => at.value.y - (above.value ? drawn.value.grip : 0))

function place(pin: boolean) {
  const f = frame.value
  const s = props.size
  if (!f || s.w <= 0 || s.h <= 0) return
  const { x, y } = at.value
  // Kept against the height it was first placed at, so that placing it again does not change its size.
  const refH = f.refH ?? Math.round(s.px)
  Object.assign(f, { pinned: pin, relX: x / s.w, relY: y / s.h, refH })
  void api.overlayPlace(props.widget, pin, x / s.w, y / s.h, refH)
}

function drag(e: PointerEvent) {
  if (e.button !== 0 || pinned.value) return
  const handle = e.currentTarget as HTMLElement
  handle.setPointerCapture(e.pointerId)
  let last = e
  emit('hold', true)
  const move = (m: PointerEvent) => {
    // Capture stays on the same element across a flip. At an edge the pointer cannot
    // travel the final half-grip, so align the content with the edge itself.
    const h = props.size.h
    const y = m.clientY <= 1 ? 0 : m.clientY >= h - 1 ? h : at.value.y + m.clientY - last.clientY
    dragged.value = inside({ x: at.value.x + m.clientX - last.clientX, y }, props.size, drawn.value)
    last = m
  }
  const end = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', end)
    handle.removeEventListener('pointercancel', end)
    if (dragged.value) place(false)
    dragged.value = null
    emit('hold', false)
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', end)
  handle.addEventListener('pointercancel', end)
}

provide(PANEL, { widget: props.widget, pinned, above, pin: () => place(true), drag })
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
