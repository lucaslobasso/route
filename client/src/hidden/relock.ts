// When the Hidden page locks again. Pure state machine (hidden/session.ts feeds it DOM events and a
// timer): leaving the page, the app going to the background, 5 minutes without interaction (a
// playing video or audio counts as interaction), a lost token on the server, or the Lock button.

/** Idle time on the Hidden page before it locks (the server's own backstop is 15 minutes). */
export const IDLE_MS = 5 * 60 * 1000

export type LockReason = 'leave' | 'background' | 'idle' | 'server' | 'manual'

export interface RelockState {
  unlocked: boolean
  /** Last interaction (ms). */
  last: number
  /** Hidden media is playing: the idle clock does not run. */
  playing: boolean
  /** Why it locked last (null while unlocked or before the first unlock). */
  reason: LockReason | null
}

export type RelockEvent =
  | { type: 'unlock'; now: number }
  | { type: 'activity'; now: number }
  | { type: 'media'; playing: boolean; now: number }
  | { type: 'tick'; now: number }
  | { type: 'leave' }
  | { type: 'background' }
  | { type: 'server' }
  | { type: 'lock' }

export const LOCKED: RelockState = { unlocked: false, last: 0, playing: false, reason: null }

function locked(reason: LockReason): RelockState {
  return { unlocked: false, last: 0, playing: false, reason }
}

export function relockReducer(s: RelockState, e: RelockEvent): RelockState {
  switch (e.type) {
    case 'unlock':
      return { unlocked: true, last: e.now, playing: false, reason: null }
    case 'activity':
      return s.unlocked ? { ...s, last: Math.max(s.last, e.now) } : s
    case 'media':
      // Starting or stopping playback is an interaction too: the idle clock restarts when it stops.
      return s.unlocked ? { ...s, playing: e.playing, last: Math.max(s.last, e.now) } : s
    case 'tick':
      if (!s.unlocked || s.playing) return s
      return e.now - s.last >= IDLE_MS ? locked('idle') : s
    case 'leave':
      return s.unlocked ? locked('leave') : s
    case 'background':
      return s.unlocked ? locked('background') : s
    case 'server':
      return s.unlocked ? locked('server') : s
    case 'lock':
      return s.unlocked ? locked('manual') : s
  }
  return s
}

/** Milliseconds until the idle lock (Infinity while locked or while media plays). */
export function idleLeft(s: RelockState, now: number): number {
  if (!s.unlocked || s.playing) return Infinity
  return Math.max(0, s.last + IDLE_MS - now)
}

/** The toast after a lock, or null when the user locked it themselves / left the page. */
export function lockMessage(reason: LockReason | null): string | null {
  switch (reason) {
    case 'idle': return 'Hidden files locked after 5 minutes without use'
    case 'background': return 'Hidden files locked'
    case 'server': return 'Hidden files locked (the server ended the session)'
    default: return null
  }
}
