<script setup lang="ts">
import { computed } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import ActivityHeader from '@/components/ActivityHeader.vue'
import OptionSwitch from '@/components/OptionSwitch.vue'
import ProgressOverview from '@/components/ProgressOverview.vue'
import RiftSchedule from '@/components/RiftSchedule.vue'
import { lang, t } from '@/lib/i18n'
import { dungeonRecords } from '@/lib/records'
import { useNamesStore } from '@/stores/names'
import { usePrefsStore } from '@/stores/prefs'
import { useActivityPage } from '@/lib/activityPage'

const props = defineProps<{ phone: boolean; waiting: boolean }>()
const { chars, pick, char, charNow, now } = useActivityPage()
const names = useNamesStore()
const portrait = useMediaQuery('(orientation: portrait)')
const switchInHeader = computed(() => props.phone && portrait.value)

/** Leave out the missions that need a membership the account lacks: the setting, switched here too. */
const prefs = usePrefsStore()
const noMembership = computed({
  get: () => prefs.hideMembershipMissions,
  set: (v: boolean) => void prefs.setPrefs({ hideMembershipMissions: v }),
})
const lacking = computed(
  () =>
    charNow.value && [charNow.value.daily, charNow.value.weekly].some((list) => list.rows.some((row) => row.locked)),
)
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
      :hide-time="switchInHeader"
      ><span id="progress-options" class="empty:hidden ml-auto max-w-3/5"
    /></ActivityHeader>
  </Teleport>
  <ProgressOverview
    v-if="charNow"
    :now="now"
    :daily="charNow.daily"
    :weekly="charNow.weekly"
    :missions="names.names.missions"
    :hide="noMembership"
    :records="records"
  >
    <template v-if="!waiting" #rift><RiftSchedule hero /></template>
    <Teleport v-if="lacking" defer to="#progress-options" :disabled="!switchInHeader">
      <label
        class="ml-auto flex items-center gap-1 text-xs short:text-2.5 text-chip cursor-pointer leading-tight wrap-anywhere"
      >
        <OptionSwitch
          data-testid="hide-locked"
          size="small"
          v-model="noMembership"
          :aria-label="t('settings.progress.hideMembership')"
        />
        {{ t('settings.progress.hideMembership') }}
      </label>
    </Teleport>
  </ProgressOverview>
  <template v-else>
    <RiftSchedule v-if="!waiting" hero />
    <p class="ui-empty">{{ t('common.noMissionData') }}</p>
  </template>
</template>
