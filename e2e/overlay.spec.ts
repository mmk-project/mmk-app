// The window over the game (src/overlay/StageApp.vue; its window: src-tauri/src/overlay.rs) and the notices' panel on
// it: a panel not pinned has a handle to drag it by and a button to pin it, and takes the mouse all over; pinned, only
// what it shows is left and the mouse goes through it but for each notice's close button. A panel is clipped to the
// window (the game's drawing area), and those that show the game's view go while the game is not in front.
import type { Page } from '@playwright/test'
import { expect, test } from './lib'
import { L } from './text'

type W = {
  __fixtureEmit: (k: string, p: unknown) => void
  __overlayHits?: { rects: number[][]; hold: boolean }
  __overlayPlaced?: Record<string, unknown>[]
}

const ready = (page: Page) =>
  page.waitForFunction(
    () => '__fixtureEmit' in window && (window as unknown as { __overlayReady?: boolean }).__overlayReady,
  )

const send = (page: Page, title: string) =>
  page.evaluate((title) => {
    ;(window as unknown as W).__fixtureEmit('notify', {
      id: 0,
      kind: 'altering',
      at: Date.now() / 1000,
      character: '',
      title,
      body: '皮革加工',
      quiet: false,
      channels: ['overlay'],
      failed: [],
    })
  }, title)

/** What the page last told the app takes the mouse. */
const hits = (page: Page) =>
  page.evaluate((): [number[][], boolean] => {
    const h = (window as unknown as W).__overlayHits
    return [h?.rects ?? [], h?.hold ?? false]
  })

test('the notices panel: placed by its handle, pinned, then only the notices', async ({ page }) => {
  await page.goto('/?fixture=102#/overlay/stage')
  const panel = page.locator('[data-panel="notice"]')
  const handle = panel.locator('[data-overlay-handle]')
  await expect(handle).toBeVisible()
  await expect(panel.locator('[data-overlay-sample]')).toBeVisible()
  await ready(page)

  await send(page, '加工完成：皮革')
  await send(page, L('notice.daily.title'))
  const toasts = panel.locator('[data-overlay-toast]')
  await expect(toasts).toHaveCount(2)
  await expect(toasts.filter({ hasText: '加工完成：皮革' })).toContainText('皮革加工')
  await expect(toasts.filter({ hasText: '加工完成：皮革' })).not.toContainText('冒險家')
  await expect(panel.locator('[data-overlay-sample]')).toHaveCount(0)
  await toasts
    .first()
    .getByRole('button', { name: L('common.close') })
    .click()
  await expect(toasts).toHaveCount(1)
  // Not pinned: the whole panel takes the mouse.
  const box = (await panel.boundingBox())!
  await expect
    .poll(async () => (await hits(page))[0])
    .toEqual([[box.x, box.y, box.width, box.height].map((v) => expect.closeTo(v, 0))])

  // Pinning does not move the notices (the handle is under them; the panel keeps its top).
  const top = (await toasts.first().boundingBox())!.y
  await panel.locator('[data-overlay-pin]').click()
  await expect(handle).toHaveCount(0)
  expect((await toasts.first().boundingBox())!.y).toBe(top)
  await expect(toasts).toHaveCount(1)
  // Pinned: only the close button takes the mouse.
  const close = (await toasts
    .first()
    .getByRole('button', { name: L('common.close') })
    .boundingBox())!
  await expect
    .poll(async () => (await hits(page))[0])
    .toEqual([[close.x, close.y, close.width, close.height].map((v) => expect.closeTo(v, 0))])
  const placed = await page.evaluate(() => (window as unknown as W).__overlayPlaced)
  expect(placed?.at(-1)).toMatchObject({ widget: 'notice', pinned: true })
})

