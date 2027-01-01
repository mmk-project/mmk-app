import { reactive } from 'vue'
import type { Channel, Config, DeviceInfo, Prefs } from '@/types'

export type Target = 'local' | 'viewer' | 'host'
export type Tab = 'system' | 'combat' | 'notify' | 'web' | 'dev' | 'awake' | 'link' | 'about'

export const deliveries = [
  { key: 'channels0', lead: 'lead0', name: 'common.processingEach', icon: 'hammer' },
  { key: 'channels1', lead: 'lead1', name: 'common.processingAll', icon: 'hammer' },
  { key: 'channels2', lead: 'lead2', name: 'common.dailyMissionsUnfinished', icon: 'tasks' },
  { key: 'channels3', lead: 'lead3', name: 'common.weeklyMissionsUnfinished', icon: 'tasks' },
  { key: 'channels4', lead: null, name: 'common.barterRestock', icon: 'shop' },
  { key: 'channels5', lead: 'lead5', name: 'common.questEndingSoon', icon: 'list' },
  { key: 'channels6', lead: null, name: 'notice.summonCircle.title', icon: 'bell' },
  { key: 'channels7', lead: 'lead7', name: 'notice.abyss.title', icon: 'bell' },
] as const

// Keep a stable primitive per rule in the settings batch. One bit per channel, in display order.
export const channels = [
  { bit: 1, name: 'settings.notify.channelApp', icon: 'window' },
  { bit: 2, name: 'settings.notify.channelRemote', icon: 'globe' },
  { bit: 4, name: 'settings.notify.channelNative', icon: 'desktop' },
  { bit: 8, name: 'settings.notify.channelPush', icon: 'phone' },
  { bit: 16, name: 'settings.notify.overlay', icon: 'pin' },
] as const

const advance = [0, 10080, 'notify'] as const
export const bounds = {
  port: [1, 65535, 'system'],
  idle: [1, 600, 'combat'],
  days: [1, 3650, 'combat'],
  people: [1, 32, 'combat'],
  smooth: [1, 100, 'combat'],
  lead0: advance,
  lead1: advance,
  lead2: advance,
  lead3: advance,
  lead5: advance,
  lead7: [0, 60, 'notify'],
  webPort: [1024, 65535, 'web'],
  age: [1, 365, 'dev'],
  count: [1, 10000, 'dev'],
} as const
export type Numeric = keyof typeof bounds
const numbers = Object.keys(bounds) as Numeric[]
const preferences = ['showPets', 'foldPets', 'hideSmall', 'smooth', 'units', 'hideMembership'] as const
const server = [
  'notice',
  'summonCharacters',
  'summonFirstHour',
  'summonLastHour',
  'abyssCharacters',
  'abyssFirstMinute',
  'abyssLastMinute',
  'quiet',
  'from',
  'to',
  ...deliveries.map((r) => r.key),
  ...deliveries.flatMap((r) => (r.lead ? [r.lead] : [])),
  'tray',
  'close',
  'region',
  'port',
  'idle',
  'days',
  'field',
  'people',
  'updateRate',
] as const
const local = [
  'abyssSubscribe',
  'abyssShare',
  'nic',
  'web',
  'webPort',
  'tailscale',
  'admin',
  'save',
  'folder',
  'age',
  'count',
  'limit',
  'gpu',
  'debug',
  'deadlock',
  'stderr',
  'allow',
] as const
const viewer = [
  'nav',
  'personal',
  'pops',
  'each',
  'all',
  'daily',
  'weekly',
  'barter',
  'quest',
  'summonCircle',
  'abyss',
  'push',
  'ask',
  'link',
] as const
const allowed = {
  local: ['language', ...server, ...preferences, ...local],
  host: ['language', ...server, ...preferences],
  viewer: ['language', ...preferences, ...viewer],
} as const
export type Key = (typeof allowed)[Target][number]
export type Settings = Record<Key, string | number | boolean>
export type Batch = {
  risks?: string[]
  confirmed?: boolean
  target: Target
  changes: Partial<Settings>
  device?: Partial<Settings>
}
export type Problem = 'min' | 'max' | 'integer'

