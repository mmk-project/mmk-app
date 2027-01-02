import { describe, expect, it, vi } from 'vitest'
import { Receiver, type Tail } from '@/lib/tail'

// The page as a viewer opens it: over https (no upgrade to try), no key in the address.
vi.stubGlobal('location', { search: '', protocol: 'https:', href: 'https://pc/', pathname: '/', hash: '' })
vi.stubGlobal('window', { isSecureContext: true, setTimeout, clearTimeout })
vi.stubGlobal('document', { addEventListener: () => {}, querySelector: () => null })
vi.stubGlobal('localStorage', { getItem: () => 'key', setItem: () => {} })

class FakeSource {
  static CLOSED = 2
  static last: FakeSource
  readyState = 1
  close(){this.readyState=FakeSource.CLOSED}
  private handlers = new Map<string, ((e: unknown) => void)[]>()
  constructor(url: string) {
    FakeSource.last = this
    requests.push({ url })
  }
  addEventListener(name: string, h: (e: unknown) => void) {
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), h])
  }
  emit(name: string, payload: unknown = null) {
    for (const h of this.handlers.get(name) ?? []) h({ data: JSON.stringify(payload) })
  }
}
vi.stubGlobal('EventSource', FakeSource)

const answers: Record<string, unknown> = {
  web_https: null,
  status: { state: 'live' },
  get_config: {},
  icons_ready: true,
  progress: { characters: [] },
  fights: [],
  character: { id: '81604378624', zone: 7 },
  problems: [],
}
const asked: string[] = []
/** Every address the page asked for, and the key header it gave, in order. */
const requests: { url: string; key?: string }[] = []
vi.stubGlobal(
  'fetch',
  vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
    requests.push({ url, key: init?.headers?.['x-mmk-key'] })
    const cmd = url.replace('/api/', '')
    asked.push(cmd)
    return { status: cmd === 'session' ? 204 : 200, ok: true, json: async () => answers[cmd] ?? null, text: async () => '' }
  }),
)

const { createWeb } = await import('@/lib/web')
const { problems, report, watchProblems } = await import('@/lib/report')

