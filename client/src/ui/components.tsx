// Shared building blocks of the screens. Everything focusable carries `data-f` so the d-pad
// navigation in focus.ts can reach it; nothing needs per-screen wiring.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { IME_CANCEL, IME_DONE } from '../platform'
import { useApp, useKeys } from './app'
import { ensureFocus, focusEl, focused, focusFirst, move, popScope, pushScope } from './focus'

import { Icon } from './transit/src/Icon'
import type { IconName } from './transit/src/Icon'

export { Icon }
export type { IconName }

// ---- data -----------------------------------------------------------------------------

export interface AsyncState<T> {
  data: T | undefined
  error: Error | undefined
  loading: boolean
  /** Runs the request again, keeping the current data on screen meanwhile. */
  reload(): void
  /** Replaces the data locally (optimistic updates). */
  set(data: T): void
}

function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e))
}

/** Runs `fn` whenever `deps` change; results of superseded runs are dropped. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true })
  const fnRef = useRef(fn)
  fnRef.current = fn
  const gen = useRef(0)

  const run = (clear: boolean) => {
    const g = ++gen.current
    setState((s) => ({ data: clear ? undefined : s.data, loading: true }))
    fnRef.current().then(
      (data) => { if (g === gen.current) setState({ data, loading: false }) },
      (e) => { if (g === gen.current) setState((s) => ({ data: s.data, error: toError(e), loading: false })) },
    )
  }

  useEffect(() => {
    run(true)
  }, deps)
  useEffect(() => () => { gen.current++ }, [])

  return {
    data: state.data,
    error: state.error,
    loading: state.loading,
    reload: () => run(false),
    set: (data: T) => setState({ data, loading: false }),
  }
}

/**
 * D-pad start for screens whose content loads after they open: when `ready` first turns true
 * (and keys are in use), focus moves to the content's `data-f-first` element, unless the user
 * already moved focus somewhere other than the header (which is all there was to focus before).
 */
export function useFirstFocus(ready: boolean, active: boolean): void {
  const done = useRef(false)
  useEffect(() => {
    if (!ready || done.current || !active) return
    done.current = true
    if (!document.documentElement.classList.contains('keys')) return
    const f = focused()
    if (f && !(f.closest && f.closest('.header'))) return
    window.setTimeout(focusFirst, 0)
  }, [ready, active])
}

/** Calls `fn` each time `active` turns true again after having been false. */
export function useReactivated(active: boolean, fn: () => void): void {
  const was = useRef(active)
  useEffect(() => {
    if (active && !was.current) fn()
    was.current = active
  }, [active])
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

// ---- formatting -----------------------------------------------------------------------


/**
 * The one button (transit-ui `.btn`). `class` adds variants: btn-sm, btn-ghost, btn-icon (icon
 * only, give it a `label`), btn-danger; is-accent (Line) tints it. Filter chips use <Chip>.
 */
export function Button(props: {
  onClick: () => void
  children?: ComponentChildren
  primary?: boolean
  first?: boolean
  fk?: string
  class?: string
  disabled?: boolean
  current?: boolean
  icon?: IconName
  /** A custom glyph instead of a transit icon. */
  glyph?: ComponentChildren
  /** Accessible name, for icon-only buttons. */
  label?: string
}) {
  return (
    <button
      type="button"
      class={'btn' + (props.primary ? ' btn-primary' : '') + (props.current ? ' is-current' : '') +
        (props.class ? ' ' + props.class : '')}
      data-f=""
      data-fk={props.fk}
      data-f-first={props.first ? '' : undefined}
      tabIndex={-1}
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.current ? 'true' : undefined}
      aria-disabled={props.disabled ? 'true' : undefined}
      onClick={(e) => {
        e.stopPropagation()
        if (!props.disabled) props.onClick()
      }}
    >
      {props.glyph ? props.glyph : props.icon ? <Icon name={props.icon} /> : null}
      {props.children != null ? <span class="btn-label">{props.children}</span> : null}
    </button>
  )
}

