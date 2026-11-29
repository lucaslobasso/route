import { afterEach, describe, expect, it } from 'vitest'
import {
  fileUrl, setBase, setDeviceKey, setHiddenToken, setMediaToken, spriteImageUrl, streamUrl, thumbUrl, withHiddenToken, zipUrl,
} from './route'

afterEach(() => {
  setBase('')
  setDeviceKey(null)
  setMediaToken(null)
  setHiddenToken(null)
})

describe('hidden token on media URLs', () => {
  it('adds ?ht= to every media URL while the Hidden page is unlocked, and nothing after', () => {
    setHiddenToken('tok-_A')
    const ht = 'ht=tok-_A'
    expect(fileUrl('/Secret Stuff/a b.jpg')).toBe('/api/file?path=%2FSecret%20Stuff%2Fa%20b.jpg&' + ht)
    expect(fileUrl('/Secret Stuff/a.jpg', true)).toBe('/api/file?path=%2FSecret%20Stuff%2Fa.jpg&download=1&' + ht)
    expect(thumbUrl('/Secret Stuff/a.jpg', 512)).toBe('/api/thumb?path=%2FSecret%20Stuff%2Fa.jpg&size=512&' + ht)
    expect(zipUrl(['/Secret Stuff/x'])).toBe('/api/zip?path=%2FSecret%20Stuff%2Fx&' + ht)
    expect(streamUrl('/Secret Stuff/v.mkv', { client: 'web' })).toBe('/api/stream?path=%2FSecret%20Stuff%2Fv.mkv&client=web&' + ht)
    expect(spriteImageUrl('/Secret Stuff/v.mp4')).toBe('/api/sprite.jpg?path=%2FSecret%20Stuff%2Fv.mp4&' + ht)
    setHiddenToken(null)
    expect(fileUrl('/Videos/a.jpg')).toBe('/api/file?path=%2FVideos%2Fa.jpg')
  })

  it('goes after the TV media token', () => {
    setMediaToken('m')
    setHiddenToken('h+/')
    expect(thumbUrl('/S/a.jpg')).toBe('/api/thumb?path=%2FS%2Fa.jpg&size=256&tt=m&ht=h%2B%2F')
  })

  it('withHiddenToken is a no-op without a token', () => {
    expect(withHiddenToken('/x', null)).toBe('/x')
    expect(withHiddenToken('/x', 'a')).toBe('/x?ht=a')
    expect(withHiddenToken('/x?y=1', 'a')).toBe('/x?y=1&ht=a')
  })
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
