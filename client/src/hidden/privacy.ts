// Hidden sources: which paths are hidden, and the filters that keep them out of everything the
// device remembers (Recent, Continue, per-folder prefs in localStorage). Pure, apart from the
// in-memory registry of hidden root names (filled after an unlock, never persisted).

import type { RecentItem, ResumeMap } from '../files/recent'
import { segments } from '../files/paths'

let hiddenRoots: string[] = []

/** The hidden root names of this server (from GET /api/hidden/roots). Kept in memory only. */
export function setHiddenRoots(names: string[]): void {
  hiddenRoots = names.slice()
}

export function getHiddenRoots(): string[] {
  return hiddenRoots
}

/** True when `path` ("/<Root>/...") lives in one of `roots` (root names match ignoring case, as on the server). */
export function inRoots(path: string, roots: string[]): boolean {
  const first = segments(path)[0]
  if (!first) return false
  const low = first.toLowerCase()
  for (const r of roots) if (r.toLowerCase() === low) return true
  return false
}

/** True for a path inside a known hidden root. */
export function isHiddenPath(path: string, roots: string[] = hiddenRoots): boolean {
  return inRoots(path, roots)
}

/** Recent without hidden files. */
export function stripHiddenRecent(list: RecentItem[], roots: string[] = hiddenRoots): RecentItem[] {
  if (!roots.length) return list
  return list.filter((r) => !inRoots(r.path, roots))
}

/** Local resume positions (behind Continue) without hidden files. */
export function stripHiddenResume(map: ResumeMap, roots: string[] = hiddenRoots): ResumeMap {
  if (!roots.length) return map
  const out: ResumeMap = {}
  for (const k of Object.keys(map)) if (!inRoots(k, roots)) out[k] = map[k]
  return out
}

/**
 * Per-folder prefs of hidden folders live here instead of localStorage (scroll and sort memory of
 * hidden paths must not survive the session). Cleared on every lock.
 */
const memoryPrefs: { [path: string]: unknown } = {}

export function memoryGet(key: string): unknown {
  return Object.prototype.hasOwnProperty.call(memoryPrefs, key) ? memoryPrefs[key] : null
}

export function memorySet(key: string, value: unknown): void {
  memoryPrefs[key] = value
}

export function clearMemory(): void {
  for (const k of Object.keys(memoryPrefs)) delete memoryPrefs[k]
}

/** The Media Session title for a playing file: never a hidden file's name. */
export function sessionTitle(path: string, name: string, roots: string[] = hiddenRoots): { title: string; artist: string } {
  if (inRoots(path, roots)) return { title: 'Route', artist: '' }
  const folder = segments(path)
  folder.pop()
  return { title: name, artist: folder.pop() || 'Route' }
}
