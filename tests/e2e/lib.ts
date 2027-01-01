// What every e2e test shares: opening the UI on saved fights (src/dev/fixture.ts), getting about it, and the
// measurements behind the layout rules (the rules themselves: tests/e2e/README.md).
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { test as base, expect, type Page } from '@playwright/test'
import type { Fixture } from '../../src/dev/fixture'

/** Fights the tests use (tests/e2e/fixtures/<id>.json): field boss (38–39 players), dungeon parties, one with status effects,
 * one whose hits are worked out (recorded with the attack power and skill grades that needs). */
export const BOSS = 102
export const BOSS2 = 106
export const DUNGEON = 3
export const EFFECTS = 123
export const CALC = 200

export function fixture(id: number): Fixture {
  return JSON.parse(readFileSync(new URL(`./fixtures/${id}.json`, import.meta.url), 'utf8'))
}

/** Monospace fonts other than the one the page asks for (tests/e2e/fonts/, loaded by the page, so every machine has the
 * same ones): the iPhone's is none of these, so number columns must hold in any of them, whatever width their digits
 * have. The last has fractional letter spacing, which no measuring by whole characters gets right. */
export const FONTS = [
  { name: 'DejaVu Sans Mono', file: 'DejaVuSansMono.ttf' },
  { name: 'Liberation Mono', file: 'LiberationMono-Regular.ttf' },
  { name: 'FreeMono', file: 'FreeMono.ttf' },
  { name: 'DejaVu Sans Mono, letters 0.37 px apart', file: 'DejaVuSansMono.ttf', spacing: '0.37px' },
] as const
export type Font = (typeof FONTS)[number]

/** The page fails on any uncaught error or console.error. */
export const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
      page.on('console', (m) => m.type() === 'error' && errors.push(`console.error: ${m.text()}`))
      await use(errors)
      expect(errors, 'errors on the page').toEqual([])
    },
    { auto: true },
  ],
})
export { expect }

/** Phone-sized projects open the page as the phone does: a viewer (opened from another device). */
export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 900