describe('a viewer whose connection comes back', () => {
  it('withdraws the live rift on disconnect and requests the host list again on reconnect', async () => {
    const web = await createWeb()
    const updates: unknown[] = []
    const regions: string[] = []
    await web.listen<{ active: string }>('region', (value) => regions.push(value.active))
    await web.listen('rift', (value) => updates.push(value))
    await web.listen('notices', () => updates.push('reload'))
    const source = FakeSource.last
    const sample = {
      seq: 1,
      schedule: {
        state: 'open',
        nowMs: 1_000_000,
        openUntil: 1_900_000,
        measured: { startsAt: 1_000_000, expiresAt: 1_900_000 },
        next: null,
      },
    }
    source.emit('rift', sample)
    source.emit('error')
    expect(updates).toEqual([sample, null])
    expect(regions).toEqual([''])
    answers.notifications = { items: [], upcoming: [], rift: sample }
    try {
      const list = await web.invoke<{ rift?: unknown }>('notifications')
      expect(list.rift).toBeUndefined()
    } finally {
      delete answers.notifications
    }
    answers.region_info = { active: 'jp' }
    try {
      source.emit('open')
      await vi.waitFor(() => expect(updates).toEqual([sample, null, 'reload']))
      expect(regions).toEqual(['', 'jp'])
    } finally {
      delete answers.region_info
    }
  })

  it('revokes authority on disconnect and keeps newer status while the old reply is pending', async () => {
    const web = await createWeb()
    const states: unknown[] = []
    const roles: boolean[] = []
    let done = false
    await web.listen('status', s => states.push(s))
    await web.listen<boolean>('web-role', role => roles.push(role))
    await web.listen('history', () => { done = true })
    const initial = answers.status
    const admin = answers.web_role
    let finish!: (value: unknown) => void
    answers.status = new Promise(resolve => { finish = resolve })
    answers.web_role = true
    const start = asked.length
    try {
      const source = FakeSource.last
      source.emit('error')
      expect(roles).toEqual([false])
      source.emit('open')
      await vi.waitFor(() => expect(asked.slice(start)).toContain('status'))
      expect(roles).toEqual([false, true])
      source.emit('status', {state:'live'})
      finish({state:'idle'})
      await vi.waitFor(() => expect(done).toBe(true))
      expect(states).toEqual([{state:'live'}])
    } finally {
      answers.status = initial
      answers.web_role = admin
    }
  })
  it('refreshes the live meter even when history changes during the reconnect request', async () => {
    const web = await createWeb()
    const histories: unknown[] = []
    const views: unknown[] = []
    await web.listen('history', (h) => histories.push(h))
    await web.listen('meter', (v) => views.push(v))
    const original = answers.fights
    const live = { id: 82, total: 321 }
    const latest = [{ id: 82, current: true }]
    let release!: (rows: unknown[]) => void
    answers.fights = new Promise((resolve) => { release = resolve })
    answers.fight = live
    const start = asked.length
    try {
      const source = FakeSource.last
      source.emit('error')
      source.emit('open')
      await vi.waitFor(() => expect(asked.slice(start)).toContain('fights'))
      source.emit('history', latest)
      release([{ id: 81, current: true }])
      await vi.waitFor(() => expect(views).toEqual([live]))
      expect(histories).toEqual([latest])
      expect(fetch).toHaveBeenLastCalledWith('/api/fight', expect.objectContaining({ body: '{"id":0}' }))
    } finally {
      answers.fights = original
      delete answers.fight
    }
  })
  it('does not overwrite an inventory event that arrives during the reconnect request', async () => {
    const web = await createWeb()
    const progress: unknown[] = []
    let done = false
    await web.listen('progress', (p) => progress.push(p))
    await web.listen('history', () => {
      done = true
    })
    let release!: (p: unknown) => void
    const before = answers.progress
    answers.progress = new Promise((resolve) => {
      release = resolve
    })
    const start = asked.length
    try {
      const s = FakeSource.last
      s.emit('error')
      s.emit('open')
      await vi.waitFor(() => expect(asked.slice(start)).toContain('progress'))
      s.emit('progress', { generation: '1', characters: [] })
      release({ generation: '1', characters: [{ id: 'previous' }] })
      await vi.waitFor(() => expect(done).toBe(true))
      expect(progress).toEqual([{ generation: '1', characters: [] }])
    } finally {
      answers.progress = before
    }
  })
  it('reads names, icons and characters again: MMK may follow the other service now', async () => {
    const web = await createWeb()
    const got: string[] = []
    for (const name of ['barter', 'names', 'icons', 'progress', 'history']) await web.listen(name, () => got.push(name))
    const s = FakeSource.last
    s.emit('error')
    s.emit('open')
    await vi.waitFor(() => expect(got).toContain('history'))
    expect(got).toEqual(['barter', 'names', 'icons', 'progress', 'history'])
    expect(asked).toEqual(expect.arrayContaining(['icons_ready', 'progress', 'fights']))
  })

  it('reads our character, the settings and the guild chat again: their events were sent to no one meanwhile', async () => {
    const web = await createWeb()
    const got: [string, unknown][] = []
    for (const name of ['character', 'config', 'guild-chat-missed', 'history'])
      await web.listen(name, (p) => got.push([name, p]))
    const s = FakeSource.last
    s.emit('error')
    s.emit('open')
    await vi.waitFor(() => expect(got.map((g) => g[0])).toContain('history'))
    expect(got).toEqual(
      expect.arrayContaining([
        ['character', { id: '81604378624', zone: 7 }],
        ['config', null],
        ['guild-chat-missed', null],
      ]),
    )
    expect(asked).toContain('character')
  })

  /** The page's problems as lib/events.ts wires them (`watchProblems`), over this viewer's connection; resolves once
   * the first answer is shown. */
  async function watched() {
    problems.value = []
    const web = await createWeb()
    let caughtUp = 0
    await web.listen('history', () => caughtUp++)
    await watchProblems(web.listen, () => web.invoke('problems'))
    const s = FakeSource.last
    /** Lost and back; resolves once it has caught up. */
    const away = async () => {
      const n = caughtUp
      s.emit('error')
      s.emit('open')
      await vi.waitFor(() => expect(caughtUp).toBe(n + 1))
      // The problems are asked for after `problems-missed` (fired before `history`): let that answer land.
      await vi.waitFor(() => expect(asked.filter((a) => a === 'problems').length).toBeGreaterThan(0))
      await new Promise((r) => setTimeout(r, 0))
    }
    return { s, away }
  }

  it('is told the problems standing when it starts: kept files found not to read before it opened', async () => {
    answers.problems = [
      { where: 'kept:config.json', message: { key: 'err.kept.setAside', params: { file: 'config.json' } } },
    ]
    await watched()
    expect(problems.value.map((p) => p.where)).toEqual(['kept:config.json'])
    answers.problems = []
  })

  it('drops a problem the app says is over, and keeps the others', async () => {
    const { s } = await watched()
    s.emit('problem', { where: 'startLive', message: 'no capture driver' })
    s.emit('problem', { where: 'err.progress.unwritable', message: { key: 'err.progress.unwritable' } })
    s.emit('problem-gone', 'startLive')
    expect(problems.value.map((p) => p.where)).toEqual(['err.progress.unwritable'])
  })

  it('drops a problem told before it went away that ended while it was away', async () => {
    const { s, away } = await watched()
    s.emit('problem', { where: 'startLive', message: 'no capture driver' })
    expect(problems.value.map((p) => p.where)).toEqual(['startLive'])
    // Lost; meanwhile the capture started (its problem-gone went to no one); back.
    await away()
    expect(problems.value).toEqual([])
  })

  it('shows a problem told while it was away, and keeps what the page found itself', async () => {
    const { away } = await watched()
    report('web.meter', { show: true })(new Error('timed out'))
    answers.problems = [{ where: 'err.progress.unwritable', message: { key: 'err.progress.unwritable' } }]
    await away()
    expect(problems.value.map((p) => p.where)).toEqual(['web.meter', 'err.progress.unwritable'])
    answers.problems = []
  })

  it('drops a problem it was given on coming back once that one ends while it is away again', async () => {
    const { away } = await watched()
    answers.problems = [{ where: 'startLive', message: 'no capture driver' }]
    await away()
    expect(problems.value.map((p) => p.where)).toEqual(['startLive'])
    // Over while it was away the second time: its problem-gone went to no one.
    answers.problems = []
    await away()
    expect(problems.value).toEqual([])
  })

  it('does not say icons are ready when the app has none yet', async () => {
    answers.icons_ready = false
    const web = await createWeb()
    const got: string[] = []
    for (const name of ['names', 'icons', 'history']) await web.listen(name, () => got.push(name))
    const s = FakeSource.last
    s.emit('error')
    s.emit('open')
    await vi.waitFor(() => expect(got).toContain('history'))
    expect(got).not.toContain('icons')
  })
})

