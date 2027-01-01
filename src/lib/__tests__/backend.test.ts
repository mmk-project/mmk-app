import { describe, expect, it, vi } from 'vitest'
import type { Backend } from '@/lib/backend'

vi.stubGlobal('window', new EventTarget())
const { iconUrl, useBackend, useIconsVersion } = await import('@/lib/backend')

const backend = (icon: Backend['icon']): Backend => ({
  invoke: async () => undefined as never,
  listen: async () => () => {},
  icon,
})

describe('iconUrl', () => {
  it('is the same URL until the icons are known', () => {
    useBackend(backend((kind, name) => `icon://localhost/${kind}/${name}.png`))
    useIconsVersion('')
    expect(iconUrl('field', 'dimensionhole')).toBe('icon://localhost/field/dimensionhole.png')
  })

  it("differs by the client's icons, so an image of the other service is not kept", () => {
    useBackend(backend((kind, name) => `icon://localhost/${kind}/${name}.png`))
    useIconsVersion('5-11948900-1796178964')
    const tw = iconUrl('field', 'dimensionhole')
    useIconsVersion('5-11958174-1795706534')
    const jp = iconUrl('field', 'dimensionhole')
    expect(tw).toBe('icon://localhost/field/dimensionhole.png?v=5-11948900-1796178964')
    expect(jp).not.toBe(tw)
  })

  it('adds to the query of a viewer', () => {
    useBackend(backend((kind, name) => `/icon/${kind}/${name}.png?k=key`))
    useIconsVersion('a b')
    expect(iconUrl('skill', 'x')).toBe('/icon/skill/x.png?k=key&v=a%20b')
  })
})

