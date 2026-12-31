import { expect, test, emit, stage, open, chooseTool } from './lib'
import type { Page } from '@playwright/test'

async function preview(page: Page, widget: 'notice' | 'minimap') {
  return page.evaluate(async (widget) => {
    const module = performance
      .getEntriesByType('resource')
      .find((r) => new URL(r.name).pathname === '/src/lib/backend.ts')!
    const { api } = (await import(module.name)) as typeof import('../../src/lib/backend')
    const original = (await api.getConfig()).overlay
    const draft = structuredClone(original)
    draft.minimap.on = true
    await api.overlayEdit(widget, 'edit-preview', draft)
    return original
  }, widget)
}

async function overlay(page: Page) {
  return page.evaluate(async () => {
    const resource = performance
      .getEntriesByType('resource')
      .find((r) => new URL(r.name).pathname === '/src/lib/backend.ts')!
    return (await (await import(resource.name)).api.getConfig()).overlay
  })
}

const hits = (page: Page) =>
  page.evaluate(() => Reflect.get(window, '__overlayHits') as { hold: boolean; rects: number[][] })

test('the stage tracks keyboard and pointer motion and hands the pinned anchor to the host', async ({ page }) => {
  await stage(page, 'minimap')
  const before = await preview(page, 'minimap')
  const grip = page.getByTestId('grip')
  await expect(grip).toBeVisible()
  await grip.press('ArrowLeft')
  const box = (await grip.boundingBox())!
  await page.mouse.move(box.x + 12, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x - 48, box.y + 35, { steps: 6 })
  await expect.poll(async () => (await hits(page)).hold).toBe(true)
  await page.mouse.up()
  await expect.poll(async () => (await hits(page)).hold).toBe(false)
  await page.getByTestId('pin').click()
  await expect(grip).toHaveCount(0)
  expect(await page.evaluate(() => Reflect.get(window, '__overlayPlaced').at(-1))).toMatchObject({
    id: 'edit-preview',
    widget: 'minimap',
    pinned: true,
  })
  expect(await overlay(page)).toEqual(before)
  await expect.poll(async () => (await hits(page)).rects).toEqual([])
})

for (const exit of ['cancel', 'escape', 'pagehide']) {
  test(
    'interruption by ' + exit + ' releases the native hit region and preserves the saved position',
    async ({ page }) => {
      await stage(page, 'minimap')
      const before = await preview(page, 'minimap')
      const grip = page.getByTestId('grip')
      await grip.press('ArrowUp')
      await expect.poll(async () => (await hits(page)).rects.length).toBeGreaterThan(0)
      if (exit === 'cancel') await page.getByTestId('cancel-placement').click()
      if (exit === 'escape') await page.keyboard.press('Escape')
      if (exit === 'pagehide') await page.evaluate(() => dispatchEvent(new Event('pagehide')))
      await expect(grip).toHaveCount(0)
      await expect.poll(async () => (await hits(page)).rects).toEqual([])
      expect(await overlay(page)).toEqual(before)
    },
  )
}

test('only the latest five notices stay, and each close removes its own hit region', async ({ page }) => {
  await stage(page, 'notice')
  for (let id = 1; id <= 6; id++)
    await emit(page, 'notify', {
      kind: 'altering',
      at: Date.now() / 1000,
      id,
      title: 'Notice ' + id,
      body: 'Ready',
      channels: ['overlay'],
      failed: [],
      quiet: false,
      character: '',
    })
  const cards = page.getByTestId('widget-toast')
  await expect(cards).toHaveCount(5)
  await expect(cards.filter({ hasText: 'Notice 1' })).toHaveCount(0)
  await expect.poll(async () => (await hits(page)).rects.length).toBe(5)
  await cards.filter({ hasText: 'Notice 4' }).getByTestId('toast-close').click()
  await expect(cards).toHaveCount(4)
  await expect.poll(async () => (await hits(page)).rects.length).toBe(4)
  await preview(page, 'notice')
  await page.getByTestId('cancel-placement').click()
  await expect(cards).toHaveCount(4)
  await expect(cards.filter({ hasText: 'Notice 4' })).toHaveCount(0)
})

test('pinning saves the anchor immediately and leaves the pending widget switch for Apply', async ({
  page,
}) => {
  await open(page, { viewer: false })
  await chooseTool(page, 'widgets')
  const by = (id: string) => page.getByTestId(id)
  await by('tab-map').click()
  await expect(by('enabled')).toHaveAttribute('aria-checked', 'false')
  await by('enabled').click()
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .find((e) => new URL(e.name).pathname === '/src/lib/backend.ts')!.name
    const { api } = (await import(url)) as typeof import('../../src/lib/backend')
    const settings = api.settings
    let count = 0
    api.settings = async (request) => {
      if (request.operation === 'apply') count++
      return settings(request)
    }
    const begin = api.overlayEdit
    api.overlayEdit = async (widget, id, preview) => {
      if (preview) Object.assign(window, { previewFrame: preview.minimap.frame, editKey: id })
      return begin(widget, id, preview)
    }
    Object.assign(window, { writeCount: () => count })
  })
  const writes = () => page.evaluate(() => Reflect.get(window, 'writeCount')())
  const initial = await overlay(page)
  await by('position').click()
  await expect(by('close-settings')).toBeVisible()
  await expect(by('apply')).toBeEnabled()
  await page.waitForFunction(() => !!Reflect.get(window, 'editKey'))
  const pinned = { relX: 0.18, relY: 0.24, right: false, bottom: false, refH: 900, pinned: true }
  await page.evaluate(
    (frame) =>
      Reflect.get(window, '__fixtureEmit')('overlay-placement', [
        Reflect.get(window, 'editKey'),
        { ...Reflect.get(window, 'previewFrame'), ...frame },
      ]),
    pinned,
  )
  await expect(by('position')).toBeVisible()
  Object.assign(initial.minimap.frame, pinned)
  await expect.poll(() => overlay(page)).toEqual(initial)
  expect(await writes()).toBe(1)
  await by('apply').click()
  await expect(by('apply')).toBeDisabled()
  expect(await writes()).toBe(2)
  expect((await overlay(page)).minimap.on).toBe(true)
  expect((await overlay(page)).minimap.frame).toMatchObject(pinned)
  await by('close-settings').click()
  await chooseTool(page, 'widgets')
  await by('tab-map').click()
  await page.evaluate(() => Reflect.deleteProperty(window, 'previewFrame'))
  await by('position').click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'previewFrame'))).toMatchObject(pinned)
  await by('close-settings').click()
  expect(await writes()).toBe(2)
})

test('pagehide during a captured drag releases the hit region without persisting motion', async ({ page }) => {
  await stage(page, 'minimap')
  const prior = await preview(page, 'minimap')
  const grip = page.getByTestId('grip')
  await expect(grip).toBeVisible()
  const box = (await grip.boundingBox())!
  await page.mouse.move(box.x + 10, box.y + 8)
  await page.mouse.down()
  await page.mouse.move(box.x - 48, box.y + 28, { steps: 5 })
  await expect.poll(async () => (await hits(page)).hold).toBe(true)
  await page.evaluate(() => dispatchEvent(new Event('pagehide')))
  await expect(grip).toHaveCount(0)
  await page.mouse.up()
  await expect.poll(() => hits(page)).toMatchObject({ hold: false, rects: [] })
  expect(await overlay(page)).toEqual(prior)
})
