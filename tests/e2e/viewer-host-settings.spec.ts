import { chooseTool, expect, open, test, emit } from './lib'
test('remote administration has an explicit scope and no local adapter, debug or key access', async ({ page }) => {
  await open(page, { viewer: true, hostSettings: true })
  await chooseTool(page, 'settings')
  const by = (s: string) => page.getByTestId(s)
  await by('swap').click()
  await expect(page.getByRole('dialog')).toContainText('遠端主機設定')
  await expect(by('nic')).toHaveCount(0)
  await by('tab-web').click()
  await expect(by('viewKey')).not.toBeEnabled()
  await by('tab-dev').click()
  await expect(by('open-folder')).not.toBeEnabled()
  await by('swap').click()
  await expect(by('tab-link')).toBeVisible()
  await expect(by('tab-web')).toHaveCount(0)
})

test('revoking an admin session blocks a pending host preference change', async ({ page }) => {
  await open(page, { viewer: true, hostSettings: true })
  await chooseTool(page, 'settings')
  const by = (s: string) => page.getByTestId(s)
  await by('swap').click()
  const saved = () =>
    page.evaluate(async () => {
      const url = performance
        .getEntriesByType('resource')
        .find((r) => new URL(r.name).pathname === '/src/lib/backend.ts')!.name
      return (await import(url)).api.getConfig()
    })
  const before = await saved()
  await by('tray').click()
  await expect(by('apply')).toBeEnabled()
  await emit(page, 'web-role', false)
  await expect(by('apply')).toHaveCount(0)
  await expect(by('return')).toBeVisible()
  await expect(page.getByRole('dialog')).toContainText('要用管理模式的連結開啟')
  expect(await saved()).toEqual(before)
})
