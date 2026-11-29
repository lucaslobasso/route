// Settings > Trash: what was deleted in the last 30 days, with restore and delete forever.

import { useState } from 'preact/hooks'
import { purge, restore, trash } from '../../api/route'
import type { TrashItem } from '../../api/types'
import { withConflicts } from '../../files/conflict'
import { formatSize, plural } from '../../files/format'
import { daysLeft } from '../../files/trash'
import { useApp } from '../app'
import { Button, Loader, Message, errorText, useAsync } from '../components'
import { ConfirmDialog } from '../Dialog'
import { FileThumb } from '../file-views'
import { useConflictAsk } from '../file-sheets'

type Pending = { kind: 'forever'; item: TrashItem } | { kind: 'empty' } | null

/** The trash endpoints: the normal ones, or the hidden page's /api/hidden/trash*. */
export interface TrashApi {
  list: () => Promise<TrashItem[]>
  restore: typeof restore
  purge: typeof purge
}

const NORMAL: TrashApi = { list: trash, restore, purge }

export function TrashSection(props: { api?: TrashApi }) {
  const app = useApp()
  const api = props.api || NORMAL
  const list = useAsync(() => api.list(), [app.rev])
  const [pending, setPending] = useState<Pending>(null)
  const [ask, conflictNode] = useConflictAsk()
  const fail = (e: unknown) => app.toast(errorText(e))

  const doRestore = (item: TrashItem) => {
    withConflicts((c) => api.restore([item.id], c), ask).then((r) => {
      if (r === null) return
      app.toast('Restored ' + item.name)
      app.changed()
      list.reload()
    }, fail)
  }
  const doPurge = () => {
    const p = pending
    setPending(null)
    if (!p) return
    api.purge(p.kind === 'forever' ? [p.item.id] : undefined).then(() => { list.reload(); app.toast(p.kind === 'empty' ? 'Trash emptied' : 'Deleted for good') }, fail)
  }
  return (
    <div>
      <Loader state={list}>
        {(items: TrashItem[]) => items.length === 0 ? (
          <Message icon="trash" title="Trash is empty" text="Deleted files wait here for 30 days." />
        ) : (
          <div>
            <div class="toolbar">
              <span class="hint trash-count">{plural(items.length, 'item')}</span>
              <Button class="btn-danger" icon="trash" onClick={() => setPending({ kind: 'empty' })}>Empty trash</Button>
            </div>
            {items.map((it) => (
              <div key={it.id} class="frow trash-row">
                <FileThumb entry={{ name: it.name, path: it.originalPath, dir: it.dir, size: it.size, mtime: it.deletedAt, kind: 'other', ext: '' }} />
                <div class="frow-main">
                  <div class="frow-name no-liga">{it.name}</div>
                  <div class="frow-sub no-liga">{it.originalPath} · {it.dir ? 'folder' : formatSize(it.size)} · {daysLeft(it.deletedAt)} days left</div>
                </div>
                <Button class="btn-icon btn-ghost" icon="undo" label="Restore" onClick={() => doRestore(it)} />
                <Button class="btn-icon btn-ghost" icon="trash" label="Delete forever" onClick={() => setPending({ kind: 'forever', item: it })} />
              </div>
            ))}
          </div>
        )}
      </Loader>
      {pending ? (
        <ConfirmDialog
          title={pending.kind === 'empty' ? 'Empty the trash?' : 'Delete forever?'}
          text={pending.kind === 'empty' ? 'Everything in the trash is deleted for good.' : pending.item.name + ' is deleted for good.'}
          confirm={pending.kind === 'empty' ? 'Empty trash' : 'Delete forever'}
          danger
          onConfirm={doPurge}
          onCancel={() => setPending(null)}
        />
      ) : null}
      {conflictNode}
    </div>
  )
}
