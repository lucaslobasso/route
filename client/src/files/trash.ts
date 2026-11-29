// Trash helpers. Pure.

import type { TrashItem } from '../api/types'

/**
 * The trash entries that came from `paths` (the delete that just ran), for Undo. The newest
 * entry per original path wins when the same path was deleted before.
 */
export function matchTrash(items: TrashItem[], paths: string[]): TrashItem[] {
  const best: { [p: string]: TrashItem } = {}
  for (const it of items) {
    if (paths.indexOf(it.originalPath) < 0) continue
    const cur = best[it.originalPath]
    if (!cur || Date.parse(it.deletedAt) >= Date.parse(cur.deletedAt)) best[it.originalPath] = it
  }
  return paths.map((p) => best[p]).filter((x): x is TrashItem => !!x)
}

/** "28 Nov, 12 days left": the trash empties itself after 30 days. */
export function daysLeft(deletedAt: string, now: number = Date.now()): number {
  const t = Date.parse(deletedAt)
  if (!t) return 30
  return Math.max(0, 30 - Math.floor((now - t) / 86400000))
}
