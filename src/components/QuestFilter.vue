<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useElementSize } from '@vueuse/core'
import {
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectPortal,
  SelectViewport,
  SelectItem,
  SelectItemText,
  SelectItemIndicator,
  ToggleGroupRoot,
  ToggleGroupItem,
} from 'reka-ui'
import UiIcon from './UiIcon.vue'
import { menu, option } from './activity'

defineProps<{ name: string; kind: string; options: (readonly [string, string])[]; choice: string }>()
const emit = defineEmits<{ choose: [key: string] }>()
function choose(key: unknown) {
  if (typeof key === 'string' && key) emit('choose', key)
}
const { width: available } = useElementSize(useTemplateRef('area'))
// Keep the real buttons measurable even while the select is in use.
const { width: needed } = useElementSize(useTemplateRef('buttons'))
const compact = computed(() => needed.value > available.value)
</script>
<template>
  <div ref="area" class="relative flex flex-1 min-w-0 justify-end items-center ctl-standard">
    <div ref="buttons" class="flex w-max shrink-0" :class="{ 'absolute right-0 invisible': compact }" :inert="compact">
      <ToggleGroupRoot
        :data-testid="kind + '-categories'"
        type="single"
        class="ctl-segments ctl-standard"
        :aria-label="name"
        :model-value="choice"
        @update:model-value="choose"
      >
        <ToggleGroupItem
          v-for="[key, label] in options"
          :key="key"
          :value="key"
          class="ctl-segment !px-2 whitespace-nowrap"
          >{{ label }}</ToggleGroupItem
        >
      </ToggleGroupRoot>
    </div>
    <SelectRoot v-if="compact" :model-value="choice" @update:model-value="choose">
      <SelectTrigger
        :data-testid="kind + '-filter'"
        class="ctl-field ctl-standard max-w-full px-2 cursor-pointer gap-1.5"
        :aria-label="name"
      >
        <SelectValue class="truncate min-w-0" /><UiIcon name="chevron" :size="14" />
      </SelectTrigger>
      <SelectPortal>
        <SelectContent :class="menu" position="popper" align="end" :side-offset="4" :collision-padding="6">
          <SelectViewport>
            <SelectItem v-for="[key, label] in options" :key="key" :class="option" :value="key">
              <SelectItemText>{{ label }}</SelectItemText>
              <SelectItemIndicator><UiIcon name="check" :size="14" /></SelectItemIndicator>
            </SelectItem>
          </SelectViewport>
        </SelectContent>
      </SelectPortal>
    </SelectRoot>
  </div>
</template>
