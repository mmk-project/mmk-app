export interface TipRow {
  color: string
  name: string
  value: string
  /** Shown after the value, dimmed. */
  sub?: string
}

export interface Tip {
  /** CSS px from the plot's left edge. */
  left: number
  time: string
  /** After the time. */
  total?: string
  rows: TipRow[]
  /** Rows left out. */
  more?: number
  /** Targets broken. */
  breaks: string[]
}
