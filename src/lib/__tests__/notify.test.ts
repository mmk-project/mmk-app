import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setGameRegion, setLangPref } from '@/lib/i18n'
import { ago, channelNames, popsUp, unreadIds, upcomingAt, withNotice } from '@/lib/notify'
import type { Notification, NotifyList, RiftSchedule } from '@/types'

const n = (id: number, over: Partial<Notification> = {}): Notification => ({
  id,
  kind: 'altering',
  at: 1000,
  character: '甲',
  title: 't',
  body: 'b',
  quiet: false,
  channels: ['app', 'remote'],
  failed: [],
  ...over,
})

describe('notify', () => {
  beforeEach(() => setLangPref('zh-TW'))

  it('uses the host clock, expires openings and never promotes predictions when no notice arrives', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(9_000_000)
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    try {
      const { createPinia } = await import('pinia')
      const { api } = await import('@/lib/backend')
      const { useNotifyStore } = await import('@/stores/notify')
      setGameRegion('tw')
      const store = useNotifyStore(createPinia())
      const next = { startsAt: 131_500_000, expiresAt: 132_400_000 }
      const rift: RiftSchedule = {
        state: 'open',
        nowMs: 1_809_000,
        measured: { startsAt: 1_000_000, expiresAt: 1_900_000 },
        openUntil: 1_810_000,
        next,
      }
      vi.spyOn(api, 'notifications').mockResolvedValue({ items: [], upcoming: [], rift: { seq: 1, schedule: rift } })
      await store.load()
      const current = () => store.riftAt(Date.now() / 1000)
      expect(current()).toMatchObject({ state: 'open', nowMs: 1_809_000, next })
      await vi.advanceTimersByTimeAsync(1000)
      expect(current()?.state).toBe('forecast')
      store.updateRift({ seq: 2, schedule: rift })
      expect(current()).toMatchObject({ state: 'forecast', nowMs: 1_810_000 })
      await vi.advanceTimersByTimeAsync(129_690_000)
      expect(current()).toMatchObject({ state: 'forecast', nowMs: 131_500_000, next })
      await vi.advanceTimersByTimeAsync(900_000)
      expect(current()).toMatchObject({ state: 'expired', next: null })
      store.updateRift({
        seq: 3,
        schedule: { ...rift, measured: next, next: null, nowMs: 132_399_000, openUntil: next.expiresAt },
      })
      expect(current()?.state).toBe('expired')
      expect(api.notifications).toHaveBeenCalledTimes(1)
      store.updateRift(null)
      const late = Promise.withResolvers<NotifyList>()
      vi.mocked(api.notifications).mockReturnValueOnce(late.promise)
      const loading = store.load()
      await vi.advanceTimersByTimeAsync(2_000)
      late.resolve({ items: [], upcoming: [], rift: { seq: 3, schedule: rift } })
      await loading
      expect(current()?.state).not.toBe('open')
      store.$dispose()
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  it('keeps a newer rift event across an older list and drops stale data on disconnect or a region change', async () => {
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    try {
      const { createPinia } = await import('pinia')
      const { api } = await import('@/lib/backend')
      const { useNotifyStore } = await import('@/stores/notify')
      setGameRegion('tw')
      const store = useNotifyStore(createPinia())
      const old = Promise.withResolvers<NotifyList>()
      const rift: RiftSchedule = { state: 'unknown', nowMs: 1_000_000, measured: null, next: null, openUntil: null }
      const list: NotifyList = { items: [], upcoming: [], rift: { seq: 1, schedule: rift } }
      vi.spyOn(api, 'notifications').mockReturnValueOnce(old.promise).mockResolvedValue(list)
      const loading = store.load()
      store.updateRift({ seq: 2, schedule: { ...rift, state: 'maintenance' } })
      old.resolve(list)
      await loading
      const current = () => store.riftAt(Date.now() / 1000)
      expect(current()?.state).toBe('maintenance')
      store.updateRift(null)
      expect(current()).toBeNull()
      await store.load()
      expect(current()?.state).toBe('unknown')
      const maintenance = { seq: 4, schedule: { ...rift, state: 'maintenance' as const } }
      vi.mocked(api.notifications).mockResolvedValueOnce({ ...list, rift: maintenance })
      const newer = store.load()
      store.updateRift({ seq: 2, schedule: rift })
      await newer
      expect(current()?.state).toBe('maintenance')
      store.updateRift({
        seq: 3,
        schedule: {
          ...rift,
          state: 'open',
          openUntil: 1_900_000,
          measured: { startsAt: 1_000_000, expiresAt: 1_900_000 },
        },
      })
      expect(current()?.state).toBe('maintenance')
      store.updateRift({ seq: 5, schedule: null })
      store.updateRift(maintenance)
      expect(current()).toBeNull()
      store.updateRift({ seq: 6, schedule: rift })
      const first = Promise.withResolvers<NotifyList>()
      vi.mocked(api.notifications)
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce({ ...list, rift: { seq: 7, schedule: rift } })
      const pending = store.load()
      await store.load()
      first.resolve({ ...list, rift: { ...maintenance, seq: 8 } })
      await pending
      expect(current()?.state).toBe('maintenance')
      setGameRegion('jp')
      expect(current()).toBeNull()
      const ordinary = n(11, { at: Date.now() / 1000 })
      const notice = n(12, { kind: 'abyss', at: Date.now() / 1000 })
      vi.mocked(api.notifications).mockResolvedValueOnce({
        items: [notice, ordinary],
        upcoming: [notice, ordinary],
        rift: { ...maintenance, region: 'tw' },
      })
      await store.load()
      expect(store.items).toEqual([ordinary])
      expect(store.upcoming).toEqual([ordinary])
      store.updateRift({ seq: 1, region: 'jp', schedule: rift })
      expect(current()?.state).toBe('unknown')
      store.updateRift({ ...maintenance, region: 'tw' })
      store.updateRift(maintenance) // legacy TW host
      expect(current()?.state).toBe('unknown')
      store.updateRift({ seq: 2, region: 'jp', schedule: null })
      store.updateRift({ seq: 1, region: 'jp', schedule: rift })
      expect(current()).toBeNull()
      store.updateRift({ seq: 3, region: 'jp', schedule: rift })
      const late = Promise.withResolvers<NotifyList>()
      vi.mocked(api.notifications).mockReturnValueOnce(late.promise)
      const loadingJp = store.load()
      setGameRegion('tw')
      late.resolve({ ...list, rift: { ...maintenance, region: 'jp' } })
      await loadingJp
      expect(current()).toBeNull()
      store.updateRift(maintenance)
      expect(current()?.state).toBe('maintenance')
      setGameRegion('other')
      store.updateRift({ ...maintenance, seq: 5 })
      expect(current()).toBeNull()
      store.$dispose()
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  it('pops up only what this device wants, and nothing of quiet hours', () => {
    const prefs = { toasts: true, muted: ['daily' as const] }
    expect(popsUp(n(1), prefs, false)).toBe(true)
    expect(popsUp(n(1, { kind: 'daily' }), prefs, true)).toBe(false)
    expect(popsUp(n(1, { quiet: true }), prefs, false)).toBe(false)
    expect(popsUp(n(1), { toasts: false, muted: [] }, true)).toBe(false)
  })

  it('pops up where the host sends it: the app’s window, or pages opened from other devices', () => {
    const prefs = { toasts: true, muted: [] }
    const appOnly = n(1, { channels: ['app', 'native'] })
    expect(popsUp(appOnly, prefs, false)).toBe(true)
    expect(popsUp(appOnly, prefs, true)).toBe(false)
    const remoteOnly = n(2, { channels: ['remote'] })
    expect(popsUp(remoteOnly, prefs, false)).toBe(false)
    expect(popsUp(remoteOnly, prefs, true)).toBe(true)
    expect(popsUp(n(3, { channels: [] }), prefs, false)).toBe(false)
  })

  it('counts those after the last seen, and takes each notice once', () => {
    const items = [n(3), n(2), n(1)]
    expect(unreadIds(items, 1, 0).size).toBe(2)
    expect(unreadIds(items, 3, 0).size).toBe(0)
    expect(withNotice(items, n(4)).map((x) => x.id)).toEqual([4, 3, 2, 1])
    expect(withNotice(items, n(2)).map((x) => x.id)).toEqual([3, 2, 1])
    expect(withNotice(items, n(4), 2).map((x) => x.id)).toEqual([4, 3])
  })

  it.each(['tw', 'jp'] as const)(
    'tracks read rifts on %s independently of the other service and shared items',
    async (region) => {
      const other = region === 'tw' ? 'jp' : 'tw'
      // Upgrading a legacy device carries seen rifts over to TW only.
      const kept = new Map([['mmk.notify.seen', '2']])
      vi.stubGlobal('window', new EventTarget())
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => kept.get(k) ?? null,
        setItem: (k: string, v: string) => kept.set(k, v),
      })
      try {
        const { createPinia } = await import('pinia')
        const { nextTick } = await import('vue')
        const { api } = await import('@/lib/backend')
        const { useNotifyStore } = await import('@/stores/notify')
        const notices = vi.spyOn(api, 'notifications')
        const at = Date.now() / 1000
        const first = n(1, { at })
        const rift = n(2, { at, kind: 'abyss' })
        const shared = n(3, { at })
        const foreign = n(4, { at, kind: 'abyss' })
        let store = useNotifyStore(createPinia())
        const load = async (host: string, items: Notification[]) => {
          setGameRegion(host)
          notices.mockResolvedValueOnce({ items, upcoming: [], rift: { seq: 1, region: host, schedule: null } })
          await store.load()
        }
        await load(region, [rift, first])
        expect(store.unread).toBe(region === 'tw' ? 0 : 1)
        store.markRead()
        await load(other, [first])
        expect(store.unread).toBe(0)
        await load(region, [rift, first])
        expect(store.unread).toBe(0)
        await load(other, [foreign, shared, first])
        expect(store.unread).toBe(2)
        await load(region, [n(5, { at }), shared, rift, first])
        store.markRead()
        await nextTick()
        store.$dispose()
        store = useNotifyStore(createPinia())
        await load(other, [n(5, { at }), foreign, shared, first])
        expect(store.unread).toBe(1)
        expect([...store.unreadIds]).toEqual([4])
        store.markRead()
        expect(store.unread).toBe(0)
        await load(other, [])
        await load(other, [n(2, { at }), n(1, { at, kind: 'abyss' })])
        expect(store.unread).toBe(2)
        store.$dispose()
      } finally {
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
      }
    },
  )

  it.each(['tw', 'jp'] as const)('resets %s read state on a shared reset but not a filtered list', async (region) => {
    const other = region === 'tw' ? 'jp' : 'tw'
    vi.stubGlobal('window', new EventTarget())
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem })
    try {
      const { createPinia } = await import('pinia')
      const { nextTick } = await import('vue')
      const { api } = await import('@/lib/backend')
      const { useNotifyStore } = await import('@/stores/notify')
      const notices = vi.spyOn(api, 'notifications')
      const store = useNotifyStore(createPinia())
      const at = Date.now() / 1000
      const rift = n(2, { at, kind: 'abyss' })
      const load = async (host: string, items: Notification[], historyReset?: boolean) => {
        setGameRegion(host)
        notices.mockResolvedValueOnce({
          items,
          upcoming: [],
          historyReset,
          rift: { seq: 1, region: host, schedule: null },
        })
        await store.load()
        await nextTick()
      }
      await load(region, [rift])
      store.markRead()
      await load(other, [])
      await load(region, [rift])
      expect(store.unread).toBe(0)
      await load(other, [], true)
      setItem.mockClear()
      await load(other, [], true)
      expect(setItem.mock.calls.filter(([key]) => key.startsWith('mmk.notify.'))).toHaveLength(0)
      await load(region, [n(1, { at, kind: 'abyss' })])
      expect(store.unread).toBe(1)
      store.$dispose()
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  it('expires history and the badge at 24 hours without removing scheduled notices', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000 * 1000)
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    try {
      const { createPinia } = await import('pinia')
      const { api } = await import('@/lib/backend')
      const { useNotifyStore } = await import('@/stores/notify')
      vi.spyOn(api, 'notifications').mockResolvedValue({
        items: [n(2), n(1, { at: 1000 - 86400 })],
        upcoming: [n(0, { at: 100000 })],
      })
      const store = useNotifyStore(createPinia())
      await store.load()
      expect(store.unread).toBe(1)
      await vi.advanceTimersByTimeAsync(86400000)
      expect(store.items).toHaveLength(0)
      expect(store.unread).toBe(0)
      expect(store.upcoming).toHaveLength(1)
      store.$dispose()
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  it('refreshes relative times on reopen, incoming notices and a late list, without marking anything read', async () => {
    vi.stubGlobal('window', {})
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    try {
      const { createPinia } = await import('pinia')
      const { api } = await import('@/lib/backend')
      const { useNotifyStore } = await import('@/stores/notify')
      const store = useNotifyStore(createPinia())
      const initial = { items: [n(1)], upcoming: [] }
      const next = Promise.withResolvers<typeof initial>()
      vi.spyOn(api, 'notifications')
        .mockResolvedValueOnce(initial)
        .mockReturnValueOnce(next.promise)
        .mockResolvedValueOnce({ items: [n(2, { at: 2200 }), n(1)], upcoming: [] })
      await store.load()
      store.markRead()
      clock.mockReturnValue(1_600_000)
      const loading = store.load()
      expect(ago(store.items[0]!.at, store.asOf)).toBe('10 分鐘前')
      clock.mockReturnValue(1_720_000)
      next.resolve(initial)
      await loading
      expect(ago(store.items[0]!.at, store.asOf)).toBe('12 分鐘前')
      clock.mockReturnValue(2_200_000)
      store.hear(n(2, { at: 2200, quiet: true }))
      expect(ago(store.items[1]!.at, store.asOf)).toBe('20 分鐘前')
      expect(store.unread).toBe(1)
      expect(store.seen).toBe(1)
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  it('says when, near now', () => {
    const now = 1_800_000_000
    expect(ago(now - 30, now)).toBe('剛剛')
    expect(ago(now - 600, now)).toBe('10 分鐘前')
    expect(ago(now - 7200, now)).toBe('2 小時前')
    expect(ago(now - 3 * 86400, now)).toMatch(/^\d+\/\d+ \d\d:\d\d$/)
    setLangPref('en')
    expect(ago(now - 600, now)).toBe('10 min ago')
    expect(upcomingAt(now + 60, now)).toMatch(/^(\d+\/\d+ )?\d\d:\d\d$/)
  })
})

describe('channelNames', () => {
  beforeEach(() => setLangPref('zh-TW'))
  it('names each channel as the settings do, in a list', () => {
    expect(channelNames(['push', 'native'])).toBe('行動裝置推播、系統通知')
    expect(channelNames([])).toBe('')
  })
})
