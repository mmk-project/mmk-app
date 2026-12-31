import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { Fixture } from '@/dev/fixture'
import { api } from '@/lib/backend'
import { folded } from '@/lib/analysis'
import { useFightDetail, useFightHits, useMeterStore } from '@/stores/meter'
import { biggest, conversionMap, conversionsOf, effectsAt, hitsAt, stacksAt } from '@/lib/hits'
import type { Config, ActorView, HitLog, HitView, TimelineDetail } from '@/types'

let seq = 0
const hit = (t: number, amount: number, skill = 1): HitView => ({ t, seq: (seq += 10), src: 1, dst: 9, skill, amount, crit: false, tags: [], absorbed: 0, calc: null })
const early = [hit(1, 10), hit(6, 20), hit(9.5, 30)]
// At 10 s: the stacks reach 25 just before it (seq 35), and it sets them off (the span ends at seq 41).
const big = { ...hit(10, 900, 7), seq: 40 }
const log: HitLog = {
  hits: [...early, big, { ...hit(11, 40), seq: 50 }],
  effects: [
    { entity: 9, caster: 1, key: 50, from: 2, to: 10, fromSeq: 12, toSeq: 41, before: false, stacks: [[2, 1, 12], [9.5, 24, 31], [10, 25, 35]] },
    // Another's, of the same name: one row, ours first.
    { entity: 9, caster: 2, key: 51, from: 3, to: null, fromSeq: 15, toSeq: null, before: false, stacks: [[3, 3, 15]] },
    // Put on by the hit itself (after it): not there yet.
    { entity: 9, caster: 1, key: 52, from: 10, to: null, fromSeq: 42, toSeq: null, before: false, stacks: [[10, 1, 42]] },
    { entity: 9, caster: 2, key: 60, from: 0, to: 3, fromSeq: 1, toSeq: 16, before: false, stacks: [[0, 1, 1]] },
    { entity: 9, caster: 2, key: 61, from: 0, to: null, fromSeq: 1, toSeq: null, before: false, stacks: [[0, 1, 1]] },
    { entity: 1, caster: 1, key: 70, from: 8, to: null, fromSeq: 25, toSeq: null, before: false, stacks: [[8, 1, 25]] },
  ],
  hasEffects: true,
  hitsLeftOut: 0,
  effectsLeftOut: 0,
  crit: null,
}
const names: Record<number, string> = { 50: '計數', 51: '計數', 52: '新的', 60: '舊的', 61: '內部', 70: '效果甲' }
const nameOf = (k: number) => names[k] ?? String(k)

describe('hit causes', () => {
  it('uses the target id at the playback cursor across two handovers', () => {
    const ended: HitLog = { ...log, hits: [hit(1, 10), hit(8, 40)], idChanges: [[5, 7, 8], [7, 8, 9]] }
    expect(hitsAt(ended, 3).hits.map((h) => h.dst)).toEqual([7])
    expect(hitsAt(ended, 5).hits.map((h) => h.dst)).toEqual([8])
    expect(hitsAt(ended, 8).hits.map((h) => h.dst)).toEqual([9, 9])
    expect(hitsAt(ended, 3).hits.map((h) => h.dst)).toEqual([7])
  })

  it('reads the stacks just before an event', () => {
    const e = log.effects[0]!
    expect([stacksAt(e, 13), stacksAt(e, 35), stacksAt(e, 36), stacksAt(e, 1)]).toEqual([1, 24, 25, 1])
  })

  it('lists what was on the target before the hit, one row a name, ours first', () => {
    // 61 is one whose icon the game hides: listed all the same (that flag is about the icon only).
    expect(effectsAt(log, 9, big, new Set([1]), nameOf)).toEqual([
      { key: 50, name: '計數', stacks: 25, count: 2, mine: true, on: 8, endedBy: true },
      { key: 61, name: '內部', stacks: 1, count: 1, mine: false, on: 10, endedBy: false },
    ])
    expect(effectsAt(log, 1, big, new Set([1]), nameOf)).toEqual([{ key: 70, name: '效果甲', stacks: 1, count: 1, mine: true, on: 2, endedBy: false }])
  })

  it('counts what was on before the fight for its first hit (both at place 0)', () => {
    const first: HitView = { ...hit(0, 5), seq: 0 }
    const l: HitLog = { hits: [first], effects: [{ entity: 9, caster: 1, key: 70, from: -3, to: null, fromSeq: 0, toSeq: null, before: true, stacks: [[-3, 2, 0]] }], hasEffects: true, crit: null, hitsLeftOut: 0, effectsLeftOut: 0 }
    expect(effectsAt(l, 9, first, new Set([1]), nameOf)).toEqual([{ key: 70, name: '效果甲', stacks: 2, count: 1, mine: true, on: 3, endedBy: false }])
    expect(effectsAt({ ...l, effects: [{ ...l.effects[0]!, before: false }] }, 9, first, new Set([1]), nameOf)).toEqual([])
  })

  it('finds the biggest hit', () => {
    expect(biggest(log.hits)).toBe(big)
    expect(biggest([])).toBeNull()
  })
})

