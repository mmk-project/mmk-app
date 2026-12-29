<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, ref } from 'vue'
import ActivityHeader from '@/components/ActivityHeader.vue'
import QuestBoard from '@/components/QuestBoard.vue'
import { iconUrl } from '@/lib/backend'
import { lang, t } from '@/lib/i18n'
import { arbeitLog, questLog } from '@/lib/quests'
import { useCharacterStore } from '@/stores/character'
import { useNamesStore } from '@/stores/names'
import { useProgressStore } from '@/stores/progress'
import { useProgressNow } from '@/stores/progressNow'
import { usePickedCharacter } from '@/lib/pickedCharacter'
import { isCharacter } from '@/lib/character'

const store = useProgressStore()
const names = useNamesStore()
const live = useCharacterStore()
onMounted(() => {
  void store.load()
  void names.loadSpots()
})

const now = ref(Date.now() / 1000)
useIntervalFn(() => {
  now.value = Date.now() / 1000
}, 1000)
// Where we stand, and places the app has seen since (an NPC walked past).
useIntervalFn(() => void names.loadSpots(), 5_000)

const chars = computed(() => store.progress.characters)
const { pick, char } = usePickedCharacter(chars)
/** Its quests and jobs as they stand now, by the game's rules (worked out by the app). */
const standing = useProgressNow()
const charNow = computed(() => standing.of(char.value?.id))

defineProps<{ phone: boolean }>()
const people = computed(() =>
  chars.value.map((c) => ({ id: c.id, name: c.name, updated: c.records?.updated || c.updated })),
)
const everything = computed(() => questLog(charNow.value?.quests ?? null))
const arbeit = computed(() => charNow.value?.arbeit ?? null)
/** Where it stands in that zone (told once it moved; none for another character's). */
const at = computed(() => {
  const l = live.now
  return isCharacter(l, char.value) ? names.standing : null
})
const jobs = computed(() => (arbeit.value ? arbeitLog(arbeit.value, names.names.placeSpots, at.value) : null))

function image(key: string) {
  if (names.iconsReady && key.startsWith('npc/') && key.length > 4) return iconUrl('npc', key.slice(4))
}
</script>
<template>
  <Teleport defer to="#page-header">
    <ActivityHeader
      v-if="char"
      :people="people"
      :model-value="char.id"
      @update:model-value="pick = $event"
      :locale="lang"
      :now="now"
    />
  </Teleport>
  <QuestBoard
    v-if="char"
    :quests="everything"
    :jobs="jobs"
    :arbeit="arbeit"
    :phone="phone"
    :locale="lang"
    :now="now"
    :image="image"
  />
  <p v-else class="text-muted p-3">{{ t('common.noMissionData') }}</p>
</template>
