// Shapes of what the backend sends, generated from the Rust types (src-tauri/src/types_ts.rs).
// Do not edit: change the Rust types and run `npm run types`.

export type Msg = string | { key: string; params: { [key in string]: string } }

/**
 * A combat entity id. Decimal string above Number.MAX_SAFE_INTEGER.
 */
export type CombatantId = number | string

export type SkillView = {
  id: number
  total: number
  hits: number
  crits: number
  /**
   * Hits with the 強擊, 連擊 and 追擊 flag.
   */
  powerful: number
  rapid: number
  double: number
  max: number
}

/**
 * Who an actor on our side is (not the contract's `ActorKind`, which says what an actor is to the game).
 */
export type ActorKind = 'self' | 'player' | 'companion' | 'pet' | 'unknown'

/**
 * Hits, criticals, eligible player hits, rapid, powerful and double. Old recorded
 * views have only the first two counts and cannot give the other rates.
 */
export type HitPoint = [number, number, number, number, number, number] | [number, number]

export type ActorView = {
  id: CombatantId
  /**
   * Character name, when the player was announced to us.
   */
  name: string | null
  kind: ActorKind
  /**
   * Job key (players).
   */
  job: number | null
  /**
   * Monster key (NPCs).
   */
  npc: number | null
  /**
   * Companion table key (NPCs fighting with us).
   */
  companion: number | null
  /**
   * Pet table key and owner id (pets).
   */
  pet: [number, CombatantId] | null
  total: number
  hits: number
  crits: number
  /**
   * Hits with the 強擊, the 連擊 and the 追擊 flag. 追擊 is taken to be the DoubleHit flag (INFERRED: a
   * character's DoubleHit points go with its rate of it, r ≈ 0.55 against ≈ 0.05 for the Additional flag, but the game's
   * 追擊 numbers are not yet matched to it hit by hit; the 追擊率 card says so; the core's hit notes say how to confirm).
   */
  powerful: number
  rapid: number
  double: number
  maxHit: number
  dps: number
  share: number
  /**
   * Seconds between this actor's first and last hit.
   */
  active: number
  /**
   * Its skills by damage, the first [`MAX_SKILLS`].
   */
  skills: Array<SkillView>
  /**
   * Skills past [`MAX_SKILLS`], not in `skills`.
   */
  skillsLeftOut: number
  /**
   * (entity id, damage, monster table key) by damage, the first [`MAX_TARGETS`].
   */
  targets: Array<[CombatantId, number, number | null]>
  /**
   * Targets past [`MAX_TARGETS`], not in `targets`.
   */
  targetsLeftOut: number
  /**
   * Damage per `MeterView::step`; empty unless the actor is among the top ones charted (`chart`).
   */
  timeline: Array<number>
  /**
   * (seconds since start, skill id) of each skill use; empty unless the timeline is sent.
   */
  casts: Array<[number, number]>
  /**
   * Skill uses past what a fight keeps of an actor ([`crate::fight::MAX_CASTS`]), not in `casts`; 0 unless the
   * timeline is sent.
   */
  castsLeftOut: number
  /**
   * Hit counts and player-only flags per chart step.
   */
  hitTimeline: Array<HitPoint>
}

export type HealthPoint = {
  /**
   * Seconds since the first hit. A prior observation has a negative time.
   */
  t: number
  target: CombatantId
  kind: number | null
  /**
   * Observed integers can exceed JavaScript's safe range.
   */
  current: string | null
  maximum: string | null
  unreadable: boolean
}

export type EffectTimer = { duration: number; expires: number }

export type TargetEffect = { instance: string; key: number; timer: EffectTimer | null }

export type TargetView = {
  id: CombatantId
  instance: string
  npc: number | null
  name: string | null
  current: string | null
  maximum: string | null
  effects: Array<TargetEffect>
}

export type MeterView = {
  target?: TargetView
  health?: Array<HealthPoint>
  healthCount?: number
  id: number
  /**
   * Unix seconds of the first hit (packet time).
   */
  start: number
  duration: number
  total: number
  hits: number
  crits: number
  dps: number
  actorCount: number
  /**
   * Seconds covered by each timeline entry.
   */
  step: number
  /**
   * Our side's damage per `step`.
   */
  timeline: Array<number>
  /**
   * Our side's (hits, critical hits) per `step`.
   */
  hitTimeline: Array<HitPoint>
  actors: Array<ActorView>
  /**
   * Zone key of the zone.
   */
  zone: number | null
  /**
   * (seconds since start, monster table key) of each target broken.
   */
  breaks: Array<[number, number | null]>
  /**
   * Breaks past what a fight keeps ([`crate::fight::MAX_BREAKS`]), not in `breaks`.
   */
  breaksLeftOut: number
}

export type EffectInfo = { mine: boolean; stacks: number }

/**
 * A meter update, or a whole view fetched by command.
 */
export type Tail = {
  /**
   * Index of the first timeline point sent; none in a whole view.
   */
  tailFrom?: number
  /**
   * In a tail, the actors sent whole; the others carry their timelines from `tail_from` on.
   */
  wholeActors?: Array<CombatantId>
  /**
   * Number of the update in its stream, from 1; in a fetched view, that of the last update it
   * includes. None for a fight no longer live.
   */
  seq?: number
  /**
   * This run of the app's stream ([`stream_id`]).
   */
  stream: number
  /**
   * Monotonic host seconds, shared by desktop and web for FIFO frame timing.
   */
  frameTime?: number
  /**
   * By effect instance on the target in this frame.
   */
  targetEffects?: { [key in string]: EffectInfo }
  target?: TargetView
  health?: Array<HealthPoint>
  healthCount?: number
  id: number
  /**
   * Unix seconds of the first hit (packet time).
   */
  start: number
  duration: number
  total: number
  hits: number
  crits: number
  dps: number
  actorCount: number
  /**
   * Seconds covered by each timeline entry.
   */
  step: number
  /**
   * Our side's damage per `step`.
   */
  timeline: Array<number>
  /**
   * Our side's (hits, critical hits) per `step`.
   */
  hitTimeline: Array<HitPoint>
  actors: Array<ActorView>
  /**
   * Zone key of the zone.
   */
  zone: number | null
  /**
   * (seconds since start, monster table key) of each target broken.
   */
  breaks: Array<[number, number | null]>
  /**
   * Breaks past what a fight keeps ([`crate::fight::MAX_BREAKS`]), not in `breaks`.
   */
  breaksLeftOut: number
}

/**
 * Damage of one skill over time, for the fight timeline.
 */
export type SkillSeries = {
  id: number
  total: number
  /**
   * (point index, damage, hits, critical hits), for points with hits only.
   */
  points: Array<[number, number, number, number]>
  /**
   * In a detail cut at a point ([`cut_detail`]): damage and hits of the points left out before it.
   */
  before?: [number, number]
}

export type ActorSeries = {
  id: CombatantId
  /**
   * Exact hit time, damage and flags (1 critical, 2 rapid, 4 powerful, 8 double).
   */
  samples?: Array<[number, number, number]>
  /**
   * Sparse (slot, rapid, powerful, double). Absent if unavailable.
   */
  kinds?: Array<[number, number, number, number]>
  skills: Array<SkillSeries>
  /**
   * Who it is, with its numbers (no timelines): also for those past the view's [`MAX_ACTORS`].
   */
  actor?: ActorView
}

export type Selection = {
  duration: number
  from: number
  to: number
  best: [number, number] | null
  /**
   * Source id, best alone, best with its pets (when present).
   */
  byActor: Array<[CombatantId, [number, number] | null, [number, number] | null]>
  /**
   * Only needed for a proper subset. Whole selections reuse the chart data.
   */
  actors?: Array<ActorSeries>
}

/**
 * Per-skill damage over time of each actor on our side (also those past the view's [`MAX_ACTORS`]), for
 * the fight analysis.
 */
export type TimelineDetail = {
  selection?: Selection
  health?: Array<HealthPoint>
  /**
   * Seconds per point.
   */
  step: number
  /**
   * All sources, before each viewer's grouping and display limit.
   */
  actors: Array<ActorSeries>
  /**
   * Sources omitted by a recorded detail, if any.
   */
  actorsLeftOut: number
  /**
   * Set when cut ([`cut_detail`]): the first point sent.
   */
  from?: number
}

export type FightSummary = {
  id: number
  start: number
  duration: number
  total: number
  hits: number
  actors: number
  /**
   * Zone key of the zone.
   */
  zone: number | null
  topActor: CombatantId | null
  topName: string | null
  /**
   * Name of our own character in the fight.
   */
  player: string | null
  current: boolean
}

export type FightKey = { id: number; start: number }

export type DeleteReport = { removed: Array<number>; failed: Array<number>; indexSaved: boolean }

export type HitView = {
  /**
   * Seconds since the fight's first hit.
   */
  t: number
  /**
   * A delayed hit is first visible at this replay cursor, still plotted at t.
   */
  visibleAt?: number
  /**
   * Before a late correction its skill was unknown.
   */
  correctedAt?: number
  /**
   * Place among the record's events: tells apart what came before it at the same time.
   */
  seq: number
  src: CombatantId
  dst: CombatantId
  skill: number
  amount: number
  crit: boolean
  /**
   * What the game marked the hit with: "crit", "break", "broken", "breakExtended", "killed", "multiHit",
   * "doubleHit", "powerful", "rapid", "counter", "dot", and its element ("ice", "fire", …).
   */
  tags: Array<string>
  /**
   * Damage a shield took instead (not in `amount`).
   */
  absorbed: number
  /**
   * The hit worked out from table values ([crate::calc]): none when what it needs is not known.
   */
  calc: HitCalc | null
}

