<script setup lang="ts">
import ChoiceSegments from './ChoiceSegments.vue'
import ChoiceSelect from './ChoiceSelect.vue'
import { computed, useTemplateRef } from 'vue'
import { useElementSize } from '@vueuse/core'

const props = defineProps<{ name: string; kind: string; options: (readonly [string, string])[]; choice: string }>()
const choices = computed(() => props.options.map(([value, text]) => ({ value, text })))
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
      <ChoiceSegments
        :data-testid="kind + '-categories'"
        :aria-label="name"
        :model-value="choice"
        :choices="choices"
        item-class="!px-2 whitespace-nowrap"
        @update:model-value="choose"
      />
    </div>
    <ChoiceSelect
      v-if="compact"
      :model-value="choice"
      :data-testid="kind + '-filter'"
      class="max-w-full px-2 gap-1.5"
      :aria-label="name"
      align="end"
      :choices="choices"
      @update:model-value="choose"
    />
  </div>
</template>