describe('the key', () => {
  it('is never in an address: commands send it in a header, and a cookie is asked for before events are opened', async () => {
    requests.length = 0
    const web = await createWeb()
    await web.listen('status', () => {})
    await web.invoke('status')
    expect(requests[0]).toEqual({ url: '/api/session', key: 'key' })
    expect(requests.find((r) => r.url.startsWith('/api/events'))).toBeDefined()
    expect(requests.find((r) => r.url === '/api/status')?.key).toBe('key')
    const addresses = [...requests.map((r) => r.url), web.icon('item', 'x')]
    for (const a of addresses) expect(new URL(a, 'https://pc/').searchParams.has('k'), a).toBe(false)
  })
})

it('restores a new target instance or a clear on reconnect before a fight starts', async () => {
  const web = await createWeb()
  const receiver = new Receiver()
  await web.listen<Tail>('meter', (v) => receiver.take(v))
  const live = {
    id: 0, start: 0, duration: 0, total: 0, hits: 0, crits: 0, dps: 0, actorCount: 0, step: 1,
    timeline: [], hitTimeline: [], actors: [], zone: null, breaks: [], breaksLeftOut: 0, stream: 1,
  }
  const target = { id: 42, instance: '1', npc: null, name: null, current: null, maximum: null, effects: [] }
  answers.fights = []
  const source = FakeSource.last
  source.emit('meter', { ...live, seq: 1, target })
  expect(receiver.latest?.target).toEqual(target)
  const reconnect = async (snapshot: Tail) => {
    answers.fight = snapshot
    source.emit('error')
    source.emit('open')
    await vi.waitFor(() => expect(receiver.latest?.seq).toBe(snapshot.seq))
    expect(fetch).toHaveBeenLastCalledWith('/api/fight', expect.objectContaining({ body: '{"id":0}' }))
  }
  try {
    await reconnect({ ...live, seq: 2, target: { ...target, instance: '2' } })
    expect(receiver.latest?.target?.instance).toBe('2')
    await reconnect({ ...live, seq: 3 })
    expect(receiver.latest?.target).toBeUndefined()
  } finally {
    delete answers.fight
  }
})

