<script setup lang="ts">
import ChoiceSelect from './ChoiceSelect.vue'
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { createReusableTemplate, useEventListener, useResizeObserver, useWindowSize } from '@vueuse/core'
import {
  DrawerRoot,
  DrawerTrigger,
  DrawerPortal,
  DrawerOverlay,
  DrawerContent,
  DrawerTitle,
  DrawerDescription,
  DrawerClose,
  ScrollAreaViewport,
  Toggle,
  ToolbarRoot,
  ToolbarButton,
  PopoverRoot,
  PopoverTrigger,
  PopoverPortal,
  PopoverContent,
  ToastViewport,
  useToastManager,
} from 'reka-ui'
import AppToast, { trimToasts } from './AppToast.vue'
import ScrollPane from './ScrollPane.vue'
import UiIcon, { type UiIconName } from './UiIcon.vue'
import { LANGS, TABLES, text, type Lang } from '@/lib/localeText'
import type { ViewerIssue } from '@/lib/backend'
import { decimal } from '@/lib/format'
import { isMobileDevice } from '@/lib/mobile'
import { BREAKPOINTS, effective, zoomLimit, ZOOM_STEPS } from '@/lib/zoom'

type Notice = { icon: UiIconName; title: string; time: string }
type Usage = { cpu: number; ram: number }
const props = defineProps<{
  pages: readonly { name: string; icon: UiIconName; title: string; tool: boolean; action?: () => void }[]
  status: {
    capture?: string
    live?: boolean
    account: string
    source: string
    average: number
    peak: number
    app: Usage
    ui: Usage
  }
  notices: readonly (Notice & { body: string; unread: boolean })[]
  upcoming: readonly Notice[]
  updateReminder: { version: string; showToast: boolean } | null
  updateDisabled: boolean
  connectionToast?: ViewerIssue | null
  unread: number
  dark: boolean
  locale: Lang
  percent: number
  sidebar?: string
  canLink?: boolean
}>()
const emit = defineEmits<{
  language: [lang: Lang]
  toggleTheme: []
  zoom: [value: number]
  openNotices: []
  read: []
  settings: [tab: 'notify' | 'about']
  dismissUpdate: []
  dismissConnection: []
  reauthenticate: []
  requestUpdate: [event: MouseEvent]
  link: []
  sidebar: [value: string]
}>()
const labels = computed(() => TABLES[props.locale])
const updateTitle = computed(() =>
  props.updateReminder ? text(props.locale, 'settings.update.available', { v: props.updateReminder.version }) : undefined,
)
const captureLabel = computed(() => props.status.capture ?? labels.value['status.capturing'])
const copy = computed(
  () =>
    ({
      'zh-TW': {
        navigation: '導覽',
        theme: '主題',
        warm: '暖白',
        dark: '深色',
        status: '擷取狀態',
        source: '來源',
        app: '主程式',
        ui: '介面',
        usage: '資源用量',
        markRead: '全部已讀',
        latency: '接收到解碼完成',
      },
      en: {
        navigation: 'Navigation',
        theme: 'Theme',
        warm: 'Warm white',
        dark: 'Dark',
        status: 'Capture status',
        source: 'Source',
        app: 'App',
        ui: 'UI',
        usage: 'Resource use',
        markRead: 'Mark all as read',
        latency: 'Receive to decode',
      },
      ja: {
        navigation: 'ナビゲーション',
        theme: 'テーマ',
        warm: '暖白',
        dark: 'ダーク',
        status: 'キャプチャ状態',
        source: 'ソース',
        app: '本体',
        ui: 'UI',
        usage: 'リソース',
        markRead: 'すべて既読にする',
        latency: '受信からデコード完了まで',
      },
    })[props.locale],
)
const popover = 'ui-popup z-60 text-sm max-h-[var(--reka-popover-content-available-height)]'
const { width, height } = useWindowSize()
// Page zoom changes the layout breakpoints, but not which way the phone is held.
const phoneLandscape = computed(() => isMobileDevice() && effective(width.value, height.value, 100).short)
const statusIconSize = 14
const wanted = ref(props.percent)
watch(
  () => props.percent,
  (value) => {
    wanted.value = value
  },
)
const limit = computed(() => zoomLimit(width.value))
const zoom = computed(() => Math.min(wanted.value, limit.value))
const size = computed(() => effective(width.value, height.value, zoom.value))
const phone = computed(() => size.value.short || size.value.w < BREAKPOINTS.sm)
const wide = computed(() => !phone.value && size.value.w >= BREAKPOINTS.lg)
const full = ref(false)
const hidden = ref(false)
const open = ref(false)
watch(
  () => props.sidebar,
  (mode) => {
    if (mode) {
      hidden.value = mode === 'hidden'
      full.value = mode === 'full'
    }
  },
  { immediate: true },
)
// Only close on a press that began on the uncovered backdrop. A Select tap opens
// on pointerup and its compatibility click can land here. Let it reach the document
// so Reka can dismiss the top layer on an actual outside tap.
const languageOpen = ref(false)
let backdropPress = false
function dismissBackdrop() {
  if (backdropPress) open.value = false
  backdropPress = false
}
const names = computed(() => phone.value || (wide.value ? full.value : open.value))
const over = computed(() => !phone.value && !wide.value && open.value)
const menu = ref<HTMLButtonElement>()
watch([phone, wide], () => {
  open.value = false
  languageOpen.value = false
})
watch(wanted, (value) => {
  if (value !== props.percent) emit('zoom', value)
})
function step(by: number) {
  wanted.value = ZOOM_STEPS[ZOOM_STEPS.indexOf(zoom.value) + by] ?? zoom.value
}
function toggle() {
  if (wide.value) full.value = hidden.value || !full.value
  else open.value = !open.value
  hidden.value = false
  if (wide.value) emit('sidebar', full.value ? 'full' : 'icon')
}
function hideSidebar() {
  hidden.value = true
  emit('sidebar', 'hidden')
}
function dismiss() {
  open.value = false
  menu.value?.focus({ preventScroll: true })
}
useEventListener(window, 'keydown', (event) => {
  if (
    over.value &&
    event.key === 'Escape' &&
    !event.defaultPrevented &&
    !document.querySelector('[data-dismissable-layer]')
  )
    dismiss()
})
const [DefineLinks, Links] = createReusableTemplate<{ tools: boolean }>()
const [DefineZoom, ZoomButtons] = createReusableTemplate()
const [DefineRail, Rail] = createReusableTemplate()

