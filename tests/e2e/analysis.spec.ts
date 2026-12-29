import { BOSS, BOSS2, CALC, EFFECTS, expect, fixture, fits, go, open, replay, test } from './lib'

for (const id of [BOSS, BOSS2, CALC, EFFECTS]) {
  test('fight ' + id + ' keeps the largest hit and timeline sequence tied to the selected actor', async ({ page }) => {
    const source = fixture(id)
    const hits = source.hits[0]!.log.hits
    const max = hits.reduce((a, b) => (a.amount >= b.amount ? a : b))
    const actor = source.frames.at(-1)!.view.actors.find((a) => a.id === source.hits[0]!.who[0])!
    const by = (key: string) => page.getByTestId(key)
    await open(page, { fights: [id] })
    await replay(page, id)
    await go(page, '#/analysis')
    await by('ranking').getByRole('button', { name: actor.name!, exact: true }).first().click()
    await expect(by('fight-player')).toHaveValue(actor.name!)
    await expect(by('combat-team').getByTestId('damage')).toHaveAttribute(
      'title',
      source.summary.total.toLocaleString('en-US'),
    )
    await page.getByRole('tab', { name: '逐擊分析' }).click()
    await expect(by('total')).toHaveText(max.amount.toLocaleString('en-US'))
    await expect(by('hit-detail')).toHaveAttribute('data-seq', String(max.seq))
    if (max.calc) await expect(by('actual').first()).toHaveText(max.amount.toLocaleString('en-US'))
    const slider = by('hit-index')
    await slider.press('Home')
    await expect(page.getByRole('button', { name: '上一擊' })).toBeDisabled()
    await expect(by('hit-detail')).toHaveAttribute('data-seq', String(hits[0]!.seq))
    await page.getByRole('button', { name: '下一擊' }).click()
    await expect(by('hit-detail')).toHaveAttribute('data-seq', String(hits[1]!.seq))
    await by('hit-dots').press('End')
    await expect(slider).toHaveAttribute('aria-valuenow', String(hits.length))
    await expect(page.getByRole('button', { name: '下一擊' })).toBeDisabled()
    await page.getByRole('tab', { name: '走勢' }).click()
    await by('skill-row').first().getByTestId('skill-damage').click()
    await expect(by('hit-panel')).toBeVisible()
    await expect(by('hit-panel').getByRole('button', { name: '看全部' })).toBeVisible()
    await fits(page)
  })
}

test('comparing five actors, searching, expanding summons and brushing preserve independent selections', async ({
  page,
}) => {
  await open(page)
  await replay(page, BOSS)
  await go(page, '#/analysis')
  const by = (s: string) => page.getByTestId(s)
  const choices = by('combat-actor').getByRole('checkbox')
  for (let i = 0; i < 5; i++) await choices.nth(i).click()
  await expect(choices.nth(5)).toBeDisabled()
  await by('summons').first().click()
  await by('combat-pet').first().getByTestId('damage').click()
  await expect(by('combat-pet').first()).toHaveAttribute('data-viewing', 'true')
  await by('fight-player').click()
  await by('fight-player').fill('珠刀')
  await page.getByRole('option').filter({ hasText: '珠刀' }).first().click()
  await expect(by('fight-player')).toHaveValue('珠刀')
  await by('fight-trend').press('Home')
  await by('fight-trend').press('Shift+ArrowRight')
  await expect(by('clear-range')).toBeVisible()
  await by('clear-range').click()
  await expect(by('compared')).toHaveCount(5)
  await by('combat-team').getByTestId('damage').click()
  await expect(by('combat-team')).toHaveAttribute('data-viewing', 'true')
})

test('replay speed, clock and pause stay synchronized through analysis and back to live', async ({ page }) => {
  await open(page)
  await replay(page, BOSS)
  const by = (s: string) => page.getByTestId(s)
  await by('speed').click()
  await page.getByRole('option').nth(1).click()
  await expect(by('speed')).toContainText('2')
  await by('position').press('Home')
  await expect(by('position')).toHaveAttribute('aria-valuenow', '0')
  const start = await by('clock').innerText()
  await by('play').click()
  await expect(by('clock')).not.toHaveText(start)
  await by('play').click()
  const stopped = await by('clock').innerText()
  await go(page, '#/analysis')
  await expect(by('clock')).toHaveText(stopped)
  await expect(by('play')).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: '回到即時' }).click()
  await expect(by('seek')).toHaveCount(0)
})

test('history selection, deletion cancellation and confirmed removal respect viewer permissions', async ({ page }) => {
  await open(page, { fights: [BOSS, CALC] })
  const by = (s: string) => page.getByTestId(s)
  await by('history').click()
  await expect(by('view-102')).toBeVisible()
  if (page.viewportSize()!.width < 900) {
    await expect(by('check-102')).toHaveCount(0)
    await expect(by('export-102')).toHaveCount(0)
    await by('view-102').click()
    await expect(by('play')).toBeVisible()
    return
  }
  await by('check-102').click()
  await by('remove').click()
  await by('cancel-delete').click()
  await expect(by('checked')).toHaveCount(1)
  await by('remove').click()
  await by('confirm-delete').click()
  await expect(by('view-102')).toHaveCount(0)
  await expect(by('view-200')).toBeVisible()
})
