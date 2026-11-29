// Route API client (docs/api.md). Every screen and player goes through these helpers so the
// base URL (same origin on web/Windows, typed address on Tizen) and the device header stay in one place.

import type {
  Conflict, Entry, HiddenState, Listing, OpResult, Probe, Resume, Root, SearchResult, SortKey, SortOrder, Sprite, TrashItem,
} from './types'
import { ApiError } from './types'
import { authCredentials, authHeaders, notifyUnauthorized, withMediaToken } from '../ui/transit/src/auth/auth'

export const DEFAULT_PORT = 7338

let base = ''
let deviceKey: string | null = null
let mediaToken: string | null = null
let hiddenToken: string | null = null

/** '' = same origin. Tizen sets the saved server address here. */
export function setBase(url: string): void {
  base = url.replace(/\/+$/, '')
}
export function getBase(): string {
  return base
}
/** Installed clients (Tizen shell) pass the transit device key; browsers never have one. */
export function setDeviceKey(key: string | null): void {
  deviceKey = key
}
export function getDeviceKey(): string | null {
  return deviceKey
}
/**
 * Tizen: <img>, <video>, <audio> and CSS backgrounds send no header and file:// keeps no cookie, so every
 * media URL below carries a media token (?tt=, kept fresh by ui/media-token.tsx). Null on the web
 * (cookie) and in the Windows app (the host adds the device header to every request).
 */
export function setMediaToken(token: string | null): void {
  mediaToken = token
}

/** Header and query names of the hidden token (docs/api.md "Hidden sources"). */
export const HIDDEN_HEADER = 'X-Route-Hidden'
export const HIDDEN_QUERY = 'ht'

/**
 * The hidden token while the Hidden page is unlocked (hidden/session.ts), else null. With it, every API
 * call sends X-Route-Hidden and every media URL carries ?ht= (img / video / audio / CSS backgrounds /
 * zip links send no header).
 */
export function setHiddenToken(token: string | null): void {
  hiddenToken = token
}
export function getHiddenToken(): string | null {
  return hiddenToken
}

/** `url` with ?ht=<token> appended (unchanged without a token). */
export function withHiddenToken(u: string, token: string | null | undefined): string {
  if (!token) return u
  return u + (u.indexOf('?') >= 0 ? '&' : '?') + HIDDEN_QUERY + '=' + encodeURIComponent(token)
}

type HiddenProblem = (status: number) => void
let hiddenProblem: HiddenProblem | null = null
/** Called with the status when a call that carried the hidden token got 401 / 404 (the session checks whether it is still unlocked). */
export function onHiddenProblem(fn: HiddenProblem | null): void {
  hiddenProblem = fn
}
function reportHidden(sent: string | null, status: number): void {
  if (sent && (status === 401 || status === 404) && hiddenProblem) hiddenProblem(status)
}

const media = (u: string): string => withHiddenToken(withMediaToken(u, mediaToken), hiddenToken)

export function url(path: string, params?: Record<string, string | number | boolean | undefined | (string | undefined)[]>): string {
  let u = base + path
  if (params) {
    const parts: string[] = []
    for (const k of Object.keys(params)) {
      const v = params[k]
      if (v === undefined) continue
      const list = Array.isArray(v) ? v : [v]
      for (const item of list) if (item !== undefined) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(item)))
    }
    if (parts.length) u += (u.indexOf('?') >= 0 ? '&' : '?') + parts.join('&')
  }
  return u
}

function headers(json: boolean, hidden: string | null): Record<string, string> {
  const h: Record<string, string> = authHeaders(deviceKey)
  if (json) h['Content-Type'] = 'application/json'
  if (hidden) h[HIDDEN_HEADER] = hidden
  return h
}

/** fetch init shared by every API call: the device header, and credentials 'omit' with a device key (CORS from file://). */
function init(json = false, hidden: string | null = hiddenToken): { credentials: 'include' | 'omit'; headers: Record<string, string> } {
  return { credentials: authCredentials(deviceKey), headers: headers(json, hidden) }
}

interface RequestOpts { params?: Parameters<typeof url>[1]; body?: unknown; raw?: BodyInit; hidden?: string | null }

