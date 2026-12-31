<script setup lang="ts">
import ConfirmDialog from './ConfirmDialog.vue'
import { computed } from 'vue'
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
  <ConfirmDialog
    :native="applying"
    warning
    :title="applying ? t.confirm : revoked ? t.discardHost : t.discard"
    :cancel="applying || revoked ? l['common.cancel'] : t.continue"
    cancel-test-id="continue"
    @cancel="emit('cancel')"
  >
    <template #description
      >{{ !draft ? t.widget : draft.target === 'local' ? l['common.hostSettings'] : t[draft.target] }} ·
      {{
        text(locale, 'barter.changed', {
          n: draft ? (revoked ? draft.hostCount : draft.count) : (widgetCount ?? 0),
        })
      }}
      <span v-if="revoked && draft && draft.count > draft.hostCount" class="block mt-2">{{ t.retainDevice }}</span>
    </template>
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
    <template #actions>
      <button
        :class="erase ? 'ctl-danger' : 'ctl-primary'"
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
    </template>
  </ConfirmDialog>
</template>