/** A filter / tab chip (transit-ui `.chip`); `current` marks the selected one. */
export function Chip(props: {
  onClick: () => void
  children: ComponentChildren
  current?: boolean
  first?: boolean
  fk?: string
  badge?: number
}) {
  return (
    <button
      type="button"
      class={'chip' + (props.current ? ' is-current' : '')}
      data-f=""
      data-fk={props.fk}
      data-f-first={props.first ? '' : undefined}
      tabIndex={-1}
      aria-pressed={props.current ? 'true' : 'false'}
      onClick={(e) => {
        e.stopPropagation()
        props.onClick()
      }}
    >
      {props.children}
      {props.badge ? <span class="chip-count tnum">{props.badge}</span> : null}
    </button>
  )
}

export function Spinner() {
  return <div class="spinner-wrap"><div class="spinner" /></div>
}

/**
 * An empty or error state (transit-ui `.empty` / `.error`): optional icon and title, the text,
 * then actions (children, and Retry when `onRetry` is given).
 */
export function Message(props: {
  text: string
  title?: string
  icon?: IconName
  error?: boolean
  onRetry?: () => void
  first?: boolean
  children?: ComponentChildren
}) {
  const icon = props.icon || (props.error ? 'error' : undefined)
  return (
    <div class={props.error ? 'error' : 'empty'} role={props.error ? 'alert' : undefined}>
      {icon ? <Icon name={icon} class="state-icon" /> : null}
      {props.title ? <h2 class="state-title">{props.title}</h2> : null}
      <p class="state-text">{props.text}</p>
      {props.children || props.onRetry ? (
        <div class="state-actions">
          {props.children}
          {props.onRetry ? <Button onClick={props.onRetry} first={props.first} icon="refresh">Retry</Button> : null}
        </div>
      ) : null}
    </div>
  )
}

/** Shows loading / error / content for an AsyncState. */
export function Loader<T>(props: { state: AsyncState<T>; children: (data: T) => ComponentChildren }) {
  const s = props.state
  if (s.data !== undefined) return <>{props.children(s.data)}</>
  if (s.error) return <Message error text={errorText(s.error)} onRetry={s.reload} first />
  return <Spinner />
}

/** Transient message (transit-ui `.toast`); clears the rail / tab bar by itself. `action` adds a button (Undo). */
export function Toast(props: { text: string; action?: { label: string; onClick: () => void } }) {
  const a = props.action
  return (
    <div class="toast" role="status">
      <span class="toast-body">
        {props.text}
        {a ? <button type="button" class="toast-action" data-f="" tabIndex={-1} onClick={a.onClick}>{a.label}</button> : null}
      </span>
    </div>
  )
}

/**
 * A page / position slider (transit-ui `input.slider`) the d-pad can reach: Left / Right step it
 * (mirrored when `rtl`), Up / Down leave it. Touch and mouse drag it natively.
 */
