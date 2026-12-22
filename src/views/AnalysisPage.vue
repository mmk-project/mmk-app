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
import PersonalOnlyNote from '@/components/PersonalOnlyNote.vue'
import TrendChart from '@/components/analysis/TrendChart.vue'
import { TEAM_LINES, buildFight, folded, sideText, rotation, skillRows, spanOf, spanSecs, statLines, stats, type SkillRow, type Span } from '@/lib/analysis'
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
import type { HitLog, Msg, TimelineDetail } from '@/types'
import { host, N, own, t, type Key } from '@/lib/i18n'

const meter = useMeterStore()
const names = useNamesStore()
const prefs = usePrefsStore()
const router = useRouter()
useEscape(() => router.push({ name: 'meter' }))

const detail = shallowRef<TimelineDetail | null>(null)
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
  const stamp = detailStamp(v, at)
  if (stamp === loaded) return
  loading = true
  try {
    let d: TimelineDetail | null
    if (at != null) {
      // A fight played again: as it stood at the time shown.
      d = await api.replayDetail(v.id, at)
    } else {
      const old = more ? detail.value : null
      const from = detailFrom(old)
      d = await api.fightDetail(v.id, from, detailActors(old))
      if (d && from !== undefined) d = joinDetail(old, d) ?? (await api.fightDetail(v.id))
    }
    if (generation === request && meter.view?.id === v.id) {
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
  void load()
}
watch([() => meter.view?.id, () => meter.view?.step, () => meter.replay?.id], resetDetail, { immediate: true })
watch(() => meter.replay?.at, (at, before) => {
  if (at != null && before != null && at < before) resetDetail()
})
// A live fight, or one played again, is reloaded about once a second while it changes.
useIntervalFn(() => {
  if (meter.viewingId === null || meter.replay) void load(true)
}, 1000)

const fight = computed(() => {
  const d = detail.value
  const v = meter.view
  if (!d || !v || !d.actors.length) return null
  // Pets too, also when the meter leaves them out: the list counts them in their owners, or on their own. And
  // those past the most the view sends, from the detail.
  const inView = new Set(v.actors.map((a) => a.id))
  const all = [...v.actors, ...d.actors.flatMap((a) => (a.actor && !inView.has(a.id) ? [a.actor] : []))]
  const colors = actorColors(all, meter.isSelf, theme())
  return buildFight(d, v, all, {
    actorName: names.actorName,
    colorOf: (a) => colors.get(a.id) ?? theme().other,
    skillName: names.skillName,
    isSelf: meter.isSelf,
    jobName: names.jobName,
    other: theme().other,
  })
})
/** Pets counted in their owners (設定 › 顯示). */
const fold = computed(() => prefs.foldPets)
/** The actors as listed: with their pets when folded. */
const list = computed(() => (fight.value ? folded(fight.value, fold.value) : []))
const find = (id: number | null) => (id === null ? null : (list.value.find((w) => w.id === id) ?? fight.value?.actors.find((w) => w.id === id) ?? null))

/** One player's id, or null for our whole side. Starts at the player picked on the meter, else our own. */
const whoId = ref<number | null>(meter.selected)
let picked = meter.selected !== null
const who = computed(() => find(whoId.value))
/** Players ticked to compare on the DPS chart. */
const compareIds = ref<number[]>([])
watch(() => meter.view?.id, () => (compareIds.value = []))
const compare = computed(() => compareIds.value.map(find).filter((w) => w !== null))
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

/** Seconds picked on the DPS chart; null for the whole fight. */
const range = ref<[number, number] | null>(null)
const health = computed(() => bossHealth(detail.value?.health, names.bosses))
const trendHealth = computed(() =>
  healthRange(health.value, range.value, meter.replay?.at)
    .map(([first, last]) => `${names.targetName(last.target, last.kind)} ${healthText(first) || '—'} → ${healthText(last)}`)
    .join(' · '),
)
watch(() => meter.view?.id, () => (range.value = null))
const span = computed<Span>(() => {
  const f = fight.value
  if (!f) return [0, 0]
  return range.value ? spanOf(f, range.value[0], range.value[1]) : [0, f.n]
})
const whole = computed(() => !range.value)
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
  const at = meter.replay?.at
  return log && at != null ? hitsAt(log, at) : log
})
const hitNote = ref<Msg | ''>('')
let hitsFor = ''
watch(
  () => [meter.view?.id, who.value?.id, (who.value?.parts ?? []).length] as const,
  async () => {
    const v = meter.view,
      w = who.value
    const key = v && w ? `${v.id}:${(w.parts ?? [w]).map((p) => p.id).join(',')}` : ''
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
  actors: detail.value?.actorsLeftOut ?? 0,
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

const hitSkill = ref<{ name: string; ids: number[] } | null>(null)
watch(() => who.value?.id, () => (hitSkill.value = null), { flush: 'sync' })
function pickSkill(r: SkillRow) {
  // A folded pet stays in its owner's hit log.
  whoId.value = list.value.find(w => w.id === r.ownerId || w.parts?.some(p => p.id === r.ownerId))?.id ?? r.ownerId
  hitSkill.value = { name: r.name, ids: r.ids }
  tab.value = 'hits'
}

const rangeText = computed(() => range.value && `${dur(range.value[0])}–${dur(range.value[1])}`)
const empty = computed(() => (!meter.view?.hits ? t('common.noFights') : detail.value && !fight.value ? t('analysis.noSkillData') : t('common.loading')))
</script>

<template>
  <main ref="page" class="page @container" min-h-0 overflow-auto p-2>
    <p v-if="!fight" class="empty" h-full grid place-items-center>{{ empty }}</p>
    <TabsRoot v-else v-model="tab" h-full min-w-0 gap-2 :class="tab === 'trend' ? 'analysis-trend' : 'flex flex-col'">
      <section class="analysis-main card" flex flex-col flex-1 min-w-0 overflow-hidden>
        <header flex items-center flex-wrap gap-x-1 border-b border-line shrink-0 px-1>
          <TabsList :aria-label="t('analysis.analysis')" flex items-center min-w-0 overflow-x-auto>
            <TabsTrigger v-for="[key, label] in TABS" :key="key" :value="key" class="tab-item px-2!">
              {{ t(label) }}
            </TabsTrigger>
          </TabsList>
          <div flex flex-1 min-w-21 items-center justify-end gap-1 px-1 text-xs>
            <i v-if="who" shrink-0 size-2 rounded-full :style="{ background: who.color }"></i>
            <select v-model="whoId" data-change-player :aria-label="t('analysis.changePlayer')" :title="who ? who.name + ' ' + whoNote : side" class="bg-panel text-strong max-w-36 min-w-0 truncate">
              <option :value="null">{{ t('analysis.team') }}</option>
              <option v-for="w in list" :key="w.id" :value="w.id">{{ w.name }}</option>
              <option v-if="who && !list.includes(who)" :value="who.id">{{ who.name }}</option>
            </select>
            <button v-if="who" type="button" class="btn-ghost" shrink-0 px-1 :aria-label="t('analysis.clearTeam')" :title="t('analysis.clearTeam')" @click="whoId = null">×</button>
            <span v-if="range && tab !== 'trend'" class="hint" whitespace-nowrap>{{ rangeText }}</span>
          </div>
        </header>
        <PersonalOnlyNote v-if="meter.view?.personalOnly" />
        <div ref="pane" flex flex-col min-w-0 min-h-0 flex-1>
          <TabsContent value="trend" flex flex-col min-h-0 flex-1>
            <StatTiles v-if="numbers" :stats="numbers" :lines="lines" :one="!!who" :team="side" />
            <div flex flex-col flex-1 min-h-0 class="@container">
              <div class="card-head" justify-start shrink-0 overflow-x-auto>
                <h2 class="card-title">{{ t('analysis.dpsTrend') }}</h2>
                <span class="hint @max-lg:hidden">{{ t('analysis.secondsAverage', { n: prefs.smoothSecs }) }}</span>
                <!-- The legend gives way to the span's button on a phone, so the row stays one line. -->
                <span flex items-center gap-1 whitespace-nowrap class="hint" :class="{ '@max-lg:hidden': range }"><i size-2.5 rounded-xs bg-bad opacity-40></i>{{ who ? t('analysis.idle') : t('analysis.teamIdle') }}</span>
                <span v-if="compare.length" class="hint" whitespace-nowrap :class="{ '@max-lg:hidden': range }">{{ t('analysis.comparing', { n: compare.length }) }}</span>
                <span v-else-if="!who && fight.actors.length > TEAM_LINES" class="hint @max-lg:hidden" whitespace-nowrap>{{ t('analysis.top', { n: TEAM_LINES }) }}</span>
                <span v-if="(who || compare.length) && fight.count > 1" flex items-center gap-1 whitespace-nowrap class="hint @max-lg:hidden"><i w-3 border-t-2 border-dashed border-muted></i>{{ t('analysis.teamAverage') }}</span>
                <span class="hint" flex-1 min-w-0 overflow-x-auto whitespace-nowrap :title="trendHealth">{{ trendHealth }}</span>
                <button v-if="compare.length" type="button" class="btn" py-0.5 text-xs whitespace-nowrap @click="compareIds = []">{{ t('analysis.clearComparison') }}</button>
                <button v-if="view || trendY" type="button" class="btn" py-0.5 text-xs whitespace-nowrap @click="unzoom">{{ t('analysis.resetZoom') }}</button>
                <button v-if="range" type="button" class="btn" py-0.5 text-xs whitespace-nowrap @click="range = null">{{ rangeText }}{{ t('common.space') }}{{ t('analysis.clearRange') }}</button>
                <span v-else-if="!trendHealth && !compare.length && !view && !trendY" class="hint @max-lg:hidden">{{ t('analysis.chartHint') }}</span>
              </div>
              <p v-if="leftOut.breaks" class="hint" px-3 data-left-out>{{ t('chart.breaksLeftOut', { n: fmt(leftOut.breaks) }) }}</p>
              <TrendChart
                flex-1
                :fight="fight"
                :who="who"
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
              :range="range"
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
        <div class="card-head" shrink-0>
          <h2 class="card-title">{{ t('meter.damageRanking') }}</h2>
          <span class="hint" truncate>{{ t('analysis.rosterHint') }}</span>
        </div>
        <div data-ranking overflow-auto min-h-0 flex-1>
          <RosterTable v-model:focus="whoId" v-model:compare="compareIds" :fight="fight" :list="list" :side="side" :span="span" :secs="spanSecs(fight, span)" />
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
