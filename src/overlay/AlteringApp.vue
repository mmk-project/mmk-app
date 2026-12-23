<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, ref } from 'vue'
import IconOrSlot from '@/components/IconOrSlot.vue'
import AlteringSlot from '@/components/altering/AlteringSlot.vue'
import { facilities, facilityIconName, latestAltering } from '@/lib/altering'
import { t } from '@/lib/i18n'
import { iconUrl } from '@/lib/backend'
import { useNamesStore } from '@/stores/names'
import { useProgressStore } from '@/stores/progress'
import type { Progress, AlterStation } from '@/types'
import OverlayHandle from './OverlayHandle.vue'
import { useOverlay } from './useOverlay'

const store = useProgressStore()
const names = useNamesStore()
const now = ref(Date.now() / 1000)
useIntervalFn(() => (now.value = Date.now() / 1000), 1000)

const { cfg, pinned, pin } = useOverlay({
  pick: (o) => o.altering,
  event: 'progress',
  on: (p: Progress) => (store.progress = p),
  take: (j) => (store.progress = JSON.parse(j) as Progress),
})
onMounted(() => void store.load())

const board = computed(() => {
  const chars = store.progress.characters
  const latest = latestAltering(
    chars,
    chars.find((c) => c.records?.altering),
  )
  return facilities(latest?.altering ?? { queues: [] }, names.names, now.value).all
})
const jobs = computed(() => board.value.flatMap((f) => f.works.map((work) => ({ facility: f.facility, work }))))
const icon = (f: AlterStation) => {
  const n = facilityIconName(names.names, f)
  return names.iconsReady && n ? iconUrl('facility', n) : ''
}
</script>

<template>
  <div
    v-if="cfg && (!cfg.compact || jobs.length || !pinned)"
    data-altering flex flex-col gap-1 w-max min-w-36
    :style="{ '--backing': cfg.backgroundOpacity / 100 }"
  >
    <div
      v-if="!cfg.compact"
      grid
      gap-4
      pl-3
      pt-3
      :style="{ gridTemplateColumns: `repeat(${cfg.columns}, max-content)` }"
    >
      <div v-for="f in board" :key="f.facility" relative w-fit rounded-lg p-1 data-altering-facility>
        <ul flex>
          <AlteringSlot
            v-for="i in f.displaySlots"
            :key="i"
            :work="f.works[i - 1]"
            :unknown="f.capacity == null && i > f.works.length"
            overlay
          />
        </ul>
        <IconOrSlot class="badge" :src="icon(f.facility)" object-contain data-station-badge />
      </div>
    </div>
    <ul
      v-else-if="jobs.length"
      data-compact
      grid
      w-fit
      rounded-lg
      :class="['gap-1', 'gap-2', 'gap-3'][cfg.gap - 1]"
      :style="{ gridTemplateColumns: `repeat(${Math.min(cfg.perRow, jobs.length)}, max-content)` }"
    >
      <AlteringSlot v-for="({ facility, work }, i) in jobs" :key="i" :work="work" overlay>
        <IconOrSlot class="badge" :src="icon(facility)" object-contain data-station-badge />
      </AlteringSlot>
    </ul>
    <p v-else data-altering-empty rounded-lg text-muted p-2 text-xs>{{ t('altering.empty') }}</p>
    <OverlayHandle @pin="pin()" />
  </div>
</template>

<style scoped>
:is([data-altering-facility], [data-compact], [data-altering-empty]) {
  position: relative;
  isolation: isolate;
}
:is([data-altering-facility], [data-compact], [data-altering-empty])::before {
  content: '';
  @apply absolute inset-0 bg-panel outline-1 outline-line;
  z-index: -1;
  border-radius: inherit;
  opacity: var(--backing, 0);
}
.badge {
  @apply absolute left-0 top-0 size-4;
  filter: drop-shadow(1px 0 0 var(--colors-bg)) drop-shadow(-1px 0 0 var(--colors-bg))
    drop-shadow(0 1px 0 var(--colors-bg)) drop-shadow(0 -1px 0 var(--colors-bg));
  transform: translate(-50%, -50%);
}
</style>
