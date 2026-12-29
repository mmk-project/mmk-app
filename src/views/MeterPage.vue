<script setup lang="ts">
import type { CombatantId } from '@/types'
import CombatView from '@/components/CombatView.vue'
import { useFightDetail, useMeterStore } from '@/stores/meter'
import { usePrefsStore } from '@/stores/prefs'
import { t } from '@/lib/i18n'

const meter = useMeterStore()
const prefs = usePrefsStore()
const { combat, range, detail } = useFightDetail()
function mark(id: CombatantId) {
  prefs.toggleSelf(meter.view?.actors.find((a) => a.id === id)?.name ?? null)
}
</script>
<template>
  <CombatView
    v-if="combat && (meter.viewingId !== null || meter.view?.hits)"
    live
    :key="meter.view?.id"
    v-bind="combat"
    v-model:focus="meter.selected"
    v-model:range="range"
    @mark="mark"
  />
  <p v-else class="h-full grid place-items-center text-muted">
    {{ !meter.view?.hits ? t('common.waitingFight') : detail ? t('analysis.noSkillData') : t('common.loading') }}
  </p>
</template>
