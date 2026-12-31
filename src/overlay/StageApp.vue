<script setup lang="ts">
// The page of the one window over the game (src-tauri/src/overlay.rs makes the window, as big as the game's drawing
// area): every panel the settings ask for, each where it was placed (StagePanel.vue). The window lets the mouse through
// but where this page says a panel takes it: all of a panel being placed, and what a pinned one marks with
// `data-overlay-hit`. Background visibility and combat rules are evaluated by showsNow.
import { computed, onMounted, onUnmounted, provide, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { api, listen, inTauri, type NativePlacement } from '@/lib/backend'
import { lang } from '@/lib/i18n'
import { report } from '@/lib/report'
import PlacementStage from '@/components/PlacementStage.vue'
import WidgetPanel from '@/components/WidgetPanel.vue'
import { widgetConfig, widgetNames, widgetText, useStageData, type Anchor } from '@/components/widgets'
import { useNamesStore } from '@/stores/names'
import type { OverlayConfig, StageView } from '@/types'
import StagePanel from './StagePanel.vue'
import { PANELS, STAGE, clipRect, frameOf, panelsToRender, showsNow, type Point } from './stage'

const names = useNamesStore()
const config = ref<OverlayConfig | null>(null)
const placement = shallowRef<NativePlacement>()
const editing = computed(() => placement.value && widgetNames[placement.value.widget])
const previewSize = ref<number>()
const preview = computed(() => {
  const edit = placement.value
  if (!edit) return
  const value = widgetConfig(edit.preview)
  if (previewSize.value !== undefined) value[widgetNames[edit.widget]].size = previewSize.value
  return value
})
const labels = computed(() => widgetText(lang.value))
const editor = useTemplateRef<InstanceType<typeof PlacementStage>>('editor')
function place(point: Anchor | Point, pin: boolean) {
  const edit = placement.value
  if (!edit || !('right' in point)) return
  const { x, y, refH, right, bottom } = point
  void api.overlayPlace(edit.widget, pin, x, y, refH, right, bottom, edit.id).catch(report('place widget'))
}
function cancel() {
  const edit = placement.value
  if (edit) void api.overlayEdit(edit.widget, edit.id, null).catch(report('cancel placement'))
}
provide(STAGE, { config })

const stageView = shallowRef<StageView>()
const heightPx = ref(0)
/** The drawing area: css pixels, and its height in pixels. */
const size = shallowRef({ w: 0, h: 0, px: 0 })
const resized = () =>
  (size.value = {
    w: window.innerWidth,
    h: window.innerHeight,
    px: heightPx.value || Math.round(window.innerHeight * devicePixelRatio),
  })
resized()
function onStage(s: StageView) {
  stageView.value = s
  heightPx.value = s.height
  resized()
}

const shown = computed(() => {
  const c = config.value
  const state = stageView.value
  return c && state ? PANELS.filter((p) => showsNow(c, p, state)) : []
})

const display = computed(() => config.value && widgetConfig(config.value))
const { data, now, dismiss } = useStageData(
  names,
  computed(() => {
    const active = new Set(shown.value.map(p => widgetNames[p.widget]))
    if (editing.value) active.add(editing.value)
    if (config.value?.noticeOn) active.add('notice')
    return [...active]
  }),
  computed(() => config.value?.noticeSecs ?? 0),
)

const rendered = computed(() => panelsToRender(shown.value, config.value, data.value.actors.length))

/** What takes the mouse, as last told to the app. */
const root = useTemplateRef<HTMLElement>('root')
let told = ''
let holding = false
let pending = 0
function hits() {
  pending = 0
  const rects: Array<[number, number, number, number]> = []
  const add = (e: Element) => {
    const r = clipRect(e.getBoundingClientRect(), size.value)
    if (r) rects.push(r)
  }
  for (const p of root.value?.querySelectorAll('[data-panel]') ?? []) {
    if (p.hasAttribute('data-pinned')) p.querySelectorAll('[data-overlay-hit]').forEach(add)
    else add(p)
  }
  const id = placement.value?.id
  const now = JSON.stringify([rects, holding, id])
  if (now !== told) {
    told = now
    void api.overlayHits(rects, holding, id)
  }
}
// Not an animation frame: a window the browser counts as hidden or covered may get none for a while.
const later = () => (pending ||= window.setTimeout(hits))
watch(size, later, { flush: 'post' })
function hold(on: boolean) {
  // During teardown the edit id has changed, but the previous handle is
  // still in the DOM. Never publish that handle as ordinary pinned content.
  if (holding === on) return
  holding = on
  hits()
}

let revision = 0
async function read() {
  const request = ++revision
  const [current, stage] = await Promise.all([api.getConfig(), api.overlayStage()])
  if (request !== revision) return
  // An old unpinned setting cannot authorize a handle outside this edit.
  if (inTauri) for (const p of PANELS) frameOf(current.overlay, p.widget).pinned = true
  // An Apply refreshes this snapshot even while the handle is moving.
  // Keep this edit's live size until the stage switches to another id.
  if (placement.value?.id !== stage.placement?.id) {
    holding = false
    previewSize.value = undefined
    const id = stage.placement?.id
    if (id && inTauri) {
      void import('@tauri-apps/api/event')
        .then(({ emitTo }) => emitTo('main', 'overlay-ready', id))
        .catch(report('placement ready'))
    }
  }
  placement.value = stage.placement
  config.value = current.overlay
  onStage(stage)
  later()
}

function interrupt() {
  holding = false
  void api.overlayHits([], false, placement.value?.id)
  cancel()
}
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape') cancel()
}

