// AppFrame controls the rail and drawer. Settings and the frame share the saved preference.
import { createSharedComposable } from '@vueuse/core'
import { usePersisted } from '@/lib/persisted'

export type NavMode = 'full' | 'icon' | 'hidden'
const MODES: NavMode[] = ['full', 'icon', 'hidden']

export const useSideNav = createSharedComposable(() => {
  const stored = usePersisted<NavMode>('mmk.nav', 'icon')
  if (!MODES.includes(stored.value)) stored.value = 'icon'
  return { saved: stored }
})
