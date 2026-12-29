<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogTitle,
  DialogClose,
  TabsRoot,
  TabsList,
  TabsTrigger,
  TabsContent,
} from 'reka-ui'
import UiIcon from './UiIcon.vue'
import Icon from './Icon.vue'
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
  type WidgetPin,
  snapshot,
  widgetText,
  type Widget,
  type WidgetTab,
  type WidgetConfig,
} from './widgets'

const props = defineProps<{
  locale: Lang
  tab: WidgetTab
  saved: WidgetConfig
  native: OverlayConfig
  busy?: boolean
}>()
const emit = defineEmits<{
  apply: [settings: WidgetChange]
  tab: [tab: WidgetTab]
  close: []
  stage: [active: boolean]
}>()
const draft = widgetDraft(props.saved)
const { value, count } = draft
const l = computed(() => TABLES[props.locale])
const t = computed(() => settingsText(props.locale))
const labels = computed(() => widgetText(props.locale))
const placing = ref<Widget>()
watch(
  placing,
  (widget, _, cleanup) => {
    if (!widget) return
    emit('stage', true)
    const cancel = nativePlacement(widget, value, props.native, finish)
    cleanup(() => {
      cancel()
      emit('stage', false)
    })
  },
  { flush: 'sync' },
)
const confirm = ref(false)
const root = ref<HTMLElement>()
const applied = ref(0)
watch(count, (n) => {
  if (n) applied.value = 0
})
function place() {
  if (props.tab !== 'general' && value[props.tab].enabled) placing.value = props.tab
}
async function finish(pin?: WidgetPin) {
  if (!placing.value) return
  placing.value = undefined
  if (pin) emit('apply', pin)
  await nextTick()
  root.value?.querySelector<HTMLElement>('[data-testid=position]')?.focus({ preventScroll: true })
}
function close() {
  if(props.busy) return
  if (placing.value) return finish()
  if (count.value) confirm.value = true
  else emit('close')
}
function apply() {
  if (!count.value || confirm.value || placing.value) return
  const invalid = draft.validate()
  if (invalid) {
    emit('tab', limits[invalid][2])
    requestAnimationFrame(() => root.value?.querySelector<HTMLElement>('[data-testid=' + invalid + ']')?.focus())
    return
  }
  applied.value = count.value
  emit('apply', snapshot(value))
}
watch(
  () => props.tab,
  () =>
    nextTick(() =>
      root.value?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    ),
  { immediate: true },
)
defineExpose({requestClose: close})
</script>
<template>
  <DialogRoot :open="true" @update:open="!$event && close()">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/45" />
      <DialogContent
        :aria-describedby="undefined"
        class="settings fixed inset-0 z-50 m-auto flex flex-col bg-panel text-strong text-sm overflow-hidden outline-none border border-line-strong rounded-xl shadow-xl"
        @close-auto-focus.prevent
      >
        <div ref="root" :inert="busy" class="flex flex-col h-full">
          <header class="flex items-center gap-2 border-b border-line px-3 py-1.5 shrink-0">
            <Icon name="window" class="text-muted" />
            <DialogTitle class="font-semibold flex-1">{{ t.widget }}</DialogTitle>
            <DialogClose
              class="ctl-focus ctl-icon grid place-items-center cursor-pointer text-muted hover:text-strong"
              :aria-label="l['common.close']"
              ><UiIcon name="close" :size="20"
            /></DialogClose>
          </header>
          <TabsRoot
            :model-value="tab"
            :inert="!!placing"
            class="flex flex-col flex-1 min-h-0"
            @update:model-value="emit('tab', $event as WidgetTab)"
          >
            <TabsList
              class="flex ctl-tabs shrink-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none] shadow-[inset_0_-1px_0_var(--colors-line)]"
              :aria-label="t.widget"
            >
              <TabsTrigger
                v-for="id in tabs"
                :key="id"
                :value="id"
                :data-testid="'tab-' + id"
                class="ctl-tab shrink-0"
                >{{ labels[id] }}</TabsTrigger
              >
            </TabsList>
            <TabsContent v-for="id in tabs" :key="id" :value="id" class="ui-scroll flex-1 ui-focus">
              <WidgetFields :draft="draft" :tab="id" :locale="locale" @place="place" />
            </TabsContent>
          </TabsRoot>
          <footer class="flex items-center gap-2 shrink-0 px-3 py-2 border-t border-line">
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
            <button data-testid="apply" class="ctl-primary ctl-standard" :disabled="!count || busy || !!placing" @click="apply">
              {{ l['barter.apply'] }}
            </button>
            <DialogClose class="ctl-button ctl-standard" :data-testid="placing ? 'cancel-placement' : 'close-settings'">{{
              placing ? l['common.cancel'] : l['common.close']
            }}</DialogClose>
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
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
<style scoped src="./settingsWindow.css"></style>
