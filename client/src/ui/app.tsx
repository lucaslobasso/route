// App shell: the screen frame, the shell nav (transit-ui <Nav>: side rail on wide screens and the
// TV, bottom bar on phones), the viewers / audio player / upload panel layered over the tabs, and
// the single place where key presses arrive (d-pad navigation via focus.ts).

import { createContext } from 'preact'
import { useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { ls, setBase, setDeviceKey, roots as fetchRoots } from '../api/route'
import type { Entry, Root } from '../api/types'
import { audio } from '../audio'
import { openPlayLink, playPath } from '../files/deeplink'
import { FilesNavigator } from '../files/files-nav'
import type { HistoryPort, NavSnapshot } from '../files/files-nav'
import { viewerKind, siblingsOf } from '../files/kinds'
import { parentPath } from '../files/paths'
import { addRecent } from '../files/recent'
import { hiddenSession } from '../hidden/session'
import { lockMessage } from '../hidden/relock'
import { canWrite as canWriteIn } from '../files/roots'
import { sortEntries } from '../files/sort'
import { actionFor, exitApp, isTizen, registerRemoteKeys, webviewBridge } from '../platform'
import type { Action } from '../platform'
import { loadFolderPrefs, loadRecent, loadServer, loadViewSettings, saveRecent, saveServer, saveViewSettings } from '../store'
import type { ViewSettings } from '../store'
import { normalizeServer, originBase } from '../server'
import { MENU_EVENT, Toast } from './components'
import { currentScope, ensureFocus, focusEl, focused, focusFirst, isShown, move, popScope, pushScope } from './focus'
import { LongPress } from './longpress'
import { AuthGate } from './auth-gate'
import { MediaTokenHost } from './media-token'
import { currentDeviceKey } from '../device-key'
import { AudioSheet, MiniPlayer } from './audio-ui'
import { FileInfoSheet } from './info-sheet'
import { HiddenPage } from './hidden/HiddenPage'
import { UploadPanel } from './upload-ui'
import { ViewerHost } from './viewer-host'
import { Connect } from './screens/Connect'
import { FilesScreen } from './screens/Files'
import { RecentScreen } from './screens/Recent'
import { SearchScreen } from './screens/Search'
import { SettingsScreen } from './screens/Settings'
import { inShell, rememberMainFocus } from './transit/src/focus-shell'
import { configureRemoteLog } from './transit/src/shell/remote-log'
import { markReady, onDeepLink } from './transit/src/shell/shell'
import { WindowControls } from './transit/src/WindowControls'
import { Nav as ShellNav } from './transit/src/Nav'
import type { NavStatus } from './transit/src/Nav'
import { installKeysMode } from './transit/src/keys-mode'
import { TAB_ORDER, barOrder, navItems, startState } from './tabs'
import { UpdateHost } from './update'
import type { Tab } from './tabs'

export type { Tab }

export { VERSION } from '../version'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface AppCtx {
  /** Server base URL in use ('' = same origin). */
  server: string
  setServer(url: string | null): void
  roots: Root[]
  rootsReady: boolean
  reloadRoots(): void
  /** False for read-only roots, "/" and on the TV (which never writes). */
  canWrite(path: string): boolean
  view: ViewSettings
  setView(v: ViewSettings): void
  files: FilesNavigator
  tab: Tab
  nav: { tab(t: Tab): void; back(): void }
  toast(text: string, action?: ToastAction): void
  /** Bumped whenever something changed on the server (upload, move, trash restore...): lists reload. */
  rev: number
  changed(): void
  /** Opens a file in its viewer (or plays audio, or shows its info); folders open in Files. */
  openEntry(e: Entry, list?: Entry[]): void
  openFolder(path: string): void
  showInfo(entries: Entry[]): void
  /** Opens the Hidden page (after hidden/session.ts got a token). */
  openHidden(): void
  /** True inside the Hidden page's context. */
  hidden?: boolean
  /** Roots the move / copy picker offers at "/" (the Hidden page adds the normal roots to its own). */
  pickRoots?: Root[]
}

const Ctx = createContext<AppCtx | null>(null)
/** The Hidden page provides its own context (hidden/HiddenPage.tsx). */
export const AppContext = Ctx

export function useApp(): AppCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('No app context')
  return c
}

