import { processing } from './processing'
import { expect, open, test } from './lib'
import { L, pattern } from './text'

test('altering: each work with how far it is and the time it has left', async ({ page }) => {
  await open(page)
  await page.evaluate(() => (location.hash = '#/altering'))

  const facilities = page.locator('[data-facility]')
  // All six facilities, in the game's order; those making nothing as an empty card (no count, no time left).
  await expect(facilities).toHaveCount(6)
  const busy = page.locator('[data-facility]:not([data-idle])')
  await expect(busy).toHaveCount(3)
  const metal = facilities.first()
  await expect(metal.locator('[data-work]')).toHaveCount(3)
  // One done (its result to take), one half made, one not started.
  await expect(metal.locator('[data-work][data-done]')).toHaveCount(1)
  await expect(metal.locator('[data-done] [data-left]')).toHaveText(L('altering.ready'))
  await expect(metal.locator('[data-percent]')).toHaveText(['100%', '50%', '0%'])
  await expect(metal.locator('[data-total]')).toContainText(pattern('altering.allDoneIn', {}, '2:59:\\d\\d'))
  // Leather as a recording told it: three done, the fourth at 45%, two waiting.
  const leather = facilities.nth(3)
  await expect(leather.locator('[data-percent]')).toHaveText(['100%', '100%', '100%', '45%', '0%', '0%'])
  await expect(leather.locator('[data-total]')).toContainText(pattern('altering.allDoneIn', {}, '10:53:\\d\\d'))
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
  await expect(idle.locator('[data-count], [data-total], [data-work]')).toHaveCount(0)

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

  // Each facility's header: its name on the left; on the right the time left in all, then a gap, then the works done
  // of all at the far right; all on one line, none of it cut off or wider than the card.
  await expect(busy.locator('[data-count]')).toHaveText(['1/3', '0/7', '3/6'])
  const heads = await busy.locator('header').evaluateAll((hs) =>
    hs.map((h) => {
      const box = (s: string) => h.querySelector(s)!.getBoundingClientRect()
      const [name, total, count] = [box('b'), box('[data-total]'), box('[data-count]')]
      const inner = h.getBoundingClientRect().right - parseFloat(getComputedStyle(h).paddingRight)
      const mid = (r: DOMRect) => r.top + r.height / 2
      return {
        last: h.lastElementChild!.hasAttribute('data-count'),
        atRight: Math.abs(count.right - inner) < 1,
        gap: count.left - total.right,
        afterName: total.left >= name.right,
        oneLine: Math.max(mid(name), mid(total), mid(count)) - Math.min(mid(name), mid(total), mid(count)) < 2,
        wide: h.scrollWidth > h.clientWidth,
        cut: [...h.querySelectorAll('[data-total], [data-count]')].some((e) => e.scrollWidth > e.clientWidth),
      }
    }),
  )
  for (const h of heads) {
    expect(h, 'header laid out').toMatchObject({ last: true, atRight: true, afterName: true, oneLine: true })
    expect(h, 'header whole').toMatchObject({ wide: false, cut: false })
    expect(h.gap, 'gap before the count').toBeGreaterThanOrEqual(12)
  }

  // Another character in the same account sees the same board.
  await page.getByRole('button', { name: '小號' }).click()
  await expect(metal.locator('[data-work]')).toHaveCount(3)
  await expect(facilities.locator('[data-name], [data-work][title]')).toHaveCount(0)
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
            '[data-facility], header, [data-slot], [data-ring], [data-percent], [data-left], [data-total], [data-count], img, header b',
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
  await expect(groups.locator('[data-percent], [data-left]')).toHaveCount(0)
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
