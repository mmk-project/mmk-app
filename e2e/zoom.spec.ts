// Page zoom in the side menu: "− 100% +" (behind a magnifier in the icons-only column), steps from 50% to 250%, kept on the
// device, and the page still fits at both ends.
import { BOSS, expect, measureCards, measurePage, open, settle, show, test, toAnalysis } from './lib'
import { L, pattern } from './text'

test('page zoom steps, resets, is kept, and the page still fits @smoke', async ({ page }) => {
  await open(page, { viewer: true })
  const group = page.getByRole('group', { name: L('zoom.label') })
  const magnifier = page.getByRole('button', { name: L('zoom.label'), exact: true })
  const slider = page.getByRole('slider', { name: L('zoom.label') })
  const zoomNow = () => page.evaluate(() => Number(document.documentElement.dataset.zoom))
  const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
  const stored = () => page.evaluate(() => localStorage.getItem('mmk.zoom'))

  // The compact magnifier, expanded menu and phone drawer all offer the same buttons.
  const reach = async () => {
    if (!(await group.isVisible())) {
      if (await magnifier.isVisible()) await magnifier.click()
      else await page.getByRole('button', { name: L('nav.menu') }).click()
    }
    await expect(group).toBeVisible()
    await expect(slider).toHaveCount(0)
  }
  const step = async (more: boolean) => {
    const was = await zoomNow()
    await reach()
    await group.getByRole('button', { name: more ? L('zoom.in') : L('zoom.out') }).click()
    await expect.poll(zoomNow).not.toBe(was)
  }
  const reset = async () => {
    await reach()
    await group.getByRole('button', { name: pattern('zoom.title') }).click()
    await expect.poll(zoomNow).toBe(100)
  }

  expect(await zoomNow()).toBe(100)
  expect(await size()).toBe(16)
  await step(true)
  expect(await zoomNow()).toBe(110)
  expect(await size()).toBeCloseTo(17.6)
  expect(await stored()).toBe('110')
  await step(false)
  await step(false)
  expect(await zoomNow()).toBe(90)
  await reset()

  // The bottom: 50%.
  for (let i = 0; i < 4; i++) await step(false)
  expect(await zoomNow()).toBe(50)
  // Browser minimums vary (including CJK system fonts). Check the requested scale and
  // independently measure what this browser draws at 8px.
  expect(await page.evaluate(() => document.documentElement.style.fontSize)).toBe('50%')
  const minimum = await page.evaluate(() => {
    const probe = document.createElement('iframe')
    probe.hidden = true
    document.body.append(probe)
    const root = probe.contentDocument!.documentElement
    root.lang = document.documentElement.lang
    root.style.fontSize = '50%'
    const px = parseFloat(probe.contentWindow!.getComputedStyle(root).fontSize)
    probe.remove()
    return px
  })
  expect(await size()).toBe(minimum)
  expect((await page.evaluate(measurePage)).over).toBeLessThanOrEqual(0)

  // The top: what the window takes (its width over 320 px, down to a step); nothing goes beyond it.
  const w = page.viewportSize()!.width
  const STEPS = [50, 60, 75, 90, 100, 110, 125, 150, 175, 200, 225, 250]
  const top = STEPS.filter((z) => z <= (w / 320) * 100).at(-1)!
  for (let i = 0; i < 11 && (await zoomNow()) < top; i++) await step(true)
  expect(await zoomNow()).toBe(top)
  await reach()
  await expect(group.getByRole('button', { name: L('zoom.in') })).toBeDisabled()
  expect(await size()).toBeCloseTo(top * 0.16)
  expect((await page.evaluate(measurePage)).over).toBeLessThanOrEqual(0)

  // Kept after a reload. The page's script runs after `load` returns, so the size is waited for (not read at once).
  await page.reload()
  await expect.poll(size).toBeCloseTo(top * 0.16)
  expect(await stored()).toBe(String(top))
})

test('Ctrl and + − 0 zoom the page', async ({ page }) => {
  await open(page, { viewer: true })
  const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
  await page.keyboard.press('Control+=')
  await expect.poll(size).toBeCloseTo(17.6)
  await page.keyboard.press('Control+-')
  await page.keyboard.press('Control+-')
  await expect.poll(size).toBeCloseTo(14.4)
  await page.keyboard.press('Control+0')
  await expect.poll(size).toBe(16)
})

