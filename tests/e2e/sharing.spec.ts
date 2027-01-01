import { chooseTool, expect, open, test } from './lib'

test('first-start sharing shows a brief prompt with three choices', async ({ page }) => {
  await open(page, { viewer: false, firstRun: true, fights: [] })
  const prompt = page.getByRole('alertdialog', { name: '要匿名共享遊戲資訊嗎？' })
  await expect(prompt).toHaveAccessibleDescription(
    '共享遊戲資訊(如: 紫洞開放時間)，協助其他玩家即時收到通知。 不分享也能接收通知，隨時可於設定中變更。',
  )
  await expect(prompt.getByRole('button')).toHaveCount(3)
  await expect(page.getByTestId('sharing-later')).toBeFocused()
  await expect(page.getByTestId('sharing-decline')).toBeVisible()
  await expect(page.getByTestId('sharing-allow')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(prompt).toHaveCount(0)
})

test('a sharing grant waits for saving in both recovery messages until the retry succeeds', async ({ page }) => {
  const by = (id: string) => page.getByTestId(id)
  await open(page, { viewer: false, fights: [] })
  await chooseTool(page, 'settings')
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType('resource')
      .find((e) => new URL(e.name).pathname === '/src/lib/backend.ts')!.name
    const { api } = (await import(url)) as typeof import('../../src/lib/backend')
    const settings = api.settings
    api.settings = async (request) => {
      const reply = await settings(request)
      if (!reply.record || request.operation === 'save') return reply
      return { ...reply, outcome: 'partial', record: { ...reply.record, config: 'failed', prefs: '' } }
    }
  })
  await by('abyssShare').click()
  await by('apply').click()
  const pending = '共享授權未儲存，尚未生效'
  await expect(page.getByRole('alertdialog')).toHaveAccessibleName(pending)
  await by('later').click()
  await expect(by('changes')).toHaveText(pending)
  await by('apply').click()
  await by('resume').click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(by('apply')).toBeDisabled()
  await expect(by('changes')).not.toContainText(pending)
  await expect(by('abyssShare')).toHaveAttribute('aria-checked', 'true')

  // Revoking permission takes effect immediately, even when saving fails.
  await by('abyssShare').click()
  await by('apply').click()
  await expect(page.getByRole('alertdialog')).toHaveAccessibleName('已生效，但儲存失敗')
})

test('the first-start choice is local, immediate, and reversible in System settings', async ({ page }) => {
  const by = (id: string) => page.getByTestId(id)
  await open(page, { viewer: false, firstRun: true, fights: [] })
  await expect(by('sharing-later')).toBeFocused()
  await by('sharing-allow').click()
  await expect(by('sharing-allow')).toHaveCount(0)
  await expect(by('drawer')).toHaveCount(0)
  await chooseTool(page, 'settings')
  await expect(by('abyssShare')).toHaveAccessibleName('匿名共享遊戲資訊')
  await expect(by('abyssShare')).toHaveAttribute('aria-checked', 'true')
  await by('abyssShare').click()
  await by('close-settings').click()
  await by('discard').click()
  await expect(by('drawer')).toHaveCount(0)
  await chooseTool(page, 'settings')
  await expect(by('abyssShare')).toHaveAttribute('aria-checked', 'true')
  await by('abyssShare').click()
  await by('apply').click()
  await expect(by('apply')).toBeDisabled()
  await by('close-settings').click()
  await expect(by('drawer')).toHaveCount(0)
  await chooseTool(page, 'settings')
  await expect(by('abyssShare')).toHaveAttribute('aria-checked', 'false')
  await by('tab-notify').click()
  await expect(by('channels').last().getByRole('button')).toHaveCount(5)
  await expect(by('abyssShare')).toHaveCount(0)

  await open(page, { viewer: true, hostSettings: true, firstRun: true, fights: [] })
  await expect(by('drawer')).toHaveCount(0)
  await chooseTool(page, 'settings')
  await by('swap').click()
  await expect(by('tab-system')).toBeVisible()
  await expect(by('sharing-allow')).toHaveCount(0)
  await expect(by('abyssShare')).toHaveCount(0)
})

test('deferring the question never grants sharing and keeps notification settings reachable', async ({ page }) => {
  const by = (id: string) => page.getByTestId(id)
  await open(page, { viewer: false, firstRun: true, fights: [] })
  await by('sharing-later').click()
  await expect(by('sharing-allow')).toHaveCount(0)
  await chooseTool(page, 'settings')
  await expect(by('abyssShare')).toHaveAttribute('aria-checked', 'false')
  await by('close-settings').click()
  await expect(by('sharing-allow')).toHaveCount(0)
  await page.reload()
  await expect(by('sharing-later')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(by('sharing-allow')).toHaveCount(0)
  await page.reload()
  await by('sharing-decline').click()
  await expect(by('sharing-allow')).toHaveCount(0)
  await chooseTool(page, 'settings')
  await expect(by('abyssShare')).toHaveAttribute('aria-checked', 'false')
  await by('tab-notify').click()
  await expect(by('notice')).toHaveAttribute('aria-checked', 'true')
  await expect(by('lead7')).toBeEnabled()
})
