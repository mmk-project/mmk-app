// Pages share the current selection rule, but each page keeps its own pick.
import { computed, ref, type Ref } from 'vue'
import type { CharacterProgress } from '@/types'

/** The character of `id` among `chars`, else the first (the one told of last: the list is newest first). */
export function pickedOf<T extends Pick<CharacterProgress, 'id'>>(
  chars: readonly T[],
  id: string | null,
): T | undefined {
  return (id != null ? chars.find((c) => c.id === id) : undefined) ?? chars[0]
}

/** The picked character's key (`pick`) and the character it finds (`char`). */
export function usePickedCharacter<T extends Pick<CharacterProgress, 'id'>>(chars: Ref<readonly T[]>) {
  const pick = ref<string | null>(null)
  const char = computed(() => pickedOf(chars.value, pick.value))
  return { pick, char }
}
