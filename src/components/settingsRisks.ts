import type { Draft, Settings, Target } from './settingsDraft'

export type Risk =
  | 'region'
  | 'nic'
  | 'port'
  | 'days'
  | 'web'
  | 'webPort'
  | 'tailscale'
  | 'admin'
  | 'save'
  | 'folder'
  | 'limit'
  | 'age'
  | 'count'
type Live = { target: Target; capturing: boolean; autoRegion: string; active?: string }

export function packetRisk(key: Risk) {
  return ['save', 'folder', 'limit', 'age', 'count'].includes(key)
}
export function cleanupRisk(key: Risk) {
  return key === 'days' || packetRisk(key)
}

// Compare effective settings with the final draft, never with intermediate edits.
export function risks(before: Settings, after: Settings, { target, capturing, autoRegion, active }: Live): Risk[] {
  if (target === 'viewer') return []
  const result: Risk[] = []
  const region = (v: unknown) => (v === 'auto' ? autoRegion : v)
  if (before.region !== after.region && (active ?? region(before.region)) !== region(after.region))
    result.push('region')
  if (capturing) {
    if (target === 'local' && before.nic !== after.nic) result.push('nic')
    if (before.port !== after.port) result.push('port')
  }
  if (after.days < before.days) result.push('days')
  if (target === 'local') {
    if (after.save) {
      if (!before.save) result.push('save')
      if (before.folder !== after.folder) result.push('folder')
      if (before.limit !== after.limit) result.push('limit')
      const active = after.limit === 'count' ? 'count' : 'age'
      if (after[active] < before[active]) result.push(active)
    }
    if (before.web) {
      if (!after.web) result.push('web')
      else {
        if (before.webPort !== after.webPort) result.push('webPort')
        if (before.tailscale !== after.tailscale) result.push('tailscale')
      }
    }
    if (before.admin && !after.admin) result.push('admin')
  }
  return result
}

export function risksFor({ target, base, value }: Draft, capturing: boolean, autoRegion = 'tw', active?: string) {
  return risks(base, value, { target, capturing, autoRegion, active })
}

export type Command = 'replay' | 'viewKey' | 'adminKey' | 'update'
export type Replay = { file: string; speed: number }
export function commandRisk(kind: Command, current: Replay | null = null, next: Replay | null = null) {
  if (kind !== 'replay') return kind
  if (!next) return current ? 'stop' : undefined
  if (!current) return 'start'
  if (current.file !== next.file) return 'switch'
  if (current.speed !== next.speed) return 'speed'
}
