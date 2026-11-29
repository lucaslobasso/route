// Exact ±10 s seeking (Terminal's fix): rapid presses add up from the pending target, never from
// a position the player has not reached yet, so three presses are exactly +30 s (never 60). The
// shown time is held at the target until the player reports a time near it (keyframe landing) or
// SETTLE_MAX_S pass. Pure: time comes in as an argument.

export const SEEK_STEP = 10
/** A seek never lands closer to the end than this (seeking to the very end stalls some players). */
export const END_MARGIN = 0.5
export const SETTLE_NEAR = 2
export const SETTLE_MAX_MS = 4000

export function clampTarget(t: number, duration: number): number {
  const max = duration > 0 ? Math.max(0, duration - END_MARGIN) : Infinity
  return Math.max(0, Math.min(max, t))
}

export class SeekQueue {
  /** The target the viewer asked for and the player has not reached yet. */
  pending: number | null = null
  private since = 0

  /** One press of `delta` seconds; returns the new target. */
  press(delta: number, shown: number, duration: number, now: number): number {
    return this.to((this.pending !== null ? this.pending : shown) + delta, duration, now)
  }

  /** An absolute seek (bar click, scrub, resume). */
  to(t: number, duration: number, now: number): number {
    this.pending = clampTarget(t, duration)
    this.since = now
    return this.pending
  }

  /** The time to show for a reported player time; ends the hold once the report is believable. */
  shown(reported: number, now: number): number {
    if (this.pending === null) return reported
    if (Math.abs(reported - this.pending) <= SETTLE_NEAR || now - this.since >= SETTLE_MAX_MS) {
      this.pending = null
      return reported
    }
    return this.pending
  }

  /** Re-arm the timeout (a reload started; its first report should not end the hold early). */
  touch(now: number): void {
    this.since = now
  }

  clear(): void {
    this.pending = null
  }
}
