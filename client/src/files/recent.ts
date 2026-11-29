// "Recent": files recently opened (last 50) and the local resume positions behind "Continue". Pure.

import type { Entry, Kind } from '../api/types'

export const MAX_RECENT = 50
export const MAX_RESUME = 100

export interface RecentItem {
  path: string
  name: string
  kind: Kind
  ext: string
  size: number
  mtime: string
  /** When it was opened (ms). */
  at: number
}

export interface LocalResume {
  position: number
  duration: number
  at: number
}
export type ResumeMap = { [path: string]: LocalResume }

export function addRecent(list: RecentItem[], e: Entry, now: number): RecentItem[] {
  const item: RecentItem = { path: e.path, name: e.name, kind: e.kind, ext: e.ext, size: e.size, mtime: e.mtime, at: now }
  return [item].concat(list.filter((r) => r.path !== e.path)).slice(0, MAX_RECENT)
}

export function removeRecent(list: RecentItem[], path: string): RecentItem[] {
  return list.filter((r) => r.path !== path)
}

export function sanitizeRecent(raw: unknown): RecentItem[] {
  if (!Array.isArray(raw)) return []
  const out: RecentItem[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const o = r as Partial<RecentItem>
    if (typeof o.path !== 'string' || typeof o.name !== 'string') continue
    out.push({
      path: o.path, name: o.name, kind: (o.kind as Kind) || 'other', ext: o.ext || '', size: Number(o.size) || 0,
      mtime: o.mtime || '', at: Number(o.at) || 0,
    })
  }
  return out.slice(0, MAX_RECENT)
}

/** Records a position; 95 % or more (or a tiny one) clears it, like the server does. */
export function setLocalResume(map: ResumeMap, path: string, position: number, duration: number, now: number): ResumeMap {
  const next: ResumeMap = { ...map }
  if (!(position > 5) || (duration > 0 && position >= duration * 0.95)) {
    delete next[path]
    return next
  }
  next[path] = { position, duration, at: now }
  const keys = Object.keys(next)
  if (keys.length > MAX_RESUME) {
    keys.sort((a, b) => next[a].at - next[b].at)
    for (const k of keys.slice(0, keys.length - MAX_RESUME)) delete next[k]
  }
  return next
}

export interface ContinueItem {
  item: RecentItem
  position: number
  duration: number
  /** 0..100 */
  percent: number
}

/** Recent items that have a resume position, newest resume first. */
export function continueItems(recent: RecentItem[], resume: ResumeMap): ContinueItem[] {
  const out: ContinueItem[] = []
  for (const item of recent) {
    const r = resume[item.path]
    if (!r || !(r.position > 5)) continue
    if (item.kind !== 'video' && item.kind !== 'audio') continue
    out.push({ item, position: r.position, duration: r.duration, percent: r.duration > 0 ? Math.min(100, Math.round((r.position / r.duration) * 100)) : 0 })
  }
  return out.sort((a, b) => resume[b.item.path].at - resume[a.item.path].at)
}
