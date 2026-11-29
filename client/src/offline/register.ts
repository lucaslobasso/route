// Registers the service worker (public/sw.js) for the tablet PWA: only on http(s), never on a
// Tizen TV (file://) or in the Windows app. Browsers only allow workers on https or localhost.

import { isTizen, isWindowsApp } from '../platform'

export function registerServiceWorker(): void {
  if (isTizen || isWindowsApp) return
  if (!/^https?:$/.test(location.protocol) || !('serviceWorker' in navigator)) return
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).then((reg) => {
      // The files this page loaded came before the worker took control: hand them over so the
      // app also opens offline after the very first visit.
      return navigator.serviceWorker.ready.then(() => {
        const target = navigator.serviceWorker.controller || reg.active
        if (!target) return
        const urls = [location.origin + location.pathname]
        const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
        entries.forEach((r) => {
          if (r.name.indexOf(location.origin) === 0 && /\.(js|css|png|webmanifest|svg|woff2?)(\?|$)/.test(r.name)) urls.push(r.name)
        })
        urls.push(new URL('manifest.webmanifest', document.baseURI).href)
        target.postMessage({ type: 'cache-shell', urls })
      })
    }).then(undefined, () => undefined)
  })
}
