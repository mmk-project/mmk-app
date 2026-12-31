<script setup lang="ts">
import { CheckboxRoot, CheckboxIndicator } from 'reka-ui'
import UiIcon from './UiIcon.vue'

defineProps<{ indicatorId?: string; indicatorName?: string }>()
</script>

<template>
  <CheckboxRoot
    v-slot="{ state }"
    class="ctl-focus ctl-check grid place-items-center rounded-sm border border-muted cursor-pointer [&:not([aria-checked=false])]:(bg-accent border-accent text-on-accent) disabled:(opacity-40 cursor-default)"
  >
    <CheckboxIndicator :data-testid="indicatorId" :data-name="indicatorName">
      <UiIcon :name="state === 'indeterminate' ? 'minus' : 'check'" :size="14" />
    </CheckboxIndicator>
  </CheckboxRoot>
</template>