test('a panel is dragged by its handle, clipped to the window, and the drag holds the mouse', async ({ page }) => {
  await page.goto('/?fixture=102#/overlay/stage')
  const panel = page.locator('[data-panel="notice"]')
  const handle = panel.locator('[data-overlay-handle]')
  await expect(handle).toBeVisible()
  await ready(page)
  const vp = page.viewportSize()!
  const from = (await handle.boundingBox())!
  const size = (await panel.boundingBox())!
  // Its corner: the top right.
  expect(size.x + size.width).toBeCloseTo(vp.width - 16, 0)
  expect(size.y).toBeCloseTo(16, 0)

  await page.mouse.move(from.x + 10, from.y + 10)
  await page.mouse.down()
  await page.mouse.move(from.x - 300, from.y + 200, { steps: 5 })
  await expect.poll(async () => (await hits(page))[1]).toBe(true)
  await page.mouse.up()
  await expect.poll(async () => (await hits(page))[1]).toBe(false)
  const moved = (await panel.boundingBox())!
  // As far as the window lets it (a phone-sized one is narrower than the move).
  expect(moved.x).toBeLessThan(size.x)
  if (vp.width > 700) expect(moved.x).toBeCloseTo(size.x - 310, 0)
  expect(moved.y).toBeCloseTo(size.y + 190, 0)
  const placed = (await page.evaluate(() => (window as unknown as W).__overlayPlaced))!.at(-1) as Record<string, number>
  expect(placed).toMatchObject({ widget: 'notice', pinned: false })
  expect(placed.relX! * vp.width).toBeCloseTo(placed.right ? vp.width - moved.x - moved.width : moved.x, 0)
  const content = (await panel.locator('[data-overlay-sample]').boundingBox())!
  expect(placed.relY! * vp.height).toBeCloseTo(placed.bottom ? vp.height - content.y - content.height : content.y, 0)

  // Dragged far beyond the window: it stops at its edge.
  const h2 = (await handle.boundingBox())!
  await page.mouse.move(Math.max(2, h2.x + 10), h2.y + 10)
  await page.mouse.down()
  await page.mouse.move(-500, vp.height + 500, { steps: 5 })
  await page.mouse.up()
  const edge = (await panel.boundingBox())!
  expect(edge.x).toBeLessThan(0)
  expect(edge.y + edge.height).toBeGreaterThan(vp.height)
})

test('the panels of the game view go while the game is not in front; a notice stays', async ({ page }) => {
  await page.goto('/?fixture=102&overlayAll#/overlay/stage')
  for (const w of ['notice', 'minimap', 'meter', 'altering'])
    await expect(page.locator(`[data-panel="${w}"]`)).toBeVisible()
  await ready(page)
  // Not pinned they stay (so they can be placed); pinned they go with the game.
  await page.evaluate(() => (window as unknown as W).__fixtureEmit('stage', { front: false, height: 0 }))
  await expect(page.locator('[data-panel="minimap"]')).toBeVisible()
  await page.locator('[data-panel="minimap"] [data-overlay-pin]').click()
  await expect(page.locator('[data-panel="minimap"]')).toHaveCount(0)
  await expect(page.locator('[data-panel="notice"]')).toBeVisible()
  await page.evaluate(() => (window as unknown as W).__fixtureEmit('stage', { front: true, height: 0 }))
  await expect(page.locator('[data-panel="minimap"]')).toBeVisible()
})

test('a notice goes after the seconds the settings say', async ({ page }) => {
  await page.clock.install()
  await page.clock.resume()
  await page.goto('/?fixture=102#/overlay/stage')
  await ready(page)
  await send(page, '加工完成：皮革')
  await expect(page.locator('[data-overlay-toast]')).toHaveCount(1)
  await page.clock.fastForward(9000)
  await expect(page.locator('[data-overlay-toast]')).toHaveCount(0)
})

const sendRanking = (page: Page) => page.evaluate(() => (window as unknown as W).__fixtureEmit('ranking', {
  id:1, duration:8, dps:75, total:600, rows:[{name:'甲',job:null,total:600,mine:true,pet:false}],
}))

test('the ranking set to show only in a fight goes while none is going on', async ({ page }) => {
  // Not the altering panel: on a small window its corner overlaps the ranking's pin.
  await page.goto('/?fixture=102&overlayOn=meter,minimap#/overlay/stage')
  await ready(page)
  const meter = page.locator('[data-panel="meter"]')
  await sendRanking(page)
  await meter.locator('[data-overlay-pin]').click()
  await page.evaluate(() => (window as unknown as W).__fixtureEmit('stage', { front: true, combat: false, height: 0 }))
  await expect(meter).toBeVisible()
  // The setting, saved as the settings page saves it; the app then tells the panels.
  await page.evaluate(async () => {
    // The module the page runs (the dev server serves it once per page), as e2e/lib.ts app() reaches the stores.
    const path = '/src/lib/backend.ts'
    const { api } = (await import(/* @vite-ignore */ path)) as typeof import('../src/lib/backend')
    const c = await api.getConfig()
    await api.setConfig({ overlay: { ...c.overlay, meter: { ...c.overlay.meter, combatOnly: true } } })
    ;(window as unknown as W).__fixtureEmit('overlay', null)
  })
  await expect(meter).toHaveCount(0)
  await expect(page.locator('[data-panel="minimap"]')).toBeVisible()
  await page.evaluate(() => (window as unknown as W).__fixtureEmit('stage', { front: true, combat: true, height: 0 }))
  await expect(meter).toBeAttached()
  await sendRanking(page)
  await expect(meter).toBeVisible()
  await page.evaluate(() => (window as unknown as W).__fixtureEmit('stage', { front: true, combat: false, height: 0 }))
  await expect(meter).toHaveCount(0)
})

