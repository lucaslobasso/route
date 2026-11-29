import { describe, expect, it } from 'vitest'
import { SPEEDS, nextRepeat, nextSpeed, parseRepeat, previousRestarts, resumeDue, resumeStart, seekBy, stepIndex } from './audio-logic'

describe('audio rules', () => {
  it('cycles repeat off -> folder -> one -> off', () => {
    expect(nextRepeat('off')).toBe('folder')
    expect(nextRepeat('folder')).toBe('one')
    expect(nextRepeat('one')).toBe('off')
    expect(parseRepeat('nope')).toBe('off')
    expect(parseRepeat('one')).toBe('one')
  })
  it('plays the folder in order and stops at the end with repeat off', () => {
    expect(stepIndex(0, 3, 'off', 1, true)).toBe(1)
    expect(stepIndex(2, 3, 'off', 1, true)).toBeNull()
    expect(stepIndex(0, 3, 'off', -1, false)).toBeNull()
  })
  it('wraps with repeat folder', () => {
    expect(stepIndex(2, 3, 'folder', 1, true)).toBe(0)
    expect(stepIndex(0, 3, 'folder', -1, false)).toBe(2)
  })
  it('repeat one replays only when the track ends by itself', () => {
    expect(stepIndex(1, 3, 'one', 1, true)).toBe(1)
    expect(stepIndex(1, 3, 'one', 1, false)).toBe(2)
    expect(stepIndex(2, 3, 'one', 1, false)).toBeNull()
  })
  it('handles an empty queue', () => {
    expect(stepIndex(0, 0, 'folder', 1, true)).toBeNull()
  })
  it('cycles speeds 0.75 to 2 and wraps', () => {
    expect(SPEEDS[0]).toBe(0.75)
    expect(nextSpeed(1)).toBe(1.25)
    expect(nextSpeed(2)).toBe(0.75)
    expect(nextSpeed(3)).toBe(0.75)
  })
  it('restarts a track on previous after 3 s', () => {
    expect(previousRestarts(2.9)).toBe(false)
    expect(previousRestarts(3.1)).toBe(true)
  })
  it('seeks inside the track', () => {
    expect(seekBy(5, -10, 100)).toBe(0)
    expect(seekBy(95, 10, 100)).toBe(100)
    expect(seekBy(50, 10, 100)).toBe(60)
    expect(seekBy(50, 10, NaN)).toBe(60)
  })
  it('resumes only for a meaningful position', () => {
    expect(resumeStart(3, 100)).toBe(0)
    expect(resumeStart(50, 100)).toBe(50)
    expect(resumeStart(96, 100)).toBe(0)
  })
  it('saves the position every 10 s and on demand', () => {
    expect(resumeDue(0, 9999, false)).toBe(false)
    expect(resumeDue(0, 10000, false)).toBe(true)
    expect(resumeDue(0, 1, true)).toBe(true)
  })
})