describe('stacks used up', () => {
  // Hits on target 9 (seq): each raises the stacks just after it; the big one at 20 s finds them dropped by 25.
  const h = (seq: number, t: number, skill: number, amount = 10): HitView => ({ t, seq, src: 1, dst: 9, skill, amount, crit: false, tags: [], absorbed: 0, calc: null })
  const a = h(10, 1, 1),
    b = h(20, 2, 2),
    c = h(30, 3, 1),
    boom = h(42, 4, 9, 999),
    after = h(60, 9, 1)
  const log: HitLog = {
    hits: [a, b, c, boom, after],
    effects: [
      // a +1, b +8, c +20 → 29; dropped by 25 at seq 41, just before the boom.
      { entity: 9, caster: 1, key: 5, from: 1, to: null, fromSeq: 11, toSeq: null, before: false, stacks: [[1, 1, 11], [2, 9, 21], [3, 29, 31], [4, 4, 41]] },
      // Someone else's: not ours to count.
      { entity: 9, caster: 2, key: 6, from: 1, to: null, fromSeq: 12, toSeq: null, before: false, stacks: [[1, 3, 12], [4, 1, 40]] },
    ],
    hasEffects: true,
    hitsLeftOut: 0,
    effectsLeftOut: 0,
    crit: null,
  }
  const mine = new Set([1])

  it('puts the stacks used up down to the hits that put them on, oldest first', () => {
    expect(conversionsOf(log, boom, mine)).toEqual([{ key: 5, stacks: 25, from: [{ hit: a, stacks: 1 }, { hit: b, stacks: 8 }, { hit: c, stacks: 16 }] }])
    expect(conversionsOf(log, after, mine)).toEqual([])
    const m = conversionMap(log, mine)
    expect(m.into.get(c.seq)).toEqual([{ hit: boom, key: 5, stacks: 16 }])
  })

  it('takes an effect gone altogether only on a target that lived on', () => {
    const gone: HitLog = { ...log, effects: [{ ...log.effects[0]!, stacks: [[1, 1, 11], [2, 9, 21], [3, 25, 31]], to: 4, toSeq: 41 }] }
    expect(conversionsOf(gone, boom, mine)[0]?.stacks).toBe(25)
    expect(conversionsOf({ ...gone, hits: [a, b, c, boom] }, boom, mine)).toEqual([])
  })
})

it('does not reveal a delayed hit or its corrected skill before delivery', () => {
  const delayed = { ...hit(9, 100, 6), visibleAt: 10, correctedAt: 11 }
  const done = { ...log, hits: [delayed] }
  expect(hitsAt(done, 9.5).hits).toHaveLength(0)
  expect(hitsAt(done, 10).hits[0]).toMatchObject({ t: 9, skill: 0 })
  expect(hitsAt(done, 11).hits[0]).toMatchObject({ t: 9, skill: 6 })
  expect(hitsAt(done, 3).hits).toHaveLength(0)
})

