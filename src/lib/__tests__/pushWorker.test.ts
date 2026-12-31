import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const script = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')

// Each start runs a fresh copy of the actual worker against the phone's existing notifications.
function start(registration: object) {
  let push: (event: object) => void
  const self = {
    registration,
    addEventListener(name: string, listener: typeof push) {
      if (name === 'push') push = listener
    },
  }
  runInNewContext(script, { self, URL, crypto: { getRandomValues: crypto.getRandomValues.bind(crypto) } })
  return (tag: string, url = '/#/?dialog=notify') =>
    new Promise<void>((waitUntil) => {
      const data = { json: () => ({ title: 'Reminder', body: 'A', tag, url }) }
      push({ data, waitUntil })
    })
}

function phone() {
  // This browser neither replaces a matching tag nor filters the list by tag.
  const visible = new Set<NotificationOptions & { close(): void }>()
  const registration = {
    getNotifications: async () => [...visible],
    showNotification: vi.fn(async (_title: string, options: NotificationOptions) => {
      const n = { ...options, close: () => visible.delete(n) }
      visible.add(n)
    }),
  }
  return { registration, visible }
}

it('shows every push but leaves just the latest copy even when deliveries overlap or the worker restarts', async () => {
  const { registration, visible } = phone()
  const push = start(registration)
  await Promise.all([push('mmk-42'), push('mmk-42')])
  expect(visible.size).toBe(1)
  const [first] = visible
  await push('mmk-42')
  expect(visible.has(first!)).toBe(false)
  await start(registration)('mmk-42')
  expect(visible.size).toBe(1)
  expect(registration.showNotification).toHaveBeenCalledTimes(4)
})

it('keeps other hours, test messages and unrelated notifications with the same text', async () => {
  const { registration, visible } = phone()
  const push = start(registration)
  await push('mmk-41')
  await push('mmk-test')
  await push('mmk-0')
  await push('mmk-42')
  await push('mmk-42')
  expect([...visible].map((n) => n.tag)).toEqual(['mmk-41', 'mmk-test', 'mmk-0', 'mmk-42'])
})

it('keeps the original if showing a replacement fails, then accepts another delivery', async () => {
  const { registration, visible } = phone()
  const push = start(registration)
  await push('mmk-42')
  const [first] = visible
  registration.showNotification.mockRejectedValueOnce(Error('cannot display'))
  await expect(push('mmk-42')).rejects.toThrow('cannot display')
  expect([...visible]).toEqual([first])
  await push('mmk-42')
  expect(visible.size).toBe(1)
  expect(visible.has(first!)).toBe(false)
})

it('still displays and preserves safe tap routes when notifications cannot be listed', async () => {
  const { registration, visible } = phone()
  const { showNotification } = registration
  await start({ showNotification })('mmk-42', '/#/quests')
  await start({
    showNotification,
    getNotifications: async () => {
      throw Error('unsupported')
    },
  })('mmk-43', 'https://elsewhere.invalid/')
  expect([...visible].map((n) => n.data.url)).toEqual(['/#/quests', '/'])
})

it('uses the stored message ID after restart if the phone drops the native tag', async () => {
  const { registration, visible } = phone()
  await start(registration)('mmk-42')
  const [first] = visible
  delete first!.tag
  await start(registration)('mmk-42')
  expect(visible.size).toBe(1)
  expect(visible.has(first!)).toBe(false)
})

it('leaves a native replacement intact even if closing a stale handle would dismiss it too', async () => {
  const { registration, visible } = phone()
  const push = start(registration)
  await push('mmk-42')
  const [first] = visible
  first!.close = () => visible.clear()
  const display = registration.showNotification.getMockImplementation()!
  registration.showNotification.mockImplementationOnce((title, options) => {
    visible.clear()
    return display(title, options)
  })
  await push('mmk-42')
  expect(visible.size).toBe(1)
})

it('does not clean up from a stale list that still lacks the new display', async () => {
  const { registration, visible } = phone()
  const push = start(registration)
  await push('mmk-42')
  const stale = [...visible]
  registration.getNotifications = async () => stale
  await push('mmk-42')
  expect(visible.has(stale[0]!)).toBe(true)
  expect(registration.showNotification).toHaveBeenCalledTimes(2)
})