const [DefineMark, Mark] = createReusableTemplate()
// Past and upcoming notices have different heights, and their text can wrap.
const noticeBody = ref<HTMLElement>()
const noticeHeight = ref<string>()
function sizeNotices() {
  const body = noticeBody.value
  const tenth = body?.querySelectorAll('li')[9]
  noticeHeight.value =
    body && tenth ? tenth.getBoundingClientRect().bottom - body.getBoundingClientRect().top + 'px' : undefined
}
useResizeObserver(noticeBody, sizeNotices)
watch([() => props.notices, () => props.upcoming, updateTitle], sizeNotices, { flush: 'post' })
const bellOpen = ref(false)
watch(bellOpen, (open) => {
  if (open) emit('openNotices')
})
function navigate(action?: () => void) {
  open.value = false
  action?.()
}
function openLink() {
  open.value = false
  emit('link')
}
function settings(tab: 'notify' | 'about') {
  bellOpen.value = false
  emit('settings', tab)
}
const badge = computed(() => (props.unread > 99 ? '99+' : String(props.unread)))
const usage = computed(() => {
  const { app, ui } = props.status
  return {
    app: { title: copy.value.app, ...app },
    ui: { title: copy.value.ui, ...ui },
    total: { title: labels.value['items.total'], cpu: app.cpu + ui.cpu, ram: app.ram + ui.ram },
  }
})
const { toasts, add, close } = useToastManager()
function notify(title: string) {
  add({ title })
}
defineExpose({ notify })
watch(toasts, (items) => trimToasts(items, close, 3))
</script>