export type HitCalc = {
  /**
   * The attacker's attack power when they came into view.
   */
  attack: number
  /**
   * Skill coefficient, and its enhancement multiplier.
   */
  coef: number
  enhance: number
  /**
   * attack × coef × enhance.
   */
  base: number
  steps: Array<CalcStep>
  /**
   * base × every step's factor.
   */
  predicted: number
  /**
   * The target's defence power, when the defence step could be worked out from it.
   */
  defence: number | null
  /**
   * What is not known, as one factor: the median of actual / predicted over our hits in this fight on that
   * kind of monster, kills left out (kinds can differ, and no
   * table says why). Too few hits on the kind: over all hits whose target's defence is known, when this
   * one's is. Without the defence it stands for the defence too. Inferred.
   */
  target: number | null
  /**
   * actual / (predicted × target): what is left, the game's ±variance included.
   */
  rest: number
  /**
   * The game's own roll on every hit, ± this fraction of it (the tables' `variance`): a `rest` within it is the
   * roll, beyond it something not worked out.
   */
  variance: number
  /**
   * Known gaps.
   */
  missing: Array<CalcGap>
}

/**
 * A known gap in a hit's working out. The UI says it in its language (`analysis.gap*`, `analysis.note*`).
 */
export type CalcGap =
  | { kind: 'manyCoefs' }
  | { kind: 'gradeNotInTable'; grade: number }
  | { kind: 'gradeUnknown' }
  | { kind: 'note'; note: CalcNote }

/**
 * Why a calculation rule is only partly known ([wire::CalcNote]): the UI words it (`analysis.note*`).
 */
export type CalcNote =
  | 'factorSourceUnknown'
  | 'coefFromExplosion'
  | 'enhanceFromBaseSkill'
  | 'seasonModuleRateUnread'
  | 'basicAttackStagesShareId'
  | 'killingHitCappedByHp'
  | 'unknown'

export type CalcStep = {
  kind: StepKind
  factor: number
  /**
   * From fitted constants or an assumed rule, not from the tables.
   */
  inferred: boolean
  sources: Array<CalcSource>
}

/**
 * In the order steps are listed.
 */
export type StepKind =
  | 'atk'
  | 'dmg'
  | 'taken'
  | 'reduction'
  | 'final'
  | 'skillBonus'
  | 'measured'
  | 'crit'
  | 'multiStrike'
  | 'counter'
  | 'rapid'
  | 'break'
  | 'execute'
  | 'defence'
  | 'other'

/**
 * One effect behind a step.
 */
export type CalcSource = {
  /**
   * Status effect key (0: none).
   */
  key: number
  /**
   * A skill that puts it on.
   */
  skill: number | null
  stacks: number
  /**
   * What it adds (per stack × stacks).
   */
  value: number
  /**
   * On the target rather than on the attacker.
   */
  onTarget: boolean
}

/**
 * A status effect while it was on someone, with its stacks as they changed.
 */
export type EffectSpan = {
  /**
   * Who it was on, and who put it on (0: no one told).
   */
  entity: CombatantId
  caster: CombatantId
  /**
   * Status effect key.
   */
  key: number
  /**
   * Seconds since the fight's first hit: put on, and taken off (none: still on at the end).
   */
  from: number
  to: number | null
  /**
   * Places among the record's events of the same (see [`HitView::seq`]).
   */
  fromSeq: number
  toSeq: number | null
  /**
   * Already on as the fight started: on for its first event too (whose place, 0, is also `from_seq`).
   */
  before: boolean
  /**
   * (seconds, stacks, place among the events) from then on, first when put on.
   */
  stacks: Array<[number, number, number]>
}

export type HitLog = {
  /**
   * (seconds, previous id, next id). Hits use end-of-fight ids, including when played back.
   */
  idChanges?: Array<[number, CombatantId, CombatantId]>
  /**
   * Hits by those asked for, in order: the first [`MAX_HITS`].
   */
  hits: Array<HitView>
  /**
   * Their hits past [`MAX_HITS`], not in `hits`.
   */
  hitsLeftOut: number
  /**
   * Effects on them and on whom they hit.
   */
  effects: Array<EffectSpan>
  /**
   * Effects put on anyone once [`MAX_EFFECTS`] were followed: not followed, so not in `effects` (whether they
   * were on these is not known), and hits after them are worked out without them.
   */
  effectsLeftOut: number
  /**
   * Whether the record has effects at all.
   */
  hasEffects: boolean
  /**
   * The multiplier of a critical hit the receipts are worked out with (the core's `CalcRules.crit`); `None`
   * without the core's rules. Gear suggestions take it from here so that the app holds no number of its own.
   */
  crit: number | null
}

export type Usage = {
  /**
   * Percent of the whole machine (all cores = 100).
   */
  appCpu: number
  webviewCpu: number
  /**
   * Private bytes, MB.
   */
  appMb: number
  webviewMb: number
  webviewProcs: number
}

export type EngineState = 'idle' | 'waiting' | 'live' | 'error'

export type Status = {
  /**
   * Refresh rate of the host display.
   */
  displayHz?: number
  abyssReporting?: 'off' | 'waiting' | 'active' | 'unavailable'
  state: EngineState
  source: Msg
  error: Msg | null
  packets: number
  frames: number
  messages: number
  flows: number
  /**
   * Packets the capture driver dropped, and stream holes skipped.
   */
  dropped: number
  gaps: number
  /**
   * Messages of the game the core could not read.
   */
  unreadable: number
  /**
   * Times the core started over after a fault of its own (`CoreReset`) since capturing began: who is who is known
   * again only from each of them on.
   */
  coreResets: number
  /**
   * What is wrong, if anything (see [`WarnKind`]).
   */
  warnings: Array<Warning>
  /**
   * Capture→decode latency over the last second, ms.
   */
  latencyAvgMs: number
  latencyMaxMs: number
  /**
   * A fight is going on: the current one has hits, the last within the idle time that ends it.
   */
  inCombat: boolean
  /**
   * The profile in use (profile.rs).
   */
  profile: ProfileInfo
  /**
   * The game's traffic is read, and whose game it is is not known: what is made waits to be put in its place.
   */
  unidentified: boolean
  received: { missions: boolean; inventory: boolean; barter: boolean; quests: boolean; altering: boolean }
  usage: Usage
}

export type Warning = {
  kind: WarningKind
  /**
   * What the system or the core said, or the numbers (shown as it is).
   */
  detail: string
}

/**
 * Something that is wrong while capturing goes on, and that the bar shows until it stops.
 */
export type WarningKind = 'recording' | 'stalled' | 'unreadable' | 'drifted'

export type Config = {
  /**
   * The game's service followed: "auto" (the client running), "tw" or "jp" (`region`). Read at start; changing
   * it starts MMK again.
   */
  region: string
  /**
   * Npcap device name (\Device\NPF_{…}).
   */
  device: string | null
  deviceDescription: string | null
  /**
   * `device` was picked by hand; otherwise the adapter is detected each time the game starts.
   */
  deviceManual: boolean
  port: number
  idleSecs: number
  updateRate: '10' | '15' | '30' | '60' | 'display' | 'unlimited'
  /**
   * How many actors the live chart draws (have timelines), besides our own character.
   */
  chartActors: number
  /**
   * Let the WebView draw with the GPU: smoother, but its GPU process takes some 100 MB more. Read at
   * start only.
   */
  gpuAcceleration: boolean
  /**
   * Days saved fights are kept.
   */
  historyDays: number
  /**
   * Also record fights in open-world fields.
   */
  recordFields: boolean
  /**
   * Keep a .pcap of every live capture (for checking results afterwards). Off until turned on: a raw capture holds
   * other players' data. `MMK_SAVE_CAPTURES` holds it ([`Config::saves_captures`]).
   */
  saveCaptures: boolean
  /**
   * How old recordings are cleaned up: by age (`captureDays`) or by number (`captureCount`).
   */
  captureLimitBy: LimitBy
  captureDays: number
  captureCount: number
  /**
   * Folder recordings are saved to (an absolute path); empty: `captures` in the data folder. Older
   * recordings in it are deleted as `capture_limit_by` says, so it should hold recordings only.
   */
  captureDir: string
  /**
   * Play a recording in place of capturing (the dev page, `dev_replay`). Off until turned on.
   * `MMK_REPLAY_ENABLED` holds it ([`Config::replay_allowed`]).
   */
  replayEnabled: boolean
  /**
   * Say in the log which threads wait on each other when the capture loop or the window's thread stalls (parking_lot's
   * detector, `watchdog`). Off until turned on. `MMK_DEADLOCK_DETECTION` holds it ([`Config::detects_deadlocks`]).
   */
  deadlockDetection: boolean
  /**
   * Keep the WebView's remote-debugging switches when MMK is started with them in
   * `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` (anything on this PC can then drive the app's pages): off, they are
   * removed. Read at start only. `MMK_WEBVIEW_DEBUGGING` holds it ([`Config::debugs_webview`]).
   */
  webviewDebugging: boolean
  /**
   * Also write the log to stderr (for a terminal or a debugger). `MMK_LOG_STDERR` holds it ([`Config::logs_to_stderr`]).
   */
  logToStderr: boolean
  /**
   * Serve the meter to other devices (see `web`).
   */
  webEnabled: boolean
  webPort: number
  /**
   * Key web clients need; made on first start.
   */
  webKey: string
  /**
   * Also serve over https on the tailnet, with Tailscale's certificate (src/tailscale.rs); off until turned on.
   */
  webTailscale: boolean
  /**
   * Admin mode: a viewer opened with the admin key (`web_admin_key`, not the view key) can change the app's settings
   * too ([`SETTINGS`] says which stay the host's). Turned on or off on this PC only.
   */
  webAdmin: boolean
  /**
   * The admin key; made when admin mode is first turned on. Never sent to a viewer.
   */
  webAdminKey: string
  /**
   * What closing the window does.
   */
  closeAction: CloseAction
  /**
   * Start in the tray, without the window.
   */
  startInTray: boolean
  /**
   * The language of the tray menu; the window follows it too (a viewer in another browser chooses its own).
   */
  language: Language
  /**
   * Which notifications are made, and when (src/notify.rs).
   */
  notify: NotifyConfig
  /**
   * The desktop user has answered the first-start sharing question.
   */
  firstStart: boolean
  /**
   * Allow the core to share direct observations during live capture.
   */
  abyssShare: boolean
  /**
   * The floating windows over the game (src/overlay.rs).
   */
  overlay: OverlayConfig
}

