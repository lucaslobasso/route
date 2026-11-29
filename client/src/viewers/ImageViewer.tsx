// Image viewer: swipe / arrows between the folder's images, pinch zoom + pan + double-tap zoom,
// neighbours preloaded, slideshow (5 s, remote friendly), an info panel. A placeholder (the
// 512 px thumbnail) shows until the full file has loaded; formats browsers cannot decode (HEIC,
// TIFF, AVIF) are shown from the server's JPEG thumbnail.

import { useEffect, useRef, useState } from 'preact/hooks'
import { fileUrl, thumbUrl } from '../api/route'
import type { Entry } from '../api/types'
import { formatDateTime, formatSize } from '../files/format'
import { imageNeedsThumb } from '../files/kinds'
import { isTizen, setScreenSaver } from '../platform'
import { useKeys } from '../ui/app'
import { Button, Icon } from '../ui/components'
import { download } from '../ui/download'
import { focused } from '../ui/focus'
import { ViewerFrame } from '../ui/viewer-frame'
import { NO_ZOOM, clampView, doubleTap, isZoomed, neighbour, swipeOf, zoomAt } from './zoom'
import type { View } from './zoom'

export const SLIDESHOW_MS = 5000

export function imageSrc(e: Entry): string {
  return imageNeedsThumb(e.ext) ? thumbUrl(e.path, 512) : fileUrl(e.path)
}

export function ImageViewer(props: { entry: Entry; siblings: Entry[]; onPage: (e: Entry) => void; onClose: () => void }) {
  const list = props.siblings
  const idx = Math.max(0, list.findIndex((e) => e.path === props.entry.path))
  const entry = props.entry
  const [bars, setBars] = useState(true)
  const [info, setInfo] = useState(false)
  const [show, setShow] = useState(false)
  const [dims, setDims] = useState('')

  const step = (dir: 1 | -1, wrap = false) => {
    const n = neighbour(idx, list.length, dir, wrap)
    if (n !== null) props.onPage(list[n])
  }
  const stepRef = useRef(step)
  stepRef.current = step

  // Slideshow: every SLIDESHOW_MS to the next image, round again at the end.
  useEffect(() => {
    if (!show) return
    setBars(false)
    setScreenSaver(false)
    const t = window.setInterval(() => stepRef.current(1, true), SLIDESHOW_MS)
    return () => {
      window.clearInterval(t)
      setScreenSaver(true)
    }
  }, [show])

  // Preload the neighbours.
  useEffect(() => {
    for (const d of [1, -1] as const) {
      const n = neighbour(idx, list.length, d, true)
      if (n !== null && n !== idx) new Image().src = imageSrc(list[n])
    }
  }, [idx, list])

  useEffect(() => { setDims('') }, [entry.path])

  useKeys((a) => {
    const f = focused()
    const inBar = !!f && !!f.closest && !!f.closest('.viewer-bar')
    if (a === 'back') {
      if (info) setInfo(false)
      else props.onClose()
      return true
    }
    if (a === 'left' && !(inBar && bars)) { step(-1); return true }
    if (a === 'right' && !(inBar && bars)) { step(1); return true }
    if (a === 'prev') { step(-1); return true }
    if (a === 'next') { step(1); return true }
    if (a === 'playpause') { setShow((s) => !s); return true }
    if (a === 'up' && !inBar) {
      setBars(true)
      window.setTimeout(() => { const b = document.querySelector('.viewer-bar [data-f]') as HTMLElement | null; if (b) b.focus() }, 0)
      return true
    }
    if (a === 'down' && inBar) {
      if (f) f.blur()
      return true
    }
    if (a === 'enter' && !f) { setBars((b) => !b); return true }
    return false
  }, true)

  return (
    <ViewerFrame class="viewer-image" focusFirst={false}>
      <Slide key={entry.path} entry={entry} onStep={(d) => step(d)} onClose={props.onClose} onToggleBars={() => setBars((b) => !b)}
        onDims={setDims} slideshow={show} />
      {bars ? (
        <div class="viewer-bar">
          <Button class="btn-icon btn-ghost" icon="chevron-left" label="Close" first onClick={props.onClose} />
          <div class="viewer-title">
            <div class="viewer-name no-liga">{entry.name}</div>
            <div class="viewer-sub tnum">{idx + 1} / {list.length}</div>
          </div>
          <Button class={'btn-icon btn-ghost' + (show ? ' is-accent' : '')} icon={show ? 'pause' : 'play'} label={show ? 'Stop slideshow' : 'Start slideshow'} onClick={() => setShow(!show)} />
          <Button class={'btn-icon btn-ghost' + (info ? ' is-accent' : '')} icon="info" label="Info" onClick={() => setInfo(!info)} />
          {isTizen ? null : <Button class="btn-icon btn-ghost" icon="download" label="Download" onClick={() => download(fileUrl(entry.path, true))} />}
        </div>
      ) : null}
      {show && !bars ? <div class="viewer-pill"><Icon name="play" /> Slideshow</div> : null}
      {info ? (
        <div class="viewer-info" role="region" aria-label="Info">
          <div class="viewer-info-name no-liga">{entry.name}</div>
          <div class="viewer-info-row tnum">{formatSize(entry.size)}{dims ? ' · ' + dims : ''}</div>
          <div class="viewer-info-row">{formatDateTime(entry.mtime)}</div>
          <div class="viewer-info-row no-liga">{entry.path}</div>
        </div>
      ) : null}
    </ViewerFrame>
  )
}

