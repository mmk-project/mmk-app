<script setup lang="ts">
import { computed } from 'vue'
import { useDisplayTime } from '@/lib/displayTime'
import { countdown } from '@/lib/format'
import { gameRegion, t } from '@/lib/i18n'
import { useNotifyStore } from '@/stores/notify'
import type { RiftWindow } from '@/types'
import { AvatarRoot, AvatarImage } from 'reka-ui'
import { iconUrl } from '@/lib/backend'
import { useNamesStore } from '@/stores/names'
import InfoTip from './InfoTip.vue'
import RiftVista from './RiftVista.vue'
import UiIcon from './UiIcon.vue'

defineProps<{ compact?: boolean; dashboard?: boolean; hero?: boolean }>()
const names = useNamesStore()
const icon = computed(() =>
  names.iconsReady ? iconUrl('field', names.names.dimensionHoleIcon || 'dimensionhole') : undefined,
)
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

const measured = computed(() => range(schedule.value?.measured))
const next = computed(() => range(schedule.value?.next))
const times = computed(() => [
  { label: t('rift.measured'), range: measured.value },
  { label: t('rift.next'), range: next.value },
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
  <section
    data-testid="rift"
    :aria-label="t(hero || dashboard ? 'rift.heading' : 'rift.title')"
    class="rift min-w-0 tabular-nums"
  >
    <div v-if="hero || dashboard" class="banner relative isolate grid items-center bg-panel wrap-anywhere">
      <RiftVista :icon="icon" class="-z-1" />
      <div class="details">
        <div class="heading flex items-center flex-wrap">
          <AvatarRoot v-if="icon" class="symbol shrink-0 empty:hidden" aria-hidden="true">
            <AvatarImage :src="icon" alt="" class="size-full object-contain" />
          </AvatarRoot>
          <strong>{{ t('rift.heading') }}</strong>
          <InfoTip
            v-if="measured && !status.open"
            pressable
            :text="t('rift.previous') + ' ' + measured.start + ' – ' + measured.end"
            :aria-label="t('rift.previous')"
            class="ctl-focus grid place-items-center cursor-pointer text-chip hover:text-strong"
            ><UiIcon name="lastSeen" class="size-[1.2em]!"
          /></InfoTip>
          <span v-if="gameRegion !== 'jp'" class="zone text-chip">{{ t('rift.zone') }}</span>
        </div>
        <div class="timing flex items-center flex-wrap">
          <span v-if="status.open || !status.time" :class="status.open ? 'text-guaranteed' : 'text-chip'">{{
            status.label
          }}</span>
          <strong v-if="status.time" data-countdown :class="status.open ? 'text-guaranteed' : 'text-accent'">{{
            status.time
          }}</strong>
          <span v-if="measured && status.open" class="range">
            <b>{{ measured.start }} – {{ measured.end }}</b>
          </span>
          <span v-if="next" class="range">
            <span class="text-chip">{{ t('rift.next') }}</span>
            <b>{{ next.start }} – {{ next.end }}</b>
          </span>
        </div>
      </div>
    </div>
    <div v-else class="schedule" :class="{ compact }">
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
.compact {
  @apply gap-y-0.5;
}
.compact :is(.title, .zone, .state, .state strong, .window, .window > :first-child) {
  @apply text-xs;
}
@container rift (width < 32rem) {
  .compact {
    @apply flex flex-wrap gap-x-2;
  }
  .compact .state {
    @apply ml-auto;
  }
  .compact .window {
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
.banner {
  @apply h-full leading-tight;
  padding: 0.6em var(--activity-pad, clamp(0.625rem, 2cqw, 2rem));
  min-height: var(--rift-height, clamp(5rem, 8.5cqw, 9rem));
  font-size: var(--rift-font, clamp(0.875rem, 1.4cqw, 1.625rem));
  text-shadow: 0 1px 0.4em var(--colors-panel);
}
.details {
  @apply grid;
  row-gap: max(0.25rem, 0.45em);
  max-width: 73%;
}
.heading {
  gap: 0.32em;
}
.symbol {
  width: 1.2em;
  height: 1.2em;
}
[data-theme='warm'] .symbol {
  filter: brightness(0.42) sepia(0.2);
}
.banner .zone,
.range {
  font-size: max(0.625rem, 0.8em);
}
.timing {
  gap: 0.2em 1.75em;
}
.timing strong {
  font-size: 2em;
  line-height: 1;
}
.range {
  @apply flex flex-wrap gap-x-1;
}
@container rift (width >= 50rem) {
  .range {
    @apply flex-col;
    gap: 0.14em;
  }
}
@container rift (width < 38rem) {
  .banner {
    font-size: clamp(0.75rem, 3.25cqw, 0.875rem);
  }
  .timing {
    gap: 0.15em 1em;
  }
  .timing strong {
    font-size: 1.55em;
  }
  .range {
    font-size: max(0.625rem, 0.92em);
  }
  .details {
    max-width: 78%;
  }
}
@container rift (width < 28rem) {
  .range {
    @apply flex-col;
  }
}
:root[data-short] .banner {
  @apply py-0.5;
  min-height: 2.75rem;
  font-size: 0.6875rem;
}
:root[data-short] .details {
  @apply flex flex-wrap items-center gap-x-2 gap-y-0.5;
  max-width: 80%;
}
:root[data-short] .timing {
  display: contents;
}
:root[data-short] .timing strong {
  font-size: 1.4em;
}
:root[data-short] .banner .zone {
  @apply absolute bottom-0 right-1 text-2.5;
}
:root[data-short] .range {
  @apply flex-row basis-full;
}
@container rift (width < 23rem) {
  :root[data-short] .banner {
    min-height: 2.25rem;
    font-size: 0.625rem;
  }
}
@container dashboard (width >= 31rem) {
  :root[data-short] .banner .zone {
    @apply sr-only;
  }
}
</style>
