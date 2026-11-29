// Settings > Account: transit-ui's shared AccountPanel (who is signed in, Sign out) and UsersPanel (add, change PIN,
// delete). Deps are passed as for update.tsx (wrappers: app.tsx imports the Settings screen back).

import { useMemo } from 'preact/hooks'
import { createAuthClient } from './transit/src/auth/auth'
import { createAuthUi } from './transit/src/auth/panels'
import { getBase, getDeviceKey } from '../api/route'
import { useKeys } from './app'
import { focusEl, focusFirst, popScope, pushScope } from './focus'

export const { AccountPanel, UsersPanel } = createAuthUi({
  useKeys: (handler, active) => useKeys((a) => handler(a), active),
  pushScope: (el) => pushScope(el),
  popScope: (el) => popScope(el),
  focusFirst: () => focusFirst(),
  focusEl: (el) => focusEl(el),
})

export function SettingsAccount() {
  const client = useMemo(() => createAuthClient(getBase(), getDeviceKey()), [])
  return (
    <div>
      <AccountPanel client={client} />
      <UsersPanel client={client} />
    </div>
  )
}
