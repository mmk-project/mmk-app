import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '@/types'
import type { OverlayFrame } from '@/types'
import { PANELS, anchorAxis, restoreAxis, clipRect, fitPanel, cornerAt, frameOf, isOn, showsNow, zoomOf } from '../stage'

const frame = (f: Partial<OverlayFrame>): OverlayFrame => ({ ...DEFAULT_CONFIG.overlay.notice, ...f })

describe('a panel over the game', () => {
  it('is as big as its scale, and grows and shrinks with the drawing area against when it was placed', () => {
    for (const scale of [10, 15, 300]) expect(zoomOf(frame({ scale }), 900)).toBe(scale / 100)
    expect(zoomOf(frame({ scale: 120 }), 900)).toBeCloseTo(1.2)
    expect(zoomOf(frame({ scale: 120, refH: 900 }), 900)).toBeCloseTo(1.2)
    expect(zoomOf(frame({ scale: 120, refH: 900 }), 450)).toBeCloseTo(0.6)
    expect(zoomOf(frame({ scale: 120, refH: 900 }), 1800)).toBeCloseTo(2.4)
    expect(zoomOf(frame({ scale: 10, refH: 900 }), 450)).toBe(0.1)
    // A tiny or huge drawing area does not make it unreadable or wild.
    expect(zoomOf(frame({ scale: 100, refH: 900 }), 10)).toBe(0.3)
    expect(zoomOf(frame({ scale: 100, refH: 900 }), 9000)).toBe(4)
  })

  it('starts in its corner', () => {
    const stage = { w: 1600, h: 900 }
    const size = { w: 200, h: 100 }
    expect(cornerAt('topRight', stage, size)).toEqual({ x: 1384, y: 16 })
    expect(cornerAt('right', stage, size)).toEqual({ x: 1384, y: 150 })
    expect(cornerAt('left', stage, size)).toEqual({ x: 16, y: 400 })
    expect(cornerAt('bottomLeft', stage, size)).toEqual({ x: 16, y: 784 })
  })

  it('bounds13 leaves 20% contiguous drag space plus a full pin on either side and every corner', () => {
    const stage = { w: 1000, h: 600 }
    const content = { w: 254, h: 180 }
    const grip = { left: 0, right: 0, h: 36, drag: 200, pin: 48, gap: 6 }
    for (const x of [-2000, 2000]) for (const y of [-2000, 2000]) {
      const p = fitPanel({ x, y }, stage, content, grip, false)
      expect(p.x).toBe(x < 0 ? -160 : 906)
      expect(p.y).toBe(y < 0 ? -180 : 600)
      expect(p.above).toBe(y > 0)
      const pinLeft = p.x + 206 + p.pinShift
      expect(pinLeft - 6 - Math.max(0, p.x)).toBeGreaterThanOrEqual(40)
      expect(pinLeft + 48).toBeLessThanOrEqual(1000)
      expect(fitPanel(p, stage, content, grip, p.above)).toEqual(p)
    }
    for (const above of [true, false]) {
      expect(fitPanel({ x: 0, y: 200 }, stage, content, grip, above)).toMatchObject({ y: 200, above })
    }
    expect(fitPanel({ x: 0, y: 585 }, stage, content, grip, false)).toMatchObject({ y: 585, above: true })
    expect(fitPanel({ x: 200, y: 0 }, { w: 35, h: 300 }, content, grip, true)).toMatchObject({ x: 0, above: false, hidePin: true })
  })

  it('has its settings: every panel, each its own', () => {
    const c = structuredClone(DEFAULT_CONFIG.overlay)
    c.minimap.on = true
    expect(PANELS.map((p) => p.widget)).toEqual(['notice', 'minimap', 'meter', 'altering'])
    expect(PANELS.map((p) => isOn(c, p.widget))).toEqual([true, true, false, false])
    for (const p of PANELS) {
      const f = frameOf(c, p.widget)
      f.scale = 77
      expect(p.widget === 'notice' ? c.notice.scale : c[p.widget].frame.scale).toBe(77)
    }
    // The notices are for the user wherever they are; the others show the game's view.
    expect(PANELS.filter((p) => !p.needsGame).map((p) => p.widget)).toEqual(['notice'])
  })
})

