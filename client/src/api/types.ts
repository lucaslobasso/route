// App-side model of the Route API (docs/api.md). Paths are virtual: "/<Root>/<rel>".

export type Kind = 'video' | 'audio' | 'image' | 'text' | 'pdf' | 'archive' | 'other'

export interface Entry {
  name: string
  path: string
  dir: boolean
  size: number
  /** ISO 8601 UTC */
  mtime: string
  kind: Kind
  ext: string
}

export interface Root {
  name: string
  writable: boolean
  free: number
  total: number
}

export interface Listing {
  path: string
  entries: Entry[]
}

export interface SearchResult {
  entries: Entry[]
  truncated: boolean
}

export type SortKey = 'name' | 'date' | 'size' | 'type'
export type SortOrder = 'asc' | 'desc'

export interface Probe {
  duration: number
  container: string
  video?: { codec: string; width: number; height: number; fps: number; rotation: number }
  audio: { index: number; codec: string; channels: number; lang?: string }[]
  subtitles: { index: number; codec: string; lang?: string; title?: string }[]
  directPlay: { web: boolean; tizen: boolean }
}

export interface Sprite {
  url: string
  /** seconds between tiles */
  interval: number
  cols: number
  rows: number
  /** tile size in px */
  width: number
  height: number
  count: number
}

export interface Resume {
  position: number
  duration: number
  updated: string
}

export type Conflict = 'fail' | 'skip' | 'rename' | 'overwrite'

export interface OpResult {
  done: string[]
  skipped: string[]
  conflicts: string[]
}

export interface TrashItem {
  id: string
  name: string
  originalPath: string
  deletedAt: string
  size: number
  dir: boolean
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public body?: unknown,
  ) {
    super(message)
  }
}

/** GET /api/hidden/state. `device`: a TV / Windows session, which names the user for the hidden PIN. */
export interface HiddenState {
  available: boolean
  pinSet: boolean
  unlocked: boolean
  device: boolean
}