describe('settings_recovery through the application Backend', () => {
  it.each([true, false])('records only an explicit local first-start choice (%s) and checks a lost reply', async (share) => {
    const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
    const { hostSettings } = await import('@/components/settingsOperations')
    const config = structuredClone(DEFAULT_CONFIG)
    const edits: Record<string, unknown>[] = []
    const app = { admin: true, config }
    const display = { prefs: () => DEFAULT_PREFS, applyPrefs: vi.fn() }
    useBackend({
      ...backend(() => ''),
      invoke: async (cmd, args) => {
        if (cmd === 'get_config') return { ...config, firstStart: true, abyssShare: share, port: 17000 } as never
        if (cmd !== 'set_config') throw new Error(cmd)
        const request = args!.request as Record<string, unknown>
        if (request.operation === 'apply') {
          edits.push(request)
          throw new Error('response lost')
        }
        return {
          next: 'current',
          trusted: true,
          outcome: 'ok',
          record: request.id ? { ...request, config: 'ok', applied: true } : null,
        } as never
      },
    })
    const local = hostSettings(app, display)
    expect(await local.answerSharing(share)).toBe('ok')
    expect(edits).toHaveLength(1)
    expect(edits[0]?.changes).toEqual({ firstStart: true, abyssShare: share })
    expect(edits[0]?.base).toEqual({ firstStart: false, abyssShare: false })
    expect(edits[0]?.prefs).toBeUndefined()
    expect(app.config).toMatchObject({ firstStart: true, abyssShare: share, port: 17000 })
    expect(await local.answerSharing(!share)).toBe('failed')
    expect(edits).toHaveLength(1)
    const invoke = vi.fn()
    useBackend({ ...backend(() => ''), readOnly: true, invoke })
    const manager = hostSettings({ admin: true, config }, display)
    expect(await manager.answerSharing(true)).toBe('failed')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('sends the changed leaves once and queries a lost reply before saving only', async () => {
    const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
    const { hostSettings } = await import('@/components/settingsOperations')
    const { createDraft } = await import('@/components/settingsDraft')
    const config = structuredClone(DEFAULT_CONFIG)
    const prefs = structuredClone(DEFAULT_PREFS)
    const requests: Record<string, unknown>[] = []
    useBackend({
      ...backend(() => ''),
      invoke: async (cmd, args) => {
        if (cmd === 'get_config') return structuredClone(config) as never
        if (cmd === 'get_prefs') return structuredClone(prefs) as never
        if (cmd === 'list_devices') return [] as never
        if (cmd !== 'set_config') throw new Error(cmd)
        const request = args!.request as Record<string, unknown>
        requests.push(request)
        if (request.operation === 'apply') {
          config.historyDays = 7
          config.notify.quiet.on = true
          config.notify.quiet.from = 1320
          prefs.showPets = false
          throw new Error('lost reply')
        }
        const saved = request.operation === 'save'
        return {
          next: 'ticket',
          automatic: 'jp',
          outcome: !request.id || saved ? 'ok' : 'partial',
          record: request.id
            ? {
                target: 'local',
                id: request.id,
                version: request.version,
                cleanup: 'ok',
                config: saved ? 'ok' : 'failed',
                prefs: 'ok',
                applied: true,
              }
            : null,
        } as never
      },
    })
    const owner = hostSettings({ admin: true, config }, { prefs: () => prefs, applyPrefs: vi.fn() })
    await owner.refresh()
    const draft = createDraft('local', owner.settings.local)
    draft.input('days', '7')
    draft.set('quiet', true)
    draft.editTime('22:00', '08:00')
    draft.set('showPets', false)
    const batch = { ...draft.batch()!, confirmed: true, risks: ['days'] }
    const submit = owner.operations.submit
    expect(await submit('apply', batch)).toBe('unknown')
    expect(await submit('query', batch)).toBe('partial')
    expect(await submit('save', batch)).toBe('ok')
    expect(requests.map((r) => r.operation)).toEqual(['query', 'apply', 'query', 'save'])
    const sent = requests[1]!
    expect(sent).toMatchObject({
      version: 'ticket',
      confirmed: true,
      risks: ['days'],
      base: { historyDays: 30, notify: { quiet: { on: false, from: 1380 } } },
      changes: { historyDays: 7, notify: { quiet: { on: true, from: 1320 } } },
      prefsBase: { showPets: true },
      prefs: { showPets: false },
    })
    expect(Object.keys(sent.changes as object)).toHaveLength(2)
    expect(requests[3]).toEqual({ operation: 'save', id: sent.id, version: sent.version })
  })
})

it('settings_recovery restores the live host after a restart and never replays the draft', async () => {
  const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
  const { hostSettings } = await import('@/components/settingsOperations')
  const config = structuredClone(DEFAULT_CONFIG)
  const calls: string[] = []
  const receipt = {
    target: 'local',
    id: 'old',
    version: 'old-process',
    applied: true,
    cleanup: 'ok',
    config: 'failed',
    restart: 'needed',
    restartKind: 'region',
  }
  let ended = false
  useBackend({
    ...backend(() => ''),
    invoke: async (cmd, args) => {
      if (cmd === 'get_config') return structuredClone(config) as never
      if (cmd === 'get_prefs') return structuredClone(DEFAULT_PREFS) as never
      if (cmd === 'list_devices') return [] as never
      if (cmd !== 'set_config') throw new Error(cmd)
      calls.push((args!.request as { operation: string }).operation)
      return { ended, next: 'next', automatic: 'tw', outcome: 'partial', record: receipt } as never
    },
  })
  config.historyDays = 7
  const create = () =>
    hostSettings({ admin: true, config }, { prefs: () => structuredClone(DEFAULT_PREFS), applyPrefs: vi.fn() })
  const open = create()
  await open.refresh()
  expect(open.operations.recovery.local?.draft.base.days).toBe(7)
  config.historyDays = 30
  ended = true
  const restart = create()
  await restart.refresh()
  expect(restart.operations.recovery.local).toBeUndefined()
  expect(restart.settings.local.days).toBe(30)
  expect(restart.operations.results.local?.record?.cleanup).toBe('ok')
  await restart.operations.submit('save', { target: 'local', changes: { days: 7 } })
  expect(calls).toEqual(['query', 'query'])
})

it('settings_recovery keeps the remote display local and rechecks a revoked manager before posting', async () => {
  const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
  const { hostSettings } = await import('@/components/settingsOperations')
  let granted = true
  const calls: Record<string, unknown>[] = []
  useBackend({
    ...backend(() => ''),
    readOnly: true,
    invoke: async (cmd, args) => {
      if (cmd === 'get_config') return structuredClone(DEFAULT_CONFIG) as never
      if (cmd === 'web_role') return granted as never
      if (cmd !== 'set_config') throw new Error(cmd)
      const request = args!.request as Record<string, unknown>
      calls.push(request)
      return {
        next: 'next',
        automatic: 'tw',
        outcome: 'ok',
        record: request.id ? { target: 'host', id: request.id, version: request.version, applied: true } : null,
      } as never
    },
  })
  const app = { admin: true, config: structuredClone(DEFAULT_CONFIG) }
  const applyPrefs = vi.fn()
  const owner = hostSettings(app, { prefs: () => structuredClone(DEFAULT_PREFS), applyPrefs })
  await owner.refresh()
  const submit = owner.operations.submit
  expect(await submit('apply', { target: 'host', changes: { days: 40 }, device: { units: 'en' } })).toBe('ok')
  expect(calls[1]!.changes).toEqual({ historyDays: 40 })
  expect(Object.keys(calls[1]!.prefs as object)).toEqual([])
  expect(applyPrefs).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ units: 'en' }))
  granted = false
  expect(await submit('apply', { target: 'host', changes: { days: 45 }, device: { units: 'cjk' } })).toBe('failed')
  expect(app.admin).toBe(false)
  expect(calls).toHaveLength(2)
  expect(applyPrefs).toHaveBeenCalledTimes(1)
})

