import { describe, expect, it } from 'vitest'
import { settingsValues, createDraft, type Settings } from '@/components/settingsDraft'
import { risks, risksFor, commandRisk } from '@/components/settingsRisks'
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

const base = settings()
const live = { target: 'local', capturing: true, autoRegion: 'tw' } as const
const recording = { ...base, save: true, age: 7, count: 200, limit: 'age', folder: 'archive' }

describe('consequences use effective state and the final values only', () => {
  it.each<[Partial<Settings>, Partial<Settings>, string[]]>([
    [{ region: 'jp' }, { region: 'auto' }, ['region']],
    [{ region: 'tw' }, { region: 'auto' }, []],
    [{ nic: 'wifi' }, { nic: 'auto' }, ['nic']],
    [{ nic: 'wifi' }, { nic: 'ethernet', port: 16777 }, ['nic', 'port']],
    [{}, { days: 7 }, ['days']],
    [{}, { days: 45 }, []],
    [{ save: false }, { save: true }, ['save']],
    [{}, { folder: '' }, ['folder']],
    [{}, { folder: 'other' }, ['folder']],
    [{}, { limit: 'count' }, ['limit']],
    [{}, { age: 6 }, ['age']],
    [{}, { age: 8, count: 100 }, []],
    [{ limit: 'count' }, { count: 199 }, ['count']],
    [{ limit: 'count' }, { count: 201, age: 6 }, []],
    [{}, { save: false, age: 5, folder: 'other' }, []],
    [{}, { web: false }, ['web']],
    [{}, { webPort: 17200, tailscale: true, admin: false }, ['webPort', 'tailscale', 'admin']],
    [{ web: false, admin: false }, { web: true, webPort: 17200, tailscale: true, admin: true }, []],
    [{}, { gpu: true, allow: false, deadlock: true }, []],
    [{ allow: false }, { allow: true }, []],
  ])('before %o and changes %o produce %j', (initial, changes, expected) => {
    const before = { ...recording, ...initial }
    expect(risks(before, { ...before, ...changes }, live)).toEqual(expected)
  })
  it('excludes inactive capture, device preferences and unauthorized host settings', () => {
    const after = { ...base, nic: 'wifi', port: 16001, save: true, days: 5, admin: false }
    expect(risks(base, after, { ...live, capturing: false })).toEqual(['days', 'save', 'admin'])
    expect(risks(base, after, { ...live, target: 'host' })).toEqual(['port', 'days'])
    expect(risks(base, after, { ...live, target: 'viewer' })).toEqual([])
    expect(risks(base, { ...base, region: 'jp' }, { ...live, autoRegion: 'jp' })).toEqual([])
  })
  it('drops invalid input for the inactive retention rule without losing valid values', () => {
    const d = createDraft('local', recording)
    d.input('age', '6')
    d.input('age', '366')
    expect(d.validate()).toBe('age')
    d.set('limit', 'count')
    expect(d.validate()).toBeUndefined()
    d.input('count', '0')
    expect(d.validate()).toBe('count')
    d.input('count', '10000')
    expect(risksFor(d, true)).toEqual(['limit'])
    d.set('limit', 'age')
    expect(risksFor(d, true)).toEqual(['age'])
    expect(d.value.age).toBe(6)
    d.input('age', '')
    d.set('save', false)
    expect(d.validate()).toBeUndefined()
    expect(risksFor(d, true)).toEqual([])
  })
  it('commands compare the running source and speed, never the pending settings', () => {
    const replay = { file: 'a.pcap', speed: 1 }
    expect(commandRisk('replay', null, replay)).toBe('start')
    expect(commandRisk('replay', replay, { ...replay })).toBeUndefined()
    expect(commandRisk('replay', replay, { ...replay, speed: 2 })).toBe('speed')
    expect(commandRisk('replay', replay, { ...replay, file: 'b.pcap' })).toBe('switch')
    expect(commandRisk('replay', replay, null)).toBe('stop')
    expect(commandRisk('viewKey')).toBe('viewKey')
    expect(commandRisk('adminKey')).toBe('adminKey')
    expect(commandRisk('update')).toBe('update')
  })
})
