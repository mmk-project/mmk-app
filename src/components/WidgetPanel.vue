<script setup lang="ts">
import UiIcon from './UiIcon.vue'
import { computed, ref, watch } from 'vue'
import { AvatarRoot, AvatarImage, AvatarFallback, ToastProvider } from 'reka-ui'
import { useIntervalFn } from '@vueuse/core'
import Icon from './Icon.vue'
import { TABLES, type Lang } from '@/lib/localeText'
import { turnTo } from '@/lib/heading'
import type { Widget, WidgetConfig, WidgetData } from './widgets'
import WidgetNotices from './WidgetNotices.vue'
import WorkSlots from './WorkSlots.vue'

const props = defineProps<{
  widget: Widget
  config: WidgetConfig
  data: WidgetData
  locale: Lang
  pinned?: boolean
  now?: number
}>()
const emit = defineEmits<{ dismiss: [key: number] }>()
const rows = computed(() => [...props.data.actors].sort((a, b) => b.damage - a.damage).slice(0, props.config.rows))
const elapsed = ref(0)
if (props.widget === 'workshop' && props.now === undefined) useIntervalFn(() => elapsed.value++, 1000)

const angle = ref<number | null>(null)
watch(
  () => (props.data.map.located ? props.data.map.heading : null),
  (degrees) => {
    angle.value = degrees == null ? null : turnTo(angle.value, (degrees * Math.PI) / 180)
  },
  { immediate: true },
)
const marks = computed(() =>
  props.data.map.marks
    .filter((m) => props.config.markers.includes(m.kind))
    .map((m) => {
      const distance = Math.hypot(m.x, m.y)
      const scale = 92 / Math.max(props.config.radius, distance)
      return { ...m, x: m.x * scale, y: -m.y * scale, far: distance > props.config.radius }
    }),
)
</script>
<template>
  <div
    class="text-strong text-sm"
    :class="{ workshop: widget === 'workshop' }"
    :style="{
      '--widget-alpha': config[widget].opacity + '%',
      '--widget-bg': 'color-mix(in srgb,var(--colors-panel) var(--widget-alpha),transparent)',
      background: widget === 'map' ? 'transparent' : 'var(--widget-bg)',
    }"
  >
    <ToastProvider v-if="widget === 'notice'" :limit="5" :duration="config.seconds * 1000">
      <WidgetNotices
        :locale="locale"
        :notices="data.notices"
        :seconds="config.seconds"
        :pinned="pinned"
        @dismiss="emit('dismiss', $event)"
      />
    </ToastProvider>
    <div v-else-if="widget === 'rank'" class="grid w-65 gap-1 px-2 py-1.5 tabular-nums">
      <div class="flex justify-between text-xs text-muted" data-testid="rank-header">
        <span>{{ data.duration }}</span><span>{{ data.dps }}/s</span>
      </div>
      <div v-for="(r, i) in rows" :key="i" data-testid="rank-row" class="relative flex items-center gap-1 pb-0.5">
        <Icon v-if="r.pet" name="pet" class="text-chip" />
        <AvatarRoot
          v-else
          class="job size-4 text-xs grid place-items-center"
          role="img"
          :title="r.job"
          :aria-label="r.job"
        >
          <AvatarImage v-if="r.image" :src="r.image" :alt="r.job" class="size-full object-contain" />
          <AvatarFallback as-child><UiIcon name="person" class="!size-75% text-muted" /></AvatarFallback>
        </AvatarRoot>
        <span
          class="flex-1 truncate"
          :class="r.mine ? 'text-accent font-semibold' : r.pet ? 'text-muted' : ''"
          :title="r.name"
          >{{ r.name }}</span
        >
        <span>{{ r.damage.toLocaleString(locale, { maximumFractionDigits: 2 }) }}</span>
        <span
          class="absolute bottom-0 left-0 h-0.5"
          :class="r.mine ? 'bg-accent' : 'bg-[var(--colors-info)]'"
          :style="{ width: (r.damage / Math.max(rows[0]!.damage, 1)) * 100 + '%' }"
        />
      </div>
    </div>
    <WorkSlots
      v-else-if="widget === 'workshop'"
      :config="config"
      :locale="locale"
      :facilities="data.facilities"
      :elapsed="now ?? elapsed"
    />
    <svg
      v-else
      class="size-50"
      viewBox="-100 -100 200 200"
      role="img"
      :aria-label="TABLES[locale]['settings.overlay.minimap']"
    >
      <circle
        r="96"
        fill="var(--widget-bg)"
        :stroke="pinned ? 'none' : 'var(--colors-muted)'"
        stroke-dasharray="4 4"
        stroke-width="1.5"
      />
      <template v-if="data.map.located">
        <path
          v-if="angle !== null"
          data-testid="heading"
          d="M0 0 -17 -29.45 A34 34 0 0 1 17 -29.45Z"
          class="fill-accent stroke-accent motion-safe:transition-transform"
          fill-opacity=".4"
          :transform="'rotate(' + Math.round((angle * 180) / Math.PI) + ')'"
        />
        <circle r="4" class="fill-accent stroke-panel" stroke-width="1.5" />
        <g v-for="(m, i) in marks" :key="i" :transform="'translate(' + m.x + ' ' + m.y + ')'">
          <g v-if="m.kind === 'party'" data-testid="mate">
            <circle
              r="4.5"
              fill="var(--colors-stock-trial)"
              :fill-opacity="m.far ? 0 : 1"
              stroke="var(--colors-stock-trial)"
              stroke-width="2"
            />
            <text
              :data-testid="m.far ? 'far-name' : undefined"
              :text-anchor="m.x > 65 ? 'end' : m.x < -65 ? 'start' : 'middle'"
              :y="m.y < -70 ? 16 : -8"
              class="text-xs fill-strong stroke-panel"
              stroke-width="2.5"
              paint-order="stroke"
            >
              {{ m.name }}
            </text>
          </g>
          <g v-else-if="m.kind === 'chests'" data-testid="chest" class="fill-accent stroke-strong">
            <path d="M-5,-1.5 V-3 Q-5,-5.5 -2.5,-5.5 H2.5 Q5,-5.5 5,-3 V-1.5 Z" />
            <rect x="-5" y="-1.5" width="10" height="6" />
            <rect x="-1" y="-2.5" width="2" height="3" class="fill-panel" />
          </g>
          <circle v-else data-testid="orb" r="4" fill="none" stroke="var(--colors-info)" stroke-width="2.5" />
        </g>
      </template>
    </svg>
  </div>
</template>
<style scoped>
.workshop {
  @apply rounded-lg overflow-hidden;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--colors-line-strong) var(--widget-alpha), transparent);
}

[data-theme='warm'] .job img {
  filter: brightness(0.26) sepia(0.36);
  opacity: 0.94;
}
</style>
