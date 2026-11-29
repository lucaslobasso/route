import { describe, expect, it } from 'vitest'
import source from '../../public/sw.js?raw'
import { SW_BUILD_PLACEHOLDER, buildId, stampServiceWorker } from './sw-version'

// public/sw.js is plain JS served as-is; load its pure helpers the way a worker would see them.
interface SwExports {
  classify: (p: string, m: string, same: boolean, mode?: string, search?: string) => string
  staleCaches: (names: string[], current: string) => string[]
  SHELL_CACHE: string
}
function load(src: string): SwExports {
  const mod = { exports: {} as SwExports }
  new Function('module', src)(mod)
  return mod.exports
}
const { classify, staleCaches } = load(source)

describe('service worker routing', () => {
  it('leaves the API, files, thumbnails, the TV bundle and other origins to the network', () => {
    expect(classify('/api/ls', 'GET', true)).toBe('network')
    expect(classify('/api/file', 'GET', true)).toBe('network')
    expect(classify('/api/thumb', 'GET', true)).toBe('network')
    expect(classify('/api/ops', 'POST', true)).toBe('network')
    expect(classify('/tv/manifest.json', 'GET', true)).toBe('network')
    expect(classify('/assets/app.js', 'GET', false)).toBe('network')
  })

  it('loads pages from the network first (a cached index names files a deploy removed)', () => {
    expect(classify('/', 'GET', true, 'navigate')).toBe('page')
    expect(classify('/files', 'GET', true, 'navigate')).toBe('page')
    expect(classify('/api/ls', 'GET', true, 'navigate')).toBe('network')
  })

  it('never caches anything that carries a hidden token (?ht=)', () => {
    expect(classify('/api/file', 'GET', true, undefined, '?path=%2FSecret%20Stuff%2Fa.jpg&ht=abc')).toBe('network')
    expect(classify('/api/thumb', 'GET', true, undefined, '?ht=abc&path=x')).toBe('network')
    // even a URL that would otherwise be a shell file
    expect(classify('/assets/app.js', 'GET', true, undefined, '?ht=abc')).toBe('network')
    expect(classify('/assets/app.js', 'GET', true, undefined, '?what=1')).toBe('shell')
    expect(classify('/assets/app.js', 'GET', true, undefined, '?xht=1')).toBe('shell')
  })

  it('treats the app files as the shell', () => {
    expect(classify('/', 'GET', true)).toBe('shell')
    expect(classify('/assets/index-abc.js', 'GET', true)).toBe('shell')
    expect(classify('/manifest.webmanifest', 'GET', true)).toBe('shell')
  })
})

describe('service worker cache per build', () => {
  it('names the shell cache after the build the build step stamps in', () => {
    expect(source).toContain(SW_BUILD_PLACEHOLDER)
    const built = load(stampServiceWorker(source, 'abc1234'))
    expect(built.SHELL_CACHE).toBe('route-shell-abc1234')
    expect(() => stampServiceWorker('var x = 1', 'abc')).toThrow()
  })

  it('purges older shell caches on activate', () => {
    const names = ['route-shell-v1', 'route-shell-old0001', 'route-shell-new0002', 'other-app']
    expect(staleCaches(names, 'route-shell-new0002')).toEqual(['route-shell-v1', 'route-shell-old0001'])
  })

  it('derives a stable build id from the output file names', () => {
    const a = buildId(['assets/index-AAA.js', 'index.html', 'assets/index-BBB.css'])
    expect(a).toMatch(/^[0-9a-z]{7}$/)
    expect(buildId(['index.html', 'assets/index-BBB.css', 'assets/index-AAA.js'])).toBe(a)
    expect(buildId(['assets/index-AAC.js', 'index.html', 'assets/index-BBB.css'])).not.toBe(a)
  })
})
