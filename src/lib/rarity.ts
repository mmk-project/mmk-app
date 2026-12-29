// @unocss-include
import type { Rarity } from '@/types'

// Static utilities keep every rank available when the game supplies the value at runtime.
const tones: Record<Rarity, string> = {
  unknown: 'border-rank-unknown from-rank-unknown/60 to-rank-unknown/30',
  common: 'border-rank-common from-rank-common/62 to-rank-common/34',
  uncommon: 'border-rank-uncommon from-rank-uncommon/62 to-rank-uncommon/34',
  rare: 'border-rank-rare from-rank-rare/62 to-rank-rare/34',
  elite: 'border-rank-elite from-rank-elite/62 to-rank-elite/34',
  epic: 'border-rank-epic from-rank-epic/62 to-rank-epic/34',
  legendary: 'border-rank-legendary from-rank-legendary/62 to-rank-legendary/34',
  mythic: 'border-rank-mythic from-rank-mythic/62 to-rank-mythic/34',
  unique: 'border-rank-unique from-rank-unique/62 to-rank-unique/34',
}

export function tileClass(rarity?: Rarity) {
  if (!rarity || rarity === 'unknown') return 'bg-panel bg-linear-to-br ' + tones.unknown
  return 'bg-panel bg-linear-155 ' + tones[rarity]
}
