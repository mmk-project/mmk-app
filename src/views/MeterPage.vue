<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import TargetCard from '@/components/meter/TargetCard.vue'
import { useMeterStore } from '@/stores/meter'
import SummaryCards from '@/components/meter/SummaryCards.vue'
import ActorTable from '@/components/meter/ActorTable.vue'
import DpsChart from '@/components/meter/DpsChart.vue'
import DetailPanel from '@/components/meter/DetailPanel.vue'
import { usePersisted } from '@/lib/persisted'
import { t } from '@/lib/i18n'

// Share of the resizable height given to the ranking/chart row; the rest goes to the detail table.
const DEFAULT = 0.52
const clamp = (f: number) => Math.min(0.8, Math.max(0.2, f))
/** Remembered once a drag ends; split follows the pointer meanwhile. */
const stored = usePersisted('mmk.split', DEFAULT)
const split = ref(clamp(stored.value || DEFAULT))
const style = computed(() => ({ '--top-share': split.value * 2 + 'fr', '--bottom-share': (1 - split.value) * 2 + 'fr' }))

const meter = useMeterStore()
const row = useTemplateRef('row')
const detail = useTemplateRef('detail')

function drag(e: PointerEvent) {
  const handle = e.currentTarget as HTMLElement
  const r = row.value
  const d = detail.value?.$el as HTMLElement | undefined
  if (!r || !d) return
  handle.setPointerCapture(e.pointerId)
  const top = r.getBoundingClientRect().top
  const bottom = d.getBoundingClientRect().bottom
  const room = bottom - top - handle.getBoundingClientRect().height
  const move = (ev: PointerEvent) => {
    split.value = clamp((ev.clientY - top) / room)
  }
  const up = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', up)
    stored.value = split.value
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', up)
}

function reset() {
  split.value = stored.value = DEFAULT
}
</script>

<template>
  <main class="page @container" flex flex-col gap-2 p-2 min-h-0 overflow-auto>
    <SummaryCards shrink-0 />
    <section ref="row" class="combat-panels" flex-1 min-h-0 :style="style">
      <ActorTable class="combat-ranking" min-w-0 />
      <DpsChart class="combat-plot" z-2 min-w-0 />
      <TargetCard v-if="meter.viewingId === null" class="combat-target" :target="meter.live?.target" />
      <DetailPanel ref="detail" class="combat-skills" min-w-0 />
      <div
        class="combat-split group"
        :title="t('meter.resizeHint')"
        place-items-center h-3 z-2 cursor-row-resize touch-none
        @pointerdown.prevent="drag"
        @dblclick="reset"
      >
        <i w-11 h-1 rounded-full bg-line transition-colors class="group-hover:bg-muted group-active:bg-muted"></i>
      </div>
    </section>
  </main>
</template>