for (const widget of ['notice', 'meter', 'minimap', 'altering'] as const) {
  test(widget + ' bounds13 crosses both edges without releasing, keeps its position when pinned and reopened', async ({page}) => {
    test.skip(page.viewportSize()!.width < 1000)
    await page.goto('/?fixture=102&overlayOn=' + widget + '#/overlay/stage')
    await ready(page)
    if (widget === 'notice') await send(page, '製作完成')
    if (widget === 'meter') await sendRanking(page)
    const panel = page.locator('[data-panel="' + widget + '"]')
    const handle = panel.locator('[data-overlay-handle]')
    const content = panel.locator(':scope > div > :not([data-overlay-grip])')
    await expect(content.first()).toBeVisible()
    const y = async () => (await content.first().boundingBox())!.y
    const bottom = async () => {
      const r = (await content.last().boundingBox())!
      return r.y + r.height
    }
    const h = page.viewportSize()!.height
    const grip = (await handle.boundingBox())!
    await page.mouse.move(grip.x+10, grip.y+12)
    await page.mouse.down()
    for (const target of [h+500, -500, h+500]) {
      await page.mouse.move(320, target, {steps:7})
      if (target > 0) {
        await expect.poll(y, {timeout:2000}).toBeCloseTo(h,0)
        expect((await handle.boundingBox())!.y).toBeLessThan(await y())
      } else {
        await expect.poll(bottom).toBeCloseTo(0,0)
        expect((await handle.boundingBox())!.y).toBeGreaterThanOrEqual(await bottom())
      }
      expect((await hits(page))[1]).toBe(true)
    }
    await page.mouse.up()
    const before = await y()
    await panel.locator('[data-overlay-pin]').click()
    await expect(handle).toHaveCount(0)
    await expect.poll(y).toBeCloseTo(before,0)
    await page.evaluate(async w => {
      const path = '/src/lib/backend.ts'
      const { api } = (await import(/* @vite-ignore */ path)) as typeof import('../src/lib/backend')
      await api.overlayEdit(w)
    }, widget)
    await expect(handle).toBeVisible()
    await expect.poll(y).toBeCloseTo(before,0)
    await page.setViewportSize({width:1024,height:600})
    await expect.poll(y).toBeCloseTo(600,0)
    await expect.poll(async () => (await hits(page))[0].some(([, y, , h]) => y! + h! > 599 && y! >= 0)).toBe(true)
  })
}