/**
 * Only metadata about work already submitted is durable. Never store values, paths or credentials.
 */
export type OperationRecord = {
  id: string
  version: string
  target: string
  fields: Array<string>
  applied: boolean
  rejected: boolean
  config: string
  prefs: string
  cleanup: string
  restart: string
  restartKind: string
}

export type CommandReply = {
  outcome: 'ok' | 'failed' | 'partial' | 'unknown'
  record: OperationRecord | null
  next: string
  /**
   * The worker belongs to an earlier process, or its ticket has been superseded.
   */
  ended: boolean
  /**
   * Current replay source, only in the window response. Never put the path in the journal.
   */
  playing: [string, number] | null
}

export type SettingsReply = {
  outcome: 'ok' | 'failed' | 'partial' | 'unknown'
  record: OperationRecord | null
  next: string
  ended: boolean
  trusted: boolean
  automatic: string
  active: string
  livePort: number | null
}

/**
 * The game's services: which one MMK follows, and which clients run.
 */
export type RegionInfo = {
  /**
   * The one followed this run ("tw", "jp").
   */
  active: string
  /**
   * The setting it was chosen by ("auto", "tw", "jp").
   */
  setting: string
  /**
   * The services whose client runs now.
   */
  running: Array<string>
}

/**
 * What the UI shows of the profile in use.
 */
export type ProfileInfo = {
  /**
   * The account playing is known.
   */
  known: boolean
  /**
   * The character playing (empty: not known).
   */
  name: string
}

/**
 * Display preferences (`prefs.json`). Kept by the app rather than in the window so web clients show the same.
 */
export type Prefs = {
  showPets: boolean
  smoothFrames: number
  /**
   * cjk or en.
   */
  units: 'cjk' | 'en'
  /**
   * Characters marked as our own by hand.
   */
  selfNames: Array<string>
  /**
   * Fight analysis: pets and companions counted in their owner's row.
   */
  foldPets: boolean
  /**
   * Fight analysis: in a list of over a dozen, rows under 1% are left out until asked for.
   */
  hideSmall: boolean
  /**
   * Daily and weekly missions: those needing a membership the account lacks are left out.
   */
  hideMembershipMissions: boolean
}

export type ProfileScope = { key: string; generation: string }

export type GoalInput = {
  /**
   * None follows all remaining stock, as opposed to a fixed per-cycle count.
   */
  times: number | null
}

export type PurchaseGoal = { times: number | null; setAt: number; baselines: { [key in string]: Baseline } }

export type Baseline = { start: number; count: number; effectiveAt: number }

export type PlannedCount = {
  times: number
  estimated: boolean
  pending: boolean
  done: boolean
  effectiveAt: number | null
}

export type TrackSnapshot = { scope: ProfileScope | null; generation: string; unreadable: boolean; track: BarterTrack }

export type TrackPatch = {
  scope: ProfileScope
  revision: string
  favorites?: { [key in string]: boolean }
  custom?: { [key in string]: number | null }
  order?: Array<number>
  byArea?: boolean
  needOrder?: Array<string>
  products?: { [key in number]: GoalInput | null }
}

/**
 * The barter shop stock page's own choices, kept in each account's profile (`barter.json`) so every device shows the
 * same (any viewer may change them).
 */
export type BarterTrack = {
  targets: { [key in number]: PurchaseGoal }
  favorites: Array<string>
  custom: { [key in string]: number }
  revision: string
  /**
   * Products followed, by key.
   */
  tracked: Array<number>
  /**
   * The shops' order, by key; shops not listed go after.
   */
  order: Array<number>
  /**
   * Shops grouped by area.
   */
  byArea: boolean
  /**
   * The order of the materials the shops' products need, by id; those not listed go after.
   */
  needOrder: Array<string>
}

export type LimitBy = 'days' | 'count'

/**
 * What closing the window does: close it and keep running in the tray (capturing, recording fights and
 * serving other devices, with no WebView left running), or quit MMK.
 */
export type CloseAction = 'tray' | 'exit'

/**
 * The language the UI is shown in; `auto` follows the system's, `region` the game's service (台版 正體中文, 日版 日本語).
 */
export type Language = 'auto' | 'region' | 'zh-TW' | 'ja' | 'en'

/**
 * The host's notification settings: which notices are made, and when (kept in `Config`; a viewer with the admin key
 * may change them too). What a device does with them is its own (`DevicePrefs`).
 */
export type NotifyConfig = {
  enabled: boolean
  altering: NotifyRule
  alteringAll: NotifyRule
  daily: NotifyRule
  weekly: NotifyRule
  barter: NotifyRule
  quest: NotifyRule
  summonCircle: NotifyRule
  /**
   * Empty allows any current character. IDs stay decimal strings across the UI boundary.
   */
  summonCharacters: Array<string>
  /**
   * First and last local hours to remind, inclusive. A later first hour spans midnight.
   */
  summonFirstHour: number
  summonLastHour: number
  abyss: NotifyRule
  quiet: QuietHours
}

/**
 * Where a panel is and how it is held.
 */
export type OverlayFrame = {
  /**
   * No handle; the mouse goes through it but for what it marks as clickable.
   */
  pinned: boolean
  /**
   * Size, percent (at the game's height of `ref_h`).
   */
  scale: number
  /**
   * Signed fractions of the drawing area, from the nearest horizontal and vertical edges.
   * Missing edge flags on a placed panel identify an old top-left position.
   */
  right: boolean | null
  bottom: boolean | null
  relX: number | null
  relY: number | null
  /**
   * The drawing area's height (pixels) when it was placed: the panel grows and shrinks with it.
   */
  refH: number | null
}

/**
 * How often the panels are redrawn: what they show goes to the page at most this often, and the window follows the
 * game's at this rate (Miau 2026-12-10: over the game, the panels' rate matters as much as the game's own).
 */
export type Fps = '10' | '15' | '30' | '60'

/**
 * The floating windows' settings.
 */
export type OverlayConfig = {
  noticeOn: boolean
  noticeOpacity: number
  /**
   * Hide game panels while another application has focus.
   */
  hideInBackground: boolean
  /**
   * The panels' rate.
   */
  fps: Fps
  notice: OverlayFrame
  /**
   * Seconds a notice stays (0: until closed).
   */
  noticeSecs: number
  minimap: MinimapConfig
  meter: MeterConfig
  altering: AlteringConfig
}

/**
 * The minimap drawn over the game's own.
 */
export type MinimapConfig = {
  backgroundOpacity: number
  on: boolean
  frame: OverlayFrame
  /**
   * How far the map reaches from us, metres (the game's own minimap reaches about 28).
   */
  radius: number
  /**
   * Mark our party.
   */
  party: boolean
  /**
   * Mark chests in view.
   */
  chests: boolean
  /**
   * Mark the orbs of quests in view.
   */
  orbs: boolean
}

/**
 * What the altering (加工) facilities are making.
 */
export type AlteringConfig = {
  on: boolean
  frame: OverlayFrame
  compact: boolean
  columns: number
  perRow: number
  /**
   * Compact item spacing in UnoCSS steps. A quarter step is one pixel at 100%.
   */
  gap: number
  backgroundOpacity: number
}

/**
 * The damage ranking of the fight going on.
 */
export type MeterConfig = {
  on: boolean
  frame: OverlayFrame
  /**
   * How many rows (the best ones).
   */
  rows: number
  /**
   * Background opacity, percent.
   */
  opacity: number
  /**
   * Shown only while a fight is going on (the engine's `in_combat`).
   */
  combatOnly: boolean
}

