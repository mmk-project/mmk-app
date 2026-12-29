<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import {
  AlertDialogRoot,
  AlertDialogContent,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectPortal,
  SelectContent,
  SelectViewport,
  SelectItem,
  SelectItemText,
  SelectItemIndicator,
} from 'reka-ui'
import UiIcon from './UiIcon.vue'
import { TABLES, text, type Lang } from '@/lib/localeText'
import type { Settings } from './settingsDraft'
import type { SettingsOperations } from './settingsOperations'
import { commandRisk, type Command, type Replay } from './settingsRisks'
import { settingsText } from './settingsText'
import SettingsRecovery from './SettingsRecovery.vue'

const props = defineProps<{
  kind: Command
  label: string
  locale: Lang
  locked: boolean
  operations: SettingsOperations
  effective: Settings
  capturing: boolean
}>()
const emit = defineEmits<{ notify: [title: string] }>()
const l = computed(() => TABLES[props.locale])
const t = computed(() => settingsText(props.locale))
const state = props.operations.commands
const stage = ref<'confirm' | 'failed' | 'waiting' | 'unknown'>()
const unknown = computed(() => !!state.unknown[props.kind])
const blocked = computed(() => props.locked || unknown.value || !!stage.value)
const allowed = computed(() => state.forcedReplay?.value ?? !!props.effective.allow)
const canRun = computed(() => {
  switch (props.kind) {
    case 'replay':
      return allowed.value && !!state.selected.file
    case 'viewKey':
      return !!props.effective.web
    case 'adminKey':
      return !!props.effective.web && !!props.effective.admin
    default:
      return (
        !!state.available && state.version !== state.available && !state.reopen && !state.installing && !state.checking
      )
  }
})
function source(replay: Replay | null) {
  return replay ? replay.file + ' · ' + replay.speed + '×' : t.value.live
}
const currentSource = computed(() =>
  state.playing || props.capturing ? source(state.playing) : l.value['status.notStarted'],
)
const currentStatus = computed(() => {
  if (props.locked) return l.value['settings.general.hostOnly']
  if (unknown.value) return t.value.unknown
  const receipt = state.receipts?.[props.kind]
  switch (props.kind) {
    case 'replay':
      if (!state.playing && !allowed.value) return l.value['err.dev.replayOff']
      if (state.isolated === false) return l.value['err.dev.replayNeedsDir']
      if (!receipt?.ended && receipt?.record?.restart === 'failed') return t.value.restartFailed
      if (!receipt?.ended && receipt?.record?.restart === 'notStarted') return t.value.notStarted
      return t.value.source + ' · ' + currentSource.value
    case 'update':
      if (state.reopen) return l.value['settings.update.done']
      if (state.installing) return l.value['settings.update.downloading']
      if (state.checking) return l.value['settings.update.checking']
      if (state.checkFailed) return t.value.checkError
      return canRun.value
        ? text(props.locale, 'settings.update.available', { v: state.available.replace(/^v/, '') })
        : l.value['settings.update.upToDate']
    default:
      return state[props.kind] > 1 ? t.value.rotated : l.value['settings.remote.viewHint']
  }
})
// A receipt from a previous process describes the last action, never the
// currently playing file, the current key or the version now offered.
const status = computed(() => {
  const previous = state.receipts?.[props.kind]
  const current = currentStatus.value
  if (props.locked || unknown.value || !previous?.ended) return current
  const { record, outcome } = previous
  const labels = t.value
  if (props.kind === 'replay' && record?.applied && record.restartKind === 'live' && record.restart === 'unknown') {
    return current + ' · ' + labels.stoppedLiveUnknown
  }
  if (!record || outcome === 'unknown') return current + ' · ' + labels.previousUnknown
  let result = labels.notRun
  if (record.applied) {
    if (props.kind === 'viewKey' || props.kind === 'adminKey') result = labels.keyChanged
    else {
      const stopped = record.restartKind === 'live'
      const effect = props.kind === 'update' ? labels.installed : stopped ? labels.replayStopped : ''
      const launch =
        record.restart === 'failed'
          ? labels.restartFailed
          : record.restart === 'notStarted'
            ? labels.notStarted
            : props.kind === 'replay' && !stopped
              ? labels.replayStarted
              : labels.restartDone
      result = [effect, launch].filter(Boolean).join(' ')
    }
  }
  return [current, labels.previousCommand, result].join(' · ')
})
const options = computed(() => [
  {
    key: 'file' as const,
    label: l.value['settings.packets.log'],
    choices: state.files.map((name) => ({ value: name, text: name })),
  },
  {
    key: 'speed' as const,
    label: l.value['settings.packets.speed'],
    choices: [1, 2, 4, 8, 16].map((speed) => ({ value: String(speed), text: speed + '×' })),
  },
])
function select(key: 'file' | 'speed', value: unknown) {
  if (blocked.value || value === undefined) return
  if (key === 'speed') state.selected.speed = Number(value)
  else state.selected.file = String(value)
}
const desired = shallowRef<Replay | null>(null)
const action = computed(() => commandRisk(props.kind, state.playing, desired.value))
const actionLabel = computed(() => {
  if (props.kind === 'update') return l.value['settings.update.install']
  if (props.kind === 'replay')
    return action.value ? t.value[action.value as 'start' | 'switch' | 'speed' | 'stop'] : props.label
  return l.value['settings.remote.regenerate'] + ' ' + props.label
})
const impact = computed(() => {
  if (props.kind === 'update') return t.value.updateRisk
  if (props.kind === 'replay') return desired.value ? t.value.replayRisk : t.value.stopRisk
  return t.value.rotateRisk
})
const row = ref<HTMLElement>()
let trigger: HTMLElement | null = null
function ask(event: Event, stop = false) {
  if (blocked.value || (!stop && !canRun.value)) return
  trigger = event.currentTarget as HTMLElement
  desired.value = props.kind === 'replay' && !stop ? { ...state.selected } : null
  if (action.value) stage.value = 'confirm'
}
async function close() {
  stage.value = undefined
  await nextTick()
  const button =
    trigger?.isConnected && !trigger.matches(':disabled')
      ? trigger
      : row.value?.querySelector<HTMLElement>('button:enabled')
  button?.focus({ preventScroll: true })
}
async function submit(query = false) {
  if (props.locked || stage.value === 'waiting') return
  if (query) {
    if (!unknown.value) return
  } else if (stage.value !== 'confirm' || unknown.value || !action.value || (!canRun.value && action.value !== 'stop'))
    return
  stage.value = 'waiting'
  const result = query
    ? await props.operations.query(props.kind)
    : await props.operations.run(props.kind, desired.value)
  // A completed side effect must not enter the retry flow. An ended unknown
  // operation can be dismissed, but its status is still shown as unknown.
  if (result === 'ok' || result === 'partial' || (result === 'unknown' && !unknown.value)) {
    emit('notify', props.label + ' · ' + status.value)
    await close()
    // The phone toast occupies the lower edge. Keep the new stop/switch row in reach.
    if (props.kind === 'replay') row.value?.scrollIntoView({ block: 'center', inline: 'nearest' })
  } else if (query && result === 'failed' && props.kind === 'replay') {
    // A reopened window has no original parameters. Never infer a stop from that.
    emit('notify', t.value.failed)
    await close()
  } else stage.value = result
}
function resume() {
  if (stage.value === 'unknown') void submit(true)
  else if (stage.value === 'failed') stage.value = 'confirm'
}
async function check() {
  await props.operations.checkUpdate()
  emit('notify', status.value)
}
</script>
<template>
  <div ref="row" class="ctl-setting flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 border-b border-line">
    <div class="min-w-0 flex-1 basis-30 max-sm:basis-24 text-base font-medium wrap-anywhere">
      {{ label }}
      <small :data-testid="kind + '-status'" class="block mt-0.5 text-xs font-normal text-muted" role="status">{{
        status
      }}</small>
    </div>
    <div class="ml-auto flex flex-wrap items-center justify-end min-w-0 max-w-full gap-2">
      <template v-if="kind === 'replay'">
        <SelectRoot
          v-for="opt in options"
          :key="opt.key"
          :model-value="String(state.selected[opt.key])"
          :disabled="blocked || !canRun"
          @update:model-value="select(opt.key, $event)"
        >
          <SelectTrigger
            :data-testid="opt.key"
            :aria-label="opt.label"
            class="ctl-field ctl-standard px-2 gap-1 cursor-pointer justify-between max-w-full"
            :class="opt.key === 'file' ? 'w-40' : 'w-19'"
          >
            <SelectValue class="min-w-0 truncate" /><UiIcon name="chevron" />
          </SelectTrigger>
          <SelectPortal>
            <SelectContent
              class="ui-panel shadow-lg z-80 text-sm text-strong min-w-[var(--reka-select-trigger-width)] max-w-[90vw] max-h-[var(--reka-select-content-available-height)] overflow-auto"
              position="popper"
              align="end"
              :side-offset="4"
              :collision-padding="8"
            >
              <SelectViewport class="p-1">
                <SelectItem
                  v-for="choice in opt.choices"
                  :key="choice.value"
                  :value="choice.value"
                  class="flex items-center justify-between gap-2 ctl-option px-2 cursor-pointer rounded data-[highlighted]:bg-hover data-[state=checked]:font-semibold outline-none wrap-anywhere"
                >
                  <SelectItemText>{{ choice.text }}</SelectItemText><SelectItemIndicator>✓</SelectItemIndicator>
                </SelectItem>
              </SelectViewport>
            </SelectContent>
          </SelectPortal>
        </SelectRoot>
        <div class="flex gap-2">
          <button
            data-testid="replay"
            type="button"
            class="ctl-button ctl-standard"
            :disabled="blocked || !canRun || !commandRisk(kind, state.playing, state.selected)"
            @click="ask($event)"
          >
            {{ state.playing ? t.change : l['settings.packets.replayStart'] }}
          </button>
          <button
            v-if="state.playing"
            type="button"
            data-testid="stop"
            class="ctl-button ctl-standard"
            :disabled="blocked"
            @click="ask($event, true)"
          >
            {{ l['settings.packets.replayStop'] }}
          </button>
        </div>
      </template>
      <template v-else>
        <button
          v-if="kind === 'update'"
          type="button"
          class="ctl-button ctl-standard"
          data-testid="check-update"
          :disabled="locked || !!stage || state.checking || state.installing || state.reopen"
          @click="check"
        >
          {{ l['settings.update.check'] }}
        </button>
        <button
          type="button"
          class="ctl-standard"
          :class="kind === 'update' ? 'ctl-primary' : 'ctl-button'"
          :data-testid="kind"
          :aria-label="actionLabel"
          :disabled="blocked || !canRun"
          @click="ask($event)"
        >
          {{ kind === 'update' ? l['settings.update.install'] : l['settings.remote.regenerate'] }}
        </button>
      </template>
      <button
        v-if="unknown && !locked"
        type="button"
        :data-testid="'query-' + kind"
        class="ctl-button ctl-standard"
        :disabled="!!stage"
        @click="submit(true)"
      >
        {{ t.query }}
      </button>
    </div>
  </div>
  <AlertDialogRoot v-if="stage === 'confirm'" :open="true" @update:open="!$event && close()">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-70 bg-black/50" />
      <AlertDialogContent
        as="dialog"
        open
        class="fixed z-70 inset-0 m-auto h-fit max-h-[90dvh] flex flex-col ui-panel w-108 max-w-[calc(100vw-2rem)] shadow-xl p-4 text-sm text-strong"
      >
        <AlertDialogTitle class="font-semibold text-base">{{ actionLabel }}</AlertDialogTitle>
        <AlertDialogDescription class="my-2 text-chip ui-scroll wrap-anywhere">
          <span class="block">{{ l['common.hostSettings'] }} · {{ props.label }}</span>
          <span
            v-if="kind === 'replay' || kind === 'update'"
            class="block bg-raised px-3 py-2 my-2 rounded-lg tabular-nums"
          >
            {{ kind === 'replay' ? currentSource : state.version }} →
            <b class="text-accent">{{ kind === 'replay' ? source(desired) : state.available }}</b>
          </span>
          <span class="block mt-2">{{ impact }}</span>
        </AlertDialogDescription>
        <footer class="flex flex-wrap items-center justify-end gap-2 pt-3">
          <AlertDialogCancel class="ctl-button ctl-standard" data-testid="command-cancel">{{
            l['common.cancel']
          }}</AlertDialogCancel>
          <button class="ctl-primary ctl-standard" data-testid="command-confirm" @click="submit()">
            {{ actionLabel }}
          </button>
        </footer>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
  <SettingsRecovery
    v-else-if="stage"
    :key="stage"
    :status="stage"
    :label="props.label"
    command
    :locale="locale"
    @resume="resume"
    @cancel="close"
  />
</template>