export function RangeSlider(props: {
  value: number
  max: number
  onSeek: (v: number) => void
  rtl?: boolean
  label: string
  fk?: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  const max = Math.max(0, props.max)
  useKeys((a) => {
    if (focused() !== ref.current || (a !== 'left' && a !== 'right')) return false
    const up = (a === 'right') !== !!props.rtl
    const v = Math.max(0, Math.min(max, props.value + (up ? 1 : -1)))
    if (v !== props.value) props.onSeek(v)
    return true
  }, true)
  return (
    <input
      ref={ref}
      class="slider"
      type="range"
      min={0}
      max={max}
      value={props.value}
      data-f=""
      data-fk={props.fk}
      tabIndex={-1}
      aria-label={props.label}
      dir={props.rtl ? 'rtl' : 'ltr'}
      onInput={(e) => props.onSeek(Number((e.currentTarget as HTMLInputElement).value))}
    />
  )
}

/**
 * Name of the DOM event that asks an element for its actions. app.tsx sends it to the focused
 * `data-menu` element on a long Enter press or the Tools key, and on long-press / right-click.
 */
export const MENU_EVENT = 'routemenu'

/** Calls `fn` when the element receives MENU_EVENT. */
export function useMenuEvent(ref: { current: HTMLElement | null }, fn: (() => void) | undefined): void {
  const fnRef = useRef(fn)
  fnRef.current = fn
  const has = !!fn
  useEffect(() => {
    const el = ref.current
    if (!el || !has) return
    const h = () => { if (fnRef.current) fnRef.current() }
    el.addEventListener(MENU_EVENT, h)
    return () => el.removeEventListener(MENU_EVENT, h)
  }, [has])
}

/**
 * TV-friendly text input. Arrowing onto the field only highlights it; Enter (or a tap)
 * starts editing, so the TV's on-screen keyboard does not pop up while passing by.
 */
export function TextField(props: {
  value: string
  onInput: (v: string) => void
  onSubmit?: () => void
  placeholder?: string
  type?: 'text' | 'password' | 'url' | 'search'
  first?: boolean
  fk?: string
  icon?: IconName
  autoFocus?: boolean
  /** Extra class on the field (`no-liga` for addresses). */
  class?: string
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (props.autoFocus && input.current) input.current.focus()
  }, [])

  const leave = () => {
    if (input.current) input.current.blur()
    focusEl(wrap.current)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const k = e.keyCode
    if (k === 13 || k === IME_DONE) {
      e.stopPropagation()
      e.preventDefault()
      leave()
      if (props.onSubmit) props.onSubmit()
    } else if (k === 27 || k === IME_CANCEL || k === 10009) {
      e.stopPropagation()
      e.preventDefault()
      leave()
    } else if (k === 38 || k === 40) {
      e.stopPropagation()
      e.preventDefault()
      leave()
      move(k === 38 ? 'up' : 'down')
    }
  }

  return (
    <div
      ref={wrap}
      class={'field' + (props.class ? ' ' + props.class : '')}
      data-f=""
      data-fk={props.fk}
      data-f-first={props.first ? '' : undefined}
      tabIndex={-1}
      onClick={() => { if (input.current && document.activeElement !== input.current) input.current.focus() }}
    >
      {props.icon ? <Icon name={props.icon} /> : null}
      <input
        ref={input}
        type={props.type === 'password' ? 'password' : props.type === 'url' ? 'url' : 'text'}
        tabIndex={-1}
        value={props.value}
        placeholder={props.placeholder}
        autoComplete="off"
        autoCapitalize="off"
        spellcheck={false}
        enterKeyHint={props.type === 'search' ? 'search' : 'done'}
        onInput={(e) => props.onInput((e.currentTarget as HTMLInputElement).value)}
        onKeyDown={onKeyDown}
      />
    </div>
  )
}

/** A row of chips that act as tabs (categories, Popular/Latest/Search). Scrolls sideways. */
export function ChipTabs<T extends string | number>(props: {
  items: { id: T; label: string; badge?: number }[]
  current: T
  onSelect: (id: T) => void
  fkPrefix?: string
}) {
  return (
    <div class="chip-row" data-hscroll="">
      {props.items.map((it) => (
        <Chip
          key={String(it.id)}
          current={it.id === props.current}
          fk={props.fkPrefix ? props.fkPrefix + it.id : undefined}
          badge={it.badge}
          onClick={() => props.onSelect(it.id)}
        >
          {it.label}
        </Chip>
      ))}
    </div>
  )
}

/** The bar at the top of a pushed screen: back, title, actions. */
export function Header(props: { title: string; subtitle?: string; back?: boolean; children?: ComponentChildren }) {
  const { nav } = useApp()
  return (
    <header class="header">
      {props.back ? <Button class="btn-icon btn-ghost header-back" icon="chevron-left" label="Back" onClick={() => nav.back()} /> : null}
      <div class="header-title">
        <h1 class={props.back ? 'header-h header-h-sub' : 'header-h'}>{props.title}</h1>
        {props.subtitle ? <div class="header-sub">{props.subtitle}</div> : null}
      </div>
      <div class="header-actions">{props.children}</div>
    </header>
  )
}