it('settings_recovery maps eight notification rules, five channels and disabled invalid lead time', async () => {
  const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
  const { settingsValues, configPatch, deliveries, createDraft } = await import('@/components/settingsDraft')
  const draft = createDraft('local', settingsValues(DEFAULT_CONFIG, DEFAULT_PREFS))
  for (const { key } of deliveries) draft.set(key, 31)
  const patch = configPatch(draft.batch()!.changes, [])
  for (const rule of ['altering', 'alteringAll', 'daily', 'weekly', 'barter', 'quest', 'summonCircle', 'abyss'] as const)
    expect(patch.notify?.[rule]?.channels).toEqual(['app', 'remote', 'native', 'push', 'overlay'])
  draft.input('lead0', '99999')
  expect(draft.batch()).toBeUndefined()
  draft.set('channels0', 0)
  expect(configPatch(draft.batch()!.changes, []).notify?.altering).toEqual({ channels: [] })
  expect(draft.value.lead0).toBe(DEFAULT_CONFIG.notify.altering.leadMins)
  draft.set('web', true)
  draft.input('webPort', '65535')
  expect(configPatch(draft.batch()!.changes, []).webPort).toBe(65535)
})

it.each([false, true])(
  'settings_recovery lost remote success keeps device work across refresh when ended=%s',
  async (ended) => {
    const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
    const { hostSettings } = await import('@/components/settingsOperations')
    const config = structuredClone(DEFAULT_CONFIG)
    const calls: string[] = []
    useBackend({
      ...backend(() => ''),
      readOnly: true,
      invoke: async (cmd, args) => {
        if (cmd === 'get_config') return structuredClone(config) as never
        if (cmd === 'web_role') return true as never
        if (cmd !== 'set_config') throw new Error(cmd)
        const r = args!.request as Record<string, unknown>
        calls.push(String(r.operation))
        if (r.operation === 'apply') {
          config.historyDays = 7
          throw new Error('lost response')
        }
        return {
          next: 'next',
          automatic: 'tw',
          outcome: 'ok',
          ended: !!r.id && ended,
          record: r.id ? { target: 'host', id: r.id, version: r.version, applied: true, config: 'ok' } : null,
        } as never
      },
    })
    const applyPrefs = vi.fn()
    const owner = hostSettings({ admin: true, config }, { prefs: () => structuredClone(DEFAULT_PREFS), applyPrefs })
    await owner.refresh()
    const batch = { target: 'host' as const, changes: { days: 7 }, device: { units: 'en' }, confirmed: true }
    expect(await owner.operations.submit('apply', batch)).toBe('unknown')
    if (ended) config.historyDays = 15
    await owner.refresh()
    expect(owner.settings.host.days).toBe(ended ? 15 : 7)
    expect(owner.operations.recovery.host?.status).toBe('partial')
    expect(owner.operations.recovery.host?.draft.value.days).toBe(ended ? 15 : 7)
    expect(owner.operations.recovery.host?.batch.changes).toEqual({})
    expect(await owner.operations.submit('apply', batch)).toBe('partial')
    expect(await owner.operations.submit('query', batch)).toBe('partial')
    expect(applyPrefs).not.toHaveBeenCalled()
    expect(await owner.operations.submit('device', batch)).toBe('ok')
    expect(owner.operations.recovery.host).toBeUndefined()
    expect(applyPrefs).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ units: 'en' }))
    expect(calls).toEqual(['query', 'apply', 'query', 'query'])
  },
)

