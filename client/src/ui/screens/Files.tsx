// Files: roots at "/", then folders. Breadcrumb, list / grid, sort, multi-select with an action
// bar (Download, Move, Copy, Rename, Delete, Info), New (folder, upload), drag and drop, and
// pull to refresh. On the TV it only browses.

import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks'
import { copy, hiddenRestore, hiddenTrash, ls, mkdir, move, remove, rename, restore, trash } from '../../api/route'
import type { Entry } from '../../api/types'
import { withConflicts } from '../../files/conflict'
import { plural } from '../../files/format'
import { baseName, join, nameProblem, parentPath } from '../../files/paths'
import { allSelected, NO_SELECTION, selectionReducer } from '../../files/selection'
import { pickSort } from '../../files/sort'
import type { FolderPrefs } from '../../files/sort'
import { matchTrash } from '../../files/trash'
import { isTizen } from '../../platform'
import { loadFolderPrefs, saveFolderPrefs } from '../../store'
import { uploads } from '../../uploads'
import { useApp, useFilesNav, useKeys } from '../app'
import { Button, Message, Spinner, errorText } from '../components'
import { collectDropped, fromInput } from '../dropped'
import { downloadEntries } from '../download'
import { Breadcrumb, EntryList, FileCard, FileRow, RootCards } from '../file-views'
import type { ItemProps } from '../file-views'
import { FolderPicker, NewSheet, SortSheet, TextPrompt, useConflictAsk } from '../file-sheets'
import { Icon } from '../components'

type Sheetname = null | 'sort' | 'new' | 'move' | 'copy' | 'rename' | 'folder' | 'delete'

interface Loaded {
  path: string
  entries: Entry[] | null
  error: string | null
}

