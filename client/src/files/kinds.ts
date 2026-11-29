// What to do with each kind of file. Pure.

import type { Entry, Kind } from '../api/types'
import type { IconName } from '../ui/transit/src/Icon'

export type ViewerKind = 'image' | 'audio' | 'video' | 'text' | 'pdf' | 'info'

export function viewerKind(e: Entry): ViewerKind {
  switch (e.kind) {
    case 'image': return 'image'
    case 'audio': return 'audio'
    case 'video': return 'video'
    case 'text': return 'text'
    case 'pdf': return 'pdf'
    default: return 'info'
  }
}

/** Browsers cannot decode these: the viewer shows the server's JPEG thumbnail instead. */
const THUMB_ONLY = ['heic', 'heif', 'tif', 'tiff', 'avif']
export function imageNeedsThumb(ext: string): boolean {
  return THUMB_ONLY.indexOf(ext.toLowerCase()) >= 0
}

/** Kinds whose thumbnails the server can make. */
export function hasThumb(e: Entry): boolean {
  return !e.dir && (e.kind === 'image' || e.kind === 'video')
}

// Placeholder glyphs from the current transit icon set; transit-ui will add file icons later.
const KIND_ICON: Record<Kind, IconName> = {
  video: 'film',
  audio: 'music',
  image: 'layout',
  text: 'page',
  pdf: 'book',
  archive: 'queue',
  other: 'page',
}

export function entryIcon(e: Entry): IconName {
  return e.dir ? 'folder' : KIND_ICON[e.kind]
}

/** The entries of `list` the viewer pages through when `e` is opened: same kind, listing order. */
export function siblingsOf(e: Entry, list: Entry[]): Entry[] {
  const same = list.filter((x) => !x.dir && x.kind === e.kind)
  return same.some((x) => x.path === e.path) ? same : same.concat([e])
}

export function entryTypeLabel(e: Entry): string {
  if (e.dir) return 'Folder'
  return e.ext ? e.ext.toUpperCase() + ' ' + e.kind : e.kind
}