/** A game icon as the app serves one: a 64×64 PNG (the client's are larger than drawn, and scaled down). */
const ICON = (() => {
  const crc = (b: Buffer) => {
    let c = ~0
    for (const x of b) {
      c ^= x
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    }
    return ~c >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    t.copy(out, 4)
    out.writeUInt32BE(crc(t), 8 + data.length)
    return out
  }
  const W = 64
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(W, 0)
  ihdr.writeUInt32BE(W, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(W * 4, Buffer.from([0x52, 0x52, 0x5b, 0xff]))])
  const raw = Buffer.concat(Array.from({ length: W }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
})()

export async function open(
  page: Page,
  opts: {
    fights?: number[]
    live?: number
    speed?: number
    font?: Font
    viewer?: boolean
    firstRun?: boolean
    hostSettings?: boolean
    rift?: 'last' | 'open' | 'forecast' | 'pending' | 'unknown' | 'maintenance' | 'expired'
    hash?: string
    /** A viewer page older than its host (the fixture's host has a build it was not made from). */
    oldui?: boolean
    /** The game's service the host follows (default tw). */
    region?: 'tw' | 'jp'
    /** The host reads the game's traffic and does not know whose account it is. */
    unidentified?: boolean
    /** The capture reports a problem (the packets are not being recorded). */
    warn?: boolean
    /** The core says kinds of the game's messages look moved by an update (Status.drifted_kinds: 2). */
    drift?: boolean
    /** The game data says some entries' opening times were not read (GameData.unread_start_rows). */
    unreadStart?: boolean
    /** The core started over twice after faults of its own (CoreReset; Status.coreResets: 2). */
    coreResets?: boolean
    /** Our two sample characters share one name (told apart by their keys). */
    inventory?: boolean
    sameName?: boolean
    /** Our character stands 5 m from the first sample job's giver (`place_spots`). */
    standing?: boolean
    /** Channels a notice tried from the settings does not reach (`notify_try`). */
    notifyFails?: string[]
  } = {},
) {
  const q = new URLSearchParams({ fixture: (opts.fights ?? [BOSS]).join(','), rift: opts.rift ?? 'last' })
  if (opts.live !== undefined) q.set('live', String(opts.live))
  if (opts.speed) q.set('speed', String(opts.speed))
  if (opts.viewer ?? isPhone(page)) q.set('viewer', '')
  if (opts.firstRun) q.set('firstRun', '')
  if (opts.hostSettings) q.set('hostSettings', '')
  if (opts.oldui) q.set('oldui', '')
  if (opts.region) q.set('region', opts.region)
  if (opts.unidentified) q.set('unidentified', '')
  if (opts.warn) q.set('warn', '')
  if (opts.drift) q.set('drift', '')
  if (opts.unreadStart) q.set('unreadStart', '')
  if (opts.coreResets) q.set('coreResets', '')
  if (opts.inventory) q.set('inventory', '')
  if (opts.sameName) q.set('sameName', '')
  if (opts.standing) q.set('standing', '')
  if (opts.notifyFails) q.set('notifyFails', opts.notifyFails.join(','))
  if (opts.font) await useFont(page, opts.font)
  // Icons arrive after the page is laid out, as from the app over the network.
  await page.route('**/__e2e_icon/**', async (route) => {
    await new Promise((r) => setTimeout(r, 150))
    await route.fulfill({ contentType: 'image/png', body: ICON })
  })
  await page.goto(
    '/?' +
      q
        .toString()
        .replace('viewer=', 'viewer')
        .replace('hostSettings=', 'hostSettings')
        .replace('oldui=', 'oldui')
        .replace('unidentified=', 'unidentified')
        .replace('warn=', 'warn')
        .replace('drift=', 'drift')
        .replace('unreadStart=', 'unreadStart') + (opts.hash ?? ''),
  )
  // The dev server's first page waits for Vite to bundle the dependencies (and may reload once).
  await page.waitForFunction(() => !!document.querySelector('#app')?.children.length, null, { timeout: 45_000 })
  if (opts.font) {
    await page.evaluate(() => document.fonts.ready)
    await settle(page)
  }
}

/** The page's numbers in `font` from its start, as a phone with that font has them. The font is a web font that
 * starts loading before the app does, so it may arrive while the app runs: the app has to measure again then
 * as it must for its own web fonts. */
async function useFont(page: Page, font: Font) {
  const css = `@font-face { font-family: "E2E Mono"; src: url(/tests/e2e/fonts/${font.file}); }
.font-mono, [font-mono], [class*="font-mono"] { font-family: "E2E Mono", monospace !important; ${'spacing' in font ? `letter-spacing: ${font.spacing} !important;` : ''} }`
  await page.addInitScript((css) => {
    const add = () => {
      const style = document.createElement('style')
      style.textContent = css
      document.head.append(style)
      // Text in the font, so it starts loading now.
      const probe = document.createElement('span')
      probe.className = 'font-mono'
      probe.textContent = '0'
      probe.style.cssText = 'position:fixed;left:-99px;top:0'
      document.documentElement.append(probe)
    }
    if (document.head) add()
    else document.addEventListener('DOMContentLoaded', add, { once: true })
  }, css)
}

export async function go(page: Page, hash: string) {
  const destination = hash || '#/'
  const link = page.locator(':is(nav, [data-testid="drawer"]) a[href="' + destination + '"]')
  if (!(await link.isVisible())) await page.getByTestId('menu').first().click()
  await link.click()
  await expect(page).toHaveURL((url) => url.hash === destination)
  await expect(page.getByTestId('drawer')).toBeHidden()
  await expect(page.locator('main')).toBeVisible()
}

/** How many frames in a row with nothing changed in the page make it settled. */
const QUIET_FRAMES = 3

/**
 * Let what changed be laid out, measured (columns, a frame later) and drawn: icons in (or given up on), then until
 * QUIET_FRAMES frames in a row pass with nothing in the page changed (elements, attributes, text). What a frame
 * schedules for the next (a measurement, a chart's drawing) changes the page, or has been done, by then.
 */
export async function settle(page: Page) {
  // Icons in (or given up on) first: what is measured is the page as it stays.
  await page.waitForFunction(() => [...document.images].every((i) => i.complete))
  await page.evaluate(
    (frames) =>
      new Promise<void>((done) => {
        let quiet = 0
        const changes = new MutationObserver(() => (quiet = 0))
        changes.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
        const frame = () => {
          if (++quiet >= frames) {
            changes.disconnect()
            done()
          } else requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      }),
    QUIET_FRAMES,
  )
}

export async function replay(page: Page, id: number) {
  await go(page, '#/meter')
  await page.getByTestId('history').click()
  await page.getByTestId('view-' + id).click()
  await expect(page.getByTestId('combat-actor').first()).toBeVisible()
  await expect(page.getByTestId('position')).toBeVisible()
}

export async function emit(page: Page, name: string, payload: unknown) {
  await page.evaluate(
    ({ name, payload }) => {
      const backend = window as unknown as { __fixtureEmit: (event: string, data: unknown) => void }
      backend.__fixtureEmit(name, payload)
    },
    { name, payload },
  )
}

export async function fits(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
}

export async function chooseTool(page: Page, tool: 'widgets' | 'settings') {
  const action = page.getByTestId('open-' + tool)
  if (!(await action.isVisible())) await page.getByTestId('menu').first().click()
  await action.click()
  await expect(page.getByRole('dialog').last()).toBeVisible()
}

export async function failCommands(page: Page, commands: string[]) {
  await page.evaluate((keys) => {
    Object.assign(window, { __fixtureFail: keys })
  }, commands)
}

export async function stage(page: Page, widget: string, extra = '') {
  await page.route('**/__e2e_icon/**', (route) => route.fulfill({ contentType: 'image/png', body: ICON }))
  await page.goto('/?fixture=&rift=unknown&nativePlacement&overlayOn=' + widget + '&' + extra + '#/overlay/stage')
  await page.waitForFunction(() => !!Reflect.get(window, '__overlayReady'))
}
