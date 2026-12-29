<script setup lang="ts">
import { computed, onMounted } from 'vue'
import StockBrowser from '@/components/StockBrowser.vue'
import { catalogOf } from '@/lib/inventory'
import { iconUrl } from '@/lib/backend'
import { lang } from '@/lib/i18n'
import { useNamesStore } from '@/stores/names'
import { useProgressStore } from '@/stores/progress'
import { useBarterStore } from '@/stores/barter'
import type { InventoryEntry } from '@/types'

const names = useNamesStore()
const account = useBarterStore()
const progress = useProgressStore()
onMounted(() => progress.load())
const catalog = computed(() => catalogOf(names.names))
function image(entry: InventoryEntry) {
  if (!names.iconsReady || !entry.icon) return
  const url = iconUrl(entry.rune ? 'rune' : 'item', entry.icon)
  return names.iconShown(url) ? url : undefined
}
</script>
<template>
  <StockBrowser
    header="#page-header"
    :locale="lang"
    :characters="progress.progress.characters"
    :catalog="catalog"
    :generation="account.generation"
    :favorites="account.favorites"
    :editable="account.editable"
    :save="account.setFavorite"
    :image="image"
    :dye-unknown="names.dyeUnknown"
    @icon-loaded="names.iconLoaded"
    @icon-broken="names.iconBroken"
  />
</template>