it('does not save a rejected arrival key and keeps using the last working connection', async () => {
  const storageWrites: string[] = []
  const previous = location
  vi.stubGlobal('location', new URL('https://pc/#k=bad'))
  vi.stubGlobal('history', { replaceState: vi.fn() })
  const save = vi.spyOn(localStorage, 'setItem').mockImplementation((k) => storageWrites.push(k))
  try {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 }))
    const web = await createWeb()
    expect(history.replaceState).toHaveBeenCalledOnce()
    expect(web.connection?.toast).toBeNull()
    expect(storageWrites).toHaveLength(0)
    await web.invoke('status')
    expect(requests.at(-1)).toEqual({ url: '/api/status', key: 'key' })
  } finally {
    save.mockRestore()
    vi.stubGlobal('location', previous)
  }
})

it('uses a new arrival key only after opening the session and removing the fragment', async () => {
  const previous = location
  vi.stubGlobal('location', new URL('https://pc/#k=fresh'))
  const clear = vi.fn()
  vi.stubGlobal('history', { replaceState: clear })
  const save = vi.spyOn(localStorage, 'setItem')
  try {
    vi.mocked(fetch).mockImplementationOnce(async (url, init) => {
      expect(url).toBe('/api/session')
      expect(init?.headers).toHaveProperty('x-mmk-key', 'fresh')
      expect(clear).toHaveBeenCalledOnce()
      expect(save).not.toHaveBeenCalled()
      return new Response(null, { status: 204 })
    })
    const web = await createWeb()
    expect(save).toHaveBeenCalledExactlyOnceWith('mmk.webKey', 'fresh')
    await web.invoke('web_role')
    expect(requests.at(-1)?.key).toBe('fresh')
  } finally {
    save.mockRestore()
    vi.stubGlobal('location', previous)
  }
})

it('rechecks the role on an active viewer and denies late requests after revocation', async () => {
  const web = await createWeb()
  const roles: boolean[] = []
  await web.listen<boolean>('web-role', (role) => roles.push(role))
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 }))
  await expect(web.invoke('get_config')).rejects.toThrow()
  expect(roles).toEqual([false])
})

it('adopts a verified key in place, reconnects the event stream and re-reads the new subscription', async () => {
  const before = location
  vi.stubGlobal('location', new URL('https://pc/'))
  const save = vi.spyOn(localStorage, 'setItem')
  try {
    const web = await createWeb()
    const roles: boolean[] = []
    await web.listen<boolean>('web-role', (v) => roles.push(v))
    const old = FakeSource.last
    const stale = Promise.withResolvers<Response>()
    vi.mocked(fetch).mockReturnValueOnce(stale.promise)
    const earlier = web.invoke('get_config')
    const { parseLink } = await import('@/lib/scanLink')
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json(false))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect(await web.switchLink!(parseLink('https://pc/#k=fresh')!,false)).toBe(true)
    stale.resolve(new Response(null, { status: 401 }))
    await expect(earlier).rejects.toThrow('Connection changed')
    expect(web.connection?.issue).toBeNull()
    expect(old.readyState).toBe(FakeSource.CLOSED)
    expect(FakeSource.last).not.toBe(old)
    expect(roles).toEqual([false])
    expect(save).toHaveBeenCalledExactlyOnceWith('mmk.webKey', 'fresh')
    await web.invoke('push_status', { id: 'device' })
    expect(requests.at(-1)).toEqual({ url: '/api/push_status', key: 'fresh' })
  } finally {
    vi.stubGlobal('location', before)
    save.mockRestore()
  }
})

it('discards an old role response after the server has revoked access', async () => {
  const web = await createWeb()
  let finish!: (result: boolean) => void
  const slow = new Promise<boolean>((resolve) => {
    finish = resolve
  })
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: () => slow } as Response)
  const earlier = web.invoke('web_role')
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 }))
  await expect(web.invoke('get_config')).rejects.toThrow()
  finish(true)
  await expect(earlier).rejects.toThrow()
})

