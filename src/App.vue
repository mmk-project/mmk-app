<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { DialogRoot, DialogTrigger, DialogTitle, DialogDescription, ToastProvider, Toggle } from 'reka-ui'
import UiIcon from '@/components/UiIcon.vue'
import AppFrame from '@/components/AppFrame.vue'
import CommandActions from '@/components/CommandActions.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import HistorySelection from '@/components/HistorySelection.vue'
import ReplayTransport from '@/components/ReplayTransport.vue'
import SettingsConnection from '@/components/SettingsConnection.vue'
import SettingsDialog from '@/components/SettingsDialog.vue'
import LinkDialog from '@/components/LinkDialog.vue'
import WidgetSettings from '@/components/WidgetSettings.vue'
import { hostSettings } from '@/components/settingsOperations'
import { viewerSettings } from '@/components/viewerSettings'
import { settingsText } from '@/components/settingsText'
import { tabs as widgetTabs, widgetConfig, applyWidgets, type WidgetTab, type WidgetConfig, type WidgetChange, type WidgetPin } from '@/components/widgets'
import type { Target, Tab } from '@/components/settingsDraft'
import DialogPanel from '@/components/DialogPanel.vue'
import { askAwake, wake } from '@/lib/awake'
import { asMsg, t, lang, setLangPref, host, type Lang } from '@/lib/i18n'
import { inTauri, api, readOnly, historyScope, viewerConnection } from '@/lib/backend'
import { connect } from '@/lib/events'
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
import { report, problems, ViewerConnectionError } from '@/lib/report'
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
const connection = viewerConnection()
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
  abyss: 'bell',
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
      abyssReporting: app.status.abyssReporting,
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
const applying = ref<'apply' | 'pin'>()
let pendingPin: WidgetPin | undefined
const opening = ref(false)
const updateDialog = ref<InstanceType<typeof CommandActions>>()
const historyOpen = ref(false)
const sharingText = computed(() => settingsText(lang.value))
const sharingExpanded = ref(false)
const sharingDismissed = ref(false)
const sharingBusy = ref(false)
const sharingError = ref<'failed' | 'unknown'>()
const otherDialog = computed(() => !!(scanning.value || opening.value || widgets.value || target.value || link.value || updateDialog.value?.active))
const askingSharing = computed(
  () => !viewer && !sharingDismissed.value && !otherDialog.value && !historyOpen.value &&
    (sharingBusy.value || (!!app.config && !app.config.firstStart)),
)
async function answerSharing(share: boolean) {
  if (!askingSharing.value || sharingBusy.value) return
  sharingError.value = undefined
  sharingBusy.value = true
  const result = await local.answerSharing(share)
  if (result === 'ok') sharingDismissed.value = true
  else sharingError.value = result === 'failed' ? 'failed' : 'unknown'
  sharingBusy.value = false
}
const dialogBusy = computed(() => otherDialog.value || askingSharing.value)
const updateDisabled = computed(() => dialogBusy.value || update.checking)
// Keep focus on the prompt so Safari does not ring its first button on open.
function focusSelf(event: Event) {
  const panel = event.target as HTMLElement | null
  panel?.focus()
}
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
async function openDialog(kind: 'settings' | 'notify' | 'about' | 'widgets' | 'link' | 'update', event?: MouseEvent) {
  if (dialogBusy.value) return
  if (viewer && (kind === 'widgets' || kind === 'link' || kind === 'update')) return
  if (kind === 'update' && (update.checking || !update.reminder?.showToast)) return
  const offer = update.latest
  trigger = (event?.currentTarget ?? document.activeElement) as HTMLElement | null
  opening.value = true
  try {
    await owner.refresh()
    if (kind === 'update') {
      if (!trigger || offer !== update.latest || !update.reminder?.showToast) return
      if (local.updateLocked()) target.value = 'local'
      else if (!update.build) frame.value?.notify(settingsText(lang.value).failed)
      else updateDialog.value?.askUpdate(trigger)
      return
    }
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
    if (kind === 'notify' || kind === 'about') tabs[initial] = kind
    target.value = initial
  } catch (error) {
    report('settings', { show: true })(error)
  } finally {
    opening.value = false
  }
}
async function saveWidgets(change: WidgetChange) {
  const widget = widgets.value
  if (!widget || viewer) return
  // The stage can finish while Apply is writing. Use the refreshed base for
  // its anchor, so neither write can roll the other one back.
  if (applying.value) {
    if ('panel' in change) pendingPin = change
    return
  }
  applying.value = 'panel' in change ? 'pin' : 'apply'
  try {
    const reply = await applyWidgets(widget.base, change)
    if (reply.outcome === 'ok') {
      const base = await api.getConfig()
      app.config = base
      Object.assign(widget.saved, widgetConfig(base.overlay))
      widgets.value = { base, saved: widget.saved }
    } else if (reply.outcome === 'failed') {
      frame.value?.notify(settingsText(lang.value).failed)
    } else {
      widgets.value = undefined
    }
  } catch (error) {
    report('widgets', { show: true })(error)
    widgets.value = undefined
  } finally {
    applying.value = undefined
  }
  const pin = pendingPin
  pendingPin = undefined
  // The same settings receipt owns query and save-only recovery. Never apply the draft twice.
  if (!widgets.value) await openDialog('settings')
  else if (pin) await saveWidgets(pin)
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
        action: () => openDialog(update.reminder ? 'about' : 'settings'),
      },
    ] as const,
)

