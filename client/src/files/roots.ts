// Which root a path lives in and whether it can be changed. Pure.

import type { Root } from '../api/types'
import { rootOf } from './paths'

export function rootFor(roots: Root[], path: string): Root | null {
  const r = rootOf(path)
  if (r === '/') return null
  const name = r.slice(1)
  for (const x of roots) if (x.name === name) return x
  return null
}

/** Folders at "/" are the roots themselves: nothing can be written there. */
export function canWrite(roots: Root[], path: string): boolean {
  const r = rootFor(roots, path)
  return !!r && r.writable
}

/** Used share of a root, 0..100. */
export function usedPercent(r: Root): number {
  if (!(r.total > 0)) return 0
  return Math.max(0, Math.min(100, Math.round(((r.total - r.free) / r.total) * 100)))
}
