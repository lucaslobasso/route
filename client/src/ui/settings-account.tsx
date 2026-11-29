// Settings > Account. A placeholder: transit's AccountPanel / UsersPanel (sign-in, PIN, users)
// replace this component when transit-ui is synced. Until then it shows who is signed in.

import { authState, logout } from '../api/route'
import { Button, Loader, Row, errorText, useAsync } from './components'
import { useApp } from './app'

export function SettingsAccount() {
  const { toast } = useApp()
  const state = useAsync(() => authState(), [])
  return (
    <div>
      <Loader state={state}>
        {(s) => (
          <div>
            <Row first label="Signed in as" end={s.name || (s.device ? 'This device' : 'Nobody')} onClick={() => undefined} />
            <Row label="PIN" end={s.required ? 'Required' : 'Not required'} onClick={() => undefined} />
            {s.signedIn && s.required ? (
              <div class="toolbar">
                <Button icon="log-out" onClick={() => logout().then(() => location.reload(), (e) => toast(errorText(e)))}>Sign out</Button>
              </div>
            ) : null}
          </div>
        )}
      </Loader>
      <p class="hint">Users and PINs are managed here once the shared sign-in panel is added.</p>
    </div>
  )
}