it('settings_recovery a known refusal survives a failed baseline read and can be reviewed again', async () => {
  const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
  const { hostSettings } = await import('@/components/settingsOperations')
  const config = structuredClone(DEFAULT_CONFIG)
  let fail = false
  const calls: string[] = []
  useBackend({
    ...backend(() => ''),
    invoke: async (cmd, args) => {
      if (cmd === 'get_config') {
        if (fail) {
          fail = false
          throw new Error('offline')
        }
        return structuredClone(config) as never
      }
      if (cmd === 'get_prefs') return structuredClone(DEFAULT_PREFS) as never
      if (cmd === 'list_devices') return [] as never
      const r = args!.request as Record<string, unknown>
      calls.push(String(r.operation))
      if (r.operation === 'apply') {
        config.historyDays = 15
        fail = true
      }
      return {
        next: 'ticket',
        automatic: 'tw',
        outcome: r.operation === 'apply' ? 'failed' : r.id ? 'unknown' : 'ok',
        record: null,
      } as never
    },
  })
  const owner = hostSettings(
    { admin: true, config },
    { prefs: () => structuredClone(DEFAULT_PREFS), applyPrefs: vi.fn() },
  )
  await owner.refresh()
  const batch = { target: 'local' as const, changes: { days: 7 }, confirmed: true }
  expect(await owner.operations.submit('apply', batch)).toBe('failed')
  await owner.refresh()
  expect(owner.settings.local.days).toBe(15)
  expect(owner.operations.recovery.local).toBeUndefined()
  expect(calls.filter((k) => k === 'apply')).toHaveLength(1)
})

it('settings_recovery an untrusted read cannot unlock a previous receipt or substitute defaults', async () => {
  const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
  const { hostSettings } = await import('@/components/settingsOperations')
  const current = { ...DEFAULT_CONFIG, historyDays: 7 }
  const calls: string[] = []
  const applyPrefs = vi.fn()
  let trusted = true
  useBackend({
    ...backend(() => ''),
    invoke: async (cmd, args) => {
      calls.push(cmd)
      if (cmd === 'list_devices') return [] as never
      if (cmd === 'get_config') return structuredClone(trusted ? current : DEFAULT_CONFIG) as never
      if (cmd === 'get_prefs') return structuredClone(DEFAULT_PREFS) as never
      const request = args!.request as Record<string, unknown>
      if (request.operation !== 'query') throw new Error('unexpected write')
      return {
        next: 'next',
        automatic: 'tw',
        trusted,
        ended: false,
        outcome: trusted ? 'ok' : 'unknown',
        record: trusted ? null : { id: 'old', version: 'old', config: 'failed', cleanup: 'ok' },
      } as never
    },
  })
  const owner = hostSettings(
    { admin: true, config: current },
    { prefs: () => structuredClone(DEFAULT_PREFS), applyPrefs },
  )
  await owner.refresh()
  trusted = false
  await owner.refresh()
  expect(owner.operations.recovery.local?.status).toBe('unknown')
  expect(owner.settings.local.days).toBe(7)
  expect(calls.filter((v) => v === 'get_config')).toHaveLength(1)
  expect(applyPrefs).not.toHaveBeenCalled()
})

