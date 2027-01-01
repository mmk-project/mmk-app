import { reactive, shallowReactive } from 'vue'
import type { ScannedLink } from '@/lib/scanLink'
import {
  api,
  readOnly,
  operationId,
  settingsDiff,
  type SettingsReply,
  type SettingsRequest,
  type CommandTicket,
} from '@/lib/backend'
import {
  DEFAULT_CONFIG,
  DEFAULT_PREFS,
  type Config,
  type Prefs,
  type DeviceInfo,
  type CommandReply,
  type Channel,
  type Forced,
} from '@/types'
import {
  channels,
  destinations,
  createDraft,
  configPatch,
  displayPatch,
  displaySettings,
  settingsValues,
  type Batch,
  type Draft,
  type Target,
} from './settingsDraft'
import type { Command, Replay } from './settingsRisks'
import type { useUpdateStore } from '@/stores/update'

export type Outcome = 'ok' | 'failed' | 'partial' | 'unknown'
export type Recovery = { draft: Draft; batch: Batch; status: 'partial' | 'unknown' }
export type Operation = SettingsRequest['operation'] | 'device'
export type CommandState = {
  files: string[]
  isolated?: boolean
  forcedReplay?: Forced
  selected: Replay
  playing: Replay | null
  version: string
  available: string
  viewKey: number
  adminKey: number
  unknown: Partial<Record<Command, true>>
  receipts?: Partial<Record<Command, CommandReply>>
  reopen?: boolean
  checking?: boolean
  checkFailed?: boolean
  installing?: boolean
}

// The owner keeps unresolved work across dialog lifetimes. A query only reads the original result.
export interface SettingsOperations {
  recovery: Partial<Record<Target, Recovery>>
  refreshPush?: () => Promise<void>
  recoverConnection?: (link: ScannedLink) => Promise<boolean>
  results?: Partial<Record<Target, SettingsReply>>
  devices?: DeviceInfo[]
  devicePending?: Partial<Record<Target, boolean>>
  submit: (operation: Operation, batch: Batch) => Promise<Outcome>
  commands: CommandState
  run: (kind: Command, replay: Replay | null) => Promise<Outcome>
  query: (kind: Command) => Promise<Outcome>
  trial: (selection: number[]) => Promise<Channel[]>
  checkUpdate: () => Promise<void>
  openFolder: () => Promise<boolean>
}

type Application = { config: Config | null; admin: boolean }
type Display = { prefs: () => Prefs; applyPrefs: (value: Prefs) => void }

