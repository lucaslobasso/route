// The upload runner: feeds the queue (files/upload-queue.ts) to the server one file at a time
// through api/route.ts `upload()` (chunked, resumable). One app-wide instance; the UI subscribes.

import { mkdir, upload } from './api/route'
import { ApiError } from './api/types'
import { EMPTY_QUEUE, nextToStart, planUploads, queueReducer } from './files/upload-queue'
import type { PickedFile, QueueAction, QueueState } from './files/upload-queue'

export interface PickedBlob extends PickedFile {
  file: File
}

type Listener = () => void

class UploadRunner {
  private s: QueueState = EMPTY_QUEUE
  private listeners: Listener[] = []
  private finished: ((baseDir: string) => void)[] = []
  private files: { [id: number]: Blob & { name: string } } = {}
  private signals: { [id: number]: { aborted: boolean } } = {}
  /** Resolves when the folders of an item's batch exist. */
  private ready: { [id: number]: Promise<void> } = {}
  private running = 0

  state(): QueueState {
    return this.s
  }

  subscribe(fn: Listener): () => void {
    this.listeners.push(fn)
    return () => {
      const i = this.listeners.indexOf(fn)
      if (i >= 0) this.listeners.splice(i, 1)
    }
  }

  /** Called with the folder the user uploaded into whenever one of its files finished. */
  onFinished(fn: (baseDir: string) => void): () => void {
    this.finished.push(fn)
    return () => {
      const i = this.finished.indexOf(fn)
      if (i >= 0) this.finished.splice(i, 1)
    }
  }

  private dispatch(a: QueueAction): void {
    this.s = queueReducer(this.s, a)
    this.listeners.slice().forEach((l) => l())
  }

  add(dir: string, picked: PickedBlob[]): void {
    if (!picked.length) return
    const plan = planUploads(dir, picked)
    const firstId = this.s.nextId
    this.dispatch({ type: 'add', files: plan.files })
    const batch = (async () => {
      for (const d of plan.mkdirs) {
        try {
          await mkdir(d)
        } catch (e) {
          // Exists already (409) is fine; a real failure shows when its files fail.
          if (!(e instanceof ApiError) || e.status >= 500) continue
        }
      }
    })()
    plan.files.forEach((f, i) => {
      const id = firstId + i
      this.files[id] = picked[f.source].file
      this.ready[id] = batch
    })
    this.pump()
  }

  cancel(id: number): void {
    const sig = this.signals[id]
    if (sig) sig.aborted = true
    this.dispatch({ type: 'cancel', id })
  }

  retry(id: number): void {
    this.dispatch({ type: 'retry', id })
    this.pump()
  }

  clear(): void {
    this.dispatch({ type: 'clear' })
  }

  /** Cancels and forgets every item whose target folder matches (hidden uploads on relock: no names left in the panel). */
  drop(match: (dir: string) => boolean): void {
    const ids = this.s.items.filter((i) => match(i.dir) || match(i.baseDir)).map((i) => i.id)
    if (!ids.length) return
    for (const id of ids) {
      const sig = this.signals[id]
      if (sig) sig.aborted = true
      delete this.files[id]
      delete this.ready[id]
    }
    this.dispatch({ type: 'drop', ids })
  }

  private pump(): void {
    for (const item of nextToStart(this.s, 1)) {
      if (this.running >= 1) return
      const file = this.files[item.id]
      if (!file) {
        this.dispatch({ type: 'start', id: item.id })
        this.dispatch({ type: 'fail', id: item.id, error: 'File is gone' })
        continue
      }
      this.running++
      this.dispatch({ type: 'start', id: item.id })
      const signal = { aborted: false }
      this.signals[item.id] = signal
      const ready = this.ready[item.id] || Promise.resolve()
      ready
        .then(() => upload(item.dir, file, 'rename', (p) => this.dispatch({ type: 'progress', id: item.id, loaded: p.loaded }), signal))
        .then(
          (path) => {
            if (!signal.aborted) this.dispatch({ type: 'done', id: item.id, path })
            this.finished.slice().forEach((f) => f(item.baseDir))
          },
          (e) => {
            if (!signal.aborted) this.dispatch({ type: 'fail', id: item.id, error: e instanceof Error ? e.message : String(e) })
          },
        )
        .then(() => {
          this.running--
          delete this.signals[item.id]
          // Keep the Blob for a retry; free it once the item is done.
          const st = this.s.items.filter((i) => i.id === item.id)[0]
          if (st && st.state === 'done') delete this.files[item.id]
          this.pump()
        })
    }
  }
}

export const uploads = new UploadRunner()