// ---- sheets (modal panels) -------------------------------------------------------------

let openSheets = 0

/**
 * Sheets render inside their screen, and the screens sit in `.app-stage`, a fixed box and so its
 * own stacking context below the rail / tab bar. While a sheet or dialog is open `html.sheet-open`
 * is set (classList) and transit-ui's nav.css lifts the stage to --z-sheet.
 */
export function sheetOpened(delta: number): void {
  openSheets = Math.max(0, openSheets + delta)
  if (openSheets) document.documentElement.classList.add('sheet-open')
  else document.documentElement.classList.remove('sheet-open')
}

/**
 * A modal panel from the bottom (tablet) or the side (TV, desktop). Confines d-pad focus to
 * itself while open; Back or a tap outside closes it.
 */

export function Sheet(props: { title?: string; sub?: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const prev = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    prev.current = focused()
    pushScope(el)
    sheetOpened(1)
    if (document.documentElement.classList.contains('keys')) ensureFocus()
    return () => {
      sheetOpened(-1)
      popScope(el)
      if (prev.current) focusEl(prev.current)
    }
  }, [])
  useKeys((a) => {
    if (a === 'back') {
      props.onClose()
      return true
    }
    return false
  }, true)
  return (
    <div class="sheet-layer">
      <div class="sheet-backdrop" onClick={props.onClose} />
      <div class={'sheet' + (props.wide ? ' sheet-wide' : '')} ref={ref} role="dialog" aria-modal="true" aria-label={props.title}>
        <div class="sheet-grab" />
        {props.title ? (
          <div class="sheet-head">
            <h2 class="sheet-title">{props.title}</h2>
            {props.sub ? <div class="sheet-sub">{props.sub}</div> : null}
          </div>
        ) : null}
        <div class="sheet-body" data-vscroll="">{props.children}</div>
      </div>
    </div>
  )
}

/** A full-width row in a sheet or a settings list (transit-ui `.list-item`). */
export function Row(props: {
  label: ComponentChildren
  sub?: ComponentChildren
  icon?: IconName
  onClick: () => void
  end?: ComponentChildren
  first?: boolean
  danger?: boolean
  current?: boolean
  fk?: string
  /** Extra class on the sub line (`no-liga` for addresses and file names). */
  subClass?: string
}) {
  return (
    <div
      class={'list-item' + (props.danger ? ' list-item-danger' : '') + (props.current ? ' is-current' : '')}
      data-f=""
      data-fk={props.fk}
      data-f-first={props.first ? '' : undefined}
      tabIndex={-1}
      role="button"
      onClick={props.onClick}
    >
      {props.icon ? <Icon name={props.icon} /> : null}
      <div class="list-main">
        <div class="list-title">{props.label}</div>
        {props.sub ? <div class={'list-sub' + (props.subClass ? ' ' + props.subClass : '')}>{props.sub}</div> : null}
      </div>
      {props.end != null && props.end !== '' ? <div class="list-side">{props.end}</div> : null}
    </div>

  )
}

export function Toggle(props: { on: boolean }) {
  return <span class={'toggle' + (props.on ? ' is-on' : '')}><span /></span>
}

/** Cycles through `options` on each press (TV friendly replacement for a select). */
export function Choice<T extends string | number>(props: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  first?: boolean
}) {
  const i = props.options.findIndex((o) => o.value === props.value)
  const cur = props.options[i >= 0 ? i : 0]
  return (
    <Row
      label={props.label}
      first={props.first}
      end={<span class="choice">{cur ? cur.label : ''}</span>}
      onClick={() => props.onChange(props.options[(i + 1) % props.options.length].value)}
    />
  )
}
