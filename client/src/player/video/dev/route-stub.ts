// Stand-in for src/api/route.ts in the dev harness only (aliased by vite.harness.config.mjs).
// Media come from the harness's public dir; see harness.tsx for the files it expects.

import type { Probe, Resume, Sprite } from '../../../api/types'

const qs = new URLSearchParams(location.search)
const name = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const log = (...a: unknown[]) => {
  ;(window as unknown as { __calls: unknown[] }).__calls.push(a)
  console.log('[stub]', ...a)
}
;(window as unknown as { __calls: unknown[] }).__calls = []

const PROBES: { [file: string]: Probe } = {
  'land.webm': {
    duration: 60, container: 'webm', video: { codec: 'vp9', width: 1280, height: 720, fps: 30, rotation: 0 },
    audio: [{ index: 1, codec: 'opus', channels: 2, lang: 'eng' }, { index: 2, codec: 'opus', channels: 2, lang: 'jpn' }],
    subtitles: [], directPlay: { web: true, tizen: false },
  },
  'port.webm': {
    duration: 40, container: 'webm', video: { codec: 'vp9', width: 720, height: 1280, fps: 30, rotation: 0 },
    audio: [], subtitles: [], directPlay: { web: true, tizen: false },
  },
}
const SPRITES: { [file: string]: Sprite } = {
  'land.webm': { url: '/land-sprite.jpg', interval: 2, cols: 10, rows: 3, width: 160, height: 90, count: 30 },
  'port.webm': { url: '/port-sprite.jpg', interval: 2, cols: 10, rows: 2, width: 160, height: 284, count: 20 },
}

export const fileUrl = (path: string) => '/' + name(path)
export const streamUrl = (path: string, opts: { client: 'web' | 'tizen'; audio?: number; start?: number }) => {
  log('streamUrl', path, opts)
  return '/' + name(path)
}
export const probe = async (path: string): Promise<Probe> => PROBES[name(path)]
let spriteCalls = 0
export const sprite = async (path: string): Promise<Sprite | null> => {
  // First call answers "pending" like the real 202, to exercise the polling.
  return spriteCalls++ === 0 ? null : SPRITES[name(path)] || null
}
export const spriteImageUrl = (path: string) => '/' + name(path).replace('.webm', '-sprite.jpg')
export const getResume = async (path: string): Promise<Resume | null> => {
  const r = qs.get('resume')
  log('getResume', path)
  return r ? { position: Number(r), duration: 60, updated: '' } : null
}
export const putResume = async (path: string, position: number, duration: number): Promise<void> => {
  log('putResume', path, position, duration)
}
export const trim = async (path: string, start: number, end: number): Promise<{ path: string }> => {
  log('trim', path, start, end)
  return { path: path.replace(/\.webm$/, ' (clip).webm') }
}
export const rotate = async (path: string, degrees: number): Promise<void> => {
  log('rotate', path, degrees)
}
