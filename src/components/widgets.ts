import { computed, onMounted, onUnmounted, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import { useIntervalFn } from '@vueuse/core'
import { dur, rate } from '@/lib/format'
import { actorColors } from '@/lib/colors'
import { theme } from '@/lib/theme'
import type { useNamesStore } from '@/stores/names'
import type { MapView, Notification, Ranking } from '@/types'
import { api, iconUrl, listen, operationId, readOnly, inTauri, type OverlayWidget } from '@/lib/backend'
import { frameOf } from '@/overlay/stage'
import { facilities, facilityIconName, facilityName, latestAltering } from '@/lib/altering'
import { report } from '@/lib/report'
import type { Config, GameNames, OverlayConfig, OverlayFrame, Progress } from '@/types'
import type { Point } from '@/overlay/stage'
import { TABLES, type Lang } from '@/lib/localeText'
import { settingsText } from './settingsText'

export const tabs = ['general', 'notice', 'rank', 'workshop', 'map'] as const
export type WidgetTab = (typeof tabs)[number]
export type Widget = Exclude<WidgetTab, 'general'>
export type Anchor = Point & { right: boolean; bottom: boolean; refH: number }
export type WidgetPin = { panel: OverlayWidget; position: Anchor }
export type WidgetChange = WidgetConfig | WidgetPin
export type Appearance = { enabled: boolean; size: number; opacity: number; position?: Point | Anchor }
export type WidgetConfig = Record<Widget, Appearance> & {
  fps: number
  hideInBackground: boolean
  seconds: number
  combatOnly: boolean
  rows: number
  columns: number
  compact: boolean
  perRow: number
  gap: number
  radius: number
  markers: string[]
}
export const limits = {
  seconds: [0, 300, 'notice'],
  rows: [1, 10, 'rank'],
  perRow: [1, 10, 'workshop'],
  gap: [0, 12, 'workshop'],
  radius: [10, 100, 'map'],
} as const
export type Numeric = keyof typeof limits
export type Facility = {
  name: string
  image?: string
  capacity?: number
  displaySlots: number
  works: { name: string; image?: string; start: number; end: number }[]
}
export type WidgetData = {
  facilities: Facility[]
  actors: ReturnType<typeof rankActors>
  duration: string
  dps: string
  notices: { key?: number; title: string; detail: string; kind: 'hammer' | 'shop' | 'tasks' | 'list' }[]
  map: { heading: number | null; located: boolean; marks: { kind: string; name?: string; x: number; y: number }[] }
}

export const widgetNames = { notice: 'notice', meter: 'rank', altering: 'workshop', minimap: 'map' } as const
const panels = Object.keys(widgetNames) as OverlayWidget[]

function anchor(frame: OverlayFrame): Anchor | undefined {
  const { right, bottom, relX, relY, refH } = frame
  if (right == null || bottom == null || relX == null || relY == null || !refH) return
  return { x: relX, y: relY, right, bottom, refH }
}

export function widgetConfig(o: OverlayConfig): WidgetConfig {
  const appearance = (enabled: boolean, frame: OverlayFrame, opacity: number): Appearance => ({
    enabled,
    size: frame.scale,
    opacity,
    position: anchor(frame),
  })
  return {
    notice: appearance(o.noticeOn, o.notice, o.noticeOpacity),
    rank: appearance(o.meter.on, o.meter.frame, o.meter.opacity),
    map: appearance(o.minimap.on, o.minimap.frame, o.minimap.backgroundOpacity),
    workshop: appearance(o.altering.on, o.altering.frame, o.altering.backgroundOpacity),
    seconds: o.noticeSecs,
    rows: o.meter.rows,
    combatOnly: o.meter.combatOnly,
    columns: o.altering.columns,
    compact: o.altering.compact,
    perRow: o.altering.perRow,
    gap: 4 * o.altering.gap,
    radius: o.minimap.radius,
    markers: (['party', 'orbs', 'chests'] as const).filter((key) => o.minimap[key]),
    fps: Number(o.fps),
    hideInBackground: o.hideInBackground,
  }
}

function overlayDraft(base: OverlayConfig, value: WidgetChange): OverlayConfig {
  const next: OverlayConfig = JSON.parse(JSON.stringify(base))
  // A pin owns just this anchor. Neither preview settings nor a later Apply can overwrite it.
  if ('panel' in value) {
    const { x, y, right, bottom, refH } = value.position
    Object.assign(frameOf(next, value.panel), { pinned: true, relX: x, relY: y, right, bottom, refH })
    return next
  }
  for (const panel of panels) {
    const { enabled, size } = value[widgetNames[panel]]
    if (panel === 'notice') next.noticeOn = enabled
    else next[panel].on = enabled
    frameOf(next, panel).scale = size
  }
  next.fps = String(value.fps) as OverlayConfig['fps']
  next.hideInBackground = value.hideInBackground
  next.noticeSecs = value.seconds
  next.noticeOpacity = value.notice.opacity
  Object.assign(next.meter, { opacity: value.rank.opacity, rows: value.rows, combatOnly: value.combatOnly })
  Object.assign(next.altering, {
    backgroundOpacity: value.workshop.opacity,
    compact: value.compact,
    columns: value.columns,
    perRow: value.perRow,
    gap: value.gap / 4,
  })
  next.minimap.backgroundOpacity = value.map.opacity
  next.minimap.radius = value.radius
  for (const mark of ['party', 'orbs', 'chests'] as const) next.minimap[mark] = value.markers.includes(mark)
  return next
}

export function applyWidgets(base: Config, change: WidgetChange) {
  if (readOnly()) throw new Error('Local widgets only')
  return api.setConfig({ overlay: overlayDraft(base.overlay, change) }, base)
}

// Native begin replaces the current edit. Let a superseded begin and its
// cancellation settle before opening the next handle on the same stage.
let openingPlacement = Promise.resolve()

// Subscribe before opening the stage. Cancelling while the listener is still
// being installed must not open a handle after the settings window closed.
export function nativePlacement(
  widget: Widget,
  draft: WidgetConfig,
  base: OverlayConfig,
  finish: (pin?: WidgetPin) => void,
) {
  const panel = panels.find((p) => widgetNames[p] === widget)!
  const id = operationId()
  let active = true
  const stops: Array<() => void> = []
  let started = false
  function send(event: 'overlay-key' | 'overlay-size', payload: object) {
    if (!inTauri || !active || !started) return
    void import('@tauri-apps/api/event')
      .then(({ emitTo }) => {
        if (active) return emitTo('ov-stage', event, { id, ...payload })
      })
      .catch(report(event))
  }
  function resize() {
    send('overlay-size', { size: draft[widget].size })
  }
  // The native stage never takes keyboard focus. Only its launch button
  // forwards placement keys, leaving the other settings controls alone.
  function keydown(event: KeyboardEvent) {
    if (!inTauri || !active || !started || event.defaultPrevented || event.isComposing) return
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key)) return
    event.preventDefault()
    send('overlay-key', { key: event.key, shiftKey: event.shiftKey })
  }
  function close() {
    if (!active) return
    active = false
    window.removeEventListener('pagehide', close)
    stops.forEach((stop) => stop())
    if (started) void api.overlayEdit(panel, id, null).catch(report('cancel placement'))
  }
  async function start() {
    if (!active) return
    const unlisten = await listen<[string, OverlayFrame | null]>('overlay-placement', ([key, frame]) => {
      if (active && key === id) {
        started = false
        close()
        const position = frame?.pinned && anchor(frame)
        finish(position ? { panel, position } : undefined)
      }
    })
    if (!active) return unlisten()
    stops.push(unlisten)
    if (inTauri) {
      // The stage may still be opening when the slider first moves.
      const ready = await listen<string>('overlay-ready', (key) => {
        if (key === id) resize()
      })
      if (!active) return ready()
      stops.push(ready, watch(() => draft[widget].size, resize))
    }
    started = true
    await api.overlayEdit(panel, id, overlayDraft(base, draft))
    if (!active && started) await api.overlayEdit(panel, id, null)
  }
  window.addEventListener('pagehide', close)
  openingPlacement = openingPlacement.then(start).catch((e) => {
    report('start placement')(e)
    if (active) {
      close()
      finish()
    }
  })
  return { widget, close, keydown }
}

