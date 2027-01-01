import { readFileSync } from 'node:fs'
import { chooseTool, expect, open, test } from './lib'
test('unprivileged viewers can edit device preferences but cannot reach local commands', async ({ page }) => {
  await open(page, { viewer: true, hash: '#/meter' })
  await chooseTool(page, 'settings')
  const by = (id: string) => page.getByTestId(id)
  for (const key of ['swap', 'tab-dev', 'tab-web', 'open-widgets', 'port', 'tray']) await expect(by(key)).toHaveCount(0)
  await by('tab-combat').click()
  await by('personal').click()
  await by('apply').click()
  await expect(by('apply')).toBeDisabled()
  await by('close-settings').click()
  await expect(by('scope')).toHaveAttribute('aria-pressed', 'true')
})

test('pasting a link validates on the destination before changing session or preferences', async ({ page }) => {
  const roles: string[] = [],
    sessions: string[] = []
  await page.route('**/api/web_role', (route) => {
    roles.push(route.request().headers()['x-mmk-key']!)
    return route.fulfill({ json: false })
  })
  await page.route('**/api/session', (route) => {
    sessions.push(route.request().url())
    return route.fulfill({ status: 401 })
  })
  await open(page, { viewer: true })
  await chooseTool(page, 'settings')
  const by = (s: string) => page.getByTestId(s)
  await by('tab-link').click()
  await by('reconnect').click()
  await by('address').fill('not a pairing link')
  await by('stage-link').click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(roles).toEqual([])
  await by('address').fill(new URL('/#k=offline-example', page.url()).href)
  await by('stage-link').click()
  await expect(by('address')).toHaveCount(0)
  expect(roles).toEqual(['offline-example'])
  expect(sessions).toEqual([])
  await by('close-settings').click()
  await by('discard').click()
  expect(await page.evaluate(() => localStorage.getItem('mmk.webKey'))).toBeNull()
  expect(sessions).toHaveLength(0)
})

test('a cross-site check uses the destination pairing page with no source session', async ({ page, context }) => {
  const target = 'https://viewer.invalid'
  const calls: string[] = []
  await context.route(target + '/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/favicon.png' && !url.search) return route.fulfill({ status: 204 })
    calls.push(url.pathname + url.search)
    if (url.pathname === '/pair.html' || url.pathname === '/pair.js') {
      return route.fulfill({
        contentType: url.pathname.endsWith('html') ? 'text/html' : 'application/javascript',
        body: readFileSync(new URL('../../src/public' + url.pathname, import.meta.url)),
      })
    }
    if (url.pathname === '/api/web_role') {
      expect(request.headers()['x-mmk-key']).toBe('target-only')
      expect(request.headers().cookie).toBeUndefined()
      expect(request.postData()).toBe('{}')
      return route.fulfill({ json: false })
    }
    return route.abort()
  })
  await open(page, { viewer: true })
  await page.evaluate(() => localStorage.setItem('mmk.webKey', 'original'))
  await chooseTool(page, 'settings')
  const by = (id: string) => page.getByTestId(id)
  await by('tab-link').click()
  await by('reconnect').click()
  await by('address').fill(target + '/#k=target-only')
  await by('stage-link').click()
  await expect(by('address')).toHaveCount(0, { timeout: 15000 })
  await by('apply').click()
  await expect(by('first-link')).toBeVisible()
  expect(calls).toEqual(['/pair.html', '/pair.js', '/api/web_role'])
  expect(await page.evaluate(() => localStorage.getItem('mmk.webKey'))).toBe('original')
  await by('order-cancel').click()
})
