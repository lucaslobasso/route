import { describe, expect, it } from 'vitest'
import { NO_SELECTION, allSelected, isSelected, selectionReducer as r } from './selection'

describe('selection', () => {
  it('long-press enters select mode with that item', () => {
    const s = r(NO_SELECTION, { type: 'enter', path: '/a' })
    expect(s).toEqual({ on: true, paths: ['/a'] })
    expect(r(s, { type: 'enter', path: '/a' }).paths).toEqual(['/a'])
  })
  it('toggles, and deselecting the last item leaves select mode', () => {
    let s = r(NO_SELECTION, { type: 'toggle', path: '/a' })
    s = r(s, { type: 'toggle', path: '/b' })
    expect(s.paths).toEqual(['/a', '/b'])
    s = r(s, { type: 'toggle', path: '/a' })
    expect(s.paths).toEqual(['/b'])
    expect(r(s, { type: 'toggle', path: '/b' })).toEqual(NO_SELECTION)
  })
  it('selects all and none', () => {
    const s = r(NO_SELECTION, { type: 'all', paths: ['/a', '/b'] })
    expect(allSelected(s, ['/a', '/b'])).toBe(true)
    expect(allSelected(s, ['/a', '/b', '/c'])).toBe(false)
    expect(r(s, { type: 'none' })).toEqual({ on: true, paths: [] })
    expect(r(s, { type: 'exit' })).toEqual(NO_SELECTION)
    expect(r(NO_SELECTION, { type: 'all', paths: [] })).toEqual(NO_SELECTION)
  })
  it('prunes paths that vanished after a reload', () => {
    const s = r(NO_SELECTION, { type: 'all', paths: ['/a', '/b'] })
    expect(r(s, { type: 'prune', paths: ['/b', '/c'] }).paths).toEqual(['/b'])
    expect(r(s, { type: 'prune', paths: [] })).toEqual(NO_SELECTION)
    expect(r(s, { type: 'prune', paths: ['/a', '/b'] })).toBe(s)
    expect(isSelected(s, '/a')).toBe(true)
  })
})
