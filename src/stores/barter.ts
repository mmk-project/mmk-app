// Only the host owns shared choices. Local preferences are scoped to its account.
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { api } from '@/lib/backend'
import { readStored } from '@/lib/persisted'
import { DEFAULT_BARTER, type TrackPatch, type TrackSnapshot } from '@/types'
import { report } from '@/lib/report'
import { t } from '@/lib/i18n'

type Change = Omit<TrackPatch, 'scope' | 'revision'>
function older(a: string, b: string) {
  return a.length === b.length ? a < b : a.length < b.length
}
export const useBarterStore = defineStore('barter', () => {
  const snapshot = shallowRef<TrackSnapshot>({ scope: null, generation: '', unreadable: false, track: DEFAULT_BARTER })
  const scope = computed(() => snapshot.value.scope)
  const editable = computed(() => !!scope.value && !snapshot.value.unreadable)
  const generation = computed(() => snapshot.value.generation)
  const revision = computed(() => snapshot.value.track.revision)
  const expand = ref(false)
  const recipePick = ref<Record<number, string>>({})
  const preference = (name: string) => 'barter.' + scope.value?.key + '.' + name
  watch(
    [expand, recipePick],
    () => {
      if (!scope.value) return
      localStorage.setItem(preference('expand'), JSON.stringify(expand.value))
      localStorage.setItem(preference('recipeChoice'), JSON.stringify(recipePick.value))
    },
    { deep: true },
  )
  function apply(s: TrackSnapshot) {
    if (!s || older(s.generation, generation.value)) return
    if (s.generation === generation.value && older(s.track.revision, revision.value)) return
    const changed = generation.value !== s.generation
    if (!changed && s.unreadable && !snapshot.value.unreadable) return
    snapshot.value = s
    if (changed) {
      expand.value = !!s.scope && readStored(preference('expand'), false)
      recipePick.value = s.scope ? readStored(preference('recipeChoice'), {}) : {}
    }
  }
  // No event is sent when a temporarily locked file becomes readable again.
  watch(
    () => snapshot.value.unreadable,
    (blocked, _, onCleanup) => {
      if (!blocked) return
      let stopped = false
      async function retry() {
        try {
          const next = await api.getBarter()
          if (!stopped) apply(next)
        } catch (e) {
          report('getBarter')(e)
        }
        if (!stopped && snapshot.value.unreadable) timer = setTimeout(retry, 3000)
      }
      let timer = setTimeout(retry, 3000)
      onCleanup(() => {
        stopped = true
        clearTimeout(timer)
      })
    },
  )
  function patch(change: Change): TrackPatch {
    if (!scope.value || !editable.value) throw new Error('Account unavailable')
    return { ...change, scope: scope.value, revision: revision.value }
  }
  async function save(update: TrackPatch) {
    const current = () => update.scope.generation === generation.value && update.scope.key === scope.value?.key
    if (!current()) throw new Error('Account changed')
    let saved: TrackSnapshot
    try {
      saved = await api.setBarter(update)
    } catch (error) {
      if (!current()) throw error
      try {
        const refreshed = await api.getBarter()
        if (current()) apply(refreshed)
      } catch {
        /* Keep the last confirmed values while disconnected. */
      }
      throw error
    }
    if (!current() || saved.generation !== update.scope.generation) throw new Error('Account changed')
    apply(saved)
  }
  async function setFavorite(id: string, desired: boolean) {
    await save(patch({ favorites: { [id]: desired } }))
  }
  function onSaveFailure() {
    const account = generation.value
    const before = revision.value
    return (error: unknown) => {
      if (account !== generation.value) return
      report('setBarter')(error)
      report('setBarter', { show: true })(t(before === revision.value ? 'barter.nextTry' : 'err.barter.changed'))
    }
  }
  function change(v: Change) {
    if (editable.value) void save(patch(v)).catch(onSaveFailure())
  }
  const tracked = computed(() => snapshot.value.track.tracked)
  const order = computed({ get: () => snapshot.value.track.order, set: (order: number[]) => change({ order }) })
  const byArea = computed({ get: () => snapshot.value.track.byArea, set: (byArea: boolean) => change({ byArea }) })
  const needOrder = computed({
    get: () => snapshot.value.track.needOrder,
    set: (needOrder: string[]) => change({ needOrder }),
  })
  const favorites = computed(() => snapshot.value.track.favorites)
  const targets = computed(() => snapshot.value.track.targets)
  const custom = computed(() => snapshot.value.track.custom)
  return {
    scope,
    editable,
    onSaveFailure,
    snapshot,
    generation,
    revision,
    tracked,
    order,
    byArea,
    needOrder,
    expand,
    recipePick,
    favorites,
    targets,
    custom,
    apply,
    save,
    patch,
    change,
    setFavorite,
  }
})