function issue(field: Numeric, raw: string): Problem | undefined {
  const [min, max] = bounds[field]
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) return 'integer'
  if (+raw < min) return 'min'
  if (+raw > max) return 'max'
}

export function devicePreferences(settings: Settings) {
  return Object.fromEntries(preferences.map((key) => [key, settings[key]]))
}

export function createDraft(target: Target, source: Settings) {
  const base = reactive({ ...source })
  const value = reactive({ ...source })
  const raw = reactive<Partial<Record<Numeric, string>>>({})
  const errors = reactive<Partial<Record<Numeric, Problem>>>({})
  const keys: readonly Key[] = allowed[target]
  // A partially edited range survives tab switches but never replaces the last valid pair.
  type Range = { partial?: { start?: string; end?: string } }
  const range = reactive<Range>({})
  const abyssRange = reactive<Range>({})
  function enabled(key: Key) {
    if (!keys.includes(key)) return false
    if (key === 'summonCharacters' || key === 'summonFirstHour' || key === 'summonLastHour')
      return !!value.notice && !!value.channels6
    if (key === 'abyssCharacters' || key === 'abyssFirstMinute' || key === 'abyssLastMinute')
      return !!value.notice && !!value.channels7
    if (key === 'quiet' || deliveries.some((r) => r.key === key)) return !!value.notice
    if (key === 'from' || key === 'to') return !!value.notice && !!value.quiet
    const rule = deliveries.find((r) => r.lead === key)
    if (rule) return !!value.notice && !!value[rule.key]
    if (key === 'limit') return !!value.save
    if (key === 'count' || key === 'age') return !!value.save && value.limit === key
    if (key === 'webPort' || key === 'tailscale' || key === 'admin') return !!value.web
    if (['each', 'all', 'daily', 'weekly', 'barter', 'quest', 'summonCircle', 'abyss'].includes(key))
      return !!value.pops
    return true
  }
  function editTime(start?: string, end?: string, kind: 'quiet' | 'abyss' = 'quiet') {
    const from = kind === 'quiet' ? 'from' : 'abyssFirstMinute'
    const to = kind === 'quiet' ? 'to' : 'abyssLastMinute'
    const current = kind === 'quiet' ? range : abyssRange
    if (!enabled(from)) return
    if (!start || !end) {
      current.partial = { start, end }
      return
    }
    delete current.partial
    value[from] = start
    value[to] = end
  }
  function set(key: Exclude<Key, Numeric | 'from' | 'to'>, next: string | boolean | number) {
    if (!enabled(key)) return
    value[key] = next
    if (!enabled('from')) delete range.partial
    if (!enabled('abyssFirstMinute')) delete abyssRange.partial
    for (const k of numbers)
      if (!enabled(k)) {
        delete raw[k]
        delete errors[k]
      }
  }
  function check(key: Numeric) {
    const input = raw[key] ?? String(value[key])
    const problem = issue(key, input)
    if (problem) errors[key] = problem
    else {
      value[key] = Number(input)
      delete errors[key]
      delete raw[key]
    }
  }
  function input(key: Numeric, next: string) {
    if (!enabled(key)) return
    raw[key] = next
    if (!issue(key, next)) value[key] = Number(next)
    if (errors[key]) check(key)
  }
  function validate(): Numeric | 'quietTime' | 'abyssTime' | undefined {
    for (const k of numbers) if (enabled(k)) check(k)
    return (
      numbers.find((k) => errors[k]) ?? (range.partial ? 'quietTime' : abyssRange.partial ? 'abyssTime' : undefined)
    )
  }
  function changed(key: Key) {
    if (range.partial && key === 'from' && !range.partial.start) return true
    if (range.partial && key === 'to' && !range.partial.end) return true
    if (abyssRange.partial && key === 'abyssFirstMinute' && !abyssRange.partial.start) return true
    if (abyssRange.partial && key === 'abyssLastMinute' && !abyssRange.partial.end) return true
    if (key in bounds) {
      const field = key as Numeric
      if (raw[field] !== undefined && issue(field, raw[field])) return true
    }
    return value[key] !== base[key]
  }
  // Keep device changes available even when an invalid host field blocks the batch.
  function deviceChanges(): Partial<Settings> {
    return target === 'host' ? Object.fromEntries(preferences.filter(changed).map((key) => [key, value[key]])) : {}
  }
  function batch(): Batch | undefined {
    if (validate()) return
    const result: Batch = { target, changes: {} }
    const device = deviceChanges()
    if (Object.keys(device).length) result.device = device
    for (const key of keys.filter(changed)) {
      if (!(key in device)) result.changes[key] = value[key]
    }
    return result
  }
  return {
    target,
    base,
    value,
    raw,
    errors,
    enabled,
    range,
    abyssRange,
    editTime,
    input,
    set,
    check,
    validate,
    batch,
    changed,
    deviceChanges,
    get hostCount() {
      return target === 'host' ? keys.filter(changed).length - Object.keys(deviceChanges()).length : 0
    },
    get count() {
      return keys.filter(changed).length
    },
    // After a conflict update the review baseline and leave the user's edits intact.
    rebase(current: Settings) {
      for (const key of keys) {
        if (!changed(key)) value[key] = current[key]
        base[key] = current[key]
      }
    },
    accept(changes: Partial<Settings> = value) {
      Object.assign(base, changes)
    },
  }
}
export type Draft = ReturnType<typeof createDraft>

