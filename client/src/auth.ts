import type { AuthState } from './api/types'

/** True when the app must stay behind the PIN screen: the server wants a PIN and this is neither a signed-in browser nor a device client. */
export function needsPin(s: AuthState): boolean {
  return s.required && !s.signedIn && !s.device
}
