// The player's time model and source choice. Pure: no DOM, no fetch, so all of it is unit-tested.
//
// One time model everywhere: t = source.start + video.currentTime. Direct play has start 0. The remux
// stream (/api/stream, fragmented MP4) starts at `start` seconds of the file and its own clock starts
// at 0, so seeking outside what is buffered reloads the stream with a new start.

import type { Probe } from '../../api/types'

export type Client = 'web' | 'tizen'

export interface Source {
  kind: 'direct' | 'remux'
  url: string
  /** Seconds of the file where this source's clock is 0 (always 0 for direct play). */
  start: number
  /** Audio stream index asked for (remux only). */
  audio?: number
}

export interface UrlBuilders {
  fileUrl(path: string): string
  streamUrl(path: string, opts: { client: Client; audio?: number; start?: number }): string
}

export interface SourceOpts {
  path: string
  client: Client
  /** Where playback should begin, in file seconds. */
  at: number
  /** Audio stream index; any explicit choice needs the remux (browsers cannot switch tracks). */
  audio?: number
  /** Direct play failed once at runtime: use the remux from now on. */
  forceRemux?: boolean
}

/** Can this file play straight from /api/file on this client? A missing probe = try anyway. */
export function canDirect(p: Probe | null, client: Client): boolean {
  if (!p) return true
  return client === 'tizen' ? !!p.directPlay.tizen : !!p.directPlay.web
}

/**
 * Direct play when the probe allows it (and no audio track was picked, and it has not failed);
 * else the remux, started at `at` (the server floors it to whole seconds, so the model does too).
 */
export function chooseSource(p: Probe | null, o: SourceOpts, u: UrlBuilders): Source {
  if (!o.forceRemux && o.audio === undefined && canDirect(p, o.client)) {
    return { kind: 'direct', url: u.fileUrl(o.path), start: 0 }
  }
  const start = Math.max(0, Math.floor(o.at))
  return { kind: 'remux', url: u.streamUrl(o.path, { client: o.client, audio: o.audio, start }), start, audio: o.audio }
}

/** File time shown to the viewer for a <video> currentTime. */
export function fileTime(src: Source, currentTime: number): number {
  return src.start + (currentTime > 0 ? currentTime : 0)
}

/** Where to seek a fresh source to once it has loaded (direct play resumes mid-file; remux already starts there). */
export function initialCurrentTime(src: Source, at: number): number {
  return src.kind === 'direct' ? Math.max(0, at) : Math.max(0, at - src.start)
}

export type SeekPlan = { type: 'local'; currentTime: number } | { type: 'reload'; start: number }

/** Buffered ranges as plain pairs (TimeRanges converted by the caller). */
export type Ranges = [number, number][]

/**
 * How to reach file time `target`. Direct play always seeks locally. The remux can only seek inside
 * what it already has (it is a live-ish stream with no byte ranges): inside a buffered range, or
 * a little ahead of the end of one (playback reaches it soon); anything else reloads.
 */
export function planSeek(src: Source, target: number, buffered: Ranges): SeekPlan {
  if (src.kind === 'direct') return { type: 'local', currentTime: Math.max(0, target) }
  const local = target - src.start
  if (local >= 0) {
    for (const [s, e] of buffered) {
      if (local >= s - 0.25 && local <= e + 1) return { type: 'local', currentTime: local }
    }
  }
  return { type: 'reload', start: Math.max(0, Math.floor(target)) }
}

export function rangesOf(tr: { length: number; start(i: number): number; end(i: number): number } | null | undefined): Ranges {
  const out: Ranges = []
  if (!tr) return out
  for (let i = 0; i < tr.length; i++) out.push([tr.start(i), tr.end(i)])
  return out
}

/** The resume decision: auto-resume when past 10 s and before 95 %. */
export function resumeAt(position: number | null | undefined, duration: number): number {
  if (!position || position <= 10) return 0
  if (duration > 0 && position >= duration * 0.95) return 0
  return position
}

/** "1:02:03" / "4:05" (negative clamps to 0). */
export function fmtTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0
  const s = Math.floor(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const p2 = (n: number) => (n < 10 ? '0' : '') + n
  return h > 0 ? h + ':' + p2(m) + ':' + p2(ss) : m + ':' + p2(ss)
}

/** Seconds per frame from the probe, 1/30 when unknown or nonsense. */
export function frameStep(p: Probe | null): number {
  const fps = p && p.video ? p.video.fps : 0
  return fps > 1 && fps < 1000 ? 1 / fps : 1 / 30
}

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3]

/** Next speed up (dir 1) or down (-1) from the current rate (snaps to the list). */
export function stepSpeed(rate: number, dir: 1 | -1): number {
  let i = 0
  let best = Infinity
  SPEEDS.forEach((s, k) => {
    const d = Math.abs(s - rate)
    if (d < best) { best = d; i = k }
  })
  return SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, i + dir))]
}