<template>
  <DefineMark>
    <svg class="mark" aria-hidden="true" viewBox="0 0 36 32" :data-expanded="phone ? open : names">
      <path fill="#fdc700" d="M0 27L10 4L16 4L19 15L15 23L12 13L6 27Z" />
      <path fill="#fff085" d="M16 27L26 4L31 4L36 27L30 27L27 14L22 27Z" />
    </svg>
  </DefineMark>
  <DefineZoom>
    <ToolbarRoot loop orientation="horizontal" :aria-label="labels['zoom.label']" class="flex gap-1 items-center">
      <ToolbarButton
        class="size-9 ctl-action"
        :disabled="zoom === ZOOM_STEPS[0]"
        :aria-label="labels['zoom.out']"
        @click="step(-1)"
      >
        <UiIcon name="minus" :size="20" />
      </ToolbarButton>
      <ToolbarButton
        class="h-9 ctl-focus flex-1 text-chip rounded-lg hover:bg-hover cursor-pointer"
        :title="text(locale, 'zoom.titleReset', { n: zoom })"
        @click="wanted = 100"
        >{{ zoom }}%</ToolbarButton
      >
      <ToolbarButton
        class="size-9 ctl-action"
        :disabled="zoom === limit"
        :aria-label="labels['zoom.in']"
        @click="step(1)"
      >
        <UiIcon name="plus" :size="20" />
      </ToolbarButton>
    </ToolbarRoot>
  </DefineZoom>
  <DefineLinks v-slot="{ tools }">
    <component
      v-for="item in pages.filter((p) => p.tool === tools)"
      :key="item.name"
      :is="item.action ? 'button' : RouterLink"
      :data-testid="item.action ? 'open-' + item.name : undefined"
      :to="item.action ? undefined : { name: item.name }"
      draggable="false"
      class="rail-button"
      :title="item.title"
      :aria-label="item.title"
      :aria-description="item.name === 'settings' ? updateTitle : undefined"
      @click="navigate(item.action)"
    >
      <UiIcon :name="item.icon" :size="20" /><span v-if="names" class="truncate">{{ item.title }}</span>
      <span
        v-if="item.name === 'settings' && updateReminder"
        data-testid="update-dot"
        class="absolute left-6 top-1 ml-0! size-2 rounded-full bg-[var(--colors-primary)] ring-2 ring-panel pointer-events-none"
        aria-hidden="true"
      />
    </component>
  </DefineLinks>

  <DefineRail>
    <div class="flex shrink-0 items-center gap-1 p-0.5">
      <template v-if="phone">
        <DrawerClose class="rail-button flex-1" :aria-label="labels['nav.collapseMenu']">
          <span /><strong class="text-base tracking-wide">MMK</strong>
        </DrawerClose>
        <DrawerClose
          class="ctl-focus size-9 grid place-items-center hover:bg-hover rounded-lg"
          :aria-label="labels['common.close']"
        >
          <UiIcon name="close" :size="20" />
        </DrawerClose>
      </template>
      <button
        v-else
        ref="menu"
        data-testid="menu"
        class="rail-button w-full"
        :aria-expanded="names"
        :aria-label="names ? labels['nav.collapseMenu'] : labels['nav.menu']"
        @click="toggle"
      >
        <Mark /><strong v-if="names" class="text-base tracking-wide">MMK</strong>
      </button>
    </div>
    <ScrollPane rail class="flex-1 min-h-0">
      <ScrollAreaViewport as-child class="ui-viewport">
        <div class="flex flex-col min-h-full">
          <div class="flex flex-col gap-0.5 px-0.5 py-1.5">
            <Links :tools="false" />
          </div>
          <div class="flex flex-col gap-0.5 px-0.5 py-1.5 border-t border-line mt-auto">
            <ZoomButtons v-if="names" />
            <PopoverRoot v-else>
              <PopoverTrigger
                class="rail-button"
                :aria-label="labels['zoom.label']"
                :title="text(locale, 'zoom.title', { n: zoom })"
              >
                <UiIcon name="zoom" :size="20" />
              </PopoverTrigger>
              <PopoverPortal
                ><PopoverContent side="right" align="end" :side-offset="8" :class="popover" class="p-1 w-44"
                  ><ZoomButtons /></PopoverContent
              ></PopoverPortal>
            </PopoverRoot>
            <Toggle
              data-testid="theme"
              class="rail-button"
              :model-value="dark"
              :aria-label="copy.theme + ' · ' + copy.dark"
              :title="dark ? copy.warm : copy.dark"
              @mousedown.prevent
              @update:model-value="emit('toggleTheme')"
            >
              <UiIcon name="theme" :size="20" />
              <template v-if="names"
                ><span>{{ copy.theme }}</span
                ><span class="mr-2 text-xs text-muted">{{ dark ? copy.dark : copy.warm }}</span></template
              >
            </Toggle>
            <ChoiceSelect
              v-model:open="languageOpen"
              :model-value="locale"
              menu-class="z-60 min-w-44"
              :choices="LANGS"
              :aria-label="labels['settings.general.language']"
              :title="labels['settings.general.language']"
              @update:model-value="(value) => value && emit('language', value)"
            >
              <template #trigger="{ text }">
                <button type="button" class="rail-button" :class="{ 'ring-1 ring-inset ring-line-strong': names }">
                  <UiIcon name="globe" :size="20" />
                  <template v-if="names"
                    ><span class="truncate">{{ text }}</span
                    ><UiIcon name="chevron" class="mr-2"
                  /></template>
                </button>
              </template>
            </ChoiceSelect>
            <button
              v-if="canLink"
              class="rail-button"
              :aria-label="labels['common.openPhone']"
              :title="labels['common.openPhone']"
              data-testid="qr-sidebar"
              @click="openLink"
            >
              <UiIcon name="qr" :size="20" /><span v-if="names">{{ labels['common.openPhone'] }}</span>
            </button>
            <Links :tools="true" />
            <button
              v-if="wide"
              class="rail-button"
              :aria-label="labels['nav.hideSidebar']"
              :title="labels['nav.hideSidebarHint']"
              @click="hideSidebar"
            >
              <UiIcon name="hide" :size="20" /><span v-if="names">{{ labels['nav.hideSidebar'] }}</span>
            </button>
          </div>
        </div>
      </ScrollAreaViewport>
    </ScrollPane>
  </DefineRail>
  <DrawerRoot
    swipe-direction="left"
    :open="phone && open"
    @update:open="
      (value) => {
        if (phone) open = value
      }
    "
  >
    <div data-testid="product-frame" class="flex h-dvh overflow-hidden">
      <Transition name="sidebar" :css="!phone">
        <nav
          v-if="!phone && !hidden"
          :aria-label="labels['nav.pages']"
          class="sidebar relative flex-none z-30"
          :class="wide && names ? 'w-52' : 'w-10'"
        >
          <div v-if="over" class="fixed inset-0" @pointerdown.prevent.stop @click.prevent.stop="dismiss" />
          <div class="rail absolute inset-y-0 left-0 overflow-hidden" :class="over ? 'w-52' : 'w-full'"><Rail /></div>
        </nav>
      </Transition>
      <DrawerPortal v-if="phone">
        <DrawerOverlay
          class="fixed inset-0 z-40 bg-black/55"
          @pointerdown.capture="backdropPress = !languageOpen"
          @pointercancel="backdropPress = false"
          @click.prevent="dismissBackdrop"
        />
        <DrawerContent
          data-testid="drawer"
          class="rail drawer fixed inset-y-0 left-0 z-50 max-w-[85vw] outline-none"
          @pointer-down-outside.prevent
        >
          <DrawerTitle class="sr-only">{{ copy.navigation }}</DrawerTitle>
          <DrawerDescription class="sr-only">{{ labels['nav.switchPages'] }}</DrawerDescription>
          <Rail />
        </DrawerContent>
      </DrawerPortal>
      <div
        class="frame-column flex flex-col flex-1 min-w-0"
        :class="{ 'phone-landscape': phoneLandscape }"
        :style="{ '--status-icon': `${statusIconSize / 16}rem` }"
      >
        <header
          class="frame-insets flex items-center gap-2 flex-none bg-panel border-b border-line px-2.5 py-1.75 max-sm:gap-1"
          :class="{ phone: phone }"
        >
          <DrawerTrigger
            v-if="phone"
            data-testid="menu"
            class="ctl-focus ctl-icon shrink-0"
            :aria-label="labels['nav.menu']"
          >
            <Teleport to="body"
              ><div class="phone-logo" :class="open ? 'z-51' : 'z-5'"><Mark /></div
            ></Teleport>
          </DrawerTrigger>
          <button
            v-else-if="hidden"
            class="ctl-focus ctl-icon grid place-items-center"
            data-testid="menu"
            :aria-label="labels['nav.menu']"
            @click="toggle"
          >
            <Mark />
          </button>
          <div class="flex items-center gap-2 flex-1 min-w-0"><slot name="header" /></div>
          <PopoverRoot v-model:open="bellOpen">
            <PopoverTrigger
              data-testid="bell"
              class="ctl-focus ctl-icon relative shrink-0 grid place-items-center cursor-pointer rounded-lg hover:bg-hover data-[state=open]:bg-raised"
              :data-unread="!!unread"
              :aria-label="unread ? text(locale, 'notify.unreadTitle', { n: unread }) : labels['common.notifications']"
            >
              <UiIcon name="bell" :size="20" />
              <span
                v-if="unread"
                aria-hidden="true"
                class="absolute top-0 right-0 min-w-4 px-1 rounded-full bg-[var(--colors-primary)] text-on-accent text-xs font-bold"
                >{{ badge }}</span
              >
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent
                data-testid="notice-list"
                align="end"
                :side-offset="6"
                :collision-padding="8"
                :class="popover"
                class="w-96 flex flex-col overflow-hidden!"
                :aria-label="labels['common.notifications']"
              >
                <div class="flex shrink-0 items-center flex-wrap gap-2 px-3 py-2 border-b border-line">
                  <strong class="mr-auto">{{ labels['common.notifications'] }}</strong>
                  <button type="button" class="ctl-button ctl-compact" :disabled="!unread" @click="emit('read')">
                    {{ copy.markRead }}
                  </button>
                  <button class="ctl-button ctl-compact" @click="settings('notify')">
                    {{ labels['notify.settings'] }}
                  </button>
                </div>
                <div class="ui-scroll" :style="{ maxHeight: noticeHeight }">
                  <div ref="noticeBody">
                    <ul v-if="updateReminder" class="sticky top-0 z-1 bg-panel border-b border-line">
                      <li data-testid="update-notice" class="flex items-center gap-2 px-3 py-2">
                        <UiIcon name="bell" :size="18" class="text-accent" />
                        <strong class="min-w-0 flex-1 wrap-anywhere">{{ updateTitle }}</strong>
                        <button type="button" class="ctl-button ctl-compact" @click="settings('about')">
                          {{ labels['common.about'] }}
                        </button>
                      </li>
                    </ul>
                    <p v-else-if="!notices.length && !upcoming.length" class="p-6 text-center text-muted">
                      {{ labels['notify.empty'] }}
                    </p>
                    <ul class="divide-y divide-line">
                      <li
                        v-for="(notice, i) in notices"
                        :key="i"
                        class="flex items-start gap-2 px-3 py-2"
                        :class="{ 'bg-raised/40': notice.unread }"
                      >
                        <UiIcon :name="notice.icon" :size="18" :class="notice.unread ? 'text-accent' : 'text-chip'" />
                        <div class="min-w-0 flex-1 wrap-anywhere">
                          <strong>{{ notice.title }}</strong>
                          <div class="text-xs text-muted">{{ notice.body }}</div>
                        </div>
                        <time class="text-muted text-xs shrink-0">{{ notice.time }}</time>
                      </li>
                    </ul>
                    <template v-if="upcoming.length">
                      <h4 class="px-3 pt-3 pb-1 text-xs font-semibold text-muted">
                        {{ labels['notify.upcomingNotifications'] }}
                      </h4>
                      <ul data-testid="upcoming" class="pb-2">
                        <li
                          v-for="(notice, i) in upcoming"
                          :key="i"
                          class="grid grid-cols-[1.125rem_5rem_minmax(0,1fr)] items-center gap-2 px-3 py-1 text-xs"
                        >
                          <UiIcon :name="notice.icon" :size="16" />
                          <time class="tabular-nums">{{ notice.time }}</time>
                          <span class="wrap-anywhere">{{ notice.title }}</span>
                        </li>
                      </ul>
                    </template>
                  </div>
                </div>
              </PopoverContent>
            </PopoverPortal>
          </PopoverRoot>
        </header>
        <div class="frame-insets flex-1 min-h-0 overflow-auto"><slot :notify="notify" :phone="phone" /></div>
        <PopoverRoot>
          <PopoverTrigger
            data-testid="status"
            class="ui-status flex items-center whitespace-nowrap cursor-pointer border-t"
            :aria-label="labels['status.barTitle']"
          >
            <span class="size-2 rounded-full" :class="status.live === false ? 'bg-muted' : 'bg-good'" />{{
              captureLabel
            }}
            <span class="flex items-center gap-1 min-w-0"
              ><UiIcon name="person" :size="statusIconSize" /><span class="truncate">{{ status.account }}</span></span
            >
            <span v-if="!phone && status.live !== false"
              >{{ labels['status.captureLatency'] }} {{ decimal(status.average) }} / {{ decimal(status.peak) }} ms</span
            >
            <span class="ml-auto">CPU {{ usage.total.cpu.toFixed(1) }}%</span><span>RAM {{ usage.total.ram }} MB</span>
            <UiIcon name="chevron" :size="statusIconSize" />
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent
              side="top"
              align="start"
              :side-offset="6"
              :collision-padding="8"
              :class="popover"
              class="w-88"
              :aria-label="copy.status"
            >
              <div class="flex justify-between px-3 py-2 border-b border-line">
                <strong>{{ copy.status }}</strong>{{ captureLabel }}
              </div>
              <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 p-3">
                <dt class="text-muted">{{ labels['status.account'] }}</dt>
                <dd>{{ status.account }}</dd>
                <dt class="text-muted">{{ copy.source }}</dt>
                <dd>{{ status.source }}</dd>
              </dl>
              <table v-if="status.live !== false" class="w-full text-xs tabular-nums">
                <thead>
                  <tr>
                    <th>{{ labels['status.captureLatency'] }}</th>
                    <th>{{ labels['common.avg'] }}</th>
                    <th>{{ labels['common.max'] }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th>{{ copy.latency }}</th>
                    <td>{{ decimal(status.average) }} ms</td>
                    <td>{{ decimal(status.peak) }} ms</td>
                  </tr>
                </tbody>
              </table>
              <table class="w-full text-xs tabular-nums">
                <thead>
                  <tr>
                    <th>{{ copy.usage }}</th>
                    <th>CPU</th>
                    <th>RAM</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in usage" :key="row.title">
                    <th>{{ row.title }}</th>
                    <td>{{ row.cpu.toFixed(1) }}%</td>
                    <td>{{ row.ram }} MB</td>
                  </tr>
                </tbody>
              </table>
            </PopoverContent>
          </PopoverPortal>
        </PopoverRoot>
      </div>
    </div>
  </DrawerRoot>
  <AppToast v-for="toast in toasts" :key="toast.id" :toast="toast" :locale="locale" data-testid="toast" />
  <AppToast
    v-if="updateReminder?.showToast"
    :key="updateReminder.version"
    :locale="locale"
    :duration="0"
    :title="updateTitle"
    data-testid="update-toast"
    @dismiss="emit('dismissUpdate')"
  >
    <template #action>
      <button type="button" class="ctl-primary ctl-compact" :disabled="updateDisabled" @click="emit('requestUpdate', $event)">
        {{ labels['settings.update.title'] }}
      </button>
    </template>
  </AppToast>
  <AppToast
    v-if="connectionToast"
    :key="connectionToast"
    :locale="locale"
    :duration="0"
    :title="connectionToast === 'auth' ? labels['viewer.authRequired'] : labels['viewer.connectionChanged']"
    data-testid="connection-toast"
    @dismiss="emit('dismissConnection')"
  >
    <template #action>
      <button type="button" class="ctl-primary ctl-compact" data-testid="reauthenticate" @click="emit('reauthenticate')">
        {{ labels['viewer.reauthenticate'] }}
      </button>
    </template>
  </AppToast>
  <ToastViewport class="fixed bottom-10 right-3 z-30 flex flex-col gap-2 w-80 max-w-[90vw]" />
</template>
<style scoped>
.rail {
  @apply flex flex-col bg-panel;
}
.rail::after {
  content: '';
  @apply absolute inset-y-0 right-0 w-px pointer-events-none bg-line-strong;
}
.rail-button {
  @apply relative grid h-9 shrink-0 items-center text-left cursor-pointer rounded-lg text-chip whitespace-nowrap hover:bg-hover focus-visible:(outline-2 -outline-offset-2 outline-[var(--colors-focus)]);
  grid-template-columns: 2.25rem minmax(0, 1fr) auto;
}
.rail-button > :first-child {
  justify-self: center;
}
.rail-button > :nth-child(2) {
  margin-left: 0.25rem;
}
.rail-button[aria-current='page'] {
  @apply bg-[var(--colors-selected)] text-[var(--colors-selected-text)] font-semibold;
}
.rail-button[aria-current='page']::before {
  content: '';
  @apply absolute left-0 h-5 w-0.75 rounded-r bg-accent;
}
.drawer {
  width: calc(13rem + env(safe-area-inset-left));
  padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom) env(safe-area-inset-left);
  touch-action: pan-y;
  transform: translateX(var(--drawer-swipe-movement-x, 0px));
}
.phone,
.phone-logo,
.iphone-app .frame-insets {
  padding-left: calc(0.25rem + env(safe-area-inset-left));
}
.frame-column {
  @apply [--status-x:2.5] [--status-gap:3.5] max-sm:[--status-x:1.75] max-sm:[--status-gap:2];
  --status-padding: calc(var(--spacing) * var(--status-x));
  --status-spacing: calc(var(--spacing) * var(--status-gap));
}
.ui-status {
  padding-inline: var(--status-padding);
  gap: var(--status-spacing);
}
.iphone-app .frame-insets {
  padding-right: var(--status-padding);
}
.phone-landscape .frame-insets {
  /* Align with the end of the RAM text, before the status chevron. */
  padding-right: calc(var(--status-padding) + var(--status-spacing) + var(--status-icon));
}
.phone,
.phone-logo {
  padding-top: calc(0.25rem + env(safe-area-inset-top));
  padding-bottom: 0.25rem;
}
.phone-logo {
  @apply fixed top-0 left-0 pointer-events-none grid place-items-center;
  grid-template-columns: 2rem;
  grid-template-rows: 2rem;
}
.mark {
  @apply w-6.5 overflow-visible;
}
.mark path:first-child {
  transform-origin: 10px 15.5px;
}
.mark path:last-child {
  transform-origin: 26px 15.5px;
}
[data-theme='warm'] .mark path {
  paint-order: stroke;
  stroke: var(--colors-accent);
  stroke-width: 2.35;
  stroke-linejoin: round;
}
.mark[data-expanded='false'] path:first-child {
  transform: translate(8px, -1.39px) scale(0.69, 1.08) rotate(90deg);
  d: path('M0 27L9.95 4L13.55 4L20 27L14 27L11.75 14.35L6 27Z');
  fill: var(--colors-accent);
}
.mark[data-expanded='false'] path:last-child {
  transform: translate(-8px, 2.39px) scale(0.69, 1.08) rotate(90deg);
  d: path('M16 27L22.45 4L26.05 4L36 27L30 27L24.25 14.35L22 27Z');
  fill: var(--colors-primary);
}
@media (prefers-reduced-motion: no-preference) {
  /* A wide sidebar moves the page. At medium widths only the rail expands over it. */
  .sidebar,
  .sidebar > .rail {
    @apply transition-[width] duration-200;
  }
  .sidebar-enter-from,
  .sidebar-leave-to {
    @apply w-0;
  }
  .mark path {
    transition:
      transform 0.29s cubic-bezier(0.22, 0.79, 0.26, 1),
      d 0.29s ease,
      fill 0.23s ease;
  }
}
th,
td {
  @apply text-right px-3 py-2 whitespace-nowrap;
}
th:first-child {
  @apply text-left font-medium whitespace-normal;
}
thead {
  @apply bg-raised text-chip;
}
</style>
