import { describe, expect, it, vi } from 'vitest'
import { keyBytes, type PushFacts, pushStateOf, subscriptionFingerprint } from '@/lib/pushState'
import vector from './pushSubscription.json'

it('matches the host fingerprint for the same endpoint and both keys', async () => {
  const sub = vector.subscription
  expect(await subscriptionFingerprint(sub)).toBe(vector.fingerprint)
  for (const other of [
    { ...sub, endpoint: sub.endpoint + 'x' },
    { ...sub, keys: { ...sub.keys, auth: 'other' } },
    { ...sub, keys: { ...sub.keys, p256dh: 'other' } },
  ])
    expect(await subscriptionFingerprint(other)).not.toBe(vector.fingerprint)
})

const phone: PushFacts = {
  capable: true,
  ios: false,
  standalone: false,
  permission: 'default',
  here: false,
  there: false,
}

describe('pushStateOf', () => {
  it('is off until both the browser and the host hold the subscription', () => {
    expect(pushStateOf(phone)).toBe('off')
    expect(pushStateOf({ ...phone, here: true })).toBe('off')
    expect(pushStateOf({ ...phone, there: true })).toBe('off')
    expect(pushStateOf({ ...phone, here: true, there: true })).toBe('off')
    expect(pushStateOf({ ...phone, permission: 'granted', here: true, there: true })).toBe('on')
  })

  it('sends an iPhone’s Safari page to the home screen, and says no to other browsers without push', () => {
    expect(pushStateOf({ ...phone, capable: false, ios: true })).toBe('install')
    // Opened from the home screen but still without push (an iOS before 16.4): nothing to do.
    expect(pushStateOf({ ...phone, capable: false, ios: true, standalone: true })).toBe('unsupported')
    expect(pushStateOf({ ...phone, capable: false })).toBe('unsupported')
  })

  it('notes a refused permission, which no tap can undo', () => {
    expect(pushStateOf({ ...phone, permission: 'denied' })).toBe('denied')
    expect(pushStateOf({ ...phone, permission: 'denied', here: true, there: true })).toBe('denied')
  })
})

describe('keyBytes', () => {
  it('reads the host’s key (base64url, no padding) as the bytes the browser subscribes against', () => {
    // 0xfb 0xff 0xfe is "-__-" in base64url ("+//+" in base64).
    expect([...keyBytes('-__-')]).toEqual([0xfb, 0xff, 0xfe])
    expect([...keyBytes('AQID')]).toEqual([1, 2, 3])
    // A length that is not a multiple of four is padded back.
    expect([...keyBytes('AQI')]).toEqual([1, 2])
    expect(
      keyBytes('BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'),
    ).toHaveLength(65)
  })
})

