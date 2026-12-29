<script setup lang="ts">
defineProps<{ size?: number }>()
</script>
<template>
  <span
    class="inline-grid place-items-center flex-none relative bg-panel text-strong rounded-md border overflow-hidden leading-none shadow-[inset_0_1px_2px_#fff2] [&>img]:(size-96% object-contain drop-shadow-[0_2px_1.5px_#18120fcc])"
    :style="{
      width: (size ?? 32) / 16 + 'rem',
      height: (size ?? 32) / 16 + 'rem',
      fontSize: (size ?? 32) / 36 + 'rem',
    }"
    ><slot
  /></span>
</template>
