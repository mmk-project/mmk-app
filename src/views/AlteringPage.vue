<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, ref } from 'vue'
import { workBoard } from '@/components/widgets'
import WorkSlots from '@/components/WorkSlots.vue'
import { lang, t } from '@/lib/i18n'
import { when } from '@/lib/format'
import { useNamesStore } from '@/stores/names'
import { useProgressStore } from '@/stores/progress'

defineProps<{ phone: boolean }>()
const store = useProgressStore()
const names = useNamesStore()
onMounted(() => void store.load())
const now = ref(Date.now() / 1000)
useIntervalFn(() => (now.value = Date.now() / 1000), 1000)

const work = computed(() => workBoard(store.progress, names.names, names.iconsReady, now.value))
</script>
<template>
  <Teleport defer to="#page-header">
    <strong>{{ t('common.processing') }}</strong>
    <time v-if="work.updated" class="text-xs text-muted">{{ when(work.updated) }}</time>
  </Teleport>
  <WorkSlots :phone="phone" :facilities="work.facilities" :elapsed="work.elapsed" :locale="lang" />
</template>
