<script setup lang="ts">
import { computed } from 'vue'
import { fmt, rate } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useMeterStore } from '@/stores/meter'
import { useNamesStore } from '@/stores/names'
import { healthValue, targetHealth } from './combat'
import UiIcon from './UiIcon.vue'

const meter = useMeterStore()
const names = useNamesStore()
// Idle frames can still include the last target. Never follow a saved fight or a selected actor.
const dps = computed(() => (meter.live?.hits ? meter.live.dps : null))
const fullDps = computed(() => (dps.value == null ? '' : fmt(dps.value)))
const target = computed(() => (dps.value == null ? null : meter.live?.target))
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
    class="combat ui-focus min-w-0 flex items-center justify-center border-line-strong hover:text-accent"
    :title="t('nav.damageMeter')"
  >
    <span v-if="dps == null" class="inline-flex items-center gap-1 text-muted">
      <UiIcon name="meter" />{{ t('common.waitingFight') }}
    </span>
    <template v-else>
      <span class="target min-w-0 flex-1 grid items-center gap-1">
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
      <span class="damage flex items-center gap-x-[1em]">
        <span class="inline-flex items-center gap-1 whitespace-nowrap"
          ><UiIcon name="meter" />{{ t('analysis.team') }} DPS</span
        >
        <strong class="text-accent" :title="fullDps">{{ dps < 1e7 ? fullDps : rate(dps) }}</strong>
      </span>
      <UiIcon name="arrowRight" class="arrow text-muted" />
    </template>
  </a>
</template>

<style scoped>
.combat {
  grid-area: combat;
  min-height: 4em;
  padding: 0.5em var(--activity-pad);
  gap: 1.15em;
  border-bottom-width: 1px;
  background: color-mix(in srgb, var(--colors-raised) 28%, var(--colors-panel));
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
  font-size: 0.86em;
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
  .damage svg {
    display: none;
  }
}
@container dashboard (width >= 31rem) {
  :root[data-short] .combat {
    @apply flex-col border-t border-l border-b-0;
    min-height: 8.4em;
    gap: 1.25em;
  }
  :root[data-short] .target,
  :root[data-short] .damage {
    @apply flex-none w-full;
  }
  :root[data-short] .damage {
    @apply flex-col items-start;
  }
  :root[data-short] .damage svg {
    display: block;
  }
  :root[data-short] strong {
    font-size: clamp(1.65em, 3.1cqw, 2.3em);
  }
  :root[data-short] .arrow,
  :root[data-short] .numbers {
    display: none;
  }
}
</style>