// The account board and the widget use the same clock and the same six queues.
// Keep absolute timestamps so a delayed tick never accumulates drift.
export function workBoard(progress: Progress, names: GameNames, icons: boolean, now: number) {
  const chars = progress.characters
  const latest = latestAltering(chars, chars[0])
  const image = (kind: 'facility' | 'item', key: string) => (icons && key ? iconUrl(kind, key) : undefined)
  const board = facilities(latest?.altering ?? { queues: [] }, names, now)
  const rows: Facility[] = board.all.map((row) => ({
    name: facilityName(names, row.facility),
    image: image('facility', facilityIconName(names, row.facility)),
    capacity: row.capacity,
    displaySlots: latest ? row.displaySlots : 0,
    works: row.works.map((job) => ({
      name: job.name || String(job.item),
      image: image('item', job.icon),
      start: job.start,
      end: job.end,
    })),
  }))
  return { updated: latest?.updated, facilities: rows, elapsed: now, board, latest }
}

export function snapshot(config: WidgetConfig): WidgetConfig {
  return JSON.parse(JSON.stringify(config))
}

export function widgetDraft(saved: WidgetConfig) {
  const value = reactive(snapshot(saved))
  const raw = reactive<Partial<Record<Numeric, string>>>({})
  const errors = reactive<Partial<Record<Numeric, 'min' | 'max' | 'integer'>>>({})
  const fields = Object.keys(limits) as Numeric[]
  const count = computed(() => {
    let n = 0
    for (const key of Object.keys(value) as (keyof WidgetConfig)[]) {
      if (key === 'notice' || key === 'map' || key === 'rank' || key === 'workshop') {
        const a = value[key],
          b = saved[key]
        n += (['enabled', 'size', 'opacity'] as const).filter((k) => a[k] !== b[k]).length
      } else if (key === 'markers')
        n += ['party', 'chests', 'orbs'].filter((k) => value.markers.includes(k) !== saved.markers.includes(k)).length
      else if (value[key] !== saved[key] || raw[key as Numeric] !== undefined) n++
    }
    return n
  })
  function release(key: Numeric) {
    delete raw[key]
    delete errors[key]
  }
  function available(key: Numeric) {
    const tab = limits[key][2]
    return value[tab].enabled && (tab !== 'workshop' || value.compact)
  }
  function input(key: Numeric, next: string, validate = false) {
    if (!available(key)) return
    const [min, max] = limits[key]
    const issue = !/^\d+$/.test(next) ? 'integer' : +next < min ? 'min' : +next > max ? 'max' : undefined
    if (!issue) {
      value[key] = Number(next)
      release(key)
    } else {
      raw[key] = next
      if (validate || errors[key]) errors[key] = issue
    }
  }
  function check(key: Numeric) {
    if (!available(key)) release(key)
    else if (raw[key] !== undefined) input(key, raw[key]!, true)
  }
  function validate() {
    fields.forEach(check)
    return fields.find((k) => errors[k])
  }
  return { value, raw, errors, count, input, check, validate }
}
export type WidgetDraft = ReturnType<typeof widgetDraft>

