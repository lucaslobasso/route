// Text viewer: a monospace view, with Edit and Save (writeText, text files up to 2 MB) where the
// folder is writable.

import { useEffect, useState } from 'preact/hooks'
import { textFile, writeText } from '../api/route'
import type { Entry } from '../api/types'
import { formatSize } from '../files/format'
import { useApp, useKeys } from '../ui/app'
import { Button, Message, Spinner, errorText } from '../ui/components'
import { ConfirmDialog } from '../ui/Dialog'
import { ViewerFrame } from '../ui/viewer-frame'

export const MAX_EDIT = 2 * 1024 * 1024
/** Bigger files are not loaded into the page. */
export const MAX_VIEW = 8 * 1024 * 1024

export function TextViewer(props: { entry: Entry; onClose: () => void }) {
  const app = useApp()
  const e = props.entry
  const [text, setText] = useState<string | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const tooBig = e.size > MAX_VIEW
  const canEdit = app.canWrite(e.path) && e.size <= MAX_EDIT
  const editing = draft !== null
  const dirty = editing && draft !== text

  useEffect(() => {
    if (tooBig) return
    let live = true
    textFile(e.path).then((t) => { if (live) setText(t) }, (err) => { if (live) setError(errorText(err)) })
    return () => { live = false }
  }, [e.path])

  const close = () => (dirty ? setConfirm(true) : props.onClose())
  useKeys((a) => {
    if (a !== 'back' || confirm) return false
    close()
    return true
  }, true)

  const save = () => {
    if (draft === null) return
    setSaving(true)
    writeText(e.path, draft).then(() => {
      setText(draft)
      setDraft(null)
      setSaving(false)
      app.toast('Saved')
      app.changed()
    }, (err) => { setSaving(false); app.toast(errorText(err)) })
  }

  return (
    <ViewerFrame class="viewer-text">
      <div class="viewer-bar viewer-bar-solid">
        <Button class="btn-icon btn-ghost" icon="chevron-left" label="Close" first onClick={close} />
        <div class="viewer-title">
          <div class="viewer-name no-liga">{e.name}</div>
          <div class="viewer-sub tnum">{formatSize(e.size)}{editing ? ' · editing' : ''}</div>
        </div>
        {editing ? <Button class="btn-sm" onClick={() => (dirty ? setConfirm(true) : setDraft(null))}>Cancel</Button> : null}
        {editing ? <Button primary class="btn-sm" disabled={!dirty || saving} onClick={save}>Save</Button> : null}
        {!editing && canEdit && text !== null ? <Button class="btn-sm" icon="edit" onClick={() => setDraft(text)}>Edit</Button> : null}
      </div>
      <div class="viewer-text-body" data-vscroll="">
        {tooBig ? <Message icon="page" title="Too large to show" text={'This file is ' + formatSize(e.size) + '. Download it to read it.'} />
          : error ? <Message error text={error} />
          : text === null ? <Spinner />
          : editing ? (
            <textarea class="text-edit no-liga" value={draft || ''} spellcheck={false} autoCapitalize="off" onInput={(ev) => setDraft((ev.currentTarget as HTMLTextAreaElement).value)} />
          ) : <pre class="text-pre no-liga">{text}</pre>}
      </div>
      {confirm ? (
        <ConfirmDialog title="Discard changes?" text="The edits to this file are not saved." confirm="Discard" danger
          onConfirm={() => { setConfirm(false); setDraft(null); props.onClose() }} onCancel={() => setConfirm(false)} />
      ) : null}
    </ViewerFrame>
  )
}
