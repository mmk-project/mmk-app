<script setup lang="ts">
import { useIntervalFn } from '@vueuse/core'
import { computed, onMounted, ref } from 'vue'
import AlteringSlot from '@/components/altering/AlteringSlot.vue'
import PageMeta from '@/components/PageMeta.vue'
import { vFit } from '@/lib/fit'
import IconOrSlot from '@/components/IconOrSlot.vue'
import { clock, facilities, latestAltering, facilityIconName, facilityName as nameOf } from '@/lib/altering'
import { iconUrl } from '@/lib/backend'
import { t } from '@/lib/i18n'
import { useNamesStore } from '@/stores/names'
import { useProgressStore } from '@/stores/progress'
import type { AlterStation } from '@/types'
import CharacterPicker from '@/components/CharacterPicker.vue'
import { usePickedCharacter } from '@/lib/pickedCharacter'

const store = useProgressStore()
const names = useNamesStore()
onMounted(() => void store.load())
const now = ref(Date.now() / 1000)
useIntervalFn(() => (now.value = Date.now() / 1000), 1000)

const chars = computed(() => store.progress.characters)
const { pick, char } = usePickedCharacter(chars)
const latest = computed(() => latestAltering(chars.value, char.value))
const board = computed(() => facilities(latest.value?.altering ?? { queues: [] }, names.names, now.value))

const facilityName = (f: AlterStation) => nameOf(names.names, f)
// The facility's own icon, where the game data names one and it loads (`IconOrSlot`); none else (no stand-in).
const facilityIcon = (f: AlterStation) => {
  const n = facilityIconName(names.names, f)
  return names.iconsReady && n ? iconUrl('facility', n) : ''
}
const updated = computed(() => {
  const s = latest.value?.updated
  return s
    ? new Date(s * 1000).toLocaleString(undefined, {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : ''
})
</script>

<template>
  <main class="page" data-altering min-h-0 p-2 flex flex-col gap-2>
    <p v-if="!char" class="empty" h-full grid place-items-center text-center>
      {{ t('common.noCharacterData') }}
    </p>
    <template v-else>
      <select
        v-if="chars.length > 3"
        class="btn"
        :value="char.id"
        @change="pick = ($event.target as HTMLSelectElement).value"
      >
        <option v-for="c in chars" :key="c.id" :value="c.id">{{ c.name }}</option>
      </select>
      <CharacterPicker v-else :chars="chars" :picked="char.id" @pick="pick = $event" />
      <PageMeta v-if="updated" data-updated>{{ t('altering.asOf', { time: updated }) }}</PageMeta>
      <p v-if="!latest" data-empty text-center class="hint">{{ t('altering.noData') }}</p>
      <section flex-1 min-h-0>
        <ul grid h-full data-facilities>
          <li
            v-for="f in board.all"
            :key="f.facility"
            class="card"
            min-w-0
            flex
            flex-col
            data-facility
            :data-idle="f.works.length ? undefined : true"
          >
            <header flex items-center whitespace-nowrap>
              <IconOrSlot :src="facilityIcon(f.facility)" shrink-0 object-contain data-facility-icon />
              <b flex-1 min-w-0 v-fit>{{ facilityName(f.facility) }}</b>
              <span v-if="latest && f.capacity == null" text-muted data-unknown>{{ t('altering.unknownSlots') }}</span>
              <template v-if="f.works.length">
                <span
                  shrink-0
                  font-semibold
                  tabular-nums
                  :class="f.left ? 'text-accent' : 'text-good'"
                  :title="t('altering.timeToAllDone')"
                  data-total
                  >{{ f.left ? t('altering.allDoneIn', { time: clock(f.left) }) : t('altering.allDone') }}</span
                >
                <span shrink-0 text-muted tabular-nums data-count>{{ f.done }}/{{ f.works.length }}</span>
              </template>
            </header>
            <ul flex-1 min-h-0 grid grid-flow-col auto-cols-fr>
              <AlteringSlot
                v-for="i in latest ? f.displaySlots : 0"
                :key="i"
                :work="f.works[i - 1]"
                :unknown="f.capacity == null && i > f.works.length"
              />
            </ul>
          </li>
        </ul>
      </section>
    </template>
  </main>
</template>

<style scoped>
section,
[data-facility] {
  container-type: size;
}
[data-facilities] {
  grid-template: repeat(6, minmax(0, 1fr)) / minmax(0, 1fr);
  gap: min(1cqh, 0.5rem);
}
@media (orientation: landscape) and (max-height: 500px) {
  main[data-altering] {
    padding: min(0.5rem, 1dvh);
    gap: min(0.5rem, 1dvh);
  }
  main :deep(.btn) {
    font-size: min(0.875rem, 4dvh);
    line-height: 1.25;
    padding: 0.25em 0.6em;
  }
}
@container (aspect-ratio > 1) and (width >= min(30rem, 480px)) {
  [data-facilities] {
    grid-template: repeat(3, minmax(0, 1fr)) / repeat(2, minmax(0, 1fr));
  }
}
@container (aspect-ratio > 3) and (width >= 720px) {
  [data-facilities] {
    grid-template: repeat(2, minmax(0, 1fr)) / repeat(3, minmax(0, 1fr));
  }
  [data-facility] {
    border-radius: min(0.75rem, 4cqh);
  }
}
header {
  font-size: min(4cqw, 20cqh, 0.875rem);
  line-height: 1.2;
  gap: 0.4em;
  padding: min(3cqh, 0.5rem) 0.65em 0;
}
[data-facility-icon] {
  width: 1.4em;
  height: 1.4em;
}
[data-count] {
  margin-left: 0.6em;
}
[data-unknown] {
  font-size: 0.8em;
}
[data-facility] > ul {
  padding: 0 min(1.25cqw, 0.5rem) min(3cqh, 0.5rem);
}
</style>
