// Starts a browser download of a server URL (single file: /api/file?download=1, several: /api/zip).

import { fileUrl, zipUrl } from '../api/route'
import type { Entry } from '../api/types'

export function download(href: string): void {
  const a = document.createElement('a')
  a.href = href
  a.rel = 'noopener'
  a.download = ''
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  window.setTimeout(() => document.body.removeChild(a), 1000)
}

/** One file downloads as itself; folders and several items as a zip. */
export function downloadEntries(entries: Entry[]): void {
  if (entries.length === 1 && !entries[0].dir) download(fileUrl(entries[0].path, true))
  else download(zipUrl(entries.map((e) => e.path)))
}
