import { describe, expect, it } from 'vitest'
import { SeekQueue, SETTLE_MAX_MS, clampTarget } from './seek-queue'

describe('seek queue', () => {
  it('rapid presses add 10 s each from the pending target (exactly +30, never 60)', () => {
    const q = new SeekQueue()
    expect(q.press(10, 100, 600, 0)).toBe(110)
    // the player still reports 100 (or 103 after a keyframe snap): the next press builds on 110
    expect(q.press(10, 100, 600, 50)).toBe(120)
    expect(q.press(10, 103, 600, 90)).toBe(130)
    expect(q.shown(101, 100)).toBe(130)
    expect(q.shown(129.2, 200)).toBe(129.2)
    expect(q.pending).toBeNull()
    // settled: the next press starts from what is shown
    expect(q.press(-10, 129.2, 600, 300)).toBeCloseTo(119.2)
  })
  it('mixed directions cancel out', () => {
    const q = new SeekQueue()
    q.press(10, 50, 600, 0)
    q.press(10, 50, 600, 0)
    expect(q.press(-10, 50, 600, 0)).toBe(60)
  })
  it('clamps at 0 and before the end', () => {
    const q = new SeekQueue()
    expect(q.press(-10, 4, 600, 0)).toBe(0)
    expect(q.press(-10, 4, 600, 0)).toBe(0)
    expect(clampTarget(700, 600)).toBe(599.5)
    expect(clampTarget(700, 0)).toBe(700)
  })
  it('holds the shown time until near the target or the timeout', () => {
    const q = new SeekQueue()
    q.to(300, 600, 1000)
    expect(q.shown(10, 1500)).toBe(300)
    expect(q.shown(10, 1000 + SETTLE_MAX_MS)).toBe(10)
  })
  it('touch re-arms the timeout', () => {
    const q = new SeekQueue()
    q.to(300, 600, 0)
    q.touch(3500)
    expect(q.shown(0, 5000)).toBe(300)
  })
})
