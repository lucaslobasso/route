// First run on a TV, or when the server does not answer: ask where the Route server is.

import { useEffect, useState } from 'preact/hooks'
import { DEFAULT_PORT } from '../../api/route'
import { isTizen } from '../../platform'
import { ScreenFrame } from '../app'
import { Button, Icon, TextField } from '../components'
import markSvg from '../transit/mark.svg?raw'

export function Connect(props: { initial: string; error?: string; onDone: (url: string) => void; onRetry: () => void }) {
  const [value, setValue] = useState(props.initial)
  useEffect(() => { document.title = 'Route' }, [])
  const go = () => { if (value.trim()) props.onDone(value) }
  return (
    <ScreenFrame active class="connect">
      <div class="connect-box">
        <h1 class="connect-brand">
          <span class="connect-mark" aria-hidden="true" dangerouslySetInnerHTML={{ __html: markSvg }} />
          Route
        </h1>
        <p class="connect-lead">Connect to your Route server to browse your files.</p>
        {props.error ? (
          <div class="connect-error" role="alert">
            <Icon name="error" />
            <div>
              <div class="connect-error-title">Could not connect</div>
              <div class="connect-error-text no-liga">{props.error}</div>
            </div>
          </div>
        ) : null}
        <div class="toolbar">
          <TextField class="no-liga" value={value} onInput={setValue} onSubmit={go}
            placeholder={'192.168.1.20:' + DEFAULT_PORT} type="url" icon="server" first autoFocus={!isTizen} />
          <Button primary onClick={go}>Connect</Button>
          {props.error ? <Button icon="refresh" onClick={props.onRetry}>Retry</Button> : null}
        </div>
        <p class="connect-help">
          Type the address of the computer that runs Route, for example <b class="no-liga">192.168.1.20</b>.
          The port defaults to {DEFAULT_PORT}. Both devices must be on the same network.
        </p>
      </div>
    </ScreenFrame>
  )
}
