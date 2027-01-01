import { computed } from 'vue'
import { readOnly, switchLink, viewerConnection } from '@/lib/backend'
import { askOnOpen, awake, canKeepAwake, setAwake } from '@/lib/awake'
import { langPref, setLangPref, type LangPref } from '@/lib/i18n'
import { usePush } from '@/lib/push'
import { adopt, parseLink, type ScannedLink } from '@/lib/scanLink'
import { useSideNav, type NavMode } from '@/lib/sidenav'
import { useNotifyStore } from '@/stores/notify'
import { useChartViewStore } from '@/stores/chartView'
import { usePrefsStore } from '@/stores/prefs'
import { useAppStore } from '@/stores/app'
import { createDraft, displaySettings, displayPatch, type Batch } from './settingsDraft'
import type { hostSettings, Operation, Outcome } from './settingsOperations'

const notifications = {
  each: 'altering',
  all: 'alteringAll',
  daily: 'daily',
  weekly: 'weekly',
  barter: 'barter',
  quest: 'quest',
  summonCircle: 'summonCircle',
  abyss: 'abyss',
} as const

/** Create once in the viewer. All host requests still go through the existing owner. */
export function viewerSettings(owner: ReturnType<typeof hostSettings>) {
  const app = useAppStore()
  const prefs = usePrefsStore()
  const notify = useNotifyStore()
  const nav = useSideNav()
  const chart = useChartViewStore()
  const push = usePush()
  const settings = owner.settings.viewer
  const caps = computed(() => ({
    awake: canKeepAwake(),
    manage: app.admin,
    capturing: app.status.state === 'live',
    push: push.state.value === 'on' || push.state.value === 'off' ? ('available' as const) : push.state.value,
  }))
  let busy = false

  async function refreshPush() {
    await push.refresh()
    settings.push = push.state.value === 'unknown' ? 'unknown' : push.state.value === 'on'
  }

  async function refresh() {
    if (!readOnly()) return
    // A revoked viewer can still open this device's settings and stage a new link.
    if (!app.admin && viewerConnection()?.issue) {
      push.state.value = 'unknown'
      settings.push = 'unknown'
    } else await Promise.all([refreshPush(), owner.refresh()])
    Object.assign(settings, displaySettings(prefs.prefs()), {
      language: langPref.value,
      nav: nav.saved.value,
      personal: prefs.personal,
      pops: notify.prefs.toasts,
      ask: askOnOpen.value,
      link: '',
    })
    for (const [key, kind] of Object.entries(notifications))
      settings[key as keyof typeof notifications] = !notify.prefs.muted.includes(kind)
  }

  async function submit(operation: Operation, batch: Batch): Promise<Outcome> {
    if (!readOnly() || busy || push.busy.value) return 'failed'
    if (batch.target !== 'viewer') return owner.operations.submit(operation, batch)
    const v = batch.changes
    if (batch.device || ('link' in v && Object.keys(v).length !== 1)) return 'failed'
    if (operation !== 'apply') {
      if (
        (operation !== 'query' && operation !== 'device') ||
        typeof v.push !== 'boolean' ||
        Object.keys(v).length !== 1
      )
        return 'failed'
      const status = operation === 'query' ? await push.query(v.push) : await (v.push ? push.enable() : push.disable())
      if (status === 'ok') settings.push = v.push
      return status
    }
    busy = true
    try {
      if ('link' in v) {
        const link = parseLink(String(v.link))
        const pending = owner.hasPendingHostSettings()
        const pendingPush = owner.operations.recovery.viewer
        if (!link || ((pending || pendingPush) && link.url.origin !== location.origin)) return 'failed'
        if (!(await switchLink(link, pending))) return 'failed'
        if (link.url.origin === location.origin) {
          // Keep other in-memory edits. A different site instead starts with its own settings.
          // Retain the host owner's original ticket, never the revoked form or its write payload.
          if (pending)
            owner.operations.recovery.host = {
              status: 'unknown',
              draft: createDraft('host', owner.settings.host),
              batch: { target: 'host', changes: {} },
            }
          if (!pendingPush) await refreshPush()
          if (app.admin)
            await owner.refresh().catch(() => {
              app.admin = false
            })
        }
        return 'ok'
      }
      if (v.push !== undefined) {
        if (caps.value.push !== 'available') return 'failed'
        const result = await (v.push ? push.enable() : push.disable())
        if (result !== 'ok') return result
        settings.push = !!v.push
      }
      if (v.language !== undefined) setLangPref(v.language as LangPref)
      if (v.nav !== undefined) nav.saved.value = v.nav as NavMode
      if (v.personal !== undefined) prefs.personal = !!v.personal
      if (v.ask !== undefined && canKeepAwake()) askOnOpen.value = !!v.ask
      const patch = displayPatch(v)
      if (Object.keys(patch).length) prefs.applyPrefs({ ...prefs.prefs(), ...patch })
      const muted = new Set(notify.prefs.muted)
      let changed = v.pops !== undefined
      for (const [key, kind] of Object.entries(notifications)) {
        const enabled = v[key as keyof typeof notifications]
        if (enabled === undefined) continue
        changed = true
        if (enabled) muted.delete(kind)
        else muted.add(kind)
      }
      if (changed) notify.prefs = { toasts: v.pops === undefined ? notify.prefs.toasts : !!v.pops, muted: [...muted] }
      Object.assign(settings, v)
      return 'ok'
    } catch {
      return 'failed'
    } finally {
      busy = false
    }
  }
  // A reload would lose the original host ticket or the device's outstanding push attempt.
  async function reauthenticate(link: ScannedLink) {
    if (!readOnly() || busy || push.busy.value) return false
    if (!owner.hasPendingHostSettings() && !owner.operations.recovery.viewer) return adopt(link)
    return (await submit('apply', { target: 'viewer', changes: { link: link.url.href } })) === 'ok'
  }

  async function viewerAction(action: 'test-push' | 'resetZoom') {
    if (!readOnly() || busy) return false
    if (action === 'test-push') return push.state.value === 'on' && (await push.test())
    chart.reset()
    return true
  }
  return {
    ...owner,
    refresh,
    caps,
    awake,
    setAwake,
    viewerAction,
    reauthenticate,
    operations: {
      ...owner.operations,
      submit,
      refreshPush,
      get recoverConnection() {
        const pending = owner.operations.recovery.viewer
        return viewerConnection()?.issue && typeof pending?.batch.changes.push === 'boolean' ? reauthenticate : undefined
      },
    },
  }
}
