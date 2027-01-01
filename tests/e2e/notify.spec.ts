import { chooseTool, emit, expect, open, test } from './lib'
test('notification history separates upcoming items and records read state across reloads', async ({ page }) => {
  await open(page)
  const bell = page.getByTestId('bell')
  await expect(bell).toHaveAttribute('data-unread', 'true')
  await bell.click()
  const list = page.getByTestId('notice-list')
  await expect(list).toContainText('精鐵錠')
  await expect(page.getByTestId('upcoming')).toContainText('皮革加工')
  await list.getByRole('button', { name: '全部已讀' }).click()
  await page.keyboard.press('Escape')
  await expect(bell).not.toHaveAttribute('data-unread', 'true')
  await page.reload()
  await expect(bell).toBeVisible()
  await expect(bell).not.toHaveAttribute('data-unread', 'true')
})

test('only three active toasts, no quiet popup, and the list preserves the dismissed items', async ({ page }) => {
  await open(page)
  await expect(page.getByTestId('bell')).toBeVisible()
  for (const n of [1, 2, 3, 4, 5]) {
    await emit(page, 'notify', {
      id: 100 + n,
      at: Date.now() / 1000,
      title: 'Batch ' + n,
      body: 'Ready',
      channels: ['app', 'remote'],
      kind: 'altering',
      character: '',
      failed: [],
      quiet: n === 5,
    })
  }
  const alerts = page.getByTestId('toast')
  await expect(alerts).toHaveCount(3)
  await expect(alerts.last()).toContainText('Batch 4')
  await expect(alerts.filter({ hasText: 'Batch 5' })).toHaveCount(0)
  await alerts.last().getByRole('button').click()
  await expect(alerts).toHaveCount(2)
  await page.getByTestId('bell').click()
  await expect(page.getByTestId('notice-list')).toContainText('Batch 5')
  await page.keyboard.press('Escape')
  await expect(alerts).toHaveCount(0, { timeout: 11000 })
})

test('host notification matrix covers eight event types, five channels, trial details and failed delivery', async ({
  page,
}) => {
  await open(page, { viewer: false, notifyFails: ['app'] })
  await chooseTool(page, 'settings')
  const by = (key: string) => page.getByTestId(key)
  await by('tab-notify').click()
  await expect(by('channels')).toHaveCount(8)
  await expect(by('channels').first().getByRole('button')).toHaveCount(5)
  await by('quiet').click()
  await expect(by('quiet')).toHaveAttribute('aria-checked', 'true')
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .find((e) => new URL(e.name).pathname === '/src/lib/backend.ts')!.name
    const { api } = (await import(url)) as typeof import('../../src/lib/backend')
    const send = api.notifyTry
    const attempts: string[][] = []
    Object.assign(window, { attempts })
    api.notifyTry = (channels) => {
      attempts.push([...channels])
      return send(channels)
    }
  })
  await by('tab-dev').click()
  await by('trial').click()
  await expect(by('trial-result')).toBeVisible()
  await by('trial-details').click()
  await expect(by('trial-rows')).toContainText('APP')
  await expect(by('trial-retry')).toBeEnabled()
  const attempts = () => page.evaluate(() => Reflect.get(window, 'attempts') as string[][])
  expect(await attempts()).toHaveLength(1)
  await by('trial-retry').click()
  await expect.poll(attempts).toHaveLength(2)
  expect(await attempts()).toEqual([
    ['app', 'remote'],
    ['app', 'remote'],
  ])
  await expect(by('trial-result').last()).toBeVisible()
})

test('reopening recalculates elapsed and scheduled times while preserving the unread count', async ({ page }) => {
  const now = Date.parse('2026-12-14T01:00:00Z')
  await page.clock.setFixedTime(now)
  await open(page)
  const bell = page.getByTestId('bell')
  await expect(bell).toHaveText('4')
  await emit(page, 'notify', {
    id: 100,
    kind: 'daily',
    at: now / 1000,
    character: '',
    title: 'Quiet reminder',
    body: 'Reminder',
    quiet: true,
    channels: ['app', 'remote'],
    failed: [],
  })
  await expect(bell).toHaveText('5')
  for (const [minute, scheduled] of [
    [0, '09:25'],
    [20, '09:45'],
  ] as const) {
    await page.clock.setFixedTime(now + minute * 60000)
    await bell.click()
    const sent = page.getByTestId('notice-list').locator('li').filter({ hasText: 'Quiet reminder' }).locator('time')
    await expect(sent).toHaveText(minute ? /20.*分/ : /剛剛/)
    await expect(page.getByTestId('upcoming').locator('li').filter({ hasText: '皮革加工' }).locator('time')).toHaveText(
      scheduled,
    )
    await page.keyboard.press('Escape')
    await expect(bell).toHaveText('5')
  }
})
