import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_BARTER, type TrackSnapshot, type TrackPatch } from '@/types'

const setBarter = vi.fn<(patch: TrackPatch) => Promise<TrackSnapshot>>()
const getBarter = vi.fn<() => Promise<TrackSnapshot>>()
vi.mock('@/lib/backend', () => ({ api: { setBarter: (b: TrackPatch) => setBarter(b), getBarter: () => getBarter() } }))
const mem = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
})

const snapshot = (key: string, generation: string, tracked: number[] = []): TrackSnapshot => ({
  unreadable: false,
  scope: key ? { key, generation } : null,
  generation,
  track: { ...DEFAULT_BARTER, tracked, order: [9], byArea: false, needOrder: ['item:3'] },
})
async function store() {
  setActivePinia(createPinia())
  const { useBarterStore } = await import('@/stores/barter')
  return useBarterStore()
}
describe('shared tracking', () => {
  beforeEach(() => {
    mem.clear()
    vi.resetAllMocks()
  })
  it('locks edits until the real profile is restored without switching characters', async () => {
    vi.useFakeTimers()
    try {
      const s = await store()
      const locked = { ...snapshot('tw-1', '1'), unreadable: true }
      const recovered = snapshot('tw-1', '1', [7])
      getBarter.mockResolvedValueOnce(recovered)
      s.apply(locked)
      expect(s.editable).toBe(false)
      expect(() => s.patch({ custom: { 'item:7': 10 } })).toThrow()
      await vi.advanceTimersByTimeAsync(3100)
      expect(s.editable).toBe(true)
      s.apply(locked)
      expect(s.tracked).toEqual([7])
      await vi.advanceTimersByTimeAsync(3100)
      expect(getBarter).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
  it('blank profile stays empty, ignoring old device storage', async () => {
    localStorage.setItem('barter.tracked', '[5]')
    const s = await store()
    s.apply(snapshot('tw-1', '1'))
    expect(s.tracked).toEqual([])
    expect(s.favorites).toEqual([])
    expect(setBarter).not.toHaveBeenCalled()
  })
  it('rejects stale sync across accounts, region and A → B → A', async () => {
    const s = await store()
    const host = snapshot('tw-1', '1', [1001])
    host.track.favorites = ['item:7']
    s.apply(host)
    expect(s.tracked).toEqual([1001])
    s.apply(snapshot('', '2'))
    expect(s.tracked).toEqual([])
    s.apply(snapshot('tw-2', '3'))
    s.apply(host)
    expect(s.favorites).toEqual([])
    s.apply(snapshot('jp-1', '4'))
    s.apply(snapshot('tw-1', '5', [3]))
    s.apply(host)
    expect(s.tracked).toEqual([3])
  })
  it('drops a delayed write without a refresh after A → B → A', async () => {
    const s = await store()
    const old = snapshot('tw-1', '9', [1001])
    s.apply(old)
    let reply!: (s: TrackSnapshot) => void
    setBarter.mockReturnValueOnce(
      new Promise((resolve) => {
        reply = resolve
      }),
    )
    const previous = s.setFavorite('item:7', true)
    s.apply(snapshot('tw-2', '10', [1002]))
    s.apply(snapshot('tw-1', '11', [1101]))
    const late = { ...old, track: { ...old.track, revision: '42', favorites: ['item:7'] } }
    reply(late)
    await expect(previous).rejects.toThrow('Account changed')
    expect(getBarter).not.toHaveBeenCalled()
    expect(s.generation).toBe('11')
    expect(s.tracked).toEqual([1101])
    expect(s.favorites).toEqual([])
  })
  it.each(['resolve', 'reject'])('does not refresh the new account on a late %s', async (outcome) => {
    const s = await store()
    const old = snapshot('tw-1', '1')
    s.apply(old)
    const patch = s.patch({ favorites: { 'item:7': true } })
    const request = Promise.withResolvers<TrackSnapshot>()
    setBarter.mockReturnValueOnce(request.promise)
    const pending = s.save(patch)
    s.apply(snapshot('tw-2', '2', [1001]))
    if (outcome === 'resolve') request.resolve(old)
    else request.reject(new Error('offline'))
    await expect(pending).rejects.toThrow()
    expect(getBarter).not.toHaveBeenCalled()
    await expect(s.save(patch)).rejects.toThrow('Account changed')
    expect(setBarter).toHaveBeenCalledTimes(1)
    expect(s.tracked).toEqual([1001])
  })
  it('ignores a failure refresh already in flight when the account changes', async () => {
    const s = await store()
    s.apply(snapshot('tw-1', '1'))
    const refresh = Promise.withResolvers<TrackSnapshot>()
    setBarter.mockRejectedValueOnce(new Error('offline'))
    getBarter.mockReturnValueOnce(refresh.promise)
    const pending = s.save(s.patch({ custom: { 'item:7': 72 } }))
    await vi.waitFor(() => expect(getBarter).toHaveBeenCalledTimes(1))
    s.apply(snapshot('tw-2', '2', [1001]))
    refresh.resolve(snapshot('tw-2', '2', [1002]))
    await expect(pending).rejects.toThrow('offline')
    expect(s.tracked).toEqual([1001])
  })
  it('retries the desired favorite using the refreshed revision without reversing it', async () => {
    const s = await store()
    const host = snapshot('tw-1', '10')
    s.apply(host)
    const fresh = { ...host, track: { ...host.track, revision: '1', favorites: ['item:7'] } }
    setBarter.mockRejectedValueOnce(new Error('stale')).mockResolvedValueOnce(fresh)
    getBarter.mockResolvedValueOnce(fresh)
    await expect(s.setFavorite('item:7', true)).rejects.toThrow('stale')
    await s.setFavorite('item:7', true)
    expect(setBarter).toHaveBeenLastCalledWith({
      scope: host.scope,
      revision: '1',
      favorites: { 'item:7': true },
    })
    expect(s.favorites).toEqual(['item:7'])
  })
  it('sends just the changed key and keeps the star unchanged on failure', async () => {
    const s = await store()
    const host = snapshot('tw-1', '10', [1, 2])
    s.apply(host)
    setBarter.mockRejectedValueOnce(new Error('write failed'))
    getBarter.mockResolvedValueOnce(host)
    await expect(s.setFavorite('item:7', true)).rejects.toThrow()
    expect(s.favorites).toEqual([])
    expect(setBarter).toHaveBeenCalledWith({
      scope: host.scope,
      revision: host.track.revision,
      favorites: { 'item:7': true },
    })
    setBarter.mockResolvedValueOnce({ ...host, track: { ...host.track, revision: '1', favorites: ['item:7'] } })
    await s.setFavorite('item:7', true)
    s.apply(host)
    expect(s.favorites).toEqual(['item:7'])
    expect(s.tracked).toEqual([1, 2])
  })
})
