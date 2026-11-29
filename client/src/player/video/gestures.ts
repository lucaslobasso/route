// Touch / pointer gesture classifier for the video stage. Pure: the component feeds pointer
// events (with a timestamp) in and gets intents out; timers stay in the component (a lone tap is
// only a tap once the double-tap window passed: call flush() after DOUBLE_MS).
//
// One finger: tap, double tap (zone left / centre / right; further taps on the same side within
// STREAK_MS keep counting: -10, -20, -30), drag classified once past the slop: pan (zoomed and
// unlocked), else horizontal = scrub, vertical = brightness (left half) / volume (right half).
// Two fingers: pinch (scale + centre movement = pan), whatever the lock. Mouse: drag pans when
// zoomed, nothing else (the seek bar is for scrubbing with a mouse).

export type Zone = 'left' | 'centre' | 'right'
export type DragKind = 'scrub' | 'volume' | 'brightness' | 'pan'
export type PointerKind = 'touch' | 'mouse' | 'pen'

export interface GestureCtx {
  width: number
  height: number
  /** Zoomed (any lock state). */
  zoomed: boolean
  /** Zoomed and unlocked: one-finger drag pans. */
  dragPans: boolean
}

export type GestureEvent =
  | { type: 'tap'; x: number; y: number; pointer: PointerKind }
  | { type: 'double'; zone: Zone; x: number; y: number; streak: number; pointer: PointerKind }
  | { type: 'drag-start'; kind: DragKind; x: number; y: number }
  /** dx/dy: total since the drag started; sx/sy: since the previous event. */
  | { type: 'drag'; kind: DragKind; dx: number; dy: number; sx: number; sy: number }
  | { type: 'drag-end'; kind: DragKind; dx: number; dy: number }
  | { type: 'drag-cancel'; kind: DragKind }
  | { type: 'pinch-start'; cx: number; cy: number }
  /** scale: factor since the previous pinch event; mx/my: centre movement since then. */
  | { type: 'pinch'; scale: number; cx: number; cy: number; mx: number; my: number }
  | { type: 'pinch-end' }

export const SLOP = 10
export const TAP_MAX_MS = 350
export const DOUBLE_MS = 280
export const DOUBLE_DIST = 70
export const STREAK_MS = 800

interface Pt { x0: number; y0: number; x: number; y: number; t0: number; kind: PointerKind }

export function zoneOf(x: number, width: number): Zone {
  if (x < width / 3) return 'left'
  if (x > (width * 2) / 3) return 'right'
  return 'centre'
}

export class GestureTracker {
  private pts: { [id: number]: Pt } = {}
  private ids: number[] = []
  private mode: 'idle' | 'pending' | 'drag' | 'pinch' | 'ignore' = 'idle'
  private kind: DragKind = 'scrub'
  private lastTap: { x: number; y: number; t: number; kind: PointerKind } | null = null
  private streak: { zone: Zone; n: number; t: number } | null = null
  private pinchDist = 0
  private pinchC = { x: 0, y: 0 }
  private prev = { x: 0, y: 0 }

  ctx: GestureCtx
  constructor(ctx: GestureCtx) {
    this.ctx = ctx
  }

  /** A lone tap waits for the double-tap window; call flush() after DOUBLE_MS. */
  tapPending(): boolean {
    return this.lastTap !== null
  }

  active(): boolean {
    return this.ids.length > 0
  }

  down(id: number, x: number, y: number, t: number, kind: PointerKind = 'touch'): GestureEvent[] {
    if (this.pts[id]) return []
    this.pts[id] = { x0: x, y0: y, x, y, t0: t, kind }
    this.ids.push(id)
    const out: GestureEvent[] = []
    if (this.ids.length === 1) {
      this.mode = 'pending'
    } else if (this.ids.length === 2 && kind !== 'mouse' && this.mode !== 'ignore') {
      if (this.mode === 'drag') out.push({ type: 'drag-cancel', kind: this.kind })
      this.mode = 'pinch'
      this.lastTap = null
      const [a, b] = this.two()
      this.pinchDist = Math.max(1, dist(a, b))
      this.pinchC = mid(a, b)
      out.push({ type: 'pinch-start', cx: this.pinchC.x, cy: this.pinchC.y })
    } else {
      // A third finger (or a second mouse button): ignore everything until all are up.
      if (this.mode === 'drag') out.push({ type: 'drag-cancel', kind: this.kind })
      if (this.mode === 'pinch') out.push({ type: 'pinch-end' })
      this.mode = 'ignore'
    }
    return out
  }