function Slide(props: {
  entry: Entry
  slideshow: boolean
  onStep: (d: 1 | -1) => void
  onClose: () => void
  onToggleBars: () => void
  onDims: (s: string) => void
}) {
  const e = props.entry
  const stage = useRef<HTMLDivElement>(null)
  const [view, setViewState] = useState<View>(NO_ZOOM)
  const viewRef = useRef(view)
  const setView = (v: View) => { viewRef.current = v; setViewState(v) }
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const thumbOnly = imageNeedsThumb(e.ext)
  const cb = useRef(props)
  cb.current = props
  const lastTouch = useRef(0)

  useEffect(() => {
    const el = stage.current
    if (!el) return
    let startX = 0
    let startY = 0
    let startT = 0
    let moved = false
    let pinch: { d: number; v: View } | null = null
    let pan: { x: number; y: number; v: View } | null = null
    let lastTap = { t: 0, x: 0, y: 0 }
    let tapTimer = 0
    const dist = (t: TouchList) => Math.sqrt(Math.pow(t[0].clientX - t[1].clientX, 2) + Math.pow(t[0].clientY - t[1].clientY, 2))

    const onStart = (ev: TouchEvent) => {
      lastTouch.current = Date.now()
      const w = ev.touches
      if (w.length === 2) {
        pinch = { d: dist(w), v: viewRef.current }
        pan = null
        moved = true
        return
      }
      startX = w[0].clientX
      startY = w[0].clientY
      startT = Date.now()
      moved = false
      pan = isZoomed(viewRef.current) ? { x: startX, y: startY, v: viewRef.current } : null
    }
    const onMove = (ev: TouchEvent) => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (pinch && ev.touches.length === 2) {
        ev.preventDefault()
        const r = el.getBoundingClientRect()
        const cx = (ev.touches[0].clientX + ev.touches[1].clientX) / 2 - r.left
        const cy = (ev.touches[0].clientY + ev.touches[1].clientY) / 2 - r.top
        setView(zoomAt(pinch.v, dist(ev.touches) / pinch.d, cx, cy, w, h))
        return
      }
      const t = ev.touches[0]
      if (Math.abs(t.clientX - startX) > 10 || Math.abs(t.clientY - startY) > 10) moved = true
      if (pan) {
        ev.preventDefault()
        setView(clampView({ scale: pan.v.scale, x: pan.v.x + t.clientX - pan.x, y: pan.v.y + t.clientY - pan.y }, w, h))
      }
    }
    const onEnd = (ev: TouchEvent) => {
      lastTouch.current = Date.now()
      if (pinch) {
        if (ev.touches.length < 2) pinch = null
        return
      }
      const t = ev.changedTouches[0]
      const r = el.getBoundingClientRect()
      if (!moved && Date.now() - startT < 500) {
        ev.preventDefault()
        const now = Date.now()
        const x = t.clientX - r.left
        const y = t.clientY - r.top
        if (now - lastTap.t < 320 && Math.abs(x - lastTap.x) < 40 && Math.abs(y - lastTap.y) < 40) {
          window.clearTimeout(tapTimer)
          lastTap = { t: 0, x: 0, y: 0 }
          setView(doubleTap(viewRef.current, x, y, r.width, r.height))
        } else {
          lastTap = { t: now, x, y }
          window.clearTimeout(tapTimer)
          tapTimer = window.setTimeout(() => cb.current.onToggleBars(), 300)
        }
        return
      }
      if (!pan && !isZoomed(viewRef.current)) {
        const s = swipeOf(t.clientX - startX, t.clientY - startY)
        if (s === 'next') cb.current.onStep(1)
        else if (s === 'prev') cb.current.onStep(-1)
        else if (s === 'close') cb.current.onClose()
      }
      pan = null
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd, { passive: false })
    return () => {
      window.clearTimeout(tapTimer)
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
    }
  }, [])

  // Mouse: click toggles the bars, double click zooms, ctrl+wheel zooms, drag pans when zoomed.
  const drag = useRef<{ x: number; y: number; v: View; moved: boolean } | null>(null)
  const onClick = () => {
    if (Date.now() - lastTouch.current < 800) return
    if (drag.current && drag.current.moved) return
    props.onToggleBars()
  }
  const onDblClick = (ev: MouseEvent) => {
    if (Date.now() - lastTouch.current < 800) return
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect()
    setView(doubleTap(viewRef.current, ev.clientX - r.left, ev.clientY - r.top, r.width, r.height))
  }
  const onWheel = (ev: WheelEvent) => {
    if (!ev.ctrlKey) return
    ev.preventDefault()
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect()
    setView(zoomAt(viewRef.current, ev.deltaY < 0 ? 1.15 : 1 / 1.15, ev.clientX - r.left, ev.clientY - r.top, r.width, r.height))
  }
  const onMouseDown = (ev: MouseEvent) => {
    if (!isZoomed(viewRef.current) || ev.button !== 0) return
    drag.current = { x: ev.clientX, y: ev.clientY, v: viewRef.current, moved: false }
    const move = (m: MouseEvent) => {
      const d = drag.current
      const el = stage.current
      if (!d || !el) return
      if (Math.abs(m.clientX - d.x) > 3 || Math.abs(m.clientY - d.y) > 3) d.moved = true
      setView(clampView({ scale: d.v.scale, x: d.v.x + m.clientX - d.x, y: d.v.y + m.clientY - d.y }, el.clientWidth, el.clientHeight))
    }
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      window.setTimeout(() => { drag.current = null }, 0)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  return (
    <div class="viewer-stage" ref={stage} onClick={onClick} onDblClick={onDblClick} onWheel={onWheel} onMouseDown={onMouseDown}>
      <div class="viewer-layer" style={{ transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')' }}>
        <img class="viewer-img viewer-img-low" src={thumbUrl(e.path, 512)} alt="" draggable={false} />
        {thumbOnly ? null : (
          <img class={'viewer-img viewer-img-full' + (loaded ? ' is-loaded' : '')} src={fileUrl(e.path)} alt={e.name} draggable={false}
            onLoad={(ev) => {
              setLoaded(true)
              const im = ev.currentTarget as HTMLImageElement
              props.onDims(im.naturalWidth + ' × ' + im.naturalHeight)
            }}
            onError={() => setFailed(true)} />
        )}
      </div>
      {failed ? <div class="viewer-msg">This image could not be loaded.</div> : null}
    </div>
  )
}
