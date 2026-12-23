import type { Page } from '@playwright/test'
import type { AlteringConfig } from '../src/types'
import { L } from './text'
import { expect, open, test } from './lib'
import { processing } from './processing'

async function load(page: Page) {
  await page.route('**/__e2e_icon/**', (r) =>
    r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30"/></svg>',
    }),
  )
  await page.goto('/?fixture=102&overlayOn=altering#/overlay/stage')
  await page.waitForFunction(() => (window as unknown as { __overlayReady?: boolean }).__overlayReady)
  await expect(page.locator('[data-altering-facility]')).toHaveCount(6)
  await processing(page, [3, 6, 0, 2, 4, 0])
}

async function layout(page: Page, patch: Partial<AlteringConfig>, scale = 100) {
  await page.evaluate(
    async ({ patch, scale }) => {
      const path = '/src/lib/backend.ts'
      const { api } = await import(/* @vite-ignore */ path)
      const { overlay } = structuredClone(await api.getConfig())
      Object.assign(overlay.altering, patch)
      overlay.altering.frame.scale = scale
      await api.setConfig({ overlay })
      ;(window as unknown as { __fixtureEmit: (k: string, p: unknown) => void }).__fixtureEmit('overlay', null)
    },
    { patch, scale },
  )
}

async function check(page: Page, rows: number[]) {
  const badges = page.locator('[data-station-badge]')
  await expect(badges).toHaveCount(rows.reduce((a, b) => a + b))
  await expect
    .poll(() =>
      badges.evaluateAll((icons) => {
        const lines = new Map<number, number>()
        for (const icon of icons) {
          const r = icon.getBoundingClientRect()
          // Measure the actual item tile in compact mode, and the whole facility in normal mode.
          const tile = icon.closest('[data-slot]')?.querySelector('[data-ring] > div span')
          const anchor = tile ?? icon.closest('[data-altering-facility]')
          if (!anchor) return ['missing anchor']
          const p = anchor.getBoundingClientRect()
          if (r.width < 1 || Math.abs(r.x + r.width / 2 - p.x) >= 1 || Math.abs(r.y + r.height / 2 - p.y) >= 1)
            return ['misaligned']
          const y = Math.round(p.y)
          lines.set(y, (lines.get(y) ?? 0) + 1)
        }
        return [...lines.values()]
      }),
    )
    .toEqual(rows)
  const panel = page.locator('[data-altering]')
  await expect(panel.locator('[data-left],[data-total],[data-count],[data-name],[title]:not(button)')).toHaveCount(0)
  await expect(panel.locator('[data-work] [data-percent]')).toHaveCount(15)
}

test('all four station grids fit their contents with an icon at each group corner', async ({ page }) => {
  await load(page)
  for (const columns of [1, 3, 2, 6]) {
    await layout(page, { columns }, columns === 2 ? 125 : 100)
    await check(page, Array(6 / columns).fill(columns))
    await expect(page.locator('[data-empty-slot]')).toHaveCount(21)
  }
  await processing(page, [3, 6, 0, 2, 4, 0], [3, 6, 2, 2, 4, 6])
  const groups = page.locator('[data-altering-facility]')
  await expect(page.locator('[data-ring]')).toHaveCount(23)
  expect((await groups.first().boundingBox())!.width).toBeLessThan((await groups.nth(1).boundingBox())!.width)
  await processing(page, Array(6).fill(0))
  await expect(page.locator('[data-empty-slot] [data-percent]')).toHaveText(Array(36).fill('0%'))
})

test('old progress with only medicine busy never collapses the five idle stations', async ({ page }) => {
  await load(page)
  const groups = page.locator('[data-altering-facility]')
  const works = [0, 0, 0, 0, 6, 0]
  await processing(page, works, null)
  await expect(groups.locator('[data-work]')).toHaveCount(6)
  await expect(groups.locator('[data-empty-slot]')).toHaveCount(0)
  await expect(groups.locator('[data-unknown-slot]')).toHaveCount(30)
  await expect(groups.locator('[data-percent]')).toHaveCount(6)
  const widths = await groups.evaluateAll(els => els.map(el => el.getBoundingClientRect().width))
  expect(new Set(widths).size).toBe(1)
  await layout(page, { compact: true, perRow: 6 })
  await expect(page.locator('[data-compact] [data-slot]')).toHaveCount(6)
  await layout(page, { compact: false })
  await processing(page, works, [2, 3, 4, 5, 6, 2])
  await expect(groups.locator('[data-unknown-slot]')).toHaveCount(0)
  await expect(groups.locator('[data-empty-slot]')).toHaveCount(16)
  await expect(groups.first().locator('[data-slot]')).toHaveCount(2)
})

