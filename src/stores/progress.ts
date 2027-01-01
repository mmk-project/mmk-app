// Our characters' daily and weekly missions, as the app last heard of them (sent again whole on each change).
import { defineStore } from 'pinia'
import { useBarterStore } from '@/stores/barter'
import { shallowRef, watch } from 'vue'
import { api } from '@/lib/backend'
import type { Progress } from '@/types'
import { report } from '@/lib/report'

export const useProgressStore = defineStore('progress', () => {
  const progress = shallowRef<Progress>({ characters: [] })
  const activityPick = shallowRef<string | null>(null)
  /** Asked for once; changes come as `progress` events (lib/events.ts). */
  let loaded = false

  let request = 0
  const shared = useBarterStore()
  function apply(p: Progress & { generation?: string }) {
    if (p.generation && (p.generation !== shared.generation || !shared.scope)) return
    ++request
    progress.value = p
  }
  watch(
    () => shared.generation,
    () => {
      ++request
      activityPick.value = null
      progress.value = { characters: [] }
      const reload = loaded
      loaded = false
      if (shared.scope && reload) void load()
    },
    { flush: 'sync' },
  )
  async function load() {
    if (loaded) return
    loaded = true
    try {
      const id = ++request
      const p = await api.progress()
      if (id === request) apply(p)
    } catch (e) {
      report('progress')(e)
      loaded = false
    }
  }

  return { progress, activityPick, load, apply }
})