it('does not leave with an old key after a delayed HTTPS reachability check', async () => {
  const before = location
  const replace = vi.fn()
  vi.stubGlobal('location', { protocol: 'http:', href: 'http://pc/', pathname: '/', search: '', hash: '', replace })
  const secure = window.isSecureContext
  Object.assign(window, { isSecureContext: false })
  try {
    let finish!: (r: Response) => void
    const pending = new Promise<Response>((resolve) => { finish = resolve })
    const origin = `https://viewer.${crypto.randomUUID()}.ts.net:16800`
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json(origin))
      .mockImplementationOnce(() => pending)
    const web = await createWeb()
    await vi.waitFor(() => expect(fetch).toHaveBeenLastCalledWith(origin + '/', expect.anything()))
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 }))
    await expect(web.invoke('get_config')).rejects.toThrow()
    finish(new Response())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(replace).not.toHaveBeenCalled()
  } finally {
    vi.stubGlobal('location', before)
    Object.assign(window, { isSecureContext: secure })
  }
})

describe('viewer connection reminder', () => {
  it('distinguishes a missing or rejected key from a valid view-only role and a forbidden command', async () => {
    const read = vi.spyOn(localStorage, 'getItem').mockReturnValueOnce(null)
    try {
      expect((await createWeb()).connection?.toast).toBe('auth')
    } finally {
      read.mockRestore()
    }
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 }))
    expect((await createWeb()).connection?.toast).toBe('auth')

    const web = await createWeb()
    const roles: boolean[] = []
    await web.listen<boolean>('web-role', (role) => roles.push(role))
    FakeSource.last.emit('web-role', false)
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 403 }))
    await expect(web.invoke('get_config')).rejects.toBe('')
    expect(roles).toEqual([false, false])
    expect(web.connection?.toast).toBeNull()
  })

  it('keeps a real interrupted request visible after transport recovery until pairing or dismissal', async () => {
    const web = await createWeb()
    await web.listen('status', () => {})
    const source = FakeSource.last
    const { promise, resolve } = Promise.withResolvers<Response>()
    vi.mocked(fetch).mockReturnValueOnce(promise)
    const pending = web.invoke('get_config')
    source.emit('error')
    expect(web.connection?.toast).toBe('changed')
    web.connection!.dismiss()
    source.emit('error')
    expect(web.connection?.toast).toBeNull()
    expect(web.connection?.issue).toBe('changed')
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(false))
    source.emit('open')
    await vi.waitFor(() => expect(web.connection?.issue).toBeNull())
    resolve(new Response(null, { status: 401 }))
    await expect(pending).rejects.toThrow('Connection changed')
    expect(web.connection?.toast).toBe('changed')
    await web.invoke('status')
    expect(web.connection?.toast).toBe('changed')
    web.connection!.dismiss()
    source.emit('error')
    expect(web.connection?.toast).toBeNull()
  })

  it('keeps a failed page load visible after an unrelated success on the same stream', async () => {
    const web = await createWeb()
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('offline'))
    await expect(web.invoke('get_config')).rejects.toThrow('Connection changed')
    await web.invoke('status')
    expect(web.connection?.toast).toBe('changed')
  })

  it('keeps a late foreground failure visible even when a newer status request succeeded first', async () => {
    const web = await createWeb()
    const late = Promise.withResolvers<Response>()
    vi.mocked(fetch).mockReturnValueOnce(late.promise)
    const initial = web.invoke('get_config')
    await web.invoke('status')
    late.reject(new TypeError('offline'))
    await expect(initial).rejects.toThrow('Connection changed')
    expect(web.connection?.toast).toBe('changed')
    await web.invoke('status')
    expect(web.connection?.toast).toBe('changed')
  })

  it('does not pin a superseded background catch-up after a second successful reconnect', async () => {
    const web = await createWeb()
    await web.listen('status', () => {})
    const source = FakeSource.last
    source.emit('error')
    const late = Promise.withResolvers<Response>()
    vi.mocked(fetch).mockReturnValueOnce(late.promise)
    source.emit('open')
    source.emit('error')
    source.emit('open')
    await vi.waitFor(() => expect(web.connection?.issue).toBeNull())
    late.resolve(Response.json(true))
    await new Promise((done) => setTimeout(done))
    expect(web.connection?.issue).toBeNull()
  })

  it.each([false, true])('escalates a delayed 401 unless a later request succeeded (success: %s)', async (ok) => {
    const web = await createWeb()
    const late = Promise.withResolvers<Response>()
    vi.mocked(fetch).mockReturnValueOnce(late.promise)
    const first = web.invoke('status')
    if (ok) await web.invoke('status')
    else {
      vi.mocked(fetch).mockRejectedValueOnce(new TypeError('offline'))
      await expect(web.invoke('status')).rejects.toThrow('Connection changed')
      expect(web.connection?.toast).toBe('changed')
      web.connection!.dismiss()
    }
    late.resolve(new Response(null, { status: 401 }))
    await expect(first).rejects.toThrow()
    expect(web.connection?.toast).toBe(ok ? null : 'auth')
  })

  it('prioritizes a 401 over disconnects without another generic toast or repeat on retry', async () => {
    const web = await createWeb()
    await web.listen('status', () => {})
    const source = FakeSource.last
    source.emit('error')
    const before = problems.value
    const reject = () => {
      vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 }))
      return web.invoke('status').catch(report('status', { show: true }))
    }
    await reject()
    expect(web.connection?.toast).toBe('auth')
    expect(problems.value).toBe(before)
    web.connection!.dismiss()
    source.emit('error')
    await reject()
    expect(web.connection?.issue).toBe('auth')
    expect(web.connection?.toast).toBeNull()
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(false))
    source.emit('open')
    await vi.waitFor(() => expect(web.connection?.issue).toBeNull())
    await reject()
    expect(web.connection?.toast).toBe('auth')
  })
})

