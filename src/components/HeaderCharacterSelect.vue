<script setup lang="ts">
import ChoiceSelect from './ChoiceSelect.vue'
import { computed } from 'vue'
import { text, type Lang } from '@/lib/localeText'

const props = defineProps<{ people: { id: string; name: string }[]; locale: Lang }>()
const selected = defineModel<string>()
const label = computed(() => {
  const name = props.people.find((p) => p.id === selected.value)?.name
  const title = text(props.locale, 'common.character')
  return name ? title + ' · ' + name : title
})
</script>
<template>
  <ChoiceSelect
    v-model="selected"
    data-testid="character"
    class="px-1.5 gap-1 w-fit shrink text-3.25"
    :aria-label="label"
    :choices="people.map((p) => ({ value: p.id, text: p.name }))"
  />
</template>
