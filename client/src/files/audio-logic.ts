// Pure rules of the audio player: repeat modes, which track follows, speeds, resume saving.

export type RepeatMode = 'off' | 'folder' | 'one'

export const REPEAT_ORDER: RepeatMode[] = ['off', 'folder', 'one']
export const REPEAT_LABEL: Record<RepeatMode, string> = { off: 'Repeat off', folder: 'Repeat folder', one: 'Repeat one' }

/** off -> folder -> one -> off. */
export function nextRepeat(m: RepeatMode): RepeatMode {
  return REPEAT_ORDER[(REPEAT_ORDER.indexOf(m) + 1) % REPEAT_ORDER.length]
}

export function parseRepeat(v: unknown): RepeatMode {
  return v === 'folder' || v === 'one' ? v : 'off'
}

/**
 * The index to play after `i`. `auto` = the track ended by itself, otherwise the user pressed
 * next (dir 1) or previous (dir -1). null = stop (end of the folder with repeat off).
 */
export function stepIndex(i: number, len: number, mode: RepeatMode, dir: 1 | -1, auto: boolean): number | null {
  if (len <= 0) return null
  if (auto && mode === 'one') return i
  const n = i + dir
  if (n >= 0 && n < len) return n
  // Past either end: only repeat-folder wraps, for the buttons and for the automatic step.
  return mode === 'folder' ? (n < 0 ? len - 1 : 0) : null
}

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2]

export function nextSpeed(s: number): number {
  const i = SPEEDS.indexOf(s)
  return SPEEDS[(i + 1) % SPEEDS.length]
}

export function clampSpeed(s: number): number {
  return Math.max(SPEEDS[0], Math.min(SPEEDS[SPEEDS.length - 1], s))
}

/** "1x", "1.25x". */
export function speedLabel(s: number): string {
  return String(s) + 'x'
}

/** Previous pressed more than 3 s into a track restarts it instead of going back. */
export function previousRestarts(position: number): boolean {
  return position > 3
}

/** Seek by `delta` seconds inside [0, duration]. */
export function seekBy(position: number, delta: number, duration: number): number {
  const max = duration > 0 && isFinite(duration) ? duration : Math.max(0, position + delta)
  return Math.max(0, Math.min(max, position + delta))
}

export const RESUME_EVERY_MS = 10000
/** Where to start a file whose saved position is `position` of `duration`: not in the first seconds or the last 5 %. */
export function resumeStart(position: number, duration: number): number {
  if (!(position > 5)) return 0
  if (duration > 0 && position >= duration * 0.95) return 0
  return position
}

/** Save the position now? Every RESUME_EVERY_MS while playing, and always on pause / end / switch (`force`). */
export function resumeDue(lastSavedAt: number, now: number, force: boolean): boolean {
  return force || now - lastSavedAt >= RESUME_EVERY_MS
}
