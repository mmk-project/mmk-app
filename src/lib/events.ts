// Backend events → stores. Deliver host frames in order, before Vue batches the screen redraw.
import { api, listen, readOnly } from '@/lib/backend'
import type { Tail } from '@/lib/tail'
import { useAppStore } from '@/stores/app'
import { useBarterStore } from '@/stores/barter'
import { useCharacterStore } from '@/stores/character'
import { useChatStore } from '@/stores/chat'
import { useMeterStore } from '@/stores/meter'
import { useNamesStore } from '@/stores/names'
import { useNotifyStore } from '@/stores/notify'
import { usePrefsStore } from '@/stores/prefs'
import { useProgressStore } from '@/stores/progress'
import type {
  TrackSnapshot,
  Character,
  ChatHeard,
  FightSummary,
  Notification,
  Prefs,
  Progress,
  RiftSchedule,
  Status,
} from '@/types'
import { report, watchProblems } from '@/lib/report'

export async function connect() {
  const app = useAppStore()
  const meter = useMeterStore()
  const names = useNamesStore()
  const prefs = usePrefsStore()
  const progress = useProgressStore()
  const chat = useChatStore()
  const barter = useBarterStore()
  const character = useCharacterStore()
  const notify = useNotifyStore()

  // Which item icons have unknown colours (asked once the icons are ready).
  const loadDyeUnknown = () => void names.loadDyeUnknown().catch(report('dye_unknown_icons'))

  let meterVersion = 0
  let historyVersion = 0
  let statusVersion = 0
  let characterVersion = 0
  let prefsVersion = 0
  const show = meter.setLive
  // An update that cannot be joined onto what we have (a fight we have not seen whole): fetch the
  // whole fight, once at a time; updates after it join onto it.
  let account = 0
  let fetching = false
  function fetchWhole(id: number) {
    if (fetching) return
    const generation = account
    fetching = true
    api
      .fight(id)
      .then((v) => {
        if (generation !== account) return
        const j = v && meter.join(v)
        if (j) show(j)
      })
      .catch(report('fightFetch'))
      .finally(() => { if(generation === account) fetching = false })
  }

  let roleVersion = 0
  if (readOnly())
    await listen<boolean>('web-role', (role) => {
      roleVersion++
      app.admin = role
      if (!role) app.config = null
    })

  await Promise.all([
    listen<Tail>('meter', (t) => {
      meterVersion++
      const v = meter.join(t)
      if (v) show(v)
      else fetchWhole(t.id)
    }),
    listen<FightSummary[]>('history', (h) => {
      historyVersion++
      meter.history = h
    }),
    listen<Status>('status', (s) => {
      statusVersion++
      app.status = s
    }),
    listen('names', () => names.load()),
    listen('icons', () => {
      names.iconsReady = true
      loadDyeUnknown()
    }),
    listen<Progress & { generation?: string }>('progress', (p) => progress.apply(p)),
    listen<ChatHeard>('guild-chat', (h) => chat.hear(h)),
    // A viewer's connection came back: lines said while it was away were sent to no one (lib/web.ts).
    listen('guild-chat-missed', () => chat.missed++),
    listen<Character>('character', (c) => {
      characterVersion++
      character.now = c
    }),
    // A viewer's display preferences are its own (its settings page); only the host's own characters carry over.
    listen<Prefs>('prefs', (p) => {
      prefsVersion++
      if (readOnly()) prefs.selfNames = p.selfNames
      else prefs.applyPrefs(p)
    }),
    // The barter page's list is shared by every device, viewers too.
    listen<TrackSnapshot>('barter', (b) => {
      const before = barter.generation
      barter.apply(b)
      if (!before || before === barter.generation) return
      account++
      fetching = false
      meterVersion++
      historyVersion++
      characterVersion++
      character.now = null
      meter.resetAccount()
      chat.heard = {}
      chat.last = null
      chat.missed++
      notify.items = []
      notify.upcoming = []
      notify.updateRift(null)
      void notify.load()
    }),
    // A notice, in this device's language; the list again after a reconnect (lib/web.ts).
    listen<Notification>('notify', (n) => notify.hear(n)),
    listen('notices', () => notify.load()),
    listen<RiftSchedule | null>('rift', notify.updateRift),
    // Changed outside the settings page (`MMK.exe --web on|off`).
    listen('config', async () => {
      const current = ++roleVersion
      const role = readOnly() ? await api.webRole().catch(() => false) : app.admin
      if (current !== roleVersion) return
      app.admin = role
      const next = await api.getConfig().catch(report('getConfig'))
      if (current === roleVersion && next) app.config = next
    }),
  ])

  // The status bar's problems from the backend: those standing now, and those told or over from now on.
  await watchProblems(listen, () => api.problems())
  const current = roleVersion
  const configuration = await api.getConfig()
  const admin = (await api.webRole().catch(report('webRole'))) ?? false
  if (current === roleVersion) {
    app.config = configuration
    app.admin = admin
  }
  // Saved by the app; on its first run, what this window starts with is saved.
  const kept = await api.getPrefs()
  if (!prefsVersion && readOnly()) {
    // A viewer keeps its own display preferences; only the host's own characters carry over.
    if (kept) prefs.selfNames = kept.selfNames
  } else if (!prefsVersion && kept) prefs.applyPrefs(kept)
  else if (!prefsVersion) void prefs.setPrefs({})
  barter.apply(await api.getBarter())
  void notify.start()
  void names.load()
  const ready = await api.iconsReady()
  names.iconsReady ||= ready
  if (names.iconsReady) loadDyeUnknown()
  const initialStatus = await api.status()
  if (!statusVersion) app.status = initialStatus
  const initialCharacter = await api.character().catch(report('character'))
  if (!characterVersion) character.now = initialCharacter ?? null
  const history = await api.fights()
  if (!historyVersion) meter.history = history
  if (meterVersion) return
  const v = await api.fight(meter.current?.id ?? 0)
  const j = !meterVersion && v && meter.join(v)
  if (j) show(j)
}
