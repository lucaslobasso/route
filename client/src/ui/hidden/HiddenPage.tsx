// The Hidden page: the Files browser, viewers and players scoped to the hidden roots, on its own
// screen (not a nav tab) with its own navigator and app context. Everything it opens stays out of
// Recent / Continue / localStorage (hidden/privacy.ts); the API layer adds the hidden token while
// hidden/session.ts holds it. Leaving the page (Back at the top, a nav tab, the browser's back),
// the app going to the background or 5 idle minutes lock it again (session.ts -> app.tsx closes it).

import { useEffect, useState } from 'preact/hooks'
import { hiddenPurge, hiddenRestore, hiddenRoots, hiddenTrash, ls } from '../../api/route'
import type { Entry, Root } from '../../api/types'
import { audio } from '../../audio'
import type { FilesNavigator } from '../../files/files-nav'
import { siblingsOf, viewerKind } from '../../files/kinds'
import { parentPath } from '../../files/paths'
import { canWrite as canWriteIn } from '../../files/roots'
import { sortEntries } from '../../files/sort'
import { hiddenSession } from '../../hidden/session'
import { isTizen } from '../../platform'
import { loadFolderPrefs } from '../../store'
import { AppContext, ScreenFrame, useApp, useFilesNav, useKeys } from '../app'
import type { AppCtx } from '../app'
import { Button, Sheet } from '../components'
import { FileInfoSheet } from '../info-sheet'
import { FilesScreen } from '../screens/Files'
import { TrashSection } from '../screens/SettingsTrash'
import { ViewerHost } from '../viewer-host'

export function HiddenPage(props: { nav: FilesNavigator }) {
  const parent = useApp()
  const nav = props.nav
  const snap = useFilesNav(nav)
  const [roots, setRoots] = useState<Root[]>(() => hiddenSession.rootList())
  const [infoFor, setInfoFor] = useState<Entry[] | null>(null)
  const [trashOpen, setTrashOpen] = useState(false)

  const reloadRoots = () => { hiddenRoots().then(setRoots, () => undefined) }
  useEffect(reloadRoots, [parent.rev])

  // The browser's / Android's back button: one entry for the page, re-pushed while Back has a folder to go up to.
  useEffect(() => {
    if (isTizen) return
    let closing = false
    history.pushState({ rh: 1 }, '')
    const onPop = () => {
      if (nav.back()) history.pushState({ rh: 1 }, '')
      else {
        closing = true
        hiddenSession.leave()
      }
    }
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      if (!closing) history.back()
    }
  }, [nav])

  // Back: close the viewer, go up a folder, or leave (which locks).
  useKeys((a) => {
    if (a !== 'back') return false
    if (!nav.back()) hiddenSession.leave()
    return true
  }, true, true)

  const openEntry = (e: Entry, list?: Entry[]) => {
    if (e.dir) {
      nav.go(e.path)
      return
    }
    // No Recent entry: hidden files are never remembered on the device.
    const kind = viewerKind(e)
    if (kind === 'info') {
      setInfoFor([e])
      return
    }
    const show = (siblings: Entry[]) => {
      if (kind === 'audio') audio.play(e, siblings)
      else nav.openViewer({ entry: e, siblings })
    }
    if (list) {
      show(siblingsOf(e, list))
      return
    }
    const dir = parentPath(e.path)
    const prefs = loadFolderPrefs(dir, parent.view)
    ls(dir, prefs).then((l) => show(siblingsOf(e, sortEntries(l.entries, prefs.sort, prefs.order))), () => show([e]))
  }

  // Move / copy targets: the hidden roots and the normal ones.
  const all = roots.concat(parent.roots)
  const ctx: AppCtx = {
    ...parent,
    hidden: true,
    roots,
    rootsReady: true,
    reloadRoots,
    pickRoots: all,
    canWrite: (path) => !isTizen && canWriteIn(all, path),
    files: nav,
    nav: {
      tab: (t) => {
        hiddenSession.leave()
        parent.nav.tab(t)
      },
      back: () => { if (!nav.back()) hiddenSession.leave() },
    },
    openEntry,
    openFolder: (path) => nav.go(path),
    showInfo: setInfoFor,
  }

  return (
    <AppContext.Provider value={ctx}>
      <ScreenFrame active={!snap.viewer && !trashOpen && !infoFor} class="hidden-root">
        <div class="hidden-bar" role="toolbar" aria-label="Hidden files">
          <span class="hidden-bar-title">Hidden files</span>
          <div class="tools-fill" />
          {isTizen ? null : <Button class="btn-sm btn-ghost" icon="trash" onClick={() => setTrashOpen(true)}>Trash</Button>}
          <Button class="btn-sm" icon="lock" fk="hidden-lock" onClick={() => hiddenSession.lock()}>Lock</Button>
        </div>
        <FilesScreen active={!snap.viewer && !trashOpen && !infoFor} />
      </ScreenFrame>
      {snap.viewer ? <ViewerHost viewer={snap.viewer} /> : null}
      {infoFor ? <FileInfoSheet entries={infoFor} onClose={() => setInfoFor(null)} /> : null}
      {trashOpen ? (
        <Sheet title="Hidden trash" sub="Deleted hidden files, kept for 30 days" onClose={() => setTrashOpen(false)} wide>
          <TrashSection api={{ list: hiddenTrash, restore: hiddenRestore, purge: hiddenPurge }} />
        </Sheet>
      ) : null}
    </AppContext.Provider>
  )
}
