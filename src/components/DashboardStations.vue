<script setup lang="ts">
import { computed } from 'vue'
import { AvatarFallback, AvatarImage, AvatarRoot } from 'reka-ui'
import { facilityIconName, facilityName, percent, shortStationName, type FacilityRow } from '@/lib/altering'
import { iconUrl } from '@/lib/backend'
import { lang, t } from '@/lib/i18n'
import { useNamesStore } from '@/stores/names'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ rows: FacilityRow[] }>()
const names = useNamesStore()
const stations = computed(() =>
  props.rows.map((row) => {
    const name = facilityName(names.names, row.facility)
    const icon = facilityIconName(names.names, row.facility)
    const slots = Array.from({ length: row.displaySlots }, (_, index) => {
      const job = row.works[index]
      if (!job) return
      const label = [job.name || t('common.nameUnknown'), job.done ? t('altering.ready') : percent(job) + '%'].join(
        ' · ',
      )
      return {
        label,
        image: names.iconsReady && job.icon ? iconUrl('item', job.icon) : undefined,
        progress: job.progress,
        done: job.done,
      }
    })
    return {
      key: row.facility,
      name,
      short: shortStationName(name, lang.value),
      image: names.iconsReady && icon ? iconUrl('facility', icon) : undefined,
      count: row.works.length,
      capacity: row.capacity == null ? null : row.displaySlots,
      slots,
    }
  }),
)
</script>

<template>
  <div class="stations grid grid-cols-3 items-center">
    <div v-for="station in stations" :key="station.key" data-testid="station" class="station min-w-0">
      <h3 class="flex items-center" :class="station.count ? 'font-bold' : 'text-chip'">
        <AvatarRoot aria-hidden="true" class="symbol grid place-items-center shrink-0">
          <AvatarImage v-if="station.image" :src="station.image" alt="" class="size-full object-contain" />
          <AvatarFallback as-child><UiIcon name="pickaxe" class="size-full!" /></AvatarFallback>
        </AvatarRoot>
        <span class="name flex-1 min-w-0" :title="station.name">
          <template v-if="station.short">
            <span class="long">{{ station.name }}</span><span class="short" :aria-label="station.name">{{
              station.short
            }}</span>
          </template>
          <template v-else>{{ station.name }}</template>
        </span>
        <span class="whitespace-nowrap" :title="station.capacity == null ? t('altering.unknownSlots') : undefined"
          ><b :class="{ 'text-accent': station.count }">{{ station.count }}</b
          >/{{ station.capacity ?? '?' }}</span
        >
      </h3>
      <ol class="slots grid" :aria-label="station.name" :style="{ '--count': Math.max(1, station.slots.length) }">
        <li
          v-for="(job, i) in station.slots"
          :key="i"
          class="slot rounded-full relative bg-raised"
          :class="{ done: job?.done }"
        >
          <template v-if="job">
            <svg viewBox="0 0 40 40" class="absolute inset-0 size-full -rotate-90" aria-hidden="true">
              <circle
                cx="20"
                cy="20"
                r="18"
                fill="none"
                stroke="currentColor"
                stroke-width="3.5"
                pathLength="100"
                :stroke-dasharray="job.progress * 100 + ' 100'"
              />
            </svg>
            <AvatarRoot
              role="img"
              :aria-label="job.label"
              :title="job.label"
              class="absolute inset-10% grid place-items-center rounded-full overflow-hidden"
            >
              <AvatarImage v-if="job.image" :src="job.image" alt="" class="size-full object-contain" />
              <AvatarFallback as-child><UiIcon name="box" class="size-75%! text-muted" /></AvatarFallback>
            </AvatarRoot>
          </template>
          <span
            v-else-if="station.capacity == null"
            class="absolute inset-0 grid place-items-center text-muted"
            :aria-label="t('altering.unknownSlots')"
            >?</span
          >
        </li>
      </ol>
    </div>
  </div>
</template>

<style scoped>
.stations {
  gap: 1em min(3cqw, 1.6em);
}
h3 {
  gap: 0.35em;
}
.symbol {
  @apply size-[1.45em];
}
[data-theme='warm'] .symbol img {
  filter: brightness(0.26) sepia(0.36);
}
.name {
  container: station / inline-size;
}
.short {
  display: none;
}
@container station (width < 9.5rem) {
  .long {
    display: none;
  }
  .short {
    display: inline;
  }
}
.slots {
  margin-top: 0.55em;
  grid-template-columns: repeat(var(--count), minmax(0, 1fr));
  gap: clamp(1px, 0.36cqw, 0.24em);
}
.slot {
  @apply aspect-square text-accent;
  box-shadow: inset 0 0 0 1px var(--colors-line-strong);
}
@media (prefers-reduced-motion: no-preference) {
  circle {
    transition: stroke-dasharray 1s linear;
  }
}
.done {
  @apply text-guaranteed;
}
.done::after {
  content: '';
  @apply absolute bottom-0 right-0 size-25% rounded-full bg-guaranteed;
  box-shadow: 0 0 0 1px var(--colors-panel);
}
@container dashboard (width < 29rem) {
  .stations {
    font-size: 0.75rem;
  }
  .symbol {
    @apply size-[1.2em];
  }
}
@container dashboard (width < 22rem) {
  .stations {
    font-size: 0.6875rem;
  }
  .symbol {
    @apply size-[1.1em];
  }
}
@container dashboard (45rem <= width < 62rem) and (27.5rem <= height < 47rem) {
  .stations:not(.compact) .station {
    @apply flex items-center gap-[.6em];
  }
  .stations:not(.compact) h3 {
    width: 46%;
  }
  .stations:not(.compact) .slots {
    @apply flex-1 min-w-0 mt-0;
  }
  .stations {
    row-gap: 0.65em;
  }
}
@container dashboard (62rem <= width < 99rem) {
  .stations:not(.compact) {
    @apply grid-cols-6;
  }
}
@container dashboard (width >= 99rem) {
  .stations {
    flex: 1;
  }
}
@container dashboard (width >= 31rem) {
  :root[data-short] .stations {
    gap: 0.3em 2cqw;
    font-size: 0.6875rem;
  }

  :root[data-short] h3 {
    width: 100%;
    gap: 0.25em;
  }
  :root[data-short] .symbol {
    @apply size-[1.2em];
  }
  :root[data-short] .slots {
    margin-top: 0.2em;
    gap: 1px;
  }
  :root[data-short] .slot {
    max-width: 2.3cqw;
    width: 100%;
    justify-self: center;
  }
}
@container dashboard (31rem <= width < 40rem) {
  :root[data-short] .stations {
    font-size: 0.625rem;
  }
  :root[data-short] .symbol {
    @apply size-[1em];
  }
  :root[data-short] h3 {
    gap: 0.1em;
  }
}
</style>
