import { sampleCatalog, withStock } from './inventory'
// Browser fixtures under tests/e2e/fixtures/ use fictional names and remapped keys. Keep raw exports private.
//
// ?fixture=102,123     the saved fights there are
// &live=106            this one played as the live fight, from its start (&speed=4: four times its pace)
// &viewer              a page opened from another device (the phone's remote view)
// &firstRun            ask about sharing on the desktop as on the first launch
// &hostSettings        the viewer has the admin key (changes the host's settings)
// &oldui               the viewer's page is of an older build than its host
// &captures            as if recordings were left in their folder
// &rift=open           or forecast, pending, maintenance, expired, unknown, last (sample data only)
// With no ?fixture (the dev server opened as it is): a few saved fights and a live one (DEFAULT).
import { queryChat, sampleChat, sampleGuilds } from '@/dev/chat'
import { deviceLang, sampleNotices, sampleRift, TRY_WORDS } from '@/dev/notify'
import {
  RULES_AT,
  SAMPLE_BARTER_SHOPS,
  SAMPLE_MISSIONS,
  SAMPLE_RECORD_NAMES,
  sampleProgress,
  withSameName,
  type SampleKind,
} from '@/dev/progress'
import PROGRESS_NOW from '@/dev/progress-now.json'
import type { Backend, CommandTicket, NativePlacement, SettingsRequest, SettingsReply } from '@/lib/backend'
import { subscriptionFingerprint } from '@/lib/pushState'
import { frameOf } from '@/overlay/stage'
import { UI_COMMIT } from '@/lib/build'
import { DEFAULT_BARTER, DEFAULT_CONFIG, DEFAULT_PREFS } from '@/types'
import type {
  AlterStationState,
  BarterPurchaseState,
  BarterShop,
  BarterTrack,
  TrackPatch,
  Character,
  ChatGuilds,
  ChatLine,
  InventoryState,
  ChatQuery,
  Language,
  Notification,
  Channel,
  Command,
  CommandReply,
  Config,
  CombatantId,
  FightSummary,
  GameNames,
  HitLog,
  MeterView,
  Prefs,
  Progress,
  ProgressNow,
  ReplayFrame,
  Status,
  Subscription,
  TimelineDetail,
} from '@/types'

/** One fight, as the app answers for it. */
export interface Fixture {
  summary: FightSummary
  /** The fight played again, every couple of seconds up to its end (`replay_view`). */
  frames: ReplayFrame[]
  detail: TimelineDetail
  /** Hits of a few players, each with their pets (`fight_hits`). */
  hits: { who: CombatantId[]; log: HitLog }[]
}

/** Where the page asks for a game icon: the tests answer with a PNG as the app does (tests/e2e/lib.ts), a little later, as
 * an image off the network arrives after the page is laid out. Elsewhere none loads (the icon is hidden, as a
 * broken one is). */
const ICONS = '/__e2e_icon/'

/** What the page shows when the address names no fights. */
const DEFAULT = { fixture: '102,3,123,200', live: '106' }

/** The panels' settings the page's address asks for (see `overlay` in `createFixture`). */
function overlayFixture(params: URLSearchParams): Config['overlay'] {
  const d = structuredClone(DEFAULT_CONFIG.overlay)
  const on = params.has('overlayAll') ? ['minimap', 'meter', 'altering'] : (params.get('overlayOn')?.split(',') ?? [])
  const marks = !params.has('minimapOn')
  if (params.has('minimapOn')) on.push('minimap')
  return {
    ...d,
    minimap: { ...d.minimap, on: on.includes('minimap'), chests: marks, orbs: marks },
    meter: { ...d.meter, on: on.includes('meter') },
    altering: { ...d.altering, on: on.includes('altering') },
  }
}

