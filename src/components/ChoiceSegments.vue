<script setup lang="ts">
import { ToggleGroupRoot, ToggleGroupItem } from 'reka-ui'
import UiIcon, { type UiIconName } from './UiIcon.vue'

defineProps<{
  choices: readonly { value: string | number; text: string; testId?: string; icon?: UiIconName; title?: string }[]
  itemClass?: string
  compact?: boolean
  disabled?: boolean
}>()
const selected = defineModel<string | number[]>({ required: true })

// Single-choice filters always keep a selection. A channel group can have no active channels.
function choose(value: unknown) {
  if (Array.isArray(value) || (typeof value === 'string' && value)) selected.value = value
}
</script>

<template>
  <ToggleGroupRoot
    :type="Array.isArray(selected) ? 'multiple' : 'single'"
    :model-value="selected"
    :disabled="disabled"
    class="ctl-segments"
    :class="compact ? 'ctl-compact' : 'ctl-standard'"
    @update:model-value="choose"
  >
    <ToggleGroupItem
      v-for="choice in choices"
      :key="choice.value"
      :value="choice.value"
      :data-testid="choice.testId"
      :disabled="disabled"
      :title="choice.title"
      :aria-label="choice.icon ? choice.text : undefined"
      class="ctl-segment"
      :class="
        choice.icon ? 'aspect-square px-0! grid place-items-center disabled:(opacity-50 cursor-default)' : itemClass
      "
    >
      <UiIcon v-if="choice.icon" :name="choice.icon" :size="16" />
      <template v-else>{{ choice.text }}</template>
    </ToggleGroupItem>
  </ToggleGroupRoot>
</template>
