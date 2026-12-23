<script setup lang="ts">
import GameIcon from '@/components/barter/GameIcon.vue'
import { clock, percent, type WorkRow } from '@/lib/altering'
import { t } from '@/lib/i18n'

defineProps<{ work?: WorkRow; overlay?: boolean; unknown?: boolean }>()
const R = 23
const C = 2 * Math.PI * R
</script>

<template>
  <li
    class="slot"
    :class="{ overlay }"
    relative
    flex
    flex-col
    items-center
    justify-center
    min-w-0
    min-h-0
    text-center
    tabular-nums
    data-slot
    :data-work="work ? true : undefined"
    :data-empty-slot="(!work && !unknown) || undefined"
    :data-unknown-slot="unknown || undefined"
    :aria-label="unknown ? t('altering.unknownSlots') : undefined"
    :data-done="work?.done || undefined"
  >
    <div relative shrink-0 data-ring>
      <div class="aspect-square h-full relative mx-auto">
        <svg viewBox="0 0 52 52" absolute inset-0 size-full class="-rotate-90" aria-hidden="true">
          <circle
            cx="26"
            cy="26"
            :r="R"
            :fill="overlay ? 'var(--colors-panel)' : 'none'"
            fill-opacity="0.6"
            :stroke-opacity="unknown ? 0.4 : 1"
            :stroke-width="unknown ? 2 : 3.5"
            :stroke-dasharray="unknown ? '1 5' : undefined"
            :class="unknown ? 'stroke-muted' : 'stroke-raised'"
          />
          <path v-if="unknown" d="M26 20v12" class="stroke-muted opacity-60" stroke-width="2" />
          <circle
            v-if="work && work.progress > 0"
            cx="26"
            cy="26"
            :r="R"
            fill="none"
            stroke-width="3.5"
            stroke-linecap="round"
            :stroke-dasharray="`${C * work.progress} ${C}`"
            :class="work.done ? 'stroke-good' : 'stroke-accent'"
          />
        </svg>
        <div v-if="!unknown" class="absolute inset-[17.6%]">
          <GameIcon kind="item" :name="work?.icon ?? ''" round class="absolute inset-0 !size-auto" />
          <slot />
        </div>
      </div>
      <span
        v-if="!unknown"
        absolute
        inset-x-0
        mx-auto
        w-fit
        rounded-full
        font-semibold
        :class="work?.done ? 'bg-good text-on-accent' : 'bg-panel'"
        data-percent
        >{{ work ? percent(work) : 0 }}%</span
      >
    </div>
    <span v-if="!overlay" whitespace-nowrap data-time>
      <span
        v-if="work"
        :class="work.done ? 'text-good font-semibold' : work.making ? 'text-muted' : 'text-muted opacity-70'"
        :data-making="work.making || undefined"
        data-left
        >{{ work.done ? t('altering.ready') : clock(work.making ? work.left : work.duration) }}</span
      >
      <span v-else-if="!unknown" class="text-muted opacity-70">{{ clock(0) }}</span>
    </span>
  </li>
</template>

<style scoped>
.slot {
  container-type: size;
}
[data-ring] {
  --diameter: min(98cqw, calc(100cqh - max(9px, 25cqh)), 5rem);
  width: 100%;
  height: var(--diameter);
  container-type: size;
}
[data-percent] {
  font-size: clamp(8px, 24cqh, 0.75rem);
  line-height: 1.2;
  bottom: 3%;
  padding-inline: 0.25em;
}
[data-time] {
  display: flex;
  align-items: center;
  height: clamp(9px, 23cqh, 1.125rem);
  font-size: min(20cqw, max(8px, 20cqh), 0.8125rem);
  line-height: 1.1;
}
.overlay {
  width: 2.5rem;
  height: 2.5rem;
}
.overlay [data-ring] {
  --diameter: 100cqw;
}
</style>
