import { describe, expect, it } from 'vitest'
import { normalizeServer, originBase } from './server'

describe('server address', () => {
  it('adds http:// and the default port', () => {
    expect(normalizeServer('192.168.1.20')).toBe('http://192.168.1.20:7338')
    expect(normalizeServer(' http://nas.local:9000/ ')).toBe('http://nas.local:9000')
    expect(normalizeServer('')).toBe('')
  })
  it('uses the page origin over http(s) and asks on file://', () => {
    expect(originBase('https:')).toBe('')
    expect(originBase('file:')).toBeNull()
  })
})
