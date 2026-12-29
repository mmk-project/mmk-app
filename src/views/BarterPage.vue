<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import NeedsView from '@/components/NeedsView.vue'
import TrackingEditor from '@/components/TrackingEditor.vue'
import { lang } from '@/lib/i18n'
import { iconUrl } from '@/lib/backend'
import { useNamesStore } from '@/stores/names'
import { useBarterNeeds } from '@/lib/barterNeeds'
import type { TrackingTab } from '@/lib/trackingDraft'
import { usePickedCharacter } from '@/lib/pickedCharacter'
import { useProgressStore } from '@/stores/progress'
import { useBarterStore } from '@/stores/barter'

const progress = useProgressStore()
const store = useBarterStore()
onMounted(() => void progress.load())
const chars = computed(() => progress.progress.characters)
const { pick, char } = usePickedCharacter(chars)
const {
  allStocks,
  stocks,

  index,
  catalog,
  calculation,
  choices,
  includeFixed,
  includeOthers,
  expanding,
} = useBarterNeeds(char)
const names = useNamesStore()
function image(icon: string) {
  if (!names.iconsReady || !icon) return
  if (icon.startsWith('npc/')) return icon.length > 4 ? iconUrl('npc', icon.slice(4)) : undefined
  return iconUrl('item', icon)
}
const editing = ref<TrackingTab>()
watch(
  () => store.generation,
  () => {
    pick.value = null
    editing.value = undefined
  },
)
function cancel(tab: TrackingTab, id: string) {
  if (!store.editable) return
  store.change(tab === 'shops' ? { products: { [Number(id)]: null } } : { custom: { [id]: null } })
}
</script>
<template>
  <NeedsView
    :key="store.generation"
    header="#page-header"
    :read-only="!store.editable"
    :locale="lang"
    :image="image"
    :owner="char?.id"
    @update:owner="pick = $event ?? null"
    :characters="chars"
    :index="index"
    :result="calculation"
    :stocks="stocks"
    :track="store.snapshot.track"
    :catalog="catalog"
    :recipes="names.names.recipes ?? {}"
    :choices="choices"
    v-model:fixed="includeFixed"
    v-model:others="includeOthers"
    v-model:expanding="expanding"
    @recipe="(key, id) => (store.recipePick[key] = id)"
    @edit="store.editable && (editing = $event)"
    @cancel="cancel"
  />
  <TrackingEditor
    v-if="editing && store.editable"
    :initial="editing"
    :locale="lang"
    :image="image"
    :snapshot="store.snapshot"
    :stocks="allStocks"
    :catalog="catalog"
    :save="store.save"
    @close="editing = undefined"
  />
</template>
