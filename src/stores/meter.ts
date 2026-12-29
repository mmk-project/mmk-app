// Fights: the live meter, the history list and which fight is on screen.
// Meter payloads are large and replaced wholesale, so they live in shallowRefs.
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { CombatFrames, updateHz } from '@/lib/combatFrames'
import { useAppStore } from '@/stores/app'
import { buildFight, type Who } from '@/lib/analysis'
import { useEffectCountdown, type HitArt, type TargetSnapshotView } from '@/components/combat'
import { detailActors, detailFrom, detailStamp, joinDetail } from '@/lib/detail'
import { hitsAt } from '@/lib/hits'
import { own } from '@/lib/i18n'
import { report } from '@/lib/report'
import { useNamesStore } from '@/stores/names'
import { api } from '@/lib/backend'
import { actorColors } from '@/lib/colors'
import { liveParty } from '@/lib/party'
import { useReplayClock } from '@/lib/replayClock'
import { Receiver, type Tail } from '@/lib/tail'
import { theme } from '@/lib/theme'
import { usePrefsStore } from '@/stores/prefs'
import type { CombatantId, ActorView, FightSummary, HitLog, MeterView, Msg, TimelineDetail } from '@/types'

type LiveMeter = MeterView & Pick<Tail, 'targetEffects' | 'frameTime'>

export const useMeterStore = defineStore('meter', () => {
  const prefs = usePrefsStore()
  const live = shallowRef<LiveMeter | null>(null)
  const snapshot = shallowRef<MeterView | null>(null)
  /** null = follow live */
  const viewingId = ref<number | null>(null)
  const history = shallowRef<FightSummary[]>([])
  const selected = ref<CombatantId | null>(null)

  const view = computed(() => (viewingId.value === null ? live.value : snapshot.value))
  const app = useAppStore()
  const hz = computed(() => updateHz(app.config?.updateRate, app.status.displayHz))
  const detailEveryMs = computed(() => hz.value ? 1000 / hz.value : 0)
  const frames = shallowRef(new CombatFrames())
  const party = computed(() => liveParty(view.value, prefs.foldPets, prefs.showPets))
  const actors = computed(() => party.value.rows)
  const listed = computed(() => party.value.count)

  const selfSet = computed(() => new Set(prefs.selfNames))
  const isSelf = (a: ActorView) => a.kind === 'self' || (!!a.name && selfSet.value.has(a.name))
  /** Our own character in the view shown. */
  const me = computed(() => {
    const a = party.value.groups
    return a.find((x) => x.kind === 'self') ?? a.find(isSelf) ?? null
  })

  const colors = computed(() => actorColors(actors.value, isSelf, theme()))
  const colorOf = (a: ActorView) => colors.value.get(a.id) ?? theme().other

  const current = computed(() => history.value.find((h) => h.current) ?? null)

  const selectedActor = computed(() => {
    // null: everyone (the detail panel shows the whole party).
    return selected.value === null ? null : actors.value.find((a) => a.id === selected.value) || null
  })

  /** A saved fight this viewer is playing again, on a clock of its own (lib/replayClock.ts). */
  const frameAt = ref<number>()
  const clock = useReplayClock(api.replayView, (v, at) => {
    snapshot.value = v
    frameAt.value = at
  }, () => { frameAt.value = undefined }, detailEveryMs)
  const replay = clock.replay
  let speed = 1
  function setSpeed(s: number) {
    speed = s
    clock.setSpeed(s)
  }
  function follow() {
    clock.end()
    viewingId.value = null
    snapshot.value = null
    frameAt.value = undefined
  }

  /** Show a saved fight as it ends, with the controls to play it again (from its start) in this window alone;
   * the live one is followed. The speed last picked carries over. */
  function show(id: number) {
    if (current.value?.id === id) return follow()
    if (replay.value?.id === id) return
    viewingId.value = id
    snapshot.value = null
    frameAt.value = undefined
    clock.open(id, speed)
  }

  // The live entry of the history list is kept current locally, at most 2×/s.
  let historyTimer = 0
  let pendingEntry: FightSummary | null = null
  function upsertCurrent(v: MeterView) {
    const top = v.actors[0]
    pendingEntry = { id: v.id, start: v.start, duration: v.duration, total: v.total, hits: v.hits, actors: v.actorCount, zone: v.zone, topActor: top?.id ?? null, topName: top?.name ?? null, player: v.actors.find((a) => a.kind === 'self')?.name ?? null, current: true }
    if (historyTimer) return
    historyTimer = window.setTimeout(() => {
      historyTimer = 0
      const e = pendingEntry!
      const list = history.value.slice()
      const i = list.findIndex((h) => h.id === e.id)
      if (i >= 0) list[i] = e
      else {
        for (let k = 0; k < list.length; k++) if (list[k]!.current) list[k] = { ...list[k]!, current: false }
        list.push(e)
      }
      history.value = list
    }, 500)
  }

  /** Live updates joined onto the ones before them. */
  let receiver = new Receiver()
  function resetAccount() {
    clearTimeout(historyTimer)
    historyTimer = 0
    pendingEntry = null
    receiver = new Receiver()
    frames.value = new CombatFrames()
    follow()
    live.value = null
    history.value = []
    selected.value = null
  }

  /** A live update (whole, or the end of its timelines) joined onto the ones before it; null when it
   * cannot be, and the whole fight has to be fetched. */
  function join(t: Tail): LiveMeter | null {
    const v = receiver.take(t)
    if (!v?.target) return v
    // Instance IDs can repeat after a restart. Scope only the displayed copy to the stream.
    return { ...v, target: { ...v.target, instance: `${v.stream}:${v.target.instance}` } }
  }
  /** Show a live view (one `join` returned). */
  function setLive(v: LiveMeter) {
    if (fightIdentity(live.value) !== fightIdentity(v) || !v.hits) frames.value = new CombatFrames()
    if (v.hits && v.frameTime != null) frames.value.push(v, v.frameTime)
    live.value = v
    if (v.hits) upsertCurrent(v)
  }

  /** Fetch what is on screen again (e.g. after the chart resolution changed). */
  async function refresh() {
    if (replay.value) return clock.frame()
    const shown = live.value
    if (!shown) return
    const v = await api.fight(shown.id)
    if (!v || viewingId.value !== null || fightIdentity(shown) !== fightIdentity(live.value)) return
    const j = join(v)
    if (j) setLive(j)
  }

  return { resetAccount, live, view, frames, hz, actors, listed, colorOf, me, viewingId, history, current, selected, isSelf, selectedActor, follow, show, join, setLive, refresh, replay, frameAt, togglePlay: clock.togglePlay, setSpeed, seek: clock.seek }
})