/** Re-renders when the Files navigation (folder, viewer) changes. */
export function useFilesNav(files: FilesNavigator): NavSnapshot {
  const [, setN] = useState(0)
  useEffect(() => files.subscribe(() => setN((n) => n + 1)), [files])
  return files.get()
}

// ---- keys ---------------------------------------------------------------------------

type KeyHandler = (action: Action, e: KeyboardEvent) => boolean
const keyHandlers: KeyHandler[] = []

/** Lets a screen see key presses before the default navigation. Return true to consume. */
export function useKeys(handler: KeyHandler, active: boolean, lowest = false): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    if (!active) return
    const h: KeyHandler = (a, e) => ref.current(a, e)
    if (lowest) keyHandlers.unshift(h)
    else keyHandlers.push(h)
    return () => {
      const i = keyHandlers.indexOf(h)
      if (i >= 0) keyHandlers.splice(i, 1)
    }
  }, [active])
}

function openMenuOf(el: HTMLElement): void {
  let ev: Event
  try {
    ev = new CustomEvent(MENU_EVENT, { bubbles: true })
  } catch (e) {
    ev = document.createEvent('Event')
    ev.initEvent(MENU_EVENT, true, true)
  }
  el.dispatchEvent(ev)
}

// Enter on an element with actions (`data-menu`): a short press clicks on release, holding it
// opens the actions. Until a key release has been seen, Enter clicks on press.
let pressTarget: HTMLElement | null = null
let enterUpSeen = false
const press = new LongPress(
  () => { if (pressTarget && focused() === pressTarget) pressTarget.click() },
  () => { if (pressTarget && focused() === pressTarget) openMenuOf(pressTarget) },
)

function onKeyDown(e: KeyboardEvent): void {
  const target = e.target as HTMLElement | null
  // Text fields keep their keys; a range slider takes the d-pad like any other control.
  if (target && ((target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range') ||
    target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
  const action = actionFor(e)
  if (!action) return
  document.documentElement.classList.add('keys')
  if (action !== 'enter') press.cancel()
  if (action === 'menu') {
    const el = focused()
    if (el && el.hasAttribute('data-menu')) {
      openMenuOf(el)
      e.preventDefault()
      return
    }
  }
  for (let i = keyHandlers.length - 1; i >= 0; i--) {
    if (keyHandlers[i](action, e)) {
      e.preventDefault()
      return
    }
  }
  if (action === 'left' || action === 'right' || action === 'up' || action === 'down') {
    move(action)
    e.preventDefault()
  } else if (action === 'enter') {
    const el = focused()
    e.preventDefault()
    if (el && enterUpSeen && el.hasAttribute('data-menu')) {
      if (!press.pending) pressTarget = el
      press.keyDown(e.repeat)
      return
    }
    if (el) el.click()
  } else if (action === 'back') {
    exitApp()
    e.preventDefault()
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (e.keyCode !== 13) return
  enterUpSeen = true
  if (press.pending) {
    press.keyUp()
    e.preventDefault()
  }
}

/** Long-press on touch (Chrome sends contextmenu) and right-click open an item's actions. */
function onContextMenu(e: MouseEvent): void {
  const t = e.target as HTMLElement | null
  const el = t && t.closest ? (t.closest('[data-menu]') as HTMLElement | null) : null
  const scope = currentScope()
  if (!el || !scope || !scope.contains(el)) return
  e.preventDefault()
  focusEl(el)
  openMenuOf(el)
}

// ---- screens ------------------------------------------------------------------------

/**
 * One layer of the screen stack. The root is a base focus scope (`data-f-base`): the shell nav
 * joins its d-pad candidates.
 */
export function ScreenFrame(props: { active: boolean; class?: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null)
  const last = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement
      const holder = t && t.closest ? (t.closest('[data-f]') as HTMLElement | null) : null
      if (holder) {
        last.current = holder
        rememberMainFocus(holder)
      }
    }
    el.addEventListener('focusin', onFocusIn)
    return () => el.removeEventListener('focusin', onFocusIn)
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!props.active || !el) return
    pushScope(el)
    // A tab switch made from the rail keeps focus on the rail.
    if (!inShell(document.activeElement as HTMLElement | null)) {
      if (!(last.current && el.contains(last.current) && focusEl(last.current))) {
        if (document.documentElement.classList.contains('keys')) ensureFocus()
      }
    }
    return () => {
      const f = focused()
      if (f && el.contains(f)) last.current = f
      popScope(el)
    }
  }, [props.active])
  return (
    <div ref={ref} data-f-base="" class={'screen ' + (props.class || '') + (props.active ? '' : ' screen-hidden')}>
      {props.children}
    </div>
  )
}

