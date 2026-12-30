<script setup lang="ts">
import UiIcon from './UiIcon.vue'
import { countdown } from '@/lib/format'
import { computed } from 'vue'
import { AvatarRoot, AvatarImage, AvatarFallback } from 'reka-ui'
import { TABLES, type Lang } from '@/lib/localeText'
import type { Facility, WidgetConfig } from './widgets'

const props = defineProps<{ facilities: Facility[]; locale: Lang; config?: WidgetConfig; phone?: boolean; elapsed: number }>()
const l = computed(() => TABLES[props.locale])
const max = computed(() => Math.max(1, ...props.facilities.map((f) => Math.max(f.capacity ?? 0, f.works.length))))
const groups = computed(() => {
  const rows = props.facilities.map((f) => {
    const slots = Array.from({ length: Math.max(f.capacity ?? max.value, f.works.length) }, (_, i) => ({
      facility: f,
      job: f.works[i],
    }))
    return { facility: f, slots, left: Math.max(0, ...f.works.map((w) => w.end - props.elapsed)) }
  })
  if (!props.config?.compact) return rows
  const slots = rows.flatMap((r) => r.slots.filter((slot) => slot.job))
  return slots.length ? [{ ...rows[0]!, slots }] : []
})
function percent(job: Facility['works'][number]) {
  if (job.end <= props.elapsed) return 100
  if (props.elapsed <= job.start) return 0
  return Math.min(99, Math.floor((100 * (props.elapsed - job.start)) / (job.end - job.start)))
}
</script>
<template>
  <div
    v-if="groups.length"
    class="grid tabular-nums"
    :class="config ? 'widget' : phone ? 'tracking phone' : 'tracking min-h-full'"
    :style="{
      '--columns': config?.compact ? 1 : config?.columns,
      '--slots': config?.compact ? Math.min(config.perRow, groups[0]!.slots.length) : config ? Math.min(4, max) : max,
      '--gap': config?.compact ? config.gap / 16 + 'rem' : '0.5rem',
    }"
  >
    <section
      v-for="{ facility, slots, left } in groups"
      :key="facility.name"
      data-testid="facility"
      :aria-label="config?.compact ? undefined : facility.name"
      class="facility relative flex items-center min-w-0"
    >
      <div
        v-if="!config?.compact"
        class="station flex flex-col items-center text-center"
        :class="config ? 'absolute left-0.5 top-0.5 z-1' : 'min-w-17 shrink-0'"
      >
        <AvatarRoot
          role="img"
          :aria-label="facility.name"
          :title="facility.name"
          :data-testid="config ? 'badge' : undefined"
          :class="config ? 'size-5 badge' : 'size-7 mb-1'"
          class="symbol grid place-items-center"
        >
          <AvatarImage
            v-if="facility.image"
            :src="facility.image"
            :alt="facility.name"
            class="size-full object-contain"
          />
          <AvatarFallback as-child><UiIcon name="pickaxe" class="!size-75% text-muted" /></AvatarFallback>
        </AvatarRoot>
        <template v-if="!config">
          <h3 class="text-sm font-semibold wrap-anywhere">{{ facility.name }}</h3>
          <p class="text-xs" :class="left ? 'text-accent' : 'text-muted'">{{ countdown(left) }}</p>
          <p v-if="facility.capacity === undefined" class="text-xs text-muted">{{ l['altering.unknownSlots'] }}</p>
        </template>
      </div>
      <ol class="slots grid flex-1 min-w-0" :style="phone ? { '--count': Math.max(1, slots.length) } : undefined">
        <li
          v-for="({ facility: f, job }, i) in slots"
          :key="i"
          class="flex flex-col items-center justify-center min-w-0 relative"
        >
          <div class="disc relative aspect-square w-full rounded-full" data-testid="disc" :title="job?.name">
            <svg viewBox="0 0 52 52" fill="none" class="size-full -rotate-90" aria-hidden="true">
              <circle
                cx="26"
                cy="26"
                r="23"
                stroke-width="4"
                class="fill-raised stroke-line-strong"
                :stroke-dasharray="f.capacity === undefined ? '2 5' : undefined"
              />
              <circle
                v-if="job && percent(job)"
                cx="26"
                cy="26"
                r="23"
                stroke-width="3.75"
                stroke-linecap="round"
                pathLength="100"
                :stroke-dasharray="percent(job) + ' 100'"
                :class="percent(job) === 100 ? 'stroke-[var(--colors-stock-trial)]' : 'stroke-accent'"
              />
            </svg>
            <AvatarRoot
              v-if="job"
              data-testid="item"
              role="img"
              :aria-label="job.name"
              class="grid place-items-center absolute inset-0 m-auto size-[80%] rounded-full overflow-hidden"
            >
              <AvatarImage v-if="job.image" :src="job.image" :alt="job.name" class="size-[90%] object-contain" />
              <AvatarFallback as-child><UiIcon name="box" class="!size-75% text-muted" /></AvatarFallback>
            </AvatarRoot>
            <span
              v-if="!job && f.capacity === undefined"
              class="absolute inset-0 grid place-items-center text-muted"
              :aria-label="l['altering.unknownSlots']"
              >?</span
            >
            <span
              v-else
              data-testid="percent"
              class="percent absolute left-1/2 -translate-x-1/2 leading-none font-semibold"
              :class="!job && 'text-muted'"
              >{{ job ? percent(job) : 0 }}%</span
            >
          </div>
          <span
            v-if="!config && (job || f.capacity !== undefined)"
            class="text-xs mt-0.5 whitespace-nowrap"
            :class="!job ? 'text-muted' : job.end <= elapsed ? 'text-[var(--colors-stock-trial)]' : ''"
            >{{
              job && job.end <= elapsed
                ? l['altering.ready']
                : countdown(job ? job.end - Math.max(elapsed, job.start) : 0)
            }}</span
          >
          <AvatarRoot
            v-if="config?.compact"
            role="img"
            :aria-label="f.name"
            :title="f.name"
            data-testid="badge"
            class="symbol badge absolute -left-1 -top-1 size-4"
          >
            <AvatarImage v-if="f.image" :src="f.image" :alt="f.name" class="size-full object-contain" />
            <AvatarFallback as-child><UiIcon name="pickaxe" class="!size-75% text-muted" /></AvatarFallback>
          </AvatarRoot>
        </li>
      </ol>
    </section>
  </div>
  <p v-else class="p-3 text-sm">{{ l['altering.empty'] }}</p>
