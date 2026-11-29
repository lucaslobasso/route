import { describe, expect, it } from 'vitest'
import type { TrashItem } from '../api/types'
import { daysLeft, matchTrash } from './trash'
import { nameProblem } from './paths'

const t = (id: string, originalPath: string, deletedAt: string): TrashItem => ({ id, name: id, originalPath, deletedAt, size: 1, dir: false })

describe('trash', () => {
  it('finds the entries a delete just made, newest per path', () => {
    const items = [
      t('old', '/V/a.mp4', '2026-11-01T00:00:00Z'),
      t('new', '/V/a.mp4', '2026-11-29T00:00:00Z'),
      t('b', '/V/b.mp4', '2026-11-29T00:00:00Z'),
      t('other', '/V/c.mp4', '2026-11-29T00:00:00Z'),
    ]
    expect(matchTrash(items, ['/V/a.mp4', '/V/b.mp4']).map((x) => x.id)).toEqual(['new', 'b'])
    expect(matchTrash(items, ['/V/zzz'])).toEqual([])
  })
  it('counts the days before the 30 day purge', () => {
    const now = Date.parse('2026-11-29T12:00:00Z')
    expect(daysLeft('2026-11-29T00:00:00Z', now)).toBe(30)
    expect(daysLeft('2026-11-19T00:00:00Z', now)).toBe(20)
    expect(daysLeft('2026-01-01T00:00:00Z', now)).toBe(0)
  })
})

describe('names', () => {
  it('rejects names the server would refuse', () => {
    expect(nameProblem('')).toBeNull()
    expect(nameProblem('ok name.txt')).toBeNull()
    expect(nameProblem('a/b')).toMatch(/cannot contain/)
    expect(nameProblem('a:b')).toMatch(/cannot contain/)
    expect(nameProblem('..')).toMatch(/valid/)
  })
})
