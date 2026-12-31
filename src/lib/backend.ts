// One seam to the Tauri backend, so the UI can also run in a plain browser against a stand-in (src/dev/fixture.ts).
import { convertFileSrc, invoke as tauriInvoke } from '@tauri-apps/api/core'
import { changed } from './changed'
import { DEFAULT_PREFS } from '@/types'
import type { Tail } from '@/lib/tail'
import type { ScannedLink } from '@/lib/scanLink'
import type {
  ProgressNow,
  TrackPatch,
  TrackSnapshot,
  BuildInfo,
  Character,
  ChatGuilds,
  ChatPage,
  ChatQuery,
  Command,
  CommandReply,
  SettingsReply,
  Config,
  DeviceInfo,
  DevicePrefs,
  DevReplayInfo,
  CombatantId,
  FightSummary,
  FightKey,
  DeleteReport,
  GameNames,
  HitLog,
  Language,
  NotifyList,
  Channel,
  Prefs,
  Progress,
  PushStatus,
  RegionInfo,
  ReplayFrame,
  Status,
  Subscription,
  TimelineDetail,
  UpdaterState,
  WebAccess,
  PlaceBook,
  StageView,
  OverlayConfig,
} from '@/types'

/** The panels over the game (src/overlay/). */
export type OverlayWidget = 'notice' | 'minimap' | 'meter' | 'altering'

export type NativePlacement = { id: string; widget: OverlayWidget; preview: OverlayConfig }

export type ViewerIssue = 'auth' | 'changed'

export interface Backend {
  invoke<T>(cmd: Command, args?: Record<string, unknown>): Promise<T>
  listen<T>(event: string, cb: (payload: T) => void): Promise<() => void>
  /** URL of a cached game icon. */
  icon(
    kind: 'skill' | 'job' | 'abyss' | 'raid' | 'field' | 'item' | 'npc' | 'buff' | 'rune' | 'facility',
    name: string,
  ): string
  /** Viewing only: no settings, no starting or stopping the capture. */
  readOnly?: boolean
  connection?: {
    readonly issue: ViewerIssue | null
    readonly toast: ViewerIssue | null
    dismiss(): void
  }
  switchLink?: (link: ScannedLink, requireAdmin: boolean) => Promise<boolean>
}

const tauri: Backend = {
  invoke: (cmd, args) => tauriInvoke(cmd, args),
  // Events sent to this window (and those sent to all), not those meant for other windows. Loaded on first
  // use, so pages opened from other devices don't carry the window code.
  listen: async (event, cb) => {
    const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow')
    return getCurrentWebviewWindow().listen(event, (e) => cb(e.payload as never))
  },
  icon: (kind, name) => `${convertFileSrc('', 'icon')}${kind}/${name}.png`,
}

let backend: Backend = tauri
export const inTauri = '__TAURI_INTERNALS__' in window
export function useBackend(b: Backend) {
  backend = b
}

/** The UI is a viewer (opened from another device). */
export const readOnly = () => backend.readOnly === true
export const viewerConnection = () => (readOnly() ? backend.connection : undefined)
export const switchLink = (link: ScannedLink, requireAdmin: boolean) =>
  backend.switchLink?.(link, requireAdmin) ?? Promise.resolve(false)

let iconsVersion = ''
/** The icons now served are those of `GameNames.iconsVersion`. */
export function useIconsVersion(v: string) {
  iconsVersion = v
}
// Icons are kept a day: another client (the other service, or this one updated) may hold another image under the
// same name, so its URLs differ.
export const iconUrl = (
  kind: 'skill' | 'job' | 'abyss' | 'raid' | 'field' | 'item' | 'npc' | 'buff' | 'rune' | 'facility',
  name: string,
) => {
  const url = backend.icon(kind, name)
  return iconsVersion ? `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(iconsVersion)}` : url
}
export const listen = <T>(event: string, cb: (payload: T) => void) => backend.listen<T>(event, cb)
const call = <T>(cmd: Command, args?: Record<string, unknown>) => backend.invoke<T>(cmd, args)

/** Host summaries carry an opaque history scope. A locally updated live row may not have one. */
export function historyScope(rows: (FightSummary & { scope?: string })[]) {
  return rows.find((row) => row.scope)?.scope ?? ''
}

export type CommandTicket = { id: string; version: string }
export type SettingsRequest = {
  operation: 'apply' | 'save' | 'query' | 'restart'
  version?: string
  id?: string
  confirmed?: boolean
  risks?: string[]
  attempt?: string
  base?: Record<string, unknown>
  changes?: Record<string, unknown>
  prefsBase?: Partial<Prefs>
  prefs?: Partial<Prefs>
}
export type { SettingsReply } from '@/types'

export function operationId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

