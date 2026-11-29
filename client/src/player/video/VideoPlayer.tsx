// Route's video player: a full-screen overlay for raw files (OBS VODs, phone clips, camera files).
// Direct play from /api/file when the probe allows it, else the fMP4 remux (/api/stream) with one
// time model (t = start + currentTime). Zoom / pan / rotate on the picture, trim to a clip, scrub
// thumbnails, phone gestures, keyboard and TV remote. The maths lives in the pure modules next to
// this file (timeline, seek-queue, sprite, zoom, gestures, keys), all unit-tested.

import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Entry, Probe, Sprite } from '../../api/types'
import * as api from '../../api/route'
import { Ico } from './icons'
import { keyIntent } from './keys'
import type { KeyIntent } from './keys'
import { SEEK_STEP, SeekQueue, clampTarget } from './seek-queue'
import { tileFor } from './sprite'
import {
  SPEEDS, chooseSource, fileTime, fmtTime, frameStep, initialCurrentTime, planSeek, rangesOf, resumeAt, stepSpeed,
} from './timeline'
import type { Client, Source } from './timeline'
import {
  BRIGHT_MIN, DOUBLE_MS, GestureTracker, clampLevel, levelDelta, scrubSeconds,
} from './gestures'
import type { GestureEvent, PointerKind } from './gestures'
import {
  KEY_ZOOM_FACTOR, arrowsPan, cycleZoom, doubleTapZoom, dragPans, initialZoom, isZoomed, nextRotation, panBy, panStep,
  probeDims, reset, rotateTo, toggleLock, togglePanMode, videoStyle, zoomBy,
} from './zoom'
import type { Geom, Rotation, ZoomState } from './zoom'
import './video.css'

declare const __TIZEN__: boolean

