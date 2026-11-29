import { describe, expect, it } from 'vitest'
import type { Entry } from '../api/types'
import { FilesNavigator } from './files-nav'
import type { HistoryPort } from './files-nav'

const img = (n: string): Entry => ({ name: n, path: '/P/' + n, dir: false, size: 1, mtime: 't', kind: 'image', ext: 'jpg' })

/** A fake browser history: entries are stack indexes, `back` / `go` fire the popstate the page would. */
function fakeHistory(nav: () => FilesNavigator) {
  const log: string[] = []
  let at = -1
  const entries: number[] = []
  const move = (to: number) => {
    at = to
    nav().popTo(entries[at])
  }
  const port: HistoryPort = {
    replace: (i) => { entries[0] = i; at = 0; log.push('replace ' + i) },
    push: (i) => { entries.length = at + 1; entries.push(i); at++; log.push('push ' + i) },
    back: () => move(at - 1),
    go: (d) => move(at + d),
  }
  return { port, log, at: () => at }
}

describe('files navigator', () => {
  it('opens a deep link with its ancestors in the history', () => {
    let n!: FilesNavigator
    const h = fakeHistory(() => n)
    n = new FilesNavigator('/Videos/OBS', h.port)
    expect(n.get()).toMatchObject({ path: '/Videos/OBS', canBack: true })
    expect(h.log).toEqual(['replace 0', 'push 1', 'push 2'])
    n.back()
    expect(n.get().path).toBe('/Videos')
    n.back()
    expect(n.get()).toMatchObject({ path: '/', canBack: false })
    expect(n.back()).toBe(false)
  })

  it('goes into folders and back up', () => {
    let n!: FilesNavigator
    const h = fakeHistory(() => n)
    n = new FilesNavigator('/', h.port)
    n.go('/Videos')
    n.go('/Videos/OBS')
    expect(n.get().path).toBe('/Videos/OBS')
    n.back()
    expect(n.get().path).toBe('/Videos')
  })

  it('a breadcrumb above steps back instead of stacking', () => {
    let n!: FilesNavigator
    const h = fakeHistory(() => n)
    n = new FilesNavigator('/', h.port)
    n.go('/A')
    n.go('/A/B')
    n.go('/A/B/C')
    n.go('/A')
    expect(n.get().path).toBe('/A')
    expect(h.at()).toBe(1)
    n.back()
    expect(n.get().path).toBe('/')
  })

  it('opens a viewer on top, pages inside it, and Back closes it', () => {
    let n!: FilesNavigator
    const h = fakeHistory(() => n)
    n = new FilesNavigator('/P', h.port)
    const a = img('a.jpg')
    const b = img('b.jpg')
    n.openViewer({ entry: a, siblings: [a, b] })
    expect(n.get().viewer!.entry.name).toBe('a.jpg')
    const before = h.at()
    n.setViewerEntry(b)
    expect(n.get().viewer!.entry.name).toBe('b.jpg')
    expect(h.at()).toBe(before)
    n.back()
    expect(n.get()).toMatchObject({ path: '/P', viewer: null })
    n.back()
    expect(n.get().path).toBe('/')
  })

  it('going to a folder from a viewer closes the viewer', () => {
    let n!: FilesNavigator
    const h = fakeHistory(() => n)
    n = new FilesNavigator('/P', h.port)
    const a = img('a.jpg')
    n.openViewer({ entry: a, siblings: [a] })
    n.go('/Q')
    expect(n.get()).toMatchObject({ path: '/Q', viewer: null })
  })

  it('works without history (TV): its own stack', () => {
    const n = new FilesNavigator('/', null)
    n.go('/A')
    const a = img('a.jpg')
    n.openViewer({ entry: a, siblings: [a] })
    expect(n.get().viewer).not.toBeNull()
    expect(n.back()).toBe(true)
    expect(n.get()).toMatchObject({ path: '/A', viewer: null })
    expect(n.back()).toBe(true)
    expect(n.back()).toBe(false)
  })

  it('notifies subscribers', () => {
    const n = new FilesNavigator('/', null)
    let calls = 0
    const off = n.subscribe(() => calls++)
    n.go('/A')
    n.go('/A')
    expect(calls).toBe(1)
    off()
    n.go('/B')
    expect(calls).toBe(1)
  })
})
