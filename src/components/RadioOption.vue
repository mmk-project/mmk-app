<script setup lang="ts">
import { RadioGroupItem, RadioGroupIndicator } from 'reka-ui'

defineProps<{ value: string | number; label?: string; row?: boolean }>()
</script>

<template>
  <label
    class="ctl-option flex items-center cursor-pointer"
    :class="
      row
        ? 'gap-2.5 px-0.75 py-1.25 focus-within:(outline-2 -outline-offset-2 outline-[var(--colors-focus)])'
        : 'gap-1.5'
    "
  >
    <RadioGroupItem
      :value="value"
      :aria-label="label"
      class="ctl-check shrink-0 grid place-items-center rounded-full border border-muted aria-checked:border-accent cursor-pointer"
      :class="row ? 'outline-none' : 'ctl-focus'"
    >
      <RadioGroupIndicator class="bg-accent rounded-full size-2.5" />
    </RadioGroupItem>
    <slot />
  </label>
</template>
