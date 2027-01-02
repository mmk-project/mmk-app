import type { MissionRow } from '@/types'

// Estimate in em once per name, without measuring live counters or rendered text.
// An interior label can span two slots since its neighbors sit on the other side.
function labelWidth(title: string) {
  return Array.from(title).reduce((width, c) => width + (c.charCodeAt(0) < 128 ? 0.55 : 1), 0)
}

type Mission = Pick<MissionRow, 'key' | 'membership'> & { title: string }

/** Lay out the visible list in balanced rows. Width is in rem at the viewer's zoom. */
export function missionLanes<T extends Mission>(rows: T[], width: number, short: boolean) {
  if (!rows.length) return []
  const compact = short && width >= 31
  const columns = compact || width >= 56 ? 12 : 6
  const lines = Math.ceil(rows.length / columns)
  const ordered = [...rows].sort((a, b) => Number(!!a.membership) - Number(!!b.membership) || a.key - b.key)
  const lanes: T[][] = []
  const slots: { index: number; lane: T[]; column: number; space: number; member: boolean }[] = []
  const font = compact ? 0.6875 : width < 35 ? 0.75 : Math.max(0.8125, Math.min(1.625, width * 0.012))
  const available = width - Math.max(1.25, Math.min(4, width * 0.04))
  for (let i = 0; i < lines; i++) {
    const length = Math.floor((rows.length - slots.length) / (lines - i))
    const lane: T[] = []
    lanes.push(lane)
    for (let j = 0; j < length; j++) {
      const index = slots.length
      const span = j === 0 || j === length - 1 ? 1 : 2
      slots.push({
        index,
        lane,
        column: j,
        space: ((available * span) / length - 0.25) / font,
        member: !!ordered[index]!.membership,
      })
    }
  }

  // Give the longest names first choice within their own group. Keep key order
  // wherever a label fits, breaking any remaining ties by the earlier slot.
  const items = ordered.map((row, index) => ({ row, index, width: labelWidth(row.title) }))
  items.sort((a, b) => b.width - a.width || a.row.key - b.row.key)
  for (const item of items) {
    const free = slots.filter((slot) => slot.member === !!item.row.membership)
    const loss = (space: number) => Math.max(0, item.width - space)
    const [pick] = free.sort(
      (a, b) =>
        loss(a.space) - loss(b.space) ||
        Math.abs(a.index - item.index) - Math.abs(b.index - item.index) ||
        a.index - b.index,
    )
    pick!.lane[pick!.column] = item.row
    slots.splice(slots.indexOf(pick!), 1)
  }
  return lanes
}
