// Sorting and the per-folder view preferences. Pure (the storage calls live in ../store.ts).

import type { Entry, SortKey, SortOrder } from '../api/types'

export type ViewMode = 'list' | 'grid'

export interface FolderPrefs {
  view: ViewMode
  sort: SortKey
  order: SortOrder
  hidden: boolean
}

export const SORT_KEYS: SortKey[] = ['name', 'date', 'size', 'type']
export const SORT_LABEL: Record<SortKey, string> = { name: 'Name', date: 'Date', size: 'Size', type: 'Type' }

export const DEFAULT_PREFS: FolderPrefs = { view: 'list', sort: 'name', order: 'asc', hidden: false }

/** Natural, case-insensitive name compare: "clip 2" before "clip 10". */
export function compareNames(a: string, b: string): number {
  const x = a.toLowerCase()
  const y = b.toLowerCase()
  const re = /(\d+)|(\D+)/g
  const pa = x.match(re) || []
  const pb = y.match(re) || []
  const n = Math.min(pa.length, pb.length)
  for (let i = 0; i < n; i++) {
    const na = /^\d/.test(pa[i])
    const nb = /^\d/.test(pb[i])
    if (na && nb) {
      const d = parseInt(pa[i], 10) - parseInt(pb[i], 10)
      if (d) return d
    } else if (pa[i] !== pb[i]) {
      return pa[i] < pb[i] ? -1 : 1
    }
  }
  return pa.length - pb.length
}

/** Folders first, then the key (the server does the same; the client sorts the mock and search hits). */
export function sortEntries(entries: Entry[], key: SortKey, order: SortOrder): Entry[] {
  const dir = order === 'desc' ? -1 : 1
  return entries.slice().sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1
    let c = 0
    if (key === 'date') c = Date.parse(a.mtime) - Date.parse(b.mtime)
    else if (key === 'size') c = a.size - b.size
    else if (key === 'type') c = a.ext.localeCompare(b.ext) || compareNames(a.name, b.name)
    else c = compareNames(a.name, b.name)
    if (c === 0) c = compareNames(a.name, b.name)
    return c * dir
  })
}

/** Choosing a sort key: the same key flips the order, a new one starts ascending (date and size: newest / largest first). */
export function pickSort(p: FolderPrefs, key: SortKey): FolderPrefs {
  if (p.sort === key) return { ...p, order: p.order === 'asc' ? 'desc' : 'asc' }
  return { ...p, sort: key, order: key === 'date' || key === 'size' ? 'desc' : 'asc' }
}

/** Reads stored prefs defensively: unknown or missing fields fall back to `base`. */
export function parsePrefs(raw: unknown, base: FolderPrefs = DEFAULT_PREFS): FolderPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<FolderPrefs>
  return {
    view: r.view === 'grid' || r.view === 'list' ? r.view : base.view,
    sort: SORT_KEYS.indexOf(r.sort as SortKey) >= 0 ? (r.sort as SortKey) : base.sort,
    order: r.order === 'asc' || r.order === 'desc' ? r.order : base.order,
    hidden: typeof r.hidden === 'boolean' ? r.hidden : base.hidden,
  }
}