it('dismisses only the toast for the current update across checks, keeping the offer until withdrawn', async () => {
  const { createPinia } = await import('pinia')
  const { useUpdateStore } = await import('@/stores/update')
  let latest: string | null = '1.2.3'
  useBackend({
    ...backend(() => ''),
    invoke: async (cmd) => {
      if (cmd !== 'update_state' && cmd !== 'check_update') throw new Error(cmd)
      return { latest, checked: true, checking: false, error: null } as never
    },
  })
  const update = useUpdateStore(createPinia())
  expect(update.reminder).toBeNull()
  await update.follow()
  expect(update.reminder).toEqual({ version: '1.2.3', showToast: true })
  update.dismissReminder()
  expect(update.reminder).toEqual({ version: '1.2.3', showToast: false })
  await update.check()
  expect(update.reminder).toEqual({ version: '1.2.3', showToast: false })
  latest = 'v1.2.4'
  await update.check()
  expect(update.reminder).toEqual({ version: '1.2.4', showToast: true })
  latest = null
  await update.check()
  expect(update.reminder).toBeNull()
})

it.each(['partial', 'unknown', 'untrusted'])('blocks a reminder update until local settings recover from %s', async (state) => {
  const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
  const { createPinia } = await import('pinia')
  const { useUpdateStore } = await import('@/stores/update')
  const { hostSettings } = await import('@/components/settingsOperations')
  const calls: string[] = []
  let recovered = false
  useBackend({
    ...backend(() => ''),
    invoke: async (cmd, args) => {
      if (cmd === 'get_config') return structuredClone(DEFAULT_CONFIG) as never
      if (cmd === 'get_prefs') return structuredClone(DEFAULT_PREFS) as never
      if (cmd === 'list_devices') return [] as never
      if (cmd === 'dev_recordings') return null as never
      if (cmd === 'build_info') return { version: '1.0.0' } as never
      if (cmd === 'command_result') return { next: 'v1', outcome: 'ok' } as never
      if (cmd === 'set_config' && (args!.request as { operation: string }).operation === 'query') {
        return {
          next: 'ticket',
          trusted: recovered || state !== 'untrusted',
          outcome: recovered || state === 'untrusted' ? 'ok' : state,
        } as never
      }
      calls.push(cmd)
      if (cmd === 'install_update') {
        expect(args).toMatchObject({ ticket: { version: 'v1' }, expected: '1.2.3' })
        return { next: 'v2', outcome: 'ok', record: { applied: true, restart: 'ok' } } as never
      }
      throw new Error(cmd)
    },
  })
  const update = useUpdateStore(createPinia())
  update.latest = '1.2.3'
  const owner = hostSettings({ admin: true, config: null }, { prefs: () => DEFAULT_PREFS, applyPrefs: vi.fn() }, update)
  const { commands, run } = owner.operations
  await owner.refresh()
  expect(await run('update', null)).toBe('failed')
  expect(calls).toEqual([])
  recovered = true
  await owner.refresh()
  expect(commands.version).toBe('1.0.0')
  expect(commands.available).toBe('1.2.3')
  expect(calls).toEqual([])
  expect(update.reminder?.showToast).toBe(true)
  const install = run('update', null)
  expect(update.reminder).toBeNull()
  expect(await run('update', null)).toBe('unknown')
  expect(await install).toBe('ok')
  expect(calls).toEqual(['install_update'])
})

it('keeps desktop update reminders out of the viewer even if an offer is known', async () => {
  const { createPinia } = await import('pinia')
  const { useUpdateStore } = await import('@/stores/update')
  useBackend({ ...backend(() => ''), readOnly: true })
  const update = useUpdateStore(createPinia())
  update.latest = '1.2.3'
  expect(update.reminder).toBeNull()
})

