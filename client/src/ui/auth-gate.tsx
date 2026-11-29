// The sign-in gate: transit-ui's shared PIN gate (ui/transit/src/auth). useAuthGate() asks GET /api/auth/state;
// the app shows when no PIN is required, the user is signed in or this is a device client (TV / Windows host).
// Otherwise the full-screen PinGate. A 401 from the API layer (api/route.ts -> notifyUnauthorized) checks again.
// A state request that fails shows Route's own connect screen (Tizen: the address screen) instead of the app.

import type { ComponentChildren } from 'preact'
import { useAuthGate } from './transit/src/auth/gate'
import { PinGate } from './transit/src/auth/PinGate'
import './transit/src/auth/auth.css'
import { Spinner } from './components'

export function AuthGate(props: {
  server: string
  deviceKey: string | null
  children: ComponentChildren
  /** Rendered when the server cannot be reached. */
  unreachable: (retry: () => void) => ComponentChildren
}) {
  const gate = useAuthGate(props.server, { deviceKey: props.deviceKey })
  if (gate.view === 'loading') return <div class="boot"><Spinner /></div>
  if (gate.view === 'gate') return <PinGate client={gate.client} onSignedIn={gate.recheck} appName="Route" glyph="brand-route" />
  // 'open' with no state at all: the state request failed.
  if (!gate.state) return <>{props.unreachable(gate.recheck)}</>
  return <>{props.children}</>
}
