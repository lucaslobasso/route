import { describe, expect, it } from 'vitest'
import type { Entry } from '../api/types'
import { MAX_RECENT, MAX_RESUME, addRecent, continueItems, removeRecent, sanitizeRecent, setLocalResume } from './recent'
import type { RecentItem } from './recent'
import { hasThumb, imageNeedsThumb, siblingsOf, viewerKind } from './kinds'
import { gridColumns, windowOf } from './virtual'

const e = (name: string, kind: Entry['kind'] = 'video'): Entry => ({ name, path: '/V/' + name, dir: false, size: 1, mtime: 't', kind, ext: 'x' })

describe('recent', () => {
  it('puts the newest first and moves repeats to the front', () => {
    let l: RecentItem[] = []
    l = addRecent(l, e('a'), 1)
    l = addRecent(l, e('b'), 2)
    l = addRecent(l, e('a'), 3)
    expect(l.map((x) => x.name)).toEqual(['a', 'b'])
    expect(l[0].at).toBe(3)
  })
  it('keeps the last 50', () => {
    let l: RecentItem[] = []
    for (let i = 0; i < 60; i++) l = addRecent(l, e('f' + i), i)
    expect(l.length).toBe(MAX_RECENT)
    expect(l[0].name).toBe('f59')
    expect(removeRecent(l, '/V/f59').length).toBe(MAX_RECENT - 1)
  })
  it('sanitizes stored junk', () => {
    expect(sanitizeRecent('x')).toEqual([])
    expect(sanitizeRecent([null, { path: 1 }, { path: '/a', name: 'a' }])).toHaveLength(1)
  })
  it('records resume positions and clears finished ones', () => {
    let m = setLocalResume({}, '/V/a', 50, 100, 1)
    expect(m['/V/a']).toEqual({ position: 50, duration: 100, at: 1 })
    expect(setLocalResume(m, '/V/a', 96, 100, 2)['/V/a']).toBeUndefined()
    expect(setLocalResume(m, '/V/a', 2, 100, 2)['/V/a']).toBeUndefined()
    for (let i = 0; i < MAX_RESUME + 5; i++) m = setLocalResume(m, '/V/f' + i, 50, 100, 10 + i)
    expect(Object.keys(m).length).toBe(MAX_RESUME)
    expect(m['/V/a']).toBeUndefined()
  })
  it('lists Continue from recent items with a position, newest resume first', () => {
    let l: RecentItem[] = []
    l = addRecent(l, e('a'), 1)
    l = addRecent(l, e('b'), 2)
    l = addRecent(l, e('c', 'image'), 3)
    let m = setLocalResume({}, '/V/a', 30, 120, 10)
    m = setLocalResume(m, '/V/b', 60, 120, 5)
    m = setLocalResume(m, '/V/c', 60, 120, 20)
    const c = continueItems(l, m)
    expect(c.map((x) => x.item.name)).toEqual(['a', 'b'])
    expect(c[0].percent).toBe(25)
  })
})

describe('kinds', () => {
  it('picks the viewer', () => {
    expect(viewerKind(e('a', 'image'))).toBe('image')
    expect(viewerKind(e('a', 'archive'))).toBe('info')
    expect(viewerKind(e('a', 'pdf'))).toBe('pdf')
  })
  it('knows what browsers cannot show', () => {
    expect(imageNeedsThumb('HEIC')).toBe(true)
    expect(imageNeedsThumb('tiff')).toBe(true)
    expect(imageNeedsThumb('jpg')).toBe(false)
    expect(hasThumb(e('a', 'video'))).toBe(true)
    expect(hasThumb(e('a', 'text'))).toBe(false)
  })
  it('pages through the same kind in listing order', () => {
    const list = [e('a', 'image'), e('b', 'video'), e('c', 'image')]
    expect(siblingsOf(list[2], list).map((x) => x.name)).toEqual(['a', 'c'])
    expect(siblingsOf(e('z', 'image'), list).map((x) => x.name)).toEqual(['a', 'c', 'z'])
  })
})

describe('virtual window', () => {
  it('renders the rows in view plus overscan, and pads the rest', () => {
    const w = windowOf(1000, 1, 50, 5000, 500, 3)
    expect(w.start).toBe(97)
    expect(w.end).toBe(113)
    expect(w.padTop).toBe(97 * 50)
    expect(w.padBottom).toBe((1000 - 113) * 50)
  })
  it('handles grids and the ends', () => {
    const w = windowOf(2000, 4, 100, 0, 400, 1)
    expect(w).toMatchObject({ start: 0, end: 20, padTop: 0 })
    expect(w.padBottom).toBe((500 - 5) * 100)
    expect(windowOf(10, 1, 50, 99999, 500, 2).end).toBe(10)
    expect(windowOf(0, 1, 50, 0, 500, 2)).toEqual({ start: 0, end: 0, padTop: 0, padBottom: 0 })
  })
  it('counts grid columns', () => {
    expect(gridColumns(390, 120, 8)).toBe(3)
    expect(gridColumns(100, 120, 8)).toBe(2)
  })
})
