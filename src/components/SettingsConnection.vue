<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue'
import { adopt, parseLink, verifyLink, useScanner } from '@/lib/scanLink'
import {
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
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

const props = defineProps<{ locale: Lang; initial?: boolean }>()
const emit = defineEmits<{ close: []; connect: [address: string] }>()
const t = computed(() => settingsText(props.locale))
const address = ref('')
const invalid = ref(false)
const checking = ref(false)
const camera = ref(false)
const verification = new AbortController()
onBeforeUnmount(() => verification.abort())
const { video, error, start, stop } = useScanner((text) => {
  if (!parseLink(text)) return false
  stop()
  camera.value = false
  address.value = text
  error.value = ''
  invalid.value = false
  return true
})
function scan() {
  invalid.value = false
  if (!camera.value) {
    camera.value = true
    void start()
  }
}
async function connect() {
  if (checking.value) return
  const value = address.value.trim()
  stop()
  camera.value = false
  error.value = ''
  const link = parseLink(value)
  if (!link) {
    invalid.value = true
    return
  }
  checking.value = true
  const ok = props.initial ? await adopt(link) : (await verifyLink(link, location, verification.signal)) !== null
  if (verification.signal.aborted) return
  checking.value = false
  if (!ok) invalid.value = true
  else if (!props.initial) emit('connect', link.url.href)
}
</script>
<template>
  <DialogRoot :open="true" @update:open="!$event && !(initial && checking) && emit('close')">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-60 bg-black/50" />
      <DialogContent
        class="fixed z-60 inset-0 m-auto h-fit max-h-[90dvh] ui-scroll ui-panel w-100 max-w-[calc(100vw-2rem)] p-4 text-sm text-strong shadow-xl"
      >
        <DialogTitle class="font-semibold text-base">{{ t.reconnect }}</DialogTitle>
        <DialogDescription class="my-2 text-chip">{{ TABLES[locale]['viewerSettings.rescanHint'] }}</DialogDescription>
        <video
          v-if="camera"
          ref="video"
          playsinline
          muted
          class="aspect-square w-full rounded-lg bg-black object-cover"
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
              type="button"
              class="ctl-button ctl-standard mr-auto"
              data-testid="scan"
              :disabled="checking"
              @click="scan"
            >
              {{ TABLES[locale]['viewerSettings.scan'] }}
            </button>
            <DialogClose :disabled="initial && checking" type="button" class="ctl-button ctl-standard">{{
              t.returnLink
            }}</DialogClose>
            <button type="submit" class="ctl-primary ctl-standard" data-testid="stage-link" :disabled="checking">
              {{ checking ? t.waiting : t.connect }}
            </button>
          </footer>
        </FormRoot>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
