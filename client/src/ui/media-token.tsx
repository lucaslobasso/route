// Tizen only: <img>, <video>, <audio> and CSS backgrounds send no header and file:// keeps no cookie, so with a device
// key the app keeps a media token (GET /api/auth/token, renewed at 75% of its life) that api/route.ts appends as ?tt=
// to every media URL. The first screen waits for the first token so no thumbnail is requested without one.
// The web and the Windows app render straight away (cookie / host header).

import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { keepMediaToken } from './transit/src/auth/auth'
import { setMediaToken } from '../api/route'
import { isTizen } from '../platform'
import { Spinner } from './components'

export function MediaTokenHost(props: { server: string; deviceKey: string | null; children: ComponentChildren }) {
  const wanted = isTizen && !!props.deviceKey
  const [ready, setReady] = useState(!wanted)
  useEffect(() => {
    if (!wanted) { setMediaToken(null); setReady(true); return }
    const stop = keepMediaToken(props.server, props.deviceKey, (t) => {
      setMediaToken(t ? t.token : null)
      setReady(true) // also after a failure: the app then shows its own errors
    })
    return () => { stop(); setMediaToken(null) }
  }, [props.server, props.deviceKey, wanted])
  if (!ready) return <div class="boot"><Spinner /></div>
  return <>{props.children}</>
}