export interface VideoPlayerProps {
  entry: Entry
  /** Folder videos in the current sort order. */
  siblings: Entry[]
  onOpen(entry: Entry): void
  onClose(): void
  /** A trim created a clip / a rotate rewrote the file: the parent reloads the listing. */
  onChanged(): void
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const w = window as any
const doc = document as any
const IS_TV: boolean = __TIZEN__ || typeof w.tizen !== 'undefined'
const CLIENT: Client = IS_TV ? 'tizen' : 'web'
const HIDE_MS = 3000
const COUNTDOWN_S = 5
const RESUME_EVERY_MS = 10000
const RELOAD_DEBOUNCE_MS = 450
const URLS = { fileUrl: (p: string) => api.fileUrl(p), streamUrl: api.streamUrl }

type Menu = null | 'speed' | 'audio' | 'rotate-confirm'

interface Trim { in: number | null; out: number | null; loop: boolean; saving: boolean }

interface M {
  props: VideoPlayerProps
  dead: boolean
  raf: number
  probe: Probe | null
  src: Source | null
  audio: number | undefined
  forceRemux: boolean
  bust: string
  dur: number
  t: number
  loadAt: number
  started: boolean
  waiting: boolean
  ended: boolean
  error: string | null
  seek: SeekQueue
  reloadTimer: number
  zoom: ZoomState
  rot: Rotation
  cw: number
  ch: number
  vw: number
  vh: number
  osd: boolean
  osdFocus: boolean
  overControls: boolean
  hideTimer: number
  menu: Menu
  trim: Trim | null
  rate: number
  bright: number
  level: null | { kind: 'volume' | 'brightness'; value: number }
  levelTimer: number
  ripple: null | { side: 'left' | 'right'; secs: number; n: number }
  rippleTimer: number
  scrub: null | { t: number; t0: number; from: 'swipe' | 'bar' }
  hover: number | null
  barDrag: null | 'seek' | 'in' | 'out'
  dragStart: number
  sprite: Sprite | null
  toast: null | { text: string; action?: { label: string; fn: () => void } }
  toastTimer: number
  countdown: number | null
  countdownTimer: number
  lastPut: number
  g: GestureTracker
  tapTimer: number
  wake: any
  lastMouse: { x: number; y: number }
  volStart: number
  brightStart: number
  /** The pending seek came from ±10 s presses: show the preview above the bar. */
  keySeek: boolean
}

function newM(props: VideoPlayerProps): M {
  return {
    props, dead: false, raf: 0, probe: null, src: null, audio: undefined, forceRemux: false, bust: '', dur: 0, t: 0, loadAt: 0,
    started: false, waiting: true, ended: false, error: null, seek: new SeekQueue(), reloadTimer: 0,
    zoom: initialZoom(), rot: 0, cw: 0, ch: 0, vw: 16, vh: 9,
    osd: true, osdFocus: false, overControls: false, hideTimer: 0, menu: null, trim: null, rate: 1, bright: 1,
    level: null, levelTimer: 0, ripple: null, rippleTimer: 0, scrub: null, hover: null, barDrag: null, dragStart: 0,
    sprite: null, toast: null, toastTimer: 0, countdown: null, countdownTimer: 0, lastPut: 0,
    g: new GestureTracker({ width: 1, height: 1, zoomed: false, dragPans: false }), tapTimer: 0, wake: null,
    lastMouse: { x: -1, y: -1 }, volStart: 1, brightStart: 1, keySeek: false,
  }
}

export default function VideoPlayer(props: VideoPlayerProps): JSX.Element {
  // A new file = a fresh player (all state is per file).
  return <Player key={props.entry.path} {...props} />
}

function Player(props: VideoPlayerProps): JSX.Element {
  const [, setTick] = useState(0)
  const mref = useRef<M | null>(null)
  if (!mref.current) mref.current = newM(props)
  const m = mref.current
  m.props = props
  const rootRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const osdRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const path = props.entry.path
  const vid = (): HTMLVideoElement | null => videoRef.current

  function render(): void {
    if (m.dead || m.raf) return
    m.raf = requestAnimationFrame(() => {
      m.raf = 0
      if (!m.dead) setTick((n) => n + 1)
    })
  }

  const geom = (): Geom => ({ cw: m.cw, ch: m.ch, vw: m.vw, vh: m.vh, rot: m.rot })

  function measure(): void {
    const s = stageRef.current
    if (!s) return
    m.cw = s.clientWidth
    m.ch = s.clientHeight
    m.zoom = rotateTo(m.zoom, geom(), m.rot)
    render()
  }

  // ---- toasts / indicators -------------------------------------------------------------

  function toast(text: string, action?: { label: string; fn: () => void }, ms = 3500): void {
    m.toast = { text, action }
    window.clearTimeout(m.toastTimer)
    m.toastTimer = window.setTimeout(() => {
      m.toast = null
      render()
    }, ms)
    render()
  }

  function showLevel(kind: 'volume' | 'brightness', value: number): void {
    m.level = { kind, value }
    window.clearTimeout(m.levelTimer)
    m.levelTimer = window.setTimeout(() => {
      m.level = null
      render()
    }, 900)
    render()
  }

  // ---- source / loading ----------------------------------------------------------------

  function load(src: Source, at: number): void {
    const v = vid()
    if (!v || m.dead) return
    m.src = src
    m.loadAt = src.kind === 'direct' ? initialCurrentTime(src, at) : 0
    m.keySeek = false
    m.started = false
    m.waiting = true
    m.ended = false
    m.error = null
    m.t = at
    m.seek.to(at, m.dur, Date.now())
    v.src = src.url + (m.bust ? (src.url.indexOf('?') >= 0 ? '&' : '?') + '_=' + m.bust : '')
    v.load()
    playVideo()
    render()
  }

  function start(at: number): void {
    load(chooseSource(m.probe, { path, client: CLIENT, at, audio: m.audio, forceRemux: m.forceRemux }, URLS), at)
  }

  /** Direct play failed at runtime: switch to the remux once; after that it is an error. */
  function fallback(why: string): void {
    if (m.src && m.src.kind === 'direct' && !m.forceRemux) {
      m.forceRemux = true
      start(m.t)
      return
    }
    const p = m.probe
    const codec = p && p.video ? p.video.codec + (p.audio[0] ? ' / ' + p.audio[0].codec : '') : ''
    m.error = 'This video cannot be played here' + (codec ? ' (' + codec + ')' : '') + '.'
    m.waiting = false
    console.warn('[video] ' + why)
    showOsd()
    render()
  }

  function playVideo(): void {
    const v = vid()
    if (!v) return
    try {
      const p: any = v.play()
      if (p && p.catch) p.catch(() => render())
    } catch (e) {
      render()
    }
  }

  function saveResume(): void {
    const v = vid()
    const dur = m.dur || (v && isFinite(v.duration) ? v.duration : 0)
    if (!m.started || !dur) return
    m.lastPut = Date.now()
    api.putResume(path, Math.round(m.t * 10) / 10, dur).catch(() => undefined)
  }

  // ---- seeking -------------------------------------------------------------------------

  function applySeek(target: number): void {
    const v = vid()
    if (!v || !m.src) return
    const plan = planSeek(m.src, target, rangesOf(v.buffered))
    if (plan.type === 'local') {
      window.clearTimeout(m.reloadTimer)
      try {
        v.currentTime = plan.currentTime
      } catch (e) {
        // not seekable yet; the pending target stays shown
      }
      return
    }
    // Remux: one reload once the presses stop (each would restart ffmpeg).
    window.clearTimeout(m.reloadTimer)
    m.reloadTimer = window.setTimeout(() => {
      if (m.dead) return
      const t = m.seek.pending !== null ? m.seek.pending : target
      start(t)
    }, RELOAD_DEBOUNCE_MS)
  }

  function seekTo(t: number): void {
    if (m.error) return
    const target = m.seek.to(t, m.dur, Date.now())
    m.t = target
    m.keySeek = false
    m.ended = false
    applySeek(target)
    render()
  }

  function seekBy(delta: number): void {
    if (m.error || !m.src) return
    const target = m.seek.press(delta, m.t, m.dur, Date.now())
    m.t = target
    m.keySeek = true
    m.ended = false
    if (m.countdown !== null) cancelCountdown()
    applySeek(target)
    showOsd()
    render()
  }

  function frame(dir: 1 | -1): void {
    const v = vid()
    if (!v || m.error) return
    if (!v.paused) v.pause()
    const t = clampTarget(m.t + dir * frameStep(m.probe), m.dur)
    m.seek.clear()
    m.t = t
    applySeek(t)
    showOsd()
    render()
  }

  // ---- playback controls -----------------------------------------------------------------

  function togglePlay(): void {
    const v = vid()
    if (!v || m.error) return
    if (m.countdown !== null) cancelCountdown()
    if (m.ended || v.ended) {
      seekTo(0)
      playVideo()
    } else if (v.paused) playVideo()
    else v.pause()
    showOsd()
  }

  function setRate(r: number): void {
    const v = vid()
    m.rate = r
    if (v) {
      v.playbackRate = r
      v.defaultPlaybackRate = r
    }
    toast('Speed ' + r + 'x', undefined, 1200)
  }

  function setVolume(val: number): void {
    const v = vid()
    if (!v) return
    const x = clampLevel(val)
    v.volume = x
    v.muted = x === 0
    showLevel('volume', x)
  }

  function toggleMute(): void {
    const v = vid()
    if (!v) return
    v.muted = !v.muted
    toast(v.muted ? 'Muted' : 'Sound on', undefined, 1200)
  }

  function setBright(b: number): void {
    m.bright = clampLevel(b, BRIGHT_MIN, 1)
    showLevel('brightness', (m.bright - BRIGHT_MIN) / (1 - BRIGHT_MIN))
  }

  function siblingAt(dir: 1 | -1): Entry | null {
    const list = m.props.siblings
    const i = list.findIndex((e) => e.path === path)
    if (i < 0) return null
    return list[i + dir] || null
  }

  function go(dir: 1 | -1): void {
    const e = siblingAt(dir)
    if (!e) {
      toast(dir > 0 ? 'Last video in this folder' : 'First video in this folder', undefined, 1500)
      return
    }
    saveResume()
    m.props.onOpen(e)
  }

  function close(): void {
    saveResume()
    m.props.onClose()
  }

  // ---- countdown to the next file --------------------------------------------------------

  function startCountdown(): void {
    m.countdown = COUNTDOWN_S
    window.clearInterval(m.countdownTimer)
    m.countdownTimer = window.setInterval(() => {
      if (m.dead || m.countdown === null) return
      m.countdown--
      if (m.countdown <= 0) {
        cancelCountdown()
        go(1)
        return
      }
      render()
    }, 1000)
    render()
    if (IS_TV) window.setTimeout(() => focusIn('.vp-next'), 0)
  }

  function cancelCountdown(): void {
    window.clearInterval(m.countdownTimer)
    m.countdown = null
    render()
  }

  // ---- OSD -------------------------------------------------------------------------------

  function canAutoHide(): boolean {
    const v = vid()
    return !!v && !v.paused && !m.menu && !m.trim && !m.scrub && !m.barDrag && !m.overControls && m.countdown === null && !m.error
  }

  function armHide(): void {
    window.clearTimeout(m.hideTimer)
    m.hideTimer = window.setTimeout(() => {
      if (!m.dead && canAutoHide()) hideOsd()
    }, HIDE_MS)
  }

  function showOsd(): void {
    if (!m.osd) {
      m.osd = true
      render()
    }
    armHide()
  }

  function hideOsd(): void {
    m.osd = false
    m.osdFocus = false
    if (m.menu === 'speed' || m.menu === 'audio') m.menu = null
    const a = document.activeElement as HTMLElement | null
    if (a && rootRef.current && rootRef.current.contains(a) && a.blur) a.blur()
    render()
  }

  // ---- D-pad focus -----------------------------------------------------------------------

  function scopeEl(): HTMLElement | null {
    if (m.menu && menuRef.current) return menuRef.current
    return rootRef.current
  }

  function focusables(scope: HTMLElement | null): HTMLElement[] {
    if (!scope) return []
    const out: HTMLElement[] = []
    const list = scope.querySelectorAll('[data-vf]')
    for (let i = 0; i < list.length; i++) {
      const el = list[i] as HTMLElement
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0 && !(el as HTMLButtonElement).disabled) out.push(el)
    }
    return out
  }

