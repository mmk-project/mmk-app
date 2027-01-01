<script setup lang="ts">
import RadioOption from './RadioOption.vue'
import OptionSwitch from './OptionSwitch.vue'
import QuantityField from './QuantityField.vue'
import ChoiceSelect from './ChoiceSelect.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  EditableRoot,
  EditableArea,
  EditablePreview,
  EditableInput,
  FieldRoot,
  FieldDescription,
  FieldLabel,
  FieldError,
  FormRoot,
  RadioGroupRoot,
} from 'reka-ui'
import UiIcon from './UiIcon.vue'
import { TABLES, text, type Lang } from '@/lib/localeText'
import { bounds, type Draft, type Tab } from './settingsDraft'
import { settingsGroups, settingsNumbers, type Capabilities } from './settingsFields'
import CommandActions from './CommandActions.vue'
import NotificationFields from './NotificationFields.vue'
import RiftSchedule from './RiftSchedule.vue'
import type { SettingsOperations } from './settingsOperations'
import { settingsText } from './settingsText'

const props = defineProps<{
  draft: Draft
  frozen: boolean
  canTrial: boolean
  canLink: boolean
  conflict: string
  operations: SettingsOperations
  locale: Lang
  tab: Tab
  caps: Capabilities
  phone: boolean
  awake: boolean
  testNic: (nic: string) => Promise<boolean>
}>()
const emit = defineEmits<{
  notify: [title: string]
  action: [action: 'test-push' | 'resetZoom' | 'reconnect' | 'trial' | 'qr-web']
  awake: [value: boolean]
}>()
const l = computed(() => TABLES[props.locale])
const t = computed(() => settingsText(props.locale))
const groups = computed(() =>
  settingsGroups(
    props.tab,
    props.draft.target,
    props.locale,
    props.caps,
    !props.phone,
    props.canTrial,
    props.canLink,
    props.operations.devices,
  ),
)
const locked = computed(() => props.draft.target === 'host' && ['dev', 'web', 'about'].includes(props.tab))
const forcedReplay = computed(() => props.operations.commands.forcedReplay)
const testing = ref(false)
const result = ref('')
let request = 0
function invalidate() {
  request++
  testing.value = false
  result.value = ''
}
watch(() => props.draft.value.nic, invalidate, { flush: 'sync' })
onBeforeUnmount(invalidate)
async function test() {
  if (testing.value || props.draft.target !== 'local') return
  const id = ++request
  const key = String(props.draft.value.nic)
  testing.value = true
  result.value = ''
  const traffic = await props.testNic(key).catch(() => undefined)
  if (id !== request) return
  testing.value = false
  if (traffic === undefined) {
    result.value = t.value.checkError
    return
  }
  const selected = props.operations.devices?.find((device) => device.name === key)
  const name = props.operations.devices
    ? key === 'auto'
      ? t.value.autoNic
      : selected?.description || key
    : key === 'wifi'
      ? 'Wi-Fi'
      : t.value.ethernet
  result.value = traffic
    ? text(props.locale, 'settings.capture.traffic', { names: name })
    : name + ' · ' + l.value['settings.capture.noTraffic']
}
async function openFolder() {
  if (!(await props.operations.openFolder())) {
    emit('notify', t.value.folderError)
    return
  }
  emit('notify', String(props.draft.base.folder || t.value.folder))
}
const { numberField, error } = settingsNumbers(props, bounds)
</script>
<template>
  <p v-if="locked" class="ui-empty">{{ l['settings.general.hostOnly'] }}</p>
  <component :is="tab === 'web' || locked ? 'div' : FormRoot" @submit.prevent>
    <fieldset
      v-for="group in groups"
      :disabled="frozen"
      :inert="frozen"
      :key="group.title"
      class="min-w-0"
      :aria-label="group.title"
    >
      <h2 class="ctl-setting-title">
        <UiIcon :name="group.icon" class="text-accent" :size="16" />{{ group.title }}
        <small v-if="group.deviceOnly" class="ml-auto text-xs font-normal text-muted">{{ t.deviceOnly }}</small>
      </h2>
      <template v-for="row in group.rows" :key="row.key">
        <template v-if="(row.key === 'age' || row.key === 'count') && draft.value.limit !== row.key" />
        <NotificationFields v-else-if="row.kind === 'delivery'" :section="row.key" :draft="draft" :locale="locale" />
        <CommandActions
          v-else-if="row.kind === 'command'"
          :locale="locale"
          :kind="row.key"
          :label="row.label"
          :operations="operations"
          :locked="locked"
          :effective="draft.base"
          :capturing="caps.capturing"
          @notify="emit('notify', $event)"
        />
        <p v-else-if="row.key === 'push' && caps.push === 'unknown'" class="ctl-setting-row">
          {{ row.label }} · {{ t.pushUnknown }}
        </p>
        <label v-else-if="row.kind === 'switch'" class="ctl-setting-row cursor-pointer" :class="{ 'border-b-0': row.key === 'abyss' }">
          <span class="ctl-setting-copy"
            >{{ row.label
            }}<small v-if="row.key === 'allow' && forcedReplay">{{
              text(locale, forcedReplay.value ? 'settings.dev.forcedOn' : 'settings.dev.forcedOff', {
                var: forcedReplay.var,
              })
            }}</small
            ><small v-else-if="row.key === 'allow' && conflict" role="alert" class="text-bad">{{ conflict }}</small
            ><small v-else-if="row.hint">{{ row.hint }}</small></span
          >
          <OptionSwitch
            class="ml-auto"
            :data-testid="row.key"
            :aria-label="row.label"
            :model-value="
              row.key === 'awake'
                ? awake
                : row.key === 'allow' && forcedReplay
                  ? forcedReplay.value
                  : !!draft.value[row.key]
            "
            :disabled="
              (row.disabled && !(row.key === 'push' && draft.changed('push'))) ||
              (row.key === 'allow' && (!!forcedReplay || (!!draft.value.allow && !!operations.commands.playing))) ||
              locked ||
              (row.key !== 'awake' && !draft.enabled(row.key))
            "
            @update:model-value="row.key === 'awake' ? emit('awake', $event) : draft.set(row.key, $event)"
          />
        </label>
        <component
          v-else-if="row.kind === 'select' || row.kind === 'number'"
          :is="row.key === 'webPort' ? 'div' : FieldRoot"
          :name="row.key"
          :invalid="row.kind === 'number' && !!draft.errors[row.key]"
          class="ctl-setting-row"
        >
          <div class="ctl-setting-copy">
            <span v-if="row.key === 'webPort'">{{ row.label }}</span>
            <FieldLabel v-else :for="'cfg-' + row.key">{{ row.label }}</FieldLabel>
            <small v-if="row.key === 'nic'" data-testid="nic-result" role="status">{{
              testing
                ? l['settings.capture.detecting']
                : result || (draft.value.nic === 'auto' && !operations.devices ? t.autoNic : '')
            }}</small>
            <template v-else-if="row.kind === 'number' && error(row.key)">
              <component
                :is="row.key === 'webPort' ? 'small' : FieldError"
                :id="'err-' + row.key"
                class="text-bad text-xs"
                role="alert"
                >{{ error(row.key) }}</component
              >
            </template>
            <component
              :is="row.key === 'webPort' ? 'small' : FieldDescription"
              v-else-if="row.hint"
              :id="'help-' + row.key"
              class="text-xs text-muted"
              >{{ row.hint }}</component
            >
          </div>
          <div v-if="row.kind === 'select'" class="ml-auto min-w-0 max-w-full flex items-center gap-2">
            <button
              v-if="row.key === 'nic'"
              type="button"
              class="ctl-button ctl-standard"
              data-testid="test-nic"
              :disabled="testing"
              @click="test"
            >
              {{ l['settings.capture.nicTest'] }}
            </button>
            <ChoiceSelect
              setting
              :id="'cfg-' + row.key"
              :aria-label="row.label"
              :data-testid="row.key"
              class="px-2 gap-1 w-39 justify-between"
              :disabled="locked || !draft.enabled(row.key)"
              :model-value="String(draft.value[row.key])"
              :choices="row.choices"
              @update:model-value="draft.set(row.key, String($event))"
            />
          </div>
          <QuantityField
            v-else-if="row.kind === 'number'"
            v-bind="numberField(row.key)"
            :id="'cfg-' + row.key"
            :name="row.label"
            :unit="row.unit"
            :description="(draft.errors[row.key] ? 'err-' : 'help-') + row.key"
            :readonly="locked"
            :disabled="!locked && !draft.enabled(row.key)"
            class="ml-auto scroll-my-1"
          />
        </component>
        <div v-else class="ctl-setting-row">
          <div class="ctl-setting-copy">
            {{ row.label }}<small v-if="row.hint">{{ row.hint }}</small>
            <small v-if="row.key === 'reconnect' && draft.changed('link')">{{ t.staged }}</small>
          </div>
          <EditableRoot
            v-if="row.kind === 'folder'"
            class="min-w-0 w-full"
            :disabled="locked"
            :model-value="locked ? '' : String(draft.value.folder)"
            :placeholder="locked ? l['settings.general.hostOnly'] : t.folder"
            activation-mode="focus"
            submit-mode="both"
            @update:model-value="draft.set('folder', $event.trim())"
          >
            <EditableArea class="block min-w-0">
              <EditablePreview
                data-testid="folder-preview"
                :aria-label="row.label"
                class="ctl-field ctl-standard px-2 w-full truncate cursor-text"
              />
              <EditableInput
                data-testid="folder"
                :aria-label="row.label"
                class="ctl-field ctl-standard px-2 w-full"
                @keydown.esc.stop
              />
            </EditableArea>
          </EditableRoot>
          <button
            v-else-if="row.kind === 'openFolder'"
            type="button"
            class="ml-auto ctl-button ctl-standard"
            data-testid="open-folder"
            :disabled="locked"
            @click="openFolder"
          >
            {{ t.open }}
          </button>
          <RadioGroupRoot
            v-else-if="row.kind === 'radio'"
            :aria-label="row.label"
            :model-value="String(draft.value[row.key])"
            orientation="horizontal"
            class="ml-auto flex items-center flex-wrap justify-end gap-x-4"
            @update:model-value="draft.set(row.key, String($event))"
          >
            <RadioOption v-for="opt in row.choices" :key="opt.value" :value="opt.value">{{ opt.text }} </RadioOption>
          </RadioGroupRoot>
          <button
            v-else-if="row.kind === 'action'"
            type="button"
            class="ml-auto ctl-button ctl-standard"
            :data-testid="row.key"
            :disabled="row.disabled"
            @click="emit('action', row.key)"
          >
            {{ row.button }}
          </button>
          <span v-else-if="row.kind === 'info'" class="ml-auto">{{
            row.key === 'version' && draft.target === 'local' ? operations.commands.version : row.value
          }}</span>
        </div>
        <RiftSchedule v-if="row.key === 'abyss'" compact class="px-3 pb-2 border-b border-line" />
        <div v-if="row.key === 'push'" class="ctl-setting-row">
          <button
            type="button"
            class="ml-auto ctl-button ctl-standard"
            :disabled="!draft.base.push || caps.push !== 'available'"
            data-testid="test-push"
            @click="emit('action', 'test-push')"
          >
            {{ l['viewerSettings.testPush'] }}
          </button>
        </div>
      </template>
    </fieldset>
  </component>
</template>
