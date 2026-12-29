import { describe, expect, it } from 'vitest'
import { skillUses } from '@/lib/series'

describe('series', () => {
  it('takes the stages of a combo as one use', () => {
    const names: Record<number, string> = { 1: 'A', 2: 'A', 3: 'B' }
    expect(
      skillUses(
        [
          [0, 1],
          [1, 2],
          [3, 1],
          [3.2, 3],
        ],
        (s) => names[s]!,
      ),
    ).toEqual([
      { t: 0, name: 'A' },
      { t: 3, name: 'A' },
      { t: 3.2, name: 'B' },
    ])
  })
})