async function request<T>(method: string, path: string, opts: RequestOpts = {}): Promise<T> {
  const sent = opts.hidden !== undefined ? opts.hidden : hiddenToken
  const res = await fetch(url(path, opts.params), {
    method,
    ...init(opts.body !== undefined, sent),
    body: opts.raw !== undefined ? opts.raw : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  })
  reportHidden(sent, res.status)
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: unknown = undefined
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!res.ok) {
    const d = (data && typeof data === 'object' ? data : {}) as { error?: string; message?: string }
    // The PIN gate checks again and shows the PIN screen (a wrong hidden PIN is not a sign-in problem).
    if (res.status === 401 && d.error !== 'wrong_pin') notifyUnauthorized()
    throw new ApiError(res.status, d.error || 'http_' + res.status, d.message || res.statusText, data)
  }
  return data as T
}

// Browse
export const roots = () => request<Root[]>('GET', '/api/roots')
export const ls = (path: string, opts: { sort?: SortKey; order?: SortOrder; hidden?: boolean } = {}) =>
  request<Listing>('GET', '/api/ls', { params: { path, sort: opts.sort, order: opts.order, hidden: opts.hidden ? 1 : undefined } })
export const search = (path: string, q: string, limit = 200) => request<SearchResult>('GET', '/api/search', { params: { path, q, limit } })

// File URLs (for <img>, <video>, <audio>, <a download>)
/** Dev mock mode (src/mock) swaps the file and thumbnail URLs for in-memory ones. Unset in production. */
export const urlHooks: { file?: (path: string, download: boolean) => string | null; thumb?: (path: string, size: number) => string | null } = {}
export const fileUrl = (path: string, download = false) => (urlHooks.file && urlHooks.file(path, download)) || media(url('/api/file', { path, download: download ? 1 : undefined }))
export const thumbUrl = (path: string, size: 256 | 512 = 256) => (urlHooks.thumb && urlHooks.thumb(path, size)) || media(url('/api/thumb', { path, size }))
export const zipUrl = (paths: string[]) => media(url('/api/zip', { path: paths }))
export const textFile = async (path: string): Promise<string> => {
  const sent = hiddenToken
  const res = await fetch(fileUrl(path), init())
  reportHidden(sent, res.status)
  if (res.status === 401) notifyUnauthorized()
  if (!res.ok) throw new ApiError(res.status, 'http_' + res.status, res.statusText)
  return res.text()
}

// Media
export const probe = (path: string) => request<Probe>('GET', '/api/probe', { params: { path } })
export const streamUrl = (path: string, opts: { client: 'web' | 'tizen'; audio?: number; start?: number }) =>
  media(url('/api/stream', { path, client: opts.client, audio: opts.audio, start: opts.start ? Math.floor(opts.start) : undefined }))
/** null while the sprite is still being generated (202). */
export const sprite = async (path: string): Promise<Sprite | null> => {
  const sent = hiddenToken
  const res = await fetch(url('/api/sprite', { path }), init())
  reportHidden(sent, res.status)
  if (res.status === 202) return null
  if (res.status === 401) notifyUnauthorized()
  if (!res.ok) throw new ApiError(res.status, 'http_' + res.status, res.statusText)
  const s = (await res.json()) as Sprite
  return { ...s, url: media(s.url.charAt(0) === '/' ? base + s.url : s.url) }
}
export const spriteImageUrl = (path: string) => media(url('/api/sprite.jpg', { path }))
export const trim = (path: string, start: number, end: number, name?: string) =>
  request<{ path: string }>('POST', '/api/trim', { body: { path, start, end, name } })
export const rotate = (path: string, degrees: 90 | 180 | 270) => request<void>('POST', '/api/rotate', { body: { path, degrees } })

// Resume
export const getResume = async (path: string): Promise<Resume | null> => {
  try {
    return await request<Resume>('GET', '/api/resume', { params: { path } })
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null
    throw e
  }
}
export const putResume = (path: string, position: number, duration: number) =>
  request<void>('PUT', '/api/resume', { body: { path, position, duration } })

