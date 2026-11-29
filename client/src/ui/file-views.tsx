// The pieces of the Files list: thumbnails, rows, grid cards, the breadcrumb and the windowed
// list (folders over 300 entries only render what is on screen).

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { thumbUrl } from '../api/route'
import type { Entry, Root } from '../api/types'
import { formatDate, formatSize } from '../files/format'
import { entryIcon, hasThumb } from '../files/kinds'
import { crumbs, middleEllipsis } from '../files/paths'
import { usedPercent } from '../files/roots'
import { VIRTUAL_MIN, gridColumns, windowOf } from '../files/virtual'
import { isTizen } from '../platform'
import { Icon, useMenuEvent } from './components'

// ---- thumbnails ------------------------------------------------------------------------

export function FileThumb(props: { entry: Entry; size?: 256 | 512; class?: string }) {
  const e = props.entry
  const [bad, setBad] = useState(false)
  const thumb = hasThumb(e) && !bad
  return (
    <span class={'fthumb' + (thumb ? ' has-img' : '') + (e.dir ? ' is-dir' : '') + (props.class ? ' ' + props.class : '')}>
      {thumb
        ? <img src={thumbUrl(e.path, props.size || 256)} alt="" draggable={false} onError={() => setBad(true)} />
        : <Icon name={entryIcon(e)} />}
      {e.kind === 'video' && thumb ? <span class="fthumb-badge"><Icon name="play" /></span> : null}
    </span>
  )
}

// ---- rows and cards --------------------------------------------------------------------

export interface ItemProps {
  entry: Entry
  selected: boolean
  /** Checkboxes are on (writes allowed, not on the TV). */
  checks: boolean
  selecting: boolean
  onOpen: (e: Entry) => void
  onToggle: (e: Entry) => void
  onMenu: (e: Entry) => void
  first?: boolean
  thumbSize?: 256 | 512
}

function Check(props: { on: boolean; onToggle: () => void }) {
  return (
    <span class={'fcheck' + (props.on ? ' is-on' : '')} role="checkbox" aria-checked={props.on ? 'true' : 'false'}
      onClick={(ev) => { ev.stopPropagation(); props.onToggle() }}>
      {props.on ? <Icon name="check" /> : null}
    </span>
  )
}

export function FileRow(props: ItemProps) {
  const e = props.entry
  const ref = useRef<HTMLDivElement>(null)
  useMenuEvent(ref, () => props.onMenu(e))
  const sub = e.dir ? formatDate(e.mtime) : formatSize(e.size) + ' · ' + formatDate(e.mtime)
  return (
    <div
      ref={ref}
      class={'frow frow-cols' + (props.selected ? ' is-selected' : '') + (props.selecting ? ' is-selecting' : '')}
      data-f="" data-menu="" data-path={e.path} data-f-first={props.first ? '' : undefined}
      tabIndex={-1} role="button"
      onClick={() => (props.selecting ? props.onToggle(e) : props.onOpen(e))}
    >
      {props.checks ? <Check on={props.selected} onToggle={() => props.onToggle(e)} /> : null}
      <FileThumb entry={e} />
      <div class="frow-main">
        <div class="frow-name no-liga">{e.name}</div>
        <div class="frow-sub">{sub}</div>
      </div>
      <div class="frow-side tnum">
        <span class="frow-size">{e.dir ? '' : formatSize(e.size)}</span>
        <span class="frow-date">{formatDate(e.mtime)}</span>
      </div>
      {e.dir && !props.selecting ? <Icon name="chevron-right" class="frow-go" /> : null}
    </div>
  )
}

export function FileCard(props: ItemProps) {
  const e = props.entry
  const ref = useRef<HTMLDivElement>(null)
  useMenuEvent(ref, () => props.onMenu(e))
  return (
    <div
      ref={ref}
      class={'fcard' + (props.selected ? ' is-selected' : '') + (props.selecting ? ' is-selecting' : '')}
      data-f="" data-menu="" data-path={e.path} data-f-first={props.first ? '' : undefined}
      tabIndex={-1} role="button"
      onClick={() => (props.selecting ? props.onToggle(e) : props.onOpen(e))}
    >
      <div class="fcard-box">
        <FileThumb entry={e} size={props.thumbSize || 256} class="fthumb-fill" />
        {props.checks ? <Check on={props.selected} onToggle={() => props.onToggle(e)} /> : null}
      </div>
      <div class="fcard-name no-liga clamp-2">{e.name}</div>
      <div class="fcard-sub">{e.dir ? formatDate(e.mtime) : formatSize(e.size)}</div>
    </div>
  )
}

// ---- breadcrumb ------------------------------------------------------------------------

