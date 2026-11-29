// Sheets and dialogs of the Files tab: text prompt (new folder, rename), the conflict prompt,
// the folder picker for Move / Copy, the sort sheet and the New sheet.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { ls, mkdir } from '../api/route'
import { CHOICE_LABEL, conflictSummary } from '../files/conflict'
import type { ConflictChoice } from '../files/conflict'
import { baseName, crumbs, invalidTarget, join, nameProblem, parentPath } from '../files/paths'
import { SORT_KEYS, SORT_LABEL } from '../files/sort'
import type { FolderPrefs } from '../files/sort'
import { useApp, useKeys } from './app'
import { Button, Icon, Message, Row, Sheet, Spinner, TextField, Toggle, errorText, sheetOpened, useAsync } from './components'
import { ensureFocus, focusEl, focused, popScope, pushScope } from './focus'

/** A centred dialog: confines d-pad focus, Back cancels. */
export function DialogShell(props: { title: string; danger?: boolean; onCancel: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null)
  const prev = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    prev.current = focused()
    pushScope(el)
    sheetOpened(1)
    if (document.documentElement.classList.contains('keys')) ensureFocus()
    return () => {
      sheetOpened(-1)
      popScope(el)
      if (prev.current) focusEl(prev.current)
    }
  }, [])
  useKeys((a) => {
    if (a !== 'back') return false
    props.onCancel()
    return true
  }, true)
  return (
    <div class="sheet-layer">
      <div class="sheet-backdrop dialog-backdrop" onClick={props.onCancel} />
      <div class={'dialog' + (props.danger ? ' dialog-danger' : '')} ref={ref} role="dialog" aria-modal="true" aria-label={props.title}>
        <h2 class="dialog-title">{props.title}</h2>
        {props.children}
      </div>
    </div>
  )
}

