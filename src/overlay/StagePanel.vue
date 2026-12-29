<script setup lang="ts">
// Render the saved position without writing to it. PlacementStage owns the edit preview.
import { computed, inject, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import type { OverlayWidget } from '@/lib/backend'
import { type Corner, STAGE, cornerAt, frameOf, restoreAxis, zoomOf } from './stage'

const props = defineProps<{
  widget: OverlayWidget
  corner: Corner
  /** The drawing area (css pixels) and its height in pixels. */
  size: { w: number; h: number; px: number }
}>()
const emit = defineEmits<{ resize: [] }>()

const stage = inject(STAGE)!
const el = useTemplateRef<HTMLElement>('el')
const frame = computed(() => (stage.config.value ? frameOf(stage.config.value, props.widget) : null))
const pinned = computed(() => frame.value?.pinned ?? false)
const zoom = computed(() => (frame.value ? zoomOf(frame.value, props.size.px) : 1))

const drawn = ref({ w: 0, h: 0 })
function measure() {
  const bounds = el.value?.getBoundingClientRect()
  if (!bounds) return
  drawn.value = { w: bounds.width, h: bounds.height }
  emit('resize')
}
const sizer = new ResizeObserver(measure)
onMounted(() => el.value && sizer.observe(el.value))
onUnmounted(() => sizer.disconnect())
watch([zoom, pinned], measure, { flush: 'post' })

const at = computed(() => {
  const f = frame.value
  const s = props.size
  if (f?.relX == null || f.relY == null) return cornerAt(props.corner, s, drawn.value)
  return {
    x: restoreAxis(f.right ?? false, f.relX, drawn.value.w, s.w),
    y: restoreAxis(f.bottom ?? false, f.relY, drawn.value.h, s.h),
  }
})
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
    :style="{ transform: `translate(${at.x}px, ${at.y}px) scale(${zoom})` }"
  >
    <slot />
  </div>
</template>
