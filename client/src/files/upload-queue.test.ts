import { describe, expect, it } from 'vitest'
import { EMPTY_QUEUE, nextToStart, planUploads, queueReducer as r, summarize } from './upload-queue'
import type { QueueState } from './upload-queue'

const add = (s: QueueState, n: number): QueueState =>
  r(s, { type: 'add', files: Array.from({ length: n }, (_, i) => ({ name: 'f' + i, size: 100, dir: '/V', baseDir: '/V' })) })

describe('upload queue', () => {
  it('adds queued items with ids', () => {
    const s = add(EMPTY_QUEUE, 2)
    expect(s.items.map((i) => [i.id, i.state])).toEqual([[1, 'queued'], [2, 'queued']])
    expect(add(s, 1).items[2].id).toBe(3)
  })
  it('runs one at a time by default', () => {
    let s = add(EMPTY_QUEUE, 3)
    expect(nextToStart(s).map((i) => i.id)).toEqual([1])
    s = r(s, { type: 'start', id: 1 })
    expect(nextToStart(s)).toEqual([])
    expect(nextToStart(s, 2).map((i) => i.id)).toEqual([2])
    s = r(s, { type: 'done', id: 1, path: '/V/f0' })
    expect(nextToStart(s).map((i) => i.id)).toEqual([2])
  })
  it('moves queued -> uploading -> done, progress only forward', () => {
    let s = add(EMPTY_QUEUE, 1)
    s = r(s, { type: 'start', id: 1 })
    s = r(s, { type: 'progress', id: 1, loaded: 60 })
    s = r(s, { type: 'progress', id: 1, loaded: 30 })
    expect(s.items[0].loaded).toBe(60)
    s = r(s, { type: 'progress', id: 1, loaded: 500 })
    expect(s.items[0].loaded).toBe(100)
    s = r(s, { type: 'done', id: 1, path: '/V/f0' })
    expect(s.items[0]).toMatchObject({ state: 'done', path: '/V/f0', loaded: 100 })
  })
  it('fails, retries and resumes from the loaded bytes', () => {
    let s = r(add(EMPTY_QUEUE, 1), { type: 'start', id: 1 })
    s = r(s, { type: 'progress', id: 1, loaded: 40 })
    s = r(s, { type: 'fail', id: 1, error: 'offline' })
    expect(s.items[0]).toMatchObject({ state: 'error', error: 'offline' })
    s = r(s, { type: 'retry', id: 1 })
    expect(s.items[0]).toMatchObject({ state: 'queued', loaded: 40, error: undefined })
    expect(r(s, { type: 'retry', id: 1 })).toEqual(s)
  })
  it('cancels waiting and running items, and retries a cancelled one', () => {
    let s = add(EMPTY_QUEUE, 2)
    s = r(s, { type: 'start', id: 1 })
    s = r(s, { type: 'cancel', id: 1 })
    s = r(s, { type: 'cancel', id: 2 })
    expect(s.items.map((i) => i.state)).toEqual(['cancelled', 'cancelled'])
    expect(r(s, { type: 'retry', id: 2 }).items[1].state).toBe('queued')
    expect(r(s, { type: 'done', id: 1, path: '/x' }).items[0].state).toBe('cancelled')
  })
  it('summarises without the cancelled ones', () => {
    let s = add(EMPTY_QUEUE, 4)
    s = r(s, { type: 'start', id: 1 })
    s = r(s, { type: 'done', id: 1, path: '/a' })
    s = r(s, { type: 'start', id: 2 })
    s = r(s, { type: 'progress', id: 2, loaded: 50 })
    s = r(s, { type: 'cancel', id: 4 })
    expect(summarize(s)).toMatchObject({ total: 3, done: 1, active: 1, waiting: 1, failed: 0, loaded: 150, size: 300, percent: 50, busy: true })
    s = r(s, { type: 'clear' })
    expect(s.items.map((i) => i.id)).toEqual([2, 3])
  })
  it('plans plain files into the folder', () => {
    const p = planUploads('/V', [{ name: 'a.mp4', size: 1 }])
    expect(p.files[0]).toMatchObject({ dir: '/V', baseDir: '/V', source: 0 })
    expect(p.mkdirs).toEqual([])
  })
  it('plans a folder upload: folders to create first, files in their folder', () => {
    const p = planUploads('/V', [
      { name: 'a.jpg', size: 1, relativePath: 'Trip/a.jpg' },
      { name: 'b.jpg', size: 2, relativePath: 'Trip/day 2/b.jpg' },
      { name: 'c.jpg', size: 3, relativePath: 'Trip/day 2/c.jpg' },
    ])
    expect(p.mkdirs).toEqual(['/V/Trip', '/V/Trip/day 2'])
    expect(p.files.map((f) => f.dir)).toEqual(['/V/Trip', '/V/Trip/day 2', '/V/Trip/day 2'])
    expect(p.files.every((f) => f.baseDir === '/V')).toBe(true)
  })
  it('plans into the top of a root', () => {
    expect(planUploads('/', [{ name: 'a', size: 1, relativePath: 'X/a' }]).mkdirs).toEqual(['/X'])
  })
})
