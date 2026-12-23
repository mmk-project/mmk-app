import { processing } from './processing'
import { expect, open, test } from './lib'
import { L } from './text'

test('altering: each work with how far it is and the time it has left', async ({ page }) => {
  await open(page)
  await page.evaluate(() => (location.hash = '#/altering'))

  const facilities = page.locator('[data-facility]')
  // All six facilities, in the game's order; those making nothing as an empty card (no count, no time left).
  await expect(facilities).toHaveCount(6)
  await expect(facilities.locator('[data-ring] svg > circle').first()).toHaveCSS('fill', 'none')
  const busy = page.locator('[data-facility]:not([data-idle])')
  await expect(busy).toHaveCount(3)
  const metal = facilities.first()
  await expect(metal.locator('[data-work]')).toHaveCount(3)
  // One done (its result to take), one half made, one not started.
  await expect(metal.locator('[data-work][data-done]')).toHaveCount(1)
  await expect(metal.locator('[data-done] [data-left]')).toHaveText(L('altering.ready'))
  await expect(metal.locator('[data-work] [data-percent]')).toHaveText(['100%', '50%', '0%'])
  await expect(metal.locator('[data-total]')).toHaveText(/^2:59:\d\d$/)
  // Leather as a recording told it: three done, the fourth at 45%, two waiting.
  const leather = facilities.nth(3)
  await expect(leather.locator('[data-percent]')).toHaveText(['100%', '100%', '100%', '45%', '0%', '0%'])
  await expect(leather.locator('[data-total]')).toHaveText(/^10:53:\d\d$/)
  const idle = page.locator('[data-facility][data-idle]')
  await expect(idle.locator('header b')).toHaveText([
    L('altering.clothProcessing'),
    L('altering.medicineProcessing'),
    L('altering.ingredientProcessing'),
  ])
  // Each facility's own icon before its name, as the game data names it.
  await expect(facilities.locator('header b')).toHaveText([
    L('altering.metalProcessing'),
    L('altering.woodProcessing'),
    L('altering.clothProcessing'),
    L('altering.leatherProcessing'),
    L('altering.medicineProcessing'),
    L('altering.ingredientProcessing'),
  ])
  const icons = await facilities.evaluateAll((fs) =>
    fs.map((f) => {
      const i = f.querySelector<HTMLImageElement>('header [data-facility-icon]')
      return i && i.nextElementSibling?.tagName === 'B' ? new URL(i.src).pathname.split('/').slice(-2).join('/') : ''
    }),
  )
  expect(icons).toEqual([
    'facility/facility_altering_metal.png',
    'facility/facility_altering_wood.png',
    'facility/facility_altering_fabric.png',
    'facility/facility_altering_cloth.png',
    'facility/facility_altering_herb.png',
    'facility/facility_altering_food.png',
  ])
  await expect(idle.locator('[data-empty-slot]')).toHaveCount(18)
  await expect(idle.locator('[data-count], [data-work]')).toHaveCount(0)
  await expect(idle.locator('[data-total]')).toHaveText(Array(3).fill('0:00:00'))
  await expect(idle.locator('[data-empty-slot] [data-time]')).toHaveText(Array(18).fill('0:00:00'))
  const emptyTimer = idle.locator('[data-empty-slot] [data-time] > span').first()
  const gray = await metal.locator('[data-making]').evaluate((el) => getComputedStyle(el).color)
  await expect(emptyTimer).toHaveCSS('color', gray)
  await expect(idle.locator('[data-total]').first()).toHaveCSS('color', gray)
  await expect(emptyTimer).toHaveCSS('opacity', '0.7')
  await expect(idle.locator('[data-total]').first()).toHaveCSS('opacity', '0.7')
  await expect(metal.locator('[data-total]')).toHaveCSS('opacity', '1')

  // Only the work being made counts down; the one waiting its turn shows its own length (2 h, not counting the hour
  // left of the one before it) and stays put; the facility's time left in all counts down too.
  await expect(metal.locator('[data-left][data-making]')).toHaveCount(1)
  const left = metal.locator('[data-work]').nth(1).locator('[data-left]')
  await expect(left).toHaveAttribute('data-making')
  await expect(left).toHaveText(/^0:59:\d\d$/)
  const waiting = metal.locator('[data-work]').nth(2).locator('[data-left]')
  await expect(waiting).toHaveText('2:00:00')
  await expect(leather.locator('[data-left]')).toHaveText([
    L('altering.ready'),
    L('altering.ready'),
    L('altering.ready'),
    /^3:2[78]:\d\d$/,
    '6:20:00',
    '1:05:00',
  ])
  const before = await left.innerText()
  const total = metal.locator('[data-total]')
  const totalBefore = await total.innerText()
  await expect(left).not.toHaveText(before, { timeout: 3000 })
  await expect(total).not.toHaveText(totalBefore, { timeout: 3000 })
  await expect(waiting).toHaveText('2:00:00')

  // Stress a queue longer than the table's capacity: one being made, six waiting, one of them the longest time shown.
  const wood = facilities.nth(1)
  await expect(wood.locator('[data-percent]')).toHaveText(['27%', '0%', '0%', '0%', '0%', '0%', '0%'])
  await expect(wood.locator('[data-left]')).toHaveText([
    /^0:4[23]:\d\d$/,
    '10:53:53',
    '0:30:00',
    '0:30:00',
    '0:30:00',
    '0:30:00',
    '0:30:00',
  ])

  await expect(wood.locator('[data-ring]')).toHaveCount(7)

  // The label and countdown share the left column. The slots have the whole card height.
  await expect(facilities.locator('[data-count]')).toHaveCount(0)
  const heads = await facilities.evaluateAll((cards) =>
    cards.map((card) => {
      const name = card.querySelector('header b')!.getBoundingClientRect()
      const total = card.querySelector('[data-total]')!.getBoundingClientRect()
      const list = card.querySelector('ul')!.getBoundingClientRect()
      return {
        beside: Math.max(name.right, total.right) <= list.left + 1,
        stacked: total.top >= name.bottom && Math.abs(total.left - name.left) < 1,
        fullHeight: card.clientHeight - list.height < 1,
      }
    }),
  )
  for (const h of heads) expect(h).toEqual({ beside: true, stacked: true, fullHeight: true })

  // Another character in the same account sees the same board.
  await page.getByRole('button', { name: '小號' }).click()
  await expect(metal.locator('[data-work]')).toHaveCount(3)
  await expect(facilities.locator('[data-name], [data-work][title]')).toHaveCount(0)
})