function fightIdentity(view: MeterView | null) {
  return view ? [view.id, view.start, (view as Partial<Tail>).stream].join(':') : ''
}

/** One detail subscription for the mounted combat page. The replay clock stays in Pinia. */
export function useFightDetail() {
  const meter = useMeterStore()
  const names = useNamesStore()
  const prefs = usePrefsStore()
  const detail = shallowRef<TimelineDetail | null>(null)
  const snapshot = shallowRef<{ view: MeterView; at?: number } | null>(null)
  const range = ref<[number, number] | null>(null)
  let loaded = ''
  let pending = false
  let generation = 0
  let loading = false
  /** Fetch the detail of the fight in view; with `more`, only what the live fight added since (lib/detail.ts),
   * and the whole of it again when that does not join onto what was fetched before. */
  async function load(more = false) {
    const v = meter.view
    if (!v || (meter.replay && meter.frameAt == null)) return
    if (loading) {
      pending = true
      return
    }
    pending = false
    const request = generation
    const at = meter.frameAt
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
      if (generation === request && fightIdentity(meter.view) === fightIdentity(v)) {
        snapshot.value = { view: v, at }
        detail.value = d
        loaded = stamp
      }
    } catch (error) {
      if (generation === request) report('fight detail', { show: true })(error)
    } finally {
      if (generation === request) {
        loading = false
        // The next incremental read includes every hit since the previous one.
        // FIFO chart samples are recorded synchronously, independent of this I/O.
        if (pending) void load(true)
      }
    }
  }
  function resetDetail() {
    pending = false
    generation++
    loading = false
    loaded = ''
    detail.value = null
    snapshot.value = null
    void load()
  }
  const identity = computed(() => fightIdentity(meter.view))
  watch(identity, () => (range.value = null))
  watch([identity, () => meter.view?.step, () => meter.replay?.id], resetDetail, { immediate: true })
  onScopeDispose(() => { generation++ })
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
  watch(() => meter.frameAt, (at, before) => {
    // A seek invalidates any outstanding response before the new frame arrives.
    if (at == null) {
      if (meter.replay) refreshDetail()
    } else if (before == null) {
      if (!loading) void load()
    } else if (at < before || !meter.replay?.playing) refreshDetail()
    else void load(true)
  })
  // Native delivery already applies the selected rate. A second polling clock
  // can miss a frame or fetch the same one twice.
  watch(() => meter.live, () => {
    if (meter.viewingId === null) void load(true)
  })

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
  /** Applied bounds and the statistics arrive in one response, including after a seek. */
  const applied = computed<[number, number] | null>(() => {
    const s = detail.value?.selection
    return s ? (s.actors ? [s.from, s.to] : null) : range.value
  })
  const at = computed(() => snapshot.value?.at)
  const art: HitArt = {
    job: job => names.jobIcon({ job }),
    skill: ids => ids.map(names.skillIcon).find(Boolean),
    slot: ids => ids.map(names.skillSlot).find(Boolean),
    monster: names.monsterName,
    skillName: names.skillName,
    buffName: names.buffName,
    buff: names.effectIcon,
  }
  const liveTarget = computed(() => meter.viewingId === null ? meter.live?.target : null)
  const remaining = useEffectCountdown(() => !!liveTarget.value?.effects.some(e => e.timer))
  const target = computed<TargetSnapshotView | null>(() => {
    const current = liveTarget.value
    if (!current) return null
    return {
      id: current.id,
      instance: current.instance,
      name: current.name || names.targetName(current.id, current.npc),
      current: current.current,
      maximum: current.maximum,
      effects: current.effects.flatMap(e => {
        // Never reuse facts from another frame, or infer the caster from the effect key.
        const info = meter.live?.targetEffects?.[e.instance]
        if (!info) return []
        return [{
          instance: e.instance,
          mine: info.mine,
          stacks: info.stacks,
          name: names.buffName(e.key),
          image: names.effectIcon(e.key),
          negative: names.debuffs.has(e.key),
          left: remaining(e.timer?.expires),
        }]
      }),
    }
  })
  const combat = computed(() => chart.value && fight.value && ({
    chart: chart.value,
    fight: fight.value,
    applied: applied.value,
    art,
    smoothFrames: prefs.smoothFrames,
    hz: meter.hz,
    feed: meter.viewingId === null ? meter.frames : undefined,
    frameStamp: meter.viewingId === null ? meter.live?.frameTime : undefined,
    foldPets: prefs.foldPets,
    personal: prefs.personal,
    historic: meter.viewingId !== null,
    target: target.value,
  }))
  return { detail, range, applied, chart, fight, at, combat, target }
}

