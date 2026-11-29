import { describe, expect, it } from 'vitest'
import { NO_ZOOM, clampView, doubleTap, isZoomed, neighbour, swipeOf, zoomAt } from './zoom'

describe('image zoom', () => {
  it('keeps the zoomed layer covering the viewport', () => {
    expect(clampView({ scale: 2, x: 50, y: 50 }, 100, 100)).toEqual({ scale: 2, x: 0, y: 0 })
    expect(clampView({ scale: 2, x: -500, y: -500 }, 100, 100)).toEqual({ scale: 2, x: -100, y: -100 })
    expect(clampView({ scale: 99, x: 0, y: 0 }, 100, 100).scale).toBe(5)
    expect(clampView({ scale: 0.2, x: 0, y: 0 }, 100, 100).scale).toBe(1)
  })
  it('zooms around a point', () => {
    const v = zoomAt(NO_ZOOM, 2, 50, 50, 100, 100)
    expect(v).toEqual({ scale: 2, x: -50, y: -50 })
    expect(isZoomed(v)).toBe(true)
    expect(isZoomed(NO_ZOOM)).toBe(false)
  })
  it('double tap toggles zoom', () => {
    const z = doubleTap(NO_ZOOM, 50, 50, 100, 100)
    expect(z.scale).toBe(2.5)
    expect(doubleTap(z, 10, 10, 100, 100)).toEqual(NO_ZOOM)
  })
  it('reads swipes', () => {
    expect(swipeOf(-80, 5)).toBe('next')
    expect(swipeOf(80, 5)).toBe('prev')
    expect(swipeOf(20, 5)).toBeNull()
    expect(swipeOf(-80, 90)).toBeNull()
    expect(swipeOf(5, 150)).toBe('close')
    expect(swipeOf(5, -150)).toBeNull()
  })
  it('finds neighbours, wrapping for the slideshow', () => {
    expect(neighbour(0, 3, -1, false)).toBeNull()
    expect(neighbour(0, 3, -1, true)).toBe(2)
    expect(neighbour(2, 3, 1, true)).toBe(0)
    expect(neighbour(1, 3, 1, false)).toBe(2)
    expect(neighbour(0, 1, 1, true)).toBeNull()
  })
})