/**
 * The ranking panel's view (`ranking` event).
 */
export type Ranking = {
  /**
   * The fight (`MeterView::id`).
   */
  id: number
  duration: number
  dps: number
  total: number
  /**
   * Full party in the same order as the combat detail, including hidden owners.
   */
  actors: Array<RankActor>
  rows: Array<RankRow>
}

/**
 * Identity for the shared combat palette. Decimal IDs stay exact in the webview.
 */
export type RankActor = {
  id: string
  kind: ActorKind
  /**
   * One of ours (our own character, or one marked by hand).
   */
  mine: boolean
  pet: [number, string] | null
}

/**
 * One row of the ranking.
 */
export type RankRow = {
  /**
   * Index in Ranking.actors before folding, sorting and truncation.
   */
  actor: number
  /**
   * Empty: not announced to us.
   */
  name: string
  job: number | null
  total: number
}

/**
 * What the page is told of the game (`stage` event, and `overlay_stage`).
 */
export type StageView = {
  /**
   * The game window is in front.
   */
  front: boolean
  /**
   * A game client area is available, even when another window has focus.
   */
  hasGameWindow: boolean
  /**
   * The window's height (pixels): the panels grow and shrink with it. The page's own height in css pixels is
   * rounded, so it cannot tell this exactly.
   */
  height: number
  /**
   * A fight is going on (the engine's status, `in_combat`): a panel set to show only then (`MeterConfig::combat_only`)
   * goes when it is over.
   */
  combat: boolean
  /**
   * The current field is excluded from recording.
   */
  untracked: boolean
}

/**
 * What the minimap shows (`minimap` event).
 */
export type MapView = {
  /**
   * Where we are; none until the game tells (a few seconds into a zone).
   */
  me: Spot | null
  party: Array<Mate>
  props: Array<Prop>
}

/**
 * A party member in view.
 */
export type Mate = { name: string; at: Spot }

/**
 * A prop of the map in view.
 */
export type Prop = {
  kind: PropKind
  /**
   * Its row key in the client's tables (`GameData.map_objects`).
   */
  key: number
  x: number
  y: number
}

export type PropKind = 'chest' | 'questOrb'

/**
 * Where one entity stands.
 */
export type Spot = {
  x: number
  y: number
  /**
   * Radians clockwise from +y (0: +y, π/2: +x; +y as north is inferred); none: not told.
   */
  heading: number | null
}

/**
 * When one kind of notice is sent: where (none: not at all), and how long before its moment.
 */
export type NotifyRule = {
  channels: Array<Channel>
  /**
   * Minutes before the moment (0: at it). Unused for restocks and hourly summoning barriers.
   */
  leadMins: number
}

/**
 * Where a notice goes. Every notice sent is kept in the bell's list, wherever it goes; these say where it pops up.
 */
export type Channel = 'app' | 'remote' | 'native' | 'push' | 'overlay'

/**
 * Hours in which notices are kept in the list without popping up (local time, minutes from midnight; `from` after
 * `to` spans midnight).
 */
export type QuietHours = { on: boolean; from: number; to: number }

/**
 * The kinds of notice; each can be turned off (`NotifyConfig`), on the host and on a device.
 */
export type NoticeKind = 'altering' | 'alteringAll' | 'daily' | 'weekly' | 'barter' | 'quest' | 'summonCircle' | 'abyss'

/**
 * A notice as a device shows it, in its language.
 */
export type Notification = {
  /**
   * 0 for one to come.
   */
  id: number
  kind: NoticeKind
  /**
   * When it was (or is to be) sent (Unix seconds).
   */
  at: number
  character: string
  title: string
  body: string
  /**
   * Sent in quiet hours: in the list, with no pop-up.
   */
  quiet: boolean
  /**
   * Where it pops up (none for one to come).
   */
  channels: Array<Channel>
  /**
   * Where it could not be delivered (being tried again, or given up).
   */
  failed: Array<Channel>
}

export type RiftWindow = { startsAt: number; expiresAt: number }

/**
 * All times are Unix milliseconds on the host's corrected clock.
 */
export type RiftSchedule = {
  nowMs: number
  measured: RiftWindow | null
  next: RiftWindow | null
  state: 'open' | 'forecast' | 'expired' | 'maintenance' | 'unknown'
  /**
   * Stop showing an opening by this time even without another host event.
   */
  openUntil: number | null
}

/**
 * A list read and a live event may arrive out of order. A withdrawal
 * carries the same host-local sequence even when there is no schedule.
 */
export type RiftSample = { seq: number; region?: string; schedule: RiftSchedule | null }

/**
 * The notices sent, newest first, and those to come, soonest first.
 */
export type NotifyList = {
  items: Array<Notification>
  upcoming: Array<Notification>
  /**
   * True only if the shared store has issued no notice IDs, regardless of region.
   */
  historyReset?: boolean
  rift?: RiftSample
}

/**
 * What a device does with notices: its own, never the host's (`notify_device`).
 */
export type DevicePrefs = {
  /**
   * Pop up a notice as it comes (it is in the list either way).
   */
  toasts: boolean
  /**
   * Kinds this device does not pop up.
   */
  muted: Array<NoticeKind>
}

/**
 * A browser's subscription (`PushSubscription.toJSON()`).
 */
export type Subscription = { endpoint: string; keys: SubKeys }

export type SubKeys = {
  /**
   * The browser's public key (P-256, uncompressed, base64url).
   */
  p256dh: string
  /**
   * Its authentication secret (16 bytes, base64url).
   */
  auth: string
}

/**
 * What a phone can ask about itself.
 */
export type PushStatus = {
  /**
   * The asking device is subscribed.
   */
  subscribed: boolean
  /**
   * SHA-256 of the saved subscription (base64), for comparison on the phone.
   */
  fingerprint: string | null
  /**
   * How many devices are subscribed.
   */
  devices: number
}

export type WebAccess = {
  running: boolean
  error: Msg | null
  urls: Array<AccessUrl>
  /**
   * Why there is no https link (on the tailnet), to show; None when there is one, or while looking.
   */
  httpsOff: Msg | null
}

export type AccessUrl = {
  /**
   * Network interface name.
   */
  name: string
  url: string
  /**
   * QR code of `url`, as SVG.
   */
  qr: string
  /**
   * The same address with the admin key, and its QR code; None while admin mode is off.
   */
  adminUrl: string | null
  adminQr: string | null
}

export type DeviceInfo = { name: string; description: string }

/**
 * Names as the UI reads them (`game_names`).
 */
export type GameNames = {
  inventoryCatalog: InventoryCatalog
  skills: { [key in number]: string }
  monsters: { [key in number]: string }
  bossMonsters: Array<number>
  jobs: { [key in number]: string }
  companions: { [key in number]: string }
  pets: { [key in number]: string }
  /**
   * Zone names by zone key.
   */
  zones: { [key in number]: string }
  /**
   * Skill button ("1".."6") by skill key, for skills that sit on one.
   */
  slots: { [key in number]: string }
  /**
   * Icon name (`icon://localhost/skill/<name>.png`) by skill key.
   */
  skillIcons: { [key in number]: string }
  /**
   * Icon name (`icon://localhost/job/<name>.png`) by job key.
   */
  jobIcons: { [key in number]: string }
  /**
   * Names of all status effects, by Status effect key.
   */
  buffs: { [key in number]: string }
  /**
   * Status effects whose icon the game hides (`GameData.hidden_buffs`), by key.
   */
  hiddenBuffs: Array<number>
  debuffs: Array<number>
  /**
   * Daily and weekly missions by mission key.
   */
  missions: { [key in number]: MissionEntry }
  /**
   * Abyss dungeon seasons' names by key.
   */
  abyssSeasons: { [key in number]: string }
  /**
   * Raid groups (one boss, all its difficulties) by key.
   */
  raidGroups: { [key in number]: RaidGroupInfo }
  /**
   * Raids (a boss at one difficulty) by key.
   */
  raids: { [key in number]: RaidInfo }
  /**
   * Abyss dungeon groups (one place of a season, at every tier) by key.
   */
  abyssGroups: { [key in number]: AbyssGroupInfo }
  /**
   * Abyss dungeons (a group at one tier, party or solo) by key.
   */
  abyssDungeons: { [key in number]: AbyssStageInfo }
  /**
   * When each abyss season runs, a week at a time, earliest first.
   */
  abyssSchedules: Array<AbyssSchedule>
  /**
   * When each raid rotation runs, a week at a time, earliest first.
   */
  raidSchedules: Array<RaidRotation>
  /**
   * Limits of black hole entries, once read.
   */
  dimensionHole: DimensionHoleLimits | null
  /**
   * Summoning barrier rewards a character can hold (0: not read).
   */
  summonCircleMaxRewards: number
  /**
   * Abyss difficulties by tier (`AbyssStageInfo.tier`).
   */
  abyssDifficulties: { [key in number]: AbyssDifficulty }
  /**
   * Icons of black holes and summoning barriers: icon `field/<name>.png` (empty: none).
   */
  dimensionHoleIcon: string
  summonCircleIcon: string
  /**
   * Part-time jobs by quest (`ArbeitJobState.quest`).
   */
  arbeits: { [key in number]: ArbeitInfo }
  /**
   * How often the job board is renewed (minutes; 0: not known).
   */
  arbeitRenewMinutes: number
  /**
   * NPC names as the game shows them, by internal name (`ArbeitJobState.npc`).
   */
  npcs: { [key in string]: string }
  /**
   * Where the NPCs who give part-time jobs and the moon gates they name stand, by internal name.
   */
  placeSpots: { [key in string]: PlaceSpot }
  /**
   * Barter shops and what they sell.
   */
  barterShops: Array<BarterShop>
  /**
   * The client's icons as they were read (`GameData.icons_version`): another client (the other service, or this
   * one updated) may hold another image under the same icon name, so icon URLs carry it and none is kept from
   * before.
   */
  iconsVersion: string
  /**
   * Icon name (`icon://localhost/buff/<name>.png`) by status effect key.
   */
  buffIcons: { [key in number]: string }
  /**
   * Icon name (`icon://localhost/rune/<name>.png`) by status effect key, for the effects a rune puts on.
   */
  runeIcons: { [key in number]: string }
  /**
   * What the altering facilities make, by `AlterStationWork.item`.
   */
  alteringItems: { [key in number]: AlteringItem }
  /**
   * The altering facilities' names as the game shows them, by `AlterStation` (missing: not known).
   */
  alteringFacilities: Partial<Record<AlterStation, string>>
  /**
   * The altering facilities' icons (`icon://localhost/facility/<name>.png`), by `AlterStation` (missing: none read).
   */
  alteringFacilityIcons: Partial<Record<AlterStation, string>>
  /**
   * The side quests' categories (`Epic`, `Guide`, …), by `QuestState.name`.
   */
  questCategories: { [key in string]: string }
  /**
   * Every consumable (`ItemStockState.key`): its name and icon.
   */
  items: { [key in number]: ItemLabel }
  /**
   * The moneys (`MoneyStockState.money`): name and icon.
   */
  moneys: { [key in number]: ItemLabel }
  /**
   * The client's own words for the app's labels, by term id (`GameData.ui_terms`).
   */
  uiTerms: { [key in string]: string }
  /**
   * How each item is made (`GameData.recipes`), by the item's key: the ways to make it (missing: not made).
   */
  recipes: { [key in number]: Array<Recipe> }
  /**
   * Gems and runes (`SocketableStock.key`) by key.
   */
  socketables: { [key in number]: Socketable }
  /**
   * The kinds of game data whose entries' start times (when they open) were not all read, by kind
   * (`GameData.unread_start_rows`: `raid_schedule`, `shop_product`, …): how many. An official build left those
   * entries out, a local build kept them.
   */
  unreadStartRows: { [key in string]: number }
}

