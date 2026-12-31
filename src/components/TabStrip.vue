<script setup lang="ts" generic="T extends string | { value: string }">
import { nextTick, useTemplateRef, watch } from 'vue'
import { TabsList, TabsTrigger } from 'reka-ui'

const props = defineProps<{
  tabs: readonly T[]
  compact?: boolean
  settingsTab?: string
  buttonClass?: string
  disabled?: boolean
  manual?: (value: string) => void
}>()
const list = useTemplateRef('list')
const tabValue = (item: T) => (typeof item === 'string' ? item : item.value)
function activate(event: KeyboardEvent, item: T) {
  if (!props.manual || props.disabled) return
  event.preventDefault()
  props.manual(tabValue(item))
}
watch(
  () => props.settingsTab,
  (tab) => {
    if (tab)
      nextTick(() =>
        list.value?.$el.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
      )
  },
  { immediate: true },
)
</script>

<template>
  <TabsList
    ref="list"
    class="flex"
    :class="[
      compact ? 'ctl-tabs-compact' : 'ctl-tabs',
      {
        'shrink-0 overflow-x-auto overflow-y-hidden scrollbar-none shadow-[inset_0_-1px_0_var(--colors-line)]':
          settingsTab,
      },
    ]"
  >
    <TabsTrigger
      v-for="item in tabs"
      :key="tabValue(item)"
      :value="tabValue(item)"
      :disabled="disabled"
      :data-testid="settingsTab ? 'tab-' + tabValue(item) : undefined"
      class="ctl-tab"
      :class="settingsTab ? 'shrink-0' : buttonClass"
      @keydown.enter.space="activate($event, item)"
    >
      <slot :item="item" />
    </TabsTrigger>
  </TabsList>
</template>
