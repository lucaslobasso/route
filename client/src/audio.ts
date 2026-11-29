// The app-wide audio player (phone recordings, not music: no tags or art). One <audio> element
// lives here, so playback keeps going while the user browses. Rules are in files/audio-logic.ts.

import { fileUrl, getResume, putResume } from './api/route'
import type { Entry } from './api/types'
import { nextRepeat, nextSpeed, previousRestarts, resumeDue, resumeStart, seekBy, stepIndex } from './files/audio-logic'
import type { RepeatMode } from './files/audio-logic'
import { isHiddenPath, sessionTitle } from './hidden/privacy'
import { setLocalResume } from './files/recent'
import { loadAudioPrefs, loadResumeMap, saveAudioPrefs, saveResumeMap } from './store'

export interface AudioState {
  queue: Entry[]
  index: number
  playing: boolean
  position: number
  duration: number
  speed: number
  repeat: RepeatMode
  /** The expanded player sheet is open. */
  expanded: boolean
  error: string | null
}

type Listener = () => void

class AudioPlayer {
  private el: HTMLAudioElement | null = null
  private listeners: Listener[] = []
  private lastSave = 0
  private gen = 0
  private s: AudioState = {
    queue: [], index: 0, playing: false, position: 0, duration: 0, speed: 1, repeat: 'off', expanded: false, error: null,
  }

  constructor() {
    const p = loadAudioPrefs()
    this.s.speed = p.speed
    this.s.repeat = p.repeat
  }

  get(): AudioState {
    return this.s
  }

  current(): Entry | null {
    return this.s.queue.length ? this.s.queue[this.s.index] || null : null
  }

  subscribe(fn: Listener): () => void {
    this.listeners.push(fn)
    return () => {
      const i = this.listeners.indexOf(fn)
      if (i >= 0) this.listeners.splice(i, 1)
    }
  }

  private set(p: Partial<AudioState>): void {
    this.s = { ...this.s, ...p }
    this.listeners.slice().forEach((l) => l())
  }

  private audio(): HTMLAudioElement {
    if (this.el) return this.el
    const a = new Audio()
    a.preload = 'metadata'
    a.addEventListener('timeupdate', () => {
      this.s = { ...this.s, position: a.currentTime, duration: isFinite(a.duration) ? a.duration : this.s.duration }
      this.listeners.slice().forEach((l) => l())
      if (!a.paused && resumeDue(this.lastSave, Date.now(), false)) this.saveResume()
      this.updatePosition()
    })
    a.addEventListener('play', () => { this.set({ playing: true, error: null }); this.setSession('playing') })
    a.addEventListener('pause', () => {
      this.set({ playing: false })
      this.setSession('paused')
      if (!a.ended) this.saveResume()
    })
    a.addEventListener('loadedmetadata', () => this.set({ duration: isFinite(a.duration) ? a.duration : 0 }))
    a.addEventListener('ended', () => this.onEnded())
    a.addEventListener('error', () => this.set({ playing: false, error: 'This audio cannot be played.' }))
    this.el = a
    this.bindSession()
    return a
  }

  /** Starts `entry`, with the audio files of its folder (listing order) as the queue. */
  play(entry: Entry, siblings: Entry[]): void {
    const queue = siblings.some((e) => e.path === entry.path) ? siblings : siblings.concat([entry])
    this.saveResume()
    this.set({ queue, expanded: true })
    this.load(queue.findIndex((e) => e.path === entry.path))
  }

  private load(index: number): void {
    const a = this.audio()
    const entry = this.s.queue[index]
    if (!entry) return
    const gen = ++this.gen
    this.lastSave = 0
    this.set({ index, position: 0, duration: 0, error: null })
    a.src = fileUrl(entry.path)
    a.playbackRate = this.s.speed
    this.setMetadata(entry)
    const start = () => { a.play().then(undefined, () => this.set({ playing: false })) }
    getResume(entry.path).then((r) => (r ? resumeStart(r.position, r.duration) : 0), () => 0).then((pos) => {
      if (gen !== this.gen) return
      if (pos > 0) {
        const seek = () => { a.currentTime = pos }
        if (a.readyState >= 1) seek()
        else a.addEventListener('loadedmetadata', seek, { once: true })
      }
      start()
    })
  }

  private onEnded(): void {
    this.saveResume(true)
    const n = stepIndex(this.s.index, this.s.queue.length, this.s.repeat, 1, true)
    if (n === null) {
      this.set({ playing: false })
      return
    }
    if (n === this.s.index && this.el) {
      this.el.currentTime = 0
      this.el.play().then(undefined, () => undefined)
    } else this.load(n)
  }