it('command_once uses live host operations, checks the selected NIC and queries lost replies', async () => {
  const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
  const { hostSettings } = await import('@/components/settingsOperations')
  const { createPinia } = await import('pinia')
  const { useUpdateStore } = await import('@/stores/update')
  const update = useUpdateStore(createPinia())
  update.latest = '1.2.3'
  const config = {
    ...structuredClone(DEFAULT_CONFIG),
    webEnabled: true,
    webAdmin: true,
    webKey: 'before',
    webAdminKey: 'untouched',
    replayEnabled: true,
  }
  const executed: string[] = []
  const receipts: Record<string, unknown> = {}
  const queries: unknown[] = []
  useBackend({
    ...backend(() => ''),
    invoke: async (cmd, args) => {
      if (cmd === 'get_config') return structuredClone(config) as never
      if (cmd === 'get_prefs') return structuredClone(DEFAULT_PREFS) as never
      if (cmd === 'list_devices') return [] as never
      if (cmd === 'set_config' && (args!.request as { operation: string }).operation === 'query')
        return { next: '1', outcome: 'ok' } as never
      if (cmd === 'build_info') return { version: '1.0.0' } as never
      if (cmd === 'dev_recordings')
        return {
          dataDir: 'isolated',
          forced: [{ key: 'replayEnabled', value: true, var: 'MMK_REPLAY_ENABLED' }],
          recordings: [{ name: 'file.pcap', path: 'isolated/file.pcap' }],
        } as never
      if (cmd === 'command_result') {
        queries.push(args)
        return (receipts[String(args!.kind)] ?? { next: 'v1', record: null, playing: null, outcome: 'ok' }) as never
      }
      executed.push(cmd)
      if (cmd === 'detect_devices') return [{ name: 'wired', description: 'LAN' }] as never
      if (cmd === 'notify_try') {
        expect(args).toEqual({ channels: ['app', 'native', 'overlay'] })
        return ['native'] as never
      }
      const kind = cmd === 'rotate_key' ? 'viewKey' : cmd === 'install_update' ? 'update' : 'replay'
      const reply = {
        next: 'v2',
        outcome: kind === 'update' ? 'partial' : 'ok',
        record: { ...(args!.ticket as object), applied: true, restart: kind === 'update' ? 'failed' : 'ok' },
        playing: kind === 'replay' ? [args!.path, args!.speed] : null,
      }
      receipts[kind] = reply
      if (cmd === 'rotate_key') {
        expect(args!.admin).toBe(false)
        config.webKey = 'after'
        throw new Error('lost reply')
      }
      return reply as never
    },
  })
  const app = { admin: true, config: structuredClone(config) }
  const owner = hostSettings(app, { prefs: () => structuredClone(DEFAULT_PREFS), applyPrefs: vi.fn() }, update)
  await owner.refresh()
  const op = owner.operations
  expect(op.commands.forcedReplay?.value).toBe(true)
  expect(op.commands.isolated).toBe(true)
  expect(await owner.testNic('wifi')).toBe(false)
  expect(await owner.testNic('wired')).toBe(true)
  expect(await op.trial([1, 4, 16, 5, 0, 1])).toEqual(['native'])
  expect(await op.run('viewKey', null)).toBe('unknown')
  expect(await op.run('viewKey', null)).toBe('unknown')
  expect(await op.query('viewKey')).toBe('ok')
  expect(queries.at(-1)).toMatchObject({ kind: 'viewKey', ticket: { version: 'v1', id: expect.any(String) } })
  expect(app.config.webKey).toBe('after')
  expect(app.config.webAdminKey).toBe('untouched')
  expect(await op.run('replay', { file: 'isolated/file.pcap', speed: 2 })).toBe('ok')
  expect(op.commands.playing).toEqual({ file: 'isolated/file.pcap', speed: 2 })
  expect(await op.run('update', null)).toBe('partial')
  expect(update.reopen).toBe(true)
  expect(update.reminder).toBeNull()
  expect(await op.query('update')).toBe('partial')
  await op.run('update', null)
  receipts.replay = { next: 'v3', record: null, outcome: 'unknown', ended: true, playing: null }
  expect(await op.query('replay')).toBe('unknown')
  expect(op.commands.unknown.replay).toBeUndefined()
  expect(op.commands.playing).toBeNull()
  expect(executed).toEqual([
    'detect_devices',
    'detect_devices',
    'notify_try',
    'rotate_key',
    'dev_replay',
    'install_update',
  ])
})

