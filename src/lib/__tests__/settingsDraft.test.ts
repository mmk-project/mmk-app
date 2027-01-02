import { describe, expect, it } from 'vitest'
import { activeRegion } from '@/lib/i18n'
import { settingsGroups, settingsTabs } from '@/components/settingsFields'
import { settingsValues, createDraft, displayPatch, configPatch } from '@/components/settingsDraft'
import { risksFor } from '@/components/settingsRisks'
import { DEFAULT_CONFIG, DEFAULT_PREFS } from '@/types'

const settings = () => ({
  ...settingsValues(DEFAULT_CONFIG, DEFAULT_PREFS),
  days: 30,
  tray: false,
  web: true,
  webPort: 16800,
  port: 16000,
  admin: true,
  tailscale: false,
  updateRate: '10',
  units: 'cjk',
})

describe('settings drafts', () => {
  it.each(['local', 'host', 'viewer'] as const)('credits MMDtw in a read-only About row on %s', (target) => {
    const caps = { manage: true, push: 'unknown' as const, awake: false, capturing: true }
    for (const locale of ['zh-TW', 'en', 'ja'] as const) {
      const credits = (region: 'jp' | 'tw' | null) => {
        activeRegion.value = region
        return settingsGroups('about', target, locale, caps, true)
          .flatMap((group) => group.rows)
          .filter((row) => row.label.includes('MMDtw'))
      }
      expect(credits('tw')).toMatchObject([{ kind: 'info' }])
      if (locale === 'zh-TW') expect(credits('tw')[0]?.label).toBe('感謝 MMDtw 提供通往深淵的黑色坑洞時段預測。')
      expect(credits('jp')).toEqual([])
      expect(credits(null)).toEqual([])
    }
  })

  it.each(['local', 'host'] as const)(
    'places %s test notifications in Advanced and delivery in Notifications',
    (target) => {
      const caps = { manage: true, push: 'unknown' as const, awake: false, capturing: true }
      const notify = settingsGroups('notify', target, 'zh-TW', caps, true)
      expect(notify.flatMap((group) => group.rows.map((row) => row.key))).toEqual([
        'notice',
        'quiet',
        'range',
        'channels',
      ])
      for (const canTrial of [true, false]) {
        const advanced = settingsGroups('dev', target, 'zh-TW', caps, true, canTrial)
        expect(advanced.find((group) => group.title === '通知')).toMatchObject({
          icon: 'bell',
          rows: [
            {
              kind: 'action',
              key: 'trial',
              disabled: !canTrial,
              hint: canTrial ? '使用通知細項中已選的所有管道。' : '請先選擇通知管道。',
            },
          ],
        })
      }
    },
  )

  it.each(['local', 'host'] as const)('keeps rift channels and lead without character or hour filters on %s', (target) => {
    const source = settings()
    const draft = createDraft(target, source)
    expect(draft.value).toMatchObject({
      channels7: 3,
      lead7: 5,
      summonCharacters: '',
    })
    expect(draft.value).not.toHaveProperty('abyssCharacters')
    expect(draft.value).not.toHaveProperty('abyssFirstMinute')
    expect(draft.value).not.toHaveProperty('abyssLastMinute')
    for (const lead of [0, 60]) {
      draft.input('lead7', String(lead))
      expect(configPatch(draft.batch()!.changes, [])).toEqual({
        notify: {
          abyss: { leadMins: lead },
        },
      })
    }
    draft.accept()
    draft.input('lead7', '61')
    expect(draft.batch()).toBeUndefined()
    draft.set('channels7', 0)
    expect(draft.enabled('lead7')).toBe(false)
    expect(draft.batch()?.changes.channels7).toBe(0)
    draft.set('channels7', 3)
    expect(draft.value.lead7).toBe(60)
  })
  it.each([
    ['zh-TW', '分享遊戲資訊（如：紫洞）給其他玩家。', '目前無法分享。'],
    ['en', 'Share game information such as rift times with other players.', 'Sharing is unavailable.'],
    ['ja', '紫の穴の時刻など、ゲームの情報を他のプレイヤーと共有します。', '現在は共有できません。'],
  ] as const)('adds a status to the %s sharing hint only when unavailable', (locale, hint, unavailable) => {
    const caps = { manage: true, push: 'unknown' as const, awake: false, capturing: true }
    for (const abyssReporting of [undefined, 'off', 'waiting', 'active', 'unavailable'] as const) {
      const groups = settingsGroups('system', 'local', locale, { ...caps, abyssReporting }, true)
      const share = groups.flatMap((group) => group.rows).find((row) => row.key === 'abyssShare')
      expect(share?.hint).toBe(abyssReporting === 'unavailable' ? `${hint} ${unavailable}` : hint)
    }
  })

  it('requires independent desktop consent, including when notifications are off', () => {
    const local = createDraft('local', settings())
    expect(local.value).toMatchObject({ abyssShare: false })
    expect(local.value).not.toHaveProperty('abyssSubscribe')
    const caps = { manage: true, push: 'unknown' as const, awake: false, capturing: true }
    for (const target of ['local', 'host', 'viewer'] as const) {
      const groups = settingsGroups('system', target, 'zh-TW', caps, false)
      const switches = groups.flatMap((g) => g.rows.filter((r) => r.key === 'abyssShare'))
      expect(switches).toHaveLength(target === 'local' ? 1 : 0)
      if (target === 'local') {
        expect(groups[0]!.rows).toContain(switches[0])
        expect(switches[0]).toMatchObject({ kind: 'switch', label: '匿名共享遊戲資訊' })
      }
    }
    local.set('abyssShare', true)
    expect(configPatch(local.batch()!.changes, [])).toEqual({ abyssShare: true })
    local.accept()
    local.set('notice', false)
    local.set('abyssShare', false)
    expect(configPatch(local.batch()!.changes, [])).toEqual({
      abyssShare: false,
      notify: { enabled: false },
    })
    for (const target of ['host', 'viewer'] as const) {
      const remote = createDraft(target, settings())
      remote.set('abyssShare', true)
      expect(remote.batch()?.changes).toEqual({})
    }
    const viewer = createDraft('viewer', settings())
    viewer.set('pops', true)
    expect(viewer.enabled('abyss')).toBe(true)
    expect(viewer.enabled('channels7')).toBe(false)
  })
  it('keeps hourly eligibility separate from channels and other reminders', () => {
    const caps = { manage: true, push: 'unknown' as const, awake: false, capturing: true }
    for (const target of ['local', 'host'] as const) {
      const groups = settingsGroups('notify', target, 'zh-TW', caps, true)
      expect(groups.map((g) => g.title)).toEqual(['通知設定', '通知細項'])
      expect(groups[0]!.rows[0]!.key).toBe('notice')
      const draft = createDraft(target, settings())
      expect(draft.value.summonCharacters).toBe('')
      draft.set('summonCharacters', '101,9007199254740993')
      expect(configPatch(draft.batch()!.changes, [])).toEqual({
        notify: { summonCharacters: ['101', '9007199254740993'] },
      })
      draft.set('channels6', 0)
      expect(draft.enabled('summonCharacters')).toBe(false)
      expect(draft.value.summonCharacters).toBe('101,9007199254740993')
      draft.set('channels6', 3)
      draft.set('notice', false)
      expect(draft.enabled('summonCharacters')).toBe(false)
    }
    const viewer = createDraft('viewer', settings())
    expect(viewer.enabled('summonCharacters')).toBe(false)
    viewer.set('pops', true)
    expect(viewer.enabled('summonCircle')).toBe(true)
    expect(configPatch({ summonCharacters: '' }, [])).toEqual({ notify: { summonCharacters: [] } })
  })
  it.each(['local', 'host'] as const)('keeps summon hours in the %s draft and applies midnight', (target) => {
    const draft = createDraft(target, settings())
    const hours = { summonFirstHour: 23, summonLastHour: 0 }
    expect(draft.value).toMatchObject({ summonFirstHour: 8, summonLastHour: 22 })
    draft.set('summonFirstHour', 23)
    draft.set('summonLastHour', 0)
    expect(draft.count).toBe(2)
    for (const key of ['summonFirstHour', 'summonLastHour'] as const) {
      draft.set('channels6', 0)
      expect(draft.enabled(key)).toBe(false)
      draft.set(key, 11)
      draft.set('channels6', 3)
      draft.set('notice', false)
      expect(draft.enabled(key)).toBe(false)
      draft.set(key, 12)
      draft.set('notice', true)
      expect(draft.enabled(key)).toBe(true)
    }
    expect(draft.batch()).toEqual({ target, changes: hours })
    expect(configPatch(draft.batch()!.changes, [])).toEqual({ notify: hours })
    draft.accept()
    expect(draft.count).toBe(0)
    const saved = { ...DEFAULT_CONFIG, notify: { ...DEFAULT_CONFIG.notify, ...hours } }
    const reopened = createDraft(target, settingsValues(saved, DEFAULT_PREFS))
    expect(reopened.value).toMatchObject(hours)
    reopened.set('summonFirstHour', 0)
    expect(configPatch(reopened.batch()!.changes, [])).toEqual({ notify: { summonFirstHour: 0 } })
    reopened.set('summonFirstHour', 23)
    expect(reopened.count).toBe(0)
  })
  it('keeps host summon hours out of viewer preferences', () => {
    const viewer = createDraft('viewer', settings())
    for (const key of ['summonFirstHour', 'summonLastHour'] as const) {
      expect(viewer.enabled(key)).toBe(false)
      viewer.set(key, 0)
    }
    expect(viewer.batch()).toEqual({ target: 'viewer', changes: {} })
  })
  it.each(['local', 'host', 'viewer'] as const)('places units after language in General for %s', (target) => {
    const caps = { manage: target !== 'viewer', push: 'unknown' as const, awake: true, capturing: true }
    const tabs = settingsTabs(target, caps.awake)
    expect(tabs).not.toContain('display')
    for (const desktop of [true, false]) {
      const groups = settingsGroups('system', target, 'zh-TW', caps, desktop)
      const general = groups[0]!
      expect(general.title).toBe('一般')
      expect(general.deviceOnly).toBeFalsy()
      expect(general.rows.slice(0, 2)).toMatchObject([
        { key: 'language', kind: 'select' },
        { key: 'units', kind: 'radio' },
      ])
      expect(general.rows[1]!.hint).toBe(target === 'host' ? '僅套用於這台裝置' : undefined)
      expect(groups).toHaveLength(target === 'viewer' ? 1 : 2)
      expect(groups.flatMap((g) => g.rows.map((r) => r.key))).not.toContain('hideMembership')
      if (target === 'viewer') expect(general.rows.some((r) => r.key === 'nav')).toBe(desktop)
      const rates = tabs.flatMap((tab) =>
        settingsGroups(tab, target, 'zh-TW', caps, desktop)
          .filter((g) => g.rows.some((r) => r.key === 'updateRate'))
          .map((g) => [tab, g.title]),
      )
      expect(rates).toEqual(target === 'viewer' ? [] : [['system', '一般']])
    }
  })

  it('offers one host rate selector and an integer frame window from 1 to 100', () => {
    const caps = { manage: true, push: 'unknown' as const, awake: false, capturing: true }
    const all = (['system', 'combat'] as const).flatMap((tab) =>
      settingsGroups(tab, 'local', 'zh-TW', caps, true).flatMap((g) => g.rows),
    )
    const rate = all.find((r) => r.key === 'updateRate')
    expect(rate?.kind === 'select' && rate.choices.map((c) => c.value)).toEqual([
      '10',
      '15',
      '30',
      '60',
      'display',
      'unlimited',
    ])
    expect(all.some((r) => r.key === 'detail')).toBe(false)
    expect(all.find((r) => r.key === 'smooth')).toMatchObject({ kind: 'number', unit: '幀' })
    const draft = createDraft('local', settings())
    for (const n of ['0', '1.5', '101']) {
      draft.input('smooth', n)
      draft.check('smooth')
      expect(draft.errors.smooth).toBeDefined()
    }
    for (const n of [1, 100]) {
      draft.input('smooth', String(n))
      draft.check('smooth')
      expect(draft.errors.smooth).toBeUndefined()
      expect(displayPatch(draft.batch()!.changes)).toMatchObject({ smoothFrames: n })
    }
    expect(configPatch({ updateRate: 'display' }, [])).toEqual({ updateRate: 'display' })
  })

  it('keeps the baseline until a confirmed batch succeeds and counts differences once', () => {
    const sample = settings()
    const d = createDraft('local', sample)
    d.input('days', '8')
    d.input('days', '7')
    d.set('tray', true)
    expect(d.count).toBe(2)
    expect(d.batch()).toEqual({ target: 'local', changes: { days: 7, tray: true } })
    expect(d.base.days).toBe(30)
    expect(sample.days).toBe(30)
    d.set('tray', false)
    expect(d.count).toBe(1)
    d.input('days', '30')
    expect(d.count).toBe(0)
    d.input('days', '7')
    d.accept()
    expect(d.count).toBe(0)
    expect(d.base.days).toBe(7)
  })
  it('keeps the last valid number when a dependent field becomes unavailable', () => {
    const d = createDraft('local', settings())
    d.input('webPort', '17200')
    d.input('webPort', '70000')
    expect(d.errors.webPort).toBeUndefined()
    expect(d.validate()).toBe('webPort')
    expect(d.errors.webPort).toBe('max')
    expect(d.batch()).toBeUndefined()
    d.set('web', false)
    expect(d.validate()).toBeUndefined()
    expect(d.value.webPort).toBe(17200)
    expect(d.raw.webPort).toBeUndefined()
    expect(d.errors.webPort).toBeUndefined()
    d.set('web', true)
    d.input('webPort', '1023')
    expect(d.validate()).toBe('webPort')
    d.input('webPort', '1024')
    expect(d.errors.webPort).toBeUndefined()
  })
  it('filters unauthorized edits and keeps device preferences out of server writes', () => {
    const sample = settings()
    const viewer = createDraft('viewer', sample)
    viewer.set('web', false)
    viewer.input('port', '1')
    expect(viewer.count).toBe(0)
    const remote = createDraft('host', sample)
    remote.set('nic', 'wifi')
    remote.set('web', false)
    remote.set('admin', false)
    remote.input('webPort', '3')
    remote.set('units', 'en')
    remote.set('updateRate', '30')
    expect(remote.batch()).toEqual({ target: 'host', changes: { updateRate: '30' }, device: { units: 'en' } })
    expect(viewer.value.units).toBe('cjk')
  })
  it('rejects the entire batch for a blank or out-of-range value on another tab', () => {
    const d = createDraft('local', settings())
    d.input('port', '0')
    d.input('days', '')
    expect(d.validate()).toBe('port')
    expect(d.errors).toMatchObject({ port: 'min', days: 'integer' })
    d.input('port', '65535')
    expect(d.validate()).toBe('days')
    expect(d.batch()).toBeUndefined()
  })
})

it('combines actual consequences once and skips no-op changes', () => {
  const d = createDraft('local', settings())
  d.set('region', 'tw')
  d.set('nic', 'wifi')
  d.input('port', '16001')
  expect(risksFor(d, false)).toEqual([])
  d.set('region', 'jp')
  d.input('days', '7')
  d.set('admin', false)
  d.set('tailscale', true)
  expect(risksFor(d, true)).toEqual(['region', 'nic', 'port', 'days', 'tailscale', 'admin'])
  d.set('web', false)
  expect(risksFor(d, true)).toEqual(['region', 'nic', 'port', 'days', 'web', 'admin'])
})