// Operations
export const mkdir = (path: string) => request<void>('POST', '/api/ops', { body: { op: 'mkdir', path } })
export const rename = (path: string, name: string) => request<void>('POST', '/api/ops', { body: { op: 'rename', path, name } })
export const move = (paths: string[], to: string, conflict: Conflict) => request<OpResult>('POST', '/api/ops', { body: { op: 'move', paths, to, conflict } })
export const copy = (paths: string[], to: string, conflict: Conflict) => request<OpResult>('POST', '/api/ops', { body: { op: 'copy', paths, to, conflict } })
export const remove = (paths: string[]) => request<void>('POST', '/api/ops', { body: { op: 'delete', paths } })
export const writeText = (path: string, text: string) => request<void>('POST', '/api/ops', { body: { op: 'write', path, text } })

// Trash
export const trash = () => request<TrashItem[]>('GET', '/api/trash')
export const restore = (ids: string[], conflict: Conflict = 'rename') => request<OpResult>('POST', '/api/trash/restore', { body: { ids, conflict } })
export const purge = (ids?: string[]) => request<void>('POST', '/api/trash/purge', { body: { ids } })

// Hidden sources (docs/api.md "Hidden sources"). `name` = the transit user, for device sessions only.
export const authUsers = () => request<{ name: string }[]>('GET', '/api/auth/users', { hidden: null })
export const hiddenState = (name?: string) => request<HiddenState>('GET', '/api/hidden/state', { params: { name } })
export const setHiddenPin = (pin: string, current?: string, name?: string) =>
  request<void>('PUT', '/api/hidden/pin', { body: { pin, current, name }, hidden: null })
export const unlockHidden = (pin: string, name?: string) =>
  request<{ token: string; idleSeconds: number }>('POST', '/api/hidden/unlock', { body: { pin, name }, hidden: null })
/** Ends a token on the server (the token is passed explicitly: the client may already have dropped it). */
export const lockHidden = (token: string) => request<void>('POST', '/api/hidden/lock', { hidden: token })
export const hiddenRoots = () => request<Root[]>('GET', '/api/hidden/roots')
export const hiddenTrash = () => request<TrashItem[]>('GET', '/api/hidden/trash')
export const hiddenRestore = (ids: string[], conflict: Conflict = 'rename') =>
  request<OpResult>('POST', '/api/hidden/trash/restore', { body: { ids, conflict } })
export const hiddenPurge = (ids?: string[]) => request<void>('POST', '/api/hidden/trash/purge', { body: { ids } })

// Upload (chunked, resumable)
export const CHUNK = 8 * 1024 * 1024
export interface UploadProgress { loaded: number; total: number }
export async function upload(dir: string, file: Blob & { name: string }, conflict: Conflict = 'rename',
  onProgress?: (p: UploadProgress) => void, signal?: { aborted: boolean }): Promise<string> {
  const init = await request<{ id: string; offset: number }>('POST', '/api/upload/init', { body: { dir, name: file.name, size: file.size, conflict } })
  let offset = init.offset
  onProgress && onProgress({ loaded: offset, total: file.size })
  while (offset < file.size) {
    if (signal && signal.aborted) {
      await request<void>('DELETE', '/api/upload/' + init.id).catch(() => undefined)
      throw new ApiError(0, 'aborted', 'Upload cancelled')
    }
    const chunk = file.slice(offset, Math.min(offset + CHUNK, file.size))
    const r = await request<{ offset: number }>('PUT', '/api/upload/' + init.id, { params: { offset }, raw: chunk })
    offset = r.offset
    onProgress && onProgress({ loaded: offset, total: file.size })
  }
  const done = await request<{ path: string }>('POST', '/api/upload/' + init.id + '/finish')
  return done.path
}

// State
export const getState = <T>(key: string) => request<T>('GET', '/api/state/' + key)
export const putState = (key: string, value: unknown) => request<void>('PUT', '/api/state/' + key, { body: value })

// Helpers
export const parentOf = (path: string): string => {
  const i = path.replace(/\/+$/, '').lastIndexOf('/')
  return i <= 0 ? '/' : path.slice(0, i)
}
export const joinPath = (dir: string, name: string): string => (dir === '/' ? '' : dir.replace(/\/+$/, '')) + '/' + name
export const isRoot = (path: string): boolean => path === '/'
export type { Entry }
