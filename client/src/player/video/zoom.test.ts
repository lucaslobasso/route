import { describe, expect, it } from 'vitest'
import {
  arrowsPan, clamp, cycleZoom, doubleTapZoom, dragPans, fitBox, initialZoom, isZoomed, nextRotation, panBy, panLimits, panStep,
  probeDims, reset, rotateTo, toggleLock, togglePanMode, videoStyle, zoomAt, zoomBy,
} from './zoom'
import type { Geom } from './zoom'

// 1920x1080 stage, landscape 1920x1080 video; portrait phone video 1080x1920
const land: Geom = { cw: 1920, ch: 1080, vw: 1920, vh: 1080, rot: 0 }
const port: Geom = { cw: 1920, ch: 1080, vw: 1080, vh: 1920, rot: 0 }

describe('fit', () => {
  it('fits landscape exactly and portrait pillarboxed', () => {
    expect(fitBox(land)).toEqual({ w: 1920, h: 1080, left: 0, top: 0, dw: 1920, dh: 1080 })
    const b = fitBox(port)
    expect(b.h).toBeCloseTo(1080)
    expect(b.w).toBeCloseTo(607.5)
    expect(b.left).toBeCloseTo((1920 - 607.5) / 2)
  })
  it('rotating a portrait video 90 fills a landscape stage', () => {
    const b = fitBox({ ...port, rot: 90 })
    expect(b.dw).toBeCloseTo(1920)
    expect(b.dh).toBeCloseTo(1080)
    expect(b.w).toBeCloseTo(1080)
    expect(b.h).toBeCloseTo(1920)
    expect(b.top).toBeCloseTo(-420)
  })
  it('handles unknown sizes', () => {
    expect(fitBox({ cw: 100, ch: 50, vw: 0, vh: 0, rot: 0 })).toEqual({ w: 100, h: 50, left: 0, top: 0, dw: 100, dh: 50 })
  })
})

describe('zoom + pan', () => {
  it('pan limits grow with scale', () => {
    expect(panLimits(land, 1)).toEqual({ x: 0, y: 0 })
    expect(panLimits(land, 2)).toEqual({ x: 960, y: 540 })
    // portrait at 2x: 1215 wide < 1920, so no horizontal pan; vertical 540
    const l = panLimits(port, 2)
    expect(l.x).toBe(0)
    expect(l.y).toBeCloseTo(540)
  })
  it('zooms about a point and clamps', () => {
    const z = zoomAt(initialZoom(), land, 2, 400, 200)
    expect(z.scale).toBe(2)
    expect(z.tx).toBe(-400)
    expect(z.ty).toBe(-200)
    expect(zoomAt(initialZoom(), land, 10).scale).toBe(6)
    expect(zoomAt(initialZoom(), land, 0.2).scale).toBe(1)
    // zooming about the corner keeps the corner put: exactly at the pan limit
    const c = zoomAt(initialZoom(), land, 4, 960, 540)
    expect(c.tx).toBe(-2880)
    expect(c.ty).toBe(-1620)
    // zooming out from there pulls the picture back inside the bounds
    const o = zoomAt(c, land, 2, -960, -540)
    expect(o.tx).toBe(-960)
    expect(o.ty).toBe(-540)
  })
  it('zooming back to 1 recentres', () => {
    const z = zoomBy(zoomAt(initialZoom(), land, 3, 300, 100), land, 1 / 3)
    expect(z.scale).toBeCloseTo(1)
    expect(z.tx).toBe(0)
    expect(z.ty).toBe(0)
  })
  it('pans inside bounds only', () => {
    const z = zoomAt(initialZoom(), land, 2)
    expect(panBy(z, land, 5000, -5000)).toMatchObject({ tx: 960, ty: -540 })
    expect(panBy(initialZoom(), land, 100, 100)).toMatchObject({ tx: 0, ty: 0 })
    // right arrow moves the view right = picture moves left
    expect(panStep(z, land, 1, 0).tx).toBeCloseTo(-192)
  })
  it('rotation re-clamps the pan', () => {
    let z = panBy(zoomAt(initialZoom(), land, 2), land, 900, 500)
    z = rotateTo(z, land, 90)
    // rotated 1920x1080 in a 1920x1080 stage: shown 607.5x1080 at 1x, 1215x2160 at 2x
    const lim = panLimits({ ...land, rot: 90 }, 2)
    expect(lim.x).toBe(0)
    expect(lim.y).toBeCloseTo(540)
    expect(z.tx).toBe(0)
    expect(z.ty).toBe(500)
  })
  it('cycles 1 -> 1.5 -> 2 -> 3 -> 1', () => {
    let z = initialZoom()
    const seen: number[] = []
    for (let i = 0; i < 5; i++) {
      z = cycleZoom(z, land)
      seen.push(z.scale)
    }
    expect(seen).toEqual([1.5, 2, 3, 1, 1.5])
    expect(cycleZoom({ ...initialZoom(), scale: 4.5 }, land).scale).toBe(1)
  })
})

describe('lock + pan mode', () => {
  it('locked: double tap does nothing, unlocked toggles 1x/2x', () => {
    const z2 = doubleTapZoom(initialZoom(), land, 100, 50)
    expect(z2.scale).toBe(2)
    expect(doubleTapZoom(z2, land, 0, 0).scale).toBe(1)
    const locked = toggleLock(z2)
    expect(doubleTapZoom(locked, land, 0, 0)).toBe(locked)
  })
  it('arrows pan only in pan mode while zoomed', () => {
    const z = zoomAt(initialZoom(), land, 2)
    expect(arrowsPan(z)).toBe(false)
    expect(arrowsPan(toggleLock(z))).toBe(false) // a locked zoom keeps arrows seeking
    const pm = togglePanMode(z)
    expect(arrowsPan(pm)).toBe(true)
    expect(togglePanMode(initialZoom()).panMode).toBe(false)
    expect(clamp({ ...pm, scale: 1 }, land).panMode).toBe(false)
  })
  it('one-finger drag pans only when zoomed and unlocked', () => {
    const z = zoomAt(initialZoom(), land, 2)
    expect(dragPans(z)).toBe(true)
    expect(dragPans(toggleLock(z))).toBe(false)
    expect(dragPans(initialZoom())).toBe(false)
    expect(isZoomed(reset(z))).toBe(false)
    expect(reset(toggleLock(z)).locked).toBe(false)
  })
})

describe('style + helpers', () => {
  it('builds the transform', () => {
    const st = videoStyle(zoomAt(initialZoom(), port, 2, 0, 100), port)
    expect(st.transform).toBe('translate(0px,-100px) rotate(0deg) scale(2)')
    expect(st.width).toBe('607.5px')
  })
  it('rotation cycle and probe dims', () => {
    expect([nextRotation(0), nextRotation(90), nextRotation(180), nextRotation(270)]).toEqual([90, 180, 270, 0])
    expect(probeDims({ width: 1920, height: 1080, rotation: -90 })).toEqual({ vw: 1080, vh: 1920 })
    expect(probeDims({ width: 1920, height: 1080, rotation: 180 })).toEqual({ vw: 1920, vh: 1080 })
    expect(probeDims(undefined)).toEqual({ vw: 16, vh: 9 })
  })
})