  toggle(): void {
    const a = this.audio()
    if (!this.current()) return
    if (a.paused) a.play().then(undefined, () => this.set({ playing: false }))
    else a.pause()
  }

  seek(seconds: number): void {
    const a = this.audio()
    a.currentTime = Math.max(0, seconds)
    this.set({ position: a.currentTime })
  }

  skip(delta: number): void {
    this.seek(seekBy(this.s.position, delta, this.s.duration))
  }

  next(): void {
    const n = stepIndex(this.s.index, this.s.queue.length, this.s.repeat, 1, false)
    if (n !== null) {
      this.saveResume()
      this.load(n)
    }
  }

  prev(): void {
    if (previousRestarts(this.s.position)) {
      this.seek(0)
      return
    }
    const n = stepIndex(this.s.index, this.s.queue.length, this.s.repeat, -1, false)
    if (n !== null) {
      this.saveResume()
      this.load(n)
    } else this.seek(0)
  }

  cycleSpeed(): void {
    this.setSpeed(nextSpeed(this.s.speed))
  }

  setSpeed(v: number): void {
    if (this.el) this.el.playbackRate = v
    this.set({ speed: v })
    saveAudioPrefs({ speed: v, repeat: this.s.repeat })
  }

  cycleRepeat(): void {
    const repeat = nextRepeat(this.s.repeat)
    this.set({ repeat })
    saveAudioPrefs({ speed: this.s.speed, repeat })
  }

  expand(on: boolean): void {
    this.set({ expanded: on })
  }

  /** True while the queue holds a file of a hidden root. */
  hasHidden(): boolean {
    return this.s.queue.some((e) => isHiddenPath(e.path))
  }

  /** Stops and hides the mini player. */
  close(): void {
    this.saveResume()
    this.gen++
    if (this.el) {
      this.el.pause()
      this.el.removeAttribute('src')
      this.el.load()
    }
    this.set({ queue: [], index: 0, playing: false, position: 0, duration: 0, expanded: false })
    this.clearSession()
  }

  /** Server resume (per user) and the local copy behind "Continue". */
  private saveResume(force = false): void {
    const e = this.current()
    const a = this.el
    if (!e || !a) return
    const now = Date.now()
    if (!resumeDue(this.lastSave, now, force || a.paused)) return
    this.lastSave = now
    const pos = a.currentTime
    const dur = isFinite(a.duration) ? a.duration : this.s.duration
    if (!(dur > 0)) return
    if (!isHiddenPath(e.path)) saveResumeMap(setLocalResume(loadResumeMap(), e.path, pos, dur, now))
    putResume(e.path, pos, dur).then(undefined, () => undefined)
  }

  // ---- Media Session --------------------------------------------------------------------

  private session(): MediaSession | null {
    const n = navigator as Navigator & { mediaSession?: MediaSession }
    return n.mediaSession || null
  }

  private bindSession(): void {
    const ms = this.session()
    if (!ms) return
    const set = (a: MediaSessionAction, f: (d: MediaSessionActionDetails) => void) => {
      try {
        ms.setActionHandler(a, f)
      } catch (e) {
        // unsupported action
      }
    }
    set('play', () => this.toggle())
    set('pause', () => this.toggle())
    set('previoustrack', () => this.prev())
    set('nexttrack', () => this.next())
    set('seekbackward', (d) => this.skip(-(d.seekOffset || 10)))
    set('seekforward', (d) => this.skip(d.seekOffset || 10))
    set('seekto', (d) => { if (typeof d.seekTime === 'number') this.seek(d.seekTime) })
  }

  private setMetadata(e: Entry): void {
    const ms = this.session()
    if (!ms || typeof MediaMetadata === 'undefined') return
    // Hidden files show as "Route" on the lock screen / notification, never by name.
    const t = sessionTitle(e.path, e.name)
    ms.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: 'Route' })
  }

  private setSession(state: MediaSessionPlaybackState): void {
    const ms = this.session()
    if (ms) ms.playbackState = state
  }

  private updatePosition(): void {
    const ms = this.session()
    if (!ms || !ms.setPositionState || !(this.s.duration > 0)) return
    try {
      ms.setPositionState({ duration: this.s.duration, position: Math.min(this.s.position, this.s.duration), playbackRate: this.s.speed })
    } catch (e) {
      // not fatal
    }
  }

  private clearSession(): void {
    const ms = this.session()
    if (ms) {
      ms.metadata = null
      ms.playbackState = 'none'
    }
  }
}

export const audio = new AudioPlayer()