test('bounds13 retrieves the panel from every edge and corner without covering the grip', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 600 })
  await page.goto('/?fixture=102#/overlay/stage')
  await ready(page)
  const panel = page.locator('[data-panel="notice"]')
  const handle = panel.locator('[data-overlay-handle]')
  const pin = panel.locator('[data-overlay-pin]')
  await expect(handle).toBeVisible()
  const initial = (await handle.boundingBox())!
  const drag = (await pin.boundingBox())!.x - initial.x - 8
  const move = async (x: number, y: number, fraction: number) => {
    const h = (await handle.boundingBox())!
    const from = Math.max(0, h.x)
    const to = (await pin.boundingBox())!.x - 8
    expect(to - from).toBeGreaterThanOrEqual(drag * 0.2 - 0.5)
    await page.mouse.move(from + 2 + (to - from - 4) * fraction, h.y + h.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 3 })
    await page.mouse.up()
    await expect(handle).toBeVisible()
    await expect.poll(async () => (await hits(page))[1]).toBe(false)
  }
  for (const x of [-500, 500, 1500]) for (const y of [-500, 300, 1100]) {
    if (x === 500 && y === 300) continue
    for (const start of [0, 0.5, 1]) {
      await move(x, y, 0.5)
      const p = (await pin.boundingBox())!
      expect(p.x).toBeGreaterThanOrEqual(-0.1)
      expect(p.x + p.width).toBeLessThanOrEqual(1000.1)
      expect(p.y).toBeGreaterThanOrEqual(-0.1)
      expect(p.y + p.height).toBeLessThanOrEqual(600.1)
      await expect.poll(async () => (await hits(page))[0].every(([l,t,w,h]) =>
        l! >= 0 && t! >= 0 && l! + w! <= 1000.01 && t! + h! <= 600.01)).toBe(true)
      await move(500, 300, start)
      const restored = (await handle.boundingBox())!
      expect(restored.x).toBeGreaterThan(0)
      expect(restored.x + restored.width).toBeLessThan(1000)
    }
  }
  await page.evaluate(async () => {
    const path = '/src/lib/backend.ts'
    const { api } = await import(/* @vite-ignore */ path) as typeof import('../src/lib/backend')
    const c = structuredClone(await api.getConfig())
    c.overlay.noticeSecs = 0
    await api.setConfig({ overlay: c.overlay })
    ;(window as unknown as W).__fixtureEmit('overlay', null)
  })
  await send(page, 'Permanent')
  await expect(panel.locator('[data-overlay-toast]')).toBeVisible()
  await move(1500, 300, 0.5)
  await pin.click()
  await expect(handle).toHaveCount(0)
  await expect.poll(async () => (await hits(page))[0]).toEqual([])
  await page.evaluate(async () => {
    const path = '/src/lib/backend.ts'
    const { api } = await import(/* @vite-ignore */ path) as typeof import('../src/lib/backend')
    await api.overlayEdit('notice')
  })
  await expect(handle).toBeVisible()
  await move(500, 300, 0)
  await panel.locator('[data-overlay-hit]').click()
  await expect(panel.locator('[data-overlay-toast]')).toHaveCount(0)
})

test('anchors14 converts once and restores the signed distances after resizing, content growth and restart', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto('/?fixture=102#/overlay/stage')
  const panel = page.locator('[data-panel="notice"]')
  const handle = panel.locator('[data-overlay-handle]')
  const box = async () => (await panel.boundingBox())!
  const set = async (frame: Record<string, unknown>) => page.evaluate(async (frame) => {
    const path = '/src/lib/backend.ts'
    const { api } = await import(/* @vite-ignore */ path) as typeof import('../src/lib/backend')
    const c = structuredClone(await api.getConfig())
    c.overlay.noticeSecs = 0
    Object.assign(c.overlay.notice, frame)
    await api.setConfig({ overlay: c.overlay })
    ;(window as unknown as W).__fixtureEmit('overlay', null)
  }, frame)
  const saved = () => page.evaluate(() => (window as unknown as W).__overlayPlaced ?? [])
  await ready(page)
  await expect(handle).toBeVisible()
  // refH is in device pixels. Start at 100% on high-DPI screens too.
  const refH = await page.evaluate(() => Math.round(window.innerHeight * devicePixelRatio))
  await set({ relX: 0.75, relY: 0.8, refH, scale: 100 })
  await expect.poll(saved).toHaveLength(1)
  const anchor = (await saved())[0]!
  expect(anchor).toMatchObject({ right: true, bottom: true, pinned: false, refH })
  expect(anchor.relX).toBeLessThan(0)
  const start = await box()
  expect(start.x).toBeCloseTo(750, 0)
  expect(start.y).toBeCloseTo(640, 0)
  await page.setViewportSize({ width: 1200, height: 800 })
  await expect.poll(async () => (await box()).x).toBeCloseTo(1200 - start.width - Number(anchor.relX) * 1200, 0)
  await page.setViewportSize({ width: 1000, height: 800 })
  await expect.poll(async () => (await box()).x).toBeCloseTo(start.x, 0)
  await send(page, 'first')
  const bottom = async () => {
    const toast = (await panel.locator('[data-overlay-toast]').last().boundingBox())!
    return toast.y + toast.height
  }
  await expect.poll(bottom).toBeCloseTo(800 - Number(anchor.relY) * 800, 0)
  await send(page, 'second')
  await expect.poll(bottom).toBeCloseTo(800 - Number(anchor.relY) * 800, 0)
  await panel.locator('[data-overlay-pin]').click()
  await expect.poll(saved).toHaveLength(2)
  expect((await saved())[1]).toEqual({ ...anchor, pinned: true })
  await page.reload()
  await ready(page)
  await set(anchor)
  await expect.poll(async () => (await box()).x).toBeCloseTo(start.x, 0)
  await expect.poll(async () => (await box()).y).toBeCloseTo(start.y, 0)
  expect(await saved()).toEqual([])
})

