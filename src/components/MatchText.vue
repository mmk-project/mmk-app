<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ text: string; query: string }>()
const match = computed(() => {
  const q = props.query.trim()
  const start = q ? props.text.toLowerCase().indexOf(q.toLowerCase()) : -1
  if (start < 0) return null
  return { start, end: start + q.length }
})
</script>

<template>
  <template v-if="match"
    >{{ text.slice(0, match.start)
    }}<mark class="rounded-0.75 bg-match-bg text-match-text">{{
      text.slice(match.start, match.end)
    }}</mark
    >{{ text.slice(match.end) }}</template
  >
  <template v-else>{{ text }}</template>
</template>
