// Scrub-thumbnail tile maths for /api/sprite sheets (cols x rows tiles, one every `interval` s).

import type { Sprite } from '../../api/types'

export interface Tile {
  index: number
  /** Box size to draw the tile at. */
  width: number
  height: number
  /** CSS background-position / background-size for the sheet. */
  position: string
  size: string
}

/** The tile for file time `t`, drawn `displayWidth` px wide (default: the tile's own width). */
export function tileFor(s: Sprite, t: number, displayWidth?: number): Tile {
  const count = Math.max(1, s.count || s.cols * s.rows)
  const interval = s.interval > 0 ? s.interval : 1
  const index = Math.max(0, Math.min(count - 1, Math.floor((t > 0 ? t : 0) / interval)))
  const col = index % s.cols
  const row = Math.floor(index / s.cols)
  const k = displayWidth ? displayWidth / s.width : 1
  const w = s.width * k
  const h = s.height * k
  const r = (n: number) => Math.round(n * 100) / 100
  return {
    index,
    width: r(w),
    height: r(h),
    position: r(-col * w) + 'px ' + r(-row * h) + 'px',
    size: r(s.cols * w) + 'px ' + r(s.rows * h) + 'px',
  }
}
