<script setup lang="ts">
// A number in full (1,670,512) where its box has room for it, else shortened (167萬, or 1.67M): decided by the
// width the layout gives the box, measured whenever the box or the text changes size (a live fight, the web font
// coming, another font), not by window size. The box takes its width from the layout around it: give it room
// (a stretched or flex-1 parent), never a width fitted to its own text, which would keep it short for good.
// The text stays cut with … if even the short one does not fit. Its tooltip shows it in full.
// Both texts are kept, hidden, to be measured; [data-short] and [data-full] are read by StatCards too.
import { useResizeObserver } from '@vueuse/core'
import { computed, ref, useTemplateRef } from 'vue'

defineProps<{ short: string; full: string }>()

const box = useTemplateRef('box')
const measure = useTemplateRef('measure')
/** The box's width, and the full text's. Until measured, the full text (the observer reports before the first paint). */
const room = ref(Infinity)
const need = ref(0)
useResizeObserver(box, ([e]) => (room.value = e!.contentRect.width))
useResizeObserver(measure, ([e]) => (need.value = e!.contentRect.width))

const fits = computed(() => need.value <= room.value + 0.5)
</script>

<template>
  <span ref="box" data-fitnum :title="full" relative block min-w-0 overflow-hidden>
    <span block truncate>{{ fits ? full : short }}</span>
    <span aria-hidden="true" data-short absolute left-0 top-0 w-max whitespace-nowrap invisible pointer-events-none>{{ short }}</span>
    <span ref="measure" aria-hidden="true" data-full absolute left-0 top-0 w-max whitespace-nowrap invisible pointer-events-none>{{ full }}</span>
  </span>
</template>
