// Files from an <input type=file> (also `webkitdirectory`) or from a drag and drop, as the
// upload runner takes them: the File plus its path below the picked / dropped folder.

import type { PickedBlob } from '../uploads'

interface FsEntry {
  isFile: boolean
  isDirectory: boolean
  name: string
  file?(ok: (f: File) => void, fail: (e: unknown) => void): void
  createReader?(): { readEntries(ok: (list: FsEntry[]) => void, fail: (e: unknown) => void): void }
}

export function fromInput(list: FileList | null): PickedBlob[] {
  const out: PickedBlob[] = []
  if (!list) return out
  for (let i = 0; i < list.length; i++) {
    const f = list[i] as File & { webkitRelativePath?: string }
    out.push({ file: f, name: f.name, size: f.size, relativePath: f.webkitRelativePath || undefined })
  }
  return out
}

function readAll(dir: FsEntry): Promise<FsEntry[]> {
  return new Promise((resolve) => {
    const reader = dir.createReader ? dir.createReader() : null
    if (!reader) return resolve([])
    const all: FsEntry[] = []
    const next = () => reader.readEntries((batch) => {
      if (!batch.length) return resolve(all)
      all.push(...batch)
      next()
    }, () => resolve(all))
    next()
  })
}

function walk(entry: FsEntry, prefix: string, out: PickedBlob[]): Promise<void> {
  if (entry.isFile && entry.file) {
    return new Promise((resolve) => {
      entry.file!((f) => {
        out.push({ file: f, name: f.name, size: f.size, relativePath: prefix ? prefix + '/' + f.name : undefined })
        resolve()
      }, () => resolve())
    })
  }
  if (entry.isDirectory) {
    return readAll(entry).then((kids) => {
      const base = prefix ? prefix + '/' + entry.name : entry.name
      return kids.reduce((p, k) => p.then(() => walk(k, base, out)), Promise.resolve())
    })
  }
  return Promise.resolve()
}

/** Everything in a drop, folders walked recursively. */
export function collectDropped(dt: DataTransfer): Promise<PickedBlob[]> {
  const out: PickedBlob[] = []
  const items = dt.items
  if (items && items.length && (items[0] as DataTransferItem & { webkitGetAsEntry?: () => FsEntry | null }).webkitGetAsEntry) {
    // Entries must be taken synchronously, before the first await.
    const entries: FsEntry[] = []
    for (let i = 0; i < items.length; i++) {
      const e = (items[i] as DataTransferItem & { webkitGetAsEntry: () => FsEntry | null }).webkitGetAsEntry()
      if (e) entries.push(e)
    }
    return entries.reduce((p, e) => p.then(() => walk(e, '', out)), Promise.resolve()).then(() => out)
  }
  return Promise.resolve(fromInput(dt.files))
}
