// Smart Hub Preview tile clicks: the TV hands the UI the tile's action_data, {"a":"play","id":"/Videos/Shows/ep1.mp4"}
// (server/Route.Server/Preview.cs). Pure parsing + the open sequence with injected effects, so it is unit tested.

import type { Entry } from '../api/types'
import { parseDeepLink } from '../ui/transit/src/shell/shell'
import { parentPath } from './paths'

/** The file path of a `play` link, or null for anything else (unknown action, no id, not an absolute file path, ".."). */
export function playPath(actionData: string | null | undefined): string | null {
  const d = parseDeepLink(actionData)
  if (!d || d.a !== 'play' || typeof d.id !== 'string') return null
  const id = d.id
  if (id.charAt(0) !== '/' || id.indexOf('\\') >= 0) return null
  const segs = id.split('/').filter((s) => s.length > 0)
  if (segs.length < 2 || segs.indexOf('..') >= 0 || segs.indexOf('.') >= 0) return null
  return '/' + segs.join('/')
}

export interface PlayLinkDeps {
  /** A hidden session or the like must not stay open behind the player. */
  prepare(): void
  /** Open the file's folder in Files (so Back from the player lands there). */
  openFolder(dir: string): void
  /** The folder's entries in the user's sort order for that folder. */
  list(dir: string): Promise<Entry[]>
  /** Opens the entry in its viewer / player with its neighbours. */
  open(entry: Entry, siblings: Entry[]): void
  notFound(path: string): void
}

/** Folder first, then the file's viewer at its resume point (the player resumes by itself). Never throws. */
export async function openPlayLink(path: string, deps: PlayLinkDeps): Promise<boolean> {
  const dir = parentPath(path)
  deps.prepare()
  deps.openFolder(dir)
  let entries: Entry[]
  try {
    entries = await deps.list(dir)
  } catch (e) {
    deps.notFound(path)
    return false
  }
  const entry = entries.filter((e) => e.path === path && !e.dir)[0]
  if (!entry) {
    deps.notFound(path)
    return false
  }
  deps.open(entry, entries)
  return true
}
