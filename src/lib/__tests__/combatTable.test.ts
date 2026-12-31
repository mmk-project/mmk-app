import { effectScope, h, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it, vi } from 'vitest'
import { skillColumnCount, skillPanelWidth, skillWidths, useEffectCountdown, useSkillWindow } from '@/components/combat'
import CombatTarget from '@/components/CombatTarget.vue'

it('keeps a bounded live skill window through scroll, zoom, roster changes and an empty fight', async () => {
  const scope = effectScope()
  try {
    const count = ref(280)
    const actor = ref<number | null>(null)
    const { viewport, rowHeight, onScroll, start, end } = scope.run(() =>
      useSkillWindow(
        () => count.value,
        () => actor.value,
      ),
    )!
    const container = { scrollTop: 0, clientHeight: 200 }
    viewport.value = container as HTMLElement
    rowHeight.value = 20
    await nextTick()
    expect(start.value).toBe(0)
    expect(end.value).toBeGreaterThanOrEqual(10)
    expect(end.value).toBeLessThan(30)

    container.scrollTop = 2000
    onScroll()
    expect(start.value).toBeGreaterThan(80)
    expect(start.value).toBeLessThanOrEqual(100)
    expect(end.value).toBeGreaterThanOrEqual(110)

    rowHeight.value = 25.5
    await nextTick()
    expect(container.scrollTop).toBe(2550)
    expect(start.value).toBeLessThanOrEqual(100)
    expect(end.value).toBeGreaterThanOrEqual(108)

    container.scrollTop = 5100
    onScroll()
    rowHeight.value = 15
    await nextTick()
    expect(container.scrollTop).toBe(3000)
    expect(start.value).toBeLessThanOrEqual(200)
    expect(end.value).toBeGreaterThanOrEqual(214)

    container.scrollTop = 4020
    onScroll()
    expect(start.value).toBeGreaterThan(250)
    expect(end.value).toBe(280)
    count.value = 4
    await nextTick()
    expect([start.value, end.value]).toEqual([0, 4])
    count.value = 0
    await nextTick()
    expect([start.value, end.value]).toEqual([0, 0])
    count.value = 280
    await nextTick()
    expect(start.value).toBe(0)
    container.scrollTop = 2000
    onScroll()
    actor.value = 42
    await nextTick()
    expect(container.scrollTop).toBe(0)
    expect(start.value).toBe(0)
  } finally {
    scope.stop()
  }
})

it('clamps the effect mask and skips absent, invalid or expired timers', () => {
  vi.useFakeTimers()
  const scope = effectScope()
  try {
    vi.setSystemTime(10000)
    const remaining = scope.run(() => useEffectCountdown(() => true))!
    expect(remaining({ duration: 5, expires: 15 }).remainingRatio).toBe(1)
    expect(remaining({ duration: 5, expires: 16 }).remainingRatio).toBe(1)
    expect(remaining({ duration: 5, expires: 10 }).remainingRatio).toBe(0)
    expect(remaining({ duration: 5, expires: 9 }).remainingRatio).toBe(0)
    for (const duration of [0, -1, NaN, Infinity]) {
      expect(remaining({ duration, expires: 15 }).remainingRatio).toBe(0)
    }
    expect(remaining({ duration: 5, expires: Infinity }).remainingRatio).toBe(0)
    expect(remaining(null).remainingRatio).toBe(0)
  } finally {
    scope.stop()
    vi.useRealTimers()
  }
})