it('command_once never sends local commands or a trial after loss of remote permission', async () => {
  const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
  const { hostSettings } = await import('@/components/settingsOperations')
  const calls: string[] = []
  useBackend({
    ...backend(() => ''),
    readOnly: true,
    invoke: async (cmd) => {
      calls.push(cmd)
      return false as never
    },
  })
  const owner = hostSettings(
    { admin: true, config: structuredClone(DEFAULT_CONFIG) },
    { prefs: () => DEFAULT_PREFS, applyPrefs: vi.fn() },
  )
  expect(await owner.operations.run('adminKey', null)).toBe('failed')
  expect(await owner.testNic('auto')).toBe(false)
  expect(await owner.operations.trial([1])).toEqual(['app'])
  expect(calls).toEqual(['web_role'])
})

it.each([true, false])(
  'command_once tray rebuild reconciles the receipt before the latest offer = %s',
  async (receiptFirst) => {
    const { DEFAULT_CONFIG, DEFAULT_PREFS } = await import('@/types')
    const { hostSettings } = await import('@/components/settingsOperations')
    const { createPinia } = await import('pinia')
    const { useUpdateStore } = await import('@/stores/update')
    const update = useUpdateStore(createPinia())
    const effects: string[] = []
    let ended = false
    useBackend({
      ...backend(() => ''),
      invoke: async (cmd, args) => {
        if (cmd === 'update_state') return { latest: '3.0.0', checked: true, checking: false, error: null } as never
        if (cmd === 'build_info') return { version: '1.0.0' } as never
        if (cmd === 'get_config') return structuredClone(DEFAULT_CONFIG) as never
        if (cmd === 'get_prefs') return null as never
        if (cmd === 'dev_recordings') return { dataDir: null, forced: [], recordings: [] } as never
        if (cmd === 'list_devices') return [] as never
        if (cmd === 'set_config' && (args!.request as { operation: string }).operation === 'query')
          return { outcome: 'ok', next: 'ticket' } as never
        if (cmd === 'command_result') {
          const installed = args!.kind === 'update'
          return {
            outcome: installed ? 'partial' : 'ok',
            next: 'new',
            ended: ended || !installed,
            playing: null,
            record: { id: 'old', version: 'ticket', applied: true, restart: installed ? 'failed' : 'ok' },
          } as never
        }
        effects.push(cmd)
        throw new Error(cmd)
      },
    })
    const create = () =>
      hostSettings(
        { admin: true, config: structuredClone(DEFAULT_CONFIG) },
        { prefs: () => DEFAULT_PREFS, applyPrefs: vi.fn() },
        update,
      )
    const owner = create()
    if (receiptFirst) await owner.refresh()
    await update.follow()
    if (!receiptFirst) await owner.refresh()
    expect(owner.operations.commands.reopen).toBe(true)
    expect(update.latest).toBe('3.0.0')
    expect(owner.operations.commands.receipts?.viewKey?.record?.applied).toBe(true)
    expect(owner.operations.commands.receipts?.viewKey?.ended).toBe(true)
    await owner.operations.run('update', null)
    ended = true
    const reopened = create()
    await reopened.refresh()
    expect(reopened.operations.commands.reopen).toBe(false)
    expect(reopened.operations.commands.receipts?.update?.outcome).toBe('partial')
    expect(effects).toEqual([])
  },
)