const ready = ref(false)
watch([ready, () => route.query.dialog, askingSharing], async ([connected, dialog, asking]) => {
  if (!connected || dialog !== 'notify' || asking) return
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
    if (!(e instanceof ViewerConnectionError)) app.status = { state: 'error', error: asMsg(e) }
  }
})
</script>

<template>
  <!-- Keep persistent reminders interactive alongside up to three timed messages. -->
  <ToastProvider :duration="8000" :limit="3 + (update.reminder?.showToast ? 1 : 0) + (connection?.toast ? 1 : 0)">
    <AppFrame
      :locale="lang"
      :pages="pages"
      :status="status"
      :notices="notices"
      :connection-toast="connection?.toast"
      @reauthenticate="!dialogBusy && connection?.toast && (scanning = true)"
      @dismiss-connection="connection?.dismiss()"
      :update-reminder="update.reminder"
      :update-disabled="updateDisabled"
      @request-update="openDialog('update', $event)"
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
      @settings="openDialog"
      @dismiss-update="update.dismissReminder"
      @open-notices="notify.load"
      @read="notify.markRead"
    >
      <template #header>
        <ToastProvider v-if="route.meta.combat" :duration="8000" :limit="3">
          <DialogRoot v-model:open="historyOpen">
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
        <SettingsConnection
          v-if="scanning && remote"
          :locale="lang"
          :activate="remote.reauthenticate"
          @close="scanning = false"
        />
      </template>
    </AppFrame>
    <!-- Keep confirmation and recovery mounted after installation removes the reminder. -->
    <CommandActions
      v-if="!viewer"
      ref="updateDialog"
      dialog-only
      kind="update"
      :label="t('settings.update.title')"
      :locale="lang"
      :locked="local.updateLocked()"
      :operations="local.operations"
      :effective="local.settings.local"
      :capturing="caps.capturing"
      @notify="frame?.notify($event)"
    />
  </ToastProvider>
  <ConfirmDialog
    v-if="askingSharing"
    :title="sharingText.askSharing"
    :cancel="sharingText.later"
    :busy="sharingBusy"
    cancel-test-id="sharing-later"
    @cancel="sharingDismissed = true"
  >
    <template #description>
      {{ sharingText.sharingIntro }}
      <span class="block mt-2">{{ sharingText.sharingOptional }}</span>
    </template>
    <button
      type="button"
      class="ctl-focus ctl-compact shrink-0 self-start text-accent cursor-pointer hover:underline"
      :aria-expanded="sharingExpanded"
      :aria-controls="sharingExpanded ? 'sharing-details' : undefined"
      @click="sharingExpanded = !sharingExpanded"
    >
      {{ sharingText.sharingMore }}
    </button>
    <div
      v-if="sharingExpanded"
      id="sharing-details"
      class="ui-scroll ctl-focus mt-2 flex flex-col gap-2 text-chip wrap-anywhere"
      tabindex="0"
    >
      <p>{{ sharingText.sharingData }}</p>
      <p>{{ sharingText.sharingPrivacy }}</p>
      <p>{{ sharingText.sharingRetention }}</p>
      <p>{{ sharingText.sharingChoice }}</p>
      <p>{{ app.status.abyssReporting === 'unavailable' ? sharingText.sharingUnavailable : sharingText.sharingSupport }}</p>
    </div>
    <template #actions>
      <span v-if="sharingError" class="order-first basis-full text-bad" role="alert">{{ sharingText[sharingError] }}</span>
      <button class="ctl-button ctl-standard" data-testid="sharing-decline" :disabled="sharingBusy" @click="answerSharing(false)">
        {{ sharingText.declineSharing }}
      </button>
      <button class="ctl-primary ctl-standard" data-testid="sharing-allow" :disabled="sharingBusy" @click="answerSharing(true)">
        {{ sharingText.allowSharing }}
      </button>
    </template>
  </ConfirmDialog>
  <!-- Opened from another device: the screen stays on only from a tap (src/lib/awake.ts). -->
  <DialogRoot v-model:open="askingAwake">
    <DialogPanel variant="prompt" @open-auto-focus.prevent="focusSelf">
      <DialogTitle class="text-base font-semibold">{{ t('app.resumeKeepAwake') }}</DialogTitle>
      <DialogDescription class="text-sm text-muted">{{ t('app.tapOkKeepScreen') }}</DialogDescription>
      <button type="button" class="ctl-primary ctl-standard self-end" @click="wake()">{{ t('common.ok') }}</button>
    </DialogPanel>
  </DialogRoot>
</template>
