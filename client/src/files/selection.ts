// Multi-select state for the file list. A reducer, so it is testable without a DOM.

export interface Selection {
  /** Select mode is on (checkboxes, action bar). */
  on: boolean
  paths: string[]
}

export const NO_SELECTION: Selection = { on: false, paths: [] }

export type SelAction =
  | { type: 'enter'; path: string }
  | { type: 'toggle'; path: string }
  | { type: 'all'; paths: string[] }
  | { type: 'none' }
  | { type: 'exit' }
  /** The listing changed: forget selected paths that are gone. */
  | { type: 'prune'; paths: string[] }

export function selectionReducer(s: Selection, a: SelAction): Selection {
  switch (a.type) {
    case 'enter':
      return s.paths.indexOf(a.path) >= 0 ? { on: true, paths: s.paths } : { on: true, paths: s.paths.concat([a.path]) }
    case 'toggle': {
      if (!s.on) return { on: true, paths: [a.path] }
      const has = s.paths.indexOf(a.path) >= 0
      const paths = has ? s.paths.filter((p) => p !== a.path) : s.paths.concat([a.path])
      // Deselecting the last item leaves select mode.
      return paths.length ? { on: true, paths } : NO_SELECTION
    }
    case 'all':
      return a.paths.length ? { on: true, paths: a.paths.slice() } : NO_SELECTION
    case 'none':
      return { on: s.on, paths: [] }
    case 'exit':
      return NO_SELECTION
    case 'prune': {
      if (!s.on) return s
      const keep = s.paths.filter((p) => a.paths.indexOf(p) >= 0)
      if (keep.length === s.paths.length) return s
      return keep.length ? { on: true, paths: keep } : NO_SELECTION
    }
  }
}

export function isSelected(s: Selection, path: string): boolean {
  return s.paths.indexOf(path) >= 0
}

/** True when every one of `all` is selected (the "select all" button then clears). */
export function allSelected(s: Selection, all: string[]): boolean {
  return all.length > 0 && all.every((p) => s.paths.indexOf(p) >= 0)
}