  /** Focus the first [data-vf-first] (or first focusable) inside `sel` (or the current scope). */
  function focusIn(sel?: string, keepMode?: boolean): void {
    const root = rootRef.current
    const scope = sel && root ? (root.querySelector(sel) as HTMLElement | null) : scopeEl()
    const els = focusables(scope)
    const first = els.filter((e) => e.hasAttribute('data-vf-first'))[0] || els[0]
    if (first) first.focus()
    if (!keepMode) m.osdFocus = true
  }

  function moveFocus(dir: 'left' | 'right' | 'up' | 'down'): boolean {
    const els = focusables(scopeEl())
    const cur = document.activeElement as HTMLElement | null
    if (!cur || els.indexOf(cur) < 0) {
      focusIn()
      return true
    }
    const a = cur.getBoundingClientRect()
    const ax = a.left + a.width / 2
    const ay = a.top + a.height / 2
    let best: HTMLElement | null = null
    let bestScore = Infinity
    for (const el of els) {
      if (el === cur) continue
      const r = el.getBoundingClientRect()
      const dx = r.left + r.width / 2 - ax
      const dy = r.top + r.height / 2 - ay
      let primary: number
      let secondary: number
      if (dir === 'left' || dir === 'right') {
        primary = dir === 'left' ? -dx : dx
        secondary = Math.abs(dy)
        if (primary <= 2 || secondary > Math.max(a.height, r.height) * 1.5) continue
      } else {
        primary = dir === 'up' ? -dy : dy
        secondary = Math.abs(dx)
        if (primary <= 2) continue
      }
      const score = primary + secondary * 2
      if (score < bestScore) {
        bestScore = score
        best = el
      }
    }
    if (best) best.focus()
    return !!best
  }

  function focusedInRoot(): HTMLElement | null {
    const a = document.activeElement as HTMLElement | null
    return a && rootRef.current && rootRef.current.contains(a) && a !== rootRef.current ? a : null
  }

  // ---- menus -----------------------------------------------------------------------------

  function openMenu(menu: Menu, byKey: boolean): void {
    m.menu = m.menu === menu ? null : menu
    render()
    showOsd()
    if (m.menu && byKey) window.setTimeout(() => focusIn(undefined, true), 0)
  }

  function closeMenu(): void {
    m.menu = null
    render()
    armHide()
    if (m.osdFocus) window.setTimeout(() => focusIn('.vp-bottom'), 0)
  }

  // ---- zoom / rotate ---------------------------------------------------------------------

  function setZoom(z: ZoomState): void {
    m.zoom = z
    render()
  }

  function rotateView(): void {
    m.rot = nextRotation(m.rot)
    m.zoom = rotateTo(m.zoom, geom(), m.rot)
    showOsd()
    render()
  }

  async function saveRotation(): Promise<void> {
    const deg = m.rot
    if (deg === 0) return
    m.menu = null
    toast('Saving rotation…', undefined, 60000)
    try {
      await api.rotate(path, deg)
    } catch (e) {
      toast('Rotation failed: ' + messageOf(e))
      return
    }
    if (m.dead) return
    m.rot = 0
    m.zoom = reset(m.zoom)
    m.bust = String(Date.now())
    toast('Rotation saved (original in Trash)')
    m.props.onChanged()
    try {
      m.probe = await api.probe(path)
      if (m.probe && m.probe.video) {
        const d = probeDims(m.probe.video)
        m.vw = d.vw
        m.vh = d.vh
      }
    } catch (e) {
      // keep the old probe
    }
    if (!m.dead) start(m.t)
  }

  // ---- trim ------------------------------------------------------------------------------

  function toggleTrim(): void {
    if (m.trim) m.trim = null
    else m.trim = { in: null, out: null, loop: true, saving: false }
    showOsd()
    render()
  }

  function mark(which: 'in' | 'out', t = m.t): void {
    if (!m.trim) m.trim = { in: null, out: null, loop: true, saving: false }
    const tr = m.trim
    if (which === 'in') {
      tr.in = t
      if (tr.out !== null && tr.out <= t) tr.out = null
    } else {
      tr.out = t
      if (tr.in !== null && tr.in >= t) tr.in = null
    }
    toast((which === 'in' ? 'In ' : 'Out ') + fmtTime(t), undefined, 1200)
    showOsd()
  }

  function trimRange(): [number, number] {
    const tr = m.trim
    return [tr && tr.in !== null ? tr.in : 0, tr && tr.out !== null ? tr.out : m.dur]
  }

  async function saveTrim(): Promise<void> {
    const tr = m.trim
    if (!tr || tr.saving) return
    const [a, b] = trimRange()
    if (!(b - a > 0.5)) {
      toast('Set In before Out first')
      return
    }
    tr.saving = true
    render()
    try {
      const r = await api.trim(path, Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000)
      if (m.dead) return
      const name = r.path.slice(r.path.lastIndexOf('/') + 1)
      m.trim = null
      toast('Clip saved: ' + name, undefined, 5000)
      m.props.onChanged()
    } catch (e) {
      tr.saving = false
      toast('Trim failed: ' + messageOf(e))
    }
    render()
  }

  // ---- fullscreen / wake lock --------------------------------------------------------------