  move(id: number, x: number, y: number, _t: number): GestureEvent[] {
    const p = this.pts[id]
    if (!p) return []
    p.x = x
    p.y = y
    if (this.mode === 'pending') {
      const dx = x - p.x0
      const dy = y - p.y0
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return []
      let kind: DragKind | null
      if (p.kind === 'mouse') kind = this.ctx.zoomed ? 'pan' : null
      else if (this.ctx.dragPans) kind = 'pan'
      else if (Math.abs(dx) > Math.abs(dy)) kind = 'scrub'
      else kind = p.x0 < this.ctx.width / 2 ? 'brightness' : 'volume'
      if (!kind) {
        this.mode = 'ignore'
        return []
      }
      this.mode = 'drag'
      this.kind = kind
      this.lastTap = null
      this.streak = null
      this.prev = { x: p.x0, y: p.y0 }
      const out: GestureEvent[] = [{ type: 'drag-start', kind, x: p.x0, y: p.y0 }]
      out.push(this.dragEvent(p))
      return out
    }
    if (this.mode === 'drag' && id === this.ids[0]) return [this.dragEvent(p)]
    if (this.mode === 'pinch' && this.ids.length >= 2) {
      const [a, b] = this.two()
      const d = Math.max(1, dist(a, b))
      const c = mid(a, b)
      const ev: GestureEvent = { type: 'pinch', scale: d / this.pinchDist, cx: c.x, cy: c.y, mx: c.x - this.pinchC.x, my: c.y - this.pinchC.y }
      this.pinchDist = d
      this.pinchC = c
      return [ev]
    }
    return []
  }

  up(id: number, x: number, y: number, t: number): GestureEvent[] {
    const p = this.pts[id]
    if (!p) return []
    p.x = x
    p.y = y
    const out: GestureEvent[] = []
    if (this.mode === 'pending' && this.ids.length === 1) {
      if (t - p.t0 <= TAP_MAX_MS) this.tap(p, t, out)
      this.mode = 'idle'
    } else if (this.mode === 'drag' && id === this.ids[0]) {
      out.push({ type: 'drag-end', kind: this.kind, dx: p.x - p.x0, dy: p.y - p.y0 })
      this.mode = 'idle'
    } else if (this.mode === 'pinch') {
      out.push({ type: 'pinch-end' })
      this.mode = 'ignore'
    }
    this.remove(id)
    return out
  }

  cancel(id: number): GestureEvent[] {
    if (!this.pts[id]) return []
    const out: GestureEvent[] = []
    if (this.mode === 'drag') out.push({ type: 'drag-cancel', kind: this.kind })
    if (this.mode === 'pinch') out.push({ type: 'pinch-end' })
    this.mode = 'ignore'
    this.remove(id)
    return out
  }

  /** Emits the lone tap once the double-tap window has passed. */
  flush(t: number): GestureEvent[] {
    const lt = this.lastTap
    if (!lt || t - lt.t < DOUBLE_MS) return []
    this.lastTap = null
    return [{ type: 'tap', x: lt.x, y: lt.y, pointer: lt.kind }]
  }

  private tap(p: Pt, t: number, out: GestureEvent[]): void {
    const zone = zoneOf(p.x, this.ctx.width)
    const s = this.streak
    // Keep counting on the same side (touch only: a mouse double-click is one action).
    if (s && p.kind !== 'mouse' && zone === s.zone && zone !== 'centre' && t - s.t <= STREAK_MS) {
      s.n++
      s.t = t
      this.lastTap = null
      out.push({ type: 'double', zone, x: p.x, y: p.y, streak: s.n, pointer: p.kind })
      return
    }
    const lt = this.lastTap
    if (lt && t - lt.t <= DOUBLE_MS && Math.abs(p.x - lt.x) <= DOUBLE_DIST && Math.abs(p.y - lt.y) <= DOUBLE_DIST) {
      this.lastTap = null
      this.streak = zone !== 'centre' && p.kind !== 'mouse' ? { zone, n: 1, t } : null
      out.push({ type: 'double', zone, x: p.x, y: p.y, streak: 1, pointer: p.kind })
      return
    }
    this.streak = null
    this.lastTap = { x: p.x, y: p.y, t, kind: p.kind }
  }

  private dragEvent(p: Pt): GestureEvent {
    const ev: GestureEvent = { type: 'drag', kind: this.kind, dx: p.x - p.x0, dy: p.y - p.y0, sx: p.x - this.prev.x, sy: p.y - this.prev.y }
    this.prev = { x: p.x, y: p.y }
    return ev
  }

  private two(): [Pt, Pt] {
    return [this.pts[this.ids[0]], this.pts[this.ids[1]]]
  }

  private remove(id: number): void {
    delete this.pts[id]
    this.ids = this.ids.filter((i) => i !== id)
    if (!this.ids.length) this.mode = 'idle'
  }
}

function dist(a: Pt, b: Pt): number {
  return Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y))
}
function mid(a: Pt, b: Pt): { x: number; y: number } {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/**
 * Seconds a horizontal swipe of `dx` px moves: the full stage width spans min(duration, s) where
 * s = max(120 s, duration / 10), so short clips scrub end to end and long VODs move ~10 % per width.
 */
export function scrubSeconds(dx: number, width: number, duration: number): number {
  if (!(width > 0) || !(duration > 0)) return 0
  const span = Math.min(duration, Math.max(120, duration / 10))
  return (dx / width) * span
}

/** Level change (volume / brightness, 0..1 scale) for a vertical swipe: up = more, 70 % of the height = full range. */
export function levelDelta(dy: number, height: number): number {
  if (!(height > 0)) return 0
  return -dy / (height * 0.7)
}

export const BRIGHT_MIN = 0.3
export const clampLevel = (v: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, v))