test('the layout follows the window over the zoom, not the window alone', async ({ page }) => {
  await open(page, { viewer: true })
  const w = page.viewportSize()!.width
  const bp = () => page.evaluate(() => document.documentElement.dataset.bp ?? '')
  const zoom = async (pct: number) => {
    await page.evaluate((p) => localStorage.setItem('mmk.zoom', String(p)), pct)
    await page.reload()
    await page.waitForFunction(() => !!document.querySelector('#app')?.children.length)
  }
  // 1280 px at 250% is 512 px: narrow (no column beside the page, a drawer instead); at 100% it is wide.
  test.skip(w < 1000, 'the wide window only')
  expect(await bp()).toContain('lg')
  await expect(page.getByRole('navigation', { name: L('nav.pages') })).toBeVisible()
  await zoom(250)
  expect(await bp()).toBe('')
  await expect(page.getByRole('navigation', { name: L('nav.pages') })).toHaveCount(0)
  await page.getByRole('button', { name: L('nav.menu') }).click()
  const group = page.getByRole('group', { name: L('zoom.label') })
  await expect(group).toBeVisible()
  await group.getByRole('button', { name: L('zoom.out') }).click()
  await expect(group.getByRole('button', { name: pattern('zoom.title') })).toHaveText('225%')
  // 150%: 853 px: the column is back (medium), and the zoom is still in reach at the foot.
  await page.keyboard.press('Escape')
  await zoom(150)
  expect(await bp()).toContain('sm')
  expect(await bp()).toContain('md')
  await expect(page.getByRole('navigation', { name: L('nav.pages') })).toBeVisible()
  await expect(page.getByRole('button', { name: L('zoom.label'), exact: true })).toBeInViewport()
  await expect(page.getByRole('link', { name: L('nav.settings') })).toBeInViewport()
})

test('a window that gets narrower lowers the zoom to what it takes, and back', async ({ page }) => {
  await open(page, { viewer: true })
  test.skip(page.viewportSize()!.width < 1000, 'the wide window only')
  const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
  await page.evaluate(() => localStorage.setItem('mmk.zoom', '250'))
  await page.reload()
  await expect.poll(size).toBe(40)
  // 393 px takes 110% at most; what this device chose (250%) is kept for the wide window.
  await page.setViewportSize({ width: 393, height: 852 })
  await expect.poll(size).toBeCloseTo(17.6)
  expect(await page.evaluate(() => localStorage.getItem('mmk.zoom'))).toBe('250')
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect.poll(size).toBe(40)
})

test('the character page takes its one column at the window over the zoom', async ({ page }) => {
  await open(page)
  test.skip(page.viewportSize()!.width < 1000, 'the wide window only')
  await page.evaluate(() => (location.hash = '#/character'))
  await expect(page.locator('[data-slot]')).toHaveCount(10)
  const profileFirst = async () => {
    const profile = (await page.locator('[data-profile]').boundingBox())!
    const gear = (await page.locator('[data-column=left]').boundingBox())!
    return profile.y < gear.y
  }
  // Three columns at 100%: the gear on both sides of who it is. At 250% (512 px) one column, who it is first.
  expect(await profileFirst()).toBe(false)
  await page.evaluate(() => localStorage.setItem('mmk.zoom', '250'))
  await page.reload()
  await page.locator('[data-slot]').first().waitFor()
  await expect.poll(profileFirst).toBe(true)
})

test('combat and barter follow the effective viewport at high zoom', async ({page}) => {
  test.skip(page.viewportSize()!.width < 1000)
  await page.addInitScript(() => {
    localStorage.setItem('mmk.zoom','200')
    localStorage.setItem('barter.tracked',JSON.stringify([1001,1002,1003]))
  })
  await open(page,{fights:[BOSS],viewer:true})
  await show(page,BOSS)
  for (const route of ['', '#/analysis']) {
    if (route) await toAnalysis(page)
    await settle(page)
    expect((await page.evaluate(measureCards))[0]!.clipped).toEqual([])
    const rowHeights = await page.locator('main .combat-row').evaluateAll(rows => [...new Set(rows.map(r => Math.round(r.getBoundingClientRect().height)))])
    expect(rowHeights).toHaveLength(1)
    expect(await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    expect(await page.locator('main [data-fit] > span:first-child').first().evaluate(el => getComputedStyle(el).fontSize)).toBe('24px')
  }
  await page.evaluate(() => location.hash = '#/shops')
  await expect(page.locator('main [data-tabs]')).toBeVisible()
})

test('compact zoom can reset at its upper limit', async ({ page }) => {
  test.skip(page.viewportSize()!.width < 1000)
  await page.setViewportSize({ width: 1920, height: 1440 })
  await page.addInitScript(() => localStorage.setItem('mmk.zoom', '225'))
  await open(page)
  await page.getByRole('button', { name: L('zoom.label'), exact: true }).click()
  const buttons = page.getByRole('group', { name: L('zoom.label') })
  await buttons.getByRole('button', { name: L('zoom.in') }).click()
  await expect(buttons).toContainText('250%')
  await expect(buttons.getByRole('button', { name: L('zoom.in') })).toBeDisabled()
  await buttons.getByText('250%').click()
  await expect(page.locator('html')).toHaveAttribute('data-zoom', '100')
})
