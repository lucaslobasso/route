// The sign-in gate. `authState()` decides: when the server wants a PIN and this is neither a
// signed-in browser nor a device client, the PIN screen replaces the app. PinGatePlaceholder is
// a stand-in: the shared transit PinGate arrives with the next transit-ui sync and replaces it
// here (this file is the only place that knows about it).

import { useEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { authState, setUnauthorizedHandler } from '../api/route'
import { needsPin } from '../auth'
import { ScreenFrame } from './app'
import { Message, Spinner } from './components'

type Gate = { kind: 'loading' } | { kind: 'ok' } | { kind: 'pin' } | { kind: 'down'; error: unknown }

export function PinGatePlaceholder(props: { onRetry: () => void }) {
  return (
    <ScreenFrame active class="connect">
      <div class="connect-box">
        <Message icon="user" title="PIN required" text="This server asks for a PIN. The sign-in screen is not part of this build yet." onRetry={props.onRetry} first />
      </div>
    </ScreenFrame>
  )
}

export function AuthGate(props: {
  server: string
  children: ComponentChildren
  /** Rendered when the server cannot be reached (Tizen: the address screen). */
  unreachable: (error: unknown, retry: () => void) => ComponentChildren
}) {
  const [gate, setGate] = useState<Gate>({ kind: 'loading' })
  const live = useRef(true)
  const check = () => {
    authState().then(
      (s) => { if (live.current) setGate(needsPin(s) ? { kind: 'pin' } : { kind: 'ok' }) },
      (error) => { if (live.current) setGate({ kind: 'down', error }) },
    )
  }
  useEffect(() => {
    live.current = true
    // Any 401 later on (cookie expired, PIN changed) shows the PIN screen again.
    setUnauthorizedHandler(() => check())
    check()
    return () => {
      live.current = false
      setUnauthorizedHandler(null)
    }
  }, [props.server])

  if (gate.kind === 'ok') return <>{props.children}</>
  if (gate.kind === 'pin') return <PinGatePlaceholder onRetry={check} />
  if (gate.kind === 'down') {
    return (
      <>{props.unreachable(gate.error, () => { setGate({ kind: 'loading' }); check() })}</>
    )
  }
  return <div class="boot"><Spinner /></div>
}