/**
 * A daily or weekly mission as the client describes it.
 */
export type MissionEntry = {
  title: string
  description: string
  /**
   * Count at which it is done.
   */
  goal: number
  /**
   * The membership it needs (membership key, as in `Records::memberships`; 0: none) and its name.
   */
  membership: number
  membershipName: string
  /**
   * When it is open (Unix seconds; 0: no bound): the game shows only a mission open now.
   */
  start: number
  end: number
}

export type RaidGroupInfo = {
  name: string
  /**
   * Rewards a character can take from its raids in one schedule, before extra ones.
   */
  maxRewards: number
  /**
   * Its boss thumbnail: icon `raid/<icon>.png` (empty: none).
   */
  icon: string
}

export type RaidInfo = { group: number; difficulty: string }

export type AbyssGroupInfo = {
  name: string
  /**
   * As in `abyss_seasons`.
   */
  season: number
  /**
   * Its boss thumbnail: icon `abyss/<icon>.png` (empty: none).
   */
  icon: string
}

export type AbyssDifficulty = {
  /**
   * As the game shows it.
   */
  name: string
  /**
   * The color the game shows it in ("#RRGGBB").
   */
  color: string
}

export type AbyssStageInfo = {
  /**
   * As in `abyss_groups`.
   */
  group: number
  /**
   * Its tier, as the client numbers it (higher is harder).
   */
  tier: number
  solo: boolean
}

export type AbyssSchedule = {
  season: number
  /**
   * When it runs (Unix seconds).
   */
  start: number
  end: number
  /**
   * The groups open in it.
   */
  groups: Array<number>
  /**
   * Cycle rewards a character can take in it.
   */
  maxWeeklyRewards: number
}

export type RaidRotation = {
  /**
   * When it runs (Unix seconds).
   */
  start: number
  end: number
  /**
   * The raid groups open in it.
   */
  groups: Array<number>
}

export type DimensionHoleLimits = { maxDaily: number; maxWeekly: number }

/**
 * A part-time job as the client describes it.
 */
export type ArbeitInfo = {
  highValue: boolean
  /**
   * As the game shows it (it may hold the game's own `$...$` markers).
   */
  title: string
  /**
   * Who gives it.
   */
  npc: string
  /**
   * Where.
   */
  place: string
  kind: ArbeitKind
  difficulty: PartTimeLevel
  /**
   * What it is about (empty for some).
   */
  reward: string
}

/**
 * A part-time job's kind (`dayOfWeek`: offered on given days of the week).
 */
export type ArbeitKind = 'unknown' | 'basic' | 'dayOfWeek' | 'special'

export type PartTimeLevel = 'unknown' | 'easy' | 'normal' | 'hard'

/**
 * A fixed place in a field zone (metres on the zone's plane, as `PlaceBook.at` is).
 */
export type PlaceSpot = {
  /**
   * Zone key (`Character.zone`).
   */
  zone: number
  x: number
  y: number
  /**
   * A moon gate, not a person: a job's place in another zone is counted through them (`quests.ts`).
   */
  gate: boolean
}

/**
 * The places known and where we stand (`place_spots` command).
 */
export type PlaceBook = {
  spots: { [key in string]: PlaceSpot }
  /**
   * Our own place (none until the zone tells it).
   */
  at: Standing | null
}

/**
 * Where our own character stands: the zone's key and the metres on its plane.
 */
export type Standing = { zone: number; x: number; y: number }

/**
 * One NPC's barter shop.
 */
export type BarterShop = {
  /**
   * Tells the shop apart (the game's key); the page keeps which ones it follows by it.
   */
  key: number
  npc: string
  name: string
  cycle: BarterCycle
  /**
   * The area it is in, by name and by the client's key ('' for both: not known).
   */
  region: string
  regionKey: string
  /**
   * The merchant's portrait (an icon name, `IconKind::Npc`).
   */
  npcIcon: string
  products: Array<BarterProduct>
}

/**
 * How often a barter shop's stock comes back.
 */
export type BarterCycle = 'unknown' | 'daily' | 'weekly'

/**
 * Who a purchase limit counts for.
 */
export type BarterScope = 'unknown' | 'character' | 'account'

export type BarterProduct = {
  rewardId: string
  /**
   * As in `BarterPurchaseState.product`.
   */
  key: number
  /**
   * What is got (empty: name not known) and how many.
   */
  item: string
  amount: number
  /**
   * What is paid: how many of what.
   */
  price: number
  priceItem: string
  /**
   * Times it can be bought in a cycle (0: no limit).
   */
  limit: number
  scope: BarterScope
  /**
   * Icon names (`IconKind::Item`) of what is got and what is paid.
   */
  itemIcon: string
  priceIcon: string
  /**
   * What is paid, to match with what is held: the item's key (0: not an item), or the money as its 1-based row
   * (0: not money).
   */
  priceKey: number
  priceMoney: number
  /**
   * When it is on sale (Unix seconds; 0: no start or no end).
   */
  start: number
  end: number
  /**
   * Can be bought only on a condition that is not checked.
   */
  conditional: boolean
}

/**
 * What an altering facility makes.
 */
export type AlteringItem = {
  /**
   * As the game shows it ('': not known).
   */
  name: string
  /**
   * Its icon (`IconKind::Item`; '': none).
   */
  icon: string
}

/**
 * An item's or a money's name and icon.
 */
export type ItemLabel = {
  /**
   * As the game shows it ('': not known).
   */
  name: string
  /**
   * Its icon ('': none), of the kind `rune` says: a rune's (`IconKind::Rune`) or else an item's.
   */
  icon: string
  rune: boolean
  /**
   * Its rarity (`unknown`: not told).
   */
  rarity: Rarity
}

/**
 * One way to make an item: what it takes, and how many it gives.
 */
export type Recipe = {
  /**
   * What it takes: item key and amount.
   */
  ingredients: Array<RecipeIngredient>
  /**
   * How many one making gives.
   */
  amount: number
  /**
   * The altering facility (`AlterStation` number) it is made at; 0: crafting.
   */
  facility: number
  /**
   * Seconds since 1970 it can be made from (0: always).
   */
  start: number
}

export type RecipeIngredient = { key: number; amount: number }

/**
 * An item's rarity, lowest first (the game's own order).
 */
export type Rarity = 'unknown' | 'common' | 'uncommon' | 'rare' | 'elite' | 'epic' | 'legendary' | 'mythic' | 'unique'

/**
 * Every character's, the one told of last first.
 */
export type Progress = { characters: Array<CharacterProgress> }

/**
 * A character's missions as last told.
 */
