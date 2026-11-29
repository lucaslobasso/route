import { describe, expect, it } from 'vitest'
import { ApiError } from '../api/types'
import type { Conflict } from '../api/types'
import { choiceToConflict, conflictSummary, conflictsOf, withConflicts } from './conflict'

const clash = (paths: string[]) => new ApiError(409, 'conflict', 'exists', { conflicts: paths })

describe('conflict prompt', () => {
  it('reads the 409 body', () => {
    expect(conflictsOf(clash(['/A/x']))).toEqual(['/A/x'])
    expect(conflictsOf(new ApiError(409, 'conflict', 'x'))).toEqual([])
    expect(conflictsOf(new ApiError(500, 'boom', 'x'))).toBeNull()
    expect(conflictsOf(new Error('x'))).toBeNull()
  })
  it('maps the choices', () => {
    expect(choiceToConflict('skip')).toBe('skip')
    expect(choiceToConflict('rename')).toBe('rename')
    expect(choiceToConflict('overwrite')).toBe('overwrite')
  })
  it('summarises names', () => {
    expect(conflictSummary(['/A/x', '/A/y'])).toBe('x, y')
    expect(conflictSummary(['/a/1', '/a/2', '/a/3', '/a/4', '/a/5'])).toBe('1, 2, 3 and 2 more')
  })
  it('does not ask when there is no conflict', async () => {
    const seen: Conflict[] = []
    const out = await withConflicts(async (c) => { seen.push(c); return 'ok' }, async () => { throw new Error('asked') })
    expect(out).toBe('ok')
    expect(seen).toEqual(['fail'])
  })
  it('asks on 409 and reruns with the choice', async () => {
    const seen: Conflict[] = []
    const run = async (c: Conflict) => { seen.push(c); if (c === 'fail') throw clash(['/A/x']); return 'done' }
    expect(await withConflicts(run, async () => 'rename')).toBe('done')
    expect(seen).toEqual(['fail', 'rename'])
  })
  it('cancel stops without a second call', async () => {
    const seen: Conflict[] = []
    const run = async (c: Conflict) => { seen.push(c); throw clash(['/A/x']) }
    expect(await withConflicts(run, async () => 'cancel')).toBeNull()
    expect(seen).toEqual(['fail'])
  })
  it('passes other errors through', async () => {
    await expect(withConflicts(async () => { throw new ApiError(403, 'ro', 'read-only') }, async () => 'skip')).rejects.toThrow('read-only')
  })
})
