// The hidden PIN keypad: unlock, set (entered twice) and change (current, new, new again). Same
// look and keys as the transit PIN gate (its pure pieces from transit/src/auth/pin.ts and its
// auth.css classes): touch, keyboard (digits, Backspace, Enter, Escape) and the TV remote (digits,
// arrows, OK, Back). Device sessions (TV / Windows) first pick the user whose hidden PIN it is.
// Like the gate, it keeps the keys it handles away from the app (window capture listener).

import { useEffect, useReducer, useRef, useState } from 'preact/hooks'
import { authUsers, hiddenState, setHiddenPin, unlockHidden } from '../../api/route'
import { ApiError } from '../../api/types'
import { Icon } from '../transit/src/Icon'
import {
  PAD_KEYS, PIN_INITIAL, PIN_MAX, canSubmit, dotCount, formatWait, initials, lockUntil, lockoutLeft, nearestBox, pinKey, pinReducer,
} from '../transit/src/auth/pin'
import { errorText, sheetOpened } from '../components'

export type HiddenPinMode = 'unlock' | 'set' | 'change'

type Step = 'users' | 'current' | 'new' | 'confirm' | 'pin'

export interface HiddenPinProps {
  mode: HiddenPinMode
  /** A device session (TV / Windows): pick the transit user first. */
  device: boolean
  /** The user picked earlier in this app session (device sessions). */
  name?: string | null
  /** Unlocked (unlock, or set: a new PIN unlocks right away). */
  onUnlocked?(token: string, name: string | null): void
  /** The PIN was changed. */
  onChanged?(name: string | null): void
  onCancel(): void
}

function focusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return []
  const all = root.querySelectorAll('[data-pin-f]')
  const out: HTMLElement[] = []
  for (let i = 0; i < all.length; i++) {
    const el = all[i] as HTMLElement
    if (el.offsetWidth > 0 || el.offsetHeight > 0) out.push(el)
  }
  return out
}

function box(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}

const TITLES: { [k in Step]: string } = {
  users: 'Whose hidden files?',
  current: 'Current hidden PIN',
  new: 'New hidden PIN',
  confirm: 'Enter it again',
  pin: 'Hidden PIN',
}

