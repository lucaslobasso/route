// The upload queue as a state machine (reducer). The runner that talks to the server is in
// ../uploads.ts; everything here is pure.

import { percent } from './format'

export type UploadState = 'queued' | 'uploading' | 'done' | 'error' | 'cancelled'

export interface UploadItem {
  id: number
  name: string
  /** The server folder the file lands in (for folder uploads: below the dropped folder). */
  dir: string
  /** The folder the user uploaded into (what a refresh watches). */
  baseDir: string
  size: number
  state: UploadState
  loaded: number
  error?: string
  path?: string
}

export interface QueueState {
  items: UploadItem[]
  nextId: number
}

export const EMPTY_QUEUE: QueueState = { items: [], nextId: 1 }

export type QueueAction =
  | { type: 'add'; files: { name: string; size: number; dir: string; baseDir: string }[] }
  | { type: 'start'; id: number }
  | { type: 'progress'; id: number; loaded: number }
  | { type: 'done'; id: number; path: string }
  | { type: 'fail'; id: number; error: string }
  | { type: 'cancel'; id: number }
  | { type: 'retry'; id: number }
  | { type: 'clear' }
  /** Removes items outright, whatever their state (hidden uploads when the Hidden page locks). */
  | { type: 'drop'; ids: number[] }

function patch(s: QueueState, id: number, f: (i: UploadItem) => UploadItem): QueueState {
  return { ...s, items: s.items.map((i) => (i.id === id ? f(i) : i)) }
}

export function queueReducer(s: QueueState, a: QueueAction): QueueState {
  switch (a.type) {
    case 'add': {
      let id = s.nextId
      const added = a.files.map((f) => ({ id: id++, name: f.name, dir: f.dir, baseDir: f.baseDir, size: f.size, state: 'queued' as UploadState, loaded: 0 }))
      return { items: s.items.concat(added), nextId: id }
    }
    case 'start':
      return patch(s, a.id, (i) => (i.state === 'queued' ? { ...i, state: 'uploading', error: undefined } : i))
    case 'progress':
      return patch(s, a.id, (i) => (i.state === 'uploading' ? { ...i, loaded: Math.max(i.loaded, Math.min(a.loaded, i.size)) } : i))
    case 'done':
      return patch(s, a.id, (i) => (i.state === 'uploading' ? { ...i, state: 'done', loaded: i.size, path: a.path } : i))
    case 'fail':
      return patch(s, a.id, (i) => (i.state === 'uploading' || i.state === 'queued' ? { ...i, state: 'error', error: a.error } : i))
    case 'cancel':
      return patch(s, a.id, (i) => (i.state === 'queued' || i.state === 'uploading' ? { ...i, state: 'cancelled' } : i))
    case 'retry':
      // loaded stays as shown: the server resumes at its own offset and progress only moves forward.
      return patch(s, a.id, (i) => (i.state === 'error' || i.state === 'cancelled' ? { ...i, state: 'queued', error: undefined } : i))
    case 'clear':
      return { ...s, items: s.items.filter((i) => i.state === 'queued' || i.state === 'uploading') }
    case 'drop':
      return { ...s, items: s.items.filter((i) => a.ids.indexOf(i.id) < 0) }
  }
}

/** The next items to start while fewer than `limit` are uploading. */
export function nextToStart(s: QueueState, limit = 1): UploadItem[] {
  const active = s.items.filter((i) => i.state === 'uploading').length
  if (active >= limit) return []
  return s.items.filter((i) => i.state === 'queued').slice(0, limit - active)
}

export interface QueueSummary {
  total: number
  done: number
  failed: number
  active: number
  waiting: number
  /** Bytes sent / bytes to send, over items that are not cancelled. */
  loaded: number
  size: number
  percent: number
  busy: boolean
}

export function summarize(s: QueueState): QueueSummary {
  let done = 0
  let failed = 0
  let active = 0
  let waiting = 0
  let loaded = 0
  let size = 0
  let total = 0
  for (const i of s.items) {
    if (i.state === 'cancelled') continue
    total++
    size += i.size
    loaded += i.loaded
    if (i.state === 'done') done++
    else if (i.state === 'error') failed++
    else if (i.state === 'uploading') active++
    else waiting++
  }
  return { total, done, failed, active, waiting, loaded, size, percent: percent(loaded, size), busy: active + waiting > 0 }
}

// ---- planning --------------------------------------------------------------------------

export interface PickedFile {
  name: string
  size: number
  /** "Folder/sub/file.txt" from `webkitdirectory` or a dropped folder; empty for plain files. */
  relativePath?: string
}

export interface UploadPlan {
  files: { name: string; size: number; dir: string; baseDir: string; source: number }[]
  /** Folders to create first, shallowest first. */
  mkdirs: string[]
}

/** Where each picked file goes under `dir`, and which folders must exist first. */
export function planUploads(dir: string, picked: PickedFile[]): UploadPlan {
  const mkdirs: string[] = []
  const seen: { [p: string]: true } = {}
  const files = picked.map((f, source) => {
    let target = dir
    const rel = (f.relativePath || '').split('/').filter(Boolean)
    if (rel.length > 1) {
      let acc = dir === '/' ? '' : dir
      for (const part of rel.slice(0, -1)) {
        acc += '/' + part
        if (!seen[acc]) {
          seen[acc] = true
          mkdirs.push(acc)
        }
      }
      target = acc
    }
    return { name: f.name, size: f.size, dir: target, baseDir: dir, source }
  })
  mkdirs.sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1))
  return { files, mkdirs }
}