export function useFightHits(who: Readonly<Ref<Who | null>>, at: Readonly<Ref<number | undefined>>) {
  const meter = useMeterStore()
  /** Hits one by one of the player in view (with their pets), from the fight's record (saved fights only: the
   * backend says so for others). */
  const savedHits = shallowRef<HitLog | null>(null)
  const hitLog = computed(() => {
    const log = savedHits.value
    // A seek moves the playback clock before its detail arrives.
    return log && at.value != null ? hitsAt(log, at.value) : log
  })
  const hitNote = ref<Msg | ''>('')
  const ids = computed(() => who.value && (who.value.parts ?? [who.value]).map(p => p.id))
  watch(
    () => ids.value && meter.view ? fightIdentity(meter.view) + ':' + ids.value.join(',') : '',
    async (key, _, cleanup) => {
      let current = true
      cleanup(() => { current = false })
      savedHits.value = null
      hitNote.value = ''
      if (!key || !meter.view || !ids.value) return
      hitNote.value = own('common.loading')
      try {
        const log = await api.fightHits(meter.view.id, ids.value)
        if (!current) return
        savedHits.value = log
        hitNote.value = log.hits.length ? '' : own('analysis.noHitData')
      } catch (e) {
        // What the backend said (the app's call and a web page's both throw it).
        if (current) hitNote.value = e instanceof Error ? e.message : (e as Msg)
      }
    },
    { immediate: true },
  )
  return { hitLog, hitNote }
}
