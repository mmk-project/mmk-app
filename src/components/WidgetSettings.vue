<script setup lang="ts">
import DialogPanel from './DialogPanel.vue'
import DialogHeader from './DialogHeader.vue'
import TabStrip from './TabStrip.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  DialogRoot,
  DialogClose,
  TabsRoot,
  TabsContent,
} from 'reka-ui'
import { TABLES, text, type Lang } from '@/lib/localeText'
import type { OverlayConfig } from '@/types'
import { settingsText } from './settingsText'
import SettingsConfirm from './SettingsConfirm.vue'
import WidgetFields from './WidgetFields.vue'
import {
  limits,
  tabs,
  widgetDraft,
  nativePlacement,
  type WidgetChange,
  snapshot,
  widgetText,
  type WidgetTab,
  type WidgetConfig,
} from './widgets'

const props = defineProps<{
  locale: Lang
  tab: WidgetTab
  saved: WidgetConfig
  native: OverlayConfig
  busy?: 'apply' | 'pin'
}>()
const emit = defineEmits<{
  apply: [settings: WidgetChange]
  tab: [tab: WidgetTab]
  close: []
}>()
const draft = widgetDraft(props.saved)
const { value, count } = draft
const l = computed(() => TABLES[props.locale])
const t = computed(() => settingsText(props.locale))
const labels = computed(() => widgetText(props.locale))
let placement: ReturnType<typeof nativePlacement> | undefined
onBeforeUnmount(() => placement?.close())
const confirm = ref(false)
const root = ref<HTMLElement>()
const applied = ref(0)
watch(count, (n) => {
  if (n) applied.value = 0
})
function place() {
  const widget = props.tab
  if (props.busy || widget === 'general' || !value[widget].enabled || placement?.widget === widget) return
  placement?.close()
  placement = nativePlacement(widget, value, props.native, (pin) => {
    placement = undefined
    if (pin) emit('apply', pin)
  })
}
function positionKey(event: KeyboardEvent) {
  if (placement?.widget === props.tab) placement.keydown(event)
}
function close() {
  if (props.busy) return
  if (count.value) confirm.value = true
  else emit('close')
}
function apply() {
  if (!count.value || confirm.value || props.busy) return
  const invalid = draft.validate()
  if (invalid) {
    emit('tab', limits[invalid][2])
    requestAnimationFrame(() => root.value?.querySelector<HTMLElement>('[data-testid=' + invalid + ']')?.focus())
    return
  }
  applied.value = count.value
  emit('apply', snapshot(value))
}
defineExpose({requestClose: close})
</script>
<template>
  <DialogRoot :open="true" @update:open="!$event && close()">
    <DialogPanel class="flex flex-col" @close-auto-focus.prevent>
      <div ref="root" :inert="busy === 'apply'" class="flex flex-col h-full">
        <DialogHeader icon="window" :title="t.widget" :close-label="l['common.close']" />
        <TabsRoot
          :model-value="tab"
          class="flex flex-col flex-1 min-h-0"
          @update:model-value="emit('tab', $event as WidgetTab)"
        >
          <TabStrip :tabs="tabs" :settings-tab="tab" :aria-label="t.widget" v-slot="{ item }">
            {{ labels[item] }}
          </TabStrip>
          <TabsContent v-for="id in tabs" :key="id" :value="id" class="ui-scroll flex-1 ui-focus">
            <WidgetFields :draft="draft" :tab="id" :locale="locale" @place="place" @position-key="positionKey" />
          </TabsContent>
        </TabsRoot>
        <footer class="ui-dialog-footer">
          <p
            data-testid="changes"
            role="status"
            class="flex-1 text-xs wrap-anywhere"
            :class="count ? 'text-accent' : 'text-muted'"
          >
            {{
              count
                ? text(locale, 'barter.changed', { n: count })
                : applied
                  ? text(locale, 'barter.applied', { n: applied })
                  : t.unchanged
            }}
          </p>
          <button
            data-testid="apply"
            class="ctl-primary ctl-standard"
            :disabled="!count || !!busy"
            @click="apply"
          >
            {{ l['barter.apply'] }}
          </button>
          <DialogClose class="ctl-button ctl-standard" data-testid="close-settings">
            {{ l['common.close'] }}
          </DialogClose>
        </footer>
      </div>
      <SettingsConfirm
        v-if="confirm"
        request="close"
        :widget-count="count"
        :locale="locale"
        :risks="[]"
        @cancel="confirm = false"
        @confirm="emit('close')"
      />
    </DialogPanel>
  </DialogRoot>
</template>
