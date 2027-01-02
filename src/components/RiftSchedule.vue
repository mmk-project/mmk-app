<script setup lang="ts">
import { computed } from 'vue'
import { useDisplayTime } from '@/lib/displayTime'
import { countdown } from '@/lib/format'
import { gameRegion, t } from '@/lib/i18n'
import { useNotifyStore } from '@/stores/notify'
import type { RiftWindow } from '@/types'
import UiIcon from './UiIcon.vue'

defineProps<{ compact?: boolean; dashboard?: boolean }>()
const notify = useNotifyStore()
const now = useDisplayTime()
const schedule = computed(() => notify.riftAt(now.value))

// The host sends Unix milliseconds. Show TW wall time even on an overseas viewer.
function stamp(ms: number) {
  const iso = new Date(ms + 8 * 3_600_000).toISOString()
  return { date: iso.slice(5, 10).replace('-', '/'), clock: iso.slice(11, 16) }
}

function range(window: RiftWindow | null | undefined) {
  if (!window) return
  const start = stamp(window.startsAt)
  const end = stamp(window.expiresAt)
  return {
    start: start.date + ' ' + start.clock,
    end: (end.date === start.date ? '' : end.date + ' ') + end.clock,
  }
}

const times = computed(() => [
  { label: t('rift.measured'), range: range(schedule.value?.measured) },
  { label: t('rift.next'), range: range(schedule.value?.next) },
])
const status = computed(() => {
  const s = schedule.value
  if (gameRegion.value === 'jp') return { label: t('rift.unsupported') }
  if (s?.state === 'open' && s.measured)
    return { label: t('rift.open'), time: countdown((s.measured.expiresAt - s.nowMs) / 1000), open: true }
  if (s?.state === 'forecast' && s.next) {
    const left = s.next.startsAt - s.nowMs
    return left > 0 ? { label: t('rift.startsIn'), time: countdown(left / 1000) } : { label: t('rift.pending') }
  }
  if (s?.state === 'maintenance') return { label: t('rift.maintenance') }
  if (s?.state === 'expired') return { label: t('rift.expired') }
  return { label: t('rift.unknown') }
})
</script>

<template>
  <section data-testid="rift" :aria-label="t('rift.title')" class="rift min-w-0 tabular-nums">
    <div class="schedule" :class="{ compact, dashboard }">
      <div class="title flex items-center gap-x-2 gap-y-0.5 flex-wrap">
        <strong class="flex items-center gap-1.5 text-hit-target">
          <UiIcon v-if="!compact" name="ongoing" :size="20" />{{ t('rift.title') }}
        </strong>
        <span v-if="gameRegion !== 'jp'" class="zone text-muted">{{ t('rift.zone') }}</span>
      </div>
      <div class="state flex items-center gap-x-2 flex-wrap" :class="status.open ? 'text-guaranteed' : 'text-chip'">
        <span>{{ status.label }}</span>
        <strong v-if="status.time" data-countdown :class="{ 'text-hit-target': !status.open }">
          {{ status.time }}
        </strong>
      </div>
      <template v-for="entry in times" :key="entry.label">
        <div v-if="entry.range" class="window flex items-baseline gap-x-2 flex-wrap">
          <span class="text-muted">{{ entry.label }}</span>
          <span class="text-strong">
            <span class="whitespace-nowrap">{{ entry.range.start }}</span> –
            <span class="whitespace-nowrap">{{ entry.range.end }}</span>
          </span>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.rift {
  container: rift / inline-size;
}
.schedule {
  @apply grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm leading-tight wrap-anywhere short:gap-y-1;
}
.title {
  @apply justify-between text-base;
}
.zone,
.window > :first-child {
  @apply text-xs;
}
.state strong {
  @apply text-xl short:text-base;
}
.window {
  @apply justify-between;
}
.compact,
.dashboard {
  @apply gap-y-0.5;
}
.compact :is(.title, .zone, .state, .state strong, .window, .window > :first-child) {
  @apply text-xs;
}
@container rift (width < 32rem) {
  .compact,
  .dashboard {
    @apply flex flex-wrap gap-x-2;
  }
  .compact .state,
  .dashboard .state {
    @apply ml-auto;
  }
  .compact .window,
  .dashboard .window {
    @apply basis-full;
  }
}
@container rift (width >= 32rem) {
  .schedule {
    @apply grid-cols-2;
  }
  .state {
    @apply justify-end;
  }
  .title,
  .window {
    @apply justify-start;
  }
}
@container rift (width >= 52rem) {
  .schedule {
    @apply items-center;
    grid-template-columns: 1fr 1.5fr 1.5fr auto;
  }
  .schedule > * {
    @apply flex-col items-start gap-1;
  }
  .state {
    @apply col-start-4 row-start-1 items-end;
  }
  .window > :last-child {
    @apply text-base font-semibold;
  }
}
.dashboard .state strong {
  @apply text-base;
}
@container rift (width < 32rem) {
  .dashboard {
    @apply items-center;
  }
  .dashboard .title {
    @apply text-sm;
  }
  .dashboard .window {
    @apply text-3.25;
  }
}
@container rift (width >= 52rem) {
  .dashboard > * {
    @apply flex-row items-center gap-x-2;
  }
  .dashboard .window > :last-child {
    @apply text-sm;
  }
  .schedule.dashboard {
    grid-template-columns: auto 1fr 1fr auto;
  }
  .dashboard .window {
    @apply justify-center;
  }
}
</style>
