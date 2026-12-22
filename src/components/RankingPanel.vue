<script setup lang="ts">
import { computed, ref } from 'vue'
import { t } from '@/lib/i18n'
import { usePersisted } from '@/lib/persisted'

const props = defineProps<{ page: 'meter' | 'analysis' }>()
const DEFAULT = 4
const clamp = (n: number) => Math.max(2, Math.min(20, Math.round(n)))
const saved = usePersisted('mmk.' + props.page + '.rows', DEFAULT)
const preview = ref<number | null>(null)
const rows = computed(() => preview.value ?? clamp(saved.value))

function drag(e: PointerEvent) {
  if (e.button !== 0 || !e.isPrimary) return
  const handle = e.currentTarget as HTMLElement
  const start = rows.value
  const height = parseFloat(getComputedStyle(handle).lineHeight)
  handle.setPointerCapture(e.pointerId)
  handle.onpointermove = move => {
    if (move.pointerId === e.pointerId) preview.value = clamp(start + (move.clientY - e.clientY) / height)
  }
  handle.onlostpointercapture = () => {
    if (preview.value != null) saved.value = preview.value
    preview.value = null
    handle.onpointermove = handle.onlostpointercapture = null
  }
}
</script>

<template>
  <div relative min-w-0 :style="{ '--rank-rows': rows }">
    <slot />
    <div
      role="separator" tabindex="0" aria-orientation="horizontal"
      :aria-label="t('meter.resizeHint')" :title="t('meter.resizeHint')"
      :aria-valuenow="rows" :aria-valuemin="2" :aria-valuemax="20"
      class="group -bottom-3" absolute inset-x-0 grid place-items-center h-4 z-3 cursor-row-resize touch-none
      style="line-height: var(--combat-row)"
      @pointerdown.prevent="drag" @dblclick="saved = DEFAULT"
      @keydown.up.prevent="saved = clamp(rows - 1)" @keydown.down.prevent="saved = clamp(rows + 1)"
      @keydown.enter.prevent="saved = DEFAULT"
    >
      <i w-11 h-1 rounded-full bg-line transition-colors class="group-hover:bg-muted group-active:bg-muted"></i>
    </div>
  </div>
</template>
