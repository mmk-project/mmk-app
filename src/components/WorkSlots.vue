<script setup lang="ts">
import AutoFitText from './AutoFitText.vue'
import UiIcon from './UiIcon.vue'
import { countdown } from '@/lib/format'
import { computed } from 'vue'
import { AvatarRoot, AvatarImage, AvatarFallback } from 'reka-ui'
import { TABLES, type Lang } from '@/lib/localeText'
import type { Facility, WidgetConfig } from './widgets'

const props = defineProps<{ facilities: Facility[]; locale: Lang; config?: WidgetConfig; phone?: boolean; elapsed: number }>()
const l = computed(() => TABLES[props.locale])
const max = computed(() => Math.max(0, ...props.facilities.map((f) => f.displaySlots)))
const desktopGrid = computed(() => {
  const count = max.value
  if (props.phone || props.config || count < 1 || count > 8) return
  return {
    '--desktop-columns': count <= 3 ? 3 : Math.ceil(count / 2),
    '--desktop-rows': count <= 3 ? 1 : 2,
  }
})
const waiting = computed(() => !max.value && props.facilities.every((f) => f.capacity === undefined))

function shortStationName(name: string) {
  if (props.config || props.locale === 'zh-TW') return ''
  const short = name.replace(props.locale === 'en' ? /\s+processing$/i : /\s*加工$/, '')
  return short === name ? '' : short
}

