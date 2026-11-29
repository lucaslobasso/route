// Small persistent state kept on the device. Storage can be missing or full (private
// windows, Tizen quirks), so every access is guarded and the app works without it.

import { DEFAULT_PREFS, parsePrefs } from './files/sort'
import type { FolderPrefs, ViewMode } from './files/sort'
import { parseRepeat } from './files/audio-logic'
import type { RepeatMode } from './files/audio-logic'
import { sanitizeRecent } from './files/recent'
import type { RecentItem, ResumeMap } from './files/recent'

const PREFIX = 'route.'

export function loadJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch (e) {
    return null
  }
}

export function saveJson(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) localStorage.removeItem(PREFIX + key)
    else localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch (e) {
    // ignore
  }
}

// ---- server (Tizen: typed address) ------------------------------------------------------

export const loadServer = (): string | null => loadJson<string>('server')
export const saveServer = (url: string | null): void => saveJson('server', url)
export const loadDeviceKey = (): string | null => loadJson<string>('deviceKey')
export const saveDeviceKey = (key: string | null): void => saveJson('deviceKey', key || null)

// ---- view settings ----------------------------------------------------------------------

export interface ViewSettings {
  /** The view of folders nobody picked one for. */
  defaultView: ViewMode
  showHidden: boolean
  /** Grid cell size. */
  thumbSize: 'small' | 'medium' | 'large'
}

export const DEFAULT_VIEW: ViewSettings = { defaultView: 'list', showHidden: false, thumbSize: 'medium' }

export function loadViewSettings(): ViewSettings {
  const r = loadJson<Partial<ViewSettings>>('view') || {}
  return {
    defaultView: r.defaultView === 'grid' ? 'grid' : 'list',
    showHidden: r.showHidden === true,
    thumbSize: r.thumbSize === 'small' || r.thumbSize === 'large' ? r.thumbSize : 'medium',
  }
}
export const saveViewSettings = (v: ViewSettings): void => saveJson('view', v)

/** Prefs of one folder; folders never customised follow the view settings. */
export function loadFolderPrefs(path: string, v: ViewSettings): FolderPrefs {
  const base: FolderPrefs = { ...DEFAULT_PREFS, view: v.defaultView, hidden: v.showHidden }
  return parsePrefs(loadJson<unknown>('folder.' + path), base)
}
export const saveFolderPrefs = (path: string, p: FolderPrefs): void => saveJson('folder.' + path, p)

// ---- recent files, local resume positions ---------------------------------------------

export const loadRecent = (): RecentItem[] => sanitizeRecent(loadJson<unknown>('recent'))
export const saveRecent = (l: RecentItem[]): void => saveJson('recent', l)

export function loadResumeMap(): ResumeMap {
  const r = loadJson<ResumeMap>('resume')
  return r && typeof r === 'object' ? r : {}
}
export const saveResumeMap = (m: ResumeMap): void => saveJson('resume', m)

// ---- audio ------------------------------------------------------------------------------

export interface AudioPrefs {
  speed: number
  repeat: RepeatMode
}
export function loadAudioPrefs(): AudioPrefs {
  const r = loadJson<Partial<AudioPrefs>>('audio') || {}
  return { speed: typeof r.speed === 'number' && r.speed >= 0.5 && r.speed <= 3 ? r.speed : 1, repeat: parseRepeat(r.repeat) }
}
export const saveAudioPrefs = (p: AudioPrefs): void => saveJson('audio', p)
