import { afterEach, describe, expect, it } from 'vitest'
import { setGameTerms } from '../gameTerms'
import { gameRegion, setLangPref, t } from '../i18n'

afterEach(() => {
  setGameTerms({})
  gameRegion.value = null
  setLangPref('auto')
})

describe('the client’s own words for labels', () => {
  it('replace our translation where the UI is in the client’s language', () => {
    gameRegion.value = 'jp'
    setLangPref('ja')
    const ours = t('common.bag')
    const other = t('quests.quests')
    setGameTerms({ cat_bag: 'ゲームの言葉' })
    expect(t('common.bag')).toBe('ゲームの言葉')
    expect(t('quests.quests')).toBe(other) // no word given for it: ours
    setGameTerms({})
    expect(t('common.bag')).toBe(ours)
  })

  it('are not shown in another language than the client’s', () => {
    gameRegion.value = 'jp'
    setLangPref('en')
    const en = t('common.bag')
    setGameTerms({ cat_bag: 'zz' })
    expect(t('common.bag')).toBe(en)
    setLangPref('ja')
    gameRegion.value = 'tw'
    expect(t('common.bag')).not.toBe('zz') // a zh word is not for a ja UI
  })

  it('leave unknown ids and empty words out, and say a label as the client does in its own language', () => {
    gameRegion.value = 'tw'
    setLangPref('zh-TW')
    setGameTerms({ nope: 'x', cat_bag: '' })
    expect(t('common.bag')).toBe('背包')
    setGameTerms({ cat_bag: '背囊' })
    expect(t('common.bag')).toBe('背囊')
  })
})