export type CharacterProgress = {
  loads?: StockLoads
  /**
   * The character's key (`SelfIdentity.character_id`, in decimal): what the entry is found by.
   */
  id: string
  /**
   * Its name as last told (empty until told).
   */
  name: string
  /**
   * When they were last told (Unix seconds).
   */
  updated: number
  daily: Array<MissionProgress>
  weekly: Array<MissionProgress>
  /**
   * Milestone rewards taken (milestone numbers).
   */
  dailyMilestones: Array<number>
  weeklyMilestones: Array<number>
  /**
   * When daily and weekly missions start over (Unix seconds; 0: not known). Past it, what is here is
   * of the time before.
   */
  dailyReset: number
  weeklyReset: number
  /**
   * Abyss, raid and dimension hole records, once told.
   */
  records: Records | null
}

/**
 * One mission: its mission key (names and goals are in `GameNames::missions`).
 */
export type MissionProgress = {
  key: number
  count: number
  /**
   * Its reward was taken.
   */
  rewarded: boolean
}

/**
 * A character's abyss, raid and dimension hole records as last told (names in `GameNames`).
 */
export type Records = {
  /**
   * When they were last told (Unix seconds).
   */
  updated: number
  abyssSeasons: Array<AbyssSeasonState>
  abyssDungeons: Array<AbyssStageState>
  raidGroups: Array<RaidGroupState>
  raids: Array<RaidState>
  dimension: DimensionState | null
  /**
   * The account's memberships (one that includes others is listed with them).
   */
  memberships: Array<MembershipState>
  /**
   * Summoning barrier rewards the character can still take.
   */
  summonCircleRewards: number | null
  /**
   * The part-time job board, once told.
   */
  arbeit: ArbeitBoardState | null
  /**
   * What was bought in the barter shops, once told.
   */
  barter: Array<BarterPurchaseState> | null
  barterObservedAt?: number
  barterComplete?: boolean
  /**
   * What the character holds, once told.
   */
  inventory: InventoryState | null
  /**
   * What the altering (processing) facilities are making, once told.
   */
  altering: AlterStationState | null
  /**
   * Quest updates must not make a character's stale processing board look newer.
   */
  alteringUpdated?: number
  /**
   * The quests the game's quest log lists (not the part-time jobs), once told.
   */
  quests: Array<QuestState> | null
}

export type AbyssSeasonState = {
  key: number
  /**
   * When its reward cycle began (Unix seconds; 0: not known).
   */
  cycleStart: number
  /**
   * Cycle rewards taken in it.
   */
  rewardsTaken: number
}

export type AbyssStageState = {
  key: number
  clears: number
  cycleClears: number
  /**
   * Last entered in the current cycle (Unix seconds; 0: not in it).
   */
  cycleEntered: number
}

export type RaidGroupState = {
  key: number
  /**
   * Extra rewards on top of the group's own.
   */
  extraRewards: number
  extraRewardIncrements: number
}

export type RaidState = {
  key: number
  clears: number
  /**
   * Rewards taken from it in the current schedule.
   */
  rewardsTaken: number
}

/**
 * Dimension hole entries, as the game counts them.
 */
export type DimensionState = { availableToday: number; availableTotal: number; daily: number; weekly: number }

export type MembershipState = {
  key: number
  /**
   * When it began and ends (Unix seconds).
   */
  start: number
  expire: number
}

/**
 * The part-time job board (names in `GameNames::arbeits`).
 */
export type ArbeitBoardState = {
  jobs: Array<ArbeitJobState>
  /**
   * When it was last renewed (Unix seconds; 0: not known).
   */
  renewed: number
}

export type ArbeitJobState = {
  instance: number
  /**
   * Its quest, as in `GameNames::arbeits`.
   */
  quest: number
  /**
   * Its title as the game told it (for a job the names lack).
   */
  title: string
  status: ArbeitStatus
  /**
   * When it was accepted (Unix seconds; 0: not yet).
   */
  accepted: number
  /**
   * When it must be done by (Unix seconds; 0: no limit or not accepted).
   */
  deadline: number
  /**
   * Its reward was taken.
   */
  rewarded: boolean
  /**
   * Who gives it (internal name; shown as `GameNames::npcs` names it).
   */
  npc: string
  /**
   * Its giver's portrait (`IconKind::Npc`; empty: none).
   */
  npcIcon: string
}

/**
 * Where a part-time job is (`open`: on the board, not taken).
 */
export type ArbeitStatus = 'open' | 'accepted' | 'done'

/**
 * The last purchase of a barter shop product (names in `GameNames::barter_shops`).
 */
export type BarterPurchaseState = {
  /**
   * `BarterProduct.key`.
   */
  product: number
  /**
   * When it was last bought (Unix seconds), and how many times in the cycle that was in.
   */
  lastBuy: number
  count: number
}

/**
 * The altering facilities, each with its queue (names in `GameNames::altering_items`).
 */
export type AlterStationState = {
  queues: Array<AlteringQueueState>
  /**
   * Only a layout lower bound, never a count of unlocked slots.
   */
  observedSlots?: { [key in AlterStation]?: number }
  /**
   * Known capacities for facilities omitted from a later board (including an explicit clear).
   */
  knownSlots?: { [key in AlterStation]?: number }
}

export type AlteringQueueState = {
  facility: AlterStation
  /**
   * Unlocked slots. Older snapshots have only the occupied ones.
   */
  capacity?: number
  /**
   * In the order they are made: each starts when the one before it ends. One done stays until its result is taken.
   */
  works: Array<AlterStationWork>
}

export type AlterStationWork = {
  /**
   * What it makes (`GameNames::altering_items`).
   */
  item: number
  /**
   * When it starts and ends (Unix seconds).
   */
  start: number
  end: number
}

/**
 * An altering facility, by what it works.
 */
export type AlterStation = 'unknown' | 'metal' | 'wood' | 'cloth' | 'leather' | 'medicine' | 'food'

export type InventoryCatalog = { categories: Array<InventoryCategory>; entries: { [key in string]: InventoryEntry } }

export type InventoryCategory = { id: string; name: string; parent: string; hideWhenEmpty: boolean }

export type InventoryEntry = {
  name: string
  icon: string
  rune: boolean
  rarity: Rarity
  categories: Array<string>
  material: boolean
  transferable: boolean | null
  contents: Array<BoxContent>
}

export type BoxContent = { id: string; count: number; choice: boolean }

export type InventorySlice = {
  place: ItemPlace
  kind: string
  observedAt: number
  complete: boolean
  lots: Array<StockLot>
}

export type StockLot = {
  id: string
  instance: string | null
  count: number
  equipped: boolean
  transferable: boolean | null
  enhance: number
  effects: Array<GearEffect>
}

export type StockLoads = { bag: Load | null; accountStorage: Load | null; characterStorage: Load | null }

/**
 * What the character holds: items by kind, and money.
 */
export type InventoryState = {
  slices: Array<InventorySlice>
  items: Array<ItemStockState>
  wallet: Array<MoneyStockState>
  /**
   * Gems and runes held.
   */
  socketables: Array<SocketableStockState>
  /**
   * Every piece of equipment held, worn or not.
   */
  equipment: Array<HeldEquipmentState>
}

/**
 * How many of an item (`BarterProduct.price_key`) are in the bag and in the storages.
 */
export type ItemStockState = {
  key: number
  bag: number
  /**
   * The account's storage (the same for every character), and the character's own.
   */
  accountStorage: number
  characterStorage: number
}

/**
 * How many of a gem or a rune (`GameNames.socketables` key) are held.
 */
export type SocketableStockState = {
  key: number
  count: number
  /**
   * What this one gives, its own rolls counted (gems of one key with other rolls are other stocks).
   */
  effects: Array<GearEffect>
}

/**
 * One piece of equipment held (catalog id `equipment:<key>`).
 */
export type HeldEquipmentState = {
  /**
   * Its instance, as a decimal string (it does not fit a JS number).
   */
  id: string
  key: number
  enhance: number
  place: ItemPlace
  /**
   * Worn now.
   */
  equipped: boolean
}

/**
 * Where an item is held (`unknown`: not told).
 */
export type ItemPlace = 'unknown' | 'bag' | 'accountChest' | 'characterChest'

/**
 * One effect, as the game words it, and what it does to damage where known.
 */
export type GearEffect = {
  text: string
  kind: GearEffectKind
  /**
   * A share (0.02: 2%), or attack power for `attackFlat`.
   */
  value: number
}

/**
 * What a gem's, a rune's or an enchantment's effect does to damage, where that is worked out.
 */
export type GearEffectKind =
  'text' | 'attack' | 'attackFlat' | 'damage' | 'final' | 'critRate' | 'critDamage' | 'powerfulDamage' | 'rapidDamage'

/**
 * A gem or a rune that can be set into an item.
 */
export type Socketable = {
  /**
   * As the game shows it ('': not known).
   */
  name: string
  /**
   * Its icon ('': none), of the kind `rune` says.
   */
  icon: string
  rune: boolean
  /**
   * Its rarity (`unknown`: not read, or one the contract has no value for).
   */
  rarity: Rarity
  effects: Array<GearEffect>
}

/**
 * How much of a money (`BarterProduct.price_money`) is held.
 */
export type MoneyStockState = { money: number; amount: number }

