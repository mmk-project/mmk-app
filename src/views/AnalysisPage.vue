<script setup lang="ts">
import type { CombatantId } from '@/types'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import CombatView from '@/components/CombatView.vue'
import HitInspector from '@/components/HitInspector.vue'
import { folded } from '@/lib/analysis'
import { useEscape } from '@/lib/nav'
import { useFightDetail, useFightHits, useMeterStore } from '@/stores/meter'
import { usePrefsStore } from '@/stores/prefs'
import { host, t } from '@/lib/i18n'

const meter = useMeterStore()
const prefs = usePrefsStore()
const router = useRouter()
useEscape(() => router.push({ name: 'meter' }))
const { detail, range, fight, at, combat } = useFightDetail()
/** Pets counted in their owners (設定 › 顯示). */
const fold = computed(() => prefs.foldPets)
/** The actors as listed: with their pets when folded. */
const list = computed(() => (fight.value ? folded(fight.value, fold.value) : []))

const find = (id: CombatantId | null) =>
  id === null ? null : (list.value.find((w) => w.id === id) ?? fight.value?.actors.find((w) => w.id === id) ?? null)

/** One player's id, or null for our whole side. Starts at the player picked on the meter, else our own. */
const whoId = ref<CombatantId | null>(meter.selected)
let picked = meter.selected !== null
const who = computed(() => find(whoId.value))

// Until the fight is known, and when the player left the list (pets hidden, another fight): our own
// character, else everyone.
watch(
  fight,
  (f) => {
    if (!f || (picked && (whoId.value === null || f.actors.some((w) => w.id === whoId.value)))) return
    whoId.value = f.actors.find((w) => w.self)?.id ?? null
    picked = true
  },
  { immediate: true },
)

const { hitLog, hitNote } = useFightHits(who, at)
function mark(id: CombatantId) {
  prefs.toggleSelf(meter.view?.actors.find((a) => a.id === id)?.name ?? null)
}
const empty = computed(() =>
  !meter.view?.hits
    ? t('common.noFights')
    : detail.value && !fight.value
      ? t('analysis.noSkillData')
      : t('common.loading'),
)
</script>
<template>
  <CombatView
    v-if="combat"
    :key="meter.view?.id"
    v-bind="combat"
    v-model:focus="whoId"
    v-model:range="range"
    @mark="mark"
  >
    <template #hits="data">
      <p v-if="hitNote" class="p-3 text-muted">{{ host(hitNote) }}</p>
      <HitInspector
        v-else
        :key="data.who.id"
        :fight="data.fight"
        :who="data.who"
        :skill="data.skill"
        :range="data.range"
        :log="hitLog"
        :art="combat.art"
        :health="detail?.health ?? []"
        @clear-skill="data.clearSkill"
      />
    </template>
  </CombatView>
  <p v-else class="h-full grid place-items-center text-muted">{{ empty }}</p>
</template>
