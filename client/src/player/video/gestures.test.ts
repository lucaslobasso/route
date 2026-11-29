import { describe, expect, it } from 'vitest'
import { DOUBLE_MS, GestureTracker, STREAK_MS, levelDelta, scrubSeconds, zoneOf } from './gestures'
import type { GestureCtx } from './gestures'

const ctx = (o: Partial<GestureCtx> = {}): GestureCtx => ({ width: 300, height: 600, zoomed: false, dragPans: false, ...o })
const tap = (g: GestureTracker, x: number, y: number, t: number, id = 1) => [...g.down(id, x, y, t), ...g.up(id, x, y, t + 50)]
const types = (evs: { type: string }[]) => evs.map((e) => e.type)

describe('taps', () => {
  it('a lone tap comes out after the double-tap window', () => {
    const g = new GestureTracker(ctx())
    expect(tap(g, 150, 300, 0)).toEqual([])
    expect(g.tapPending()).toBe(true)
    expect(g.flush(100)).toEqual([])
    expect(g.flush(50 + DOUBLE_MS)).toEqual([{ type: 'tap', x: 150, y: 300, pointer: 'touch' }])
    expect(g.tapPending()).toBe(false)
  })
  it('double taps by zone, and the side streak keeps counting', () => {
    const g = new GestureTracker(ctx())
    tap(g, 20, 300, 0)
    expect(tap(g, 25, 300, 150)).toEqual([{ type: 'double', zone: 'left', x: 25, y: 300, streak: 1, pointer: 'touch' }])
    expect(tap(g, 30, 310, 500)[0]).toMatchObject({ type: 'double', zone: 'left', streak: 2 })
    expect(tap(g, 30, 310, 900)[0]).toMatchObject({ streak: 3 })
    // too late: a fresh single tap
    expect(tap(g, 30, 310, 900 + STREAK_MS + 100)).toEqual([])
  })
  it('the streak ends when tapping the other side', () => {
    const g = new GestureTracker(ctx())
    tap(g, 280, 300, 0)
    expect(tap(g, 280, 300, 100)[0]).toMatchObject({ zone: 'right', streak: 1 })
    expect(tap(g, 20, 300, 300)).toEqual([])
  })
  it('centre double tap has no streak', () => {
    const g = new GestureTracker(ctx())
    tap(g, 150, 300, 0)
    expect(tap(g, 150, 300, 100)[0]).toMatchObject({ zone: 'centre', streak: 1 })
    expect(tap(g, 150, 300, 300)).toEqual([])
  })
  it('a long press is not a tap', () => {
    const g = new GestureTracker(ctx())
    g.down(1, 10, 10, 0)
    expect(g.up(1, 10, 10, 1000)).toEqual([])
    expect(g.tapPending()).toBe(false)
  })
  it('zones', () => {
    expect([zoneOf(0, 300), zoneOf(150, 300), zoneOf(299, 300)]).toEqual(['left', 'centre', 'right'])
  })
})