// One owner per connected host, shared across dialog lifetimes. Viewer connection
// and push edits never enter a host request.
export function hostSettings(app: Application, display: Display, update?: ReturnType<typeof useUpdateStore>) {
  const target = readOnly() ? 'host' : 'local'
  const settings = reactive({
    local: settingsValues(DEFAULT_CONFIG, DEFAULT_PREFS),
    host: settingsValues(DEFAULT_CONFIG, DEFAULT_PREFS),
    viewer: settingsValues(DEFAULT_CONFIG, display.prefs()),
  })
  const recovery = shallowReactive<SettingsOperations['recovery']>({})
  const results = shallowReactive<NonNullable<SettingsOperations['results']>>({})
  const devices = reactive<DeviceInfo[]>([])
  let original: Pick<SettingsRequest, 'id' | 'version'> | undefined
  let before: Config | undefined
  let preferences = display.prefs()
  let version = ''
  let submitting = false
  // The viewer portion is never serialized. Keep it across an in-process refresh
  // until explicit completion, independently of the host's receipt.
  const devicePending = reactive<Partial<Record<Target, boolean>>>({})
  let device: Batch['device']
  let rejected: SettingsReply | undefined

  function applyDevice() {
    if (!device) return
    display.applyPrefs({ ...display.prefs(), ...displayPatch(device) })
    Object.assign(settings.viewer, displaySettings(display.prefs()))
    device = undefined
    delete devicePending[target]
  }

  function result(reply: SettingsReply): Outcome {
    // Superseding the host values does not finish this viewer's part of the operation.
    if (device && (devicePending[target] || (reply.record?.applied && (reply.outcome === 'ok' || reply.ended)))) {
      devicePending[target] = true
      const draft = createDraft(target, settings[target])
      Object.assign(draft.value, device)
      recovery[target] = { draft, batch: { target, changes: {}, device }, status: 'partial' }
      return 'partial'
    }
    if (reply.ended || reply.outcome === 'failed') {
      device = undefined
      delete devicePending[target]
    }
    return reply.outcome
  }

  function authorized() {
    return target === 'local' ? !readOnly() : readOnly() && app.admin
  }
  async function permitted() {
    if (!authorized()) return false
    if (target === 'host' && !(await api.webRole())) {
      app.admin = false
      return false
    }
    return authorized()
  }
  async function read(reply: SettingsReply) {
    if (reply.trusted === false) {
      results[target] = reply
      before = undefined
      return
    }
    const [config, prefs] = await Promise.all([api.getConfig(), target === 'local' ? api.getPrefs() : null])
    if (!authorized()) return
    preferences = prefs ?? display.prefs()
    before = config
    app.config = config
    Object.assign(settings[target], settingsValues(config, preferences))
    Object.assign(settings.viewer, displaySettings(preferences))
    version = reply.next
    results[target] = reply
  }

  const receipts = shallowReactive<Partial<Record<Command, CommandReply>>>({})
  const commands = reactive<CommandState>({
    files: [],
    selected: { file: '', speed: 1 },
    playing: null,
    get version() {
      return update?.build?.version ?? ''
    },
    get available() {
      return update?.latest ?? update?.build?.version ?? ''
    },
    get reopen() {
      return update?.reopen
    },
    get checking() {
      return update?.checking
    },
    get checkFailed() {
      return !!update?.error
    },
    get installing() {
      return update?.installing
    },
    viewKey: 1,
    adminKey: 1,
    unknown: {},
    receipts,
  })
  const pending: Partial<Record<Command, CommandTicket>> = {}
  const busy = new Set<Command>()
  const local = () => target === 'local' && authorized()
  async function answerSharing(share: boolean): Promise<Outcome> {
    if (!local() || !app.config || app.config.firstStart || original || recovery.local || submitting)
      return 'failed'
    submitting = true
    try {
      const previous = await api.settings({ operation: 'query' })
      if (!local() || !previous.trusted || (!previous.ended && ['partial', 'unknown'].includes(previous.outcome)))
        return 'failed'
      const ticket = { id: operationId(), version: previous.next }
      // Include the explicit refusal even when the old value was already false.
      const reply = await api.settings({
        operation: 'apply',
        ...ticket,
        base: { firstStart: false, abyssShare: false },
        changes: { firstStart: true, abyssShare: share },
      }).catch(() => api.settings({ operation: 'query', ...ticket }))
      if (reply.outcome === 'failed') return 'failed'
      const record = reply.record
      if (!record?.applied || record.id !== ticket.id || record.version !== ticket.version || record.config !== 'ok')
        return 'unknown'
      app.config = await api.getConfig()
      return app.config.firstStart && app.config.abyssShare === share ? 'ok' : 'unknown'
    } catch {
      return 'unknown'
    } finally {
      submitting = false
    }
  }

  async function finish(kind: Command, reply: CommandReply): Promise<Outcome> {
    if (!local()) return 'unknown'
    receipts[kind] = reply
    const record = reply.record
    if (kind === 'update') update?.reconcile(reply)
    if (kind === 'replay' && (reply.ended || reply.outcome !== 'unknown')) {
      commands.playing = reply.playing ? { file: reply.playing[0], speed: reply.playing[1] } : null
    }
    if (reply.outcome === 'unknown' && !reply.ended) {
      if (record) pending[kind] = { id: record.id, version: record.version }
      commands.unknown[kind] = true
      return 'unknown'
    }
    if ((kind === 'viewKey' || kind === 'adminKey') && record?.applied && !reply.ended) {
      // A lost response can be resolved after the dialog reopens. Read the keys
      // from the current host, never from a saved draft or an old receipt.
      const current = await api.getConfig()
      if (!local()) return 'unknown'
      app.config = current
      commands[kind] = 2
    }
    delete pending[kind]
    delete commands.unknown[kind]
    return reply.outcome
  }

  async function query(kind: Command): Promise<Outcome> {
    if (!local()) return 'failed'
    if (busy.has(kind)) return 'unknown'
    busy.add(kind)
    try {
      return await finish(kind, await api.commandResult(kind, pending[kind]))
    } catch {
      commands.unknown[kind] = true
      return 'unknown'
    } finally {
      busy.delete(kind)
    }
  }

  // Restarting before settings recovery can discard applied but unsaved changes.
  function updateLocked() {
    return !results.local || results.local.trusted === false || !!recovery.local
  }

  async function run(kind: Command, replay: Replay | null): Promise<Outcome> {
    if (!local()) return 'failed'
    if (busy.has(kind) || commands.unknown[kind]) return 'unknown'
    if (kind === 'update' && (updateLocked() || !update || update.reopen || update.installing || !update.latest))
      return 'failed'
    const version = receipts[kind]?.next
    if (!version) return 'failed'
    const ticket = { id: operationId(), version }
    pending[kind] = ticket
    commands.unknown[kind] = true
    busy.add(kind)
    try {
      const reply =
        kind === 'replay'
          ? await api.devReplay(replay?.file ?? null, replay?.speed, ticket)
          : kind === 'update'
            ? await update!.install(ticket)
            : await api.rotateKey(kind === 'adminKey', ticket)
      if (!reply) return 'unknown'
      return await finish(kind, reply)
    } catch {
      return 'unknown'
    } finally {
      busy.delete(kind)
    }
  }

  async function testNic(nic: string) {
    if (!local()) return false
    const found = await api.detectDevices()
    return local() && found.some((device) => nic === 'auto' || device.name === nic)
  }
  async function trial(selection: number[]) {
    const mask = selection.reduce((all, value) => all | value, 0)
    const chosen = destinations.filter((_, index) => mask & channels[index]!.bit)
    if (!chosen.length || !(await permitted())) return chosen
    return api.notifyTry(chosen)
  }
  async function checkUpdate() {
    if (local()) await update?.check()
  }
  async function openFolder() {
    if (!local()) return false
    return api.openCapturesDir().then(
      () => true,
      () => false,
    )
  }
  async function loadCommands() {
    const files = await api.devRecordings().catch(() => null)
    if (!local()) return
    commands.isolated = files ? !!files.dataDir : undefined
    commands.forcedReplay = files?.forced.find((f) => f.key === 'replayEnabled')
    commands.files = files?.dataDir ? files.recordings.map((r) => r.path) : []
    if (!commands.files.includes(commands.selected.file)) commands.selected.file = commands.files[0] ?? ''
    await Promise.all([update?.loadBuild(), query('replay'), query('viewKey'), query('adminKey'), query('update')])
  }

  async function refresh() {
    if (submitting || !(await permitted())) return
    if (target === 'local') {
      devices.splice(0, devices.length, ...(await api.listDevices().catch(() => [])))
      await loadCommands()
    }
    const reply = rejected ?? (await api.settings({ operation: 'query', ...original }))
    await read(reply)
    if (!authorized()) return
    rejected = undefined
    const status = result(reply)
    if ((!reply.ended || devicePending[target]) && (status === 'partial' || status === 'unknown')) {
      const record = reply.record
      if (record) original = { id: record.id, version: record.version }
      recovery[target] ??= {
        batch: { target, changes: {}, device },
        draft: createDraft(target, settings[target]),
        status,
      }
      recovery[target].status = status
    } else {
      original = undefined
      delete recovery[target]
    }
  }

  async function submit(operation: Operation, batch: Batch): Promise<Outcome> {
    if (batch.target !== target || !authorized() || submitting) return 'failed'
    if (!before && operation !== 'query') return 'unknown'
    if (devicePending[target] && operation !== 'device' && operation !== 'query') return 'partial'
    if (operation === 'apply' && original) return 'unknown'
    if (operation !== 'apply' && operation !== 'query' && !original) return 'unknown'
    submitting = true
    try {
      if (!(await permitted())) return 'failed'
      // An explicit refusal is final even if the following read went offline.
      // Refresh the baseline before allowing another review, never resubmit here.
      if (rejected) {
        await read(rejected)
        rejected = undefined
        return 'failed'
      }
      if (operation === 'device') {
        if (!devicePending[target] || !device) return 'unknown'
        applyDevice()
        original = undefined
        delete recovery[target]
        return 'ok'
      }
      let request: SettingsRequest
      if (operation === 'apply') {
        if (target === 'host' && !Object.keys(batch.changes).length) {
          device = batch.device
          applyDevice()
          return 'ok'
        }
        const config = configPatch(batch.changes, devices)
        const displayChanges = target === 'local' ? displayPatch(batch.changes) : {}
        if (!before) return 'unknown'
        device = target === 'host' ? batch.device : undefined
        original = { id: operationId(), version }
        request = {
          operation,
          ...original,
          ...settingsDiff(before, config, preferences, displayChanges),
          confirmed: !!batch.confirmed,
          risks: batch.risks,
        }
      } else {
        request = { operation, ...original }
        if (operation === 'restart') {
          request.confirmed = true
          request.attempt = version
        }
      }
      const reply = await api.settings(request)
      if (reply.outcome === 'failed') {
        rejected = reply
        original = undefined
        device = undefined
      }
      if (!(await permitted())) return 'unknown'
      // A query and a save retry cannot apply an outstanding viewer preference.
      if (operation === 'apply' && reply.record?.applied && !reply.ended) applyDevice()
      await read(reply)
      if (!authorized()) return 'unknown'
      rejected = undefined
      const status = result(reply)
      if (!devicePending[target] && (reply.ended || status === 'ok' || status === 'failed')) original = undefined
      return status
    } catch {
      if (original) delete results[target]
      return original ? 'unknown' : 'failed'
    } finally {
      submitting = false
    }
  }
  const operations = {
    submit,
    recovery,
    results,
    devices,
    devicePending,
    commands,
    run,
    query,
    trial,
    checkUpdate,
    openFolder,
  } satisfies SettingsOperations
  // Access can be revoked after dispatch, before the dialog records a recovery entry.
  const hasPendingHostSettings = () => target === 'host' && !!(original || recovery.host)
  return { settings, refresh, updateLocked, operations, testNic, hasPendingHostSettings, answerSharing }
}
