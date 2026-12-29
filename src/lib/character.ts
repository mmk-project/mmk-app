import type { Character, CharacterProgress } from '@/types'

/** Whether the kept character `kept` is `c` (the one the game tells of now): by its key, never its name; not while
 * `c`'s key is not told. */
export function isCharacter(
  c: Pick<Character, 'id'> | null | undefined,
  kept: Pick<CharacterProgress, 'id'> | null | undefined,
) {
  return c?.id != null && kept?.id === c.id
}

export type Place = 'bag' | 'accountStorage' | 'characterStorage'