describe('drags', () => {
  it('horizontal = scrub, with totals and steps', () => {
    const g = new GestureTracker(ctx())
    g.down(1, 100, 300, 0)
    expect(g.move(1, 105, 301, 10)).toEqual([])
    const s = g.move(1, 130, 305, 20)
    expect(types(s)).toEqual(['drag-start', 'drag'])
    expect(s[0]).toMatchObject({ kind: 'scrub' })
    expect(s[1]).toMatchObject({ dx: 30, dy: 5, sx: 30, sy: 5 })
    expect(g.move(1, 150, 305, 30)[0]).toMatchObject({ dx: 50, sx: 20 })
    expect(g.up(1, 150, 305, 40)).toEqual([{ type: 'drag-end', kind: 'scrub', dx: 50, dy: 5 }])
    expect(g.tapPending()).toBe(false)
  })
  it('vertical: left half = brightness, right half = volume', () => {
    const g = new GestureTracker(ctx())
    g.down(1, 50, 300, 0)
    expect(g.move(1, 52, 250, 10)[0]).toMatchObject({ type: 'drag-start', kind: 'brightness' })
    g.up(1, 52, 250, 20)
    g.down(2, 250, 300, 100)
    expect(g.move(2, 250, 350, 110)[0]).toMatchObject({ kind: 'volume' })
  })
  it('zoomed + unlocked: one finger pans; zoomed + locked: swipes as at 1x', () => {
    const g = new GestureTracker(ctx({ zoomed: true, dragPans: true }))
    g.down(1, 100, 300, 0)
    expect(g.move(1, 130, 300, 10)[0]).toMatchObject({ kind: 'pan' })
    g.up(1, 130, 300, 20)
    g.ctx = ctx({ zoomed: true, dragPans: false })
    g.down(1, 100, 300, 100)
    expect(g.move(1, 130, 300, 110)[0]).toMatchObject({ kind: 'scrub' })
  })
  it('mouse: drag pans only when zoomed, never scrubs', () => {
    const g = new GestureTracker(ctx())
    g.down(1, 100, 300, 0, 'mouse')
    expect(g.move(1, 200, 300, 10)).toEqual([])
    expect(g.up(1, 200, 300, 20)).toEqual([])
    g.ctx = ctx({ zoomed: true, dragPans: false })
    g.down(1, 100, 300, 100, 'mouse')
    expect(g.move(1, 200, 300, 110)[0]).toMatchObject({ kind: 'pan' })
  })
})

describe('pinch', () => {
  it('a second finger cancels a drag and pinches', () => {
    const g = new GestureTracker(ctx())
    g.down(1, 100, 300, 0)
    g.move(1, 130, 300, 10)
    const p = g.down(2, 200, 300, 20)
    expect(types(p)).toEqual(['drag-cancel', 'pinch-start'])
    expect(p[1]).toMatchObject({ cx: 165, cy: 300 })
    const m = g.move(2, 270, 300, 30)
    expect(m[0].type).toBe('pinch')
    const e = m[0] as { scale: number; mx: number }
    expect(e.scale).toBeCloseTo(140 / 70)
    expect(e.mx).toBeCloseTo(35)
    expect(g.up(2, 270, 300, 40)).toEqual([{ type: 'pinch-end' }])
    // the finger left behind does nothing until lifted
    expect(g.move(1, 50, 300, 50)).toEqual([])
    expect(g.up(1, 50, 300, 60)).toEqual([])
    expect(g.active()).toBe(false)
  })
  it('two-finger drag pans (centre movement, scale ~1)', () => {
    const g = new GestureTracker(ctx({ zoomed: true }))
    g.down(1, 100, 100, 0)
    g.down(2, 200, 100, 0)
    const m = g.move(1, 100, 150, 10).concat(g.move(2, 200, 150, 10))
    // fingers report one at a time: the scales multiply back to 1
    expect(m.reduce((a, e) => a * (e as { scale: number }).scale, 1)).toBeCloseTo(1)
    expect(m.reduce((a, e) => a + (e as { my: number }).my, 0)).toBeCloseTo(50)
  })
  it('cancel ends cleanly', () => {
    const g = new GestureTracker(ctx())
    g.down(1, 100, 300, 0)
    g.move(1, 130, 300, 10)
    expect(g.cancel(1)).toEqual([{ type: 'drag-cancel', kind: 'scrub' }])
    expect(g.active()).toBe(false)
  })
})

describe('sensitivity', () => {
  it('scrub spans min(duration, max(120, duration/10)) per width', () => {
    expect(scrubSeconds(300, 300, 60)).toBe(60)
    expect(scrubSeconds(150, 300, 600)).toBe(60)
    expect(scrubSeconds(300, 300, 3 * 3600)).toBe(1080)
    expect(scrubSeconds(-300, 300, 600)).toBe(-120)
    expect(scrubSeconds(10, 0, 600)).toBe(0)
  })
  it('levels: up is more', () => {
    expect(levelDelta(-420, 600)).toBeCloseTo(1)
    expect(levelDelta(42, 600)).toBeCloseTo(-0.1)
  })
})