describe('which panels are shown now', () => {
  const panel = (w: string) => PANELS.find((p) => p.widget === w)!
  const config = (meter: Partial<typeof DEFAULT_CONFIG.overlay.meter>) => ({
    ...DEFAULT_CONFIG.overlay,
    meter: { ...DEFAULT_CONFIG.overlay.meter, on: true, frame: frame({ pinned: true }), ...meter },
  })
  const all = [
    { hasGameWindow: true, front: true, combat: true, untracked: false },
    { hasGameWindow: true, front: true, combat: false, untracked: false },
    { hasGameWindow: true, front: false, combat: true, untracked: false },
    { hasGameWindow: true, front: false, combat: false, untracked: false },
  ]

  it('shows the ranking set to show only in a fight only while the game is in front and a fight is going on', () => {
    const c = config({ combatOnly: true })
    expect(all.map((n) => showsNow(c, panel('meter'), n))).toEqual([true, false, false, false])
  })
  it('shows the ranking not so set whenever the game is in front', () => {
    const c = config({ combatOnly: false })
    expect(all.map((n) => showsNow(c, panel('meter'), n))).toEqual([true, true, false, false])
  })
  it('shows a ranking being placed (not pinned) whatever happens, so it can be placed', () => {
    const c = config({ combatOnly: true, frame: frame({ pinned: false }) })
    expect(all.every((n) => showsNow(c, panel('meter'), n))).toBe(true)
  })
  it('leaves the others alone: the notices always, the minimap by the game being in front only', () => {
    const c = {
      ...config({ combatOnly: true }),
      minimap: { ...DEFAULT_CONFIG.overlay.minimap, on: true, frame: frame({ pinned: true }) },
    }
    expect(all.map((n) => showsNow(c, panel('notice'), n))).toEqual([true, true, true, true])
    expect(all.map((n) => showsNow(c, panel('minimap'), n))).toEqual([true, true, false, false])
  })
  it('hides only the pinned ranking in fields excluded from recording, regardless of damage', () => {
    const now = { hasGameWindow: true, front: true, combat: true, untracked: true }
    const c = config({ combatOnly: false })
    expect(showsNow(c, panel('meter'), now)).toBe(false)
    expect(showsNow(c, panel('meter'), { ...now, untracked: false })).toBe(true)
    c.meter.frame.pinned = false
    expect(showsNow(c, panel('meter'), now)).toBe(true)
    c.altering = { ...c.altering, on: true, frame: frame({ pinned: true }) }
    expect(showsNow(c, panel('altering'), now)).toBe(true)
  })
  it('keeps game panels visible in the background only when opted in and a game window exists', () => {
    const c = config({ combatOnly: true })
    c.minimap = { ...c.minimap, on: true, frame: frame({ pinned: true }) }
    c.altering = { ...c.altering, on: true, frame: frame({ pinned: true }) }
    const behind = { hasGameWindow: true, front: false, combat: true, untracked: false }
    const visible = (state: typeof behind) => PANELS.filter((p) => showsNow(c, p, state)).map((p) => p.widget)
    expect(visible(behind)).toEqual(['notice'])
    c.hideInBackground = false
    expect(visible(behind)).toEqual(['notice', 'minimap', 'meter', 'altering'])
    expect(visible({ ...behind, combat: false })).toEqual(['notice', 'minimap', 'altering'])
    expect(visible({ ...behind, untracked: true })).toEqual(['notice', 'minimap', 'altering'])
    expect(visible({ ...behind, hasGameWindow: false })).toEqual(['notice'])
  })
  it('shows no panel the settings do not ask for', () => {
    expect(showsNow(config({ on: false }), panel('meter'), all[0]!)).toBe(false)
  })
})

it('bounds13 only takes the mouse in the visible intersection', () => {
  const stage = { w: 1000, h: 600 }
  expect(clipRect({ x: 906, y: -6, width: 254, height: 42 }, stage)).toEqual([906, 0, 94, 36])
  expect(clipRect({ x: -20, y: 566, width: 254, height: 70 }, stage)).toEqual([0, 566, 234, 34])
  expect(clipRect({ x: 1000, y: 0, width: 100, height: 20 }, stage)).toBeNull()
})

it('anchors14 restores signed edge distances without scale or content drift', () => {
  const right = anchorAxis(840, 200, 1000)
  expect(right).toEqual({ end: true, ratio: -0.04 })
  expect(restoreAxis(right.end, right.ratio, 200, 1200)).toBe(1048)
  expect(restoreAxis(right.end, right.ratio, 200, 1000)).toBe(840)
  expect(anchorAxis(400, 200, 1000)).toEqual({ end: false, ratio: 0.4 })
  expect(anchorAxis(-12, 200, 1000)).toEqual({ end: false, ratio: -0.012 })
  const bottom = anchorAxis(660, 100, 800)
  expect(bottom).toEqual({ end: true, ratio: 0.05 })
  expect(restoreAxis(bottom.end, bottom.ratio, 160, 800)).toBe(600)
  expect(restoreAxis(true, bottom.ratio, 200, 1600)).toBe(1320)
  expect(restoreAxis(false, 0, 120, 900)).toBe(0)
})
