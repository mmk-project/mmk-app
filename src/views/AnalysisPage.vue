<script setup lang="ts">
// The trend combines chart, ranking and skills. All tabs keep the same player, range and time view.
import { useIntervalFn } from '@vueuse/core'
import { useNarrow } from '@/lib/media'
import { useTabSwipe } from '@/lib/tabSwipe'
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import RosterTable from '@/components/analysis/RosterTable.vue'
import HitCauses from '@/components/analysis/HitCauses.vue'
import Rotation from '@/components/analysis/Rotation.vue'
import SkillBars from '@/components/analysis/SkillBars.vue'
import StatTiles from '@/components/analysis/StatTiles.vue'
import TrendChart from '@/components/analysis/TrendChart.vue'
import { analysisRows, buildFight, folded, sideText, rotation, skillRows, spanOf, selectedSeconds, statLines, stats, type SkillRow, type Span } from '@/lib/analysis'
import { api } from '@/lib/backend'
import type { TimeView, ValueView } from '@/lib/chart/view'
import { bossHealth, detailActors, detailFrom, detailStamp, healthRange, healthText, joinDetail } from '@/lib/detail'
import { hitsAt } from '@/lib/hits'
import { actorColors } from '@/lib/colors'
import { dur, fmt } from '@/lib/format'
import { useEscape } from '@/lib/nav'
import { theme } from '@/lib/theme'
import { useMeterStore } from '@/stores/meter'
import { useNamesStore } from '@/stores/names'
import { usePrefsStore } from '@/stores/prefs'
import type { HitLog, MeterView, Msg, TimelineDetail } from '@/types'
import { host, N, own, t, type Key } from '@/lib/i18n'

const meter = useMeterStore()
const names = useNamesStore()
const prefs = usePrefsStore()
const router = useRouter()
useEscape(() => router.push({ name: 'meter' }))

const detail = shallowRef<TimelineDetail | null>(null)
const snapshot = shallowRef<{ view: MeterView; at?: number } | null>(null)
const range = ref<[number, number] | null>(null)
let loaded = ''
let generation = 0
let loading = false
/** Fetch the detail of the fight in view; with `more`, only what the live fight added since (lib/detail.ts),
 * and the whole of it again when that does not join onto what was fetched before. */
async function load(more = false) {
  const v = meter.view
  if (!v || loading) return
  const request = generation
  const at = meter.replay?.id === v.id ? meter.replay.at : undefined
  const requested = range.value
  const stamp = detailStamp(v, at, requested)
  if (stamp === loaded) return
  loading = true
  try {
    let d: TimelineDetail | null
    if (at != null) {
      // A fight played again: as it stood at the time shown.
      d = await api.replayDetail(v.id, at, requested)
    } else {
      const old = more ? detail.value : null
      const from = detailFrom(old)
      d = await api.fightDetail(v.id, from, detailActors(old), requested)
      if (d && from !== undefined && generation === request) d = joinDetail(old, d) ?? (await api.fightDetail(v.id, undefined, undefined, requested))
    }
    if (generation === request && meter.view?.id === v.id) {
      snapshot.value = { view: v, at }
      detail.value = d
      loaded = stamp
    }
  } finally {
    if (generation === request) loading = false
  }
}
function resetDetail() {
  generation++
  loading = false
  loaded = ''
  detail.value = null
  snapshot.value = null
  void load()
}
watch(() => meter.view?.id, () => (range.value = null))
watch([() => meter.view?.id, () => meter.view?.step, () => meter.replay?.id], resetDetail, { immediate: true })
function refreshDetail() {
  generation++
  loading = false
  loaded = ''
  void load(true)
}
watch(range, () => {
  if (!detail.value && loading && !range.value) return
  refreshDetail()
})
watch(() => meter.replay?.at, (at, before) => {
  if (at == null || before == null) return
  if (at < before) resetDetail()
  else if (!meter.replay?.playing) refreshDetail()
})
// A live fight, or one played again, is reloaded about once a second while it changes.
useIntervalFn(() => {
  if (meter.viewingId === null || meter.replay) void load(true)
}, 1000)

