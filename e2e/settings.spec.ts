// The settings page: saving stays on the page, in the tab it was in, and says it saved.
import { expect, open, test } from './lib'
import { L } from './text'

test('saving keeps the settings open', async ({ page }) => {
  await open(page)
  test.skip(await page.evaluate(() => new URLSearchParams(location.search).has('viewer')), 'viewers have no settings')
  await page.evaluate(() => (location.hash = '#/settings'))
  await page.getByRole('tab', { name: L('common.display') }).click()
  await expect(page.getByRole('tab', { selected: true })).toHaveCSS('box-shadow', /-2px 0px 0px 0px/)
  const toggle = page.getByRole('switch', { name: L('settings.general.startInTray') })
  const was = await toggle.getAttribute('aria-checked')
  await toggle.click()
  await page.getByRole('button', { name: L('settings.general.save') }).click()
  await expect(page.getByRole('status').filter({ hasText: L('settings.general.saved') })).toBeVisible()
  expect(await page.evaluate(() => location.hash)).toBe('#/settings')
  await expect(page.getByRole('tab', { name: L('common.display') })).toHaveAttribute('aria-selected', 'true')
  await expect(toggle).not.toHaveAttribute('aria-checked', was ?? '')
  // Changed again: no longer saved.
  await toggle.click()
  await expect(page.getByRole('status').filter({ hasText: L('settings.general.saved') })).toHaveCount(0)
  await page.getByRole('button', { name: L('common.close') }).click()
  await expect.poll(() => page.evaluate(() => location.hash)).not.toBe('#/settings')
})

test('a change that starts capture again is said before saving, and others are not', async ({ page }) => {
  await open(page)
  test.skip(await page.evaluate(() => new URLSearchParams(location.search).has('viewer')), 'viewers have no settings')
  await page.evaluate(() => (location.hash = '#/settings'))
  const note = page.getByRole('status').filter({ hasText: L('settings.capture.restartsOnSave') })
  // A setting capture does not use (the change that restarted capture in 0.1.0 was one of the notices').
  await page.getByRole('tab', { name: L('common.display') }).click()
  await page.getByRole('switch', { name: L('settings.general.startInTray') }).click()
  await expect(note).toHaveCount(0)
  // The port: capture starts again.
  await page.getByRole('tab', { name: L('settings.tab.capture') }).click()
  const port = page.getByRole('spinbutton', { name: L('settings.general.serverPort') })
  await port.fill(String(Number(await port.inputValue()) + 1))
  await expect(note).toBeVisible()
  await page.getByRole('button', { name: L('settings.general.save') }).click()
  await expect(page.getByRole('status').filter({ hasText: L('settings.general.saved') })).toBeVisible()
  await expect(note).toHaveCount(0)
})

test('the overlay tab: the panels’ rate is one of four, 30 at first, and kept once saved', async ({ page }) => {
  await open(page)
  test.skip(await page.evaluate(() => new URLSearchParams(location.search).has('viewer')), 'viewers have no settings')
  const settings = async () => {
    await page.evaluate(() => (location.hash = '#/settings'))
    await page.getByRole('tab', { name: L('settings.overlay.title') }).click()
    return page.getByRole('combobox', { name: L('settings.overlay.fps') })
  }
  const fps = await settings()
  await expect(fps).toHaveText(L('settings.overlay.fpsOption', { n: 30 }))
  await fps.click()
  const rates = page.getByRole('option')
  await expect(rates).toHaveText([10, 15, 30, 60].map((n) => L('settings.overlay.fpsOption', { n })))
  await rates.filter({ hasText: L('settings.overlay.fpsOption', { n: 15 }) }).click()
  await page.getByRole('button', { name: L('settings.general.save') }).click()
  await expect(page.getByRole('status').filter({ hasText: L('settings.general.saved') })).toBeVisible()
  // Away and back: the page reads the settings again.
  await page.getByRole('button', { name: L('common.close') }).click()
  await expect.poll(() => page.evaluate(() => location.hash)).not.toBe('#/settings')
  await expect(await settings()).toHaveText(L('settings.overlay.fpsOption', { n: 15 }))
})

test('the overlay tab: the mouse hook is off at first, and kept once turned on', async ({ page }) => {
  await open(page)
  test.skip(await page.evaluate(() => new URLSearchParams(location.search).has('viewer')), 'viewers have no settings')
  const settings = async () => {
    await page.evaluate(() => (location.hash = '#/settings'))
    await page.getByRole('tab', { name: L('settings.overlay.title') }).click()
    return page.getByRole('switch', { name: L('settings.overlay.mouseHook') })
  }
  const hook = await settings()
  await expect(hook).toHaveAttribute('aria-checked', 'false')
  // What it does and that its effect on the game's anti-cheat is unknown, beside it.
  await expect(page.getByText(L('settings.overlay.mouseHookHint'))).toBeVisible()
  await hook.click()
  await page.getByRole('button', { name: L('settings.general.save') }).click()
  await expect(page.getByRole('status').filter({ hasText: L('settings.general.saved') })).toBeVisible()
  await page.getByRole('button', { name: L('common.close') }).click()
  await expect.poll(() => page.evaluate(() => location.hash)).not.toBe('#/settings')
  await expect(await settings()).toHaveAttribute('aria-checked', 'true')
})
