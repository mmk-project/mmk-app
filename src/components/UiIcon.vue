<script lang="ts">
type Path = { d: string; width?: number; solid?: boolean; opacity?: number }
const line = (d: string, width?: number): Path => ({ d, width })
const solid = (d: string, opacity?: number): Path => ({ d, solid: true, opacity })

const paths = {
  arrowRight: [line('M4 12h16m-7-7 7 7-7 7', 2)],
  chevronsRight: [line('M5 5l6 7-6 7M13 5l6 7-6 7', 2)],
  dot: [solid('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0')],
  diamond: [solid('M12 1l11 11-11 11L1 12Z')],
  check: [line('M4 12l5 5L20 6')],
  available: [line('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 8v8M8 12h8')],
  ongoing: [line('M12 3a9 9 0 1 1-9 9M3.5 8l.4-.8M7 4.6l.8-.4M12 7v5l3 2')],
  complete: [line('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6')],
  guide: [line('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16.5 7.5l-3 6-6 3 3-6z')],
  repeat: [line('M3 11V9a3 3 0 0 1 3-3h14m-4-4 4 4-4 4M21 13v2a3 3 0 0 1-3 3H4m4-4-4 4 4 4')],
  scroll: [
    line(
      'M5 8H2V6a3 3 0 0 1 3-3h13a3 3 0 0 0-3 3v12a3 3 0 0 0 6 0v-2h-6M5 3a3 3 0 0 1 3 3v12a3 3 0 0 0 3 3h7M10 8h3m-3 4h3',
    ),
  ],
  member: [line('M5 18V6l7 9 7-9v12')],
  lastSeen: [line('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7.6v5.2M12 16.1v.25')],
  grid: [line('M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z')],
  weapon: [line('M8 16 4 20m1-9 8 8M8 14l9-11h4v4L11 17M3 19l2 2')],
  pickaxe: [line('M4 5q10-6 16 8L9 6l-5-1Zm8 4L3 19l2 2 9-10')],
  flask: [line('M9 3h6M10 3v6l-6 9q-2 3 2 3h12q4 0 2-3l-6-9V3M8 14h8')],
  shirt: [line('M8 3a4 4 0 0 0 8 0l6 3-2 6-3-1v10H7V11l-3 1-2-6z')],
  pet: [
    line(
      'M5 9a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0m6-4a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0m6 0a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0m5 4a1.5 2 0 1 1-3 0 1.5 2 0 1 1 3 0M8 13q4-6 8 0l3 4q1 5-5 3l-2-1-2 1q-6 2-5-3z',
    ),
  ],
  star: [line('M12 2 15 8.5 22 9.5 17 14.5 18 22 12 18 6 22 7 14.5 2 9.5 9 8.5Z')],
  box: [line('M12 2 4 6v9l8 5 8-5V6zM4 6l8 5 8-5M12 11v9M8 4l8 5')],
  shared: [
    line(
      'M12 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M1.5 20c0-4 3-6.5 7-6.5s7 2.5 7 6.5M15 4.6a3.4 3.4 0 0 1 0 6.6m2 2.4c3.4.7 5.1 3.6 5.1 6.4',
    ),
  ],
  bag: [
    line('M7 8h10a2 2 0 0 1 2 2v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a2 2 0 0 1 2-2ZM9 8V6.5a3 3 0 0 1 6 0V8M5 14h14'),
  ],
  person: [line('M15.6 8a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 1 1 7.2 0M4.5 20c.8-4 3.8-6 7.5-6s6.7 2 7.5 6')],
  search: [line('M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6')],
  close: [line('M6 6l12 12M6 18 18 6')],
  chevron: [line('M6 9l6 6 6-6')],
  plus: [line('M5 12h14M12 5v14')],
  shop: [line('M3 10l2-7h14l2 7q-2 4-6 0-3 4-6 0-4 4-6 0M5 13v8h14v-8M10 21v-6h4v6')],
  target: [line('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0m-5 0a4 4 0 1 1-8 0 4 4 0 1 1 8 0')],
  pin: [line('M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 0 1 14 0M14 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0')],
  meter: [line('M5 20v-8M10 20V7M15 20v-9M20 20V4', 2.6)],
  analysis: [line('M4 4v16h16', 2), line('M4 19l5-6 4 3 7-9', 2.2)],
  hide: [line('M4 4h16v16H4ZM9 4v16M16 9.5 13.5 12l2.5 2.5', 2)],
  settings: [
    solid(
      'M18.4 13a7.5 7.5 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.3 7.3 0 0 0-1.7-1L14 3.5h-4l-.4 2.5a7.3 7.3 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.5 7.5 0 0 0 0 2l-2 1.6 2 3.4 2.4-1c.5.4 1.1.7 1.7 1l.4 2.5h4l.4-2.5c.6-.3 1.2-.6 1.7-1l2.4 1 2-3.4-2-1.6ZM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z',
    ),
  ],
  qr: [
    solid(
      'M3 3h8v8H3V3Zm2 2v4h4V5H5Zm8-2h8v8h-8V3Zm2 2v4h4V5h-4ZM3 13h8v8H3v-8Zm2 2v4h4v-4H5Zm8-2h2v2h-2v-2Zm2 2h2v2h-2v-2Zm2-2h2v2h-2v-2Zm2 2h2v2h-2v-2Zm-6 2h2v2h-2v-2Zm2 2h2v2h-2v-2Zm2-2h2v2h-2v-2Zm2 2h2v2h-2v-2Z',
    ),
  ],
  trash: [line('M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3', 2)],
  download: [line('M12 4v11M7 10l5 5 5-5M5 20h14', 2)],
  play: [solid('M7 4.5v15L19.5 12Z')],
  pause: [solid('M6.5 5h4v14h-4ZM13.5 5h4v14h-4Z')],
  stop: [solid('M6 6h12v12H6Z')],
  list: [line('M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01', 2)],
  tasks: [line('M4 6.5l1.8 1.8L9 5M4 12.5l1.8 1.8L9 11M4 18.5l1.8 1.8L9 17M12 7h8M12 13h8M12 19h8', 2)],
  grip: [line('M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01', 3.2)],
  puzzle: [line('M10 6a2 2 0 1 1 4 0h5v5a2 2 0 1 1 0 4v5H5v-5a2 2 0 1 0 0-4V6Z', 2)],
  file: [line('M6 3h8l4 4v14H6ZM14 3v4h4M9 12h6M9 16h6', 2)],
  companion: [
    solid('M12 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M1.5 20c0-4 3-6.5 7-6.5s7 2.5 7 6.5Z'),
    solid(
      'M20 8.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M16.6 13.6c3.6.2 5.9 2.6 5.9 6.4h-5.2c0-2.6-.9-4.8-2.6-6.1.6-.2 1.2-.3 1.9-.3Z',
      0.7,
    ),
  ],
  minus: [line('M5 12h14', 2.5)],
  zoom: [line('M10.5 4.5a6 6 0 1 0 0 12 6 6 0 1 0 0-12ZM15 15l5 5M8 10.5h5M10.5 8v5', 2)],
  chat: [line('M4 5h16v11H11l-4.5 4v-4H4Z', 1.9)],
  globe: [
    line(
      'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9S9.5 5.5 12 3Z',
      1.8,
    ),
  ],
  hammer: [line('M13 4.5h5l2 2-2 2-1.5-1.5-6 6M9.5 9.5l-5.6 5.6a2 2 0 0 0 2.8 2.8l5.6-5.6M11 4.5l5.5 5.5', 1.9)],
  bell: [line('M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15ZM10 21a2.2 2.2 0 0 0 4 0', 1.9)],
  window: [line('M4 5h16v14H4ZM4 9.5h16M7 7.2h.01', 1.9)],
  desktop: [line('M3 5h18v11H3ZM9 20h6M12 16v4', 1.9)],
  phone: [line('M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM11 18h2', 1.9)],
  warning: [line('M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3zM12 9v5m0 3v.1', 2)],
  error: [line('M8 2h8l6 6v8l-6 6H8l-6-6V8zM8 8l8 8M16 8l-8 8', 2)],
  info: [line('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.1', 2)],
  theme: [line('M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z', 1.9), solid('M12 3a9 9 0 0 0 0 18Z')],
  filter: [line('M3 4h18v2.3l-7 8V20l-4 1v-6.7l-7-8z', 1.8)],
  edit: [
    line(
      'M13 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M7 7h4M7 11h2M18 3a2.12 2.12 0 0 1 3 3l-9 9-4 1 1-4ZM16.5 4.5l3 3',
    ),
  ],
}
export type UiIconName = keyof typeof paths
</script>
<script setup lang="ts">
defineProps<{ name: UiIconName; size?: number; label?: string }>()
</script>
<template>
  <svg
    :aria-hidden="label ? undefined : true"
    :aria-label="label"
    :role="label ? 'img' : undefined"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    :style="{ width: (size ?? 17) / 16 + 'rem', height: (size ?? 17) / 16 + 'rem', flexShrink: 0 }"
  >
    <path
      v-for="(path, i) in paths[name]"
      :key="i"
      :d="path.d"
      :fill="path.solid ? 'currentColor' : undefined"
      :stroke="path.solid ? 'none' : undefined"
      :stroke-width="path.width"
      :opacity="path.opacity"
    />
  </svg>
</template>