it('shows a mask and stacks on priority effects and keeps the countdown in the accessible name only', async () => {
  const effect = { name: 'Shield', negative: false, mine: false, stacks: 1, left: null, remainingRatio: 0 }
  const target = {
    id: 1,
    instance: 'boss',
    name: 'Boss',
    current: '100',
    maximum: '200',
    effects: [
      { ...effect, instance: '1' },
      { ...effect, instance: '2', name: 'Burn', negative: true, mine: true, stacks: 3, left: 65, remainingRatio: 0.5 },
    ],
  }
  const html = await renderToString(h(CombatTarget, { target, historic: false }))
  expect(html.match(/data-testid="effect"/g)).toHaveLength(2)
  expect(html).toContain('Burn · 減益 · 本人施放')
  expect(html).toContain('>3</b>')
  expect(html).toMatch(/aria-label="Burn [^"]*01:05"/)
  expect(html.match(/01:05/g)).toHaveLength(1)
  expect(html.match(/height:50%/g)).toHaveLength(1)
  expect(html).toContain('Shield · 增益 · 時間未知')
  expect(html.indexOf('Burn')).toBeLessThan(html.indexOf('Shield'))
})

it('sizes the numeric columns from the whole ranking, including off-screen hits and wider smaller values', () => {
  const widths = skillWidths([
    { dmg: 10000000, share: 0.95, hits: 2, crit: 0, avg: 5000000, max: 5000000 },
    { dmg: 500000, share: 0.05, hits: 1200, crit: 1, avg: 417, max: 9999 },
  ])
  expect(widths.slice(0, 4)).toEqual(['10,000,000', '95.0%', '1,200', '100.0%'])
  expect(widths[4]).toContain('500萬')
  expect(widths[5]).toContain('9,999')
})

it('fits live skill details in order after reserving the name, damage and share columns', () => {
  const widths = [192, 87, 54, 46, 55, 42, 46]
  expect(skillColumnCount(650.2, widths)).toBe(7)
  expect(skillColumnCount(521.9, widths)).toBe(6)
  expect(skillColumnCount(475, widths)).toBe(5)
  expect(skillColumnCount(433, widths)).toBe(4)
  expect(skillColumnCount(379, widths)).toBe(4)
  expect(skillColumnCount(378, widths)).toBe(3)
  expect(skillColumnCount(200, widths)).toBe(3)
})

it('keeps the first three columns before measurement and drops later details as content grows', () => {
  expect(skillColumnCount(500, [])).toBe(3)
  expect(skillColumnCount(500, [176, 85, 48, 40, 50, 40, 40])).toBe(7)
  expect(skillColumnCount(500, [176, 125, 48, 40, 50, 40, 40])).toBe(6)
  expect(skillColumnCount(500, [176, 125, 48, 40, 120, 40, 40])).toBe(4)
})

it('waits for all seven measurements and the scrollport before sharing space with the target', () => {
  const widths = [176, 85, 48, 40, 50, 40, 40]
  expect(skillPanelWidth([], 700, 700)).toBeUndefined()
  expect(skillPanelWidth(widths.slice(0, 6), 700, 700)).toBeUndefined()
  expect(skillPanelWidth([176, 85, 48, 0, 50, 40, 40], 700, 700)).toBeUndefined()
  expect(skillPanelWidth(widths, 0, 0)).toBeUndefined()
  expect(skillPanelWidth(widths, 700, 700)).toBe(479)
})

it('reserves the native scrollbar once and keeps all columns after giving away the surplus', () => {
  const widths = [176, 85.25, 48, 40, 50, 40, 40.5]
  expect(skillPanelWidth(widths, 720.5, 703.5)).toBe(497)
  expect(skillPanelWidth(widths, 497, 480)).toBe(497)
  expect(skillColumnCount(480, widths)).toBe(7)
  expect(skillColumnCount(479.5, widths)).toBe(6)
  expect(skillPanelWidth(widths, 497, 497)).toBe(480)
  expect(skillPanelWidth(widths.map((width) => width * 2), 497, 497)).toBe(960)
})

it('reclaims surplus from the target before dropping a column when the live content grows', () => {
  const widths = [192, 87, 54, 46, 55, 42, 41.25]
  expect(skillColumnCount(507, widths, 518, 650)).toBe(7)
  expect(skillColumnCount(507, widths, 518, 528.25)).toBe(7)
  expect(skillColumnCount(507, widths, 518, 528)).toBe(6)
  expect(skillColumnCount(507, widths)).toBe(6)
})
