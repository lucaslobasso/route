import { afterEach, describe, expect, it } from 'vitest'
import { fileUrl, setBase, setDeviceKey, setMediaToken, spriteImageUrl, streamUrl, thumbUrl, zipUrl } from './route'

afterEach(() => {
  setBase('')
  setDeviceKey(null)
  setMediaToken(null)
})

describe('media URLs', () => {
  it('carry no token on the web (the cookie goes along) or in the Windows app (the host adds the header)', () => {
    expect(fileUrl('/Videos/a b.mp4')).toBe('/api/file?path=%2FVideos%2Fa%20b.mp4')
    expect(fileUrl('/Videos/a.mp4', true)).toBe('/api/file?path=%2FVideos%2Fa.mp4&download=1')
    expect(thumbUrl('/Pictures/p.jpg', 512)).toBe('/api/thumb?path=%2FPictures%2Fp.jpg&size=512')
    expect(zipUrl(['/Videos/a', '/Videos/b'])).toBe('/api/zip?path=%2FVideos%2Fa&path=%2FVideos%2Fb')
    expect(streamUrl('/Videos/a.mkv', { client: 'web' })).toBe('/api/stream?path=%2FVideos%2Fa.mkv&client=web')
    expect(spriteImageUrl('/Videos/a.mp4')).toBe('/api/sprite.jpg?path=%2FVideos%2Fa.mp4')
  })

  it('carry ?tt= on every media URL once the TV app has a media token', () => {
    setBase('http://nas:7338/')
    setDeviceKey('dk')
    setMediaToken('abc.def+/=')
    const tt = 'tt=abc.def%2B%2F%3D'
    expect(fileUrl('/Videos/a.mp4')).toBe('http://nas:7338/api/file?path=%2FVideos%2Fa.mp4&' + tt)
    expect(fileUrl('/Videos/a.mp4', true)).toContain('&download=1&' + tt)
    expect(thumbUrl('/Pictures/p.jpg')).toBe('http://nas:7338/api/thumb?path=%2FPictures%2Fp.jpg&size=256&' + tt)
    expect(zipUrl(['/Videos/a'])).toBe('http://nas:7338/api/zip?path=%2FVideos%2Fa&' + tt)
    expect(streamUrl('/Videos/a.mkv', { client: 'tizen', audio: 1, start: 12.7 })).toBe('http://nas:7338/api/stream?path=%2FVideos%2Fa.mkv&client=tizen&audio=1&start=12&' + tt)
    expect(spriteImageUrl('/Videos/a.mp4')).toBe('http://nas:7338/api/sprite.jpg?path=%2FVideos%2Fa.mp4&' + tt)
  })

  it('drops the token again when it is cleared', () => {
    setMediaToken('t')
    expect(fileUrl('/a/b')).toContain('tt=t')
    setMediaToken(null)
    expect(fileUrl('/a/b')).toBe('/api/file?path=%2Fa%2Fb')
  })
})

describe('request headers and credentials', () => {
  it('sends the device header with credentials omit, else include', async () => {
    const calls: { credentials?: string; headers?: Record<string, string> }[] = []
    const real = globalThis.fetch
    globalThis.fetch = (async (_u: unknown, init: { credentials?: string; headers?: Record<string, string> }) => {
      calls.push(init)
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch
    try {
      const api = await import('./route')
      await api.roots()
      api.setDeviceKey('dk')
      await api.roots()
    } finally {
      globalThis.fetch = real
    }
    expect(calls[0].credentials).toBe('include')
    expect(calls[0].headers?.['X-Transit-Device']).toBeUndefined()
    expect(calls[1].credentials).toBe('omit')
    expect(calls[1].headers?.['X-Transit-Device']).toBe('dk')
  })
})
