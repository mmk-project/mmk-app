<script setup lang="ts">
import { useDisplayTime } from '@/lib/displayTime'
import { computed } from 'vue'
import { workBoard } from '@/components/widgets'
import WorkSlots from '@/components/WorkSlots.vue'
import { lang, t } from '@/lib/i18n'
import { when } from '@/lib/format'
import { useNamesStore } from '@/stores/names'
import { usePageProgress } from '@/lib/activityPage'

defineProps<{ phone: boolean }>()
const store = usePageProgress()
const names = useNamesStore()
const now = useDisplayTime()

const work = computed(() => workBoard(store.progress, names.names, names.iconsReady, now.value))
</script>
<template>
  <Teleport defer to="#page-header">
    <strong>{{ t('common.processing') }}</strong>
    <time v-if="work.updated" class="text-xs text-muted">{{ when(work.updated) }}</time>
  </Teleport>
  <WorkSlots :phone="phone" :facilities="work.facilities" :elapsed="work.elapsed" :locale="lang" />
</template>