function build(selected: boolean) {
  const d = detail.value
  const v = snapshot.value?.view
  if (!d || !v || !d.actors.length) return null
  // The detail carries the identities and exact casts at the same cursor as the hits.
  const inView = new Map(v.actors.map(a => [a.id, a]))
  const all = d.actors.flatMap(a => (d.selection ? a.actor : inView.get(a.id)) ?? a.actor ?? [])
  const colors = actorColors(all, meter.isSelf, theme())
  return buildFight(d, v, all, {
    actorName: names.actorName,
    colorOf: (a) => colors.get(a.id) ?? theme().other,
    skillName: names.skillName,
    isSelf: meter.isSelf,
    jobName: names.jobName,
    other: theme().other,
  }, selected)
}
const chart = computed(() => build(false))
const fight = computed(() => detail.value?.selection?.actors ? build(true) : chart.value)
/** Pets counted in their owners (設定 › 顯示). */
const fold = computed(() => prefs.foldPets)
/** The actors as listed: with their pets when folded. */
const list = computed(() => (fight.value ? folded(fight.value, fold.value) : []))
const rows = computed(() => analysisRows(list.value))
const find = (id: number | null) => (id === null ? null : (list.value.find((w) => w.id === id) ?? fight.value?.actors.find((w) => w.id === id) ?? null))

/** One player's id, or null for our whole side. Starts at the player picked on the meter, else our own. */
const whoId = ref<number | null>(meter.selected)
let picked = meter.selected !== null
const who = computed(() => find(whoId.value))
/** Players ticked to compare on the DPS chart. */
const compareIds = ref<number[]>([])
watch(() => meter.scopeVersion, () => {
  whoId.value = null
  picked = false
  compareIds.value = []
  range.value = null
  resetDetail()
}, { flush: 'sync' })
watch(() => meter.view?.id, () => (compareIds.value = []))
const chartList = computed(() => {
  if (!chart.value || chart.value === fight.value) return list.value
  // Rank on the selection, but draw every leader across the full timeline.
  const groups = new Map(folded(chart.value, fold.value).map(w => [w.id, w]))
  return list.value.map(w => groups.get(w.id)!)
})
const chartActor = (id: number | null) => chartList.value.find(w => w.id === id) ?? chart.value?.actors.find(w => w.id === id) ?? null
const compare = computed(() => compareIds.value.map(chartActor).filter((w) => w !== null))
// Until the fight is known, and when the player left the list (pets hidden, another fight): our own
// character, else everyone.
watch(
  fight,
  (f) => {
    if (!f || (picked && (whoId.value === null || f.actors.some((w) => w.id === whoId.value)))) return
    whoId.value = f.actors.find((w) => w.self)?.id ?? null
    picked = true
  },
  { immediate: true },
)

/** Applied bounds and the statistics arrive in one response, including after a seek. */
const applied = computed<[number, number] | null>(() => {
  const s = detail.value?.selection
  return s ? (s.actors ? [s.from, s.to] : null) : range.value
})
const health = computed(() => bossHealth(detail.value?.health, names.bosses))
const trendHealth = computed(() =>
  healthRange(health.value, applied.value, snapshot.value?.at)
    .map(([first, last]) => `${names.targetName(last.target, last.kind)} ${healthText(first) || '—'} → ${healthText(last)}`)
    .join(' · '),
)
const span = computed<Span>(() => {
  const f = fight.value
  if (!f) return [0, 0]
  return applied.value ? spanOf(f, ...applied.value) : [0, f.n]
})
const whole = computed(() => !applied.value)
/** Seconds the time charts show (zoomed into), or null for all; one for them all. */
const view = ref<TimeView | null>(null)
/** Values the DPS chart and the hits show (zoomed into), each its own, or null for their scale. */
const trendY = ref<ValueView | null>(null)
const hitsY = ref<ValueView | null>(null)
watch(() => meter.view?.id, () => (view.value = trendY.value = hitsY.value = null))
/** Back to all of the fight and the values' own scale. */
function unzoom() {
  view.value = trendY.value = hitsY.value = null
}

