<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { DialogRoot, DialogTrigger, ToastProvider, Toggle } from 'reka-ui'
import UiIcon from '@/components/UiIcon.vue'
import AppFrame from '@/components/AppFrame.vue'
import HistorySelection from '@/components/HistorySelection.vue'
import ReplayTransport from '@/components/ReplayTransport.vue'
import SettingsConnection from '@/components/SettingsConnection.vue'
import SettingsDialog from '@/components/SettingsDialog.vue'
import LinkDialog from '@/components/LinkDialog.vue'
import WidgetSettings from '@/components/WidgetSettings.vue'
import { hostSettings } from '@/components/settingsOperations'
import { viewerSettings } from '@/components/viewerSettings'
import { settingsText } from '@/components/settingsText'
import { tabs as widgetTabs, widgetConfig, applyWidgets, type WidgetTab, type WidgetConfig, type WidgetChange } from '@/components/widgets'
import type { Target, Tab } from '@/components/settingsDraft'
import Modal from '@/components/Modal.vue'
import { askAwake, wake } from '@/lib/awake'
import { asMsg, t, lang, setLangPref, host, type Lang } from '@/lib/i18n'
import { inTauri, api, readOnly, historyScope } from '@/lib/backend'
import { connect } from '@/lib/events'
import { KeyRejected } from '@/lib/scanLink'
import { useZoom } from '@/lib/zoom'
import { dark } from '@/lib/theme'
import { useSideNav, type NavMode } from '@/lib/sidenav'
import { when, dur } from '@/lib/format'
import { ago, upcomingAt, channelNames } from '@/lib/notify'
import { useBarterStore } from '@/stores/barter'
import { useAppStore } from '@/stores/app'
import { useNamesStore } from '@/stores/names'
import { usePrefsStore } from '@/stores/prefs'
import { useMeterStore } from '@/stores/meter'
import { useNotifyStore } from '@/stores/notify'
import { useUpdateStore } from '@/stores/update'
import { report, problems } from '@/lib/report'
import type { Config, Notification } from '@/types'

const app = useAppStore()
const account = useBarterStore()
const route = useRoute()
const router = useRouter()
const prefs = usePrefsStore()
const update = useUpdateStore()
const meter = useMeterStore()
const names = useNamesStore()
const notify = useNotifyStore()
const viewer = readOnly()
const { percent } = useZoom()
const { saved: sidebar } = useSideNav()
const scanning = ref(false)

// A saved snapshot alone cannot tell us what is current. Keep navigation and saved history available.
const waiting = computed(() => {
  const got = app.status.received
  switch (route.name) {
    case 'progress':
      return !got?.missions
    case 'quests':
      return !got?.quests
    case 'items':
      return !got?.inventory
    case 'altering':
      return !got?.altering
    default:
      return false
  }
})

const status = computed(() => {
  const s = app.status,
    u = s.usage
  const states = {
    idle: 'status.notStarted',
    live: 'status.capturing',
    waiting: 'status.waitingGame',
    error: 'status.error',
  } as const
  return {
    capture: s.state === 'error' && s.error ? host(s.error) : t(states[s.state]),
    live: s.state === 'live',
    account: (s.profile?.known && s.profile.name) || '—',
    source: s.source ? host(s.source) : '—',
    average: s.latencyAvgMs ?? 0,
    peak: s.latencyMaxMs ?? 0,
    app: { cpu: u?.appCpu ?? 0, ram: Math.round(u?.appMb ?? 0) },
    ui: { cpu: u?.webviewCpu ?? 0, ram: Math.round(u?.webviewMb ?? 0) },
  }
})
const icons = {
  altering: 'hammer',
  alteringAll: 'hammer',
  daily: 'tasks',
  weekly: 'tasks',
  quest: 'list',
  summonCircle: 'bell',
  barter: 'shop',
} as const
function notice(n: Notification) {
  const body =
    n.body +
    (n.quiet ? t('notify.quietSuffix') : '') +
    (n.failed.length ? ' ' + t('notify.notDeliveredTo', { channels: channelNames(n.failed) }) : '')
  return { icon: icons[n.kind], title: n.title, body, time: ago(n.at, notify.asOf) }
}
const notices = computed(() => notify.items.map(notice))
const upcoming = computed(() =>
  notify.upcoming.map((n) => {
    const label = (n.kind === 'altering' || n.kind === 'alteringAll' ? n.body : n.character) || t('common.accountWide')
    return { ...notice(n), title: n.title + t('common.sep') + label, time: upcomingAt(n.at, notify.asOf) }
  }),
)
const frame = ref<InstanceType<typeof AppFrame>>()
watch(
  () => notify.toasts.at(-1),
  (n) => {
    if (n) frame.value?.notify([n.title, n.body].filter(Boolean).join(' · '))
  },
  { flush: 'sync' },
)
watch(
  () => problems.value.at(-1),
  (problem) => {
    if (problem) frame.value?.notify(t('status.actionFailed', { message: host(problem.message) }))
  },
)
function language(value: Lang) {
  if (viewer) setLangPref(value)
  else void app.setLanguage(value).catch(report('language', { show: true }))
}

