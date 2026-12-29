<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, ref } from 'vue'
import ActivityHeader from '@/components/ActivityHeader.vue'
import ProgressOverview from '@/components/ProgressOverview.vue'
import { lang, t } from '@/lib/i18n'
import { usePickedCharacter } from '@/lib/pickedCharacter'
import { useProgressNow } from '@/stores/progressNow'
import { abyssWeek, blackHoles, raidRows, summonBarrier } from '@/lib/records'
import { iconUrl } from '@/lib/backend'
import { useNamesStore } from '@/stores/names'
import { usePrefsStore } from '@/stores/prefs'
import { useProgressStore } from '@/stores/progress'

defineProps<{ phone: boolean }>()
const store = useProgressStore()
const names = useNamesStore()
onMounted(() => void store.load())

const now = ref(Date.now() / 1000)
useIntervalFn(() => (now.value = Date.now() / 1000), 1000)

/** Leave out the missions that need a membership the account lacks: the setting, switched here too. */
const prefs = usePrefsStore()
const noMembership = computed({
  get: () => prefs.hideMembershipMissions,
  set: (v: boolean) => void prefs.setPrefs({ hideMembershipMissions: v }),
})
const chars = computed(() => store.progress.characters)
const { pick, char } = usePickedCharacter(chars)

/** How the picked character's missions stand now, by the game's rules (worked out by the app). */
const standing = useProgressNow()
const charNow = computed(() => standing.of(char.value?.id))

function image(key: string) {
  if (!names.iconsReady) return
  const [kind, name] = key.split('/')
  if (name && (kind === 'field' || kind === 'raid' || kind === 'abyss')) return iconUrl(kind, name)
}
const records = computed(() => {
  const c = char.value
  const r = c?.records
  if (!c || !r) return null
  const n = names.names
  // Past a reset the character has not been on since: what was done before it does not count.
  const cn = charNow.value
  if (!cn) return null
  const daily = cn.daily.stale
  const weekly = cn.weekly.stale
  return {
    raids: raidRows(r, n, now.value, weekly),
    abyss: abyssWeek(r, n, now.value, weekly),
    holes: blackHoles(r, { daily, weekly }),
    dimensionHoleIcon: n.dimensionHoleIcon,
    summonCircleIcon: n.summonCircleIcon,
    summon: summonBarrier(r, n),
  }
})
</script>
<template>
  <Teleport defer to="#page-header">
    <ActivityHeader
      v-if="char"
      :people="chars"
      :model-value="char.id"
      @update:model-value="pick = $event"
      :locale="lang"
      :now="now"
    />
  </Teleport>
  <ProgressOverview
    v-if="charNow"
    :phone="phone"
    :locale="lang"
    :now="now"
    :daily="charNow.daily"
    :weekly="charNow.weekly"
    :missions="names.names.missions"
    v-model:hide="noMembership"
    :image="image"
    :records="records"
  />
  <p v-else class="text-muted p-3">{{ t('common.noMissionData') }}</p>
</template>
