// Updates of the app itself (src-tauri/src/update.rs): the app looks for them at start and every few hours
// and keeps what it found; the window reads that (a window made again from the tray does not look again).
// Installed from the settings.
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api, listen, operationId, readOnly, type CommandTicket } from '@/lib/backend'
import { asMsg } from '@/lib/i18n'
import type { BuildInfo, Msg, UpdaterState, CommandReply } from '@/types'
import { report } from '@/lib/report'

export const useUpdateStore = defineStore('update', () => {
  /** What the host runs. */
  const build = ref<BuildInfo | null>(null)
  /** A newer version on offer. */
  const latest = ref<string | null>(null)
  const checked = ref(false)
  const checking = ref(false)
  const installing = ref(false)
  /** Installed, but it could not be started: MMK has to be opened again by hand. */
  const reopen = ref(false)
  /** Share downloaded while installing, 0–1; null while the size is unknown. */
  const progress = ref<number | null>(null)
  const error = ref<Msg | ''>('')

  // Dismissing a toast does not withdraw the offer or mute a different release.
  const dismissedVersion = ref<string>()
  const reminder = computed(() => {
    if (readOnly() || !latest.value || installing.value || reopen.value) return null
    const version = latest.value.replace(/^v/, '')
    return { version, showToast: version !== dismissedVersion.value }
  })
  function dismissReminder() {
    dismissedVersion.value = reminder.value?.version
  }

  function apply(s: UpdaterState) {
    // The latest offer is independent of what an earlier installation put on disk.
    if (!installing.value) latest.value = s.latest
    checked.value = s.checked
    checking.value = s.checking
    if (!installing.value) error.value = s.error ?? ''
  }

  /** What the app found so far, and what it finds later. */
  async function follow() {
    await listen<UpdaterState>('update-state', apply)
    apply(await api.updateState())
  }

  async function loadBuild() {
    if (!build.value) build.value = (await api.buildInfo().catch(report('buildInfo'))) ?? null
  }

  /** Look again now. */
  async function check() {
    if (checking.value) return
    checking.value = true
    error.value = ''
    try {
      apply(await api.checkUpdate())
    } catch (e) {
      error.value = asMsg(e)
      checking.value = false
    }
  }

  /** Recover an installation even if the original window closed before its reply. */
  function reconcile(reply: CommandReply) {
    if (reply.ended) {
      reopen.value = false
      installing.value = false
    } else if (reply.record?.applied) {
      reopen.value = reply.record.restart === 'failed'
      installing.value = reply.record.restart === 'ok'
    } else if (reply.outcome !== 'unknown') installing.value = false
  }

  async function install(original?: CommandTicket, expected = latest.value) {
    if (installing.value || reopen.value || !expected) return
    installing.value = true
    progress.value = null
    error.value = ''
    let stop: (() => void) | undefined
    try {
      const ticket = original ?? { id: operationId(), version: (await api.commandResult('update')).next }
      stop = await listen<[number, number]>(
        'update-progress',
        ([got, total]) => (progress.value = total ? got / total : null),
      ).catch(() => undefined)
      const reply = await api.installUpdate(ticket, expected)
      reconcile(reply)
      if (reply.outcome === 'failed')
        error.value = (await api.updateState().catch(() => null))?.error ?? { key: 'err.update.busy', params: {} }
      return reply
    } catch (e) {
      error.value = asMsg(e)
      installing.value = false
      if (original) throw e
    } finally {
      stop?.()
    }
  }

  return {
    build,
    latest,
    reminder,
    dismissReminder,
    checked,
    checking,
    installing,
    reopen,
    progress,
    error,
    follow,
    loadBuild,
    check,
    install,
    reconcile,
  }
})
