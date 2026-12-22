<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import { useCanvas } from '@/lib/chart/canvas'
import { alpha, theme } from '@/lib/theme'
import type { ChartWindow } from '@/stores/chartView'

const props = defineProps<{
  kind: string
  points: ArrayLike<number>
  step: number
  win?: ChartWindow | null
}>()
const canvas = useTemplateRef('canvas')
const peak = computed(() => {
  if (props.kind !== 'dps') return 1
  let max = 1
  for (let i = 0; i < props.points.length; i++) max = Math.max(max, props.points[i]!)
  return max * 1.08
})

const { schedule } = useCanvas(canvas, ({ w, h, begin }) => {
  const ctx = begin()
  const { points, step, win } = props
  const from = win?.from ?? 0
  const to = win?.to ?? points.length * step
  if (to <= from) return
  const end = Math.min(win?.full ?? points.length, Math.ceil(to / step) + 1)
  ctx.strokeStyle = alpha(theme().accent, 0.3)
  ctx.lineWidth = 1.5
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.beginPath()
  let pen = false
  for (let i = Math.max(0, Math.floor(from / step) - 1); i < end; i++) {
    const value = points[i] ?? (props.kind === 'dps' ? 0 : NaN)
    if (!Number.isFinite(value)) {
      pen = false
      continue
    }
    const x = (((i + 0.5) * step - from) / (to - from)) * w
    const y = h - 2 - (value / peak.value) * (h - 4)
    if (pen) ctx.lineTo(x, y)
    else {
      // Give isolated values a visible tick without joining across a gap.
      ctx.moveTo(x - 0.5, y)
      ctx.lineTo(x + 0.5, y)
    }
    pen = true
  }
  ctx.stroke()
})
watch([() => props.points, () => props.step, () => props.win], schedule)
</script>

<template>
  <canvas ref="canvas" :data-spark="kind" aria-hidden="true" absolute inset-0 size-full pointer-events-none></canvas>
</template>
