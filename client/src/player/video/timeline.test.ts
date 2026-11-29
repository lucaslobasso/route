import { describe, expect, it } from 'vitest'
import type { Probe } from '../../api/types'
import { canDirect, chooseSource, fileTime, fmtTime, frameStep, initialCurrentTime, planSeek, rangesOf, resumeAt, stepSpeed } from './timeline'

const u = {
  fileUrl: (p: string) => 'F:' + p,
  streamUrl: (p: string, o: { client: string; audio?: number; start?: number }) => 'S:' + p + ':' + o.client + ':' + o.audio + ':' + o.start,
}
const probe = (web: boolean, tizen: boolean, fps = 30): Probe => ({
  duration: 600, container: 'mov', video: { codec: 'hevc', width: 1080, height: 1920, fps, rotation: 0 },
  audio: [{ index: 1, codec: 'aac', channels: 2 }], subtitles: [], directPlay: { web, tizen },
})

describe('source choice', () => {
  it('plays direct when the probe allows it for the client', () => {
    expect(chooseSource(probe(true, false), { path: '/V/a.mp4', client: 'web', at: 42 }, u)).toEqual({ kind: 'direct', url: 'F:/V/a.mp4', start: 0 })
    expect(chooseSource(probe(true, false), { path: '/V/a.mp4', client: 'tizen', at: 42.7 }, u))
      .toEqual({ kind: 'remux', url: 'S:/V/a.mp4:tizen:undefined:42', start: 42, audio: undefined })
    expect(chooseSource(probe(false, true), { path: '/V/a.mkv', client: 'tizen', at: 0 }, u).kind).toBe('direct')
  })
  it('uses the remux after a runtime failure or for an audio pick', () => {
    expect(chooseSource(probe(true, true), { path: '/a', client: 'web', at: 10.9, forceRemux: true }, u))
      .toEqual({ kind: 'remux', url: 'S:/a:web:undefined:10', start: 10, audio: undefined })
    expect(chooseSource(probe(true, true), { path: '/a', client: 'web', at: 0, audio: 2 }, u))
      .toEqual({ kind: 'remux', url: 'S:/a:web:2:0', start: 0, audio: 2 })
  })
  it('tries direct play without a probe', () => {
    expect(canDirect(null, 'web')).toBe(true)
    expect(chooseSource(null, { path: '/a', client: 'web', at: 0 }, u).kind).toBe('direct')
  })
})

describe('time model', () => {
  const remux = { kind: 'remux' as const, url: '', start: 300 }
  const direct = { kind: 'direct' as const, url: '', start: 0 }
  it('offsets remux time by its start', () => {
    expect(fileTime(remux, 12.5)).toBe(312.5)
    expect(fileTime(direct, 12.5)).toBe(12.5)
    expect(fileTime(remux, NaN)).toBe(300)
  })
  it('initial currentTime: direct seeks to the resume point, remux already starts there', () => {
    expect(initialCurrentTime(direct, 95)).toBe(95)
    expect(initialCurrentTime(remux, 300.4)).toBeCloseTo(0.4)
  })
  it('plans seeks: direct is always local', () => {
    expect(planSeek(direct, 1234, [])).toEqual({ type: 'local', currentTime: 1234 })
  })
  it('plans seeks: remux local inside the buffer, reload outside', () => {
    const buf: [number, number][] = [[0, 40]]
    expect(planSeek(remux, 320, buf)).toEqual({ type: 'local', currentTime: 20 })
    expect(planSeek(remux, 340.5, buf)).toEqual({ type: 'local', currentTime: 40.5 })
    expect(planSeek(remux, 400, buf)).toEqual({ type: 'reload', start: 400 })
    expect(planSeek(remux, 250.9, buf)).toEqual({ type: 'reload', start: 250 })
    expect(planSeek(remux, 320, [])).toEqual({ type: 'reload', start: 320 })
  })
  it('converts TimeRanges', () => {
    const tr = { length: 2, start: (i: number) => [0, 50][i], end: (i: number) => [10, 60][i] }
    expect(rangesOf(tr)).toEqual([[0, 10], [50, 60]])
    expect(rangesOf(null)).toEqual([])
  })
})

describe('resume', () => {
  it('auto-resumes between 10 s and 95 %', () => {
    expect(resumeAt(null, 600)).toBe(0)
    expect(resumeAt(9, 600)).toBe(0)
    expect(resumeAt(754, 3600)).toBe(754)
    expect(resumeAt(580, 600)).toBe(0)
    expect(resumeAt(50, 0)).toBe(50)
  })
})

describe('format + steps', () => {
  it('formats times', () => {
    expect(fmtTime(0)).toBe('0:00')
    expect(fmtTime(65.9)).toBe('1:05')
    expect(fmtTime(3723)).toBe('1:02:03')
    expect(fmtTime(-5)).toBe('0:00')
    expect(fmtTime(Infinity)).toBe('0:00')
  })
  it('frame step from fps', () => {
    expect(frameStep(probe(true, true, 60))).toBeCloseTo(1 / 60)
    expect(frameStep(null)).toBeCloseTo(1 / 30)
    expect(frameStep(probe(true, true, 0))).toBeCloseTo(1 / 30)
  })
  it('steps speeds', () => {
    expect(stepSpeed(1, 1)).toBe(1.25)
    expect(stepSpeed(1, -1)).toBe(0.75)
    expect(stepSpeed(3, 1)).toBe(3)
    expect(stepSpeed(0.25, -1)).toBe(0.25)
    expect(stepSpeed(1.1, 1)).toBe(1.25)
  })
})