export function Breadcrumb(props: { path: string; onGo: (path: string) => void; rootLabel?: string }) {
  const list = crumbs(props.path)
  if (props.rootLabel) list[0] = { name: props.rootLabel, path: '/' }
  const ref = useRef<HTMLDivElement>(null)
  // The current folder (the last crumb) stays in view.
  useLayoutEffect(() => {
    const el = ref.current
    if (el) el.scrollLeft = el.scrollWidth
  }, [props.path])
  return (
    <nav class="crumbs" ref={ref} data-hscroll="" aria-label="Path">
      {list.map((c, i) => {
        const last = i === list.length - 1
        return (
          <span key={c.path} class="crumb-wrap">
            {i > 0 ? <Icon name="chevron-right" class="crumb-sep" /> : null}
            <button type="button" class={'crumb no-liga' + (last ? ' is-last' : '')} data-f="" tabIndex={-1}
              aria-current={last ? 'page' : undefined} title={c.name}
              onClick={() => { if (!last) props.onGo(c.path) }}>
              {i === 0 ? <Icon name="folder" /> : null}
              {i === 0 ? null : middleEllipsis(c.name, last ? 30 : 16)}
            </button>
          </span>
        )
      })}
    </nav>
  )
}

// ---- roots -----------------------------------------------------------------------------

export function RootCards(props: { roots: Root[]; onOpen: (r: Root) => void }) {
  return (
    <div class="roots">
      {props.roots.map((r, i) => {
        const used = usedPercent(r)
        return (
          <div key={r.name} class="root-card" data-f="" data-f-first={i === 0 ? '' : undefined} tabIndex={-1} role="button" onClick={() => props.onOpen(r)}>
            <div class="root-head">
              <Icon name="folder" class="root-icon" />
              <div class="root-name">{r.name}</div>
              {!r.writable ? <span class="badge badge-scrim">Read-only</span> : null}
            </div>
            <div class={'progress' + (used > 90 ? ' progress-danger' : '')}><div class="progress-fill" style={{ width: used + '%' }} /></div>
            <div class="root-sub tnum">{formatSize(r.free)} free of {formatSize(r.total)}</div>
          </div>
        )
      })}
    </div>
  )
}

// ---- windowed list ---------------------------------------------------------------------

/** 1rem in px (the root size follows the viewport; transit tokens.css). */
export function remPx(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
}

export const ROW_REM = 5.6
const CELL_MIN_REM: { [k: string]: number } = { small: 8.5, medium: 11.5, large: 16 }
const GRID_GAP_REM = 0.8
const CARD_LABEL_REM = 5.4

/**
 * Rows (list) or cards (grid) of `entries`. Over VIRTUAL_MIN entries only the window around the
 * scroll position is rendered, with spacers standing in for the rest. `scroller` is the element
 * that scrolls (`.page`).
 */
export function EntryList(props: {
  entries: Entry[]
  view: 'list' | 'grid'
  thumbSize: 'small' | 'medium' | 'large'
  scroller: { current: HTMLElement | null }
  render: (e: Entry, i: number) => ComponentChildren
}) {
  const box = useRef<HTMLDivElement>(null)
  const [m, setM] = useState({ top: 0, view: 0, width: 360 })
  const virtual = props.entries.length > VIRTUAL_MIN
  const rem = remPx()
  const gap = GRID_GAP_REM * rem
  const grid = props.view === 'grid'
  const cols = grid ? gridColumns(m.width, CELL_MIN_REM[props.thumbSize] * rem, gap) : 1
  const cell = grid ? (m.width - gap * (cols - 1)) / cols : 0
  const rowH = grid ? cell + CARD_LABEL_REM * rem + gap : ROW_REM * rem

  useEffect(() => {
    const sc = props.scroller.current
    const el = box.current
    if (!sc || !el) return
    let raf = 0
    const read = () => {
      raf = 0
      const top = Math.max(0, sc.scrollTop - el.offsetTop)
      setM((p) => (Math.abs(p.top - top) < 1 && p.view === sc.clientHeight && p.width === el.clientWidth ? p : { top, view: sc.clientHeight, width: el.clientWidth }))
    }
    const onScroll = () => { if (!raf) raf = window.requestAnimationFrame(read) }
    read()
    sc.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      sc.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (raf) window.cancelAnimationFrame(raf)
    }
  }, [props.scroller, props.view, props.entries])

  // The window is only needed past VIRTUAL_MIN entries; the TV renders further ahead so the d-pad always has a next item.
  const w = virtual
    ? windowOf(props.entries.length, cols, rowH, m.top, m.view || 800, isTizen ? 14 : 6)
    : { start: 0, end: props.entries.length, padTop: 0, padBottom: 0 }
  const style: { [k: string]: string | number } = { paddingTop: w.padTop + 'px', paddingBottom: w.padBottom + 'px' }
  if (grid) {
    style.gridTemplateColumns = 'repeat(' + cols + ', minmax(0, 1fr))'
    style.gridGap = gap + 'px'
    style.gridAutoRows = Math.round(cell + CARD_LABEL_REM * rem) + 'px'
  }
  const rows: ComponentChildren[] = []
  for (let i = w.start; i < w.end; i++) rows.push(props.render(props.entries[i], i))
  return <div ref={box} class={grid ? 'fgrid' : 'flist'} style={style}>{rows}</div>
}
