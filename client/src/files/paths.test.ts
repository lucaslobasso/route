import { describe, expect, it } from 'vitest'
import { ancestors, baseName, crumbs, invalidTarget, isInside, join, middleEllipsis, normalize, parentPath, rootOf, splitName } from './paths'

describe('paths', () => {
  it('builds crumbs from the roots list down', () => {
    expect(crumbs('/')).toEqual([{ name: 'Folders', path: '/' }])
    expect(crumbs('/Videos/OBS')).toEqual([
      { name: 'Folders', path: '/' }, { name: 'Videos', path: '/Videos' }, { name: 'OBS', path: '/Videos/OBS' },
    ])
  })
  it('lists the ancestors a deep link opens with', () => {
    expect(ancestors('/A/B/C')).toEqual(['/', '/A', '/A/B', '/A/B/C'])
    expect(ancestors('/')).toEqual(['/'])
  })
  it('goes up, joins and names', () => {
    expect(parentPath('/A/B')).toBe('/A')
    expect(parentPath('/A')).toBe('/')
    expect(parentPath('/')).toBe('/')
    expect(join('/', 'A')).toBe('/A')
    expect(join('/A/', 'b.txt')).toBe('/A/b.txt')
    expect(baseName('/A/b.txt')).toBe('b.txt')
    expect(rootOf('/Videos/OBS')).toBe('/Videos')
    expect(rootOf('/')).toBe('/')
    expect(normalize('//A//B/./')).toBe('/A/B')
  })
  it('tells what is inside a folder', () => {
    expect(isInside('/A/B', '/A')).toBe(true)
    expect(isInside('/A', '/A')).toBe(true)
    expect(isInside('/AB', '/A')).toBe(false)
    expect(isInside('/x', '/')).toBe(true)
  })
  it('splits names', () => {
    expect(splitName('clip.mkv')).toEqual({ stem: 'clip', ext: 'mkv' })
    expect(splitName('.hidden')).toEqual({ stem: '.hidden', ext: '' })
    expect(splitName('a.b.txt')).toEqual({ stem: 'a.b', ext: 'txt' })
    expect(splitName('noext')).toEqual({ stem: 'noext', ext: '' })
  })
  it('shortens long names in the middle and keeps the end', () => {
    expect(middleEllipsis('short.txt', 20)).toBe('short.txt')
    const s = middleEllipsis('A very long recording name from the phone 2026.m4a', 24)
    expect(s.length).toBeLessThanOrEqual(24)
    expect(s).toContain('…')
    expect(s.endsWith('2026.m4a')).toBe(true)
    expect(s.startsWith('A very')).toBe(true)
  })
  it('rejects bad move / copy targets', () => {
    expect(invalidTarget(['/A/x'], '/', 'move')).toMatch(/inside/)
    expect(invalidTarget(['/A'], '/A/sub', 'move')).toMatch(/itself/)
    expect(invalidTarget(['/A'], '/A', 'copy')).toMatch(/itself/)
    expect(invalidTarget(['/A/x'], '/A', 'move')).toMatch(/Already/)
    expect(invalidTarget(['/A/x'], '/A', 'copy')).toBeNull()
    expect(invalidTarget(['/A/x'], '/B', 'move')).toBeNull()
  })
})