it('keeps placement previews isolated and accepts only the active edit of that widget', async () => {
  const { createFixture } = await import('@/dev/fixture')
  const { api } = await import('@/lib/backend')
  const fixture = await createFixture({
    params: new URLSearchParams('fixture=&overlayOn=minimap'),
    async get<T>(file: string) {
      expect(file).toBe('names.json')
      return {} as T
    },
  })
  useBackend(fixture)
  const saved = structuredClone((await api.getConfig()).overlay)
  expect(saved.minimap.frame.pinned).toBe(true)
  const done = vi.fn()
  await fixture.listen('overlay-placement', done)
  await api.overlayEdit('minimap', 'here', saved)
  await api.overlayPlace('minimap', true, 0.2, 0.3, 800, true, false, 'expired')
  await api.overlayPlace('meter', true, 0.2, 0.3, 800, true, false, 'here')
  expect(done).not.toHaveBeenCalled()
  await api.overlayPlace('minimap', false, 0.2, 0.3, 800, true, false, 'here')
  expect((await api.overlayStage()).placement?.preview.minimap.frame.relX).toBe(0.2)
  await api.overlayPlace('minimap', true, 0.4, 0.5, 800, true, false, 'here')
  expect(done).toHaveBeenCalledExactlyOnceWith(['here', expect.objectContaining({ relX: 0.4, relY: 0.5 })])
  expect((await api.overlayStage()).placement).toBeUndefined()
  expect((await api.getConfig()).overlay).toEqual(saved)
})

it.each(['notice', 'meter', 'altering', 'minimap'] as const)(
  'pins %s immediately without saving other edits or rolling back its position on Apply',
  async (panel) => {
    const { createFixture } = await import('@/dev/fixture')
    const { api } = await import('@/lib/backend')
    const { frameOf } = await import('@/overlay/stage')
    const { applyWidgets, nativePlacement, widgetConfig, widgetDraft, widgetNames } = await import('@/components/widgets')
    const fixture = await createFixture({
      params: new URLSearchParams('fixture=&overlayAll'),
      async get<T>() {
        return {} as T
      },
    })
    useBackend(fixture)
    const base = await api.getConfig()
    const saved = widgetConfig(base.overlay)
    const draft = widgetDraft(saved)
    const widget = widgetNames[panel]
    const start = async (config: typeof base) => {
      const finish = vi.fn((pin?: import('@/components/widgets').WidgetPin) => pin && applyWidgets(config, pin))
      const { close: cancel } = nativePlacement(widget, draft.value, config.overlay, finish)
      const edit = await vi.waitUntil(async () => (await api.overlayStage()).placement)
      return { edit, finish, cancel }
    }

    const initial = await start(base)
    await api.overlayPlace(panel, true, 0.1, 0.2, 900, false, true, initial.edit.id)
    await initial.finish.mock.results[0]!.value
    const first = await api.getConfig()
    Object.assign(saved, widgetConfig(first.overlay))
    expect(draft.count.value).toBe(0)
    expect(frameOf(first.overlay, panel)).toMatchObject({ relX: 0.1, relY: 0.2, refH: 900 })

    draft.value[widget].size = 125
    draft.value.hideInBackground = !saved.hideInBackground
    const second = await start(first)
    expect(frameOf(second.edit.preview, panel)).toMatchObject({ relX: 0.1, relY: 0.2, scale: 125 })
    await api.overlayPlace(panel, false, 0.3, 0.4, 900, true, false, second.edit.id)
    expect(second.finish).not.toHaveBeenCalled()
    await api.overlayPlace(panel, true, 0.5, 0.6, 900, true, false, second.edit.id)
    expect(second.finish).toHaveBeenCalledTimes(1)
    await second.finish.mock.results[0]!.value
    const pinned = await api.getConfig()
    const expected = structuredClone(base.overlay)
    Object.assign(frameOf(expected, panel), { pinned: true, relX: 0.5, relY: 0.6, right: true, bottom: false, refH: 900 })
    expect(pinned.overlay).toEqual(expected)
    Object.assign(saved, widgetConfig(pinned.overlay))
    expect(draft.count.value).toBe(2)

    const last = await start(pinned)
    last.cancel()
    expect(last.finish).not.toHaveBeenCalled()
    await applyWidgets(pinned, draft.value)
    const applied = (await api.getConfig()).overlay
    expect(frameOf(applied, panel)).toEqual({ ...frameOf(expected, panel), scale: 125 })
    expect(applied.hideInBackground).toBe(!base.overlay.hideInBackground)
  },
)