const groups = computed(() => {
  const rows = props.facilities.map((f) => {
    const slots = Array.from({ length: f.displaySlots }, (_, i) => ({
      facility: f,
      job: f.works[i],
    }))
    return {
      facility: f,
      shortName: shortStationName(f.name),
      slots,
      left: Math.max(0, ...f.works.map((w) => w.end - props.elapsed)),
    }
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
    :class="config ? 'widget' : phone ? 'tracking phone' : ['tracking min-h-full', { 'desktop-grid': desktopGrid }]"
    :style="{
      ...desktopGrid,
      '--columns': config?.compact ? 1 : config?.columns,
      '--slots': config?.compact
        ? Math.min(config.perRow, groups[0]!.slots.length)
        : Math.max(1, phone || desktopGrid ? max : Math.min(7, max)),
      '--gap': config?.compact ? config.gap / 16 + 'rem' : '0.5rem',
    }"
  >
    <section
      v-for="{ facility, shortName, slots, left } in groups"
      :key="facility.name"
      data-testid="facility"
      :aria-label="config?.compact ? undefined : facility.name"
      class="facility relative flex items-center min-w-0"
    >
      <div
        v-if="!config?.compact"
        class="station flex flex-col items-center text-center"
        :class="config ? 'absolute left-0.5 top-0.5 z-1' : 'shrink-0'"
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
          <h3
            v-if="shortName"
            :aria-label="facility.name"
            class="station-label w-full min-w-0 text-sm font-semibold wrap-anywhere"
          >
            <AutoFitText :text="facility.name" min-size="1em">
              <template #overflow><AutoFitText :text="shortName" /></template>
            </AutoFitText>
          </h3>
          <h3 v-else class="text-sm font-semibold wrap-anywhere">{{ facility.name }}</h3>
          <p class="text-xs" :class="left ? 'text-accent' : 'text-muted opacity-70'">{{ countdown(left) }}</p>
          <p v-if="facility.capacity === undefined" class="text-xs text-muted">{{ l[waiting ? 'common.waitingUpdate' : 'altering.unknownSlots'] }}</p>
        </template>
      </div>
      <p v-if="config && waiting" class="px-4 text-xs text-muted">{{ l['common.waitingUpdate'] }}</p>
      <ol v-else class="slots grid flex-1 min-w-0">
        <li
          v-for="({ facility: f, job }, i) in slots"
          :key="i"
          class="flex flex-col items-center justify-center min-w-0 relative"
        >
          <div class="disc relative aspect-square w-full rounded-full" data-testid="disc">
            <svg viewBox="0 0 52 52" fill="none" class="size-full -rotate-90" aria-hidden="true">
              <circle
                v-if="job || f.capacity !== undefined"
                cx="26"
                cy="26"
                r="23"
                stroke-width="4"
                class="fill-raised stroke-line-strong"
              />
              <circle v-else cx="26" cy="26" r="25" class="fill-raised" />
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
            v-if="!config && job"
            class="text-xs mt-0.5 whitespace-nowrap"
            :class="job.end <= elapsed && 'text-[var(--colors-stock-trial)]'"
            >{{ job.end <= elapsed ? l['altering.ready'] : countdown(job.end - Math.max(elapsed, job.start)) }}</span
          >
          <span v-else-if="!config && f.capacity !== undefined" class="text-xs mt-0.5 whitespace-nowrap text-muted opacity-70">
            {{ countdown(0) }}
          </span>
          <span v-else-if="!config" class="text-xs mt-0.5" aria-hidden="true">&nbsp;</span>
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
  <p v-else class="p-3 text-sm">{{ l[waiting ? 'common.waitingUpdate' : 'altering.empty'] }}</p>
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
  grid-template-columns: repeat(var(--slots), minmax(0, 1fr));
}
.tracking:not(.phone) .station {
  width: clamp(4.25rem, 18cqw, 6.5rem);
}
.tracking:not(.phone) .slots {
  --gap: clamp(4px, 1.5cqw, 0.75rem);
  max-width: calc(var(--slots) * (4rem + var(--gap)) - var(--gap));
  margin-inline: auto;
}
@media (width > 750px) {
  .desktop-grid .facility {
    justify-content: space-evenly;
    container-type: size;
  }
  .desktop-grid .facility .slots {
    --slots: var(--desktop-columns);
    --gap: clamp(12px, 5cqw, 32px);
    --row-gap: clamp(6px, 1.5vh, 16px);
    /* Reserve the countdown under each disc and equal rows even for a shorter queue. */
    --disc-size: clamp(2rem, (100cqh - var(--row-gap)) / var(--desktop-rows) - 1.125rem, 4rem);
    grid-template-rows: repeat(var(--desktop-rows), minmax(0, 1fr));
    max-width: calc(var(--slots) * (var(--disc-size) + var(--gap)) - var(--gap));
    row-gap: var(--row-gap);
    margin-inline: 0;
  }
}
.tracking:not(.phone) .slots li {
  container-type: inline-size;
}
.tracking:not(.phone) .slots li > span {
  font-size: min(0.75rem, 21cqw);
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
    grid-template-rows: max-content minmax(0, 1fr);
  }
  .tracking.phone .facility {
    @apply grid grid-cols-1 px-0.5 gap-0;
    /* All six headers share the tallest translated name or status. */
    grid-row: 1 / -1;
    grid-template-rows: subgrid;
    container-type: normal;
    align-items: stretch;
  }
  .phone .station {
    @apply justify-center gap-0.5 border-b border-line;
    container-type: inline-size;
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
  .phone .station-label {
    /* Allow the name to use the facility's two half-unit insets. */
    width: calc(100% + 0.25rem);
  }
  .phone .station p,
  .phone .slots li > span {
    font-size: min(0.75rem, 23cqw);
  }
  .tracking.phone .slots {
    @apply grid-cols-1 auto-rows-fr gap-0 self-stretch;
    grid-template-rows: repeat(var(--slots), minmax(0, 1fr));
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
  .phone .station-label {
    @apply text-left;
  }
  .phone .station p {
    @apply whitespace-nowrap;
  }
  .phone .station p:first-of-type {
    @apply ml-auto;
  }
  .tracking.phone .slots {
    @apply flex-none gap-px;
    grid-template-columns: repeat(var(--slots), minmax(0, 1fr));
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
