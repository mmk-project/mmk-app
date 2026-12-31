<script setup lang="ts">
import { text, type Lang } from '@/lib/localeText'
import UiIcon from './UiIcon.vue'

defineProps<{ name: string; count: number; locale: Lang }>()
</script>

<template>
  <UiIcon name="pin" class="text-accent" />
  {{ name }}
  <span class="ml-auto text-xs text-muted">{{ text(locale, 'barter.regionCount', { n: count }) }}</span>
  <UiIcon name="chevron" class="ui-shop-arrow" />
</template>
