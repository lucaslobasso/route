// Where the Files tab is: a stack of folders with an optional viewer on top. Mirrors the browser
// history (Back goes up, deep links `?path=` open with their ancestors), or runs on its own
// where there is no history (Tizen). No DOM here: the history is injected, so it is testable.

import type { Entry } from '../api/types'
import { ancestors } from './paths'

export interface Viewer {
  entry: Entry
  /** What the viewer pages through (same kind, listing order). */
  siblings: Entry[]
}

interface Item {
  path: string
  viewer: Viewer | null
}

export interface HistoryPort {
  push(index: number): void
  replace(index: number): void
  /** history.back(); the page then calls `popTo` from its popstate handler. */
  back(): void
  /** history.go(delta), negative = back. */
  go(delta: number): void
}

export interface NavSnapshot {
  path: string
  viewer: Viewer | null
  /** Back would do something here (a folder above, or a viewer to close). */
  canBack: boolean
}

type Listener = () => void

export class FilesNavigator {
  private stack: Item[]
  private idx: number
  private listeners: Listener[] = []
  private snap: NavSnapshot

  /** `start` opens with all its ancestors on the stack (and in the history). */
  constructor(start: string, private readonly hist: HistoryPort | null) {
    this.stack = ancestors(start).map((p) => ({ path: p, viewer: null }))
    this.idx = this.stack.length - 1
    if (hist) {
      hist.replace(0)
      for (let i = 1; i < this.stack.length; i++) hist.push(i)
    }
    this.snap = this.compute()
  }

  private compute(): NavSnapshot {
    const top = this.stack[this.idx]
    return { path: top.path, viewer: top.viewer, canBack: this.idx > 0 }
  }

  private emit(): void {
    this.snap = this.compute()
    this.listeners.slice().forEach((l) => l())
  }

  get(): NavSnapshot {
    return this.snap
  }

  subscribe(fn: Listener): () => void {
    this.listeners.push(fn)
    return () => {
      const i = this.listeners.indexOf(fn)
      if (i >= 0) this.listeners.splice(i, 1)
    }
  }

  private push(item: Item): void {
    this.stack = this.stack.slice(0, this.idx + 1).concat([item])
    this.idx = this.stack.length - 1
    if (this.hist) this.hist.push(this.idx)
    this.emit()
  }

  /**
   * Opens a folder. A folder already below on the stack (a breadcrumb above, "up") is stepped back
   * to rather than stacked again, so Back keeps going up.
   */
  go(path: string): void {
    this.closeViewer(true)
    if (this.stack[this.idx].path === path) return
    for (let j = this.idx - 1; j >= 0; j--) {
      if (this.stack[j].path === path) {
        if (this.hist) this.hist.go(j - this.idx)
        else this.popTo(j)
        return
      }
    }
    this.push({ path, viewer: null })
  }

  openViewer(v: Viewer): void {
    const top = this.stack[this.idx]
    if (top.viewer) {
      // Already viewing: the next file replaces the viewer rather than stacking.
      this.stack[this.idx] = { path: top.path, viewer: v }
      this.emit()
      return
    }
    this.push({ path: top.path, viewer: v })
  }

  /** Paging inside the viewer: same history entry. */
  setViewerEntry(entry: Entry): void {
    const top = this.stack[this.idx]
    if (!top.viewer) return
    this.stack[this.idx] = { path: top.path, viewer: { entry, siblings: top.viewer.siblings } }
    this.emit()
  }

  /** Closes the viewer. `quiet` = no history step (the caller is about to push). */
  closeViewer(quiet = false): void {
    const top = this.stack[this.idx]
    if (!top.viewer) return
    if (quiet) {
      // The viewer's own history entry stays behind as a copy of the folder.
      this.stack[this.idx] = { path: top.path, viewer: null }
      this.emit()
      return
    }
    this.back()
  }

  /** One step back: closes the viewer or goes to the parent folder. False at the very top. */
  back(): boolean {
    if (this.idx <= 0) return false
    if (this.hist) this.hist.back()
    else this.popTo(this.idx - 1)
    return true
  }

  /** Back without history: a folder up, or the viewer closed. Used by the TV Back key too. */
  popTo(index: number): void {
    if (index < 0 || index >= this.stack.length || index === this.idx) return
    this.idx = index
    this.emit()
  }

}
