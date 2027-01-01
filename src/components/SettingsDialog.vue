<script setup lang="ts">
import DialogPanel from './DialogPanel.vue'
import DialogHeader from './DialogHeader.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import TabStrip from './TabStrip.vue'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import {
  CollapsibleRoot,
  CollapsibleTrigger,
  CollapsibleContent,
  ToastAction,
  ToastViewport,
  useToastManager,
  DialogRoot,
  DialogClose,
  TabsRoot,
  TabsContent,
} from 'reka-ui'
import AppToast from './AppToast.vue'
import UiIcon from './UiIcon.vue'
import { TABLES, text, type Lang } from '@/lib/localeText'
import {
  createDraft,
  channels,
  deliveries,
  destinations,
  bounds,
  devicePreferences,
  type Batch,
  type Target,
  type Tab,
  type Settings,
} from './settingsDraft'
import { risksFor } from './settingsRisks'
import { settingsGroups, settingsTabs, type Capabilities } from './settingsFields'
import { settingsText } from './settingsText'
import SettingsFields from './SettingsFields.vue'
import SettingsConnection from './SettingsConnection.vue'
import SettingsConfirm from './SettingsConfirm.vue'
import SettingsRecovery from './SettingsRecovery.vue'
import type { SettingsOperations, Operation, Outcome } from './settingsOperations'

