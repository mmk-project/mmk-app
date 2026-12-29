<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Toggle,
  SliderRoot,
  SliderTrack,
  SliderRange,
  SliderThumb,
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
import Icon from './Icon.vue'
import { t } from '@/lib/i18n'
import { dur } from '@/lib/format'
import type { Replay } from '@/lib/replayClock'

const props = defineProps<{ replay: Replay }>()
const emit = defineEmits<{ toggle: []; speed: [speed: number]; seek: [time: number]; follow: [] }>()
const preview = ref<number | null>(null)
const end = computed(() => props.replay.end ?? 0)
const position = computed(() => Math.min(end.value, preview.value ?? props.replay.at))
const clock = computed(() => dur(position.value) + ' / ' + dur(end.value))
let dragging = false
function done() {
  dragging = false
  preview.value = null
}
function commit([seconds]: number[]) {
  done()
  if (seconds != null) emit('seek', Math.min(end.value, seconds))
}
</script>
<template>
  <div
    role="group"
    :aria-label="t('settings.packets.replayStart')"
    class="flex shrink-0 items-center flex-wrap px-2 py-1 gap-1 sm:gap-3 bg-raised border-t border-line-strong text-xs"
  >
    <strong class="text-accent max-sm:hidden">{{ t('settings.packets.replayStart') }}</strong>
    <Toggle
      data-testid="play"
      class="ctl-icon ctl-focus rounded-lg grid place-items-center bg-[var(--colors-primary)] text-on-accent cursor-pointer"
      :model-value="replay.playing"
      :title="replay.playing ? t('replay.pause') : t('replay.play')"
      :aria-label="t('replay.play')"
      @update:model-value="emit('toggle')"
    >
      <Icon :name="replay.playing ? 'pause' : 'play'" :size="16" />
    </Toggle>
    <SliderRoot
      data-testid="seek"
      class="flex flex-1 touch-none items-center relative ctl-standard min-w-10"
      :min="0"
      :max="Math.ceil(end * 10) / 10 || 1"
      :step="0.1"
      :disabled="!end"
      :model-value="[position]"
      @pointerdown.capture="dragging = true"
      @pointercancel="done"
      @lostpointercapture="done"
      @update:model-value="
        (values) => {
          if (dragging) preview = values?.[0] ?? null
        }
      "
      @value-commit="commit"
    >
      <SliderTrack class="relative h-1.5 rounded-full flex-1 bg-line-strong">
        <SliderRange class="absolute h-full rounded-full bg-accent" />
      </SliderTrack>
      <SliderThumb
        data-testid="position"
        :aria-label="t('replay.replayPosition')"
        :aria-valuetext="clock"
        class="ctl-focus block rounded-full size-4 border-2 border-panel bg-accent"
      />
    </SliderRoot>
    <span data-testid="clock" class="font-mono whitespace-nowrap">{{ clock }}</span>
    <SelectRoot :model-value="String(replay.speed)" @update:model-value="(v) => v && emit('speed', Number(v))">
      <SelectTrigger
        data-testid="speed"
        class="ctl-field ctl-standard gap-1 px-1 text-xs cursor-pointer"
        :aria-label="t('replay.replaySpeed')"
      >
        <SelectValue /><UiIcon name="chevron" :size="12" />
      </SelectTrigger>
      <SelectPortal
        ><SelectContent
          class="pop z-50 overflow-auto max-h-[var(--reka-select-content-available-height)]"
          position="popper"
          :side-offset="4"
          :collision-padding="6"
        >
          <SelectViewport>
            <SelectItem
              v-for="n in [1, 2, 4, 8, 16]"
              :key="n"
              :value="String(n)"
              class="ctl-option flex gap-2 items-center px-3 cursor-pointer data-[highlighted]:bg-hover"
            >
              <SelectItemText>{{ t('common.times', { n }) }}</SelectItemText><SelectItemIndicator
                >✓</SelectItemIndicator
              >
            </SelectItem>
          </SelectViewport>
        </SelectContent></SelectPortal
      >
    </SelectRoot>
    <button
      :aria-label="t('replay.backLive')"
      :title="t('replay.backLive')"
      class="ctl-action max-sm:ctl-icon sm:(ctl-standard px-2)"
      @click="emit('follow')"
    >
      <Icon name="stop" :size="14" /><span class="max-sm:hidden">{{ t('replay.backLive') }}</span>
    </button>
  </div>
</template>
