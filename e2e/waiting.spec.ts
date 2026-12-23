import { expect, open, test } from './lib'

test('saved progress stays covered until this run receives the matching data', async ({ page }) => {
  await open(page)
  await page.evaluate(() => (location.hash = '#/altering'))
  const facilities = page.locator('[data-facility]')
  await expect(facilities).toHaveCount(6)
  const waiting = page.locator('[data-waiting]')
  const receive = (keys: string[]) =>
    page.evaluate(async (keys) => {
      const path = '/src/stores/app.ts'
      const app = (await import(/* @vite-ignore */ path)).useAppStore()
      const received = Object.fromEntries(keys.map((key) => [key, true]))
      const host = window as unknown as { __fixtureEmit: (name: string, value: unknown) => void }
      host.__fixtureEmit('status', { ...app.status, received })
    }, keys)
  await receive(['inventory'])
  await expect(waiting).toBeVisible()
  const content = page.locator('main[data-altering]')
  await expect(facilities).toHaveCount(6, { timeout: 1500 })
  await expect(content).toHaveJSProperty('inert', true)
  await expect(waiting).toHaveCSS('background-color', /(?:, |\/ )0\.6\)$/)
  expect(await waiting.boundingBox()).toEqual(await content.boundingBox())
  await receive(['altering'])
  await expect(waiting).toHaveCount(0)
  await expect(content).toHaveJSProperty('inert', false)
  await expect(facilities).toHaveCount(6)
  for (const route of ['items', 'progress', 'quests', 'shops']) {
    await page.evaluate((route) => (location.hash = '#/' + route), route)
    await expect(waiting).toBeVisible()
  }
  await receive(['barter'])
  await expect(waiting).toBeVisible()
  await receive(['barter', 'inventory'])
  await expect(waiting).toHaveCount(0)
  await receive([])
  await expect(waiting).toBeVisible()
  await page.evaluate(() => (location.hash = '#/settings'))
  await expect(waiting).toHaveCount(0)
})

test('both combat pages stay open without data and after clearing a target', async ({ page }) => {
  await open(page)
  await page.evaluate(() => (location.hash = '#/character'))
  await expect(page.locator('[data-level]')).toBeVisible()
  await page.evaluate(() => {
    const w = window as unknown as { __fixtureEmit: (event: string, value: unknown) => void }
    w.__fixtureEmit('character', { id: '1', level: null, equipmentKnown: false })
    w.__fixtureEmit('status', { state: 'live', received: {}, warnings: [] })
  })
  const mask = page.locator('[data-waiting]')
  await expect(mask).toBeVisible()
  await page.evaluate(() => (location.hash = '#/'))
  const target = page.getByTestId('current-target')
  const send = (locked: boolean) =>
    page.evaluate((locked) => {
      const w = window as unknown as { __fixtureEmit: (event: string, value: unknown) => void }
      w.__fixtureEmit('meter', {
        id: 100, stream: 3, start: 0, duration: 0, hits: 0, total: 0, step: 1, actors: [], timeline: [],
        hitTimeline: [], breaks: [], actorCount: 0, crits: 0, dps: 0, breaksLeftOut: 0, zone: null,
        target: locked ? { id: '1', name: 'Target', effects: [] } : undefined,
      })
    }, locked)
  await send(false)
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expect(mask).toHaveCount(0, { timeout: 1500 })
  await expect(target).toBeVisible()
  await page.evaluate(() => (location.hash = '#/analysis'))
  await expect(target).toHaveCount(0)
  await expect(page.locator('main.page > .empty, main.page .analysis-main')).toBeVisible()
  await expect(mask).toHaveCount(0)
  await page.evaluate(() => (location.hash = '#/'))
  await expect(target).toBeVisible()
  await send(true)
  await expect(target).toContainText('Target')
  await send(false)
  await expect(target).toBeVisible()
  await expect(target).not.toContainText('Target')
  await expect(mask).toHaveCount(0)
})