test('processing page centers the widest row and aligns shorter rows to its left edge', async ({ page }) => {
  await open(page)
  await page.evaluate(() => (location.hash = '#/altering'))
  const groups = page.locator('[data-facility]')
  await expect(groups).toHaveCount(6)
  await processing(page, [2, 5, 6, 7, 8, 0], [2, 5, 6, 7, 6, 6])
  await expect(groups.locator('[data-work]')).toHaveCount(28)
  for (const [width, height] of [[900, 983], [390, 844], [1280, 800], [1440, 900]] as const) {
    await page.setViewportSize({ width, height })
    const rows = await groups.evaluateAll((cards) => cards.map((card) => {
      const list = card.querySelector('ul')!
      const { left, right } = list.getBoundingClientRect()
      const centered = (start: DOMRect, end: DOMRect) => Math.abs(start.left - left - (right - end.right)) < 1
      const slots = [...list.querySelectorAll('[data-slot]')].map((el) => el.getBoundingClientRect())
      const first = slots[0]!
      const style = getComputedStyle(list)
      const available = list.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      return {
        centered: slots.every((slot, i) => {
          const tile = list.children[i]!
          const ring = tile.querySelector('[data-ring]')!.getBoundingClientRect()
          const time = tile.querySelector('[data-time]')!.getBoundingClientRect()
          return Math.abs((ring.top - slot.top) - (slot.bottom - time.bottom)) < 1
        }),
        available,
        width: first.width,
        inset: first.left - left,
        horizontal: centered(first, slots[Math.min(6, slots.length - 1)]!),
        gaps: slots.slice(1, 7).map((r, i) => r.left - slots[i]!.right),
        columns: slots.filter((r) => Math.abs(r.top - first.top) < 1).length,
        wrapped: slots.length < 8 || (slots[7]!.top >= first.bottom && Math.abs(slots[7]!.left - first.left) < 1),
        fits: list.scrollWidth <= list.clientWidth + 1 && list.scrollHeight <= list.clientHeight + 1,
      }
    }))
    expect(rows.map((r) => r.columns)).toEqual([2, 5, 6, 7, 7, 6])
    expect(rows[3]!.horizontal).toBe(true)
    for (const r of rows) {
      expect(Math.abs(r.inset - rows[3]!.inset)).toBeLessThan(1)
      expect(Math.abs(r.width - rows[0]!.width)).toBeLessThan(1)
      const expected = Math.min(r.width * 0.35, Math.max(4, (r.available - 7 * r.width) / 6))
      for (const gap of r.gaps) {
        expect(gap).toBeCloseTo(expected, 0)
        expect(gap).toBeLessThanOrEqual(r.width * 0.35 + 0.1)
      }
      expect(r.centered).toBe(true)
      expect(r.wrapped && r.fits).toBe(true)
    }
  }
  await processing(page, [6, 2, 4, 3, 1, 0], [6, 2, 4, 3, 2, 5])
  await expect(groups.locator('[data-slot]')).toHaveCount(22)
  const insets = await groups.evaluateAll((cards) => cards.map((card) => {
    const slots = card.querySelectorAll('[data-slot]')
    const { left, right } = card.querySelector('ul')!.getBoundingClientRect()
    return [slots[0]!.getBoundingClientRect().left - left, right - slots[slots.length - 1]!.getBoundingClientRect().right]
  }))
  const [start, end] = insets[0]!
  expect(Math.abs(start! - end!)).toBeLessThan(1)
  for (const [left] of insets) expect(Math.abs(left! - start!)).toBeLessThan(1)
})