// A player's place among those listed (with their pets when folded); a pet's among everyone.
const numbers = computed(() => fight.value && stats(fight.value, who.value, span.value, whole.value, who.value && !list.value.includes(who.value) ? fight.value.actors : list.value))
const whoNote = computed(() => {
  const w = who.value
  if (!w) return ''
  const owner = w.owner !== null ? fight.value?.actors.find((o) => o.id === w.owner)?.name : undefined
  return [w.job, owner ? t('analysis.ownerSummon', { name: owner }) : '', w.parts ? t('analysis.inclSummons', { n: w.parts.length - 1 }) : ''].filter(Boolean).join(t('common.sep'))
})
const side = computed(() => (fight.value ? sideText(fight.value) : ''))
const lines = computed(() => fight.value && statLines(fight.value, who.value, span.value, prefs.smoothSecs))
const skills = computed(() => (fight.value ? skillRows(fight.value, who.value, span.value, whole.value) : []))
/** Hits one by one of the player in view (with their pets), from the fight's record (saved fights only: the
 * backend says so for others). */
const savedHits = shallowRef<HitLog | null>(null)
const hitLog = computed(() => {
  const log = savedHits.value
  // A seek moves the playback clock before its detail arrives.
  const at = snapshot.value?.at
  return log && at != null ? hitsAt(log, at) : log
})
const hitNote = ref<Msg | ''>('')
let hitsFor = ''
watch(
  () => [meter.scopeVersion, meter.view?.id, who.value?.id, (who.value?.parts ?? []).length] as const,
  async () => {
    const v = meter.view,
      w = who.value
    const key = v && w ? `${meter.scopeVersion}:${v.id}:${(w.parts ?? [w]).map((p) => p.id).sort((a, b) => a - b).join(',')}` : ''
    if (key === hitsFor) return
    hitsFor = key
    savedHits.value = null
    hitNote.value = ''
    if (!v || !w) return
    hitNote.value = own('common.loading')
    try {
      const log = await api.fightHits(v.id, (w.parts ?? [w]).map((p) => p.id))
      if (hitsFor !== key) return
      savedHits.value = log
      hitNote.value = log.hits.length ? '' : own('analysis.noHitData')
    } catch (e) {
      // What the backend said (the app's call and a web page's both throw it).
      if (hitsFor === key) hitNote.value = e instanceof Error ? e.message : (e as Msg)
    }
  },
  { immediate: true },
)
/** Anyone in the fight by id: those on our side, and the targets they hit. */
const nameOf = computed(() => {
  const m = new Map<number, string>()
  for (const a of meter.view?.actors ?? []) {
    m.set(a.id, names.actorName(a))
    for (const [id, , kind] of a.targets) if (!m.has(id)) m.set(id, names.targetName(id, kind))
  }
  return (id: number) => m.get(id) ?? names.targetName(id, null)
})
const lanes = computed(() => (who.value ? rotation(who.value) : []))
/** What the fight's lists and marks leave out (meter/src/view.rs, fight.rs), said where they are shown. */
const leftOut = computed(() => ({
  actors: (detail.value?.actorsLeftOut ?? 0) + list.value.length - rows.value.length,
  breaks: meter.view?.breaksLeftOut ?? 0,
  // The timeline draws the uses of the one picked (not its pets': `folded` keeps its own `uses`).
  casts: who.value?.actor.castsLeftOut ?? 0,
}))
const page = useTemplateRef<HTMLElement>('page')
const pane = ref<HTMLElement | null>(null)
const narrow = useNarrow()
type Tab = 'trend' | 'hits' | 'rotation'
const tab = ref<Tab>('trend')
const TABS: [Tab, Key][] = [['trend', N('analysis.trend')], ['hits', N('analysis.hitsTab')], ['rotation', N('analysis.timeline')]]
useTabSwipe(page, () => TABS.map(([key]) => key), tab, narrow, pane)

const hitSkill = shallowRef<SkillRow | null>(null)
watch([whoId, () => meter.view?.id, fold], () => (hitSkill.value = null), { flush: 'sync' })
function pickSkill(r: SkillRow) {
  // A folded pet stays in its owner's hit log.
  whoId.value = list.value.find(w => w.id === r.ownerId || w.parts?.some(p => p.id === r.ownerId))?.id ?? r.ownerId
  hitSkill.value = r
  tab.value = 'hits'
}