export function HiddenPin(props: HiddenPinProps) {
  const root = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<HiddenPinMode>(props.mode)
  const firstStep = (m: HiddenPinMode): Step => (m === 'unlock' ? 'pin' : m === 'change' ? 'current' : 'new')
  const [who, setWho] = useState<string | null>(props.device ? props.name || null : null)
  const [step, setStep] = useState<Step>(props.device && !props.name ? 'users' : firstStep(props.mode))
  const [users, setUsers] = useState<{ name: string }[] | null>(null)
  const [pin, dispatch] = useReducer(pinReducer, PIN_INITIAL)
  const [now, setNow] = useState(Date.now())
  const [note, setNote] = useState<string | null>(null)
  const saved = useRef<{ current: string; next: string }>({ current: '', next: '' })
  const alive = useRef(true)
  useEffect(() => {
    // Lift .app-stage above the nav while the keypad is up (as sheets do).
    sheetOpened(1)
    return () => {
      alive.current = false
      sheetOpened(-1)
    }
  }, [])

  // Device sessions: the user tiles (GET /api/auth/users).
  useEffect(() => {
    if (!props.device) return
    authUsers().then((list) => {
      if (!alive.current) return
      setUsers(list)
      if (list.length === 1 && step === 'users') pickUser(list[0].name)
    }, (e) => { if (alive.current) setNote(errorText(e)) })
  }, [])

  // The lockout countdown.
  useEffect(() => {
    if (!pin.lockedUntil) return
    const t = window.setInterval(() => {
      const n = Date.now()
      setNow(n)
      if (lockoutLeft(pin.lockedUntil, n) <= 0) dispatch({ type: 'unlock' })
    }, 250)
    return () => window.clearInterval(t)
  }, [pin.lockedUntil])

  useEffect(() => {
    const first = focusables(root.current)[0]
    if (first) first.focus()
  }, [step, users])

  const go = (s: Step, message?: string | null) => {
    dispatch({ type: 'clear' })
    setStep(s)
    setNote(message || null)
  }

  /** A device picked its user: unlock needs a PIN set for them, else it becomes the set flow. */
  function pickUser(name: string) {
    setWho(name)
    if (mode !== 'unlock') {
      go(firstStep(mode))
      return
    }
    hiddenState(name).then((st) => {
      if (!alive.current) return
      if (st.pinSet) go('pin')
      else {
        setMode('set')
        go('new', 'No hidden PIN for ' + name + ' yet. Choose one.')
      }
    }, () => { if (alive.current) go('pin') })
  }

  const failed = (e: unknown, retryStep: Step) => {
    if (!alive.current) return
    if (e instanceof ApiError && e.status === 423) {
      const d = e.body as { retryAfter?: number } | undefined
      dispatch({ type: 'locked', until: lockUntil(d && d.retryAfter ? d.retryAfter : 60, Date.now()) })
      if (step !== retryStep) setStep(retryStep)
    } else if (e instanceof ApiError && e.status === 401) {
      if (step !== retryStep) setStep(retryStep)
      dispatch({ type: 'wrong' })
    } else if (e instanceof ApiError && e.code === 'pin_not_set') {
      setMode('set')
      go('new', 'No hidden PIN yet. Choose one.')
    } else dispatch({ type: 'failed', message: errorText(e) })
  }

  const unlockWith = (digits: string) => {
    unlockHidden(digits, who || undefined).then((r) => {
      if (!alive.current) return
      dispatch({ type: 'done' })
      if (props.onUnlocked) props.onUnlocked(r.token, who)
    }, (e) => failed(e, 'pin'))
  }

  const submit = (digits: string) => {
    if (!canSubmit({ ...pin, digits })) return
    if (step === 'pin') {
      dispatch({ type: 'submit' })
      unlockWith(digits)
    } else if (step === 'current') {
      saved.current.current = digits
      go('new')
    } else if (step === 'new') {
      saved.current.next = digits
      go('confirm')
    } else if (step === 'confirm') {
      if (digits !== saved.current.next) {
        go('new')
        dispatch({ type: 'wrong', message: 'The PINs did not match. Try again.' })
        return
      }
      dispatch({ type: 'submit' })
      const current = mode === 'change' ? saved.current.current : undefined
      setHiddenPin(digits, current, who || undefined).then(() => {
        if (!alive.current) return
        if (mode === 'change') {
          dispatch({ type: 'done' })
          if (props.onChanged) props.onChanged(who)
        } else unlockWith(digits)
      }, (e) => failed(e, mode === 'change' ? 'current' : 'new'))
    }
  }

  const press = (k: string) => {
    if (k === 'back') dispatch({ type: 'back' })
    else if (k === 'ok') submit(pin.digits)
    else {
      dispatch({ type: 'digit', digit: k })
      if (pin.digits.length + 1 === PIN_MAX) submit(pin.digits + k)
    }
  }

  const back = () => {
    if (pin.digits) dispatch({ type: 'back' })
    else if (step === 'confirm') go('new')
    else if (step === 'new' && mode === 'change') go('current')
    else if (props.device && step !== 'users' && users && users.length > 1) go('users')
    else props.onCancel()
  }

  const handler = useRef<(e: KeyboardEvent) => void>(() => undefined)
  handler.current = (e: KeyboardEvent) => {
    const k = pinKey(e)
    if (!k) return
    const target = e.target as HTMLElement | null
    const inPad = !!(target && root.current && (root.current === target || root.current.contains(target)))
    if (k.kind === 'move') {
      const items = focusables(root.current)
      if (!items.length) return
      const from = inPad && target && target.hasAttribute('data-pin-f') ? target : null
      const next = from ? nearestBox(box(from), items.map(box), k.dir) : 0
      if (next >= 0) items[next].focus()
    } else if (k.kind === 'digit') {
      if (step !== 'users') press(k.digit)
    } else if (k.kind === 'back' || k.kind === 'cancel') {
      if (k.kind === 'cancel' && !pin.digits) props.onCancel()
      else back()
    } else if (k.kind === 'submit') {
      if (inPad && target && target.tagName === 'BUTTON') {
        e.stopPropagation()
        return
      }
      if (step !== 'users') submit(pin.digits)
    }
    e.preventDefault()
    e.stopPropagation()
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => handler.current(e)
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [])

  const left = lockoutLeft(pin.lockedUntil, now)
  const locked = left > 0
  const label = mode === 'unlock' ? 'Unlock hidden files' : mode === 'set' ? 'Set hidden PIN' : 'Change hidden PIN'

  let body
  if (step === 'users') {
    body = (
      <div class="pin-box">
        <div class="pin-brand" aria-hidden="true"><Icon name="lock" /></div>
        <h1 class="pin-title">{TITLES.users}</h1>
        <p class="pin-sub">Each user has their own hidden PIN</p>
        {users ? (
          <div class="pin-users">
            {users.map((u) => (
              <button type="button" key={u.name} class="pin-user" data-f="" data-pin-f="" tabIndex={-1} onClick={() => pickUser(u.name)}>
                <span class="pin-avatar" aria-hidden="true">{initials(u.name)}</span>
                <span class="pin-user-name">{u.name}</span>
              </button>
            ))}
          </div>
        ) : note ? <p class="pin-msg" role="alert">{note}</p> : <div class="spinner" aria-label="Loading" />}
        <div class="pin-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-f="" data-pin-f="" tabIndex={-1} onClick={props.onCancel}>
            <Icon name="close" />Cancel
          </button>
        </div>
      </div>
    )
  } else {
    const dots = dotCount(pin.digits)
    const marks = []
    for (let i = 0; i < dots; i++) marks.push(<span key={i} class={'pin-dot' + (i < pin.digits.length ? ' is-on' : '')} />)
    body = (
      <div class="pin-box">
        <div class="pin-brand" aria-hidden="true"><Icon name="lock" /></div>
        <h1 class="pin-title">{TITLES[step]}</h1>
        {who ? (
          <div class="pin-for">
            <span class="pin-avatar" aria-hidden="true">{initials(who)}</span>
            <span class="no-liga">{who}</span>
          </div>
        ) : <p class="pin-sub">{step === 'pin' ? 'Hidden files' : '4 to 8 digits, separate from your sign-in PIN'}</p>}
        <div key={pin.shake} class={'pin-dots' + (pin.shake ? ' is-shake' : '')} aria-label={pin.digits.length + ' digits entered'} role="status">
          {marks}
        </div>
        {locked ? (
          <p class="pin-msg pin-msg-wait" role="alert">Too many tries. Try again in <span class="no-liga">{formatWait(left)}</span></p>
        ) : pin.error ? (
          <p class="pin-msg" role="alert">{pin.error}</p>
        ) : <p class="pin-msg pin-msg-wait" role="alert">{note || ''}</p>}
        <div class="pin-pad">
          {PAD_KEYS.map((k) => {
            const side = k === 'back' || k === 'ok'
            const off = locked || pin.busy || (k === 'ok' && !canSubmit(pin)) || (k === 'back' && !pin.digits)
            return (
              <button
                type="button"
                key={k}
                class={'btn pin-key' + (side ? ' pin-key-side' : '') + (k === 'ok' ? ' btn-primary' : '')}
                data-f=""
                data-pin-f=""
                data-key={k}
                tabIndex={-1}
                aria-label={k === 'back' ? 'Delete' : k === 'ok' ? 'OK' : undefined}
                aria-disabled={off ? 'true' : undefined}
                onClick={() => { if (!off) press(k) }}
              >
                {k === 'back' ? <Icon name="backspace" /> : k === 'ok' ? <Icon name="check" /> : k}
              </button>
            )
          })}
        </div>
        <div class="pin-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-f="" data-pin-f="" tabIndex={-1} onClick={props.onCancel}>
            <Icon name="close" />Cancel
          </button>
          {props.device && users && users.length > 1 ? (
            <button type="button" class="btn btn-ghost btn-sm" data-f="" data-pin-f="" tabIndex={-1} onClick={() => go('users')}>
              <Icon name="user" />Switch user
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div class="pin-gate hidden-pin" ref={root} role="dialog" aria-modal="true" aria-label={label} data-f-base="">
      {body}
    </div>
  )
}