// A channel or time edit does not own the rest of the notification rules.
// Arrays (including each channel selection) are individual field values.
function difference(before: Record<string, unknown>, after: Record<string, unknown>) {
  const base: Record<string, unknown> = {},
    changes: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(changed(before, after))) {
    const previous = before[key]
    if (previous && value && typeof value === 'object' && typeof previous === 'object' && !Array.isArray(value)) {
      const nested = difference(previous as Record<string, unknown>, value as Record<string, unknown>)
      if (!Object.keys(nested.changes).length) continue
      base[key] = nested.base
      changes[key] = nested.changes
    } else {
      base[key] = previous
      changes[key] = value
    }
  }
  return { base, changes }
}

export function settingsDiff(before: Config, next: Partial<Config>, display: Prefs, prefs: Partial<Prefs>) {
  const delta = difference(display, prefs)
  return { ...difference(before, next), prefsBase: delta.base, prefs: delta.changes }
}

export const api = {
  getConfig: () => call<Config>('get_config'),
  /** The caller has the admin key (the app's own window always does). */
  webRole: () => call<boolean>('web_role'),
  settings: (request: SettingsRequest) => call<SettingsReply>('set_config', { request }),
  /** Immediate preferences and the existing page go through the same checked batch. */
  async setConfig(
    next: Partial<Config>,
    before?: Config,
    display = DEFAULT_PREFS,
    prefs: Partial<Prefs> = {},
    risks: string[] = [],
  ): Promise<SettingsReply> {
    const patch = settingsDiff(before ?? (await api.getConfig()), next, display, prefs)
    const prior = await api.settings({ operation: 'query' })
    if (!Object.keys(patch.changes).length && !Object.keys(patch.prefs).length) return prior
    return api.settings({
      operation: 'apply',
      id: operationId(),
      version: prior.next,
      confirmed: risks.length > 0,
      risks,
      ...patch,
    })
  },
  /** The meter's display preferences; null until the UI first saves them. */
  getPrefs: () => call<Prefs | null>('get_prefs'),
  setPrefs: (prefs: Prefs) => call<void>('set_prefs', { prefs }),
  /** The shared list and the account session it belongs to. */
  getBarter: () => call<TrackSnapshot>('get_barter'),
  /** The barter page's list, from any device. */
  setBarter: (barter: TrackPatch) => call<TrackSnapshot>('set_barter', { barter }),
  status: () => call<Status>('status'),
  /** Which of the game's services MMK follows this run, and whose clients run. */
  regionInfo: () => call<RegionInfo>('region_info'),
  fights: () => call<(FightSummary & { scope: string })[]>('fights'),
  /** The live fight's carries the number of the last update it includes (see lib/tail.ts). */
  fight: (id: number) => call<Tail | null>('fight', { id }),
  /** With `from`, the live fight's detail from that point on only, for the actors in `have` (others
   * whole); see src/lib/detail.ts. */
  fightDetail: (id: number, from?: number, have?: CombatantId[], range?: [number, number] | null) =>
    call<TimelineDetail | null>('fight_detail', { id, from, have, range }),
  listDevices: () => call<DeviceInfo[]>('list_devices'),
  detectDevices: () => call<DeviceInfo[]>('detect_devices'),
  openCapturesDir: () => call<void>('open_captures_dir'),
  gameNames: () => call<GameNames | null>('game_names'),
  placeSpots: () => call<PlaceBook>('place_spots'),
  iconsReady: () => call<boolean>('icons_ready'),
  /** The problems standing, for the status bar: kept files found not to read or open since MMK started, and those
   * told and not over yet (later ones come as `problem` and `problem-gone` events). */
  problems: () => call<{ where: string; message: unknown }[]>('problems'),
  /** Item icons drawn in grey with no dye though dyeable: their colours are not known. */
  dyeUnknownIcons: () => call<string[]>('dye_unknown_icons'),
  /** Our characters' daily and weekly missions as last heard (changes: `progress` events). */
  progress: () => call<Progress & { generation?: string }>('progress'),
  /** How our characters' progress stands now, by the game's rules (null until the game's names are read). */
  progressNow: () => call<(ProgressNow & { generation?: string }) | null>('progress_now'),
  /** Our character now (changes: `character` events). */
  character: () => call<Character>('character'),
  /** The guild channel's lines heard (new ones come as `guild-chat` events). */
  guildChat: (q: Partial<ChatQuery>) =>
    call<ChatPage>('guild_chat', {
      q: { region: null, guild: null, limit: null, before: null, search: null, fromMs: null, toMs: null, ...q },
    }),
  /** The guilds whose lines are kept, by game service. */
  guildChatGuilds: () => call<ChatGuilds>('guild_chat_guilds'),
  /** The notices sent and to come, in the language of this device (`device`: the id it keeps; new ones come as `notify` events). */
  notifications: (device: string) => call<NotifyList>('notifications', { device }),
  /** Tell the host this device's language (its setting, and its browser's) and what it does with notices. */
  notifyDevice: (id: string, lang: Language, browser: string, prefs: DevicePrefs) =>
    call<void>('notify_device', { id, lang, browser, prefs }),
  /** Show what a notice looks like where `channels` say (the settings' 試發): not kept. */
  /** Where it could not be delivered (none: it went everywhere asked). */
  notifyTry: (channels: Channel[]) => call<Channel[]>('notify_try', { channels }),
  /** A panel over the game (the app's own): what came before its part of the page listened. */
  overlayTake: (widget: OverlayWidget) => call<string[]>('overlay_take', { widget }),
  /** Begin a placement preview, or cancel the matching edit with null. */
  async overlayEdit(widget: OverlayWidget, id: string, preview: OverlayConfig | null) {
    if (readOnly()) throw new Error('Local widgets only')
    return call<void>('overlay_edit', { widget, id, preview })
  },
  /** A panel was put here: signed edge distances as fractions of the game's drawing area, which was `refH` pixels high. */
  overlayPlace: (
    widget: OverlayWidget,
    pinned: boolean,
    relX: number,
    relY: number,
    refH: number,
    right: boolean,
    bottom: boolean,
    id: string,
  ) => call<void>('overlay_place', { widget, pinned, relX, relY, refH, right, bottom, id }),
  /** Whether the game is in front, as the panels' page starts (later: `stage` events). */
  overlayStage: () => call<StageView & { placement?: NativePlacement }>('overlay_stage'),
  /** What of the panels' page takes the mouse ([x, y, width, height], css pixels), and whether a panel is being dragged. */
  overlayHits: (rects: Array<[number, number, number, number]>, hold: boolean, id?: string) =>
    call<void>('overlay_hits', { rects, hold, id }),
  /** The pinned notices' panel has nothing to show: the window goes if no other panel needs it. */
  overlayIdle: () => call<void>('overlay_idle'),
  /** The key this phone subscribes to Web Push against (the host's own). */
  pushKey: () => call<string>('push_key'),
  /** This phone's Web Push subscription, kept by the id of the device (the page's own: any viewer). */
  pushSubscribe: (id: string, subscription: Subscription) => call<void>('push_subscribe', { id, subscription }),
  pushUnsubscribe: (id: string) => call<void>('push_unsubscribe', { id }),
  /** Compare the saved fingerprint locally, even when checking a pending subscription. */
  pushStatus: (id: string) => call<PushStatus>('push_status', { id }),
  /** A test message to this device, from the host (through the browser's push service, as a real notice goes). */
  pushTest: (id: string) => call<void>('push_test', { id }),
  webAccess: () => call<WebAccess>('web_access'),
  tailscaleInstalled: () => call<boolean>('tailscale_installed'),
  /** What the host runs: the app's build and its core (a viewer gets the host's). */
  buildInfo: () => call<BuildInfo>('build_info'),
  /** What the app's last look for an update found (it looks at start and every few hours; changes come as `update-state` events). */
  updateState: () => call<UpdaterState>('update_state'),
  /** Look for an update now. */
  checkUpdate: () => call<UpdaterState>('check_update'),
  /** Query a command receipt or the next ticket version without repeating the operation. */
  commandResult: (kind: 'viewKey' | 'adminKey' | 'replay' | 'update', ticket?: CommandTicket) =>
    call<CommandReply>('command_result', { kind, ticket }),
  rotateKey: (admin: boolean, ticket: CommandTicket) => call<CommandReply>('rotate_key', { admin, ticket }),
  /** Install the expected update and report its outcome. Progress arrives in update-progress events. */
  installUpdate: (ticket: CommandTicket, expected: string) =>
    call<CommandReply>('install_update', { ticket, expected }),
  /** Empty keys retry only an outstanding index write, never a file removal. */
  deleteFights: (scope: string, keys: FightKey[]) => call<DeleteReport>('delete_fights', { scope, keys }),
  /** Save a fight as JSON in Downloads and show it there; returns the file's path. */
  exportFight: (scope: string, { id, start }: FightKey) => call<string>('export_fight', { scope, id, start }),
  /** Open the folder the fights' record files (.mmkr) are in. */
  openRecordsDir: () => call<void>('open_records_dir'),
  /** A saved fight as it stood `at` seconds in, for playing it again in this viewer only (each keeps its own
   * clock; the live fight and other viewers are not affected). */
  replayView: (id: number, at: number) => call<ReplayFrame>('replay_view', { id, at }),
  /** A saved fight's per-skill timeline as it stood `at` seconds in. */
  replayDetail: (id: number, at: number, range?: [number, number] | null) =>
    call<TimelineDetail>('replay_detail', { id, at, range }),
  /** A saved fight's hits by `who` (a player and their pets), and the status effects on them and whom they hit. */
  fightHits: (id: number, who: CombatantId[]) => call<HitLog>('fight_hits', { id, who }),
  /** The recordings that can be replayed, newest first, and the settings an environment variable holds. */
  devRecordings: () => call<DevReplayInfo>('dev_recordings'),
  /** Play a recording at `speed` times its pace in place of capturing (when the replay setting is on), or capture again (no path). */
  async devReplay(path: string | null, speed = 1, original?: CommandTicket): Promise<CommandReply> {
    const ticket = original ?? { id: operationId(), version: (await api.commandResult('replay')).next }
    const reply = await call<CommandReply>('dev_replay', { path, speed, ticket })
    if (!original && reply.outcome !== 'ok') throw new Error(reply.outcome)
    return reply
  },
}
