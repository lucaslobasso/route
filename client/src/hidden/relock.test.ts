import { describe, expect, it } from 'vitest'
import { IDLE_MS, LOCKED, idleLeft, lockMessage, relockReducer } from './relock'
import type { RelockEvent, RelockState } from './relock'

const run = (events: RelockEvent[], from: RelockState = LOCKED): RelockState => events.reduce(relockReducer, from)

describe('hidden relock state machine', () => {
  it('unlocks and stays unlocked while there is interaction', () => {
    const s = run([{ type: 'unlock', now: 0 }, { type: 'activity', now: IDLE_MS - 1 }, { type: 'tick', now: 2 * IDLE_MS - 2 }])
    expect(s.unlocked).toBe(true)
    expect(idleLeft(s, 2 * IDLE_MS - 2)).toBe(1)
  })

  it('locks after 5 idle minutes', () => {
    const s = run([{ type: 'unlock', now: 1000 }, { type: 'tick', now: 1000 + IDLE_MS - 1 }])
    expect(s.unlocked).toBe(true)
    const t = relockReducer(s, { type: 'tick', now: 1000 + IDLE_MS })
    expect(t).toEqual({ unlocked: false, last: 0, playing: false, reason: 'idle' })
    expect(lockMessage(t.reason)).toMatch(/5 minutes/)
  })

  it('a playing video or audio counts as interaction', () => {
    let s = run([{ type: 'unlock', now: 0 }, { type: 'media', playing: true, now: 10 }])
    s = relockReducer(s, { type: 'tick', now: 10 * IDLE_MS })
    expect(s.unlocked).toBe(true)
    expect(idleLeft(s, 10 * IDLE_MS)).toBe(Infinity)
    // Stopping restarts the idle clock from then.
    s = relockReducer(s, { type: 'media', playing: false, now: 10 * IDLE_MS })
    expect(relockReducer(s, { type: 'tick', now: 11 * IDLE_MS - 1 }).unlocked).toBe(true)
    expect(relockReducer(s, { type: 'tick', now: 11 * IDLE_MS }).reason).toBe('idle')
  })

  it('locks at once on leaving the page, going to the background, a server refusal or Lock', () => {
    const open = run([{ type: 'unlock', now: 0 }, { type: 'media', playing: true, now: 1 }])
    expect(relockReducer(open, { type: 'leave' }).reason).toBe('leave')
    expect(relockReducer(open, { type: 'background' }).reason).toBe('background')
    expect(relockReducer(open, { type: 'server' }).reason).toBe('server')
    expect(relockReducer(open, { type: 'lock' }).reason).toBe('manual')
    expect(lockMessage('leave')).toBeNull()
    expect(lockMessage('manual')).toBeNull()
    expect(lockMessage('background')).toBeTruthy()
  })

  it('ignores events while locked', () => {
    expect(run([{ type: 'activity', now: 5 }, { type: 'media', playing: true, now: 5 }, { type: 'tick', now: 1e9 }, { type: 'leave' }])).toBe(LOCKED)
    const after = run([{ type: 'unlock', now: 0 }, { type: 'background' }])
    expect(relockReducer(after, { type: 'activity', now: 9 })).toBe(after)
    expect(relockReducer(after, { type: 'leave' })).toBe(after) // keeps the first reason
  })

  it('activity never moves the clock backwards', () => {
    const s = run([{ type: 'unlock', now: 100 }, { type: 'activity', now: 50 }])
    expect(s.last).toBe(100)
  })
})