const rules = ['altering', 'alteringAll', 'daily', 'weekly', 'barter', 'quest', 'summonCircle', 'abyss'] as const
export const destinations: Channel[] = ['app', 'remote', 'native', 'push', 'overlay']
const time = (minutes: number) =>
  [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, '0')).join(':')
const minutes = (input: Settings[Key]) => {
  const value = String(input)
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
}

const fields = {
  abyssSubscribe: 'abyssSubscribe',
  abyssShare: 'abyssShare',
  language: 'language',
  tray: 'startInTray',
  region: 'region',
  port: 'port',
  idle: 'idleSecs',
  days: 'historyDays',
  field: 'recordFields',
  people: 'chartActors',
  updateRate: 'updateRate',
  web: 'webEnabled',
  webPort: 'webPort',
  tailscale: 'webTailscale',
  admin: 'webAdmin',
  save: 'saveCaptures',
  folder: 'captureDir',
  age: 'captureDays',
  count: 'captureCount',
  gpu: 'gpuAcceleration',
  debug: 'webviewDebugging',
  deadlock: 'deadlockDetection',
  stderr: 'logToStderr',
  allow: 'replayEnabled',
} as const satisfies Partial<Record<Key, keyof Config>>

export function displaySettings(p: Prefs) {
  return {
    showPets: p.showPets,
    foldPets: p.foldPets,
    hideSmall: p.hideSmall,
    smooth: p.smoothFrames,
    units: p.units,
    hideMembership: p.hideMembershipMissions,
  }
}

