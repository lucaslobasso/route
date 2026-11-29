import { render } from 'preact'
// First: puts Route's TV shell settings on window.__transitApp before anything logs or reads the shell.
import './app-config'
import { installRemoteLog } from './ui/transit/src/shell/remote-log'
// transit-ui first (fonts, tokens, Route's accent, base components, shell nav), then Route's own styles.
import './ui/transit/src/fonts.css'
import './ui/transit/src/tokens.css'
import './ui/transit/src/accent.css'
import './ui/transit/src/base.css'
import './ui/transit/src/nav.css'
import './ui/styles.css'
import { registerServiceWorker } from './offline/register'
import { isTizen } from './platform'
import { App } from './ui/app'

// The TV layout (rail, sizes) is pure CSS on html.tv: set it before the first paint, and only
// ever with classList so other classes (html.keys) survive.
// Errors from the very start; sent once the server is known (TV only, or ?debugLog=1).
installRemoteLog()

if (isTizen) document.documentElement.classList.add('tv', 'keys')

function start(): void {
  let root = document.getElementById('app')
  if (!root) {
    root = document.createElement('div')
    root.id = 'app'
    document.body.appendChild(root)
  }
  render(<App />, root)
  // PWA: public/sw.js caches the app shell (no-op on Tizen / Windows).
  registerServiceWorker()
}

// `?mock=1` (dev server only): an in-memory fake of the server, so the UI runs without one.
if (import.meta.env.DEV && /[?&]mock=1/.test(location.search)) {
  import('./mock/install').then((m) => { m.installMock(); start() })
} else {
  start()
}
