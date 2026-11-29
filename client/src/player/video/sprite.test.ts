import { describe, expect, it } from 'vitest'
import { tileFor } from './sprite'

const s = { url: '/x', interval: 6, cols: 10, rows: 10, width: 160, height: 90, count: 95 }

describe('sprite tiles', () => {
  it('picks the tile by interval and positions it in the grid', () => {
    expect(tileFor(s, 0)).toEqual({ index: 0, width: 160, height: 90, position: '0px 0px', size: '1600px 900px' })
    const t = tileFor(s, 6 * 23 + 2)
    expect(t.index).toBe(23)
    expect(t.position).toBe('-480px -180px')
  })
  it('clamps to the last tile and to 0', () => {
    expect(tileFor(s, 99999).index).toBe(94)
    expect(tileFor(s, 99999).position).toBe('-640px -810px')
    expect(tileFor(s, -5).index).toBe(0)
  })
  it('scales to a display width', () => {
    const t = tileFor(s, 6 * 11, 240)
    expect(t.width).toBe(240)
    expect(t.height).toBe(135)
    expect(t.position).toBe('-240px -135px')
    expect(t.size).toBe('2400px 1350px')
  })
})
