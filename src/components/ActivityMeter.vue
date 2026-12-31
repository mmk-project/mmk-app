<script setup lang="ts">
import { computed } from 'vue'
import { ProgressRoot, ProgressIndicator } from 'reka-ui'

const props = defineProps<{ count: number; max: number; done?: boolean; muted?: boolean }>()
const value = computed(() => Math.min(props.count, props.max))
</script>

<template>
  <ProgressRoot :model-value="value" :max="max">
    <ProgressIndicator
      class="h-full"
      :class="muted ? 'bg-muted/50' : done ? 'bg-guaranteed' : 'bg-accent'"
      :style="{ width: (value / max) * 100 + '%' }"
    />
  </ProgressRoot>
</template>
