<script setup lang="ts">
import DialogPanel from './DialogPanel.vue'
import { computed, ref, onBeforeUnmount } from 'vue'
import { parseLink, verifyLink, useScanner, type ScannedLink } from '@/lib/scanLink'
import {
  DialogRoot,
  DialogTitle,
  DialogDescription,
  DialogClose,
  FormRoot,
  FieldRoot,
  FieldLabel,
  FieldControl,
  FieldError,
} from 'reka-ui'
import { TABLES, type Lang } from '@/lib/localeText'
import { settingsText } from './settingsText'

const props = defineProps<{ locale: Lang; activate?: (link: ScannedLink) => Promise<boolean> }>()
const emit = defineEmits<{ close: []; connect: [address: string] }>()
const t = computed(() => settingsText(props.locale))
const address = ref('')
const invalid = ref(false)
const checking = ref(false)
const verification = new AbortController()
onBeforeUnmount(() => verification.abort())
const { video, active, error, start, stop } = useScanner((text) => {
  if (!parseLink(text)) return false
  address.value = text
  error.value = ''
  invalid.value = false
  return true
})
function focusDialog(event: Event) {
  const panel = event.target as HTMLElement
  panel.focus({ preventScroll: true })
}
function scan() {
  invalid.value = false
  void start()
}
async function connect() {
  if (checking.value) return
  const value = address.value.trim()
  stop()
  error.value = ''
  const link = parseLink(value)
  if (!link) {
    invalid.value = true
    return
  }
  checking.value = true
  const activate = props.activate
  const ok = activate ? await activate(link) : (await verifyLink(link, location, verification.signal)) !== null
  if (verification.signal.aborted) return
  checking.value = false
  if (!ok) invalid.value = true
  else if (activate) emit('close')
  else emit('connect', link.url.href)
}
</script>
<template>
  <DialogRoot :open="true" @update:open="!$event && !(activate && checking) && emit('close')">
    <DialogPanel
      variant="connection"
      :class="{ 'short:(w-168 grid grid-cols-[minmax(0,1fr)_minmax(14rem,1fr)] items-center gap-x-4)': active }"
      @open-auto-focus.prevent="focusDialog"
    >
      <DialogTitle class="font-semibold text-base">{{ t.reconnect }}</DialogTitle>
      <DialogDescription class="my-2 text-chip">{{ TABLES[locale]['viewerSettings.rescanHint'] }}</DialogDescription>
      <video
        v-if="active"
        ref="video"
        playsinline
        muted
        class="aspect-square w-full rounded-lg bg-black object-cover short:([grid-area:1/1/5/2] max-w-[calc(var(--dialog-height)*0.7)] justify-self-center)"
      ></video>
      <p v-if="error" class="text-bad" role="alert">{{ TABLES[locale][error] }}</p>
      <FormRoot @form-submit="connect">
        <FieldRoot name="address" :invalid="invalid">
          <FieldLabel class="block">{{ t.address }}</FieldLabel>
          <FieldControl
            v-model="address"
            data-testid="address"
            type="password"
            :disabled="checking"
            autocomplete="off"
            :spellcheck="false"
            :placeholder="TABLES[locale]['scan.pasteLink']"
            class="ctl-field ctl-standard w-full px-2 my-1"
            @input="invalid = false"
          />
          <FieldError role="alert" class="text-bad">{{ t.verifyError }}</FieldError>
        </FieldRoot>
        <footer class="flex flex-wrap items-center justify-end gap-2 mt-3">
          <button
            v-if="!active"
            type="button"
            class="ctl-button ctl-standard mr-auto"
            data-testid="scan"
            :disabled="checking"
            @click="scan"
          >
            {{ error ? t.retry : TABLES[locale]['viewerSettings.scan'] }}
          </button>
          <DialogClose :disabled="!!activate && checking" type="button" class="ctl-button ctl-standard">{{
            t.returnLink
          }}</DialogClose>
          <button type="submit" class="ctl-primary ctl-standard" data-testid="stage-link" :disabled="checking">
            {{ checking ? t.waiting : t.connect }}
          </button>
        </footer>
      </FormRoot>
    </DialogPanel>
  </DialogRoot>
</template>
