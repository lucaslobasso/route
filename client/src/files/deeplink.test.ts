import { describe, expect, it } from 'vitest'
import type { Entry } from '../api/types'
import { openPlayLink, playPath } from './deeplink'

const play = (id: string) => JSON.stringify({ a: 'play', id })
const entry = (path: string): Entry => ({ name: path.split('/').pop()!, path, dir: false, size: 1, mtime: '', kind: 'video', ext: 'mp4' })

describe('playPath', () => {
  it('reads a play link', () => {
    expect(playPath(play('/Videos/Shows/ep1.mp4'))).toBe('/Videos/Shows/ep1.mp4')
    expect(playPath(play('/Videos//a.mp4'))).toBe('/Videos/a.mp4')
  })
  it('rejects everything else', () => {
    for (const d of [null, undefined, '', 'nope', '[]', JSON.stringify({ a: 'open', id: '/V/a.mp4' }), JSON.stringify({ a: 'play' }),
      play('Videos/a.mp4'), play('/Videos'), play('/'), play('/Videos/../x.mp4'), play('/V\\a.mp4')]) expect(playPath(d as any)).toBeNull()
  })
})

describe('openPlayLink', () => {
  const mk = (list: () => Promise<Entry[]>) => {
    const log: string[] = []
    return {
      log,
      deps: {
        prepare: () => log.push('prepare'),
        openFolder: (d: string) => log.push('folder ' + d),
        list,
        open: (e: Entry, s: Entry[]) => log.push(`open ${e.path} of ${s.length}`),
        notFound: (p: string) => log.push('missing ' + p),
      },
    }
  }
  it('opens the folder, then the file with its siblings', async () => {
    const a = entry('/Videos/S/a.mp4'), b = entry('/Videos/S/b.mp4')
    const t = mk(async () => [a, b])
    expect(await openPlayLink('/Videos/S/b.mp4', t.deps)).toBe(true)
    expect(t.log).toEqual(['prepare', 'folder /Videos/S', 'open /Videos/S/b.mp4 of 2'])
  })
  it('reports a missing file or folder', async () => {
    const t = mk(async () => [entry('/Videos/S/a.mp4')])
    expect(await openPlayLink('/Videos/S/gone.mp4', t.deps)).toBe(false)
    expect(t.log[t.log.length - 1]).toBe('missing /Videos/S/gone.mp4')
    const u = mk(() => Promise.reject(new Error('404')))
    expect(await openPlayLink('/Videos/S/a.mp4', u.deps)).toBe(false)
    expect(u.log[u.log.length - 1]).toBe('missing /Videos/S/a.mp4')
  })
})
