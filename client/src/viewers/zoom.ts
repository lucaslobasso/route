// Zoom / pan / swipe maths of the image viewer (adapted from Line's reader/paging.ts). Pure.

export interface View {
  scale: number
  x: number
  y: number
}

export const NO_ZOOM: View = { scale: 1, x: 0, y: 0 }
export const MAX_ZOOM = 5
export const DOUBLE_TAP_ZOOM = 2.5

/** Keeps the scaled layer (the size of the viewport) covering the viewport. */
export function clampView(v: View, vw: number, vh: number, max = MAX_ZOOM): View {
  const scale = Math.max(1, Math.min(max, v.scale))
  return {
    scale,
    x: Math.min(0, Math.max(vw * (1 - scale), v.x)),
    y: Math.min(0, Math.max(vh * (1 - scale), v.y)),
  }
}

/** Zooms by `factor` keeping the screen point (cx, cy) still. */
export function zoomAt(v: View, factor: number, cx: number, cy: number, vw: number, vh: number, max = MAX_ZOOM): View {
  const scale = Math.max(1, Math.min(max, v.scale * factor))
  const k = scale / v.scale
  return clampView({ scale, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }, vw, vh, max)
}

export function isZoomed(v: View): boolean {
  return v.scale > 1.01
}

/** Double tap: back to fit when zoomed, else zoom in on the tapped point. */
export function doubleTap(v: View, cx: number, cy: number, vw: number, vh: number): View {
  return isZoomed(v) ? NO_ZOOM : zoomAt(v, DOUBLE_TAP_ZOOM, cx, cy, vw, vh)
}

export type Swipe = 'next' | 'prev' | 'close' | null

/** A horizontal swipe pages (left = next), a long downward one closes. */
export function swipeOf(dx: number, dy: number, threshold = 50): Swipe {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (ax >= threshold && ax >= ay * 1.5) return dx < 0 ? 'next' : 'prev'
  if (dy > threshold * 2 && ay >= ax * 1.5) return 'close'
  return null
}

/** Index of the neighbour in a list; wraps when `wrap` (slideshow), else null at the ends. */
export function neighbour(i: number, len: number, dir: 1 | -1, wrap: boolean): number | null {
  const n = i + dir
  if (n >= 0 && n < len) return n
  return wrap && len > 1 ? (n < 0 ? len - 1 : 0) : null
}