it('only completes the missing push step and queries lost replies without resending', async () => {
  const calls: string[] = []
  let host = true,
    browser = true,
    refused = true,
    unreadable = false,
    browserOffline = false
  const sub = {
    options: { applicationServerKey: new Uint8Array([0]).buffer },
    toJSON: () => ({ endpoint: 'https://push.invalid/', keys: { auth: 'a', p256dh: 'p' } }),
    unsubscribe: async () => {
      calls.push('browser-off')
      if (refused) {
        refused = false
        return false
      }
      browser = false
      return true
    },
  }
  const reg = {
    pushManager: {
      getSubscription: async () => {
        if (browserOffline) throw Error('unavailable')
        return browser ? sub : null
      },
      subscribe: async () => {
        calls.push('browser-on')
        browser = true
        return sub
      },
    },
  }
  vi.stubGlobal('localStorage', { getItem: () => 'device' })
  vi.stubGlobal('window', { isSecureContext: true, PushManager: {}, Notification: {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('navigator', {
    userAgent: 'Mobile',
    serviceWorker: { getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg) },
  })
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: async () => 'granted' })
  const { useBackend } = await import('@/lib/backend')
  useBackend({
    icon: () => '',
    readOnly: true,
    listen: async () => () => {},
    async invoke(cmd) {
      if (cmd === 'push_status') {
        if (unreadable) throw Error('offline')
        return {
          devices: 1,
          subscribed: host,
          fingerprint: host ? await subscriptionFingerprint(sub.toJSON()) : null,
        } as never
      }
      if (cmd === 'push_key') return 'AA' as never
      calls.push(cmd)
      if (cmd === 'push_unsubscribe') {
        host = false
        return undefined as never
      }
      if (cmd === 'push_subscribe') {
        host = true
        unreadable = true
        throw Error('lost reply')
      }
      throw Error(cmd)
    },
  })
  const { usePush } = await import('@/lib/push')
  const push = usePush()
  try {
    await push.refresh()
    expect(await push.disable()).toBe('partial')
    expect(await push.disable()).toBe('ok')
    expect(calls).toEqual(['push_unsubscribe', 'browser-off', 'browser-off'])
    expect(await push.enable()).toBe('unknown')
    expect(push.state.value).toBe('unknown')
    expect(await push.query(true)).toBe('unknown')
    unreadable = false
    browserOffline = true
    expect(await push.query(true)).toBe('unknown')
    expect(push.state.value).toBe('unknown')
    browserOffline = false
    const reopened = usePush()
    await reopened.refresh()
    expect(reopened.state.value).toBe('on')
    expect(await reopened.enable()).toBe('ok')
    expect(await push.query(true)).toBe('ok')
    expect(await push.enable()).toBe('ok')
    expect(calls).toEqual(['push_unsubscribe', 'browser-off', 'browser-off', 'browser-on', 'push_subscribe'])
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each(['rejected', 'lost reply', 'missing keys'])(
  'verifies a replacement against its own subscription after %s',
  async (failure) => {
    const current = { endpoint: 'https://push.invalid/new', keys: { p256dh: 'new', auth: 'new' } }
    let stored = { endpoint: 'https://push.invalid/old', keys: { p256dh: 'old', auth: 'old' } }
    const sub = {
      options: { applicationServerKey: new Uint8Array([0]).buffer },
      toJSON: () => (failure === 'missing keys' ? {} : current),
    }
    let subscribed = false
    const reg = {
      pushManager: {
        getSubscription: async () => (subscribed ? sub : null),
        subscribe: async () => {
          subscribed = true
          return sub
        },
      },
    }
    vi.stubGlobal('localStorage', { getItem: () => 'device' })
    vi.stubGlobal('window', { isSecureContext: true, PushManager: {}, Notification: {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('navigator', {
      userAgent: 'Mobile',
      serviceWorker: { getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg) },
    })
    vi.stubGlobal('Notification', { permission: 'granted' })
    const { useBackend } = await import('@/lib/backend')
    const checks: unknown[] = []
    const submissions: unknown[] = []
    useBackend({
      readOnly: true,
      icon: () => '',
      listen: async () => () => {},
      async invoke(cmd, args) {
        if (cmd === 'push_key') return 'AA' as never
        if (cmd === 'push_status') {
          checks.push(args)
          return {
            devices: 1,
            subscribed: true,
            fingerprint: await subscriptionFingerprint(stored),
          } as never
        }
        if (cmd === 'push_subscribe') {
          submissions.push(args)
          if (failure === 'rejected' && submissions.length === 1) throw Error('rejected')
          stored = current
          if (failure === 'lost reply') throw Error('no reply')
          return undefined as never
        }
        throw Error(cmd)
      },
    })
    try {
      const { usePush } = await import('@/lib/push')
      const push = usePush()
      await push.refresh()
      expect(checks).toEqual([{ id: 'device' }])
      expect(push.state.value).toBe('off')
      const result = await push.enable()
      const reopened = usePush()
      await reopened.refresh()
      expect(checks.at(-1)).toEqual({ id: 'device' })
      expect(reopened.state.value).toBe(failure === 'lost reply' ? 'on' : 'off')
      expect(submissions).toHaveLength(failure === 'missing keys' ? 0 : 1)
      if (failure !== 'lost reply') expect(await reopened.test()).toBe(false)
      if (failure === 'missing keys') {
        expect(result).not.toBe('ok')
        expect(push.state.value).not.toBe('on')
        expect(submissions).toHaveLength(0)
        return
      }
      if (failure === 'rejected') {
        expect(result).toBe('partial')
        expect(push.state.value).toBe('off')
        expect(push.error.value).toBeTruthy()
        await push.refresh()
        expect(checks.at(-1)).toEqual({ id: 'device' })
        expect(push.state.value).toBe('unknown')
        expect(await push.query(true)).toBe('partial')
        expect(submissions).toHaveLength(1)
        expect(await reopened.enable()).toBe('ok')
        expect(reopened.state.value).toBe('on')
        expect(submissions).toHaveLength(2)
        expect(await push.query(true)).toBe('ok')
      } else {
        expect(result).toBe('ok')
        expect(await push.enable()).toBe('ok')
        expect(submissions).toHaveLength(1)
      }
      for (const check of checks) expect(check).toStrictEqual({ id: 'device' })
      for (const request of submissions) expect(request).toStrictEqual({ id: 'device', subscription: current })
      expect(push.state.value).toBe('on')
    } finally {
      vi.unstubAllGlobals()
    }
  },
)
