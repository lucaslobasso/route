import { describe, expect, it } from 'vitest'
import type { Entry } from '../api/types'
import { DEFAULT_PREFS, compareNames, parsePrefs, pickSort, sortEntries } from './sort'
import { formatClock, formatDate, formatSize, percent } from './format'

const e = (name: string, o: Partial<Entry> = {}): Entry => ({ name, path: '/R/' + name, dir: false, size: 1, mtime: '2026-01-01T00:00:00Z', kind: 'other', ext: name.split('.').pop() || '', ...o })

describe('sort', () => {
  it('compares names naturally', () => {
    expect(compareNames('clip 2', 'clip 10')).toBeLessThan(0)
    expect(compareNames('B', 'a')).toBeGreaterThan(0)
    expect(compareNames('a', 'a')).toBe(0)
  })
  it('puts folders first for every key and order', () => {
    const list = [e('b.txt'), e('a', { dir: true }), e('c.txt'), e('z', { dir: true })]
    for (const key of ['name', 'date', 'size', 'type'] as const)
      for (const order of ['asc', 'desc'] as const)
        expect(sortEntries(list, key, order).slice(0, 2).every((x) => x.dir)).toBe(true)
  })
  it('sorts by size, date and type, both ways', () => {
    const list = [e('a.mp4', { size: 5, mtime: '2026-03-01T00:00:00Z' }), e('b.jpg', { size: 9, mtime: '2026-01-01T00:00:00Z' }), e('c.avi', { size: 1, mtime: '2026-02-01T00:00:00Z' })]
    expect(sortEntries(list, 'size', 'asc').map((x) => x.name)).toEqual(['c.avi', 'a.mp4', 'b.jpg'])
    expect(sortEntries(list, 'size', 'desc').map((x) => x.name)).toEqual(['b.jpg', 'a.mp4', 'c.avi'])
    expect(sortEntries(list, 'date', 'desc').map((x) => x.name)).toEqual(['a.mp4', 'c.avi', 'b.jpg'])
    expect(sortEntries(list, 'type', 'asc').map((x) => x.name)).toEqual(['c.avi', 'b.jpg', 'a.mp4'])
  })
  it('flips the order on the same key and starts sensibly on a new one', () => {
    expect(pickSort(DEFAULT_PREFS, 'name').order).toBe('desc')
    expect(pickSort(DEFAULT_PREFS, 'date')).toMatchObject({ sort: 'date', order: 'desc' })
    expect(pickSort(DEFAULT_PREFS, 'type')).toMatchObject({ sort: 'type', order: 'asc' })
  })
  it('reads stored prefs defensively', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS)
    expect(parsePrefs({ view: 'grid', sort: 'nope', order: 'desc', hidden: 'x' })).toEqual({ ...DEFAULT_PREFS, view: 'grid', order: 'desc' })
    expect(parsePrefs({}, { ...DEFAULT_PREFS, view: 'grid' }).view).toBe('grid')
  })
})

describe('format', () => {
  it('formats sizes, clocks and dates', () => {
    expect(formatSize(0)).toBe('0 B')
    expect(formatSize(999)).toBe('999 B')
    expect(formatSize(1536)).toBe('1.50 KB')
    expect(formatSize(5 * 1024 * 1024 * 1024)).toBe('5.00 GB')
    expect(formatClock(75)).toBe('1:15')
    expect(formatClock(3725)).toBe('1:02:05')
    expect(formatClock(NaN)).toBe('0:00')
    expect(percent(1, 4)).toBe(25)
    expect(percent(1, 0)).toBe(0)
    const now = Date.parse('2026-11-29T12:00:00Z')
    expect(formatDate('2026-11-28T20:01:33Z', now)).toMatch(/^2[89] Nov$/)
    expect(formatDate('2025-02-03T12:00:00Z', now)).toBe('3 Feb 2025')
  })
})
