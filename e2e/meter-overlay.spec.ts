// The damage ranking panel over the game (src/overlay/MeterApp.vue; on the page of src/overlay/StageApp.vue): the best first, ours
// marked, a bar for each as long as its damage against the best one's; placed with a handle, pinned without.
import type { Page } from '@playwright/test'
import { expect, test } from './lib'
import type { Ranking } from '../src/types'

const view: Ranking = {
  id: 1,
  duration: 75,
  dps: 123456,
  total: 9259200,
  rows: [
    { name: '甲', job: 100005, total: 5000000, mine: true, pet: false },
    { name: '乙的名字很長很長需要縮小字級才能閱讀', job: null, total: 2500000, mine: false, pet: false },
    { name: '', job: null, total: 500000, mine: false, pet: true },
  ],
}

const send = async (page: Page, v: Ranking) => {
  await page.waitForFunction(() => '__fixtureEmit' in window && (window as unknown as { __overlayReady?: boolean }).__overlayReady)
  await page.evaluate(
    (v) => (window as unknown as { __fixtureEmit: (k: string, p: unknown) => void }).__fixtureEmit('ranking', v),
    v,
  )
}

const mockIcons = (page: Page) => page.route('**/__e2e_icon/**', r => r.fulfill({
  contentType: 'image/svg+xml',
  body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /></svg>',
}))

test('the ranking lists the best first with bars by damage, then pins', async ({ page }) => {
  await mockIcons(page)
  await page.goto('/?fixture=102&overlayOn=meter#/overlay/stage')
  await expect(page.locator('[data-panel="meter"] [data-overlay-handle]')).toBeVisible()
  await send(page, view)
  const rows = page.locator('[data-meter-row]')
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toContainText('甲')
  const icon = rows.first().locator('img')
  await expect(icon).toHaveAttribute('src', /job_001/, {timeout: 1800})
  await expect(rows.last().locator('[data-job] svg')).toBeVisible()
  expect(await rows.locator('[data-job]').evaluateAll(els => els.map(e => e.getBoundingClientRect().width))).toEqual([16,16,16])
  const metrics = await rows.evaluateAll(els => els.map(el => ({
    width: getComputedStyle(el).backgroundSize,
    height: el.getBoundingClientRect().height,
    font: parseFloat(getComputedStyle(el.querySelector('[data-label]')!).fontSize),
    right: el.lastElementChild!.getBoundingClientRect().right,
  })))
  expect(metrics.map(m => m.width)).toEqual(['100% 2px','50% 2px','10% 2px'])
  expect(metrics.map(m => m.height)).toEqual([20,20,20])
  expect(metrics[0]!.font).toBe(14)
  expect(metrics[1]!.font).toBeLessThan(14)
  expect(metrics[1]!.right).toBe(metrics[0]!.right)

  // Pinning does not move the ranking (the handle is under it; the panel keeps its top).
  const top = (await rows.first().boundingBox())!.y
  await page.locator('[data-panel="meter"] [data-overlay-pin]').click()
  await expect(page.locator('[data-panel="meter"] [data-overlay-handle]')).toHaveCount(0)
  expect((await rows.first().boundingBox())!.y).toBe(top)
  await expect(rows).toHaveCount(3)
})

test('job icon appears on a delayed icons event without a new ranking', async ({page}) => {
  await mockIcons(page)
  await page.goto('/?fixture=102&overlayOn=meter&lateIcons#/overlay/stage')
  await send(page, view)
  const slot = page.locator('[data-meter-row] [data-job]').first()
  await expect(slot).toBeVisible()
  await expect(slot.locator('img')).toHaveCount(0)
  await page.evaluate(() => (window as unknown as { __fixtureEmit: (k:string,p:unknown)=>void }).__fixtureEmit('icons', null))
  await expect(slot.locator('img')).toHaveAttribute('src', /job_001/)
})

test('untracked fields drop a pinned ranking before the next hit and preserve edit mode', async ({page}) => {
  await mockIcons(page)
  await page.goto('/?fixture=102&overlayOn=meter,altering#/overlay/stage')
  const change = (untracked: boolean) => page.evaluate(u=>{
    ;(window as unknown as {__fixtureEmit:(name:string,data:unknown)=>void}).__fixtureEmit('stage',{front:true,combat:true,height:0,untracked:u})
  },untracked)
  const meter=page.locator('[data-panel="meter"]')
  await expect(meter).toBeVisible()
  await send(page,view)
  await expect(page.locator('[data-altering-facility]')).toHaveCount(6)
  // The initial bottom-left group overlaps the ranking. Move it as the user would.
  const grip = (await page.locator('[data-altering] [data-overlay-handle]').boundingBox())!
  await page.mouse.move(grip.x + 10, grip.y + 12)
  await page.mouse.down()
  await page.mouse.move(310, grip.y + 12, { steps: 5 })
  await page.mouse.up()
  await change(true)
  await expect(meter.locator('[data-meter-row]')).toHaveCount(3)
  await meter.locator('[data-overlay-pin]').click()
  await expect(meter).toHaveCount(0)
  await expect(page.locator('[data-panel="altering"]')).toBeVisible()
  await change(false)
  await expect(meter).toHaveCount(1)
  await change(true)
  await expect(meter).toHaveCount(0)
})