const props = defineProps<{
  locale: Lang
  initial: Target
  tabs: Record<Target, Tab>
  settings: Record<Target, Settings>
  caps: Capabilities
  phone: boolean
  awake: boolean
  canLink: boolean
  viewerAction?: (name: 'resetZoom' | 'test-push') => Promise<boolean>
  testNic: (nic: string) => Promise<boolean>
  operations: SettingsOperations
}>()
const emit = defineEmits<{
  close: []
  link: []
  tab: [target: Target, tab: Tab]
  awake: [value: boolean]
}>()
const l = computed(() => TABLES[props.locale])
const t = computed(() => settingsText(props.locale))
const root = ref<HTMLElement>()
const { toasts, add, close, update } = useToastManager<{
  selection: number[]
  failed: number
  unknown: boolean
}>()
function notify(title: string) {
  close('trial')
  add({ id: 'settings-result', title })
}
const target = ref(props.initial)
watch(target, () => close())
const forbidden = computed(() => target.value === 'host' && !props.caps.manage)
const tabs = computed(() => settingsTabs(target.value, props.caps.awake))
const tab = computed(() => (tabs.value.includes(props.tabs[target.value]) ? props.tabs[target.value] : 'system'))
const connecting = shallowRef<{ activate?: SettingsOperations['recoverConnection'] }>()
const pending = ref<'apply' | 'switch' | 'close' | 'revoked'>()
const recovery = props.operations.recovery
const unresolved = computed(() => recovery[target.value])
const result = ref<Exclude<Outcome, 'ok'> | 'waiting'>()
// batch() emits primitive values in the target's fixed field order, including device preferences.
let failedBatch: string | undefined
function start(key: Target) {
  if (recovery[key]) return recovery[key].draft
  const settings = props.settings[key]
  return createDraft(key, key === 'host' ? { ...settings, ...devicePreferences(props.settings.viewer) } : settings)
}
const draft = shallowRef(start(target.value))
const order = ref<'choose' | 'link' | 'push'>()
const pushReminder = ref(false)
const refreshingPush = ref(false)
async function refreshPush() {
  const d = draft.value
  if (
    d.target !== 'viewer' ||
    refreshingPush.value ||
    unresolved.value ||
    result.value ||
    !props.operations.refreshPush
  )
    return
  refreshingPush.value = true
  try {
    await props.operations.refreshPush()
    if (d === draft.value && !d.changed('push')) d.base.push = d.value.push = props.settings.viewer.push
  } finally {
    refreshingPush.value = false
  }
}
const destination = computed(() => {
  const d = draft.value
  if (d.target !== 'viewer' || !d.changed('link')) return ''
  return new URL(String(d.value.link)).origin
})
const currentOrigin = computed(() =>
  draft.value.base.link ? new URL(String(draft.value.base.link)).origin : location.origin,
)
const crossSite = computed(() => !!destination.value && destination.value !== currentOrigin.value)
watch(
  [draft, () => draft.value.value.link, () => draft.value.value.push],
  () => {
    order.value = undefined
  },
  { flush: 'sync' },
)
const expanded = ref(false)
const selection = computed(() => deliveries.map((rule) => Number(draft.value.value[rule.key])))
const canTrial = computed(
  () =>
    target.value !== 'viewer' &&
    !forbidden.value &&
    !unresolved.value &&
    !!draft.value.value.notice &&
    selection.value.some(Boolean),
)
watch(canTrial, (allowed) => {
  if (!allowed) close('trial')
})
const sending = ref(false)
async function trial() {
  if (!canTrial.value || sending.value || pending.value || result.value) return
  const chosen = [...selection.value]
  const active = draft.value
  sending.value = true
  const missed = await props.operations.trial(chosen).catch(() => null)
  sending.value = false
  if (!canTrial.value || active !== draft.value || !root.value) return
  const failed = channels.reduce((bits, c, index) => (missed?.includes(destinations[index]!) ? bits | c.bit : bits), 0)
  const ok = missed?.length === 0
  expanded.value = false
  close('settings-result')
  add({
    id: 'trial',
    status: ok ? 'success' : 'error',
    title: !missed ? t.value.unknown : ok ? t.value.sent : t.value.undelivered,
    data: { selection: chosen, failed, unknown: !missed },
    duration: 8000,
  })
}
function details(open: boolean) {
  expanded.value = open
  update('trial', () => ({ duration: open ? 0 : 8000 }))
}
function channelNames(mask: number) {
  return (
    channels
      .filter((c) => mask & c.bit)
      .map((c) => (c.icon === 'pin' ? t.value.widget : l.value[c.name]))
      .join(l.value['common.listSeparator']) || t.value.emptyChannels
  )
}
const receipt = computed(() => props.operations.results?.[target.value])
// A new sharing grant waits for the config write. Revocation is immediate.
const sharingPending = computed(() => {
  const record = receipt.value?.record
  return target.value === 'local' && unresolved.value?.status === 'partial' &&
    record?.config === 'failed' && record.fields.includes('abyssShare') && props.settings.local.abyssShare === true
})
const automatic = computed(() => receipt.value?.automatic ?? 'tw')
const risks = computed(() => risksFor(draft.value, props.caps.capturing, automatic.value, receipt.value?.active))
const devicePending = computed(() => props.operations.devicePending?.[target.value] === true)
let reviewed: string[] = []
const restart = computed(() => {
  const r = receipt.value?.record
  if (!r || receipt.value?.outcome !== 'partial' || receipt.value?.ended) return undefined
  if (r.config === 'failed' || r.prefs === 'failed') return undefined
  return r.restart === 'needed' || r.restart === 'failed' ? r.restartKind : undefined
})
const conflicts = ref<string[]>([])
const summary = computed(() => {
  const response = receipt.value
  const record = response?.record
  if (response?.trusted === false) return l.value['err.config.unreadable']
  const labels = t.value
  const days = props.settings[target.value].days + ' ' + l.value['settings.fights.unitDays']
  if (result.value === 'failed')
    return conflicts.value.length ? labels.current + ' · ' + conflicts.value.join(' · ') : ''
  if (!record) return response?.ended ? labels.expired + ' ' + labels.unknown : ''
  if (response.outcome === 'ok') return ''
  const saved = (value: string) => (value === 'ok' ? labels.kept : value === 'failed' ? labels.unsaved : labels.unknown)
  return [
    response.ended && labels.expired,
    record.config && labels.system + ' · ' + saved(record.config),
    record.prefs && labels.appearance + ' · ' + saved(record.prefs),
    record.cleanup && labels.current + ' · ' + days,
    record.cleanup &&
      (record.cleanup === 'ok'
        ? labels.cleanupDone
        : record.cleanup === 'failed'
          ? labels.cleanupFailed
          : labels.cleanupUnknown),
    record.restartKind === 'region' &&
      !response.ended &&
      response.active.toUpperCase() +
        ' → ' +
        String(
          props.settings[target.value].region === 'auto' ? response.automatic : props.settings[target.value].region,
        ).toUpperCase(),
    record.restartKind === 'capture' &&
      !response.ended &&
      response.livePort &&
      response.livePort !== props.settings[target.value].port &&
      l.value['settings.general.serverPort'] + ' ' + response.livePort + ' → ' + props.settings[target.value].port,
    record.restart === 'failed' && labels.restartFailed,
    record.restart === 'notStarted' && labels.notStarted,
    record.restart === 'unknown' && labels.restartUnknown,
    record.restart === 'ok' && labels.restartDone,
  ]
    .filter(Boolean)
    .join(' ')
})
const conflict = computed(() => {
  const state = props.operations.commands
  if (target.value !== 'local' || state.forcedReplay || !draft.value.base.allow || draft.value.value.allow) return ''
  return state.unknown.replay ? t.value.pendingReplay : state.playing ? t.value.conflict : ''
})
watch(forbidden, async (denied) => {
  if (!denied) return
  pending.value = undefined
  result.value = undefined
  close('settings-result')
  connecting.value = undefined
  await nextTick()
  root.value?.querySelector<HTMLElement>('button')?.focus()
})
function select(key: Tab) {
  emit('tab', target.value, key)
}
function leave(action: 'close' | 'switch') {
  if (connecting.value || pending.value || result.value) return
  if (unresolved.value) {
    if (action === 'close' || forbidden.value) void proceed(action)
    return
  }
  if (forbidden.value && draft.value.hostCount) pending.value = 'revoked'
  else if (!forbidden.value && draft.value.count) pending.value = action
  else proceed(action)
}
async function proceed(action: 'close' | 'switch') {
  if (action === 'close') return emit('close')
  if (target.value === 'local' || (target.value === 'viewer' && !props.caps.manage)) return
  failedBatch = undefined
  const retained = forbidden.value && !unresolved.value ? draft.value.deviceChanges() : undefined
  target.value = target.value === 'viewer' ? 'host' : 'viewer'
  draft.value = start(target.value)
  if (retained) Object.assign(draft.value.value, retained)
  await nextTick()
  root.value?.querySelector<HTMLElement>('[aria-selected=true]')?.focus()
}
async function requestApply(confirmed = false) {
  const d = draft.value
  if (forbidden.value || connecting.value || pending.value || result.value) return
  if (unresolved.value) {
    result.value = unresolved.value.status
    return
  }
  if (!d.count) return
  if (conflict.value) {
    select('dev')
    await nextTick()
    requestAnimationFrame(() => {
      if (draft.value !== d || !conflict.value || tab.value !== 'dev') return
      const next = root.value?.querySelector<HTMLElement>('[data-testid=query-replay], [data-testid=stop]:enabled')
      next?.focus({ preventScroll: true })
      next?.scrollIntoView({ block: 'center' })
    })
    return
  }
  const bad = d.validate()
  if (bad) {
    close('settings-result')
    const badTab = bad === 'quietTime' ? 'notify' : bounds[bad][2]
    select(badTab)
    await nextTick()
    // TabsContent mounts through Presence after the selected tab changes.
    requestAnimationFrame(() => {
      if (d !== draft.value || tab.value !== badTab) return
      if (bad === 'quietTime') {
        const { partial } = d.range
        if (!partial) return
        const side = partial.start ? 'end' : 'start'
        const input = root.value?.querySelector<HTMLElement>('[data-testid=quiet-' + side + '] [role=spinbutton]')
        input?.focus({ preventScroll: true })
        input?.scrollIntoView({ block: 'center' })
      } else if (d.errors[bad]) root.value?.querySelector<HTMLElement>('#cfg-' + bad)?.focus()
    })
    return
  }
  const batch = d.batch()
  if (!batch) return
  if (d.target === 'viewer' && d.changed('link')) {
    if (!order.value && (d.changed('push') || crossSite.value || d.count > 1)) {
      order.value = 'choose'
      return
    }
    if (order.value === 'choose') return
    batch.changes = order.value === 'push' ? { push: d.value.push } : { link: d.value.link }
    order.value = undefined
  }
  if (
    confirmed
      ? risks.value.some((key) => !reviewed.includes(key))
      : risks.value.length || (failedBatch && JSON.stringify(batch) === failedBatch)
  ) {
    reviewed = [...risks.value]
    pending.value = 'apply'
    return
  }
  if (confirmed) {
    batch.confirmed = true
    // A warning may have disappeared since the dialog opened. Only approve what is visible now.
    batch.risks = [...risks.value]
  }
  await submit('apply', batch)
}
async function submit(operation: Operation, batch: Batch) {
  const d = draft.value
  if (forbidden.value || result.value === 'waiting') return
  result.value = 'waiting'
  const status = await props.operations.submit(operation, batch)
  if (forbidden.value || draft.value !== d) return
  const host = d.target !== 'viewer'
  if (host && receipt.value?.ended && !devicePending.value && status !== 'failed') {
    delete recovery[d.target]
    draft.value = start(d.target)
    result.value = undefined
    return
  }
  if (status === 'failed' && host) {
    const current = {
      ...props.settings[d.target],
      ...(d.target === 'host' ? devicePreferences(props.settings.viewer) : {}),
    }
    const rows = tabs.value
      .flatMap((id) =>
        settingsGroups(id, d.target, props.locale, props.caps, !props.phone, false, false, props.operations.devices),
      )
      .flatMap((group) => group.rows)
    conflicts.value = []
    for (const key of Object.keys({ ...batch.changes, ...batch.device }) as (keyof Settings)[]) {
      if (current[key] === d.base[key]) continue
      const row = rows.find((r) => r.key === key)
      const v = current[key]
      const value = typeof v === 'boolean' ? (v ? t.value.on : t.value.off) : String(v)
      conflicts.value.push(
        [row?.label, value, key === 'days' ? l.value['settings.fights.unitDays'] : ''].filter(Boolean).join(' '),
      )
    }
    d.rebase(current)
  }
  failedBatch = status === 'failed' && host ? JSON.stringify(d.batch()) : undefined
  if (status === 'partial' && devicePending.value && unresolved.value?.status === 'partial') {
    draft.value = unresolved.value.draft
  } else if (status === 'partial' || status === 'unknown') {
    // Only the push request was sent. A status query must not accept any other edits.
    const sent: Batch =
      !host && typeof batch.changes.push === 'boolean'
        ? { target: 'viewer', changes: { push: batch.changes.push } }
        : batch
    recovery[d.target] = { draft: d, batch: sent, status }
  } else delete recovery[d.target]
  if (status === 'ok') {
    if (host) {
      d.accept()
      draft.value = start(d.target)
    } else if (batch.changes.link) {
      pushReminder.value = d.changed('push')
      // The newly connected host, not the old draft, determines push state.
      d.base.push = d.value.push = props.settings.viewer.push
      d.base.link = d.value.link = props.settings.viewer.link
    } else {
      d.accept(batch.changes)
      if ('push' in batch.changes) pushReminder.value = false
    }
    notify(
      text(props.locale, 'barter.applied', {
        n: Object.keys(batch.changes).length + Object.keys(batch.device ?? {}).length,
      }),
    )
  }
  result.value = status === 'ok' ? undefined : status
}
function resume() {
  const status = result.value
  if (forbidden.value || !status || status === 'waiting') return
  const restartOnly = restart.value
  result.value = undefined
  if (status === 'failed') {
    if (target.value === 'viewer' && draft.value.changed('link')) {
      order.value = 'choose'
      return
    }
    reviewed = [...risks.value]
    pending.value = 'apply'
  } else if (unresolved.value)
    void submit(
      (devicePending.value || target.value === 'viewer') && status === 'partial'
        ? 'device'
        : restartOnly
          ? 'restart'
          : status === 'partial'
            ? 'save'
            : 'query',
      unresolved.value.batch,
    )
}
function confirm() {
  const action = pending.value
  pending.value = undefined
  if (action === 'revoked') {
    if (forbidden.value) void proceed('switch')
    return
  }
  if (!action || forbidden.value) return
  if (action === 'apply') void requestApply(true)
  else void proceed(action)
}
function action(name: 'resetZoom' | 'test-push' | 'reconnect' | 'trial' | 'qr-web') {
  if (name === 'trial') return trial()
  if (name === 'qr-web') {
    if (props.canLink) emit('link')
    return
  }
  if (target.value !== 'viewer' || pending.value || result.value) return
  if (unresolved.value && (name !== 'reconnect' || !props.operations.recoverConnection)) return
  if (name === 'reconnect') connecting.value = { activate: props.operations.recoverConnection }
  else if (props.viewerAction) {
    void props.viewerAction(name).then((ok) => {
      if (root.value && target.value === 'viewer')
        notify(ok ? (name === 'resetZoom' ? t.value.chartReset : t.value.sent) : t.value.failed)
    })
  }
}
function connect(url: string) {
  draft.value.set('link', url)
  connecting.value = undefined
}
defineExpose({requestClose: () => leave('close')})
</script>
<template>
  <DialogRoot :open="true" @update:open="!$event && !forbidden && leave('close')">
    <DialogPanel @close-auto-focus.prevent>
      <div ref="root" class="flex flex-col h-full">
        <DialogHeader icon="settings" :title="t[target]" :close-label="forbidden ? undefined : l['common.close']">
          <button
            v-if="target !== 'local' && caps.manage"
            class="ctl-focus ctl-standard cursor-pointer text-accent"
            data-testid="swap"
            :disabled="!!unresolved || !!result"
            @click="leave('switch')"
          >
            {{ target === 'viewer' ? t.manage : t.back }}
            <UiIcon name="arrowRight" :size="14" class="inline-block align-middle" />
          </button>
        </DialogHeader>
        <div v-if="forbidden" class="flex-1 flex flex-col justify-center items-center gap-4 p-4 text-center">
          <p>{{ l['settings.general.adminOnly'] }}</p>
          <button class="ctl-button ctl-standard" data-testid="return" @click="leave('switch')">
            {{ t.return }}
          </button>
        </div>
        <template v-else>
          <TabsRoot :model-value="tab" class="flex flex-col flex-1 min-h-0" @update:model-value="select($event as Tab)">
            <TabStrip :tabs="tabs" :settings-tab="tab" :aria-label="l['settings.general.sections']" v-slot="{ item }">
              {{ t[item] }}
            </TabStrip>
            <TabsContent v-for="id in tabs" :key="target + '-' + id" :value="id" class="ui-scroll flex-1 ui-focus">
              <p v-if="receipt?.trusted === false" role="status" class="p-4">{{ l['err.config.unreadable'] }}</p>
              <SettingsFields
                v-else
                :operations="operations"
                :can-trial="canTrial && !sending"
                :can-link="canLink"
                :frozen="result === 'waiting' || (!!unresolved && !(id === 'link' && operations.recoverConnection))"
                :conflict="conflict"
                @notify="notify"
                :draft="draft"
                :locale="locale"
                :tab="id"
                :caps="caps"
                :awake="awake"
                :test-nic="testNic"
                :phone="phone"
                @action="action"
                @awake="emit('awake', $event)"
              />
            </TabsContent>
          </TabsRoot>
          <div
            v-if="target === 'viewer' && caps.push === 'unknown' && !unresolved"
            role="status"
            class="px-3 py-1 flex items-center gap-2 text-xs"
          >
            <span class="flex-1 text-warn">{{ t.pushUnknown }}</span>
            <button
              class="ctl-button ctl-standard"
              data-testid="refresh-push"
              :disabled="refreshingPush || !!result"
              @click="refreshPush"
            >
              {{ t.query }}
            </button>
          </div>
          <p
            v-if="target === 'viewer' && pushReminder"
            data-testid="push-reminder"
            role="status"
            class="px-3 py-1 text-warn text-xs"
          >
            {{ t.pushReminder }}
          </p>
          <div
            v-if="order && order !== 'choose'"
            role="status"
            class="px-3 py-1 flex gap-2 items-center text-chip text-xs"
          >
            <span class="flex-1 wrap-anywhere"
              >{{ order === 'link' ? t.onlyLink : t.onlyPush }} ·
              {{ order === 'link' ? destination : currentOrigin }}</span
            >
            <button class="ctl-button ctl-standard" data-testid="order-back" @click="order = undefined">
              {{ t.continue }}
            </button>
          </div>
          <footer class="ui-dialog-footer">
            <p
              data-testid="changes"
              class="flex-1 text-xs wrap-anywhere"
              :class="draft.count ? 'text-accent' : 'text-muted'"
            >
              <span v-if="receipt?.ended && summary" role="status" class="block">{{ summary }}</span>
              {{
                unresolved
                  ? target === 'viewer' && unresolved.status === 'partial'
                    ? t.pushPartial
                    : devicePending
                      ? t.devicePending
                      : restart
                        ? t.restartNeeded
                        : sharingPending
                          ? t.sharingPending
                          : t[unresolved.status]
                  : draft.count
                    ? text(locale, 'barter.changed', { n: draft.count })
                    : t.unchanged
              }}
            </p>
            <button
              class="ctl-primary ctl-standard"
              data-testid="apply"
              :disabled="(!draft.count && !unresolved) || !!result || refreshingPush"
              @click="requestApply()"
            >
              {{ l['barter.apply'] }}
            </button>
            <DialogClose class="ctl-button ctl-standard" data-testid="close-settings">{{
              l['common.close']
            }}</DialogClose>
          </footer>
        </template>
      </div>
      <AppToast
        v-for="toast in toasts"
        :key="toast.id"
        :toast="toast"
        :locale="locale"
        :icon="toast.status === 'error' ? 'error' : 'info'"
        :description="
          toast.data
            ? channelNames(toast.data.failed || toast.data.selection.reduce((all, mask) => all | mask, 0))
            : undefined
        "
        :data-testid="toast.data ? 'trial-result' : 'settings-result'"
        :close-test-id="toast.data ? 'trial-close' : undefined"
        class="max-h-[min(16rem,65dvh)]"
      >
        <CollapsibleRoot v-if="toast.data" :open="expanded" @update:open="details" class="min-h-0 flex flex-col gap-1">
          <div class="flex items-center">
            <CollapsibleTrigger
              data-testid="trial-details"
              class="ctl-focus ctl-standard text-accent text-xs cursor-pointer"
            >
              {{ l[expanded ? 'barter.collapseDetails' : 'barter.expandDetails'] }}
            </CollapsibleTrigger>
            <ToastAction
              v-if="toast.status === 'error' && !toast.data.unknown"
              :disabled="sending"
              data-testid="trial-retry"
              :alt-text="l['settings.notify.testTitle']"
              class="ml-auto ctl-button ctl-compact"
              :close-on-click="false"
              @click="trial()"
              >{{ t.retry }}</ToastAction
            >
          </div>
          <CollapsibleContent class="ui-scroll" data-testid="trial-rows">
            <ul>
              <li v-for="(rule, index) in deliveries" :key="rule.key" class="border-t border-line text-xs py-1">
                {{ l[rule.name] }}<span class="block text-chip">{{ channelNames(toast.data.selection[index]!) }}</span>
                <span v-if="toast.data.failed & toast.data.selection[index]!" class="block text-bad">
                  {{ t.undelivered }} · {{ channelNames(toast.data.failed & toast.data.selection[index]!) }}
                </span>
              </li>
            </ul>
          </CollapsibleContent>
        </CollapsibleRoot>
      </AppToast>
      <ToastViewport
        class="fixed bottom-18 sm:(top-17 bottom-auto) right-3 z-55 flex flex-col gap-2 w-80 max-w-[90vw]"
      />
      <slot name="links" />
      <ConfirmDialog
        v-if="order === 'choose'"
        :title="draft.changed('push') ? t.order : t.onlyLink"
        :cancel="t.continue"
        cancel-test-id="order-cancel"
        @cancel="order = undefined"
      >
        <template #description>
          {{ currentOrigin }} → {{ destination }}
          <span v-if="crossSite" class="block mt-2">{{ t.leaveSite }}</span>
          <span class="block mt-2">{{ t.other }} · {{ draft.count - 1 }}</span>
        </template>
        <template #actions>
          <button
            v-if="draft.changed('push')"
            class="ctl-button ctl-standard"
            data-testid="first-push"
            @click="order = 'push'"
          >
            {{ t.onlyPush }}
          </button>
          <button class="ctl-button ctl-standard" data-testid="first-link" @click="order = 'link'">
            {{ t.onlyLink }}
          </button>
        </template>
      </ConfirmDialog>
      <SettingsConnection
        v-if="connecting && target === 'viewer'"
        :locale="locale"
        :activate="connecting.activate"
        @close="connecting = undefined"
        @connect="connect"
      />
      <SettingsRecovery
        v-if="result && !forbidden"
        :key="result"
        :status="result"
        :locale="locale"
        :label="[target === 'local' ? l['common.hostSettings'] : t[target], summary].join(' ')"
        :restart="result === 'partial' ? restart : undefined"
        :device="result === 'partial' && devicePending"
        :push="result === 'partial' && target === 'viewer'"
        :sharing-pending="result === 'partial' && sharingPending"
        @cancel="result = undefined"
        @resume="resume"
      />
      <SettingsConfirm
        v-if="pending && (!forbidden || pending === 'revoked')"
        :draft="draft"
        :locale="locale"
        :request="pending"
        :risks="risks"
        :automatic="automatic"
        :devices="operations.devices"
        @cancel="pending = undefined"
        @confirm="confirm"
      />
    </DialogPanel>
  </DialogRoot>
</template>
