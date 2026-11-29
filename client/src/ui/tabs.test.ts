import { describe, expect, it } from 'vitest'
import { barOrder, navItems, startState } from './tabs'

describe('tabs', () => {
  it('opens on Files by default', () => {
    expect(startState('')).toEqual({ tab: 'files', path: null })
    expect(startState('?tab=search').tab).toBe('search')
    expect(startState('?tab=nope').tab).toBe('files')
  })
  it('reads a ?path= deep link', () => {
    expect(startState('?path=%2FVideos%2FOBS')).toEqual({ tab: 'files', path: '/Videos/OBS' })
    expect(startState('?path=Videos').path).toBeNull()
    expect(startState('?path=%E0%A4%A').path).toBeNull()
  })
  it('keeps the phone bar order Files, Recent, Search, Settings', () => {
    expect(barOrder(navItems())).toEqual(['files', 'recent', 'search', 'settings'])
  })
})