/**
 * A quest of the character's, as the game told it (text may hold the game's own markers).
 */
export type QuestState = {
  /**
   * Its active quest.
   */
  instance: number
  /**
   * Its quest (the client's id).
   */
  quest: number
  kind: QuestKind
  /**
   * The client's own name for it.
   */
  name: string
  title: string
  description: string
  /**
   * Who gives it (internal name; shown as `GameNames::npcs` names it).
   */
  npc: string
  status: QuestStatus
  /**
   * When it was accepted (Unix seconds; 0: not yet).
   */
  accepted: number
  /**
   * When it must be done by (Unix seconds; 0: no limit or not accepted).
   */
  deadline: number
  /**
   * Its reward was taken.
   */
  rewarded: boolean
  /**
   * The step it is at (0-based; -1: not accepted) and its title.
   */
  step: number
  stepTitle: string
  /**
   * What the step asks, with the progress.
   */
  objectives: Array<QuestObjectiveState>
  /**
   * It can be done again.
   */
  repeatable: boolean
  /**
   * Its giver's portrait (`IconKind::Npc`; empty: none).
   */
  npcIcon: string
}

export type QuestObjectiveState = {
  text: string
  count: number
  /**
   * What it takes (0: not known).
   */
  goal: number
}

/**
 * The quest kinds (`main`, `side`, `subMain`, `event`).
 */
export type QuestKind = 'unknown' | 'main' | 'side' | 'subMain' | 'event'

/**
 * Where a quest is (`open`: not accepted).
 */
export type QuestStatus = 'open' | 'accepted' | 'done'

/**
 * How every character's progress stands at a moment (`progress_now`), as the pages show it.
 */
export type ProgressNow = {
  /**
   * The moment (Unix seconds).
   */
  at: number
  trackRevision?: string
  /**
   * In the order of `Progress.characters`.
   */
  characters: Array<CharacterNow>
  /**
   * The account's memberships (None: not told).
   */
  memberships: Array<MembershipState> | null
  /**
   * The game's markers left unknown in the texts, by kind: how many (a new kind of marker, or a word the game
   * data lacks).
   */
  unknownMarkers: { [key in string]: number }
  /**
   * The missions open whose goal the game data does not give, by key.
   */
  unknownMissions: Array<number>
}

/**
 * How a character's progress stands at a moment.
 */
export type CharacterNow = {
  /**
   * `CharacterProgress.id`.
   */
  id: string
  daily: MissionList
  weekly: MissionList
  /**
   * The quest log, once told.
   */
  quests: Array<QuestRow> | null
  /**
   * The job board, once told.
   */
  arbeit: ArbeitBoard | null
  /**
   * Every barter shop's products on sale, with what is left (the page shows those followed).
   */
  shops: Array<ShopStock>
}

export type MissionKind = 'daily' | 'weekly'

/**
 * A character's missions of one kind as they stand.
 */
export type MissionList = {
  /**
   * The missions open then (the game shows only those), in the order told.
   */
  rows: Array<MissionRow>
  /**
   * When they start over next (Unix seconds; 0: not known).
   */
  reset: number
  /**
   * Started over since last told: counts are the new period's, not told yet.
   */
  stale: boolean
}

/**
 * A mission as it stands.
 */
export type MissionRow = {
  key: number
  /**
   * As far as it goes this period (0 once started over, till told again), up to its goal.
   */
  count: number
  /**
   * The count it takes (`MissionEntry.goal`); None when the game data does not give it (no such mission, or a goal
   * of 0): not made up.
   */
  goal: number | null
  /**
   * Reached its goal (false while the goal is not known).
   */
  done: boolean
  /**
   * Its reward was taken (this period).
   */
  rewarded: boolean
  /**
   * The membership it needs (`MissionEntry.membership`; 0: none).
   */
  membership: number
  /**
   * It needs a membership the account does not hold then (false while the account's are not known).
   */
  locked: boolean
}

/**
 * A shop's products on sale at a moment, with what is left of each.
 */
export type ShopStock = {
  /**
   * `BarterShop.key`.
   */
  shop: number
  /**
   * Its products on sale then, in the shop's order.
   */
  rows: Array<ProductLeft>
  /**
   * When the cycle ends (Unix seconds; 0: not known).
   */
  reset: number
}

/**
 * What is left of a product in its shop's cycle.
 */
export type ProductLeft = {
  /**
   * `BarterProduct.key`.
   */
  key: number
  /**
   * Times it can still be bought this cycle: 1 when it has no limit (nothing to count); None when the shop's cycle
   * is not known (a purchase cannot be told to be of this cycle or an earlier one).
   */
  left: number | null
  planned?: PlannedCount
}

/**
 * A quest of the log as it stands.
 */
export type QuestRow = {
  quest: number
  instance: number
  kind: QuestKind
  status: QuestStatus
  phase: QuestPhase
  title: Array<Piece>
  description: Array<Piece>
  /**
   * Who gives it, as the game shows it (empty: not known).
   */
  npc: string
  stepTitle: Array<Piece>
  objectives: Array<ObjectiveRow>
  /**
   * Its giver's portrait (`IconKind::Npc`; empty: none).
   */
  icon: string
  /**
   * When it must be done by (Unix seconds; 0: no limit or not accepted).
   */
  deadline: number
  /**
   * Past its deadline at the moment asked, still in progress.
   */
  expired: boolean
  repeatable: boolean
  rewarded: boolean
  /**
   * The filter it falls under; none for one that is not a side quest.
   */
  filter: QuestFilter | null
}

export type ObjectiveRow = {
  text: Array<Piece>
  count: number
  /**
   * What it takes (0: not known).
   */
  goal: number
  done: boolean
}

/**
 * Where a quest or a job is: `ready` (every objective met, not yet finished) is ours: the client's log has none.
 */
export type QuestPhase = 'open' | 'accepted' | 'ready' | 'done'

/**
 * The quest log's own filters by a side quest's category, as the client's (`Epic`, `Character`, `Guide`, `Repeat`,
 * any other `etc`).
 */
export type QuestFilter = 'epic' | 'character' | 'guide' | 'repeat' | 'etc'

/**
 * The job board as it stands.
 */
export type ArbeitBoard = {
  /**
   * Taken first, then open, then done (each in the board's order).
   */
  rows: Array<ArbeitRow>
  done: number
  /**
   * When it is renewed next (Unix seconds; 0: not known).
   */
  next: number
  /**
   * Renewed since it was told: what is here is of the board before.
   */
  stale: boolean
}

/**
 * A part-time job on the board as it stands.
 */
export type ArbeitRow = {
  highValue: boolean
  quest: number
  title: Array<Piece>
  /**
   * Who gives it, as the game shows it (empty: not known).
   */
  npc: string
  /**
   * Its giver's portrait (`IconKind::Npc`; empty: none).
   */
  npcIcon: string
  /**
   * Where it is, as the game's job list says (empty: not known).
   */
  place: string
  /**
   * The place the job board counts its distance to, by the name places are kept by (`PlaceBook.spots`): its giver's
   * internal name (a scouting job's too, not the moon gate its title names: its 305 m on 12-09 fit only its giver).
   * Empty for a job of given weekdays: the board counts those to where it is done (Lassar's on 12-10: 90 m to the
   * dungeon's entrance, 40 m to her), which no table gives.
   */
  spot: string
  /**
   * What it is about, as the game shows it (empty for some).
   */
  reward: string
  kind: ArbeitKind
  difficulty: PartTimeLevel
  status: ArbeitStatus
  rewarded: boolean
  /**
   * When it must be done by (Unix seconds; 0: no limit or not accepted).
   */
  deadline: number
  /**
   * Past its deadline at the moment asked, still taken.
   */
  expired: boolean
}

/**
 * A piece of a game text as shown: text, or a marker of the game's that is not known (its kind, as the text has
 * it): the page and the notices put their own word for it.
 */
export type Piece = { text: string } | { unknown: string }

/**
 * One line said in a guild channel.
 */
export type ChatLine = {
  /**
   * The line's number (a string: it does not fit a JS number). It grows with each line said.
   */
  id: string
  /**
   * When it was said (milliseconds since the Unix epoch, the server's clock).
   */
  timeMs: number
  sender: string
  text: string
}

/**
 * What the UI asks of the log: the newest lines (`limit`, at most `MAX_LIMIT`) of one guild's that match, older than `before`.
 */
export type ChatQuery = {
  /**
   * The game service ("tw", "jp"); none: the one followed.
   */
  region: string | null
  /**
   * The guild (`ChatGuild.id`); none: the one heard last.
   */
  guild: string | null
  limit: number | null
  /**
   * Only lines before this one (a line's `id`), for the next page up.
   */
  before: string | null
  /**
   * Lines with this in their sender or text (case does not matter).
   */
  search: string | null
  /**
   * Lines said from this time (inclusive) until that (exclusive), in milliseconds since the Unix epoch.
   */
  fromMs: number | null
  toMs: number | null
}

/**
 * The answer: lines oldest first.
 */
export type ChatPage = {
  /**
   * The guild they are of (the one asked for, or the one heard last).
   */
  guild: string
  lines: Array<ChatLine>
  /**
   * Older lines match too.
   */
  more: boolean
  /**
   * Lines kept for the guild.
   */
  total: number
}

