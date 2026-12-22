<script setup lang="ts">
// Ranking above the game. Keep room for the icon while the stage loads its own names.
import Icon from '@/components/Icon.vue'
import IconOrSlot from '@/components/IconOrSlot.vue'
import { t } from '@/lib/i18n'
import { vFit } from '@/lib/fit'
import { useNamesStore } from '@/stores/names'
import { computed, ref } from 'vue'
import { compact, dur, rate } from '@/lib/format'
import type { Ranking } from '@/types'
import OverlayHandle from './OverlayHandle.vue'
import { useOverlay } from './useOverlay'

const names = useNamesStore()
const view = ref<Ranking | null>(null)
const { cfg, pinned, pin } = useOverlay({
  pick: (o) => o.meter,
  event: 'ranking',
  on: (v: Ranking) => (view.value = v),
  take: (j) => (view.value = JSON.parse(j) as Ranking),
})
const top = computed(() => Math.max(1, ...(view.value?.rows ?? []).map((r) => r.total)))
</script>

<template>
  <div data-meter w-65 flex flex-col gap-1 px-1 :style="cfg ? { opacity: cfg.opacity / 100 } : undefined">
    <div v-if="view" class="bg-bg/90" rounded-lg border border-line px-2 py-1.5 grid gap-1 shadow-xl>
      <div flex items-baseline justify-between text-xs text-muted font-mono>
        <span>{{ dur(view.duration) }}</span>
        <span>{{ rate(view.dps) }}/s</span>
      </div>
      <div
        v-for="(r, i) in view.rows" :key="i" data-meter-row
        class="damage-line" h-5 flex items-center gap-1 text-sm leading-4 pb-0.5
        :style="{
          '--bar': r.mine ? 'var(--colors-self)' : 'var(--colors-series-' + ((i % 10) + 1) + ')',
          '--fraction': (r.total / top) * 100 + '%',
        }"
      >
        <span data-job shrink-0 size-4>
          <Icon v-if="r.pet" name="pet" :size="16" text-chip />
          <IconOrSlot v-else :src="names.jobIcon(r)" size-4 />
        </span>
        <span v-fit data-label min-w-0 flex-1 truncate :class="r.mine ? 'text-self' : r.pet ? 'text-muted' : 'text-text'">{{ r.name || '?' }}</span>
        <span shrink-0 font-mono text-strong>{{ compact(r.total) }}</span>
      </div>
    </div>
    <p v-else-if="!pinned" data-overlay-sample rounded-lg bg-raised px-3 py-2 text-xs text-muted>
      {{ t('meter.damageRanking') }}
    </p>
    <OverlayHandle @pin="pin()" />
  </div>
</template>
