// Where the Route server is. In a browser and the Windows app the page is served by the
// server itself, so the base URL is the page's origin; the Tizen app runs from file:// and
// needs an address typed in Settings (stored, see store.ts).

import { DEFAULT_PORT } from './api/route'

/** Turns what the user typed into a base URL: adds http:// and the default port, drops a trailing slash. */
export function normalizeServer(input: string): string {
  let s = input.trim()
  if (!s) return ''
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s
  s = s.replace(/\/+$/, '')
  const m = /^(https?:\/\/)([^/:]+)$/i.exec(s)
  if (m) s = m[1] + m[2] + ':' + DEFAULT_PORT
  return s
}

/**
 * The base URL used when nothing was set: '' (same origin, relative URLs) when the page was
 * loaded over http(s), null when it runs from file:// (Tizen) and an address is needed.
 */
export function originBase(protocol: string): string | null {
  return protocol === 'http:' || protocol === 'https:' ? '' : null
}
