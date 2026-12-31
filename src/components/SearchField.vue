<script setup lang="ts">
import { useTemplateRef } from 'vue'
import UiIcon from './UiIcon.vue'

defineProps<{
  label?: string
  placeholder?: string
  clearLabel: string
  clearId?: string
  hideIcon?: boolean
}>()
const query = defineModel<string>({ required: true })
const field = useTemplateRef('field')

function focus() {
  field.value?.querySelector('input')?.focus()
}
function clear() {
  query.value = ''
  focus()
}
defineExpose({ clear })
</script>

<template>
  <div ref="field" class="ctl-field ctl-standard" @click.self="focus">
    <slot>
      <UiIcon v-if="!hideIcon" name="search" :size="16" class="text-muted pointer-events-none" />
      <input
        v-model="query"
        type="search"
        class="flex-1 w-0 min-w-0 outline-none"
        :aria-label="label"
        :placeholder="placeholder ?? label"
        autocomplete="off"
      />
    </slot>
    <slot name="count" />
    <button
      v-if="query"
      type="button"
      :data-testid="clearId"
      :aria-label="clearLabel"
      class="ctl-focus ctl-icon-compact grid place-items-center shrink-0 rounded hover:bg-hover cursor-pointer"
      @mousedown.prevent
      @click="clear"
    >
      <UiIcon name="close" :size="16" />
    </button>
  </div>
</template>

<style scoped>
:deep(input::-webkit-search-cancel-button) {
  display: none;
}
</style>