export function settingsValues(c: Config, p: Prefs): Settings {
  const n = c.notify
  const values = {
    ...Object.fromEntries(Object.entries(fields).map(([key, name]) => [key, c[name]])),
    ...displaySettings(p),
    close: c.closeAction === 'exit' ? 'quit' : 'tray',
    nic: (c.deviceManual && c.device) || 'auto',
    limit: c.captureLimitBy === 'days' ? 'age' : 'count',
    notice: n.enabled,
    summonCharacters: [...n.summonCharacters].sort().join(','),
    summonFirstHour: n.summonFirstHour,
    summonLastHour: n.summonLastHour,
    abyssCharacters: [...n.abyssCharacters].sort().join(','),
    abyssFirstMinute: time(n.abyssFirstMinute),
    abyssLastMinute: time(n.abyssLastMinute),
    quiet: n.quiet.on,
    from: time(n.quiet.from),
    to: time(n.quiet.to),
    nav: 'full',
    personal: false,
    pops: false,
    each: false,
    all: false,
    daily: false,
    weekly: false,
    barter: false,
    quest: false,
    summonCircle: false,
    abyss: false,
    push: false,
    ask: false,
    link: '',
  } as Settings
  deliveries.forEach(({ key, lead }, i) => {
    const rule = n[rules[i]!]
    values[key] = channels.reduce((mask, c, j) => (rule.channels.includes(destinations[j]!) ? mask | c.bit : mask), 0)
    if (lead) values[lead] = rule.leadMins
  })
  return values
}

export function displayPatch(v: Partial<Settings>): Partial<Prefs> {
  const p: Partial<Prefs> = {}
  if (v.showPets !== undefined) p.showPets = !!v.showPets
  if (v.foldPets !== undefined) p.foldPets = !!v.foldPets
  if (v.hideSmall !== undefined) p.hideSmall = !!v.hideSmall
  if (v.smooth !== undefined) p.smoothFrames = Number(v.smooth)
  if (v.units !== undefined) p.units = v.units as Prefs['units']
  if (v.hideMembership !== undefined) p.hideMembershipMissions = !!v.hideMembership
  return p
}

// Only project the edited fields. In particular, neither key can enter a form batch.
export function configPatch(v: Partial<Settings>, devices: DeviceInfo[]): Partial<Config> {
  const patch: Partial<Config> = {}
  for (const [key, name] of Object.entries(fields)) {
    if (key in v) Object.assign(patch, { [name]: v[key as Key] })
  }
  if (v.close !== undefined) patch.closeAction = v.close === 'quit' ? 'exit' : 'tray'
  if (v.limit !== undefined) patch.captureLimitBy = v.limit === 'count' ? 'count' : 'days'
  if (v.nic !== undefined) {
    const manual = v.nic !== 'auto'
    const device = devices.find((d) => d.name === v.nic)
    if (manual && !device) throw new Error('device')
    patch.deviceManual = manual
    patch.device = device?.name ?? null
    patch.deviceDescription = device?.description ?? null
  }
  const n: Record<string, unknown> = {}
  if (v.notice !== undefined) n.enabled = v.notice
  if (v.summonCharacters !== undefined) n.summonCharacters = String(v.summonCharacters).split(',').filter(Boolean)
  if (v.summonFirstHour !== undefined) n.summonFirstHour = v.summonFirstHour
  if (v.summonLastHour !== undefined) n.summonLastHour = v.summonLastHour
  if (v.abyssCharacters !== undefined) n.abyssCharacters = String(v.abyssCharacters).split(',').filter(Boolean)
  if (v.abyssFirstMinute !== undefined) n.abyssFirstMinute = minutes(v.abyssFirstMinute)
  if (v.abyssLastMinute !== undefined) n.abyssLastMinute = minutes(v.abyssLastMinute)
  const quiet: Record<string, unknown> = {}
  if (v.quiet !== undefined) quiet.on = v.quiet
  if (v.from !== undefined) quiet.from = minutes(v.from)
  if (v.to !== undefined) quiet.to = minutes(v.to)
  if (Object.keys(quiet).length) n.quiet = quiet
  deliveries.forEach(({ key, lead }, i) => {
    const rule: Record<string, unknown> = {}
    if (key in v) {
      const mask = Number(v[key])
      if (!Number.isInteger(mask) || mask < 0 || mask > 31) throw new Error('channels')
      rule.channels = destinations.filter((_, j) => mask & channels[j]!.bit)
    }
    if (lead && lead in v) rule.leadMins = v[lead]
    if (Object.keys(rule).length) n[rules[i]!] = rule
  })
  if (Object.keys(n).length) Object.assign(patch, { notify: n })
  return patch
}
