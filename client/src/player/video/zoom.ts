// View zoom / pan / rotation as a pure state model, applied as one CSS transform on the <video>.
//
// Layout: the video element is sized to its fitted, *unrotated* box (fit computed for the rotated
// aspect) and centred in the stage; the transform is `translate(tx,ty) rotate(r) scale(s)`, so the
// pan is in stage pixels whatever the rotation. Pan is clamped so the picture never leaves an
// edge gap when it is larger than the stage, and stays centred on an axis where it is smaller.

export type Rotation = 0 | 90 | 180 | 270

export interface ZoomState {
  scale: number
  tx: number
  ty: number
  /** Locked: the zoom/pan stays put (double-tap does not reset it, swipes act as at 1x). */
  locked: boolean
  /** Pan mode (TV / keyboard): plain arrows pan instead of seeking. */
  panMode: boolean
}

export interface Geom {
  /** Stage (container) size. */
  cw: number
  ch: number
  /** Picture size as displayed before view rotation (videoWidth/videoHeight). */
  vw: number
  vh: number
  rot: Rotation
}

export const MIN_ZOOM = 1
export const MAX_ZOOM = 6
export const ZOOM_STEPS = [1, 1.5, 2, 3]
export const KEY_ZOOM_FACTOR = 1.25
export const KEY_PAN_STEP = 0.1 // of the stage size per press

export const initialZoom = (): ZoomState => ({ scale: 1, tx: 0, ty: 0, locked: false, panMode: false })

export const isZoomed = (z: ZoomState): boolean => z.scale > 1.001

const sideways = (rot: Rotation) => rot === 90 || rot === 270

/** The fitted box of the unrotated element and the on-screen size of the rotated picture at scale 1. */
export function fitBox(g: Geom): { w: number; h: number; left: number; top: number; dw: number; dh: number } {
  if (!(g.cw > 0 && g.ch > 0 && g.vw > 0 && g.vh > 0)) return { w: g.cw, h: g.ch, left: 0, top: 0, dw: g.cw, dh: g.ch }
  const rw = sideways(g.rot) ? g.vh : g.vw
  const rh = sideways(g.rot) ? g.vw : g.vh
  const f = Math.min(g.cw / rw, g.ch / rh)
  const w = g.vw * f
  const h = g.vh * f
  return { w, h, left: (g.cw - w) / 2, top: (g.ch - h) / 2, dw: rw * f, dh: rh * f }
}

/** How far the picture may move from centre on each axis at the given scale. */
export function panLimits(g: Geom, scale: number): { x: number; y: number } {
  const b = fitBox(g)
  return { x: Math.max(0, (b.dw * scale - g.cw) / 2), y: Math.max(0, (b.dh * scale - g.ch) / 2) }
}

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export function clamp(z: ZoomState, g: Geom): ZoomState {
  const scale = clampN(z.scale, MIN_ZOOM, MAX_ZOOM)
  const lim = panLimits(g, scale)
  const tx = clampN(z.tx, -lim.x, lim.x)
  const ty = clampN(z.ty, -lim.y, lim.y)
  return { scale, tx: tx === 0 ? 0 : tx, ty: ty === 0 ? 0 : ty, locked: z.locked, panMode: scale > 1.001 ? z.panMode : false }
}

/**
 * Zoom to `scale` keeping the stage point (px, py) (relative to the stage centre) still under
 * the finger / cursor. Default point: the centre.
 */
export function zoomAt(z: ZoomState, g: Geom, scale: number, px = 0, py = 0): ZoomState {
  const s2 = clampN(scale, MIN_ZOOM, MAX_ZOOM)
  const k = s2 / z.scale
  return clamp({ ...z, scale: s2, tx: px - (px - z.tx) * k, ty: py - (py - z.ty) * k }, g)
}

export const zoomBy = (z: ZoomState, g: Geom, factor: number, px = 0, py = 0): ZoomState => zoomAt(z, g, z.scale * factor, px, py)

export const panBy = (z: ZoomState, g: Geom, dx: number, dy: number): ZoomState => clamp({ ...z, tx: z.tx + dx, ty: z.ty + dy }, g)

/** Arrow-key pan: one step is 10 % of the stage. dir: -1 / 1 on x or y. */
export const panStep = (z: ZoomState, g: Geom, dx: number, dy: number): ZoomState =>
  panBy(z, g, -dx * g.cw * KEY_PAN_STEP, -dy * g.ch * KEY_PAN_STEP)

/** Z: 1 -> 1.5 -> 2 -> 3 -> 1 (from any scale to the next step up). */
export function cycleZoom(z: ZoomState, g: Geom): ZoomState {
  const next = ZOOM_STEPS.filter((s) => s > z.scale + 0.01)[0]
  return next === undefined ? reset(z) : zoomAt(z, g, next)
}

/** 0 / the Reset chip: back to 1x and unlocked. */
export const reset = (_z: ZoomState): ZoomState => initialZoom()

export const toggleLock = (z: ZoomState): ZoomState => ({ ...z, locked: !z.locked })

export const togglePanMode = (z: ZoomState): ZoomState => (isZoomed(z) ? { ...z, panMode: !z.panMode } : { ...z, panMode: false })

/** Centre double-tap: toggles 1x / 2x at the tap point; does nothing while locked. */
export function doubleTapZoom(z: ZoomState, g: Geom, px: number, py: number): ZoomState {
  if (z.locked) return z
  return isZoomed(z) ? reset(z) : zoomAt(z, g, 2, px, py)
}

/** Do plain arrows (no Shift) pan? Only in pan mode while zoomed; otherwise they keep seeking. */
export const arrowsPan = (z: ZoomState): boolean => z.panMode && isZoomed(z)

/** One-finger drag pans (instead of scrub / volume) only when zoomed and unlocked. */
export const dragPans = (z: ZoomState): boolean => isZoomed(z) && !z.locked

/** A rotation change keeps the zoom but re-clamps the pan for the new geometry. */
export const rotateTo = (z: ZoomState, g: Geom, rot: Rotation): ZoomState => clamp(z, { ...g, rot })

export const nextRotation = (r: Rotation): Rotation => (((r + 90) % 360) as Rotation)

/** Inline style for the <video>: box + transform. */
export function videoStyle(z: ZoomState, g: Geom): { [k: string]: string } {
  const b = fitBox(g)
  const t = 'translate(' + round(z.tx) + 'px,' + round(z.ty) + 'px) rotate(' + g.rot + 'deg) scale(' + round(z.scale, 1000) + ')'
  return {
    left: round(b.left) + 'px',
    top: round(b.top) + 'px',
    width: round(b.w) + 'px',
    height: round(b.h) + 'px',
    transform: t,
    webkitTransform: t,
  }
}

function round(n: number, k = 100): number {
  return Math.round(n * k) / k
}

/** The picture size as the browser will report it, from the probe (rotation metadata swaps it). */
export function probeDims(v: { width: number; height: number; rotation: number } | undefined): { vw: number; vh: number } {
  if (!v || !v.width || !v.height) return { vw: 16, vh: 9 }
  const r = ((Math.round(v.rotation / 90) * 90) % 360 + 360) % 360
  return r === 90 || r === 270 ? { vw: v.height, vh: v.width } : { vw: v.width, vh: v.height }
}