const selected = ref<number[]>([])
const settingsDialog = ref<InstanceType<typeof SettingsDialog>>()
const widgetDialog = ref<InstanceType<typeof WidgetSettings>>()
router.beforeEach(() => {
  if (link.value) link.value = false
  else if (target.value) settingsDialog.value?.requestClose()
  else if (widgets.value) widgetDialog.value?.requestClose()
  else return true
  return false
})
const rows = computed(() =>
  meter.history
    .slice()
    .reverse()
    .map((row) => ({ ...row, name: names.zoneName(row.zone) || '' })),
)
const scope = ref('')
watch(() => account.generation, () => { scope.value = ''; selected.value = [] }, {flush:'sync'})
watch(
  () => historyScope(meter.history),
  (next) => {
    if (!next || next === scope.value) return
    if (scope.value) meter.follow()
    scope.value = next
  },
  { immediate: true },
)
const viewing = computed(() => meter.viewingId ?? meter.current?.id ?? -1)
const heading = computed(() => {
  const row = rows.value.find((r) => r.id === viewing.value)
  return row
    ? [row.player, when(row.start), row.name, dur(row.duration)].filter(Boolean).join(' · ')
    : t('common.fightHistory')
})
function removed(ids: number[]) {
  meter.history = meter.history.filter((row) => !ids.includes(row.id))
  if (ids.includes(viewing.value)) meter.follow()
}

const local = hostSettings(app, prefs, update)
const remote = viewer ? viewerSettings(local) : undefined
const owner = remote ?? local
const caps = computed(
  () =>
    remote?.caps.value ?? {
      awake: false,
      manage: app.admin,
      capturing: app.status.state === 'live',
      push: 'unsupported' as const,
    },
)
const tabs = reactive<Record<Target, Tab>>({ local: 'system', viewer: 'system', host: 'system' })
const target = ref<Target>()
const link = ref(false)
const canLink = computed(
  () => !viewer && !!app.config?.webEnabled && owner.operations.recovery.local?.status !== 'unknown',
)
const widgetTab = ref<WidgetTab>(widgetTabs[0])
const widgets = shallowRef<{ base: Config; saved: WidgetConfig }>()
const applying = ref(false)
const opening = ref(false)
const askingAwake = computed({
  get: () => askAwake.value && !scanning.value && !target.value && !link.value && !widgets.value,
  set: (value: boolean) => (askAwake.value = value),
})
let trigger: HTMLElement | null = null
async function close() {
  if (applying.value) return
  target.value = undefined
  widgets.value = undefined
  link.value = false
  await nextTick()
  const back =
    trigger?.isConnected && trigger !== document.body
      ? trigger
      : document.querySelector<HTMLElement>('[data-testid=menu]')
  back?.focus({ preventScroll: true })
}
async function openDialog(kind: 'settings' | 'notify' | 'widgets' | 'link') {
  if (opening.value || widgets.value || target.value || link.value) return
  if (viewer && (kind === 'widgets' || kind === 'link')) return
  trigger = document.activeElement as HTMLElement | null
  opening.value = true
  try {
    await owner.refresh()
    if (kind === 'link' && canLink.value) {
      link.value = true
      return
    }
    if (kind === 'widgets' && !owner.operations.recovery.local && owner.operations.results?.local?.trusted !== false) {
      const base = await api.getConfig()
      widgets.value = { base, saved: reactive(widgetConfig(base.overlay)) }
      return
    }
    const initial = viewer ? (app.admin && owner.operations.recovery.host ? 'host' : 'viewer') : 'local'
    if (kind === 'notify') tabs[initial] = 'notify'
    target.value = initial
  } catch (error) {
    report('settings', { show: true })(error)
    if (error instanceof KeyRejected) scanning.value = true
  } finally {
    opening.value = false
  }
}
async function saveWidgets(change: WidgetChange) {
  const widget = widgets.value
  if (!widget || viewer || applying.value) return
  applying.value = true
  try {
    const reply = await applyWidgets(widget.base, change)
    if (reply.outcome === 'ok') {
      const base = await api.getConfig()
      app.config = base
      Object.assign(widget.saved, widgetConfig(base.overlay))
      widgets.value = { base, saved: widget.saved }
      return
    }
    if (reply.outcome === 'failed') {
      frame.value?.notify(settingsText(lang.value).failed)
      return
    }
  } catch (error) {
    report('widgets', { show: true })(error)
  } finally {
    applying.value = false
  }
  // The same settings receipt owns query and save-only recovery. Never apply the draft twice.
  widgets.value = undefined
  await openDialog('settings')
}

