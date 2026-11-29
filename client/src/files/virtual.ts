// Windowing for long folders: which rows to render. Pure.

/** Folders with more entries than this render only what is on screen. */
export const VIRTUAL_MIN = 300

export interface Window {
  /** First and one-past-last item index to render. */
  start: number
  end: number
  /** Space standing in for the rows before and after (px). */
  padTop: number
  padBottom: number
}

/**
 * Rows of `rowH` px, `cols` items per row. `scrollTop` is relative to the top of the list
 * (the part of the page above it already subtracted).
 */
export function windowOf(count: number, cols: number, rowH: number, scrollTop: number, viewH: number, overscanRows: number): Window {
  const c = Math.max(1, cols)
  const rows = Math.ceil(count / c)
  if (count === 0 || rowH <= 0) return { start: 0, end: count, padTop: 0, padBottom: 0 }
  const first = Math.max(0, Math.floor(scrollTop / rowH) - overscanRows)
  const last = Math.min(rows, Math.ceil((scrollTop + viewH) / rowH) + overscanRows)
  const r0 = Math.min(first, rows)
  const r1 = Math.max(r0, last)
  return { start: Math.min(count, r0 * c), end: Math.min(count, r1 * c), padTop: r0 * rowH, padBottom: Math.max(0, (rows - r1) * rowH) }
}

/** Columns of a grid of `width` px with cells of at least `minCell` px and `gap` between. */
export function gridColumns(width: number, minCell: number, gap: number): number {
  return Math.max(2, Math.floor((width + gap) / (minCell + gap)))
}
