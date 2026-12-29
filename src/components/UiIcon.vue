<script lang="ts">
const paths = {
  check: 'M4 12l5 5L20 6',
  available: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 8v8M8 12h8',
  ongoing: 'M12 3a9 9 0 1 1-9 9M3.5 8l.4-.8M7 4.6l.8-.4M12 7v5l3 2',
  complete: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  guide: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16.5 7.5l-3 6-6 3 3-6z',
  repeat: 'M3 11V9a3 3 0 0 1 3-3h14m-4-4 4 4-4 4M21 13v2a3 3 0 0 1-3 3H4m4-4-4 4 4 4',
  scroll:
    'M5 8H2V6a3 3 0 0 1 3-3h13a3 3 0 0 0-3 3v12a3 3 0 0 0 6 0v-2h-6M5 3a3 3 0 0 1 3 3v12a3 3 0 0 0 3 3h7M10 8h3m-3 4h3',
  member: 'M5 18V6l7 9 7-9v12',
  lastSeen: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7.6v5.2M12 16.1v.25',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  weapon: 'M8 16 4 20m1-9 8 8M8 14l9-11h4v4L11 17M3 19l2 2',
  pickaxe: 'M4 5q10-6 16 8L9 6l-5-1Zm8 4L3 19l2 2 9-10',
  flask: 'M9 3h6M10 3v6l-6 9q-2 3 2 3h12q4 0 2-3l-6-9V3M8 14h8',
  shirt: 'M8 3a4 4 0 0 0 8 0l6 3-2 6-3-1v10H7V11l-3 1-2-6z',
  pet: 'M5 9a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0m6-4a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0m6 0a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0m5 4a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0M8 13q4-6 8 0l3 4q1 5-5 3l-2-1-2 1q-6 2-5-3z',
  star: 'M12 2 15 8.5 22 9.5 17 14.5 18 22 12 18 6 22 7 14.5 2 9.5 9 8.5Z',
  box: 'M12 2 4 6v9l8 5 8-5V6zM4 6l8 5 8-5M12 11v9M8 4l8 5',
  shared:
    'M12 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M1.5 20c0-4 3-6.5 7-6.5s7 2.5 7 6.5M15 4.6a3.4 3.4 0 0 1 0 6.6m2 2.4c3.4.7 5.1 3.6 5.1 6.4',
  bag: 'M7 8h10a2 2 0 0 1 2 2v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a2 2 0 0 1 2-2ZM9 8V6.5a3 3 0 0 1 6 0V8M5 14h14',
  person: 'M15.6 8a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 1 1 7.2 0M4.5 20c.8-4 3.8-6 7.5-6s6.7 2 7.5 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  close: 'M6 6l12 12M6 18 18 6',
  chevron: 'M6 9l6 6 6-6',
  plus: 'M5 12h14M12 5v14',
  shop: 'M3 10l2-7h14l2 7q-2 4-6 0-3 4-6 0-4 4-6 0M5 13v8h14v-8M10 21v-6h4v6',
  target: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0m-5 0a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  pin: 'M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 0 1 14 0M14 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
}
export type UiIconName = keyof typeof paths
</script>
<script setup lang="ts">
defineProps<{ name: UiIconName; size?: number }>()
</script>
<template>
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    :style="{ width: (size ?? 17) / 16 + 'rem', height: (size ?? 17) / 16 + 'rem', flexShrink: 0 }"
  >
    <path :d="paths[name]" />
  </svg>
</template>
