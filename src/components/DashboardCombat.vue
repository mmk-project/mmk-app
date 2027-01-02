<script setup lang="ts">
import { computed } from 'vue'
import { dpsLine } from '@/lib/analysis'
import { fmt, rate } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useMeterStore } from '@/stores/meter'
import { useNamesStore } from '@/stores/names'
import { healthValue, targetHealth } from './combat'
import StatSpark from './StatSpark.vue'
import UiIcon from './UiIcon.vue'

const meter = useMeterStore()
const names = useNamesStore()
// Idle frames can still include the last target. Never follow a saved fight or a selected actor.
const live = computed(() => (meter.live?.hits ? meter.live : null))
const dps = computed(() => live.value?.dps)
const points = computed(() => {
  const view = live.value
  return view?.timeline.length ? dpsLine(view.timeline, view.step || 1, view.duration) : null
})
const fullDps = computed(() => (dps.value == null ? '' : fmt(dps.value)))
const target = computed(() => live.value?.target)
const name = computed(() => {
  const current = target.value
  return current ? current.name || names.targetName(current.id, current.npc) : t('meter.noTarget')
})
const health = computed(() => targetHealth(target.value))
const numbers = computed(() => {
  const current = target.value
  if (!current || health.value == null) return ''
  return healthValue(current.current) + ' / ' + healthValue(current.maximum)
})
</script>

<template>
  <a
    data-testid="dashboard-combat"
    href="#/meter"
    draggable="false"
    class="combat ui-focus min-w-0 grid items-center border-line-strong hover:text-accent"
  >
    <h2 class="flex items-center font-bold text-strong whitespace-nowrap">
      <UiIcon name="meter" />{{ t('nav.damageMeter') }}
      <UiIcon name="arrowRight" class="arrow ml-auto text-muted" />
    </h2>
    <span v-if="dps == null" class="waiting text-center text-muted">{{ t('common.waitingFight') }}</span>
    <template v-else>
      <span class="target min-w-0 grid items-center gap-1">
        <UiIcon name="target" />
        <b :title="name">{{ name }}</b>
        <template v-if="health != null">
          <b class="text-accent">{{ health }}%</b>
          <span class="numbers text-muted">{{ numbers }}</span>
          <span
            role="meter"
            :aria-label="t('meter.health')"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-valuenow="health"
            class="col-span-full h-1 bg-line-strong rounded-full overflow-hidden"
          >
            <span class="block h-full bg-accent rounded-full" :style="{ width: Math.min(health, 100) + '%' }" />
          </span>
        </template>
      </span>
      <span class="damage relative flex items-center gap-x-[1em] whitespace-nowrap">
        <StatSpark v-if="points" kind="dps" :points="points" />
        <span class="relative">{{ t('analysis.team') }} DPS</span>
        <strong class="relative text-accent" :title="fullDps">{{ dps < 1e7 ? fullDps : rate(dps) }}</strong>
      </span>
    </template>
  </a>
</template>

<style scoped>
.combat {
  grid-area: combat;
  grid-template-columns: auto minmax(0, 1fr) auto;
  min-height: 4em;
  padding: 0.5em var(--activity-pad);
  gap: 1.15em;
  border-bottom-width: 1px;
  background: color-mix(in srgb, var(--colors-raised) 28%, var(--colors-panel));
}
h2 {
  font-size: 1.16em;
  gap: 0.55em;
}
.combat:hover h2 {
  color: inherit;
}
.waiting {
  grid-column: 2/-1;
}
svg {
  @apply size-[1.1em]!;
}
svg:not(.arrow) {
  @apply text-accent;
}
.target {
  grid-template-columns: auto minmax(0, 1fr) auto auto;
}
.numbers {
  font-size: max(0.625rem, 0.86em);
}
strong {
  font-size: 1.5em;
}
@container dashboard (width < 55rem) {
  .numbers {
    display: none;
  }
}
@container dashboard (width < 40rem) {
  .combat {
    min-height: 4.8em;
    gap: 0.5em;
  }
  .damage {
    @apply flex-col items-end;
  }
}
@container dashboard (width < 31rem) {
  .combat {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: auto 1fr;
    min-height: 6.4em;
  }
  h2,
  .waiting {
    grid-column: 1/-1;
  }
}
@container dashboard (width >= 31rem) {
  :root[data-short] .combat {
    @apply grid-cols-1 border-t border-l border-b-0;
    grid-template-rows: auto 1fr auto;
    min-height: 8.4em;
    padding-block: var(--gap);
    gap: 0.25em;
  }
  :root[data-short] h2 {
    font-size: 1.1em;
    gap: 0.18em;
  }
  :root[data-short] .waiting {
    grid-area: 2/1/-1/-1;
  }
  :root[data-short] .target {
    grid-template-columns: auto minmax(0, 1fr) auto;
    row-gap: 0.2em;
  }
  :root[data-short] .numbers {
    @apply block col-span-full;
  }
  :root[data-short] .damage {
    @apply flex-col items-start;
  }
  :root[data-short] strong {
    font-size: clamp(1.65em, 3.1cqw, 2.3em);
  }
}
</style>