// Supplying a source opts out of address parameters, HTTP and all local preview files.
export async function createFixture(source?: {
  params: URLSearchParams
  get: <T>(file: string) => Promise<T>
}): Promise<Backend> {
  const params = source?.params ?? new URLSearchParams(location.search)
  // Real progress and names copied from an install (src/dev/local/, never committed), for previews; else the samples.
  const imports = import.meta.glob<{ default: unknown }>('./local/*.json')
  const local: Record<string, { default: unknown }> = source || params.has('rift') ? {} : Object.fromEntries(
    await Promise.all(Object.entries(imports).map(async ([path, load]) => [path, await load()])),
  )
  // Real guild chat (src/dev/local/chat.json: `{ guilds, lines }`, as the two answers of the backend): shown in place of the samples.
  const LOCAL_CHAT = local['./local/chat.json']?.default as
    { guilds: ChatGuilds; lines: Record<string, ChatLine[]> } | undefined
  const LOCAL_PROGRESS = local['./local/progress.json']?.default as Progress | undefined
  const LOCAL_NAMES = local['./local/names.json']?.default as Partial<GameNames> | undefined
  // Our character as an install saw it (src/dev/local/character.json): shown in place of the sample.
  const LOCAL_CHARACTER = local['./local/character.json']?.default as Character | undefined
  // Real barter shops and what a character bought (src/dev/local/barter.json): shown in place of the samples.
  const LOCAL_BARTER = local['./local/barter.json']?.default as
    | {
        shops: BarterShop[]
        dailyReset: number
        weeklyReset: number
        purchases: BarterPurchaseState[]
        inventory?: InventoryState
      }
    | undefined
  // Replay local altering queues at their recorded time, shifted to now.
  const LOCAL_ALTERING = local['./local/altering.json']?.default as
    { t: number; names: Pick<GameNames, 'alteringItems' | 'alteringFacilities'>; altering: AlterStationState } | undefined
  /** The guild chat the stand-in answers with (src/dev/chat.ts). */
  const CHAT: Record<string, ChatLine[]> = LOCAL_CHAT?.lines ?? {
    '1': sampleChat(450),
    '2': sampleChat(40, Date.UTC(2026, 11, 7, 12, 0)),
    '3': sampleChat(40, Date.UTC(2026, 11, 8, 11, 0)),
    '0': sampleChat(12, Date.UTC(2026, 11, 3, 12, 0)),
  }
  if (!params.has('fixture')) for (const [k, v] of Object.entries(DEFAULT)) if (!params.has(k)) params.set(k, v)
  const base = '/tests/e2e/fixtures/'
  const get = source?.get ?? (<T>(file: string) =>
    fetch(base + file, { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error(`fixture ${file}: HTTP ${r.status}`)
      return r.json() as Promise<T>
    }))
  const ids = (params.get('fixture') || '').split(',').filter(Boolean).map(Number)
  const liveId = params.has('live') ? Number(params.get('live')) : null
  const speed = Number(params.get('speed') || 1)
  const all = [...new Set([...ids, ...(liveId === null ? [] : [liveId])])]
  const [names, ...loaded] = await Promise.all([
    get<GameNames>('names.json'),
    ...all.map((id) => get<Fixture>(`${id}.json`)),
  ])
  const fights = new Map(all.map((id, i) => [id, loaded[i]!]))
  const fight = (id: number) => {
    const f = fights.get(id)
    if (!f) throw { key: 'err.fight.notFound', params: {} }
    return f
  }

  const handlers: Record<string, ((p: unknown) => void)[]> = {}
  /** Notices sent since the page opened (kept, as the app keeps them, for the list asked for after). */
  const sent: Notification[] = []
  const emit = (name: string, payload: unknown) => {
    if (name === 'notify') sent.unshift(payload as Notification)
    ;(handlers[name] || []).forEach((h) => h(payload))
  }
  // For the UI's tests: the host says something the page did not ask for (the service followed changed).
  ;(window as unknown as { __fixtureEmit: typeof emit }).__fixtureEmit = emit
  let config: Config = {
    ...DEFAULT_CONFIG,
    firstStart: !params.has('firstRun'),
    device: 'fixture',
    deviceDescription: 'Fixture',
    saveCaptures: false,
    webAdmin: params.has('hostSettings'),
    // The panels over the game (#/overlay/stage): all on (`overlayAll`), or those listed (`overlayOn=meter,altering`);
    // the minimap with everything it can mark, or as it comes (`minimapOn`: chests and orbs off).
    overlay: overlayFixture(params),
  }
  // The display preferences and the barter list, kept apart from the settings as the app does.
  let keptPrefs: Prefs | null = null
  let settingsVersion = 0
  let settingsRecord: SettingsReply['record'] = null
  function mergeSettings(current: object, patch: object) {
    for (const [name, value] of Object.entries(patch)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) mergeSettings(Reflect.get(current, name), value)
      else Reflect.set(current, name, value)
    }
  }
  let keptBarter: BarterTrack = structuredClone(DEFAULT_BARTER)
  const scope = { key: 'tw-demo', generation: '1' }
  const tracking = () => ({
    unreadable: false,
    scope: params.has('unidentified') ? null : scope,
    generation: scope.generation,
    track: keptBarter,
  })
  const usage = { appCpu: 0.1, webviewCpu: 0.4, appMb: 9, webviewMb: 70, webviewProcs: 4 }
  let state: Status['state'] = liveId === null ? 'idle' : 'live'
  const status = (): Status => ({
    received: { missions: true, inventory: true, barter: true, quests: true, altering: true },
    state,
    source: 'fixture',
    error: null,
    packets: 0,
    frames: 0,
    messages: 0,
    flows: 0,
    dropped: 0,
    gaps: 0,
    latencyAvgMs: 0.04,
    latencyMaxMs: 0.2,
    inCombat: state === 'live',
    // `?unidentified`: the game's traffic is read and whose account it is is not known yet.
    profile: { known: !params.has('unidentified'), name: params.has('unidentified') ? '' : 'Tester' },
    unidentified: params.has('unidentified'),
    // `?warn`: what the bar shows when recording fails.
    warnings: params.has('warn')
      ? [{ kind: 'recording', detail: 'disk full' }]
      : params.has('drift')
        ? [{ kind: 'drifted', detail: '2' }]
        : [],
    unreadable: 0,
    // `?coreResets`: the core started over twice after faults of its own (CoreReset).
    coreResets: params.has('coreResets') ? 2 : 0,
    usage,
  })

  /** The live fight's view so far; null before it starts and once it is saved. */
  let live: MeterView | null = null
  const saved = () =>
    [...fights.values()].filter((f) => f.summary.id !== liveId || state !== 'live').map((f) => f.summary)
  const history = () => saved().sort((a, b) => a.start - b.start).map((row) => ({ ...row, scope: scope.generation }))

  /** The live fight's frames sent as the app sends its updates, at their pace (times `speed`). */
  async function play() {
    const f = fight(liveId!)
    const t0 = performance.now()
    for (const fr of f.frames) {
      const wait = (fr.at * 1000) / speed - (performance.now() - t0)
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      live = fr.view
      emit('meter', live)
      emit('status', status())
    }
    state = 'idle'
    live = null
    emit('status', status())
    emit('history', history())
  }

  const final = (f: Fixture) => f.frames[f.frames.length - 1]!
  // Saved details span the whole fight. Never let a future skill hit into a live or replay frame.
  const atFrame = (f: Fixture, at: number) => {
    let frame = f.frames[0]!
    for (const x of f.frames) if (x.at <= at + 1e-9) frame = x
    return frame
  }
  function detailAt(f: Fixture, view: MeterView): TimelineDetail {
    if (view === final(f).view) return f.detail
    const seen = new Map(view.actors.map(a => [a.id, a]))
    const end = Math.ceil(view.duration / f.detail.step)
    const first = view === f.frames[0]?.view
    return {
      ...f.detail,
      health: f.detail.health?.filter(p => p.t <= view.duration),
      actors: f.detail.actors.flatMap(series => {
        const actor = seen.get(series.id)
        if (!actor) return []
        const skills = first ? actor.skills.map(skill => ({
          id:skill.id, total:skill.total, points:[[0,skill.total,skill.hits,skill.crits] as [number,number,number,number]],
        })) : series.skills.flatMap(skill => {
          const points = skill.points.filter(([i]) => i < end)
          return points.length ? [{id:skill.id,points,total:points.reduce((sum,p) => sum+p[1],0)}] : []
        })
        return [{id:series.id,actor,skills,kinds:series.kinds?.filter(([i]) => i < end)}]
      }),
    }
  }
  // Some exports omit the final partial frame. The end cursor uses the complete recorded detail.
  const completeView = (f:Fixture, view:MeterView) => view === final(f).view && f.summary.total !== view.total ?
    {...view,duration:f.summary.duration,total:f.summary.total,timeline:[],hitTimeline:[]} : view
  const receipts = new Map<string, CommandReply>()
  function receipt(kind: string): CommandReply {
    return receipts.get(kind) ?? { record: null, next: '0', ended: false, playing: null, outcome: 'ok' }
  }
  function complete(kind: string, input: unknown, playing: CommandReply['playing'] = null) {
    const prior = receipt(kind)
    const ticket = input as CommandTicket
    if (ticket.version !== prior.next || (kind === 'update' && prior.record?.applied)) return prior
    const reply: CommandReply = {
      record: {
        ...ticket,
        target: 'local',
        fields: [kind],
        applied: true,
        rejected: false,
        cleanup: '',
        prefs: '',
        config: kind.endsWith('Key') ? 'ok' : '',
        restartKind: kind === 'update' ? 'update' : '',
        restart: kind === 'update' ? 'failed' : '',
      },
      next: String(Number(prior.next) + 1),
      ended: false,
      playing,
      outcome: kind === 'update' ? 'partial' : 'ok',
    }
    receipts.set(kind, reply)
    return reply
  }
  let editing: NativePlacement | undefined
  const riftAnchor = Date.now()
  let riftSeq = 0
  const commands: Partial<Record<Command, (args: Record<string, unknown>) => unknown>> = {
    get_config: () => config,
    web_role: () => params.has('hostSettings'),
    set_config: ({ request }) => {
      const r = request as SettingsRequest
      if (r.operation === 'apply' && r.version === String(settingsVersion)) {
        config = structuredClone(config)
        mergeSettings(config, r.changes ?? {})
        if (r.prefs && Object.keys(r.prefs).length) {
          keptPrefs = { ...(keptPrefs ?? DEFAULT_PREFS), ...r.prefs }
          emit('prefs', keptPrefs)
        }
        settingsRecord = {
          id: r.id!,
          version: r.version,
          target: params.has('viewer') ? 'host' : 'local',
          fields: Object.keys(r.changes ?? {}),
          applied: true,
          rejected: false,
          config: 'ok',
          prefs: 'ok',
          cleanup: '',
          restart: '',
          restartKind: '',
        }
        settingsVersion++
      }
      return { next: String(settingsVersion), outcome: 'ok', record: settingsRecord, ended: false, trusted:true, active:'tw',livePort:null,automatic: 'tw' }
    },
    get_prefs: () => keptPrefs,
    get_barter: tracking,
    set_barter: ({ barter }) => {
      const p = barter as TrackPatch
      if (
        !tracking().scope ||
        p.scope.key !== scope.key ||
        p.scope.generation !== scope.generation ||
        p.revision !== keptBarter.revision
      )
        throw new Error('Stale edit')
      const b = structuredClone(keptBarter)
      for (const [key, goal] of Object.entries(p.products ?? {})) {
        const id = Number(key)
        if (goal) {
          if (!b.tracked.includes(id)) b.tracked.push(id)
          if (b.targets[id]?.times !== goal.times)
            b.targets[id] = { times: goal.times, setAt: Date.now() / 1000, baselines: {} }
        } else {
          b.tracked = b.tracked.filter((k) => k !== id)
          delete b.targets[id]
        }
      }
      if (p.order) b.order = p.order
      if (p.needOrder) b.needOrder = p.needOrder
      if (p.byArea !== undefined) b.byArea = p.byArea
      const fav = new Set(b.favorites)
      for (const [id, on] of Object.entries(p.favorites ?? {}))
        if (on) fav.add(id)
        else fav.delete(id)
      b.favorites = [...fav]
      for (const [id, n] of Object.entries(p.custom ?? {}))
        if (n) b.custom[id] = n
        else delete b.custom[id]
      b.revision = String(Number(b.revision) + 1)
      keptBarter = b
      emit('barter', tracking())
      return tracking()
    },
    set_prefs: ({ prefs }) => {
      keptPrefs = prefs as Prefs
    },
    status,
    profile: () => status().profile,
    fights: history,
    fight: ({ id }) =>
      (id === 0 || id === liveId) && live ? live : fights.has(id as number) ? final(fight(id as number)).view : null,
    // Whole, also when asked from a point on: the page takes a detail without `from` as it is (lib/detail.ts).
    fight_detail: ({ id }) => {
      if(!fights.has(id as number)) return null
      const f = fight(id as number)
      return detailAt(f, id === liveId && live ? live : final(f).view)
    },
    fight_hits: ({ id, who }) => {
      // By the player (the first of `who`): pets past the view's actors are not in the fixture's `who`.
      const ids: readonly unknown[] = Array.isArray(who) ? who : []
      const h = fight(id as number).hits.find((x) => ids.includes(x.who[0]!))
      if (!h) throw `測資沒有這些人的逐擊資料：${ids.join()}`
      return h.log
    },
    // The frame nearest before `at`.
    replay_view: ({ id, at }) => {
      const f = fight(id as number)
      const end = final(f).end
      const t = Math.min(Math.max(Number(at) || 0, 0), end)
      return { view: completeView(f,atFrame(f,t).view), at: t, end }
    },
    replay_detail: ({ id, at }) => {
      const f = fight(id as number)
      return detailAt(f,atFrame(f, Number(at)).view)
    },
    delete_fights: ({ scope: expected, keys }) => {
      const removed: number[] = []
      const failed: number[] = []
      for (const { id, start } of keys as { id: number; start: number }[]) {
        if (expected === scope.generation && saved().some((row) => row.id === id && row.start === start && !row.current)) {
          fights.delete(id)
          removed.push(id)
        } else failed.push(id)
      }
      if (removed.length) emit('history', history())
      return { removed, failed, indexSaved: true }
    },
    export_fight: ({ id }) => `C:\\fixture\\mmk-${id}.json`,
    open_records_dir: () => {},
    dev_recordings: () => ({ dataDir: null, recordings: [], forced: [] }),
    command_result: ({ kind }) => receipt(String(kind)),
    dev_replay: ({ ticket, path, speed }) => complete('replay', ticket, path ? [String(path), Number(speed)] : null),
    rotate_key: ({ ticket, admin }) => {
      const kind = admin ? 'adminKey' : 'viewKey'
      const reply = complete(kind, ticket)
      config = { ...config, [admin ? 'webAdminKey' : 'webKey']: kind + reply.next }
      return reply
    },
    list_devices: () => [{ name: 'fixture', description: 'Fixture' }],
    detect_devices: () => [{ name: 'fixture', description: 'Fixture' }],
    open_captures_dir: () => {},
    // `?standing`: our character stands 5 m from the first sample job's giver (NpcA).
    place_spots: () =>
      params.has('standing')
        ? { spots: { NpcA: { zone: 1, x: 3, y: 4, gate: false } }, at: { zone: 1, x: 0, y: 0 } }
        : { spots: {}, at: null },
    game_names: () => ({
      ...names,
      missions: SAMPLE_MISSIONS,
      barterShops: LOCAL_BARTER?.shops ?? SAMPLE_BARTER_SHOPS,
      ...SAMPLE_RECORD_NAMES,
      ...(params.has('inventory')
        ? {
            inventoryCatalog: sampleCatalog(),
            recipes: {
              ...SAMPLE_RECORD_NAMES.recipes,
              7: [{ amount: 1, facility: 0, start: 0, ingredients: [{ key: 13, amount: 2 }] }],
            },
            barterShops: SAMPLE_BARTER_SHOPS.map((s) => ({
              ...s,
              products: s.products.map((p) =>
                p.key === 1101
                  ? {
                      ...p,
                      item: '金工補給箱',
                      rewardId: 'item:8',
                      amount: 2,
                      priceKey: 7,
                      priceItem: '鐵錠',
                      price: 5,
                    }
                  : p,
              ),
            })),
          }
        : {}),
      ...LOCAL_ALTERING?.names,
      ...LOCAL_NAMES,
      // `?unreadStart`: some rows' opening times were not read (GameData.unread_start_rows).
      ...(params.has('unreadStart')
        ? { unreadStartRows: { shop_product: 2, abyss_schedule: 1, some_new_kind: 3 } }
        : {}),
    }),
    // What the app's own rules make of the samples (src/dev/progress-now.json, `npm run fixture:rules`), moved from
    // when it was made to now. Not of the local copies (src/dev/local/): none is made of them.
    progress_now: () => {
      if (LOCAL_PROGRESS || LOCAL_BARTER || LOCAL_NAMES) {
        console.warn('progress_now: not made of src/dev/local/; the pages that use it show nothing')
        return null
      }
      const kind: SampleKind = params.has('sameName') ? 'sameName' : 'plain'
      const v = movedTo(PROGRESS_NOW[kind] as unknown as ProgressNow, Date.now() / 1000 - RULES_AT)
      v.trackRevision = keptBarter.revision
      if (params.has('inventory')) {
        const c = v.characters[0]!
        v.characters = [0, 1, 2].map((i) => ({ ...c, id: String(Number(c.id) + i), shops: structuredClone(c.shops) }))
      }
      for (const c of v.characters)
        for (const stock of c.shops) {
          stock.rows = stock.rows.map((row) => {
            const target = keptBarter.targets[row.key]?.times
            if (!row.planned || target == null) return row
            const times = Math.min(target, row.left ?? target)
            return { ...row, planned: { ...row.planned, times } }
          })
        }
      return { ...v, generation: scope.generation }
    },
    progress: () => {
      let p = LOCAL_PROGRESS ?? sampleProgress()
      if (params.has('inventory')) p = withStock(p)
      if (params.has('sameName')) p = withSameName(p)
      const b = LOCAL_BARTER
      if (b) {
        p = {
          ...p,
          characters: p.characters.map((c) => ({
            ...c,
            dailyReset: b.dailyReset,
            weeklyReset: b.weeklyReset,
            records: c.records && { ...c.records, barter: b.purchases, inventory: b.inventory ?? c.records.inventory },
          })),
        }
      }
      const a = LOCAL_ALTERING
      if (a) {
        const by = Date.now() / 1000 - a.t
        const altering = {
          queues: a.altering.queues.map((q) => ({
            ...q,
            works: q.works.map((w) => ({ ...w, start: w.start + by, end: w.end + by })),
          })),
        }
        p = {
          ...p,
          characters: p.characters.map((c, i) => (i ? c : { ...c, records: c.records && { ...c.records, altering } })),
        }
      }
      return { ...p, generation: scope.generation }
    },
    guild_chat: ({ q }) => {
      const c = q as ChatQuery
      const g = c.guild ?? '1'
      return queryChat(CHAT[g] ?? [], c, g)
    },
    guild_chat_guilds: () => LOCAL_CHAT?.guilds ?? sampleGuilds(),
    character: () => {
      const { id, zone } = LOCAL_CHARACTER ?? { id: '81604378624', zone: 100002 }
      return { id, zone }
    },
    icons_ready: () => !params.has('lateIcons'),
    // Problems standing before the page started (kept files found not to read, ...); the e2e tests set them
    // (__fixtureProblems).
    problems: () => (window as unknown as { __fixtureProblems?: unknown[] }).__fixtureProblems ?? [],
    dye_unknown_icons: () => ['sample_top'],
    region_info: () => ({
      active: params.get('region') === 'jp' ? 'jp' : 'tw',
      setting: 'auto',
      running: [params.get('region') === 'jp' ? 'jp' : 'tw'],
    }),
    web_access: () => ({ running: false, error: null, urls: [] }),
    build_info: () => ({
      version: '0.0.0-fixture',
      // A viewer page older than its host (`?oldui`): the host was updated since the page was loaded.
      commit: params.has('oldui') ? '0000000' : UI_COMMIT,
      core: { version: '1.0.0' },
    }),
    update_state: () => ({ latest: null, checked: true, checking: false, error: null }),
    check_update: () => ({ latest: null, checked: true, checking: false, error: null }),
    install_update: ({ ticket }) => complete('update', ticket),
    notifications: ({ device }) => {
      const d = devices.get(String(device))
      const l = sampleNotices(deviceLang(d?.lang, d?.browser ?? ''), Date.now() / 1000)
      const schedule = params.get('region') === 'jp' ? null : sampleRift(params.get('rift'), riftAnchor)
      const rift = { seq: ++riftSeq, schedule }
      return { ...l, items: [...sent, ...l.items], rift }
    },
    notify_device: ({ id, lang, browser }) => {
      devices.set(String(id), { lang: lang as Language, browser: String(browser ?? '') })
    },
    // The host's key (a made-up one: the e2e tests' browser has a fake push service), and the phones it sends to.
    push_key: () => 'BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    push_subscribe: ({ id, subscription }) => {
      pushed.set(String(id), subscription as Subscription)
    },
    push_unsubscribe: ({ id }) => {
      pushed.delete(String(id))
    },
    push_status: async ({ id }) => {
      const saved = pushed.get(String(id))
      return {
        subscribed: !!saved,
        devices: pushed.size,
        fingerprint: saved ? await subscriptionFingerprint(saved) : null,
      }
    },
    // What the page asked the host to send (__fixturePushTests): the e2e tests look at it.
    push_test: ({ id }) => {
      const w = window as unknown as { __fixturePushTests?: string[] }
      ;(w.__fixturePushTests ||= []).push(String(id))
    },
    // The window over the game: the page opened by itself (#/overlay/stage) shows what `notify` and other events bring.
    // A panel is up and listening once it asks (after it listens): the tests wait for this.
    overlay_take: () => {
      ;(window as unknown as { __overlayReady?: boolean }).__overlayReady = true
      return []
    },
    overlay_edit: ({ widget, id, preview }) => {
      if (preview) editing = structuredClone({ id, widget, preview }) as NativePlacement
      else if (editing?.id === id) {
        editing = undefined
        emit('overlay-placement', [id, null])
      }
      emit('overlay', null)
    },
    overlay_place: (a) => {
      const { widget, id, ...placement } = a
      if (!editing || editing.id !== id || editing.widget !== widget) return
      const frame = frameOf(editing.preview, editing.widget)
      Object.assign(frame, placement)
      if (placement.pinned) {
        editing = undefined
        emit('overlay-placement', [id, frame])
        emit('overlay', null)
      }
      const w = window as unknown as { __overlayPlaced?: unknown[] }
      ;(w.__overlayPlaced ||= []).push(a)
    },
    overlay_stage: () => ({ placement: editing, front: !params.has('gameBehind'), hasGameWindow: true, height: 0, combat: false, untracked: false }),
    overlay_hits: (a) => {
      ;(window as unknown as { __overlayHits?: unknown }).__overlayHits = a
    },
    overlay_idle: () => {
      const stage = window as unknown as { __idle?: number }
      stage.__idle = (stage.__idle ?? 0) + 1
    },
    // As the app: shown, not kept.
    notify_try: ({ channels }) => {
      const [title, body] = TRY_WORDS[deviceLang(undefined, navigator.language)]
      const n: Notification = {
        id: 0,
        kind: 'altering',
        at: Date.now() / 1000,
        character: '',
        title,
        body,
        quiet: false,
        channels: channels as Channel[],
        failed: [],
      }
      ;(handlers.notify || []).forEach((h) => h(n))
      // `?notifyFails=push,…`: those channels are not reached.
      return (params.get('notifyFails') || '').split(',').filter((c) => (channels as Channel[]).includes(c as Channel))
    },
  }
  /** What each device said (notify_device). A notice comes as the app sends it: `__fixtureEmit('notify', …)`. */
  const devices = new Map<string, { lang: Language; browser: string }>()
  /** The phones subscribed to Web Push, by device id (push_subscribe). */
  const pushed = new Map<string, Subscription>()

  if (liveId !== null) setTimeout(play, 300)
  return {
    invoke: async <T>(cmd: Command, args?: Record<string, unknown>) => {
      const c = commands[cmd]
      if (!c) throw `fixture: no command ${cmd}`
      // For the UI's tests: a command made to fail, as the app's fails (an error string).
      if ((window as unknown as { __fixtureFail?: string[] }).__fixtureFail?.includes(cmd))
        throw `fixture: ${cmd} failed`
      return c(args || {}) as T
    },
    listen: async <T>(name: string, cb: (p: T) => void) => {
      ;(handlers[name] ||= []).push(cb as (p: unknown) => void)
      return () => {}
    },
    icon: (kind, name) => `${ICONS}${kind}/${name}.png`,
    readOnly: params.has('viewer'),
  }
}

/** `p` with every moment in it `by` seconds later (0 stays 0: not known). */
function movedTo(p: ProgressNow, by: number): ProgressNow {
  const at = (t: number) => (t > 0 ? t + by : t)
  const list = (l: ProgressNow['characters'][number]['daily']) => ({ ...l, reset: at(l.reset) })
  return {
    ...p,
    at: at(p.at),
    memberships: p.memberships?.map((m) => ({ ...m, start: at(m.start), expire: at(m.expire) })) ?? null,
    characters: p.characters.map((c) => ({
      ...c,
      daily: list(c.daily),
      weekly: list(c.weekly),
      quests: c.quests?.map((q) => ({ ...q, deadline: at(q.deadline) })) ?? null,
      arbeit: c.arbeit && {
        ...c.arbeit,
        next: at(c.arbeit.next),
        rows: c.arbeit.rows.map((j) => ({ ...j, deadline: at(j.deadline) })),
      },
      shops: c.shops.map((x) => ({ ...x, reset: at(x.reset) })),
    })),
  }
}
