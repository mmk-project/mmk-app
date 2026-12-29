import type { Page } from '@playwright/test'
import { chooseTool, expect, open, test } from './lib'

async function phone(page: Page, permission: NotificationPermission = 'granted') {
  await page.addInitScript((initial) => {
    const history: string[] = []
    const keys = { p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22) }
    const subscription = {
      toJSON: () => ({ endpoint: 'https://notify.invalid/delivery', keys }),
      options: { applicationServerKey: new Uint8Array(65).buffer },
      async unsubscribe() {
        history.push('off')
        active = false
        return true
      },
    }
    let active = false
    const worker = {
      pushManager: {
        async getSubscription() {
          return active ? subscription : null
        },
        async subscribe(options: { userVisibleOnly: boolean }) {
          if (!options.userVisibleOnly) throw Error('a visible notification is required')
          history.push('on')
          active = true
          return subscription
        },
      },
    }
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { getRegistration: async () => worker, register: async () => worker, ready: Promise.resolve(worker) },
    })
    Object.defineProperties(window, {
      Notification: { configurable: true, value: { permission: initial, requestPermission: async () => initial } },
      PushManager: { configurable: true, value: class {} },
      subscriptionChanges: { value: history },
    })
  }, permission)
  await open(page, { viewer: true })
  await chooseTool(page, 'settings')
  await page.getByTestId('tab-notify').click()
}

const writes = (page: Page) => page.evaluate(() => Reflect.get(window, 'subscriptionChanges') as string[])

test('a device subscribes only on apply, tries delivery and unsubscribes once', async ({ page }) => {
  await phone(page)
  const by = (s: string) => page.getByTestId(s)
  await by('push').click()
  await expect(by('test-push')).toBeDisabled()
  expect(await writes(page)).toEqual([])
  await by('apply').click()
  await expect(by('test-push')).toBeEnabled()
  await by('test-push').click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__fixturePushTests')?.length)).toEqual(1)
  expect(await writes(page)).toEqual(['on'])
  await by('push').click()
  await by('apply').click()
  await expect.poll(() => writes(page)).toEqual(['on', 'off'])
  await expect(by('test-push')).toBeDisabled()
})

test('permission refusal keeps push and trials disabled without contacting a push service', async ({ page }) => {
  await phone(page, 'denied')
  await expect(page.getByTestId('push')).toBeDisabled()
  await expect(page.getByTestId('test-push')).toBeDisabled()
  expect(await writes(page)).toHaveLength(0)
})

for (const first of ['link', 'push']) {
  test('pending connection and push changes require explicit ordering before ' + first, async ({ page }) => {
    let sessions = 0
    await page.route('**/api/web_role', (route) => route.fulfill({ json: false }))
    await page.route('**/api/session', (route) => {
      sessions++
      // A response without the required 204 acknowledgement must preserve the draft.
      return route.fulfill({ status: sessions === 1 ? 200 : 204 })
    })
    await phone(page)
    const by = (s: string) => page.getByTestId(s)
    await by('push').click()
    await by('tab-link').click()
    await by('reconnect').click()
    await by('address').fill(new URL('/#k=viewer-test', page.url()).href)
    await by('stage-link').click()
    await expect(by('address')).toHaveCount(0)
    await by('apply').click()
    await by('order-cancel').click()
    await expect(by('changes')).toContainText('2')
    await by('apply').click()
    await by('first-' + first).click()
    await expect(by('order-back')).toBeVisible()
    expect(await writes(page)).toEqual([])
    expect(sessions).toBe(0)
    expect(await page.evaluate(() => localStorage.getItem('mmk.webKey'))).toBeNull()
    await by('order-back').click()
    await expect(by('changes')).toContainText('2')
    await page.evaluate(async () => {
      const resource = (p: string) =>
        performance.getEntriesByType('resource').find((e) => new URL(e.name).pathname === p)!.name
      const { useBackend } = (await import(resource('/src/lib/backend.ts'))) as typeof import('../../src/lib/backend')
      const { createFixture } = (await import(resource('/src/dev/fixture.ts'))) as typeof import('../../src/dev/fixture')
      const { adopt } = (await import(resource('/src/lib/scanLink.ts'))) as typeof import('../../src/lib/scanLink')
      const host = await createFixture({
        params: new URLSearchParams('viewer&fixture='),
        get: async <T>(name: string) => (await (await fetch('/tests/e2e/fixtures/' + name)).json()) as T,
      })
      useBackend({ ...host, switchLink: (link, admin) => adopt(link, location, () => {}, admin) })
    })
    await by('apply').click()
    await by('first-' + first).click()
    await by('apply').click()
    if (first === 'push') {
      await expect.poll(() => writes(page)).toEqual(['on'])
      await expect(by('changes')).toContainText('1')
      expect(sessions).toBe(0)
      await by('apply').click()
    }
    await expect.poll(() => sessions).toBe(1)
    await expect(by('later')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('mmk.webKey'))).toBeNull()
    await by('later').click()
    await expect(by('changes')).toContainText(first === 'push' ? '1' : '2')
    await by('apply').click()
    if (first === 'link') {
      await by('first-link').click()
      await by('apply').click()
    }
    await expect.poll(() => sessions).toBe(2)
    await expect.poll(() => page.evaluate(() => localStorage.getItem('mmk.webKey'))).toBe('viewer-test')
    expect(await writes(page)).toEqual(first === 'push' ? ['on'] : [])
    if (first === 'link') await expect(by('push-reminder')).toBeVisible()
  })
}
