<script setup lang="ts">
// The compact launcher opens the same button row as the full sidebar.
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import Icon from '@/components/Icon.vue'
import { t } from '@/lib/i18n'
import { useZoom } from '@/lib/zoom'

defineProps<{ compact?: boolean; tall?: boolean }>()
const zoom = useZoom()
</script>

<template>
  <PopoverRoot v-if="compact">
    <PopoverTrigger
      class="nav-item justify-center"
      h-10
      :title="t('zoom.title', { n: zoom.percent.value })"
      :aria-label="t('zoom.label')"
    >
      <Icon name="zoom" :size="20" />
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        side="right"
        align="end"
        :side-offset="8"
        :collision-padding="8"
        class="pop"
        z-50
        p-1
        w-44
        shadow-xl
        shadow-black
      >
        <ZoomControl />
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
  <div v-else role="group" :aria-label="t('zoom.label')" flex items-center gap-1 data-zoom>
    <button
      type="button"
      class="nav-item justify-center disabled:(opacity-40 pointer-events-none) w-10 shrink-0"
      :class="tall ? 'h-11' : 'h-10'"
      :disabled="!zoom.canOut.value"
      :title="t('zoom.out')"
      :aria-label="t('zoom.out')"
      @click="zoom.zoomOut()"
    >
      <Icon name="minus" :size="18" />
    </button>
    <button
      type="button"
      class="nav-item justify-center tabular-nums flex-1 min-w-0 text-sm"
      :class="tall ? 'h-11' : 'h-10'"
      :title="t('zoom.titleReset', { n: zoom.percent.value })"
      :aria-label="t('zoom.titleReset', { n: zoom.percent.value })"
      @click="zoom.reset()"
    >
      {{ zoom.percent.value }}%
    </button>
    <button
      type="button"
      class="nav-item justify-center disabled:(opacity-40 pointer-events-none) w-10 shrink-0"
      :class="tall ? 'h-11' : 'h-10'"
      :disabled="!zoom.canIn.value"
      :title="t('zoom.in')"
      :aria-label="t('zoom.in')"
      @click="zoom.zoomIn()"
    >
      <Icon name="plus" :size="18" />
    </button>
  </div>
</template>
