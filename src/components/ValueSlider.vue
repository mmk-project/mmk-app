<script setup lang="ts">
import { SliderRoot, SliderRange, SliderThumb, SliderTrack } from 'reka-ui'

defineProps<{
  modelValue: number
  min: number
  max: number
  step?: number
  disabled?: boolean
  label: string
  valueText: string
  thumbId: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: number]; valueCommit: [value: number] }>()
</script>

<template>
  <SliderRoot
    class="flex flex-1 touch-none items-center relative ctl-standard"
    :min="min"
    :max="max"
    :step="step"
    :disabled="disabled"
    :model-value="[modelValue]"
    @update:model-value="
      (values) => {
        if (values?.[0] != null) emit('update:modelValue', values[0])
      }
    "
    @value-commit="
      ([value]) => {
        if (value != null) emit('valueCommit', value)
      }
    "
  >
    <SliderTrack class="relative h-1.5 rounded-full flex-1 bg-line-strong">
      <SliderRange class="absolute h-full rounded-full bg-accent" />
    </SliderTrack>
    <SliderThumb
      :data-testid="thumbId"
      :aria-label="label"
      :aria-valuetext="valueText"
      class="ctl-focus block rounded-full size-4 border-2 border-panel bg-accent"
    />
  </SliderRoot>
</template>