/**
 * The root screen. Every tab visited so far stays mounted, hidden with display:none (so its
 * items drop out of the d-pad candidates), keeping scroll positions and loaded data.
 */
function TabsRoot(props: { active: boolean; tab: Tab }) {
  const t = props.tab
  const [visited, setVisited] = useState<Tab[]>([t])
  const seen = visited.indexOf(t) >= 0 ? visited : visited.concat([t])
  useEffect(() => { if (seen !== visited) setVisited(seen) }, [t])
  const lastIn = useRef<{ [tab: string]: HTMLElement }>({})
  const panes = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = panes.current
    if (!box) return
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement
      const holder = el && el.closest ? (el.closest('[data-f]') as HTMLElement | null) : null
      const pane = el && el.closest ? (el.closest('.tab-pane') as HTMLElement | null) : null
      if (holder && pane) lastIn.current[pane.getAttribute('data-tab') || ''] = holder
    }
    box.addEventListener('focusin', onFocusIn)
    return () => box.removeEventListener('focusin', onFocusIn)
  }, [])
  useEffect(() => {
    if (!props.active) return
    const back = lastIn.current[t]
    const usable = !!back && back.isConnected && isShown(back)
    const f = focused()
    if (f && inShell(f)) {
      if (usable) rememberMainFocus(back)
      return
    }
    if (!document.documentElement.classList.contains('keys')) return
    if (!f || !isShown(f)) {
      if (!(usable && focusEl(back))) focusFirst()
    }
  }, [t, props.active])
  const on = (id: Tab) => props.active && t === id
  return (
    <ScreenFrame active={props.active} class="tabs-root">
      <div class="tab-panes" ref={panes}>
        {TAB_ORDER.filter((id) => seen.indexOf(id) >= 0).map((id) => (
          <div key={id} class={'tab-pane' + (id === t ? '' : ' tab-pane-hidden')} data-tab={id}>
            {id === 'files' ? <FilesScreen active={on(id)} />
              : id === 'recent' ? <RecentScreen active={on(id)} />
              : id === 'search' ? <SearchScreen active={on(id)} />
              : <SettingsScreen active={on(id)} />}
          </div>
        ))}
      </div>
    </ScreenFrame>
  )
}

function browserHistory(): HistoryPort | null {
  if (isTizen) return null
  return {
    push: (i) => history.pushState({ rn: i }, ''),
    replace: (i) => history.replaceState({ rn: i }, ''),
    back: () => history.back(),
    go: (d) => history.go(d),
  }
}