const pages = computed(
  () =>
    [
      { name: 'meter', icon: 'meter', title: t('nav.damageMeter'), tool: false },
      { name: 'analysis', icon: 'analysis', title: t('nav.combatAnalysis'), tool: false },
      { name: 'items', icon: 'bag', title: t('nav.bagStorage'), tool: false },
      { name: 'shops', icon: 'shop', title: t('common.shopStock'), tool: false },
      { name: 'progress', icon: 'tasks', title: t('nav.dailyWeekly'), tool: false },
      { name: 'quests', icon: 'list', title: t('nav.questsAndJobs'), tool: false },
      { name: 'altering', icon: 'hammer', title: t('common.processing'), tool: false },
      { name: 'guild-chat', icon: 'chat', title: t('nav.guildChat'), tool: false },
      ...(viewer
        ? []
        : [
            {
              name: 'widgets',
              icon: 'window' as const,
              title: settingsText(lang.value).widget,
              tool: true,
              action: () => openDialog('widgets'),
            },
          ]),
      {
        name: 'settings',
        icon: 'settings',
        title: t('nav.settings'),
        tool: true,
        action: () => openDialog('settings'),
      },
    ] as const,
)

const ready = ref(false)
watch([ready, () => route.query.dialog], async ([connected, dialog]) => {
  if (!connected || dialog !== 'notify') return
  await router.replace({ query: {} })
  await openDialog('notify')
})
onMounted(async () => {
  // In the app only: other devices just view it. The app looks for updates itself; this reads what it found.
  if (inTauri) void update.follow().catch(report('update.follow'))
  try {
    await connect()
    ready.value = true
  } catch (e) {
    app.status = { state: 'error', error: asMsg(e) }
    if (e instanceof KeyRejected) scanning.value = true
  }
})
</script>

