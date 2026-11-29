// The Hidden page's unlocked session: holds the hidden token, feeds the relock state machine
// (relock.ts) from the DOM (interaction, visibility, playing media, a timer) and, on lock, cleans up
// everything hidden: stops hidden audio, drops hidden uploads from the panel, forgets the in-memory
// folder prefs, drops the token and ends it on the server.

import { getHiddenToken, hiddenRoots, hiddenState, lockHidden, onHiddenProblem, setHiddenToken } from '../api/route'
import type { Root } from '../api/types'
import { audio } from '../audio'
import { uploads } from '../uploads'
import { clearMemory, getHiddenRoots, isHiddenPath, setHiddenRoots } from './privacy'
import { LOCKED, relockReducer } from './relock'
import type { RelockEvent, RelockState } from './relock'

type Listener = () => void

const TICK_MS = 5000
const ACTIVITY_THROTTLE_MS = 1000

function videoPlaying(): boolean {
  if (typeof document === 'undefined') return false
  const vids = document.querySelectorAll('video')
  for (let i = 0; i < vids.length; i++) {
    const v = vids[i] as HTMLVideoElement
    if (!v.paused && !v.ended) return true
  }
  return false
}

class HiddenSession {
  private s: RelockState = LOCKED
  private listeners: Listener[] = []
  private roots: Root[] = []
  private detach: (() => void) | null = null
  private lastActivity = 0
  private checking = false

  get(): RelockState {
    return this.s
  }

  /** The hidden roots (with free space) of the current unlock. */
  rootList(): Root[] {
    return this.roots
  }

  subscribe(fn: Listener): () => void {
    this.listeners.push(fn)
    return () => {
      const i = this.listeners.indexOf(fn)
      if (i >= 0) this.listeners.splice(i, 1)
    }
  }

  private emit(): void {
    this.listeners.slice().forEach((l) => l())
  }

  /** After a successful unlock: keep the token, learn the hidden roots, start watching. */
  async start(token: string): Promise<void> {
    setHiddenToken(token)
    try {
      this.roots = await hiddenRoots()
    } catch (e) {
      setHiddenToken(null)
      throw e
    }
    setHiddenRoots(this.roots.map((r) => r.name))
    this.s = relockReducer(this.s, { type: 'unlock', now: Date.now() })
    this.attach()
    this.emit()
  }

  send(e: RelockEvent): void {
    const was = this.s.unlocked
    this.s = relockReducer(this.s, e)
    if (was && !this.s.unlocked) this.teardown()
  }

  activity(): void {
    const now = Date.now()
    if (now - this.lastActivity < ACTIVITY_THROTTLE_MS) return
    this.lastActivity = now
    this.send({ type: 'activity', now })
  }

  leave(): void {
    this.send({ type: 'leave' })
  }

  lock(): void {
    this.send({ type: 'lock' })
  }

  private mediaChanged(): void {
    if (!this.s.unlocked) return
    const playing = videoPlaying() || (audio.get().playing && audio.hasHidden())
    if (playing !== this.s.playing) this.send({ type: 'media', playing, now: Date.now() })
  }

  /** A hidden call got 401 / 404: ask the server whether the token still works. */
  private problem(): void {
    if (this.checking || !this.s.unlocked) return
    this.checking = true
    hiddenState().then((st) => { if (!st.unlocked) this.send({ type: 'server' }) }, () => undefined)
      .then(() => { this.checking = false })
  }

  private attach(): void {
    if (this.detach || typeof window === 'undefined') return
    const onActivity = () => this.activity()
    const onVisibility = () => { if (document.visibilityState === 'hidden') this.send({ type: 'background' }) }
    const onMedia = () => this.mediaChanged()
    const acts = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll']
    for (const a of acts) window.addEventListener(a, onActivity, { capture: true, passive: true } as AddEventListenerOptions)
    // Media events do not bubble, but a capture listener on the document still sees them.
    const medias = ['play', 'playing', 'pause', 'ended', 'emptied']
    for (const m of medias) document.addEventListener(m, onMedia, true)
    document.addEventListener('visibilitychange', onVisibility)
    const offAudio = audio.subscribe(onMedia)
    const timer = window.setInterval(() => {
      this.mediaChanged()
      this.send({ type: 'tick', now: Date.now() })
    }, TICK_MS)
    onHiddenProblem(() => this.problem())
    this.detach = () => {
      for (const a of acts) window.removeEventListener(a, onActivity, true)
      for (const m of medias) document.removeEventListener(m, onMedia, true)
      document.removeEventListener('visibilitychange', onVisibility)
      offAudio()
      window.clearInterval(timer)
      onHiddenProblem(null)
    }
  }

  private teardown(): void {
    if (this.detach) {
      this.detach()
      this.detach = null
    }
    const token = getHiddenToken()
    // Hidden audio stops while the token still works (its last resume point is saved on the server).
    if (audio.hasHidden()) audio.close()
    const roots = getHiddenRoots()
    uploads.drop((dir) => isHiddenPath(dir, roots))
    setHiddenToken(null)
    clearMemory()
    this.roots = []
    if (token) lockHidden(token).then(undefined, () => undefined)
    this.emit()
  }
}

export const hiddenSession = new HiddenSession()
