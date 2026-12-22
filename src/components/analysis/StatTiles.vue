<script setup lang="ts">
import { computed } from 'vue'
import StatCards from '@/components/meter/StatCards.vue'
import type { Stats, statLines } from '@/lib/analysis'
import { pct } from '@/lib/format'
import { t } from '@/lib/i18n'

const props = defineProps<{ stats: Stats; lines: ReturnType<typeof statLines> | null; one: boolean; team: string }>()
const damageNote = computed(() => props.one ? t('analysis.shareOfTeam', { pct: pct(props.stats.share) }) : props.team)
const dpsNote = computed(() => props.one
  ? t('analysis.rankOf', { rank: props.stats.rank, of: props.stats.of })
  : t('analysis.teamCombined', { team: props.team }))
</script>

<template>
  <StatCards :stats="stats" :lines="lines" :damage-note="damageNote" :dps-note="dpsNote" border-b border-line />
</template>