export function FilesScreen(props: { active: boolean }) {
  const app = useApp()
  const snap = useFilesNav(app.files)
  const path = snap.path
  const readOnlyTv = isTizen
  const writable = app.canWrite(path)

  // ---- per-folder prefs (view, sort, hidden), remembered ----
  const [prefsRev, setPrefsRev] = useState(0)
  const prefs = useMemo(() => loadFolderPrefs(path, app.view), [path, app.view, prefsRev])
  const setPrefs = (p: FolderPrefs) => {
    saveFolderPrefs(path, p)
    setPrefsRev((n) => n + 1)
  }

  // ---- the listing ----
  const [data, setData] = useState<Loaded>({ path, entries: null, error: null })
  const [refreshing, setRefreshing] = useState(false)
  const gen = useRef(0)
  const load = () => {
    if (path === '/') {
      setData({ path, entries: [], error: null })
      return Promise.resolve()
    }
    const g = ++gen.current
    return ls(path, { sort: prefs.sort, order: prefs.order, hidden: prefs.hidden }).then(
      (l) => { if (g === gen.current) setData({ path, entries: l.entries, error: null }) },
      (e) => { if (g === gen.current) setData((d) => ({ path, entries: d.path === path ? d.entries : null, error: errorText(e) })) },
    )
  }
  useEffect(() => {
    setData((d) => (d.path === path ? d : { path, entries: null, error: null }))
    load()
  }, [path, prefs.sort, prefs.order, prefs.hidden, app.rev])
  const entries = data.path === path ? data.entries : null
  const loadedFor = data.path === path && data.entries !== null

  // ---- scroll memory per folder ----
  const scroller = useRef<HTMLDivElement>(null)
  const mem = useRef<{ [path: string]: number }>({})
  const loadedPath = useRef('')
  useLayoutEffect(() => {
    loadedPath.current = ''
    if (!loadedFor || !scroller.current) return
    scroller.current.scrollTop = mem.current[path] || 0
    loadedPath.current = path
  }, [path, loadedFor])
  const onScroll = () => {
    if (scroller.current && loadedPath.current === path) mem.current[path] = scroller.current.scrollTop
  }

  // ---- selection ----
  const [sel, dispatch] = useReducer(selectionReducer, NO_SELECTION)
  useEffect(() => { dispatch({ type: 'exit' }) }, [path])
  useEffect(() => { if (entries) dispatch({ type: 'prune', paths: entries.map((e) => e.path) }) }, [entries])
  const checks = !readOnlyTv
  const list = entries || []
  const selected = list.filter((e) => sel.paths.indexOf(e.path) >= 0)
  const canEdit = writable && !readOnlyTv

  useKeys((a) => {
    if (a === 'back' && sel.on) {
      dispatch({ type: 'exit' })
      return true
    }
    if (a === 'playpause' && !readOnlyTv) {
      const f = document.activeElement as HTMLElement | null
      const row = f && f.closest ? (f.closest('[data-path]') as HTMLElement | null) : null
      if (row && row.getAttribute('data-path')) {
        dispatch({ type: 'toggle', path: row.getAttribute('data-path') as string })
        return true
      }
    }
    return false
  }, props.active)

  // ---- sheets and dialogs ----
  const [sheet, setSheet] = useState<Sheetname>(null)
  const [askConflict, conflictNode] = useConflictAsk()
  const fileInput = useRef<HTMLInputElement>(null)
  const dirInput = useRef<HTMLInputElement>(null)

  // ---- opening things ----
  const openEntry = (e: Entry) => app.openEntry(e, list)
  const onMenu = (e: Entry) => {
    if (readOnlyTv) {
      app.showInfo([e])
      return
    }
    dispatch({ type: 'enter', path: e.path })
  }
  const onToggle = (e: Entry) => dispatch({ type: 'toggle', path: e.path })

  // ---- actions ----
  const fail = (e: unknown) => app.toast(errorText(e))
  const doMoveCopy = (op: 'move' | 'copy', to: string) => {
    const paths = sel.paths
    setSheet(null)
    const run = op === 'move' ? move : copy
    withConflicts((c) => run(paths, to, c), askConflict).then((r) => {
      if (r === null) return
      const done = r.done.length
      const skipped = r.skipped.length
      app.toast((op === 'move' ? 'Moved ' : 'Copied ') + plural(done, 'item') + (skipped ? ', skipped ' + skipped : '') + ' to ' + (baseName(to) || to))
      dispatch({ type: 'exit' })
      app.changed()
    }, fail)
  }
  const doDelete = () => {
    const paths = sel.paths
    setSheet(null)
    remove(paths).then(() => {
      dispatch({ type: 'exit' })
      app.changed()
      app.toast('Moved ' + plural(paths.length, 'item') + ' to trash', {
        label: 'Undo',
        onClick: () => {
          // The Hidden page's deletes land in the hidden trash.
          const list = app.hidden ? hiddenTrash : trash
          const back = app.hidden ? hiddenRestore : restore
          list().then((items) => {
            const ids = matchTrash(items, paths).map((t) => t.id)
            if (!ids.length) return
            return withConflicts((c) => back(ids, c), askConflict).then((r) => { if (r !== null) app.toast('Restored'); app.changed() })
          }).then(undefined, fail)
        },
      })
    }, fail)
  }
  const doRename = (name: string) => {
    const e = selected[0]
    setSheet(null)
    if (!e || name === e.name) return
    rename(e.path, name).then(() => { dispatch({ type: 'exit' }); app.changed() }, (err) => fail(err))
  }
  const doNewFolder = (name: string) => {
    setSheet(null)
    mkdir(join(path, name)).then(() => app.changed(), fail)
  }
  const startUpload = (picked: ReturnType<typeof fromInput>) => {
    if (!picked.length) return
    uploads.add(path, picked)
    app.toast('Uploading ' + plural(picked.length, 'file'))
  }

  // Finished uploads refresh the list they landed in (once things settle).
  useEffect(() => {
    let t = 0
    const off = uploads.onFinished(() => {
      window.clearTimeout(t)
      t = window.setTimeout(() => app.changed(), 700)
    })
    return () => { off(); window.clearTimeout(t) }
  }, [])

  // ---- drag and drop (desktop / Windows) ----
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const dnd = canEdit ? {
    onDragEnter: (e: DragEvent) => { e.preventDefault(); dragDepth.current++; setDragging(true) },
    onDragOver: (e: DragEvent) => { e.preventDefault() },
    onDragLeave: () => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false) },
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      if (e.dataTransfer) collectDropped(e.dataTransfer).then(startUpload)
    },
  } : {}

  // ---- pull to refresh (touch) ----
  const [pull, setPull] = useState(0)
  useEffect(() => {
    const el = scroller.current
    if (!el || readOnlyTv) return
    let startY = 0
    let tracking = false
    let dist = 0
    const onStart = (e: TouchEvent) => {
      tracking = el.scrollTop <= 0 && e.touches.length === 1
      startY = e.touches[0].clientY
      dist = 0
    }
    const onMove = (e: TouchEvent) => {
      if (!tracking) return
      const dy = e.touches[0].clientY - startY
      if (dy <= 0 || el.scrollTop > 0) {
        if (dist) { dist = 0; setPull(0) }
        return
      }
      dist = Math.min(88, dy * 0.5)
      setPull(dist)
    }
    const onEnd = () => {
      if (!tracking) return
      tracking = false
      const fire = dist >= 56
      dist = 0
      setPull(0)
      if (fire) {
        setRefreshing(true)
        load().then(() => setRefreshing(false), () => setRefreshing(false))
      }
    }
    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: true })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
    }
  }, [path, prefs.sort, prefs.order, prefs.hidden])

  // ---- render ----
  const itemProps = (e: Entry, i: number): ItemProps => ({
    entry: e,
    selected: sel.paths.indexOf(e.path) >= 0,
    checks,
    selecting: sel.on,
    onOpen: openEntry,
    onToggle,
    onMenu,
    first: i === 0,
    thumbSize: app.view.thumbSize === 'large' ? 512 : 256,
  })
  const render = (e: Entry, i: number) => (prefs.view === 'grid'
    ? <FileCard key={e.path} {...itemProps(e, i)} />
    : <FileRow key={e.path} {...itemProps(e, i)} />)

  const atRoots = path === '/'
  const selecting = sel.on && !readOnlyTv
  useEffect(() => {
    document.documentElement.classList.toggle('selecting', selecting)
    return () => document.documentElement.classList.remove('selecting')
  }, [selecting])

  return (
    <div class={'tab-screen files' + (selecting ? ' is-selecting' : '')} {...dnd}>
      <header class="files-head">
        {selecting ? (
          <div class="sel-head">
            <Button class="btn-icon btn-ghost" icon="close" label="Cancel selection" onClick={() => dispatch({ type: 'exit' })} />
            <div class="sel-count">{sel.paths.length} selected</div>
            <Button class="btn-sm" icon="check-all" onClick={() => dispatch(allSelected(sel, list.map((e) => e.path)) ? { type: 'none' } : { type: 'all', paths: list.map((e) => e.path) })}>
              {allSelected(sel, list.map((e) => e.path)) ? 'Select none' : 'Select all'}
            </Button>
          </div>
        ) : (
          <>
            <div class="crumb-row">
              {snap.canBack ? <Button class="btn-icon btn-ghost crumb-back" icon="chevron-left" label="Back" onClick={() => app.files.back()} /> : null}
              <Breadcrumb path={path} onGo={(p) => app.files.go(p)} rootLabel={app.hidden ? 'Hidden' : undefined} />
            </div>
            {atRoots ? null : (
              <div class="files-tools">
                <Button class="btn-icon btn-ghost" icon={prefs.view === 'grid' ? 'list-view' : 'grid'} label={prefs.view === 'grid' ? 'List view' : 'Grid view'}
                  onClick={() => setPrefs({ ...prefs, view: prefs.view === 'grid' ? 'list' : 'grid' })} />
                <Button class="btn-sm" icon="sort" onClick={() => setSheet('sort')}>
                  <span class="tools-sort">{pickLabel(prefs)}</span>
                </Button>
                {prefs.hidden ? <span class="badge badge-scrim">Hidden shown</span> : null}
                <div class="tools-fill" />
                {app.hidden ? null : <Button class="btn-icon btn-ghost" icon="search" label="Search" onClick={() => app.nav.tab('search')} />}
                {canEdit ? <Button class="new-btn" primary icon="plus" onClick={() => setSheet('new')}>New</Button> : null}
              </div>
            )}
          </>
        )}
      </header>

      <div class="page files-page" data-vscroll="" ref={scroller} onScroll={onScroll}>
        <div class={'ptr' + (refreshing ? ' is-busy' : '')} style={{ height: refreshing ? '4rem' : pull + 'px' }} aria-hidden="true">
          {pull > 0 || refreshing ? <Icon name="refresh" class={refreshing ? 'ptr-spin' : ''} /> : null}
        </div>
        {atRoots ? (
          app.roots.length
            ? <RootCards roots={app.roots} onOpen={(r) => app.files.go('/' + r.name)} />
            : app.rootsReady ? <Message icon="folder" title="No folders" text={app.hidden ? 'The server has no hidden sources.' : 'The server has no roots configured.'} /> : <Spinner />
        ) : entries ? (
          entries.length ? (
            <>
              <div class="files-count">{plural(entries.length, 'item')}</div>
              <EntryList entries={entries} view={prefs.view} thumbSize={app.view.thumbSize} scroller={scroller} render={render} />
            </>
          ) : <Message icon="folder" title="Nothing here" text={prefs.hidden ? 'This folder is empty.' : 'This folder is empty (hidden files are not shown).'} />
        ) : data.error ? (
          <Message error text={data.error} onRetry={load} first />
        ) : <Spinner />}
        {entries && data.error ? <div class="files-err error-text">{data.error}</div> : null}
      </div>

      {canEdit && !selecting && !atRoots ? (
        <button type="button" class="fab" data-f="" tabIndex={-1} aria-label="New" onClick={() => setSheet('new')}><Icon name="plus" /></button>
      ) : null}

      {selecting ? (
        <div class="selbar" role="toolbar" aria-label="Actions">
          <SelButton icon="download" label="Download" onClick={() => downloadEntries(selected)} />
          {canEdit ? <SelButton icon="arrow-right" label="Move" onClick={() => setSheet('move')} /> : null}
          <SelButton icon="queue" label="Copy" onClick={() => setSheet('copy')} />
          {canEdit && selected.length === 1 ? <SelButton icon="edit" label="Rename" onClick={() => setSheet('rename')} /> : null}
          {canEdit ? <SelButton icon="trash" label="Delete" danger onClick={() => setSheet('delete')} /> : null}
          <SelButton icon="info" label="Info" onClick={() => app.showInfo(selected)} />
        </div>
      ) : null}

      {dragging ? <div class="drop-hint"><Icon name="upload" /><span>Drop to upload to {baseName(path)}</span></div> : null}

      <input ref={fileInput} type="file" multiple class="hidden-input" onChange={(e) => { startUpload(fromInput((e.currentTarget as HTMLInputElement).files)); (e.currentTarget as HTMLInputElement).value = '' }} />
      <input ref={dirInput} type="file" multiple class="hidden-input" {...{ webkitdirectory: '', directory: '' }}
        onChange={(e) => { startUpload(fromInput((e.currentTarget as HTMLInputElement).files)); (e.currentTarget as HTMLInputElement).value = '' }} />

      {sheet === 'sort' ? (
        <SortSheet prefs={prefs} onChange={setPrefs} onPick={(k) => setPrefs(pickSort(prefs, k))} onClose={() => setSheet(null)} />
      ) : null}
      {sheet === 'new' ? (
        <NewSheet
          onClose={() => setSheet(null)}
          onFolder={() => setSheet('folder')}
          onFiles={() => { if (fileInput.current) fileInput.current.click(); setSheet(null) }}
          onDir={() => { if (dirInput.current) dirInput.current.click(); setSheet(null) }}
        />
      ) : null}
      {sheet === 'folder' ? (
        <TextPrompt title="New folder" confirm="Create" placeholder="Folder name" validate={nameProblem} onSubmit={doNewFolder} onCancel={() => setSheet(null)} />
      ) : null}
      {sheet === 'rename' && selected[0] ? (
        <TextPrompt title="Rename" confirm="Rename" initial={selected[0].name} validate={nameProblem} onSubmit={doRename} onCancel={() => setSheet(null)} />
      ) : null}
      {sheet === 'move' || sheet === 'copy' ? (
        <FolderPicker op={sheet} paths={sel.paths} start={sheet === 'move' ? path : parentPath(path) === '/' ? path : path} onPick={(to) => doMoveCopy(sheet as 'move' | 'copy', to)} onClose={() => setSheet(null)} />
      ) : null}
      {sheet === 'delete' ? <DeleteDialog count={sel.paths.length} onConfirm={doDelete} onCancel={() => setSheet(null)} /> : null}
      {conflictNode}
    </div>
  )
}

function pickLabel(p: FolderPrefs): string {
  const names = { name: 'Name', date: 'Date', size: 'Size', type: 'Type' }
  return names[p.sort] + (p.order === 'asc' ? ' ↑' : ' ↓')
}

function SelButton(props: { icon: Parameters<typeof Icon>[0]['name']; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" class={'selbtn' + (props.danger ? ' is-danger' : '')} data-f="" tabIndex={-1} onClick={props.onClick}>
      <Icon name={props.icon} />
      <span>{props.label}</span>
    </button>
  )
}

import { ConfirmDialog } from '../Dialog'

function DeleteDialog(props: { count: number; onConfirm: () => void; onCancel: () => void }) {
  return (
    <ConfirmDialog
      title={'Delete ' + plural(props.count, 'item') + '?'}
      text="They go to the trash and stay there for 30 days. You can restore them from Settings, or right after with Undo."
      confirm="Move to trash"
      danger
      onConfirm={props.onConfirm}
      onCancel={props.onCancel}
    />
  )
}