const stops: Array<() => void> = []
const changes = new MutationObserver(later)
onMounted(async () => {
  window.addEventListener('pagehide', interrupt)
  window.addEventListener('keydown', escape)
  stops.push(
    () => window.removeEventListener('pagehide', interrupt),
    () => window.removeEventListener('keydown', escape),
  )
  window.addEventListener('resize', resized)
  stops.push(() => window.removeEventListener('resize', resized))
  stops.push(
    await listen<{ id: string; key: string; shiftKey: boolean }>('overlay-key', (command) => {
      if (command.id === placement.value?.id) editor.value?.key(command.key, command.shiftKey)
    }),
  )
  stops.push(
    await listen<{ id: string; size: number }>('overlay-size', ({ id, size }) => {
      if (id === placement.value?.id && Number.isFinite(size) && size >= 10 && size <= 300) previewSize.value = size
    }),
  )
  stops.push(await listen('overlay', () => void read()))
  stops.push(await listen<StageView>('stage', onStage))
  stops.push(await listen('names', () => names.load()))
  stops.push(
    await listen('icons', () => {
      names.iconsReady = true
    }),
  )
  void names.load()
  void api.iconsReady().then((ready) => {
    if (ready) names.iconsReady = true
  })
  await read()
  if (root.value) changes.observe(root.value, { subtree: true, childList: true, attributes: true, characterData: true })
})
onUnmounted(() => {
  revision++
  interrupt()
  stops.forEach((s) => s())
  changes.disconnect()
  clearTimeout(pending)
})
</script>

<template>
  <div ref="root" data-stage fixed inset-0 overflow-hidden>
    <StagePanel
      v-for="p in rendered"
      v-show="placement?.widget !== p.widget"
      :key="p.widget"
      :widget="p.widget"
      :corner="p.corner"
      :size
      @resize="later"
    >
      <WidgetPanel v-if="display" :widget="widgetNames[p.widget]" :config="display" :data="data" :locale="lang" :now="now" pinned @dismiss="dismiss" />
    </StagePanel>
    <div
      v-if="placement && editing && preview"
      :key="placement.id"
      :data-panel="placement.widget"
      data-pinned
      class="absolute inset-0 pointer-events-none"
    >
      <PlacementStage
        ref="editor"
        :widget="editing"
        :locale="lang"
        :look="preview[editing]"
        :native-height="size.px"
        @hold="hold"
        @move="place($event, false)"
        @pin="place($event, true)"
        @cancel="cancel"
      >
        <template #header="{ fitted, gripNearTop }">
          <header
            data-overlay-hit
            :class="gripNearTop ? 'bottom-0' : 'top-0'"
            class="absolute pointer-events-auto left-1/2 -translate-x-1/2 z-1 flex gap-2 items-center bg-panel text-strong px-2 py-1 rounded-lg"
          >
            <span v-if="fitted" role="status" data-testid="fitted">{{ labels.fit }}</span>
            <button data-testid="cancel-placement" class="ctl-button ctl-standard" @click="cancel">
              {{ labels.cancel }}
            </button>
          </header>
        </template>
        <WidgetPanel :widget="editing" :config="preview" :data="data" :locale="lang" :now="now" @dismiss="dismiss" />
      </PlacementStage>
    </div>
  </div>
</template>
