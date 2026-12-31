<script setup lang="ts">
import { ScrollAreaRoot, ScrollAreaScrollbar, ScrollAreaThumb } from 'reka-ui'

defineProps<{ rail?: boolean }>()
</script>

<template>
  <ScrollAreaRoot type="auto">
    <slot />
    <!-- Reka uses integer clientHeight, so the thumb can overrun a fractional track and trigger an outer scrollbar. -->
    <ScrollAreaScrollbar orientation="vertical" class="overflow-clip" :class="rail ? 'w-1' : 'w-1.5'">
      <ScrollAreaThumb class="rounded-full" :class="rail ? 'bg-muted/60' : 'bg-line-strong'" />
    </ScrollAreaScrollbar>
  </ScrollAreaRoot>
</template>