</template>
<style scoped>
.tracking {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: minmax(6rem, 1fr);
}
@media (max-width: 750px) {
  .tracking {
    grid-template-columns: minmax(0, 1fr);
  }
}
[data-theme='warm'] .symbol img {
  filter: brightness(0.26) sepia(0.36);
  opacity: 0.94;
}
.tracking .facility {
  @apply px-3 py-2 border-b border-r border-line gap-2;
  container-type: inline-size;
}
.slots {
  gap: var(--gap);
}
.tracking .slots {
  /* Reserve space for DD:HH:MM:SS before adding another column. */
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 4.125rem), 1fr));
}
.tracking.phone {
  @apply h-full grid-cols-2 auto-rows-fr;
}
.tracking.phone .facility {
  @apply min-h-0 flex-col justify-center py-0;
  container-type: size;
}
.phone .station {
  @apply w-full min-w-0;
}
.phone .station .symbol {
  @apply mb-0 shrink-0;
}
.phone .station p {
  @apply leading-tight;
}
.tracking.phone .slots {
  @apply w-full min-h-0;
}
.phone .slots li {
  @apply min-h-0;
  container-type: inline-size;
}
.phone .slots li > span {
  font-size: min(0.75rem, 24cqw);
  line-height: 1.15;
}
@media (orientation: portrait) {
  .tracking.phone {
    @apply grid-cols-6;
  }
  .tracking.phone .facility {
    @apply px-0.5 gap-0;
  }
  .phone .station {
    @apply justify-center gap-0.5 border-b border-line;
    min-height: 4.375rem;
  }
  .phone .station .symbol {
    width: min(50cqw, 1.625rem);
    height: min(50cqw, 1.625rem);
  }
  .phone .station h3 {
    font-size: min(0.875rem, 24cqw);
    line-height: 1.35;
  }
  .phone .station p,
  .phone .slots li > span {
    font-size: min(0.75rem, 23cqw);
  }
  .tracking.phone .slots {
    @apply grid-cols-1 auto-rows-fr gap-0;
  }
  .phone .slots li {
    container-type: size;
  }
  .phone .disc {
    width: min(97%, 100cqh - 1.15rem);
  }
}
@media (orientation: landscape) {
  .tracking.phone .facility {
    @apply gap-0.5 px-1;
  }
  .phone .station {
    @apply flex-row gap-1 px-1;
  }
  .phone .station .symbol {
    @apply size-5;
  }
  .phone .station h3 {
    @apply text-xs leading-tight;
  }
  .phone .station p {
    @apply whitespace-nowrap;
  }
  .phone .station p:first-of-type {
    @apply ml-auto;
  }
  .tracking.phone .slots {
    @apply flex-none gap-px;
    grid-template-columns: repeat(var(--count), minmax(0, 1fr));
  }
  .phone .disc {
    width: min(100%, 100cqh - 2.625rem);
  }
}
.widget {
  /* Trim the outside edge once, regardless of the number of facilities. */
  @apply -mr-0.5 -mb-0.5;
  grid-template-columns: repeat(var(--columns), max-content);
  gap: 1px;
}
.widget .facility {
  @apply p-2;
  outline: 1px solid color-mix(in srgb, var(--colors-line-strong) var(--widget-alpha), transparent);
}
.widget .slots {
  grid-template-columns: repeat(var(--slots), 2.75rem);
}
.badge {
  filter: drop-shadow(0 1px 1px rgb(0 0 0/0.35));
}
.disc {
  container-type: inline-size;
  max-width: 4rem;
}
.percent {
  bottom: 14%;
  font-size: clamp(0.625rem, 21cqw, 0.8125rem);
  text-shadow:
    0 0 2px var(--colors-raised),
    0 0 1px var(--colors-raised);
}
</style>