export function widgetText(locale: Lang) {
  const t = (zh: string, en: string, ja: string) => ({ 'zh-TW': zh, en, ja })[locale]
  const l = TABLES[locale]
  return {
    notice: l['common.notifications'],
    rank: l['settings.overlay.meter'],
    workshop: l['common.processing'],
    map: l['settings.overlay.minimap'],
    general: settingsText(locale).general,
    enabled: t('啟用', 'Enable', '有効にする'),
    position: t('位置', 'Position', '位置'),
    size: t('大小', 'Size', 'サイズ'),
    opacity: t('背景不透明度', 'Background opacity', '背景の不透明度'),
    cancel: t('取消並返回', 'Cancel and return', 'キャンセルして戻る'),
    fit: t('已縮小預覽', 'Scaled to fit', '縮小表示中'),
    seconds: l['settings.overlay.noticeDuration'],
    hint: t('設為 0 就保留到手動關閉。', 'Set to 0 to keep until dismissed.', '0 で手動で閉じるまで表示します。'),
    rows: l['settings.overlay.meterRows'],
    rowUnit: t('列', 'rows', '行'),
    perRow: l['settings.overlay.alteringPerRow'],
    gap: l['settings.overlay.alteringGap'],
    itemUnit: t('件', 'items', '件'),
    radius: l['settings.overlay.minimapRange'],
    combatOnly: t('只在戰鬥中顯示', 'Show only during combat', '戦闘中のみ表示'),
    markers: t('地圖標記', 'Map markers', 'マップマーカー'),
    party: t('隊友', 'Party', '仲間'),
    chests: t('寶箱', 'Chests', '宝箱'),
    orbs: t('小珠子', 'Orbs', '小さな玉'),
    hideInBackground: t('遊戲背景執行時隱藏', 'Hide when the game is in the background', 'ゲームがバックグラウンドのときに非表示'),
    fps: t('浮窗更新率', 'Overlay refresh rate', 'オーバーレイ更新頻度'),
  }
}

export function rankActors(fight: Ranking | undefined, names: ReturnType<typeof useNamesStore>) {
  if (!fight) return []
  const palette = theme()
  const colors = actorColors(fight.actors, (actor) => actor.mine, palette)
  return fight.rows.map((row) => {
    const actor = fight.actors[row.actor]!
    return {
      id: actor.id,
      name: row.name || '?',
      damage: row.total,
      pet: actor.kind === 'pet',
      mine: actor.mine,
      color: colors.get(actor.id) ?? palette.other,
      job: row.job == null ? '?' : names.names.jobs[row.job] || '?',
      image: names.jobIcon(row),
    }
  })
}