test('bounds13 oversized content can switch sides on a slow drag', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 600 })
  await page.goto('/?fixture=102&overlayOn=minimap#/overlay/stage')
  await ready(page)
  await page.evaluate(async () => {
    const path = '/src/lib/backend.ts'
    const { api } = await import(/* @vite-ignore */ path) as typeof import('../src/lib/backend')
    const c = structuredClone(await api.getConfig())
    c.overlay.minimap.frame.scale = 300
    await api.setConfig({overlay: c.overlay})
    ;(window as unknown as W).__fixtureEmit('overlay', null)
  })
  const handle = page.locator('[data-panel="minimap"] [data-overlay-handle]')
  const map = page.locator('[data-minimap] > svg')
  await expect.poll(async () => (await map.boundingBox())!.height).toBeCloseTo(600, 0)
  const h = (await handle.boundingBox())!
  await page.mouse.move(h.x + 30, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + 30, -200, {steps: 45})
  expect((await map.boundingBox())!.y).toBeLessThan(0)
  await page.mouse.move(h.x + 30, 500, {steps: 80})
  await page.mouse.up()
  expect((await map.boundingBox())!.y).toBeGreaterThan(0)
})

test('bounds13 the ranking can be placed and pinned before the first fight', async ({ page }) => {
  await page.goto('/?fixture=102&overlayOn=meter#/overlay/stage')
  await ready(page)
  const panel = page.locator('[data-panel="meter"]')
  const handle = panel.locator('[data-overlay-handle]')
  await expect(handle).toBeVisible()
  const h = (await handle.boundingBox())!
  await page.mouse.move(h.x + 20, h.y + 12)
  await page.mouse.down()
  await page.mouse.move(h.x + 120, h.y + 12)
  await page.mouse.up()
  expect((await handle.boundingBox())!.x).toBeCloseTo(h.x + 100, 0)
  await panel.locator('[data-overlay-pin]').click()
  await expect(handle).toHaveCount(0)
})

test('anchors14 pinning a temporarily clamped panel keeps the visible position and the original anchor', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 600 })
  await page.goto('/?fixture=102#/overlay/stage')
  await ready(page)
  await send(page, 'notice')
  const panel = page.locator('[data-panel="notice"]')
  const handle = panel.locator('[data-overlay-handle]')
  const left = async () => (await panel.boundingBox())!.x
  const h = (await handle.boundingBox())!
  await page.mouse.move(h.x + 10, h.y + 10)
  await page.mouse.down()
  await page.mouse.move(854, h.y + 10)
  await page.mouse.up()
  const original = await left()
  await page.setViewportSize({ width: 2000, height: 600 })
  await expect.poll(left).toBeGreaterThan(1800)
  const beforePin = await left()
  await panel.locator('[data-overlay-pin]').click()
  await expect(handle).toHaveCount(0)
  await expect.poll(left, { timeout: 1500 }).toBeCloseTo(beforePin, 0)
  const frame = await page.evaluate(() => (window as unknown as W).__overlayPlaced!.at(-1)!)
  await page.reload()
  await ready(page)
  await page.evaluate(async frame => {
    const path = '/src/lib/backend.ts'
    const { api } = await import(/* @vite-ignore */ path) as typeof import('../src/lib/backend')
    const c = structuredClone(await api.getConfig())
    Object.assign(c.overlay.notice, frame)
    await api.setConfig({ overlay: c.overlay })
    ;(window as unknown as W).__fixtureEmit('overlay', null)
  }, frame)
  await send(page, 'after restart')
  await expect(handle).toHaveCount(0)
  await expect.poll(left, { timeout: 1500 }).toBeCloseTo(beforePin, 0)
  await page.setViewportSize({ width: 1000, height: 600 })
  await expect.poll(left).toBeCloseTo(original, 0)
})
