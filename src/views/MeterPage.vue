<script setup lang="ts">
import RankingPanel from '@/components/RankingPanel.vue'
import TargetCard from '@/components/meter/TargetCard.vue'
import { useMeterStore } from '@/stores/meter'
import SummaryCards from '@/components/meter/SummaryCards.vue'
import ActorTable from '@/components/meter/ActorTable.vue'
import DpsChart from '@/components/meter/DpsChart.vue'
import DetailPanel from '@/components/meter/DetailPanel.vue'

const meter = useMeterStore()
</script>

<template>
  <main class="page @container" flex flex-col gap-2 p-2 min-h-0 overflow-auto>
    <SummaryCards shrink-0 />
    <section class="combat-panels" flex-1 min-h-0>
      <RankingPanel page="meter" class="combat-ranking">
        <ActorTable />
      </RankingPanel>
      <DpsChart class="combat-plot" z-2 min-w-0 />
      <TargetCard v-if="meter.viewingId === null" class="combat-target" :target="meter.live?.target" />
      <DetailPanel class="combat-skills" min-w-0 />
    </section>
  </main>
</template>