  const fsSupported = !IS_TV && !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled)
  const fsActive = (): boolean => !!(doc.fullscreenElement || doc.webkitFullscreenElement)

  function toggleFs(): void {
    if (!fsSupported) return
    try {
      if (fsActive()) (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc)
      else {
        const el = rootRef.current as any
        const r = (el.requestFullscreen || el.webkitRequestFullscreen).call(el)
        if (r && r.catch) r.catch(() => undefined)
      }
    } catch (e) {
      // refused (no user gesture)
    }
  }

  function keepAwake(on: boolean): void {
    if (IS_TV) {
      try {
        const ac = w.webapis.appcommon
        ac.setScreenSaver(on ? ac.AppCommonScreenSaverState.SCREEN_SAVER_OFF : ac.AppCommonScreenSaverState.SCREEN_SAVER_ON)
      } catch (e) {
        // not on this firmware
      }
      return
    }
    const nav = navigator as any
    if (on) {
      if (m.wake || !nav.wakeLock || document.visibilityState !== 'visible') return
      m.wake = 'pending'
      nav.wakeLock.request('screen').then((l: any) => {
        if (m.dead || m.wake !== 'pending') {
          l.release()
          return
        }
        m.wake = l
        l.addEventListener('release', () => {
          if (m.wake === l) m.wake = null
        })
      }, () => {
        m.wake = null
      })
    } else if (m.wake) {
      const l = m.wake
      m.wake = null
      if (l !== 'pending') l.release().catch(() => undefined)
    }
  }

  // ---- keys ------------------------------------------------------------------------------

  function back(): void {
    if (m.menu) {
      closeMenu()
      return
    }
    if (m.countdown !== null) {
      cancelCountdown()
      return
    }
    if (arrowsPan(m.zoom)) {
      setZoom(togglePanMode(m.zoom))
      return
    }
    if (m.trim) {
      m.trim = null
      render()
      return
    }
    if (m.osd && !m.error) {
      hideOsd()
      return
    }
    close()
  }

  function onIntent(a: KeyIntent): boolean {
    const v = vid()
    if (a === 'back') {
      back()
      return true
    }
    if (m.error) {
      if (a === 'enter') close()
      return true
    }
    // Menus / the confirm dialog: arrows move inside, Enter picks.
    if (m.menu) {
      if (a === 'left' || a === 'right' || a === 'up' || a === 'down') {
        moveFocus(a)
        return true
      }
      if (a === 'enter') {
        const f = focusedInRoot()
        if (f) f.click()
        return true
      }
    }
    if (a === 'enter' && m.countdown !== null && !focusedInRoot()) {
      cancelCountdown()
      go(1)
      return true
    }
    if (m.osd) armHide()
    switch (a) {
      case 'playpause': togglePlay(); return true
      case 'play': if (v && v.paused) togglePlay(); return true
      case 'pause': if (v && !v.paused) togglePlay(); return true
      case 'stop': close(); return true
      case 'seek-back': seekBy(-SEEK_STEP); return true
      case 'seek-fwd': seekBy(SEEK_STEP); return true
      case 'rew': seekBy(-30); return true
      case 'ff': seekBy(30); return true
      case 'mute': toggleMute(); return true
      case 'fullscreen': toggleFs(); return true
      case 'frame-back': frame(-1); return true
      case 'frame-fwd': frame(1); return true
      case 'speed-down': setRate(stepSpeed(m.rate, -1)); return true
      case 'speed-up': setRate(stepSpeed(m.rate, 1)); return true
      case 'zoom-cycle': setZoom(cycleZoom(m.zoom, geom())); toast('Zoom ' + m.zoom.scale + 'x', undefined, 1000); return true
      case 'zoom-in': setZoom(zoomBy(m.zoom, geom(), KEY_ZOOM_FACTOR)); return true
      case 'zoom-out': setZoom(zoomBy(m.zoom, geom(), 1 / KEY_ZOOM_FACTOR)); return true
      case 'zoom-reset': setZoom(reset(m.zoom)); return true
      case 'zoom-lock':
        setZoom(toggleLock(m.zoom))
        toast(m.zoom.locked ? 'Zoom locked: arrows and swipes seek' : 'Zoom unlocked', undefined, 1500)
        return true
      case 'rotate': rotateView(); return true
      case 'trim-in': mark('in'); return true
      case 'trim-out': mark('out'); return true
      case 'next': go(1); return true
      case 'prev': go(-1); return true
      case 'pan-left': case 'pan-right': case 'pan-up': case 'pan-down': {
        if (!isZoomed(m.zoom)) return true
        const d = a.slice(4)
        setZoom(panStep(m.zoom, geom(), d === 'left' ? -1 : d === 'right' ? 1 : 0, d === 'up' ? -1 : d === 'down' ? 1 : 0))
        return true
      }
      default: break
    }
    // Plain arrows / Enter: pan mode > OSD focus (D-pad) > seek / volume.
    if (a === 'left' || a === 'right' || a === 'up' || a === 'down') {
      if (arrowsPan(m.zoom)) {
        setZoom(panStep(m.zoom, geom(), a === 'left' ? -1 : a === 'right' ? 1 : 0, a === 'up' ? -1 : a === 'down' ? 1 : 0))
        return true
      }
      const f = focusedInRoot()
      const onBar = !!f && f === barRef.current
      if (a === 'left' || a === 'right') {
        // Mouse-revealed controls never take the arrows (Terminal lesson): only D-pad focus mode does.
        if (m.osdFocus && m.osd && f && !onBar) moveFocus(a)
        else seekBy(a === 'left' ? -SEEK_STEP : SEEK_STEP)
        return true
      }
      if (IS_TV || m.osdFocus) {
        if (a === 'up') {
          if (!m.osd || !m.osdFocus || !f) {
            showOsd()
            m.osdFocus = true
            window.setTimeout(() => focusIn('.vp-bottom'), 0)
          } else moveFocus('up')
        } else if (m.osdFocus && f) {
          if (!moveFocus('down')) hideOsd()
        } else if (m.osd) hideOsd()
        return true
      }
      if (v) setVolume((v.muted ? 0 : v.volume) + (a === 'up' ? 0.05 : -0.05))
      return true
    }
    if (a === 'enter') {
      const f = focusedInRoot()
      if (f && f !== barRef.current && (m.osdFocus || !IS_TV)) {
        f.click()
        return true
      }
      togglePlay()
      return true
    }
    return false
  }

  // ---- gestures --------------------------------------------------------------------------

  function stagePoint(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const s = stageRef.current
    const r = s ? s.getBoundingClientRect() : { left: 0, top: 0 }
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  function kindOf(e: PointerEvent): PointerKind {
    return e.pointerType === 'mouse' ? 'mouse' : e.pointerType === 'pen' ? 'pen' : 'touch'
  }

  function handle(evs: GestureEvent[]): void {
    const v = vid()
    for (const ev of evs) {
      switch (ev.type) {
        case 'tap':
          if (m.menu) {
            closeMenu()
            break
          }
          if (ev.pointer === 'mouse') togglePlay()
          else if (m.osd) hideOsd()
          else showOsd()
          break
        case 'double':
          if (ev.pointer === 'mouse') {
            toggleFs()
            break
          }
          if (ev.zone === 'centre') {
            if (m.zoom.locked) togglePlay()
            else setZoom(doubleTapZoom(m.zoom, geom(), ev.x - m.cw / 2, ev.y - m.ch / 2))
            break
          }
          seekBy(ev.zone === 'left' ? -SEEK_STEP : SEEK_STEP)
          m.ripple = { side: ev.zone, secs: ev.streak * SEEK_STEP, n: ev.streak }
          window.clearTimeout(m.rippleTimer)
          m.rippleTimer = window.setTimeout(() => {
            m.ripple = null
            render()
          }, 750)
          render()
          break
        case 'drag-start':
          if (ev.kind === 'scrub') {
            m.scrub = { t: m.t, t0: m.t, from: 'swipe' }
            showOsd()
          } else if (ev.kind === 'volume' && v) m.volStart = v.muted ? 0 : v.volume
          else if (ev.kind === 'brightness') m.brightStart = m.bright
          break
        case 'drag':
          if (ev.kind === 'scrub' && m.scrub) {
            m.scrub.t = clampTarget(m.scrub.t0 + scrubSeconds(ev.dx, m.cw, m.dur), m.dur)
            render()
          } else if (ev.kind === 'volume') setVolume(m.volStart + levelDelta(ev.dy, m.ch))
          else if (ev.kind === 'brightness') setBright(m.brightStart + levelDelta(ev.dy, m.ch) * (1 - BRIGHT_MIN))
          else if (ev.kind === 'pan') setZoom(panBy(m.zoom, geom(), ev.sx, ev.sy))
          break
        case 'drag-end':
          if (ev.kind === 'scrub' && m.scrub) {
            const t = m.scrub.t
            m.scrub = null
            seekTo(t)
            armHide()
          }
          break
        case 'drag-cancel':
          if (ev.kind === 'scrub') {
            m.scrub = null
            render()
          }
          break
        case 'pinch': {
          let z = zoomBy(m.zoom, geom(), ev.scale, ev.cx - m.cw / 2, ev.cy - m.ch / 2)
          z = panBy(z, geom(), ev.mx, ev.my)
          setZoom(z)
          break
        }
        default:
          break
      }
    }
  }

  function scheduleTap(): void {
    window.clearTimeout(m.tapTimer)
    if (!m.g.tapPending()) return
    m.tapTimer = window.setTimeout(() => {
      if (!m.dead) handle(m.g.flush(Date.now()))
    }, DOUBLE_MS + 20)
  }

  function onStageDown(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const p = stagePoint(e)
    m.g.ctx = { width: m.cw, height: m.ch, zoomed: isZoomed(m.zoom), dragPans: dragPans(m.zoom) }
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId)
    } catch (err) {
      // capture is a nicety
    }
    handle(m.g.down(e.pointerId, p.x, p.y, Date.now(), kindOf(e)))
  }
  function onStageMove(e: PointerEvent): void {
    const p = stagePoint(e)
    handle(m.g.move(e.pointerId, p.x, p.y, Date.now()))
  }
  function onStageUp(e: PointerEvent): void {
    const p = stagePoint(e)
    handle(m.g.up(e.pointerId, p.x, p.y, Date.now()))
    scheduleTap()
  }
  function onStageCancel(e: PointerEvent): void {
    handle(m.g.cancel(e.pointerId))
  }
  function onWheel(e: WheelEvent): void {
    if (!e.ctrlKey) return
    e.preventDefault()
    const p = stagePoint(e)
    setZoom(zoomBy(m.zoom, geom(), Math.exp(-e.deltaY * 0.0025), p.x - m.cw / 2, p.y - m.ch / 2))
  }

  function onRootPointerMove(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') return
    if (e.clientX === m.lastMouse.x && e.clientY === m.lastMouse.y) return
    m.lastMouse = { x: e.clientX, y: e.clientY }
    // A mouse-revealed OSD is not D-pad focus mode: the arrows keep seeking.
    m.osdFocus = false
    showOsd()
  }

  // ---- seek bar --------------------------------------------------------------------------

  function barTime(clientX: number): number {
    const b = barRef.current
    if (!b || !m.dur) return 0
    const r = b.getBoundingClientRect()
    return Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width))) * m.dur
  }

  function onBarDown(e: PointerEvent, which: 'seek' | 'in' | 'out'): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId)
    } catch (err) {
      // fine without
    }
    m.barDrag = which
    const t = barTime(e.clientX)
    m.scrub = { t, t0: t, from: 'bar' }
    if (which !== 'seek') moveHandle(which, t)
    showOsd()
    render()
  }

  function moveHandle(which: 'in' | 'out', t: number): void {
    const tr = m.trim
    if (!tr) return
    if (which === 'in') tr.in = Math.min(t, (tr.out !== null ? tr.out : m.dur) - 0.5)
    else tr.out = Math.max(t, (tr.in !== null ? tr.in : 0) + 0.5)
    if (m.scrub) m.scrub.t = which === 'in' ? tr.in! : tr.out!
  }

  function onBarMove(e: PointerEvent): void {
    const t = barTime(e.clientX)
    if (m.barDrag && m.scrub) {
      if (m.barDrag === 'seek') m.scrub.t = t
      else moveHandle(m.barDrag, t)
      render()
    } else if (e.pointerType === 'mouse') {
      m.hover = t
      render()
    }
  }

  function onBarUp(e: PointerEvent): void {
    if (!m.barDrag || !m.scrub) return
    e.stopPropagation()
    const t = m.scrub.t
    m.barDrag = null
    m.scrub = null
    seekTo(t)
    armHide()
  }

  // ---- video element events ----------------------------------------------------------------

  function onLoadedMetadata(): void {
    const v = vid()
    if (!v || !m.src) return
    if (v.videoWidth && v.videoHeight) {
      m.vw = v.videoWidth
      m.vh = v.videoHeight
    } else if (m.probe && m.probe.video && m.src.kind === 'direct') {
      // Audio decodes but the video track does not (e.g. HEVC without a decoder).
      fallback('no video frames from direct play')
      return
    }
    if (m.loadAt > 0.05) {
      try {
        v.currentTime = m.loadAt
      } catch (e) {
        // the next timeupdate shows where it really is
      }
    }
    m.loadAt = 0
    if (!m.dur && m.src.kind === 'direct' && isFinite(v.duration)) m.dur = v.duration
    v.playbackRate = m.rate
    m.zoom = rotateTo(m.zoom, geom(), m.rot)
    render()
  }

  function onTimeUpdate(): void {
    const v = vid()
    if (!v || !m.src || m.loadAt > 0) return
    const now = Date.now()
    const raw = fileTime(m.src, v.currentTime)
    m.t = m.seek.shown(raw, now)
    if (m.seek.pending === null) m.keySeek = false
    m.started = true
    const tr = m.trim
    if (tr && tr.loop && tr.out !== null && !v.paused && m.seek.pending === null && raw >= tr.out - 0.05) {
      seekTo(tr.in !== null ? tr.in : 0)
    }
    if (!v.paused && now - m.lastPut >= RESUME_EVERY_MS) saveResume()
    render()
  }

  function onPlayState(): void {
    const v = vid()
    if (!v) return
    if (v.paused) {
      saveResume()
      keepAwake(false)
      showOsd()
    } else {
      m.ended = false
      keepAwake(true)
      armHide()
    }
    render()
  }

  function onEnded(): void {
    m.ended = true
    saveResume()
    keepAwake(false)
    m.osd = true
    if (!m.trim && siblingAt(1)) startCountdown()
    render()
  }

  function onVideoError(): void {
    const v = vid()
    if (m.dead || !v || !v.error || !m.src) return
    fallback('media error ' + v.error.code)
  }

  // ---- lifecycle ---------------------------------------------------------------------------

  useEffect(() => {
    const onResize = () => measure()
    const onKey = (e: KeyboardEvent) => {
      const a = keyIntent(e)
      if (!a) return
      if (onIntent(a)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    const onFs = () => {
      measure()
      render()
    }
    const onVis = () => {
      const v = vid()
      if (document.visibilityState === 'visible' && v && !v.paused) keepAwake(true)
      if (document.visibilityState === 'hidden') saveResume()
    }
    measure()
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('fullscreenchange', onFs)
    document.addEventListener('webkitfullscreenchange', onFs)
    document.addEventListener('visibilitychange', onVis)
    if (IS_TV) {
      for (const k of ['ChannelUp', 'ChannelDown', 'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind', 'MediaFastForward']) {
        try {
          w.tizen.tvinputdevice.registerKey(k)
        } catch (e) {
          // not on this model
        }
      }
    }
    // The page behind must not scroll under the overlay.
    const html = document.documentElement
    html.classList.add('vp-open')

    const run = async () => {
      const [p, r] = await Promise.all([
        api.probe(path).catch(() => null),
        api.getResume(path).catch(() => null),
      ])
      if (m.dead) return
      m.probe = p
      m.dur = p ? p.duration : 0
      if (p && p.video) {
        const d = probeDims(p.video)
        m.vw = d.vw
        m.vh = d.vh
      }
      const at = resumeAt(r ? r.position : 0, m.dur)
      start(at)
      if (at > 0) toast('Resumed at ' + fmtTime(at), { label: 'Start over', fn: () => { m.toast = null; seekTo(0) } }, 6000)
      for (let i = 0; i < 80 && !m.dead; i++) {
        try {
          const s = await api.sprite(path)
          if (s) {
            if (!s.url) s.url = api.spriteImageUrl(path)
            m.sprite = s
            render()
            return
          }
        } catch (e) {
          return // no thumbnails for this file
        }
        await new Promise((res) => window.setTimeout(res, 3000))
      }
    }
    run()

    return () => {
      saveResume()
      m.dead = true
      keepAwake(false)
      cancelAnimationFrame(m.raf)
      for (const t of [m.hideTimer, m.toastTimer, m.levelTimer, m.rippleTimer, m.tapTimer, m.reloadTimer]) window.clearTimeout(t)
      window.clearInterval(m.countdownTimer)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('fullscreenchange', onFs)
      document.removeEventListener('webkitfullscreenchange', onFs)
      document.removeEventListener('visibilitychange', onVis)
      html.classList.remove('vp-open')
      if (fsActive()) {
        try {
          (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc)
        } catch (e) {
          // ignore
        }
      }
      const v = vid()
      if (v) {
        v.pause()
        v.removeAttribute('src')
        try {
          v.load()
        } catch (e) {
          // ignore
        }
      }
    }
  }, [])

  // ---- render ------------------------------------------------------------------------------

  const v = vid()
  const paused = !v || v.paused
  const dur = m.dur
  const shownT = m.scrub ? m.scrub.t : m.t
  const pct = (t: number) => (dur > 0 ? Math.max(0, Math.min(100, (t / dur) * 100)) : 0) + '%'
  const zoomed = isZoomed(m.zoom)
  const audioTracks = m.probe ? m.probe.audio : []
  const idx = props.siblings.findIndex((e) => e.path === path)
  const prev = siblingAt(-1)
  const next = siblingAt(1)
  const muted = !!v && (v.muted || v.volume === 0)

  // Scrub preview (bar hover / drag, keyboard seeks while the OSD shows).
  const previewT = m.scrub && m.scrub.from === 'bar' ? m.scrub.t : m.hover !== null ? m.hover : m.osd && m.keySeek && m.seek.pending !== null && !m.scrub ? m.seek.pending : null
  const barW = barRef.current ? barRef.current.clientWidth : 0
  const thumbW = m.cw < 600 ? 120 : 176
  const thumb = (t: number, width: number) => {
    if (!m.sprite) return null
    const tile = tileFor(m.sprite, t, width)
    return (
      <div
        class="vp-thumb"
        style={{ width: tile.width + 'px', height: tile.height + 'px', backgroundImage: 'url("' + m.sprite.url + '")', backgroundPosition: tile.position, backgroundSize: tile.size }}
      />
    )
  }

  const rootClass = 'vp' + (m.osd ? ' osd-on' : ' osd-off') + (m.menu ? ' has-menu' : '') + (zoomed ? ' is-zoomed' : '')
    + (IS_TV ? ' is-tv' : '') + (m.trim ? ' is-trim' : '')

  const btn = (key: string, icon: string, label: string, onClick: () => void, o: { first?: boolean; on?: boolean; text?: string; cls?: string; disabled?: boolean } = {}) => (
    <button
      key={key}
      type="button"
      class={'vp-btn' + (o.on ? ' is-on' : '') + (o.text ? ' has-text' : '') + (o.cls ? ' ' + o.cls : '')}
      data-vf
      data-vf-first={o.first ? true : undefined}
      aria-label={label}
      title={label}
      disabled={o.disabled}
      onClick={(e) => {
        // A pointer click must not leave a focus ring (focus = D-pad / keyboard only).
        if ((e as MouseEvent).detail > 0) (e.currentTarget as HTMLElement).blur()
        onClick()
      }}
    >
      <Ico name={icon} />
      {o.text ? <span class="vp-btn-text">{o.text}</span> : null}
    </button>
  )

  const tr = m.trim
  const [trA, trB] = trimRange()

  return (
    <div
      ref={rootRef}
      class={rootClass}
      role="dialog"
      aria-label={props.entry.name}
      onPointerMove={onRootPointerMove}
      onFocusIn={() => showOsd()}
    >
      <div class="vp-stage" ref={stageRef}>
        <video
          ref={videoRef}
          class="vp-video"
          playsInline
          preload="auto"
          style={{ ...videoStyle(m.zoom, geom()), filter: m.bright < 1 ? 'brightness(' + m.bright + ')' : '' }}
          onLoadedMetadata={onLoadedMetadata}
          onTimeUpdate={onTimeUpdate}
          onPlay={onPlayState}
          onPause={onPlayState}
          onPlaying={() => { m.waiting = false; render() }}
          onWaiting={() => { m.waiting = true; render() }}
          onCanPlay={() => { m.waiting = false; render() }}
          onSeeked={() => onTimeUpdate()}
          onEnded={onEnded}
          onError={onVideoError}
          onVolumeChange={render}
          onRateChange={render}
        />
      </div>

      <div
        class="vp-hit"
        onPointerDown={onStageDown}
        onPointerMove={onStageMove}
        onPointerUp={onStageUp}
        onPointerCancel={onStageCancel}
        onWheel={onWheel}
        onContextMenu={(e) => e.preventDefault()}
      />

      {/* centre indicators */}
      {m.waiting && !m.error && <div class="vp-spinner" aria-label="Loading" />}
      {paused && !m.waiting && !m.error && !m.scrub && m.countdown === null && (
        <div class="vp-bigplay" aria-hidden="true"><Ico name={m.ended ? 'restart' : 'play'} /></div>
      )}
      {m.ripple && (
        <div class={'vp-ripple is-' + m.ripple.side} key={m.ripple.side + m.ripple.n}>
          <Ico name={m.ripple.side === 'left' ? 'back10' : 'fwd10'} />
          <span>{(m.ripple.side === 'left' ? '−' : '+') + m.ripple.secs + ' s'}</span>
        </div>
      )}
      {m.level && (
        <div class={'vp-level is-' + m.level.kind}>
          <Ico name={m.level.kind === 'volume' ? (m.level.value === 0 ? 'volume-mute' : 'volume') : 'brightness'} />
          <div class="vp-level-track"><div class="vp-level-fill" style={{ height: Math.round(m.level.value * 100) + '%' }} /></div>
          <span>{Math.round(m.level.value * 100) + '%'}</span>
        </div>
      )}
      {m.scrub && m.scrub.from === 'swipe' && (
        <div class="vp-swipe">
          {thumb(m.scrub.t, m.cw < 600 ? 200 : 280)}
          <div class="vp-swipe-time">
            <span class="vp-swipe-t">{fmtTime(m.scrub.t)}</span>
            <span class="vp-swipe-d">{(m.scrub.t >= m.scrub.t0 ? '+' : '−') + fmtTime(Math.abs(m.scrub.t - m.scrub.t0))}</span>
          </div>
        </div>
      )}
      {zoomed && (
        <div class="vp-zoomchip">
          <span class="vp-zoomchip-scale">{(Math.round(m.zoom.scale * 10) / 10).toFixed(1) + 'x'}</span>
          {m.zoom.locked && <span class="vp-zoomchip-lock"><Ico name="lock" /></span>}
          {m.zoom.panMode && <span class="vp-zoomchip-pan">Pan mode · arrows move · Back exits</span>}
          <button type="button" class="vp-chip-btn" onClick={() => setZoom(reset(m.zoom))}>Reset zoom</button>
        </div>
      )}

      {/* OSD */}
      <div class="vp-osd" ref={osdRef}>
        <div class="vp-top" onPointerEnter={() => { m.overControls = true }} onPointerLeave={() => { m.overControls = false; armHide() }}>
          {btn('close', 'close', 'Close (Esc)', close)}
          <div class="vp-title">
            <span class="vp-name no-liga">{props.entry.name}</span>
            <span class="vp-meta">
              {idx >= 0 && props.siblings.length > 1 ? idx + 1 + ' / ' + props.siblings.length : ''}
              {m.src && m.src.kind === 'remux' ? (idx >= 0 && props.siblings.length > 1 ? ' · ' : '') + 'Remux' : ''}
              {m.rate !== 1 ? ' · ' + m.rate + 'x' : ''}
            </span>
          </div>
          {m.rot !== 0 && btn('saverot', 'check', 'Save rotation to the file', () => openMenu('rotate-confirm', false), { text: 'Save rotation', cls: 'is-accent' })}
        </div>

        <div class="vp-bottom" onPointerEnter={() => { m.overControls = true }} onPointerLeave={() => { m.overControls = false; armHide() }}>
          {tr && (
            <div class="vp-trim">
              <div class="vp-trim-row">
                {btn('in', 'mark-in', 'Set In at the current time (I)', () => mark('in'), { text: 'In ' + (tr.in !== null ? fmtTime(tr.in) : '--:--') })}
                {btn('out', 'mark-out', 'Set Out at the current time (O)', () => mark('out'), { text: 'Out ' + (tr.out !== null ? fmtTime(tr.out) : '--:--') })}
                {btn('loop', 'loop', 'Loop the clip', () => {
                  tr.loop = !tr.loop
                  if (tr.loop) seekTo(trA)
                  render()
                }, { on: tr.loop, text: 'Loop' })}
                <span class="vp-trim-len">{fmtTime(Math.max(0, trB - trA))}</span>
                {btn('save', 'scissors', 'Save the clip as a new file', saveTrim, { text: tr.saving ? 'Saving…' : 'Save clip', cls: 'is-accent', disabled: tr.saving })}
                {btn('cancel', 'close', 'Leave trim mode', toggleTrim, { text: 'Cancel' })}
              </div>
              <div class="vp-trim-note">Stream copy: cuts snap to keyframes, so the clip can start a little before In.</div>
            </div>
          )}

          <div class="vp-barrow">
            <span class="vp-time">{fmtTime(shownT)}</span>
            <div
              class="vp-bar"
              ref={barRef}
              data-vf
              tabIndex={0}
              role="slider"
              aria-label="Seek"
              aria-valuemin={0}
              aria-valuemax={Math.round(dur)}
              aria-valuenow={Math.round(shownT)}
              onPointerDown={(e) => onBarDown(e, 'seek')}
              onPointerMove={onBarMove}
              onPointerUp={onBarUp}
              onPointerCancel={() => { m.barDrag = null; m.scrub = null; render() }}
              onPointerLeave={() => { m.hover = null; render() }}
            >
              <div class="vp-bar-track">
                {tr && <div class="vp-bar-trim" style={{ left: pct(trA), width: dur > 0 ? Math.max(0, ((trB - trA) / dur) * 100) + '%' : '0' }} />}
                <div class="vp-bar-fill" style={{ width: pct(shownT) }} />
              </div>
              <div class="vp-bar-knob" style={{ left: pct(shownT) }} />
              {tr && (
                <div class="vp-handle is-in" style={{ left: pct(trA) }} onPointerDown={(e) => onBarDown(e, 'in')} onPointerMove={onBarMove} onPointerUp={onBarUp} />
              )}
              {tr && (
                <div class="vp-handle is-out" style={{ left: pct(trB) }} onPointerDown={(e) => onBarDown(e, 'out')} onPointerMove={onBarMove} onPointerUp={onBarUp} />
              )}
              {previewT !== null && dur > 0 && (
                <div
                  class="vp-preview"
                  style={{ left: Math.max(thumbW / 2, Math.min(barW - thumbW / 2, (previewT / dur) * barW)) + 'px', width: thumbW + 'px' }}
                >
                  {thumb(previewT, thumbW)}
                  <span class="vp-preview-t">{fmtTime(previewT)}</span>
                </div>
              )}
            </div>
            <span class="vp-time is-dur">{fmtTime(dur)}</span>
          </div>

          <div class="vp-row">
            <div class="vp-main">
              {btn('prev', 'skip-previous', 'Previous file (P)', () => go(-1), { disabled: !prev })}
              {btn('back10', 'back10', 'Back 10 s (←)', () => seekBy(-SEEK_STEP))}
              {btn('play', paused ? (m.ended ? 'restart' : 'play') : 'pause', paused ? 'Play (K)' : 'Pause (K)', togglePlay, { first: true, cls: 'is-play' })}
              {btn('fwd10', 'fwd10', 'Forward 10 s (→)', () => seekBy(SEEK_STEP))}
              {btn('next', 'skip-next', 'Next file (N)', () => go(1), { disabled: !next })}
            </div>
            <div class="vp-tools">
              {paused && btn('fprev', 'frame-prev', 'Previous frame (,)', () => frame(-1))}
              {paused && btn('fnext', 'frame-next', 'Next frame (.)', () => frame(1))}
              {btn('speed', 'speed', 'Speed ([ ])', () => openMenu('speed', !!focusedInRoot()), { text: m.rate + 'x', on: m.menu === 'speed' })}
              {audioTracks.length > 1 && btn('audio', 'audio-track', 'Audio track', () => openMenu('audio', !!focusedInRoot()), { on: m.menu === 'audio' })}
              {!IS_TV && btn('mute', muted ? 'volume-mute' : 'volume', muted ? 'Unmute (M)' : 'Mute (M)', toggleMute)}
              {btn('zoom', 'zoom', 'Zoom (Z; pinch, Ctrl+wheel, + -)', () => {
                setZoom(cycleZoom(m.zoom, geom()))
                showOsd()
              }, { text: zoomed ? (Math.round(m.zoom.scale * 10) / 10) + 'x' : undefined, on: zoomed })}
              {zoomed && btn('lock', m.zoom.locked ? 'lock' : 'unlock', m.zoom.locked ? 'Unlock zoom (Shift+Z)' : 'Lock zoom: arrows and swipes keep seeking (Shift+Z)', () => setZoom(toggleLock(m.zoom)), { on: m.zoom.locked })}
              {zoomed && btn('pan', 'pan', 'Pan mode: arrows move the picture', () => setZoom(togglePanMode(m.zoom)), { on: m.zoom.panMode })}
              {btn('rotate', 'rotate', 'Rotate view (R)', rotateView, { on: m.rot !== 0, text: m.rot !== 0 ? m.rot + '°' : undefined })}
              {btn('trim', 'scissors', 'Trim (I / O)', toggleTrim, { on: !!tr })}
              {fsSupported && btn('fs', fsActive() ? 'fullscreen-exit' : 'fullscreen', 'Fullscreen (F)', toggleFs)}
            </div>
          </div>
        </div>
      </div>

      {(m.menu === 'speed' || m.menu === 'audio') && (
        <div class="vp-menu" ref={menuRef} role="menu">
          <div class="vp-menu-title">{m.menu === 'speed' ? 'Speed' : 'Audio track'}</div>
          {m.menu === 'speed'
            ? SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                role="menuitemradio"
                aria-checked={s === m.rate}
                class={'vp-menu-item' + (s === m.rate ? ' is-on' : '')}
                data-vf
                data-vf-first={s === m.rate ? true : undefined}
                onClick={() => {
                  setRate(s)
                  closeMenu()
                }}
              >
                {s === 1 ? 'Normal' : s + 'x'}
              </button>
            ))
            : audioTracks.map((a, i) => {
              const on = m.audio === a.index || (m.audio === undefined && i === 0)
              return (
                <button
                  key={a.index}
                  type="button"
                  role="menuitemradio"
                  aria-checked={on}
                  class={'vp-menu-item' + (on ? ' is-on' : '')}
                  data-vf
                  data-vf-first={on ? true : undefined}
                  onClick={() => {
                    closeMenu()
                    if (on) return
                    m.audio = a.index
                    start(m.t)
                    toast('Audio: ' + trackLabel(a, i), undefined, 1500)
                  }}
                >
                  {trackLabel(a, i)}
                </button>
              )
            })}
        </div>
      )}

      {m.menu === 'rotate-confirm' && (
        <div class="vp-dialog-wrap">
          <div class="vp-dialog" ref={menuRef} role="alertdialog" aria-label="Save rotation">
            <div class="vp-dialog-title">{'Save rotation (' + m.rot + '°)?'}</div>
            <p class="vp-dialog-text">Rewrites the file; the original goes to Trash.</p>
            <div class="vp-dialog-actions">
              <button type="button" class="vp-dbtn" data-vf data-vf-first onClick={closeMenu}>Cancel</button>
              <button type="button" class="vp-dbtn is-accent" data-vf onClick={saveRotation}>Save</button>
            </div>
          </div>
        </div>
      )}

      {m.countdown !== null && next && (
        <div class="vp-next" role="status">
          <div class="vp-next-label">{'Up next in ' + m.countdown + ' s'}</div>
          <div class="vp-next-name no-liga">{next.name}</div>
          <div class="vp-next-actions">
            <button type="button" class="vp-dbtn is-accent" data-vf data-vf-first onClick={() => { cancelCountdown(); go(1) }}>Play now</button>
            <button type="button" class="vp-dbtn" data-vf onClick={cancelCountdown}>Cancel</button>
          </div>
        </div>
      )}

      {m.toast && (
        <div class="vp-toast" role="status">
          <span>{m.toast.text}</span>
          {m.toast.action && (
            <button type="button" class="vp-toast-btn" onClick={m.toast.action.fn}>{m.toast.action.label}</button>
          )}
        </div>
      )}

      {m.error && (
        <div class="vp-error" role="alert">
          <Ico name="warning" />
          <p>{m.error}</p>
          <button type="button" class="vp-dbtn" data-vf onClick={close}>Close</button>
        </div>
      )}
    </div>
  )
}

function trackLabel(a: { index: number; codec: string; channels: number; lang?: string }, i: number): string {
  return 'Track ' + (i + 1) + (a.lang ? ' · ' + a.lang : '') + ' · ' + a.codec + (a.channels ? ' ' + (a.channels === 6 ? '5.1' : a.channels === 8 ? '7.1' : a.channels + 'ch') : '')
}

function messageOf(e: unknown): string {
  return e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'unknown error'
}
