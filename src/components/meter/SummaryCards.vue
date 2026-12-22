<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { hitKindRates, spanRates } from '@/lib/analysis'
import { rateLines, smooth, smoothPoints } from '@/lib/series'
import { useChartViewStore } from '@/stores/chartView'
import { useMeterStore } from '@/stores/meter'
import { usePrefsStore } from '@/stores/prefs'
import StatCards from './StatCards.vue'

const meter = useMeterStore()
const prefs = usePrefsStore()
const personal = computed(() => !meter.teamEnabled || prefs.personal)
const cv = useChartViewStore()
let release = () => {}
onMounted(() => (release = cv.use()))
onBeforeUnmount(() => release())

// Selecting a row filters the skill table only. The summary follows the team / personal switch.
const src = computed(() => personal.value ? meter.me : meter.view)
const step = computed(() => meter.view?.step || 1)
const numbers = computed(() => {
  const s = src.value
  if (!s?.hits || !meter.view?.hits) return null
  const kinds = s.hitTimeline?.[0]?.length === 6
    ? spanRates(s.hitTimeline)
    : hitKindRates(personal.value && meter.me ? [meter.me.parts?.[0] ?? meter.me] : meter.view.actors)
  const rated = personal.value ? meter.me?.ratedHits ?? s.hits : s.hits
  return {
    dmg: s.total, dps: s.dps, hits: s.hits, crit: rated ? s.crits / rated : null,
    rapid: kinds?.rapid ?? null, powerful: kinds?.powerful ?? null, double: kinds?.double ?? null,
  }
})
const lines = computed(() => {
  const s = src.value
  if (!s?.timeline.length) return null
  const k = smoothPoints(prefs.smoothSecs, step.value)
  return { dps: smooth(s.timeline, k, 1 / step.value), ...rateLines(s.hitTimeline ?? [], k) }
})
</script>

<template>
  <StatCards class="card" :stats="numbers" :lines="lines" :step="step" :win="cv.win" />
</template>
