// Search: recursive name search in this folder, this root, or everywhere.

import { useEffect, useRef, useState } from 'preact/hooks'
import { search } from '../../api/route'
import type { Entry } from '../../api/types'
import { formatDate, formatSize, plural } from '../../files/format'
import { baseName, parentPath, rootOf } from '../../files/paths'
import { useApp, useFilesNav } from '../app'
import { Button, Chip, Header, Message, Spinner, TextField, errorText } from '../components'
import { FileThumb } from '../file-views'
import { usePullRefresh } from '../transit/src/use-pull-refresh'

type Scope = 'folder' | 'root' | 'all'

export const SEARCH_DEBOUNCE_MS = 300

export function SearchScreen(props: { active: boolean }) {
  const app = useApp()
  const snap = useFilesNav(app.files)
  const here = snap.path
  const [q, setQ] = useState('')
  const [scope, setScope] = useState<Scope>('root')
  const [res, setRes] = useState<{ entries: Entry[]; truncated: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const gen = useRef(0)

  // "This folder" only means something below the roots list.
  const folderOk = here !== '/'
  const eff: Scope = scope === 'folder' && !folderOk ? 'root' : scope
  const base = eff === 'all' ? '/' : eff === 'root' ? (here === '/' ? '/' : rootOf(here)) : here

  useEffect(() => {
    const term = q.trim()
    if (!term) {
      gen.current++
      setRes(null)
      setBusy(false)
      setError(null)
      return
    }
    setBusy(true)
    const g = ++gen.current
    const t = window.setTimeout(() => {
      search(base, term).then(
        (r) => { if (g === gen.current) { setRes(r); setBusy(false); setError(null) } },
        (e) => { if (g === gen.current) { setError(errorText(e)); setBusy(false) } },
      )
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [q, base, app.rev])

  // Pull to refresh: run the current search again (no debounce, spinner stays until it settles).
  const page = useRef<HTMLDivElement>(null)
  usePullRefresh(page, () => {
    const term = q.trim()
    if (!term) return undefined
    const g = ++gen.current
    return search(base, term).then(
      (r) => { if (g === gen.current) { setRes(r); setBusy(false); setError(null) } },
      (e) => { if (g === gen.current) { setError(errorText(e)); setBusy(false) } },
    )
  }, { enabled: props.active })

  const scopeLabel = (s: Scope) => s === 'folder' ? 'This folder' : s === 'root' ? (here === '/' ? 'All folders' : rootOf(here).slice(1)) : 'Everywhere'
  const scopes: Scope[] = folderOk ? ['folder', 'root', 'all'] : ['root', 'all']

  return (
    <div class="tab-screen">
      <Header title="Search" subtitle={base === '/' ? 'Everywhere' : base} />
      <div class="toolbar toolbar-search">
        <TextField value={q} onInput={setQ} placeholder="Search file names" type="search" icon="search" first />
      </div>
      <div class="chip-row" data-hscroll="">
        {scopes.map((s) => (
          <Chip key={s} current={eff === s} onClick={() => setScope(s)}>{scopeLabel(s)}</Chip>
        ))}
      </div>
      <div class="page" data-vscroll="" ref={page}>
        {!q.trim() ? (
          <Message icon="search" title="Find a file" text="Type part of a name. Search looks through folders below the place you pick above." />
        ) : error ? (
          <Message error text={error} />
        ) : !res ? <Spinner /> : res.entries.length === 0 ? (
          busy ? <Spinner /> : <Message icon="search" title="No matches" text={'Nothing called "' + q.trim() + '" in ' + (base === '/' ? 'any folder' : baseName(base)) + '.'} />
        ) : (
          <>
            <div class="files-count">{plural(res.entries.length, 'match', 'matches')}{res.truncated ? ' (first ones shown)' : ''}</div>
            {res.entries.map((e) => (
              <div key={e.path} class="frow" data-f="" tabIndex={-1} role="button" onClick={() => app.openEntry(e)}>
                <FileThumb entry={e} />
                <div class="frow-main">
                  <div class="frow-name no-liga">{e.name}</div>
                  <div class="frow-sub no-liga">{parentPath(e.path)}{e.dir ? '' : ' · ' + formatSize(e.size)} · {formatDate(e.mtime)}</div>
                </div>
                {e.dir ? null : <Button class="btn-icon btn-ghost btn-sm" icon="folder" label="Open folder" onClick={() => app.openFolder(parentPath(e.path))} />}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}
