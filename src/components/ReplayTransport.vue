<script setup lang="ts">
import ValueSlider from './ValueSlider.vue'
import ChoiceSelect from './ChoiceSelect.vue'
import { computed, ref } from 'vue'
import {
  Toggle,
} from 'reka-ui'
import UiIcon from './UiIcon.vue'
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
function commit(seconds: number) {
  done()
  emit('seek', Math.min(end.value, seconds))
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
      <UiIcon :name="replay.playing ? 'pause' : 'play'" :size="16" />
    </Toggle>
    <ValueSlider
      data-testid="seek"
      class="min-w-10"
      :min="0"
      :max="Math.ceil(end * 10) / 10 || 1"
      :step="0.1"
      :disabled="!end"
      :model-value="position"
      thumb-id="position"
      :label="t('replay.replayPosition')"
      :value-text="clock"
      @pointerdown.capture="dragging = true"
      @pointercancel="done"
      @lostpointercapture="done"
      @update:model-value="
        (seconds) => {
          if (dragging) preview = seconds
        }
      "
      @value-commit="commit"
    />
    <span data-testid="clock" class="font-mono whitespace-nowrap">{{ clock }}</span>
    <ChoiceSelect
      :model-value="String(replay.speed)"
      menu-class="z-50"
      :arrow-size="12"
      data-testid="speed"
      class="gap-1 px-1 text-xs"
      :aria-label="t('replay.replaySpeed')"
      :choices="[1, 2, 4, 8, 16].map((n) => ({ value: String(n), text: t('common.times', { n }) }))"
      @update:model-value="(v) => v && emit('speed', Number(v))"
    />
    <button
      :aria-label="t('replay.backLive')"
      :title="t('replay.backLive')"
      class="ctl-action max-sm:ctl-icon sm:(ctl-standard px-2)"
      @click="emit('follow')"
    >
      <UiIcon name="stop" :size="14" /><span class="max-sm:hidden">{{ t('replay.backLive') }}</span>
    </button>
  </div>
</template>