/** One line of text: new folder name, new file name. */
export function TextPrompt(props: {
  title: string
  initial?: string
  confirm: string
  placeholder?: string
  /** An error message for the current value, or null. */
  validate?: (v: string) => string | null
  onSubmit: (v: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(props.initial || '')
  const err = props.validate ? props.validate(value) : null
  const submit = () => {
    if (!value.trim() || err) return
    props.onSubmit(value.trim())
  }
  return (
    <DialogShell title={props.title} onCancel={props.onCancel}>
      <div class="prompt-field">
        <TextField class="no-liga" value={value} onInput={setValue} onSubmit={submit} placeholder={props.placeholder} first autoFocus />
        {err ? <div class="field-hint field-hint-error">{err}</div> : null}
      </div>
      <div class="dialog-actions">
        <Button onClick={props.onCancel}>Cancel</Button>
        <Button primary disabled={!value.trim() || !!err} onClick={submit}>{props.confirm}</Button>
      </div>
    </DialogShell>
  )
}

export function ConflictDialog(props: { names: string[]; onChoose: (c: ConflictChoice) => void }) {
  const n = props.names.length
  return (
    <DialogShell title={n === 1 ? 'Already exists' : n + ' items already exist'} onCancel={() => props.onChoose('cancel')}>
      <p class="dialog-text no-liga">{conflictSummary(props.names) || 'Some names are taken.'} in the destination folder.</p>
      <div class="dialog-actions">
        <Button first onClick={() => props.onChoose('cancel')}>{CHOICE_LABEL.cancel}</Button>
        <Button onClick={() => props.onChoose('skip')}>{CHOICE_LABEL.skip}</Button>
        <Button primary onClick={() => props.onChoose('rename')}>{CHOICE_LABEL.rename}</Button>
        <Button class="btn-danger" onClick={() => props.onChoose('overwrite')}>{CHOICE_LABEL.overwrite}</Button>
      </div>
    </DialogShell>
  )
}

/** `ask(names)` opens the conflict dialog and resolves with the choice; render `node` somewhere in the screen. */
export function useConflictAsk(): [(names: string[]) => Promise<ConflictChoice>, ComponentChildren] {
  const [pending, setPending] = useState<{ names: string[]; resolve: (c: ConflictChoice) => void } | null>(null)
  const ask = (names: string[]) => new Promise<ConflictChoice>((resolve) => setPending({ names, resolve }))
  const node = pending ? (
    <ConflictDialog names={pending.names} onChoose={(c) => { pending.resolve(c); setPending(null) }} />
  ) : null
  return [ask, node]
}

// ---- folder picker (Move / Copy) -------------------------------------------------------

export function FolderPicker(props: {
  op: 'move' | 'copy'
  paths: string[]
  start: string
  onPick: (to: string) => void
  onClose: () => void
}) {
  const app = useApp()
  const [dir, setDir] = useState(props.start)
  const [rev, setRev] = useState(0)
  const [naming, setNaming] = useState(false)
  const folders = useAsync(async () => {
    if (dir === '/') return (app.pickRoots || app.roots).filter((r) => r.writable).map((r) => ({ name: r.name, path: '/' + r.name }))
    const l = await ls(dir, { sort: 'name', order: 'asc' })
    return l.entries.filter((e) => e.dir && props.paths.indexOf(e.path) < 0).map((e) => ({ name: e.name, path: e.path }))
  }, [dir, rev])
  const problem = invalidTarget(props.paths, dir, props.op)
  const verb = props.op === 'move' ? 'Move' : 'Copy'
  const n = props.paths.length
  const create = (name: string) => {
    setNaming(false)
    mkdir(join(dir, name)).then(() => setRev((x) => x + 1), (e) => app.toast(errorText(e)))
  }
  const cr = crumbs(dir)
  return (
    <Sheet title={verb + ' ' + (n === 1 ? baseName(props.paths[0]) : n + ' items') + ' to'} sub={dir === '/' ? 'Choose a folder' : dir} onClose={props.onClose}>
      <div class="picker-bar">
        <Button primary first disabled={!!problem} onClick={() => props.onPick(dir)}>{verb + ' here'}</Button>
        {dir !== '/' ? <Button icon="plus" onClick={() => setNaming(true)}>New folder</Button> : null}
      </div>
      {problem && dir !== '/' ? <div class="field-hint picker-hint">{problem}</div> : null}
      {dir !== '/' ? (
        <Row icon="arrow-up" label="Up" sub={cr.length > 2 ? parentPath(dir) : 'All folders'} subClass="no-liga" onClick={() => setDir(parentPath(dir))} />
      ) : null}
      {folders.loading && !folders.data ? <Spinner /> : null}
      {folders.error && !folders.data ? <Message error text={errorText(folders.error)} onRetry={folders.reload} /> : null}
      {folders.data && folders.data.length === 0 ? <div class="picker-empty">No folders here.</div> : null}
      {(folders.data || []).map((f) => (
        <Row key={f.path} icon="folder" label={<span class="no-liga">{f.name}</span>} end={<Icon name="chevron-right" />} onClick={() => setDir(f.path)} />
      ))}
      {naming ? (
        <TextPrompt title="New folder" confirm="Create" placeholder="Folder name" validate={nameProblem} onSubmit={create} onCancel={() => setNaming(false)} />
      ) : null}
    </Sheet>
  )
}

// ---- sort and view options -------------------------------------------------------------

export function SortSheet(props: { prefs: FolderPrefs; onChange: (p: FolderPrefs) => void; onPick: (key: FolderPrefs['sort']) => void; onClose: () => void }) {
  const p = props.prefs
  return (
    <Sheet title="Sort" sub="Remembered for this folder" onClose={props.onClose}>
      {SORT_KEYS.map((k, i) => (
        <Row key={k} first={i === 0} label={SORT_LABEL[k]} current={p.sort === k}
          end={p.sort === k ? <Icon name={p.order === 'asc' ? 'arrow-up' : 'arrow-down'} /> : ''}
          onClick={() => props.onPick(k)} />
      ))}
      <Row label="Show hidden files" sub="Names starting with a dot" end={<Toggle on={p.hidden} />} onClick={() => props.onChange({ ...p, hidden: !p.hidden })} />
    </Sheet>
  )
}

// ---- New --------------------------------------------------------------------------------

export function NewSheet(props: { onFolder: () => void; onFiles: () => void; onDir: () => void; onClose: () => void }) {
  return (
    <Sheet title="New" onClose={props.onClose}>
      <Row first icon="folder" label="New folder" onClick={props.onFolder} />
      <Row icon="upload" label="Upload files" sub="Pick one or more files" onClick={props.onFiles} />
      <Row icon="upload" label="Upload folder" sub="Keeps the folder structure" onClick={props.onDir} />
    </Sheet>
  )
}