it('isolates viewer preferences, refreshes unknown push status and only queries the original operation after reauthorization', async () => {
  const { createPinia, setActivePinia } = await import('pinia')
  const { nextTick, ref } = await import('vue')
  const { useBackend } = await import('@/lib/backend')
  const { parseLink } = await import('@/lib/scanLink')
  const connection = { issue: null as 'auth' | null, toast: null, dismiss: vi.fn() }
  const storageWrites: string[] = []
  const pushReads: unknown[] = []
  const subscriptionChanges: string[] = []
  const activated: string[] = []
  const viewOnlyChecks: boolean[] = []
  const reply = Promise.withResolvers<void>()
  let delayApply = false
  let unknownPush = false
  let admin = false
  const requests: Record<string, unknown>[] = []
  let waiting = true
  const { DEFAULT_CONFIG } = await import('@/types')
  const here = new URL('https://pc/')
  vi.stubGlobal('location', here)
  // VueUse checks whether this test's storage adapter is a native Storage instance.
  vi.stubGlobal('Storage', class Storage {})
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k === 'mmk.deviceId' ? 'device' : null),
    setItem: (name: string) => storageWrites.push(name),
  })
  const granted = vi.fn().mockResolvedValueOnce('denied')
  const notifications = { permission: 'default', requestPermission: granted }
  granted.mockImplementation(async () => (notifications.permission = 'granted'))
  vi.stubGlobal('Notification', notifications)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('window', {
    localStorage,
    isSecureContext: true,
    PushManager: {},
    Notification: notifications,
    addEventListener: () => {},
    dispatchEvent: () => true,
  })
  let hereSubscribed = false
  let hostSubscribed = false
  let hostAuth = 'test'
  let trials = 0
  const sub = {
    toJSON: () => ({ endpoint: 'https://push.invalid', keys: { p256dh: 'test', auth: 'test' } }),
    unsubscribe: async () => {
      subscriptionChanges.push('browser-off')
      hereSubscribed = false
      return true
    },
  }
  const registration = {
    pushManager: {
      getSubscription: async () => (hereSubscribed ? sub : null),
      subscribe: async () => {
        subscriptionChanges.push('browser-on')
        hereSubscribed = true
        return sub
      },
    },
  }
  vi.stubGlobal('navigator', {
    userAgent: 'Mobile',
    wakeLock: {},
    serviceWorker: {
      register: async () => registration,
      getRegistration: async () => registration,
      ready: Promise.resolve(registration),
    },
  })
  vi.doMock('@/lib/sidenav', () => ({ useSideNav: () => ({ saved: ref('icon') }) }))
  vi.doMock('@/stores/chartView', () => ({ useChartViewStore: () => ({ reset: vi.fn() }) }))
  useBackend({
    readOnly: true,
    connection,
    icon: () => '',
    listen: async () => () => {},
    switchLink: async (link, requireAdmin) => {
      if (link.key === 'view-only') {
        viewOnlyChecks.push(requireAdmin)
        return false
      }
      expect(requireAdmin).toBe(link.key === 'recovered')
      activated.push(link.key)
      hostSubscribed = false
      if (link.key === 'recovered') useAppStore().admin = admin = true
      return true
    },
    async invoke(cmd, args) {
      if (cmd === 'get_config') return DEFAULT_CONFIG as never
      if (cmd === 'set_config') {
        const request = args!.request as Record<string, unknown>
        requests.push(request)
        if (request.operation === 'apply') {
          if (!delayApply) throw Error('lost')
          await reply.promise
        }
        if (request.id && waiting) return { outcome: 'unknown', next: 'r1' } as never
        return { outcome: 'ok', next: 'r1' } as never
      }
      if (cmd === 'push_test') {
        trials++
        return undefined as never
      }
      if (cmd === 'region_info') return {} as never
      if (cmd === 'web_role') return admin as never
      if (cmd === 'push_status') {
        pushReads.push(args)
        if (unknownPush) throw Error('temporary status error')
        const { subscriptionFingerprint } = await import('@/lib/pushState')
        const saved = sub.toJSON()
        saved.keys.auth = hostAuth
        return {
          devices: hostSubscribed ? 1 : 0,
          subscribed: hostSubscribed,
          fingerprint: hostSubscribed ? await subscriptionFingerprint(saved) : null,
        } as never
      }
      if (cmd === 'push_key') return 'AA' as never
      if (cmd === 'push_subscribe') {
        subscriptionChanges.push('host-on')
        hostSubscribed = true
        return undefined as never
      }
      if (cmd === 'push_unsubscribe') {
        subscriptionChanges.push('host-off')
        hostSubscribed = false
        return undefined as never
      }
      throw Error(cmd)
    },
  })
  setActivePinia(createPinia())
  const { useAppStore } = await import('@/stores/app')
  const { usePrefsStore } = await import('@/stores/prefs')
  const { hostSettings } = await import('@/components/settingsOperations')
  const { viewerSettings } = await import('@/components/viewerSettings')
  const owner = viewerSettings(hostSettings(useAppStore(), usePrefsStore()))
  const submit = (changes: Record<string, string | boolean>) =>
    owner.operations.submit('apply', { target: 'viewer', changes })
  await owner.refresh()
  const link = 'https://pc/#k=next'
  expect(await submit({ push: true, link, ask: false })).toBe('failed')
  expect(storageWrites).toHaveLength(0)
  expect(subscriptionChanges).toHaveLength(0)
  expect(granted).not.toHaveBeenCalled()
  expect(await submit({ push: true })).toBe('failed')
  expect(subscriptionChanges).toHaveLength(0)
  expect(activated).toHaveLength(0)
  expect(await submit({ push: true })).toBe('ok')
  expect(activated).toHaveLength(0)
  expect(owner.settings.viewer.push).toBe(true)
  expect(await owner.viewerAction('test-push')).toBe(true)
  hostAuth = 'old'
  const reopened = viewerSettings(hostSettings(useAppStore(), usePrefsStore()))
  await reopened.refresh()
  expect(reopened.settings.viewer.push).toBe(false)
  expect(await reopened.viewerAction('test-push')).toBe(false)
  expect(trials).toBe(1)
  expect(await submit({ link })).toBe('ok')
  expect(activated).toEqual(['next'])
  expect(owner.settings.viewer.push).toBe(false)
  expect(subscriptionChanges).toEqual(['browser-on', 'host-on'])
  expect(hereSubscribed).toBe(true)
  unknownPush = true
  expect(await submit({ link: 'https://pc/#k=refresh' })).toBe('ok')
  expect.soft(owner.settings.viewer.push).toBe('unknown')
  expect.soft(owner.caps.value.push).toBe('unknown')
  unknownPush = false
  await owner.operations.refreshPush()
  expect(owner.settings.viewer.push).toBe(false)
  expect(activated).toEqual(['next', 'refresh'])
  expect(subscriptionChanges).toEqual(['browser-on', 'host-on'])
  const units = usePrefsStore().units === 'en' ? 'cjk' : 'en'
  expect(await submit({ ask: false, daily: false, abyss: false, units })).toBe('ok')
  await nextTick()
  expect(storageWrites).toEqual(expect.arrayContaining(['mmk.askAwake', 'mmk.notify.prefs', 'mmk.units']))
  expect(storageWrites).not.toContain('mmk.hideMembershipMissions')
  useAppStore().admin = admin = true
  await owner.refresh()
  const { useNotifyStore } = await import('@/stores/notify')
  expect(useNotifyStore().prefs.muted).toEqual(['daily', 'abyss'])
  expect(owner.settings.viewer.abyss).toBe(false)
  expect(owner.settings.viewer.summonCircle).toBe(true)
  expect(subscriptionChanges).toEqual(['browser-on', 'host-on'])
  const { createDraft } = await import('@/components/settingsDraft')
  const draft = createDraft('host', owner.settings.host)
  draft.set('tray', !draft.value.tray)
  const batch = draft.batch()!
  expect(await owner.operations.submit('apply', batch)).toBe('unknown')
  owner.operations.recovery.host = { batch, draft, status: 'unknown' }
  useAppStore().admin = admin = false
  expect(await submit({ link: 'https://other.invalid/#k=external' })).toBe('failed')
  const original = owner.operations.recovery.host
  expect(await owner.reauthenticate(parseLink('https://other.invalid/#k=external')!)).toBe(false)
  expect(await owner.reauthenticate(parseLink('https://pc/#k=view-only')!)).toBe(false)
  expect(viewOnlyChecks).toEqual([true])
  expect(owner.operations.recovery.host).toBe(original)
  expect(requests).toHaveLength(2)
  expect(await owner.reauthenticate(parseLink('https://pc/#k=recovered')!)).toBe(true)
  expect(requests.map((r) => r.operation)).toEqual(['query', 'apply', 'query'])
  expect(requests[2]).toEqual({ operation: 'query', id: requests[1]!.id, version: requests[1]!.version })
  expect(owner.operations.recovery.host?.status).toBe('unknown')
  expect(owner.operations.recovery.host?.draft).not.toBe(draft)
  expect(owner.operations.recovery.host?.draft.count).toBe(0)
  expect(await owner.operations.submit('apply', batch)).toBe('unknown')
  expect(requests).toHaveLength(3)
  waiting = false
  await owner.refresh()
  expect(requests[3]).toEqual(requests[2])
  expect(owner.operations.recovery.host).toBeUndefined()
  expect(activated).toEqual(['next', 'refresh', 'recovered'])

  // Revocation before the reply prevents the dialog from recording a recovery entry.
  delayApply = true
  const writing = owner.operations.submit('apply', batch)
  await vi.waitFor(() => expect(requests).toHaveLength(5))
  useAppStore().admin = admin = false
  reply.resolve()
  expect(await writing).toBe('unknown')
  expect(owner.operations.recovery.host).toBeUndefined()
  const external = parseLink('https://other.invalid/#k=external')!
  const viewOnly = parseLink('https://pc/#k=view-only')!
  expect(await submit({ link: external.url.href })).toBe('failed')
  expect(await submit({ link: viewOnly.url.href })).toBe('failed')
  expect(await owner.reauthenticate(external)).toBe(false)
  expect(await owner.reauthenticate(viewOnly)).toBe(false)
  expect(viewOnlyChecks).toEqual([true, true, true])
  expect(owner.operations.recovery.host).toBeUndefined()
  expect(await owner.reauthenticate(parseLink('https://pc/#k=recovered')!)).toBe(true)
  expect(requests[4]!.operation).toBe('apply')
  expect(requests.slice(5)).toEqual([{ operation: 'query', id: requests[4]!.id, version: requests[4]!.version }])
  expect(owner.operations.recovery.host).toBeUndefined()

  // A push confirmation failed after the browser step. Repair access separately, then query that attempt.
  useAppStore().admin = admin = false
  const viewer = createDraft('viewer', owner.settings.viewer)
  viewer.set('push', true)
  unknownPush = true
  const pushBatch = { target: 'viewer' as const, changes: { push: true } }
  expect(await owner.operations.submit('apply', pushBatch)).toBe('unknown')
  const pending = { batch: pushBatch, draft: viewer, status: 'unknown' as const }
  owner.operations.recovery.viewer = pending
  expect(owner.operations.recoverConnection).toBeUndefined()
  connection.issue = 'auth'
  await owner.refresh()
  const writes = [...subscriptionChanges]
  const recover = owner.operations.recoverConnection!
  expect(await recover(parseLink('https://other.invalid/#k=external')!)).toBe(false)
  expect(await recover(parseLink('https://pc/#k=reauth')!)).toBe(true)
  expect(activated).toEqual(['next', 'refresh', 'recovered', 'recovered', 'reauth'])
  expect(owner.operations.recovery.viewer).toBe(pending)
  expect(viewer.changed('link')).toBe(false)
  expect(subscriptionChanges).toEqual(writes)
  unknownPush = false
  connection.issue = null
  expect(owner.operations.recoverConnection).toBeUndefined()
  await owner.operations.submit('query', pending.batch)
  expect(subscriptionChanges).toEqual(writes)
  for (const args of pushReads) expect(args).toStrictEqual({ id: expect.any(String) })
})
