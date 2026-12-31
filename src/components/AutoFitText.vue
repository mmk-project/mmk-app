<script lang="ts">
// Keep the leading and trailing parts of an overflowing name, including its suffix.
export function abbreviateMiddle(text: string, fits: (candidate: string) => boolean) {
  const chars = Array.from(text)
  let candidate = text
  for (let n = chars.length - 1; n >= 2; n--) {
    candidate = chars.slice(0, Math.ceil(n / 2)).join('') + '…' + chars.slice(-Math.floor(n / 2)).join('')
    if (fits(candidate)) break
  }
  return candidate
}
</script>

<script setup lang="ts">
import { ref, useTemplateRef, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'

// The surrounding layout allocates the width and supplies the normal font.
// extraWidth reserves room for inline icons and gaps in the slot at each candidate font size.
// The consumer can replace wrapping with a custom overflow presentation.
const props = withDefaults(
  defineProps<{ text: string; minSize?: string; extraWidth?: string; abbreviate?: boolean }>(),
  {
    minSize: '0.625rem',
  },
)
const emit = defineEmits<{ measured: [pixels: number] }>()
const box = useTemplateRef('box')
const normal = useTemplateRef('normal')
const floor = useTemplateRef('floor')
const probe = useTemplateRef('probe')
const size = ref<string>()
const abbreviated = ref<string>()
const fit = ref<'normal' | 'smaller' | 'overflow'>('normal')

function measure() {
  const host = box.value,
    full = normal.value,
    minimum = floor.value,
    test = probe.value
  if (!host || !full || !minimum || !test) return
  const room = host.getBoundingClientRect().width
  if (!room) return
  const natural = full.getBoundingClientRect().width
  const max = parseFloat(getComputedStyle(full).fontSize)
  if (natural <= room) {
    fit.value = 'normal'
    size.value = undefined
    emit('measured', max)
    return
  }
  const min = Math.min(max, parseFloat(getComputedStyle(minimum).fontSize))
  if (min === max || minimum.getBoundingClientRect().width > room) {
    fit.value = 'overflow'
    size.value = min + 'px'
    if (props.abbreviate) {
      test.style.fontSize = min + 'px'
      abbreviated.value = abbreviateMiddle(props.text, (candidate) => {
        test.textContent = candidate
        return test.getBoundingClientRect().width <= room
      })
      test.textContent = props.text
    }
    emit('measured', min)
    return
  }
  // Verify actual glyph widths, including fallback fonts and font hinting.
  let lo = min,
    hi = max
  while (hi - lo > 0.01) {
    const mid = (lo + hi) / 2
    test.style.fontSize = mid + 'px'
    if (test.getBoundingClientRect().width <= room) lo = mid
    else hi = mid
  }
  fit.value = 'smaller'
  size.value = lo + 'px'
  emit('measured', lo)
}
// An equally wide replacement name can still need a different abbreviation.
if (props.abbreviate) watch(() => props.text, measure, { flush: 'post' })
// The probe is outside the observed set so trying out sizes cannot trigger a resize loop.
useResizeObserver([box, normal, floor], measure, { box: 'border-box' })
</script>

<template>
  <span ref="box" data-auto-fit :data-fit="fit" class="relative block min-w-0 overflow-hidden">
    <span aria-hidden="true" class="absolute invisible pointer-events-none left-0 top-0 whitespace-nowrap">
      <span ref="normal" class="block w-max" :style="{ paddingInlineEnd: extraWidth }">{{ text }}</span>
      <span ref="floor" class="block w-max" :style="{ fontSize: minSize, paddingInlineEnd: extraWidth }">{{
        text
      }}</span>
      <span ref="probe" class="block w-max" :style="{ paddingInlineEnd: extraWidth }">{{ text }}</span>
    </span>
    <span
      data-fit-text
      :style="{ fontSize: size }"
      class="block"
      :class="fit === 'overflow' && !abbreviate ? 'whitespace-normal wrap-anywhere text-balance' : 'whitespace-nowrap'"
    >
      <template v-if="fit === 'overflow' && abbreviate">{{ abbreviated }}</template>
      <slot v-else-if="fit === 'overflow' && $slots.overflow" name="overflow">{{ text }}</slot>
      <slot v-else>{{ text }}</slot>
    </span>
  </span>
</template>
