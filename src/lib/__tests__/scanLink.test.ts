import { afterEach, describe, expect, it, vi } from 'vitest'
import { onMounted, onBeforeUnmount } from 'vue'
import { adopt, parseLink, verifyLink, useScanner } from '@/lib/scanLink'

describe('scanLink', () => {
  const here = { origin: 'https://host.example:16800', reload: vi.fn(), href: '' } as unknown as Location
  const link = 'https://host.example:16800/#k=new'
  afterEach(() => vi.unstubAllGlobals())

  it('accepts only this version of MMK links, with a single key in a fragment', () => {
    expect(parseLink(' https://host.example:16800/#k=abc ')?.key).toBe('abc')
    expect(parseLink('http://192.0.2.1:16800/#k=a%2Bb')?.key).toBe('a+b')
    for (const s of [
      '',
      'hello',
      'https://host.example/',
      'javascript:alert(1)#k=1',
      'ftp://host.example/#k=1',
      'https://other@pc/#k=1',
      'https://pc/?k=old',
      'https://pc/#k=x&k=y',
      'https://pc/other#k=a',
    ]) {
      expect(parseLink(s)).toBeNull()
    }
  })

  it('checks the role without saving a key or asking for a cookie, including a valid view-only role', async () => {
    const storageWrites: string[] = []
    vi.stubGlobal('localStorage', { setItem: (k: string) => storageWrites.push(k) })
    const request = vi.fn(async () => Response.json(false))
    vi.stubGlobal('fetch', request)
    expect(await verifyLink(parseLink(link)!, here)).toBe(false)
    expect(request).toHaveBeenCalledExactlyOnceWith(
      '/api/web_role',
      expect.objectContaining({
        credentials: 'omit',
        redirect: 'error',
        headers: expect.objectContaining({ 'x-mmk-key': 'new' }),
      }),
    )
    expect(storageWrites).toHaveLength(0)
  })

  it('rejects an expired key at apply without changing storage or leaving', async () => {
    const storageWrites: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => 'old', setItem: (k: string) => storageWrites.push(k) })
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(true))
        .mockResolvedValueOnce(new Response(null, { status: 401 })),
    )
    expect(await adopt(parseLink(link)!, here)).toBe(false)
    expect(storageWrites).toHaveLength(0)
    expect(here.reload).not.toHaveBeenCalled()
    expect(here.href).toBe('')
  })

  it('requires a same-site admin key to recover a pending operation before a session is opened', async () => {
    const request = vi.fn(async () => Response.json(false))
    vi.stubGlobal('fetch', request)
    const save = vi.fn()
    vi.stubGlobal('localStorage', { getItem: () => 'old', setItem: save })
    expect(await adopt(parseLink(link)!, here, vi.fn(), true)).toBe(false)
    expect(request).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
  })

  it('allows first pairing only after role and session acceptance', async () => {
    const storageWrites: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_: string, v: string) => storageWrites.push(v) })
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json(false))
        .mockResolvedValueOnce(new Response(null, { status: 204 })),
    )
    expect(await adopt(parseLink(link)!, here)).toBe(true)
    expect(storageWrites).toEqual(['new'])
    expect(here.reload).toHaveBeenCalledOnce()
  })
})

it('accepts messages from the expected origin and popup only, and cancels a pending check without writing', async () => {
  const source = { origin: 'https://old.example' } as Location
  const target = 'https://new.example'
  const child = { closed: false, postMessage: vi.fn() }
  const win = Object.assign(new EventTarget(), { open: () => child })
  const storageWrites: string[] = []
  vi.stubGlobal('window', win)
  vi.stubGlobal('localStorage', { setItem: (k: string) => storageWrites.push(k) })
  const abort = new AbortController()
  const check = verifyLink(parseLink(target + '/#k=temporary')!, source, abort.signal)
  const send = (origin: string, from: unknown, data: unknown) =>
    win.dispatchEvent(Object.assign(new Event('message'), { origin, source: from, data }))
  try {
    send('https://other.example', child, 'mmk-pair-ready')
    send(target, {}, 'mmk-pair-ready')
    expect(child.postMessage).not.toHaveBeenCalled()
    send(target, child, 'mmk-pair-ready')
    expect(child.postMessage).toHaveBeenCalledExactlyOnceWith({ mmkKey: 'temporary' }, target)
    send(target, {}, { mmkRole: true })
    send('https://other.example', child, { mmkRole: true })
    abort.abort()
    send(target, child, { mmkRole: true })
    expect(await check).toBeNull()
    expect(storageWrites).toHaveLength(0)
  } finally {
    abort.abort()
    vi.unstubAllGlobals()
  }
})

it('leaves the old connection intact when the target does not respond', async () => {
  vi.useFakeTimers()
  const source = { origin: 'https://first.example', href: 'https://first.example/' } as Location
  const win = Object.assign(new EventTarget(), { open: () => ({ closed: false, postMessage: vi.fn() }) })
  vi.stubGlobal('window', win)
  try {
    const check = adopt(parseLink('https://second.example/#k=next')!, source)
    await vi.advanceTimersByTimeAsync(16000)
    expect(await check).toBe(false)
    expect(source.href).toBe('https://first.example/')
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

vi.mock('vue', async (original) => ({
  ...(await original<typeof import('vue')>()),
  onMounted: vi.fn(),
  onBeforeUnmount: vi.fn(),
}))

describe('viewer scanner', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })
  it('starts on mount, permits retry after denial and stops a late grant on unmount', async () => {
    const grant = Promise.withResolvers<MediaStream>()
    const stop = vi.fn()
    const getUserMedia = vi.fn().mockRejectedValueOnce(new Error('denied')).mockReturnValueOnce(grant.promise)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    const scanner = useScanner(() => false)
    expect(getUserMedia).not.toHaveBeenCalled()
    await vi.mocked(onMounted).mock.calls[0]![0]()
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    })
    expect(scanner.error.value).toBe('scan.cameraDenied')
    expect(scanner.active.value).toBe(false)
    const retry = scanner.start()
    expect(scanner.active.value).toBe(true)
    vi.mocked(onBeforeUnmount).mock.calls[0]![0]()
    grant.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream)
    await retry
    expect(stop).toHaveBeenCalledOnce()
    expect(scanner.active.value).toBe(false)
  })
})