test('all stations and rings fit without clipping, including short windows and legacy boards', async ({ page }) => {
  await open(page)
  await page.evaluate(() => (location.hash = '#/altering'))
  const groups = page.locator('[data-facility]')
  await expect(groups).toHaveCount(6)
  await processing(page, Array(6).fill(6))
  await expect(groups.locator('[data-work]')).toHaveCount(36)
  for (const [width, height] of [
    [320, 420],
    [800, 600],
    [1280, 800],
    [375, 812],
    [390, 844],
    [748, 393],
    [844, 390],
    [768, 1024],
  ] as const) {
    await page.setViewportSize({ width, height })
    for (const scale of [1, 1.25]) {
      await page.evaluate((s) => (document.documentElement.style.fontSize = 16 * s + 'px'), scale)
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const clipped = await page.locator('main[data-altering]').evaluate((main) => {
        const bad: string[] = []
        for (const el of [
          main,
          ...main.querySelectorAll(
            '[data-facility], header, [data-slot], [data-ring], [data-percent], [data-left], [data-total], img, header b',
          ),
        ]) {
          const b = el.getBoundingClientRect()
          const outer = (el.parentElement?.closest('[data-slot], [data-facility],main') ?? main).getBoundingClientRect()
          if (
            b.left < outer.left - 1 ||
            b.top < outer.top - 1 ||
            b.right > outer.right + 1 ||
            b.bottom > outer.bottom + 1 ||
            b.width < 1 ||
            b.height < 1 ||
            el.scrollHeight > el.clientHeight + 1 ||
            el.scrollWidth > el.clientWidth + 1
          )
            bad.push(
              el.outerHTML.slice(0, 70) +
                ' ' +
                [b.width, b.height, el.scrollWidth, el.scrollHeight, b.bottom - outer.bottom].join('/'),
            )
        }
        return bad.slice(0, 4)
      })
      expect(clipped, [width, height, scale].join('x')).toEqual([])
    }
  }
  await processing(page, Array(6).fill(0))
  await expect(groups.locator('[data-empty-slot]')).toHaveCount(36)
  await expect(groups.locator('[data-empty-slot] [data-percent]')).toHaveText(Array(36).fill('0%'))
  await expect(groups.locator('[data-left], [data-ring] [stroke-dasharray]')).toHaveCount(0)
  await processing(page, [0, 0, 0, 0, 1, 0])
  await expect(groups.locator('[data-count]')).toHaveCount(0)
  await expect(groups.locator('[data-total]')).toHaveText(Array(6).fill('0:00:00'))
  await expect(groups.locator('[data-left]')).toHaveText(L('altering.ready'))
  await processing(page, [0, 0, 0, 0, 6, 0], null)
  await expect(groups.locator('[data-work]')).toHaveCount(6)
  await expect(groups.locator('[data-unknown-slot]')).toHaveCount(30)
  await expect(groups.locator('[data-empty-slot]')).toHaveCount(0)
  await processing(page, [3, 0, 0, 0, 0, 0], null)
  await expect(groups.locator('[data-unknown]')).toHaveCount(6)
  await expect(groups.locator('[data-empty-slot]')).toHaveCount(0)
  await expect(groups.locator('[data-work]')).toHaveCount(3)
  await processing(page, null)
  await expect(groups).toHaveCount(6)
  await expect(page.locator('[data-empty]')).toContainText(L('altering.noData'))
  await expect(groups.locator('[data-ring]')).toHaveCount(0)
})

test('short landscape at 250% keeps every ring legible and separate from the timer', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 })
  await page.addInitScript(() => localStorage.setItem('mmk.zoom', '250'))
  await open(page)
  await page.evaluate(() => (location.hash = '#/altering'))
  const groups = page.locator('[data-facility]')
  await expect(groups).toHaveCount(6)
  await processing(page, Array(6).fill(6))
  await expect(groups.locator('[data-work]')).toHaveCount(36)
  await expect(page.locator('html')).toHaveCSS('font-size', '40px')
  const bounds = await groups.locator('[data-work]').evaluateAll((slots) => slots.map((slot) => {
    const rect = (s: string) => slot.querySelector(s)!.getBoundingClientRect()
    return { size: rect('[data-ring]').height, gap: rect('[data-left]').top - rect('[data-percent]').bottom }
  }))
  expect(Math.min(...bounds.map(b => b.size))).toBeGreaterThanOrEqual(24)
  expect(Math.min(...bounds.map(b => b.gap))).toBeGreaterThanOrEqual(-1)
})
