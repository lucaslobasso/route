// The upload panel: a card over the bottom of the screen while files are going up. Browsing
// continues underneath. Collapsed it shows the total; expanded, each file with cancel / retry.

import { useEffect, useState } from 'preact/hooks'
import { formatSize, percent, plural } from '../files/format'
import { summarize } from '../files/upload-queue'
import type { UploadItem } from '../files/upload-queue'
import { isTizen } from '../platform'
import { uploads } from '../uploads'
import { Button, Icon } from './components'

export function useUploadState() {
  const [, setN] = useState(0)
  useEffect(() => uploads.subscribe(() => setN((n) => n + 1)), [])
  return uploads.state()
}

function stateText(i: UploadItem): string {
  switch (i.state) {
    case 'queued': return 'Waiting'
    case 'uploading': return percent(i.loaded, i.size) + '% of ' + formatSize(i.size)
    case 'done': return 'Done · ' + formatSize(i.size)
    case 'cancelled': return 'Cancelled'
    default: return i.error || 'Failed'
  }
}

export function UploadPanel() {
  const state = useUploadState()
  const [open, setOpen] = useState(false)
  const s = summarize(state)
  if (isTizen || state.items.length === 0) return null
  const title = s.busy
    ? 'Uploading ' + plural(s.active + s.waiting, 'file') + ' · ' + s.percent + '%'
    : s.failed
      ? plural(s.failed, 'upload') + ' failed'
      : 'Uploaded ' + plural(s.done, 'file')
  return (
    <div class={'upload-panel' + (open ? ' is-open' : '')} role="region" aria-label="Uploads">
      <div class="upload-head">
        <button type="button" class="upload-title" data-f="" tabIndex={-1} onClick={() => setOpen(!open)} aria-expanded={open ? 'true' : 'false'}>
          <Icon name={s.busy ? 'upload' : s.failed ? 'warning' : 'check-circle'} />
          <span class="upload-text">{title}</span>
          <Icon name={open ? 'chevron-down' : 'chevron-up'} />
        </button>
        {s.busy ? null : <Button class="btn-icon btn-ghost btn-sm" icon="close" label="Dismiss" onClick={() => { uploads.clear(); setOpen(false) }} />}
      </div>
      <div class={'progress progress-lg' + (s.failed && !s.busy ? ' progress-danger' : '')}>
        <div class="progress-fill" style={{ width: (s.busy ? s.percent : 100) + '%' }} />
      </div>
      {open ? (
        <div class="upload-list" data-vscroll="">
          {state.items.map((i) => (
            <div key={i.id} class={'upload-item is-' + i.state}>
              <div class="upload-main">
                <div class="upload-name no-liga">{i.name}</div>
                <div class="upload-sub">{stateText(i)}</div>
                {i.state === 'uploading' ? <div class="progress"><div class="progress-fill" style={{ width: percent(i.loaded, i.size) + '%' }} /></div> : null}
              </div>
              {i.state === 'queued' || i.state === 'uploading'
                ? <Button class="btn-icon btn-ghost btn-sm" icon="close" label="Cancel" onClick={() => uploads.cancel(i.id)} />
                : null}
              {i.state === 'error' || i.state === 'cancelled'
                ? <Button class="btn-icon btn-ghost btn-sm" icon="refresh" label="Retry" onClick={() => uploads.retry(i.id)} />
                : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