/**
 * A guild whose lines are kept.
 */
export type ChatGuild = {
  /**
   * The guild's id as a string (it does not fit a JS number); "0": lines told with no guild.
   */
  id: string
  /**
   * Empty when not known.
   */
  name: string
  lines: number
  /**
   * When the last line was said (milliseconds since the Unix epoch).
   */
  lastMs: number
}

/**
 * The guilds kept, by game service.
 */
export type ChatGuilds = { regions: Array<ChatRegion> }

export type ChatRegion = {
  /**
   * "tw", "jp".
   */
  region: string
  /**
   * The one heard last first.
   */
  guilds: Array<ChatGuild>
}

/**
 * What a line heard live is told with: its game service and guild.
 */
export type ChatHeard = { region: string; guild: string; name: string; lines: Array<ChatLine> }

/**
 * How much is carried, and how much can be (either not known yet: None).
 */
export type Load = { weight: number | null; capacity: number | null }

/**
 * Our character now (`character` command, `character` web event).
 */
export type Character = {
  /**
   * Its key (`SelfIdentity.character_id`, in decimal; `CharacterProgress.id`), once told.
   */
  id: string | null
  /**
   * Zone key (`GameNames.zones`; 0: in a zone not known).
   */
  zone: number | null
}

/**
 * What the last look for an update found. Kept here, so a window made again (from the tray) shows it
 * without looking again.
 */
export type UpdaterState = {
  /**
   * A newer version on offer.
   */
  latest: string | null
  /**
   * Looked at least once, successfully.
   */
  checked: boolean
  checking: boolean
  /**
   * Why the last look failed.
   */
  error: Msg | null
}

/**
 * What this run is: the app's build and the core it loaded (for 關於, on the host and in a viewer).
 */
export type BuildInfo = {
  /**
   * The app's version (semver).
   */
  version: string
  /**
   * The commit it was built from.
   */
  commit: string
  /**
   * The core in use; none while there is none.
   */
  core: CoreBuild | null
}

export type CoreBuild = {
  /**
   * The core's own version (semver).
   */
  version: string
}

/**
 * A saved fight as it stood `at` seconds in.
 */
export type ReplayFrame = {
  view: MeterView
  /**
   * Seconds from the fight's first hit (no further than the end).
   */
  at: number
  /**
   * Seconds from the fight's first hit to the last change of its numbers. What follows, while the fight
   * waits to be over, is left out: it shows nothing new (skill uses after the last hit aside).
   */
  end: number
  /**
   * Time of the next recorded update, used for event-paced playback.
   */
  nextAt?: number
}

/**
 * What can be replayed, and which settings an environment variable holds ([`crate::config::Config::forced`]).
 */
export type DevReplayInfo = {
  /**
   * The data folder of its own (`MMK_DATA_DIR`) that replays need; None when started without one.
   */
  dataDir: string | null
  recordings: Array<DevRecording>
  /**
   * Settings an environment variable holds (`config::Config::forced`): shown as such, not changeable.
   */
  forced: Array<Forced>
}

/**
 * A recording, for replaying.
 */
export type DevRecording = {
  name: string
  path: string
  bytes: number
  /**
   * Last written, Unix seconds.
   */
  modified: number
}

/**
 * A setting an environment variable holds, as the settings page is told.
 */
export type Forced = {
  /**
   * The setting's name in the file.
   */
  key: string
  /**
   * The variable.
   */
  var: string
  /**
   * What it says.
   */
  value: boolean
}

/** The app's commands (the list is in src-tauri/src/lib.rs). */
export type Command =
  | 'list_devices'
  | 'detect_devices'
  | 'get_config'
  | 'set_config'
  | 'get_prefs'
  | 'set_prefs'
  | 'get_barter'
  | 'set_barter'
  | 'dev_replay'
  | 'command_result'
  | 'rotate_key'
  | 'dev_recordings'
  | 'status'
  | 'profile'
  | 'region_info'
  | 'fights'
  | 'fight'
  | 'fight_detail'
  | 'delete_fights'
  | 'export_fight'
  | 'open_records_dir'
  | 'replay_view'
  | 'replay_detail'
  | 'fight_hits'
  | 'game_names'
  | 'place_spots'
  | 'icons_ready'
  | 'problems'
  | 'dye_unknown_icons'
  | 'progress'
  | 'progress_now'
  | 'character'
  | 'guild_chat'
  | 'guild_chat_guilds'
  | 'notifications'
  | 'notify_device'
  | 'push_key'
  | 'push_subscribe'
  | 'push_unsubscribe'
  | 'push_status'
  | 'push_test'
  | 'overlay_take'
  | 'overlay_edit'
  | 'overlay_place'
  | 'overlay_stage'
  | 'overlay_hits'
  | 'overlay_idle'
  | 'notify_try'
  | 'open_captures_dir'
  | 'web_access'
  | 'web_https'
  | 'web_role'
  | 'tailscale_installed'
  | 'build_info'
  | 'check_update'
  | 'update_state'
  | 'install_update'

/** `skill` of extra damage that belongs to no skill or status effect. */
export const EXTRA_SKILL = 1

/** Set in `skill` when the damage is a status effect's: the other bits are the effect's key. */
export const EFFECT_SKILL = 2147483648

/** Seconds of each timeline a partial meter update carries (web.rs). */
export const TAIL_SECS = 3

/** Every this many meter updates, the whole view goes (web.rs). */
export const FULL_EVERY = 40

/** The settings of a first start (`saveCaptures`, `replayEnabled`, `deadlockDetection`, `webviewDebugging` and `logToStderr` start off). */
export const DEFAULT_CONFIG: Config = {
  region: 'auto',
  device: null,
  deviceDescription: null,
  deviceManual: false,
  port: 16000,
  idleSecs: 20.0,
  updateRate: '10',
  chartActors: 6,
  gpuAcceleration: false,
  historyDays: 30,
  recordFields: false,
  saveCaptures: false,
  captureLimitBy: 'days',
  captureDays: 7,
  captureCount: 200,
  captureDir: '',
  replayEnabled: false,
  deadlockDetection: false,
  webviewDebugging: false,
  logToStderr: false,
  webEnabled: false,
  webPort: 16800,
  webKey: '',
  webTailscale: false,
  webAdmin: false,
  webAdminKey: '',
  closeAction: 'tray',
  startInTray: false,
  language: 'auto',
  notify: {
    enabled: true,
    altering: {
      channels: ['app', 'remote'],
      leadMins: 0,
    },
    alteringAll: {
      channels: ['app', 'remote'],
      leadMins: 0,
    },
    daily: {
      channels: ['app', 'remote'],
      leadMins: 60,
    },
    weekly: {
      channels: ['app', 'remote'],
      leadMins: 360,
    },
    barter: {
      channels: ['app', 'remote'],
      leadMins: 0,
    },
    quest: {
      channels: ['app', 'remote'],
      leadMins: 30,
    },
    summonCircle: {
      channels: ['app', 'remote'],
      leadMins: 0,
    },
    summonCharacters: [],
    summonFirstHour: 8,
    summonLastHour: 22,
    abyss: {
      channels: ['app', 'remote'],
      leadMins: 5,
    },
    quiet: {
      on: false,
      from: 1380,
      to: 480,
    },
  },
  firstStart: false,
  abyssShare: false,
  overlay: {
    noticeOn: true,
    noticeOpacity: 100,
    hideInBackground: true,
    fps: '30',
    notice: {
      pinned: true,
      scale: 100,
      right: null,
      bottom: null,
      relX: null,
      relY: null,
      refH: null,
    },
    noticeSecs: 8,
    minimap: {
      backgroundOpacity: 0,
      on: false,
      frame: {
        pinned: true,
        scale: 100,
        right: null,
        bottom: null,
        relX: null,
        relY: null,
        refH: null,
      },
      radius: 28,
      party: true,
      chests: false,
      orbs: false,
    },
    meter: {
      on: false,
      frame: {
        pinned: true,
        scale: 100,
        right: null,
        bottom: null,
        relX: null,
        relY: null,
        refH: null,
      },
      rows: 6,
      opacity: 90,
      combatOnly: false,
    },
    altering: {
      on: false,
      frame: {
        pinned: true,
        scale: 100,
        right: null,
        bottom: null,
        relX: null,
        relY: null,
        refH: null,
      },
      compact: false,
      columns: 1,
      perRow: 6,
      gap: 2.0,
      backgroundOpacity: 0,
    },
  },
}

/** The settings whose change starts capture again when saved (`config::Setting::restarts_capture`). */
export const RESTARTS_CAPTURE: readonly (keyof Config)[] = ['device', 'deviceManual', 'port']

/** Display preferences until the app has some (`units` aside: until chosen, the UI follows the language's). */
export const DEFAULT_PREFS: Prefs = {
  showPets: true,
  smoothFrames: 2,
  units: 'cjk',
  selfNames: [],
  foldPets: true,
  hideSmall: true,
  hideMembershipMissions: false,
}

/** The barter page's choices until the account in use has some. */
export const DEFAULT_BARTER: BarterTrack = {
  targets: {},
  favorites: [],
  custom: {},
  revision: '0',
  tracked: [],
  order: [],
  byArea: true,
  needOrder: [],
}