function Main(props: { server: string; setServer(url: string | null): void }) {
  const [start] = useState(() => startState(location.search))
  const [tab, setTab] = useState<Tab>(start.tab)
  const files = useMemo(() => new FilesNavigator(start.path || '/', browserHistory()), [])
  const snap = useFilesNav(files)
  const [view, setViewState] = useState(loadViewSettings)
  const [rootList, setRootList] = useState<Root[]>([])
  const [rootsReady, setRootsReady] = useState(false)
  const [rev, setRev] = useState(0)
  const [infoFor, setInfoFor] = useState<Entry[] | null>(null)
  // The Hidden page's own navigator while it is open (no browser history: hidden paths never reach it).
  const [hiddenNav, setHiddenNav] = useState<FilesNavigator | null>(null)
  const [hiddenViewer, setHiddenViewer] = useState(false)
  const [toastMsg, setToastMsg] = useState<{ text: string; n: number; action?: ToastAction } | null>(null)
  const toastTimer = useRef(0)

  const toast = (text: string, action?: ToastAction) => {
    window.clearTimeout(toastTimer.current)
    setToastMsg((t) => ({ text, action, n: t ? t.n + 1 : 1 }))
    toastTimer.current = window.setTimeout(() => setToastMsg(null), action ? 7000 : 3500)
  }
  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  // The session locked (leave, background, idle, server, Lock): close the page; Settings is where it was opened.
  useEffect(() => hiddenSession.subscribe(() => {
    const st = hiddenSession.get()
    if (st.unlocked) return
    setHiddenNav(null)
    setHiddenViewer(false)
    if (st.reason !== 'leave') setTab('settings')
    const msg = lockMessage(st.reason)
    if (msg) toast(msg)
  }), [])
  useEffect(() => {
    if (!hiddenNav) return
    const upd = () => setHiddenViewer(!!hiddenNav.get().viewer)
    upd()
    return hiddenNav.subscribe(upd)
  }, [hiddenNav])
  // Never leave a hidden session behind (hot reload, server switch).
  useEffect(() => () => { if (hiddenSession.get().unlocked) hiddenSession.leave() }, [])

  const reloadRoots = () => { fetchRoots().then((r) => { setRootList(r); setRootsReady(true) }, () => setRootsReady(true)) }
  useEffect(reloadRoots, [rev])

  // The browser's (and Android's) back button walks the Files stack.
  useEffect(() => {
    if (isTizen) return
    const onPop = (e: PopStateEvent) => {
      const st = e.state as { rn?: number } | null
      if (st && typeof st.rn === 'number') files.popTo(st.rn)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [files])

  const selectTab = (t: Tab) => {
    if (hiddenSession.get().unlocked) hiddenSession.leave()
    if (files.get().viewer) files.closeViewer()
    setTab(t)
  }

  const openFolder = (path: string) => {
    files.go(path)
    setTab('files')
  }

  const openEntry = (e: Entry, list?: Entry[]) => {
    if (e.dir) {
      openFolder(e.path)
      return
    }
    saveRecent(addRecent(loadRecent(), e, Date.now())) // store.ts drops hidden paths
    const kind = viewerKind(e)
    if (kind === 'info') {
      setInfoFor([e])
      return
    }
    const show = (siblings: Entry[]) => {
      if (kind === 'audio') audio.play(e, siblings)
      else files.openViewer({ entry: e, siblings })
    }
    if (list) {
      show(siblingsOf(e, list))
      return
    }
    // From Recent / Search: the folder's own listing gives the neighbours, in that folder's sort order.
    const dir = parentPath(e.path)
    const prefs = loadFolderPrefs(dir, view)
    ls(dir, prefs).then(
      (l) => show(siblingsOf(e, sortEntries(l.entries, prefs.sort, prefs.order))),
      () => show([e]),
    )
  }

  // Smart Hub Preview (TV home bar tiles): a tile click arrives as action_data, at a cold start (the shell holds it until
  // we subscribe) and while the app runs. Folder first so Back from the player lands there; the player resumes by itself.
  const playLink = useRef<(data: string) => void>(() => {})
  playLink.current = (data) => {
    const path = playPath(data)
    if (!path) return
    openPlayLink(path, {
      prepare: () => {
        if (hiddenSession.get().unlocked) hiddenSession.leave()
        if (files.get().viewer) files.closeViewer(true)
        setTab('files')
      },
      openFolder: (dir) => files.go(dir),
      list: (dir) => {
        const prefs = loadFolderPrefs(dir, view)
        return ls(dir, prefs).then((l) => sortEntries(l.entries, prefs.sort, prefs.order))
      },
      open: (e, list) => openEntry(e, list),
      notFound: () => toast('That file is no longer there'),
    })
  }
  useEffect(() => onDeepLink((data) => playLink.current(data)), [])

  // Back: close the viewer, go up a folder, or return from another tab to Files.
  useKeys((a) => {
    if (a !== 'back' || hiddenNav) return false // the Hidden page handles its own Back
    if (tab !== 'files') {
      setTab('files')
      return true
    }
    if (!files.back() && isTizen) exitApp()
    return true
  }, true, true)

  // ---- nav footer: the server state next to the clock ----
  const [netOnline, setNetOnline] = useState(() => navigator.onLine !== false)
  useEffect(() => {
    const on = () => setNetOnline(true)
    const off = () => setNetOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  const status: NavStatus = { online: netOnline, text: netOnline ? 'Server online' : 'Server offline' }

  const onTab = (id: string, info: { reselect: boolean }) => {
    if (hiddenNav) {
      selectTab(id as Tab) // leaving the Hidden page locks it
      return
    }
    if (!info.reselect) {
      selectTab(id as Tab)
      return
    }
    if (snap.viewer) {
      files.closeViewer()
      return
    }
    if (id === 'files' && snap.canBack) {
      files.go('/')
      return
    }
    const pane = document.querySelector('.tab-pane[data-tab="' + id + '"]')
    const lists = pane ? pane.querySelectorAll('[data-vscroll]') : []
    for (let i = 0; i < lists.length; i++) (lists[i] as HTMLElement).scrollTop = 0
  }

  const ctx: AppCtx = {
    server: props.server,
    setServer: props.setServer,
    roots: rootList,
    rootsReady,
    reloadRoots,
    canWrite: (path) => !isTizen && canWriteIn(rootList, path),
    view,
    setView: (v) => {
      saveViewSettings(v)
      setViewState(v)
    },
    files,
    tab,
    nav: { tab: selectTab, back: () => { if (!files.back()) setTab('files') } },
    toast,
    rev,
    changed: () => setRev((n) => n + 1),
    openEntry,
    openFolder,
    showInfo: setInfoFor,
    openHidden: () => {
      if (files.get().viewer) files.closeViewer()
      setHiddenNav(new FilesNavigator('/', null))
    },
  }
  const navTabs = navItems()
  const immersive = !!snap.viewer || (!!hiddenNav && hiddenViewer)
  const [audioOn, setAudioOn] = useState(audio.get().queue.length > 0)
  useEffect(() => audio.subscribe(() => setAudioOn(audio.get().queue.length > 0)), [])

  return (
    <Ctx.Provider value={ctx}>
      <div class={'app-shell' + (immersive ? ' nav-off' : '') + (audioOn && !immersive ? ' has-player' : '')}>
        <ShellNav
          brand={{ name: 'Route', glyph: 'brand-route' }}
          items={navTabs.items}
          footerItems={navTabs.foot}
          barOrder={barOrder(navTabs)}
          status={status}
          current={tab}
          onSelect={onTab}
          variant="glass"
        />
        <div class="app-stage">
          <TabsRoot active={!snap.viewer && !hiddenNav} tab={tab} />
          {hiddenNav ? <HiddenPage nav={hiddenNav} /> : null}
        </div>
        {audioOn && !immersive ? <MiniPlayer /> : null}
        <AudioSheet />
        {snap.viewer ? <ViewerHost viewer={snap.viewer} /> : null}
        {infoFor ? <FileInfoSheet entries={infoFor} onClose={() => setInfoFor(null)} /> : null}
        <UploadPanel />
        {toastMsg ? <Toast key={toastMsg.n} text={toastMsg.text} action={toastMsg.action} /> : null}
        <UpdateHost serverUrl={props.server} hold={immersive} />
      </div>
    </Ctx.Provider>
  )
}

// ---- connection gate ------------------------------------------------------------------

export function App() {
  const [server, setServerState] = useState<string | null>(() => {
    const saved = loadServer()
    return saved != null ? saved : originBase(location.protocol)
  })
  setBase(server || '')
  const deviceKey = currentDeviceKey()
  setDeviceKey(deviceKey)

  // TV diagnostics go to the Route server's log (transit-ui shell/remote-log.ts); off without a server.
  useEffect(() => {
    configureRemoteLog(server || (originBase(location.protocol) != null ? location.origin : null), '', isTizen ? 'Samsung TV' : 'Browser', isTizen)
  }, [server])

  useEffect(() => {
    registerRemoteKeys()
    // The TV boot loader counts a freshly installed UI as good once it got this far.
    markReady()
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('keyup', onKeyUp)
    document.addEventListener('contextmenu', onContextMenu)
    const uninstallKeysMode = installKeysMode()
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('contextmenu', onContextMenu)
      uninstallKeysMode()
    }
  }, [])

  const setServer = (url: string | null) => {
    const v = url ? normalizeServer(url) : null
    saveServer(v)
    setServerState(v != null ? v : originBase(location.protocol))
  }

  return (
    <>
      {server == null ? (
        <Connect initial="" onDone={(url) => setServer(url)} onRetry={() => undefined} />
      ) : (
        <AuthGate key={server} server={server} deviceKey={deviceKey}
          unreachable={(retry) => <Connect initial={server} error="The server did not answer" onRetry={retry} onDone={(url) => setServer(url)} />}>
          <MediaTokenHost server={server} deviceKey={deviceKey}>
            <Main server={server} setServer={setServer} />
          </MediaTokenHost>
        </AuthGate>
      )}
      <WindowControls webview={webviewBridge} hidden={false} />
    </>
  )
}
