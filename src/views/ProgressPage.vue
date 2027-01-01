<script setup lang="ts">
import { computed } from 'vue'
import ActivityHeader from '@/components/ActivityHeader.vue'
import ProgressOverview from '@/components/ProgressOverview.vue'
import RiftSchedule from '@/components/RiftSchedule.vue'
import { lang, t } from '@/lib/i18n'
import { dungeonRecords } from '@/lib/records'
import { iconUrl } from '@/lib/backend'
import { useNamesStore } from '@/stores/names'
import { usePrefsStore } from '@/stores/prefs'
import { useActivityPage } from '@/lib/activityPage'

defineProps<{ phone: boolean; waiting: boolean }>()
const { chars, pick, char, charNow, now } = useActivityPage()
const names = useNamesStore()

/** Leave out the missions that need a membership the account lacks: the setting, switched here too. */
const prefs = usePrefsStore()
const noMembership = computed({
  get: () => prefs.hideMembershipMissions,
  set: (v: boolean) => void prefs.setPrefs({ hideMembershipMissions: v }),
})

function image(key: string) {
  if (!names.iconsReady) return
  const [kind, name] = key.split('/')
  if (name && (kind === 'field' || kind === 'raid' || kind === 'abyss')) return iconUrl(kind, name)
}
const records = computed(() => dungeonRecords(char.value?.records, names.names, charNow.value, now.value))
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
  >
    <template v-if="!waiting" #rift><RiftSchedule compact /></template>
  </ProgressOverview>
  <template v-else>
    <RiftSchedule v-if="!waiting" compact class="p-3" />
    <p class="ui-empty">{{ t('common.noMissionData') }}</p>
  </template>
</template>
