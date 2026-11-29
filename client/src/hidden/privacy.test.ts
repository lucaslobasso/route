import { afterEach, describe, expect, it } from 'vitest'
import type { RecentItem } from '../files/recent'
import {
  clearMemory, inRoots, isHiddenPath, memoryGet, memorySet, sessionTitle, setHiddenRoots, stripHiddenRecent, stripHiddenResume,
} from './privacy'

const item = (path: string): RecentItem => ({ path, name: path.split('/').pop() || '', kind: 'video', ext: 'mp4', size: 1, mtime: '', at: 1 })

afterEach(() => {
  setHiddenRoots([])
  clearMemory()
})

describe('hidden privacy filters', () => {
  it('knows hidden paths by root name (ignoring case, names with spaces)', () => {
    setHiddenRoots(['Secret Stuff'])
    expect(isHiddenPath('/Secret Stuff/a.mp4')).toBe(true)
    expect(isHiddenPath('/secret stuff')).toBe(true)
    expect(isHiddenPath('/Secret')).toBe(false)
    expect(isHiddenPath('/Videos/Secret Stuff/a.mp4')).toBe(false)
    expect(isHiddenPath('/')).toBe(false)
    expect(inRoots('/A/b', ['a'])).toBe(true)
  })

  it('keeps hidden files out of Recent and Continue', () => {
    setHiddenRoots(['Secret Stuff'])
    const list = [item('/Videos/a.mp4'), item('/Secret Stuff/b.mp4'), item('/Pictures/c.jpg')]
    expect(stripHiddenRecent(list).map((r) => r.path)).toEqual(['/Videos/a.mp4', '/Pictures/c.jpg'])
    const resume = { '/Videos/a.mp4': { position: 10, duration: 100, at: 1 }, '/Secret Stuff/b.mp4': { position: 10, duration: 100, at: 1 } }
    expect(Object.keys(stripHiddenResume(resume))).toEqual(['/Videos/a.mp4'])
  })

  it('changes nothing before any hidden root is known', () => {
    const list = [item('/Videos/a.mp4')]
    expect(stripHiddenRecent(list)).toBe(list)
  })

  it('keeps hidden folder prefs in memory only, cleared on lock', () => {
    memorySet('folder./Secret Stuff', { view: 'grid' })
    expect(memoryGet('folder./Secret Stuff')).toEqual({ view: 'grid' })
    clearMemory()
    expect(memoryGet('folder./Secret Stuff')).toBeNull()
  })

  it('never names a hidden file in the Media Session', () => {
    setHiddenRoots(['Secret Stuff'])
    expect(sessionTitle('/Secret Stuff/sub/memo.m4a', 'memo.m4a')).toEqual({ title: 'Route', artist: '' })
    expect(sessionTitle('/Music/Live/song.m4a', 'song.m4a')).toEqual({ title: 'song.m4a', artist: 'Live' })
  })
})

describe('store with hidden roots', () => {
  it('never writes hidden paths to localStorage', async () => {
    const mem: { [k: string]: string } = {}
    const fake = {
      getItem: (k: string) => (k in mem ? mem[k] : null),
      setItem: (k: string, v: string) => { mem[k] = v },
      removeItem: (k: string) => { delete mem[k] },
    }
    const g = globalThis as unknown as { localStorage?: typeof fake }
    const prev = g.localStorage
    g.localStorage = fake
    try {
      const store = await import('../store')
      setHiddenRoots(['Secret Stuff'])
      store.saveRecent([item('/Secret Stuff/b.mp4'), item('/Videos/a.mp4')])
      store.saveResumeMap({ '/Secret Stuff/b.mp4': { position: 10, duration: 100, at: 1 } })
      store.saveFolderPrefs('/Secret Stuff/sub', { view: 'grid', sort: 'date', order: 'desc', hidden: false })
      expect(JSON.stringify(mem)).not.toContain('Secret')
      expect(store.loadRecent().map((r) => r.path)).toEqual(['/Videos/a.mp4'])
      expect(store.loadFolderPrefs('/Secret Stuff/sub', store.DEFAULT_VIEW).view).toBe('grid')
      clearMemory()
      expect(store.loadFolderPrefs('/Secret Stuff/sub', store.DEFAULT_VIEW).view).toBe('list')
    } finally {
      g.localStorage = prev
    }
  })
})
