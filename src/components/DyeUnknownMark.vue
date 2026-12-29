<script setup lang="ts">
import InfoTip from './InfoTip.vue'

defineProps<{ label: string }>()
</script>

<template>
  <InfoTip
    data-dye-unknown
    :text="label"
    :aria-label="label"
    class="absolute -bottom-1 -right-1 size-3.5 rounded-full border border-line-strong bg-panel text-chip ctl-focus cursor-help pointer-events-auto pointer-coarse:before:(content-empty absolute -inset-1)"
  >
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      class="size-full"
      fill="none"
      stroke="currentColor"
      stroke-linecap="round"
      stroke-width="1.8"
    >
      <path d="M5.2 5.4a2.8 2.6 0 1 1 4.4 2.1C8.5 8.2 8 8.6 8 9.6M8 12.5v.1" />
    </svg>
  </InfoTip>
</template>
