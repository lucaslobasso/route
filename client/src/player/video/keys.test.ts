import { describe, expect, it } from 'vitest'
import { keyIntent } from './keys'

describe('key map', () => {
  it('arrows, with Shift = pan', () => {
    expect(keyIntent({ key: 'ArrowLeft', keyCode: 37 })).toBe('left')
    expect(keyIntent({ keyCode: 39 })).toBe('right')
    expect(keyIntent({ key: 'ArrowUp', keyCode: 38, shiftKey: true })).toBe('pan-up')
  })
  it('remote keys by keyCode', () => {
    expect(keyIntent({ keyCode: 10009 })).toBe('back')
    expect(keyIntent({ keyCode: 427 })).toBe('next')
    expect(keyIntent({ keyCode: 428 })).toBe('prev')
    expect(keyIntent({ keyCode: 10252 })).toBe('playpause')
    expect(keyIntent({ key: 'Enter', keyCode: 13 })).toBe('enter')
    expect(keyIntent({ key: 'Escape', keyCode: 27 })).toBe('back')
  })
  it('letters and symbols', () => {
    expect(keyIntent({ key: ' ', keyCode: 32 })).toBe('playpause')
    expect(keyIntent({ key: 'K' })).toBe('playpause')
    expect(keyIntent({ key: 'z' })).toBe('zoom-cycle')
    expect(keyIntent({ key: 'Z', shiftKey: true })).toBe('zoom-lock')
    expect(keyIntent({ key: '+', shiftKey: true })).toBe('zoom-in')
    expect(keyIntent({ key: '=' })).toBe('zoom-in')
    expect(keyIntent({ key: '-' })).toBe('zoom-out')
    expect(keyIntent({ key: ',' })).toBe('frame-back')
    expect(keyIntent({ key: ']' })).toBe('speed-up')
    expect(keyIntent({ key: 'i' })).toBe('trim-in')
    expect(keyIntent({ keyCode: 79 })).toBe('trim-out')
    expect(keyIntent({ key: '0', keyCode: 48 })).toBe('zoom-reset')
  })
  it('ignores browser shortcuts and unknown keys', () => {
    expect(keyIntent({ key: 'f', ctrlKey: true })).toBeNull()
    expect(keyIntent({ key: 'q' })).toBeNull()
    expect(keyIntent({ key: 'Tab', keyCode: 9 })).toBeNull()
  })
})