test('compact fills across facilities and remains movable while idle', async ({ page }) => {
  await load(page)
  for (const perRow of [1, 30, 6]) {
    await layout(page, { compact: true, perRow }, perRow === 6 ? 125 : 100)
    await check(page, perRow === 6 ? [6, 6, 3] : perRow === 1 ? Array(15).fill(1) : [15])
    const compact = page.locator('[data-compact]')
    await expect(compact).toHaveCSS('padding', '0px', { timeout: 800 })
    await expect(compact).toHaveCSS('gap', '8px')
    const inset = await compact.evaluate(el => {
      const box = el.getBoundingClientRect()
      const slots = [...el.querySelectorAll('[data-slot]')].map(slot => slot.getBoundingClientRect())
      return Math.max(box.bottom - Math.max(...slots.map(b => b.bottom)), box.right - Math.max(...slots.map(b => b.right)))
    })
    expect(inset).toBeLessThanOrEqual(1)
    await expect(page.locator('[data-empty-slot], [data-altering-facility]')).toHaveCount(0)
  }
  const icons = page.locator('[data-station-badge]')
  await expect(icons.nth(2)).toHaveAttribute('src', /metal\.png/)
  await expect(icons.nth(3)).toHaveAttribute('src', /wood\.png/)
  await processing(page, [2, 6, 0, 2, 4, 0])
  await expect(icons.nth(2)).toHaveAttribute('src', /wood\.png/)
  await processing(page, Array(6).fill(0))
  await expect(icons).toHaveCount(0)
  await expect(page.locator('[data-altering] [data-overlay-handle]')).toBeVisible()
  await page.locator('[data-altering] [data-overlay-pin]').click()
  await expect(page.locator('[data-altering]')).not.toBeVisible()
  await processing(page, [2, 6, 0, 2, 4, 0])
  await expect(icons).toHaveCount(14)
})

test('compact spacing changes both axes without moving the badge off its item', async ({ page }) => {
  await load(page)
  const list = page.locator('[data-compact]')
  for (const gap of [1, 3, 2]) {
    await layout(page, { compact: true, perRow: 6, gap })
    await expect(list).toHaveCSS('gap', gap * 4 + 'px')
    await expect(list).toHaveCSS('padding', '0px')
    await check(page, [6, 6, 3])
  }
})

test('background opacity affects only the backing of both processing modes', async ({ page }) => {
  await load(page)
  for (const compact of [false, true]) {
    for (const value of [0, 45, 100]) {
      await layout(page, { compact, backgroundOpacity: value })
      const panel = page.locator(compact ? '[data-compact]' : '[data-altering-facility]').first()
      await expect.poll(() => panel.evaluate(el => getComputedStyle(el, '::before').opacity)).toBe(String(value / 100))
      await expect(panel).toHaveCSS('opacity', '1')
      await expect(panel).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(panel.locator('[data-ring]').first()).toHaveCSS('opacity', '1')
      const tracks = panel.locator('[data-ring] svg > circle:first-child')
      const fills = await tracks.evaluateAll(els => els.map(el => {
        const css = getComputedStyle(el)
        return css.fill !== 'none' && css.fillOpacity === '0.6' && css.opacity === '1'
      }))
      expect(fills.length).toBeGreaterThan(0)
      expect(fills.every(Boolean)).toBe(true)
      const badge = panel.locator('[data-station-badge]').first()
      await expect(badge).toBeVisible()
      await expect(badge).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(badge).toHaveCSS('filter', /drop-shadow/)
    }
  }
})

test('processing overlay keeps the two layout settings separately', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 900, 'The overlay settings are desktop only')
  await open(page)
  const settings = async () => {
    await page.evaluate(() => (location.hash = '#/settings'))
    await page.getByRole('tab', { name: L('settings.overlay.title') }).click()
  }
  await settings()
  await page.getByRole('switch', { name: L('settings.overlay.altering'), exact: true }).click()
  const opacity = page.getByRole('spinbutton', { name: L('settings.overlay.alteringBackgroundOpacity') })
  await expect(opacity).toHaveValue('0')
  await opacity.fill('45')
  const three = page.getByRole('button', { name: '3×2' })
  await three.click()
  const gap = (px: number) => page.getByRole('button', { name: px + ' px', exact: true })
  await expect(gap(8)).toHaveCount(0)
  const compact = page.getByRole('switch', { name: L('settings.overlay.alteringCompact') })
  await compact.click()
  await expect(three).toHaveCount(0)
  const n = page.getByRole('spinbutton', { name: L('settings.overlay.alteringPerRow') })
  await expect(n).toHaveValue('6')
  await expect(gap(8)).toHaveAttribute('aria-pressed', 'true')
  await gap(4).click()
  await n.fill('9')
  await page.getByRole('button', { name: L('settings.general.save') }).click()
  await expect(page.getByRole('status').filter({ hasText: L('settings.general.saved') })).toBeVisible()
  await page.getByRole('button', { name: L('common.close') }).click()
  await expect.poll(() => page.evaluate(() => location.hash)).not.toBe('#/settings')
  await settings()
  await expect(n).toHaveValue('9')
  await expect(gap(4)).toHaveAttribute('aria-pressed', 'true')
  await expect(opacity).toHaveValue('45')
  await opacity.fill('0')
  await n.fill('')
  await compact.click()
  await page.getByRole('button', { name: L('settings.general.save') }).click()
  await expect(page.getByRole('status').filter({ hasText: L('settings.general.saved') })).toBeVisible()
  await page.getByRole('button', { name: L('common.close') }).click()
  await expect.poll(() => page.evaluate(() => location.hash)).not.toBe('#/settings')
  await settings()
  await expect(opacity).toHaveValue('0')
  await compact.click()
  await expect(n).toHaveValue('9')
  await expect(gap(4)).toHaveAttribute('aria-pressed', 'true')
  await compact.click()
  await expect(gap(4)).toHaveCount(0)
  await expect(n).toHaveCount(0)
  await expect(three).toHaveAttribute('aria-pressed', 'true')
})
