<script setup lang="ts">
import { computed } from 'vue'
import {
  AlertDialogRoot,
  AlertDialogContent,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from 'reka-ui'
import { TABLES, text, type Lang } from '@/lib/localeText'
import type { Draft } from './settingsDraft'
import { cleanupRisk, packetRisk, type Risk } from './settingsRisks'
import { settingsText } from './settingsText'

const props = defineProps<{
  draft?: Draft
  widgetCount?: number
  locale: Lang
  request: 'close' | 'switch' | 'apply' | 'revoked'
  risks: Risk[]
  automatic?: string
  devices?: { name: string; description: string }[]
}>()
const emit = defineEmits<{ cancel: []; confirm: [] }>()
const l = computed(() => TABLES[props.locale])
const t = computed(() => settingsText(props.locale))
const revoked = computed(() => props.request === 'revoked')
const applying = computed(() => props.request === 'apply')
const erase = computed(() => !applying.value || props.risks.some(cleanupRisk))
const details = computed<Record<Risk, [string, string]>>(() => ({
  region: [l.value['settings.general.region'], t.value.regionRisk],
  nic: [l.value['settings.capture.nic'], t.value.captureRisk],
  port: [l.value['settings.general.serverPort'], t.value.captureRisk],
  days: [l.value['settings.fights.keep'], t.value.historyRisk],
  save: [l.value['settings.packets.save'], ''],
  folder: [l.value['settings.packets.location'], ''],
  limit: [l.value['settings.packets.keepMode'], ''],
  age: [l.value['settings.packets.days'], ''],
  count: [l.value['settings.packets.files'], ''],
  web: [l.value['settings.remote.enable'], t.value.serviceRisk],
  webPort: [t.value.servicePort, t.value.serviceRisk],
  tailscale: [l.value['settings.remote.tailscale'], t.value.serviceRisk],
  admin: [l.value['settings.remote.admin'], t.value.adminRisk],
}))
function format(key: Risk, value: string | number | boolean) {
  if (key === 'folder' && !value) return t.value.folder
  if (key === 'limit')
    return value === 'age' ? l.value['settings.packets.keepDays'] : l.value['settings.packets.keepFiles']
  if (key === 'count') return value + ' ' + l.value['settings.packets.unitFiles']
  if (key === 'days' || key === 'age') return value + ' ' + l.value['settings.fights.unitDays']
  if (key === 'region')
    return value === 'auto'
      ? l.value['settings.general.auto'] +
          ' (' +
          l.value[props.automatic === 'jp' ? 'common.regionJp' : 'common.regionTw'] +
          ')'
      : value === 'tw'
        ? l.value['common.regionTw']
        : l.value['common.regionJp']
  if (key === 'nic')
    return value === 'auto'
      ? l.value['settings.capture.nicAuto']
      : props.devices
        ? props.devices.find((d) => d.name === value)?.description || String(value)
        : value === 'wifi'
          ? 'Wi-Fi'
          : t.value.ethernet
  if (typeof value === 'boolean') return value ? t.value.on : t.value.off
  return String(value)
}
</script>
<template>
  <AlertDialogRoot :open="true" @update:open="!$event && emit('cancel')">
    <AlertDialogPortal>
      <AlertDialogOverlay class="fixed inset-0 z-70 bg-black/50" />
      <AlertDialogContent
        :as="applying ? 'dialog' : 'div'"
        :open="applying || undefined"
        class="fixed z-70 inset-0 m-auto h-fit max-h-[90dvh] flex flex-col ui-panel w-108 max-w-[calc(100vw-2rem)] shadow-xl p-4 text-sm text-strong"
      >
        <AlertDialogTitle class="flex gap-2 items-center font-semibold text-base">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            class="size-5 text-warn shrink-0"
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-width="2"
          >
            <path d="M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3zM12 9v5m0 3v.1" />
          </svg>
          {{ applying ? t.confirm : revoked ? t.discardHost : t.discard }}
        </AlertDialogTitle>
        <AlertDialogDescription class="my-2 text-chip"
          >{{ !draft ? t.widget : draft.target === 'local' ? l['common.hostSettings'] : t[draft.target] }} ·
          {{
            text(locale, 'barter.changed', {
              n: draft ? (revoked ? draft.hostCount : draft.count) : (widgetCount ?? 0),
            })
          }}
          <span v-if="revoked && draft && draft.count > draft.hostCount" class="block mt-2">{{ t.retainDevice }}</span>
        </AlertDialogDescription>
        <div v-if="applying && draft" class="ui-scroll">
          <div v-for="key in risks" :key="key" class="py-2 border-t border-line">
            <strong>{{ details[key][0] }}</strong>
            <p class="bg-raised px-3 py-2 my-1 rounded-lg tabular-nums wrap-anywhere">
              {{ format(key, draft.base[key]) }} → <b class="text-accent">{{ format(key, draft.value[key]) }}</b>
            </p>
            <p v-if="details[key][1]" class="text-chip">{{ details[key][1] }}</p>
          </div>
          <p v-if="risks.some(packetRisk)" class="text-chip mb-2 wrap-anywhere">
            <strong
              >{{ format('folder', draft.value.folder) }} ·
              {{
                draft.value.limit === 'age' ? format('age', draft.value.age) : format('count', draft.value.count)
              }}</strong
            >
            <span class="block">{{ t.packetsRisk }}</span>
          </p>
          <p class="text-muted text-xs">{{ t.other }} · {{ draft.count - risks.length }}</p>
        </div>
        <footer class="flex flex-wrap items-center justify-end gap-2 pt-3">
          <AlertDialogCancel class="ctl-button ctl-standard" data-testid="continue">{{
            applying || revoked ? l['common.cancel'] : t.continue
          }}</AlertDialogCancel>
          <button
            :class="erase ? 'danger' : 'ctl-primary'"
            class="ctl-standard"
            :data-testid="applying ? 'confirm' : 'discard'"
            @click="emit('confirm')"
          >
            {{
              applying
                ? erase
                  ? t.cleanup
                  : l['barter.apply']
                : revoked
                  ? t.discardHostOnly
                  : request === 'close'
                    ? t.discardClose
                    : t.discardSwitch
            }}
          </button>
        </footer>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>
<style scoped>
.danger {
  @apply ctl-focus bg-bad text-panel font-semibold rounded-lg px-3 cursor-pointer hover:brightness-110;
}
</style>
