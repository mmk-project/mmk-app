import { expect, it } from 'vitest'
import { isCharacter } from '@/lib/character'

it('identifies characters by their known key alone', () => {
  const kept = { id: '1' }
  expect(isCharacter({ id: '1' }, kept)).toBe(true)
  expect(isCharacter({ id: '5' }, kept)).toBe(false)
  expect(isCharacter({ id: null }, kept)).toBe(false)
  expect(isCharacter(null, kept)).toBe(false)
  expect(isCharacter(kept, undefined)).toBe(false)
})
