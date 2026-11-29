// Versions the service worker's app-shell cache by build. public/sw.js is copied as-is, so the
// build (vite.config.ts, plugin `line-sw-version`) replaces the placeholder in dist/sw.js with an
// id derived from the bundle's file names (they carry content hashes). A new build therefore
// ships a byte-different sw.js: the browser installs it, and on activate it deletes the shell
// caches of older builds (offline downloads, cache `route-offline`, are kept). Pure: no Node APIs.

export const SW_BUILD_PLACEHOLDER = '__ROUTE_BUILD__'

/** A short, stable id for a set of output file names (FNV-1a over the sorted names). */
export function buildId(fileNames: string[]): string {
  let h = 0x811c9dc5
  const text = fileNames.slice().sort().join('\n')
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return ('0000000' + h.toString(36)).slice(-7)
}

/** sw.js with its build placeholder replaced. Throws when the placeholder is missing. */
export function stampServiceWorker(source: string, id: string): string {
  if (source.indexOf(SW_BUILD_PLACEHOLDER) < 0) throw new Error('sw.js has no ' + SW_BUILD_PLACEHOLDER + ' placeholder')
  return source.split(SW_BUILD_PLACEHOLDER).join(id)
}