function clock(t: number) {
  const ms = Math.round(t * 1000)
  return dur(Math.floor(ms / 1000)) + (ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0').replace(/0+$/, '') : '')
}
const rangeText = computed(() => range.value && (applied.value ?? range.value).map(clock).join('–'))
const empty = computed(() => (!meter.view?.hits ? t('common.noFights') : detail.value && !fight.value ? t('analysis.noSkillData') : t('common.loading')))
</script>

<template>
  <main ref="page" class="page @container" min-h-0 overflow-auto p-2>
    <p v-if="!fight" class="empty" h-full grid place-items-center>{{ empty }}</p>
    <TabsRoot v-else v-model="tab" h-full min-w-0 gap-2 :class="tab === 'trend' ? 'analysis-trend' : 'flex flex-col'">
      <section class="analysis-main card @container" flex flex-col flex-1 min-w-0 overflow-hidden>
        <header flex items-center flex-wrap gap-x-1 border-b border-line shrink-0>
          <TabsList :aria-label="t('analysis.analysis')" flex items-center min-w-0 overflow-x-auto>
            <TabsTrigger v-for="[key, label] in TABS" :key="key" :value="key" class="tab-item @max-2xl:(gap-1 px-2)">
              <svg aria-hidden="true" viewBox="0 0 20 20" size-4 shrink-0 fill-none stroke-current stroke-width="1.6">
                <path v-if="key === 'trend'" d="M1 12h4l3-8 4 13 3-9 2 4h2" />
                <g v-else-if="key === 'hits'">
                  <circle cx="4" cy="13" r="2" /><circle cx="11" cy="5" r="2" /><circle cx="16" cy="12" r="2" />
                  <path d="m5 11 5-4m2 0 3 3" />
                </g>
                <path v-else d="M2 4h9M7 10h11M3 16h12" />
              </svg>
              {{ t(label) }}
            </TabsTrigger>
          </TabsList>
          <div flex flex-1 min-w-21 items-center justify-end gap-1 px-1 text-xs>
            <i v-if="who" shrink-0 size-2 rounded-full :style="{ background: who.color }"></i>
            <select v-model="whoId" data-change-player :aria-label="t('analysis.changePlayer')" :title="who ? who.name + ' ' + whoNote : side" class="bg-panel text-strong max-w-36 min-w-0 truncate">
              <option :value="null">{{ t('analysis.team') }}</option>
              <option v-for="w in rows" :key="w.id" :value="w.id">{{ w.name }}</option>
              <option v-if="who && !rows.includes(who)" :value="who.id">{{ who.name }}</option>
            </select>
            <button v-if="who" type="button" class="btn-ghost" shrink-0 px-1 :aria-label="t('analysis.clearTeam')" :title="t('analysis.clearTeam')" @click="whoId = null">×</button>
            <span v-if="range && tab !== 'trend'" class="hint" whitespace-nowrap>{{ rangeText }}</span>
          </div>
        </header>
        <div ref="pane" flex flex-col min-w-0 min-h-0 flex-1>
          <TabsContent value="trend" flex flex-col min-h-0 flex-1>
            <StatTiles v-if="numbers" :stats="numbers" :lines="lines" :one="!!who" :team="side" />
            <div flex flex-col flex-1 min-h-0 relative>
              <p v-if="leftOut.breaks" class="hint" px-3 data-left-out>{{ t('chart.breaksLeftOut', { n: fmt(leftOut.breaks) }) }}</p>
              <TrendChart
                :aria-label="t('analysis.dpsTrend')"
                flex-1
                :fight="chart!"
                :groups="chartList"
                :who="chartActor(whoId)"
                :compare="compare"
                :range="range"
                :best="numbers?.best ?? null"
                :smooth-secs="prefs.smoothSecs"
                :view="view"
                :y-view="trendY"
                @range="(r) => (range = r)"
                @view="(v) => (view = v)"
                @y-view="(v) => (trendY = v)"
              />
              <span v-if="trendHealth" class="plot-health">{{ trendHealth }}</span>
              <div v-if="compare.length || view || trendY || range" absolute bottom-6 right-1 left-1 pointer-events-none flex flex-wrap gap-1 justify-end>
                <button v-if="compare.length" type="button" class="btn pointer-events-auto" py-0.5 text-xs whitespace-nowrap @click="compareIds = []">{{ t('analysis.clearComparison') }}</button>
                <button v-if="view || trendY" type="button" class="btn pointer-events-auto" py-0.5 text-xs whitespace-nowrap @click="unzoom">{{ t('analysis.resetZoom') }}</button>
                <button v-if="range" type="button" class="btn pointer-events-auto" py-0.5 text-xs whitespace-nowrap @click="range = null">{{ rangeText }}{{ t('common.space') }}{{ t('analysis.clearRange') }}</button>
              </div>
            </div>
          </TabsContent>

          <TabsContent v-if="!who && tab !== 'trend'" :value="tab">
            <p class="empty">{{ t('analysis.pickPlayer') }}</p>
          </TabsContent>

          <TabsContent v-if="who" value="hits" overflow-hidden flex flex-col flex-1 min-h-0>
            <div class="card-head" justify-start>
              <h2 class="card-title">{{ t('analysis.hitAnalysis') }}</h2>
              <span text-xs text-hit-source>● {{ t('analysis.hitSource') }}</span>
              <span text-xs text-hit-target>● {{ t('analysis.hitTarget') }}</span>
              <span flex-1></span>
              <button v-if="view || hitsY" type="button" class="btn" py-0.5 text-xs whitespace-nowrap @click="unzoom">{{ t('analysis.resetZoom') }}</button>
            </div>
            <p v-if="hitLog?.hitsLeftOut" class="hint" px-2 data-left-out>{{ t('analysis.hitsLeftOut', { n: fmt(hitLog.hitsLeftOut) }) }}</p>
            <p v-if="leftOut.breaks" class="hint" px-2 data-left-out>{{ t('chart.breaksLeftOut', { n: fmt(leftOut.breaks) }) }}</p>
            <p v-if="hitLog?.effectsLeftOut" class="hint" px-2 data-left-out>{{ t('analysis.effectsLeftOut', { n: fmt(hitLog.effectsLeftOut) }) }}</p>
            <HitCauses
              v-if="hitLog && hitLog.hits.length"
              :key="who.id"
              :fight="fight"
              :who="who"
              :log="hitLog"
              :health="health"
              :range="applied"
              :name-of="nameOf"
              :skill="hitSkill"
              :view="view"
              :y-view="hitsY"
              @clear-skill="hitSkill = null"
              @view="(v) => (view = v)"
              @y-view="(v) => (hitsY = v)"
            />
            <p v-else class="empty">{{ host(hitNote) }}</p>
          </TabsContent>

          <TabsContent v-if="who" value="rotation" overflow-auto min-h-0 flex flex-col>
            <div class="card-head" justify-start>
              <h2 class="card-title">{{ t('analysis.skillTimeline') }}</h2>
              <span class="hint @max-lg:hidden" truncate>{{ t('analysis.castLinesHint') }}</span>
              <span flex-1></span>
              <button v-if="view" type="button" class="btn" py-0.5 text-xs whitespace-nowrap @click="unzoom">{{ t('analysis.resetZoom') }}</button>
            </div>
            <p v-if="leftOut.casts" class="hint" px-2 data-left-out>{{ t('chart.castsLeftOut', { n: fmt(leftOut.casts) }) }}</p>
            <Rotation v-if="lanes.length" :fight="fight" :lanes="lanes" :color="who.color" :gaps="numbers?.gaps ?? []" :range="range" :view="view" @view="(v) => (view = v)" />
            <p v-else class="empty">{{ t('analysis.noCastRecordTop', { name: who.name }) }}</p>
          </TabsContent>
        </div>
      </section>

      <section v-if="tab === 'trend'" class="card" flex flex-col min-w-0 overflow-hidden>
        <div data-ranking :aria-label="t('meter.damageRanking')" overflow-auto min-h-0 flex-1>
          <RosterTable v-model:focus="whoId" v-model:compare="compareIds" :fight="fight" :list="rows" :side="side" :span="span" :secs="selectedSeconds(fight, span) || 1" />
          <p v-if="leftOut.actors" class="hint" px-2 py-1 data-left-out>{{ t('analysis.actorsLeftOut', { n: fmt(leftOut.actors) }) }}</p>
        </div>
      </section>
      <section v-if="tab === 'trend'" class="card" flex flex-col min-w-0 overflow-hidden>
        <div class="card-head" shrink-0>
          <h2 class="card-title truncate">{{ who ? t('meter.ownerSkills', { name: who.name }) : t('meter.teamSkillBreakdown') }}</h2>
          <span class="hint" truncate>{{ t('analysis.tapSkillSeeEach') }}</span>
        </div>
        <div data-skills overflow-auto min-h-0 flex-1>
          <SkillBars :rows="skills" :owners="!who || !!who.parts" :whole="whole" @pick="pickSkill" />
        </div>
      </section>
    </TabsRoot>
  </main>
</template>
