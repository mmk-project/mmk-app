import { L } from "./text"
import { app, type WithE2e, DUNGEON, expect, open, show, test, toAnalysis } from './lib'

test('a legacy unreadable flag has no whole-fight warning', async ({ page }) => {
  await open(page, { fights: [DUNGEON] })
  await show(page, DUNGEON)
  await expect(page.getByTestId('personal-only')).toHaveCount(0)
  await toAnalysis(page)
  await expect(page.getByTestId('personal-only')).toHaveCount(0)
})

test('scope10 host setting gates the switch and preserves each device preference', async ({ page }) => {
  await open(page)
  await app(page)
  const summary = page.getByRole('switch', {name:L('common.summaryCardsCountOnly')})
  await expect(summary).toHaveCount(0)
  const viewer=await page.evaluate(() => new URLSearchParams(location.search).has('viewer'))
  if (!viewer) {
    await page.evaluate(() => (location.hash = '#/settings'))
    await page.getByRole('tab', { name: L('common.combat') }).click()
    await page.getByRole('switch', { name: L('settings.fights.estimateTeammateDps') }).click()
    await page.getByRole('button', { name: L('settings.general.save') }).click()
    await expect(page.getByRole('status').filter({ hasText: L('settings.general.saved') })).toBeVisible()
    await page.getByRole('button', { name: L('common.close') }).click()
    await expect(summary).toBeVisible()
  }
  await page.evaluate(v=>{(window as unknown as WithE2e).__e2e.prefs.personal=v},viewer)
  for (const enabled of [true, false, true, false]) {
    await page.evaluate(({enabled})=>{
      const {app}=(window as unknown as WithE2e).__e2e
      app.config = {...app.config!,estimateTeammateDps:enabled}
    },{enabled})
    await expect(summary).toHaveCount(enabled?1:0)
    expect(await page.evaluate(()=>(window as unknown as WithE2e).__e2e.prefs.personal)).toBe(viewer)
  }
})