vi.mock('@/lib/backend', () => ({ api: { fight: vi.fn(), fightDetail: vi.fn(), replayView: vi.fn(), replayDetail: vi.fn(), fightHits: vi.fn() } }))
const chartSettings = shallowRef<Pick<Config, 'updateRate'> | null>(null)
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ status: {displayHz:144}, get config() { return chartSettings.value } }) }))
vi.mock('@/stores/prefs', () => ({ usePrefsStore: () => ({ selfNames: [], foldPets: true, smoothFrames: 2 }) }))
vi.mock('@/lib/theme', () => ({ theme: () => ({ series: [], other: '#222222', self: '#111111' }), mix: () => '#333333' }))

describe('combat data for a saved fight', () => {
  const fixture: Fixture = JSON.parse(readFileSync('tests/e2e/fixtures/102.json', 'utf8'))
  const first = fixture.frames[0]!
  const last = fixture.frames.at(-1)!
  function setup() {
    setActivePinia(createPinia())
    vi.mocked(api.replayView).mockReset().mockResolvedValue(last)
    // The real host sends exact bounds including for a whole fight. The last recorded
    // frame can precede the final hit, while the detail contains the entire recording.
    const duration = fixture.summary.duration
    vi.mocked(api.replayDetail).mockReset().mockResolvedValue({
      ...fixture.detail,
      selection: { from: 0, to: duration, duration, best: null, byActor: [] },
    })
    const meter = useMeterStore()
    meter.show(102)
    return meter
  }
  it('shares the paused frame across store lookups and clears it when switching fights', async () => {
    const meter = setup()
    await nextTick()
    meter.setSpeed(8)
    vi.mocked(api.replayView).mockResolvedValueOnce(first)
    meter.togglePlay()
    meter.togglePlay()
    await nextTick()
    expect(useMeterStore().replay).toMatchObject({ speed: 8, at: 0, playing: false })
    expect(meter.view).toBe(first.view)
    meter.show(123)
    expect(meter.view).toBeNull()
    meter.follow()
    await nextTick()
    expect(meter.view).toBeNull()
  })
  it('keeps full chart data while applying only the latest exact selection', async () => {
    setup()
    const scope = effectScope()
    try {
      const { chart, fight, range, applied, combat } = scope.run(() => useFightDetail())!
      await vi.waitFor(() => expect(chart.value).toBeTruthy())
      const original = Array.from(chart.value!.team)
      expect(original.reduce((a, b) => a + b, 0)).toBe(fixture.summary.total)
      const stale = Promise.withResolvers<typeof fixture.detail>()
      vi.mocked(api.replayDetail).mockReturnValueOnce(stale.promise)
      range.value = [0, 2]
      await nextTick()
      const selection = { from: 1.25, to: 2.5, duration: last.view.duration, best: null, byActor: [],
        actors: fixture.detail.actors.map(a => ({ id: a.id, skills: [] })) }
      vi.mocked(api.replayDetail).mockResolvedValueOnce({ ...fixture.detail, selection })
      range.value = [1.25, 2.5]
      await vi.waitFor(() => expect(applied.value).toEqual([1.25, 2.5]))
      stale.resolve(fixture.detail)
      await nextTick()
      expect(fight.value!.team.every(n => n === 0)).toBe(true)
      expect(combat.value?.fight).toBe(fight.value)
      expect(combat.value?.chart).toBe(chart.value)
      expect(combat.value?.smoothFrames).toBe(2)
      expect(combat.value?.historic).toBe(true)
      expect(combat.value?.target).toBeNull()
      expect(Array.from(chart.value!.team)).toEqual(original)
    } finally {
      scope.stop()
    }
  })
  it('discards pending detail on a fight switch and after leaving the page', async () => {
    const meter = setup()
    const scope = effectScope()
    const stale = Promise.withResolvers<typeof fixture.detail>()
    vi.mocked(api.replayDetail).mockReturnValueOnce(stale.promise)
    const { chart, fight, range } = scope.run(() => useFightDetail())!
    await vi.waitFor(() => expect(api.replayDetail).toHaveBeenCalledOnce())
    const next = { ...first, view: { ...first.view, id: 123 } }
    const delayed = Promise.withResolvers<typeof fixture.detail>()
    vi.mocked(api.replayView).mockResolvedValueOnce(next)
    vi.mocked(api.replayDetail).mockReturnValueOnce(delayed.promise)
    meter.show(123)
    await vi.waitFor(() => expect(api.replayDetail).toHaveBeenLastCalledWith(123, next.at, null))
    stale.resolve(fixture.detail)
    await nextTick()
    expect(fight.value).toBeNull()
    expect(range.value).toBeNull()
    scope.stop()
    delayed.resolve(fixture.detail)
    await nextTick()
    expect(chart.value).toBeNull()
  })
  it('never mixes target data with a saved fight or accepts an old stream after a refresh', async () => {
    const meter = setup()
    const target = {
      id: 11, instance: '9', name: 'Live', npc: null, current: '123', maximum: '450',
      effects: [{ key: 17, instance: '2', timer: null }],
    }
    const live = { ...last.view, target, stream: 1, targetEffects: { '2': { mine: false, stacks: 1 } } }
    meter.live = live
    const scope = effectScope()
    try {
      vi.mocked(api.fightDetail).mockResolvedValue(fixture.detail)
      const { combat, target: shown } = scope.run(() => useFightDetail())!
      await vi.waitFor(() => expect(combat.value?.historic).toBe(true))
      expect(combat.value?.target).toBeNull()
      meter.follow()
      await vi.waitFor(() => expect(combat.value?.historic).toBe(false))
      expect(shown.value).toMatchObject({
        id: 11, instance: '9', name: 'Live', current: '123', effects: [{ instance: '2', left: null }],
      })
      const stale = Promise.withResolvers<typeof live>()
      vi.mocked(api.fight).mockReturnValueOnce(stale.promise)
      const refresh = meter.refresh()
      const restarted = { ...live, target: undefined, stream: 2 }
      meter.live = restarted
      stale.resolve(live)
      await refresh
      expect(shown.value).toBeNull()
      meter.live = { ...live, hits: 0, actors: [] }
      expect(shown.value?.name).toBe('Live')
    } finally {
      scope.stop()
    }
  })
  it('matches live ownership and stacks by exact effect instance on whole frames and tails', () => {
    const meter = setup()
    meter.follow()
    vi.mocked(api.fightDetail).mockResolvedValue(fixture.detail)
    const scope = effectScope()
    try {
      const { target: shown } = scope.run(() => useFightDetail())!
      const id = '18446744073709551614'
      const target = {
        id: 9, instance: '1', name: 'Live', npc: null, current: '123', maximum: '450',
        effects: [{ key: 17, instance: id, timer: null }, { key: 17, instance: '2', timer: null }],
      }
      const frame = {
        ...last.view, stream: 42, seq: 1, target,
        targetEffects: { '2': { mine: false, stacks: 1 }, [id]: { mine: true, stacks: 3 } },
      }
      meter.live = meter.join(frame)
      expect(shown.value?.effects).toMatchObject([
        { instance: id, mine: true, stacks: 3 }, { instance: '2', mine: false, stacks: 1 },
      ])
      const tail = {
        ...frame, seq: 2, tailFrom: 0,
        wholeActors: frame.actors.filter(a => !a.timeline.length).map(a => a.id),
        target: { ...target, effects: [target.effects[0]!] },
        targetEffects: { [id]: { mine: true, stacks: 25 } },
      }
      meter.live = meter.join(tail)
      expect(shown.value?.effects).toMatchObject([{ instance: id, mine: true, stacks: 25 }])
      meter.live = meter.join(frame)
      expect(shown.value?.effects).toMatchObject([{ instance: id, mine: true, stacks: 25 }])
      meter.live = meter.join({ ...last.view, stream: 42, seq: 3 })
      expect(shown.value).toBeNull()
    } finally {
      scope.stop()
    }
  })
  it('uses host frames for live detail without polling or overwriting FIFO damage', async () => {
    vi.stubGlobal('window',globalThis)
    const scope = effectScope()
    const fetch = vi.mocked(api.fightDetail).mockReset().mockResolvedValue(fixture.detail)
    try {
      const meter = setup()
      meter.follow()
      chartSettings.value = { updateRate: 'unlimited' }
      const publish = (n: number) => meter.setLive({ ...last.view, frameTime: n / 100, hits: n })
      publish(1)
      scope.run(() => useFightDetail())
      await nextTick()
      expect(meter.hz).toBe(0)
      expect(fetch).toHaveBeenCalledOnce()
      const busy = Promise.withResolvers<TimelineDetail>()
      fetch.mockReturnValueOnce(busy.promise)
      publish(2)
      await nextTick()
      publish(3)
      publish(4)
      await nextTick()
      expect(meter.frames.times).toHaveLength(4)
      expect(fetch).toHaveBeenCalledTimes(2)
      busy.resolve(fixture.detail)
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
      chartSettings.value = { updateRate: 'display' }
      expect(meter.hz).toBe(144)
      chartSettings.value = { updateRate: '60' }
      expect(meter.hz).toBe(60)
      scope.stop()
      publish(5)
      await nextTick()
      expect(fetch).toHaveBeenCalledTimes(3)
    } finally {
      useMeterStore().resetAccount()
      vi.unstubAllGlobals()
      chartSettings.value = null
      scope.stop()
      fetch.mockReset()
    }
  })
  it('counts down live effects from the deadline without new data and stops on disposal', () => {
    vi.useFakeTimers()
    const scope = effectScope()
    try {
      const meter = setup()
      meter.follow()
      const expires = Date.now() / 1000 + 4.5
      const target = {
        id: 11, instance: '9', name: 'Live', npc: null, current: '123', maximum: '450',
        effects: [
          { key: 17, instance: '2', timer: { duration: 10, expires } },
          { key: 18, instance: '3', timer: null },
        ],
      }
      const targetEffects = { '2': { mine: true, stacks: 2 }, '3': { mine: false, stacks: 1 } }
      meter.live = meter.join({ ...last.view, stream: 42, target, targetEffects })
      vi.mocked(api.fightDetail).mockResolvedValue(fixture.detail)
      const before = vi.getTimerCount()
      const { target: shown } = scope.run(() => useFightDetail())!
      const remaining = () => shown.value?.effects.map(e => [e.left, e.remainingRatio])
      expect(remaining()).toEqual([[5, 0.45], [null, 0]])
      vi.advanceTimersByTime(2000)
      expect(remaining()).toEqual([[3, 0.25], [null, 0]])
      expect(shown.value?.instance).toBe('42:9')
      meter.live = meter.join({ ...last.view, stream: 42, targetEffects, target: { ...target, current: '120' } })
      expect(remaining()).toEqual([[3, 0.25], [null, 0]])
      const effects = [{ ...target.effects[0]!, timer: { duration: 5, expires } }, target.effects[1]!]
      meter.live = meter.join({ ...last.view, stream: 42, targetEffects, target: { ...target, effects } })
      expect(remaining()).toEqual([[3, 0.5], [null, 0]])
      vi.advanceTimersByTime(4000)
      expect(remaining()).toEqual([[0, 0], [null, 0]])
      scope.stop()
      expect(vi.getTimerCount()).toBe(before)
    } finally {
      scope.stop()
      vi.useRealTimers()
    }
  })
  it('drops a pending detail immediately on a seek before the next frame resolves', async () => {
    const meter = setup()
    const scope = effectScope()
    try {
      const stale = Promise.withResolvers<typeof fixture.detail>()
      const next = Promise.withResolvers<typeof first>()
      vi.mocked(api.replayDetail).mockReturnValueOnce(stale.promise)
      const { chart, at } = scope.run(() => useFightDetail())!
      await vi.waitFor(() => expect(api.replayDetail).toHaveBeenCalledOnce())
      vi.mocked(api.replayView).mockReturnValueOnce(next.promise)
      meter.seek(0)
      stale.resolve(fixture.detail)
      await nextTick()
      expect(chart.value).toBeNull()
      next.resolve(first)
      await vi.waitFor(() => expect(at.value).toBe(0))
      expect(api.replayDetail).toHaveBeenLastCalledWith(102, 0, null)
    } finally {
      scope.stop()
    }
  })
  it('sends exact actor ids when refreshing detail and inspecting an owner with a pet', async () => {
    const meter = setup()
    meter.follow()
    const owner = '1000000000000000004', pet = '1000000000000000005'
    const actors: ActorView[] = [
      { ...last.view.actors[0]!, id: owner, kind: 'player', name: 'Owner', total: 2598106, pet: null },
      { ...last.view.actors[1]!, id: pet, kind: 'pet', name: 'Pet', total: 1748, pet: [3, owner] },
    ]
    const detail: TimelineDetail = {
      step: 1, actorsLeftOut: 0,
      actors: actors.map(a => ({ id: a.id, actor: a, skills: [{ id: 7, total: a.total, points: [[0, a.total, 1, 0]] }] })),
    }
    const scope = effectScope()
    try {
      meter.live = { ...last.view, actors }
      meter.selected = owner
      expect(meter.selectedActor).toMatchObject({ name: 'Owner', total: 2599854 })
      vi.mocked(api.fightDetail).mockResolvedValue(detail)
      const { fight, range } = scope.run(() => useFightDetail())!
      await vi.waitFor(() => expect(fight.value).toBeTruthy())
      range.value = [0, 1]
      await nextTick()
      expect(api.fightDetail).toHaveBeenLastCalledWith(102, 0, [owner, pet], [0, 1])
      vi.mocked(api.fightHits).mockResolvedValueOnce(log)
      const who = shallowRef(folded(fight.value!, true)[0]!)
      scope.run(() => useFightHits(who, shallowRef()))
      expect(api.fightHits).toHaveBeenCalledWith(102, [owner, pet])
    } finally {
      scope.stop()
      vi.mocked(api.fightDetail).mockReset()
      vi.mocked(api.fightHits).mockReset()
    }
  })
  it('queries the owner and summons once and ignores a late reply after selecting the same player again', async () => {
    setup()
    const scope = effectScope()
    try {
      const { fight } = scope.run(() => useFightDetail())!
      await vi.waitFor(() => expect(fight.value).toBeTruthy())
      const owner = folded(fight.value!, true).find(w => w.parts)!
      const who = shallowRef<typeof owner | null>(owner)
      const stale = Promise.withResolvers<HitLog>()
      vi.mocked(api.fightHits).mockReturnValueOnce(stale.promise).mockResolvedValueOnce(log)
      const at = shallowRef(6)
      const { hitLog } = scope.run(() => useFightHits(who, at))!
      expect(api.fightHits).toHaveBeenCalledWith(102, owner.parts!.map(w => w.id))
      who.value = null
      await nextTick()
      who.value = owner
      await vi.waitFor(() => expect(hitLog.value?.hits).toHaveLength(2))
      stale.resolve({ ...log, hits: [] })
      await nextTick()
      at.value = 1
      expect(hitLog.value?.hits).toEqual([early[0]])
      expect(api.fightHits).toHaveBeenCalledTimes(2)
    } finally {
      scope.stop()
    }
  })
})