// One stream per native stage. Keep the most recent observations across
// foreground changes and use the host clock carried by each work item.
export function useStageData(
  names: ReturnType<typeof useNamesStore>,
  active: Ref<Widget[]>,
  noticeSeconds: Ref<number>,
) {
  const progress = shallowRef<Progress>({ characters: [] })
  const ranking = shallowRef<Ranking>()
  const actors = computed(() => rankActors(ranking.value, names))
  const map = shallowRef<MapView>()
  const notices = shallowRef<WidgetData['notices']>([])
  const now = ref(Date.now() / 1000)
  const stops: Array<() => void> = []
  let closed = false
  let revision = 0
  function receive(value: Progress) {
    revision++
    progress.value = value
  }
  // Only this queue owns live notices. Both the ordinary panel and the
  // placement preview refer to the same entries, even for repeated text.
  let sequence = 0
  const expires = new Map<number, number>()
  function dismiss(key: number) {
    clearTimeout(expires.get(key))
    expires.delete(key)
    notices.value = notices.value.filter((n) => n.key !== key)
  }
  let idle = 0
  watch(
    () => notices.value.length,
    (count) => {
      clearTimeout(idle)
      if (!count) idle = window.setTimeout(() => void api.overlayIdle(), 800)
    },
  )
  function notify(value: Notification | null) {
    if (!value || !active.value.includes('notice')) return
    const kind =
      value.kind === 'barter'
        ? 'shop'
        : value.kind.startsWith('altering')
          ? 'hammer'
          : value.kind === 'quest'
            ? 'list'
            : 'tasks'
    const key = ++sequence
    if (notices.value.length === 5) dismiss(notices.value[0]!.key!)
    notices.value = [...notices.value, { key, title: value.title, detail: value.body, kind }]
    const seconds = noticeSeconds.value
    if (seconds > 0)
      expires.set(
        key,
        window.setTimeout(() => dismiss(key), seconds * 1000),
      )
  }
  let ready = false
  const events = {
    notice: (value: Notification) => notify(value),
    meter: (value: Ranking) => {
      ranking.value = value
    },
    minimap: (value: MapView) => {
      map.value = value
    },
    altering: receive,
  }
  async function take(widget: Widget) {
    const panel = panels.find((p) => widgetNames[p] === widget)!
    const pending = await api.overlayTake(panel)
    if (closed || !active.value.includes(widget)) return
    for (const entry of pending) events[panel](JSON.parse(entry))
  }
  onMounted(async () => {
    const listeners = await Promise.all([
      listen<Progress>('progress', events.altering),
      listen<Ranking>('ranking', events.meter),
      listen<MapView>('minimap', events.minimap),
      listen<Notification>('notify', events.notice),
    ])
    if (closed) listeners.forEach((stop) => stop())
    else {
      stops.push(...listeners)
      ready = true
      for (const widget of active.value) void take(widget).catch(report('widget pending'))
    }
  })
  onUnmounted(() => {
    closed = true
    clearTimeout(idle)
    expires.forEach((timer) => clearTimeout(timer))
    stops.forEach((stop) => stop())
  })
  const clock = useIntervalFn(
    () => {
      now.value = Date.now() / 1000
    },
    1000,
    { immediate: false },
  )
  watch(
    active,
    (widgets, previous) => {
      if (ready)
        for (const widget of widgets) {
          if (!previous?.includes(widget)) void take(widget).catch(report('widget pending'))
        }
      if (!widgets.includes('notice')) for (const n of notices.value) dismiss(n.key!)
      if (!widgets.includes('workshop')) return clock.pause()
      if (previous?.includes('workshop')) return
      now.value = Date.now() / 1000
      clock.resume()
      const request = ++revision
      void api
        .progress()
        .then((value) => {
          if (request === revision && !closed) receive(value)
        })
        .catch(report('widget progress'))
    },
    { immediate: true },
  )
  const data = computed<WidgetData>(() => {
    const me = map.value?.me
    const fight = ranking.value
    const marks: WidgetData['map']['marks'] = []
    if (me && map.value) {
      for (const mate of map.value.party)
        marks.push({ kind: 'party', name: mate.name, x: mate.at.x - me.x, y: mate.at.y - me.y })
      for (const prop of map.value.props)
        marks.push({ kind: prop.kind === 'chest' ? 'chests' : 'orbs', x: prop.x - me.x, y: prop.y - me.y })
    }
    return {
      facilities: active.value.includes('workshop')
        ? workBoard(progress.value, names.names, names.iconsReady, now.value).facilities
        : [],
      actors: actors.value,
      duration: dur(fight?.duration ?? 0),
      dps: rate(fight?.dps ?? 0),
      notices: notices.value,
      map: { located: !!me, heading: me?.heading == null ? null : (me.heading * 180) / Math.PI, marks },
    }
  })
  return { data, now, dismiss }
}