<template>
  <ToastProvider :duration="8000" :limit="3">
    <AppFrame
      :locale="lang"
      :pages="pages"
      :status="status"
      :notices="notices"
      :upcoming="upcoming"
      :unread="notify.unread"
      ref="frame"
      :percent="percent"
      :dark="dark"
      :sidebar="sidebar"
      :can-link="canLink"
      @sidebar="sidebar = $event as NavMode"
      @language="language"
      @zoom="percent = $event"
      @toggle-theme="dark = !dark"
      @link="openDialog('link')"
      @settings="openDialog('notify')"
      @open-notices="notify.load"
      @read="notify.markRead"
    >
      <template #header>
        <ToastProvider v-if="route.meta.combat" :duration="8000" :limit="3">
          <DialogRoot>
            <DialogTrigger
              data-testid="history"
              class="ctl-button ctl-standard min-w-0 max-w-full max-sm:shrink"
              :title="heading"
              :aria-label="t('common.fightHistory')"
              ><span class="truncate">{{ heading }}</span></DialogTrigger
            >
            <HistorySelection :key="account.generation"
              :rows="rows"
              :viewer="viewer"
              :scope="scope"
              :viewing="viewing"
              v-model:selected="selected"
              @view="meter.show"
              @removed="removed"
            />
          </DialogRoot>
        </ToastProvider>
        <Toggle
          v-if="route.name === 'meter'"
          data-testid="scope"
          class="ctl-action ctl-standard px-2 text-xs ml-auto shrink-0"
          v-model="prefs.personal"
          :aria-label="t('topBar.summaryToggle')"
        >
          <UiIcon :name="prefs.personal ? 'person' : 'shared'" :size="16" />{{
            prefs.personal ? t('topBar.solo') : t('topBar.team')
          }}
        </Toggle>
        <div id="page-header" class="flex items-center gap-2 min-w-0 flex-1 empty:hidden" :inert="waiting"></div>
      </template>
      <template #default="{ phone }">
        <div class="h-full min-h-0 flex flex-col relative">
          <main class="flex-1 min-h-0 overflow-auto" :inert="waiting">
            <RouterView v-slot="{ Component }">
              <component :is="Component" :key="route.name === 'guild-chat' ? account.generation : undefined" v-bind="(route.name === 'quests' || route.name === 'progress' || route.name === 'altering') ? { phone } : {}" />
            </RouterView>
          </main>
          <div
            v-if="waiting"
            data-waiting
            absolute
            inset-0
            z-20
            grid
            place-items-center
            p-4
            class="bg-black/60"
            role="status"
          >
            <div class="ui-panel px-5 py-4 text-center">
              <p text-accent font-semibold>{{ t('common.waitingUpdate') }}</p>
              <p mt-2 text-sm text-muted>{{ t('common.waitingUpdateHint') }}</p>
            </div>
          </div>
          <p v-if="route.meta.combat && meter.replay?.error" class="px-3 py-1 text-bad" role="alert">
            {{ host(meter.replay.error) }}
            <button class="ctl-button ctl-compact" @click="meter.refresh">{{ settingsText(lang).retry }}</button>
          </p>
          <ReplayTransport
            v-if="route.meta.combat && meter.replay"
            :replay="meter.replay"
            @toggle="meter.togglePlay"
            @speed="meter.setSpeed"
            @seek="meter.seek"
            @follow="meter.follow"
          />
        </div>
        <ToastProvider v-if="target" :duration="8000" :limit="3">
          <SettingsDialog
            ref="settingsDialog"
            :initial="target"
            :tabs="tabs"
            :locale="lang"
            :settings="owner.settings"
            :caps="caps"
            :phone="phone"
            :can-link="canLink"
            :awake="remote?.awake.value ?? false"
            :viewer-action="remote?.viewerAction"
            :test-nic="owner.testNic"
            :operations="owner.operations"
            @awake="remote?.setAwake($event)"
            @tab="(key, tab) => (tabs[key] = tab)"
            @link="link = canLink"
            @close="close"
          >
            <template #links>
              <LinkDialog v-if="link" :locale="lang" :operations="owner.operations" @close="link = false" />
            </template>
          </SettingsDialog>
        </ToastProvider>
        <LinkDialog v-else-if="link" :locale="lang" :operations="owner.operations" @close="close" />
        <WidgetSettings
          ref="widgetDialog"
          :busy="applying"
          v-if="widgets"
          :locale="lang"
          :saved="widgets.saved"
          :native="widgets.base.overlay"
          :tab="widgetTab"
          @tab="widgetTab = $event"
          @apply="saveWidgets"
          @close="close"
        />
        <SettingsConnection v-if="scanning" :locale="lang" initial @close="scanning = false" />
      </template>
    </AppFrame>
  </ToastProvider>
  <!-- Opened from another device: the screen stays on only from a tap (src/lib/awake.ts). -->
  <Modal v-model:open="askingAwake" narrow :title="t('app.resumeKeepAwake')" :description="t('app.tapOkKeepScreen')">
    <p text-sm text-muted>{{ t('app.tapOkKeepScreen') }}</p>
    <template #actions>
      <button type="button" class="btn" border-accent @click="wake()">{{ t('common.ok') }}</button>
    </template>
  </Modal>
</template>
