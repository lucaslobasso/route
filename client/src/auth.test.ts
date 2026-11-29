import { describe, expect, it } from 'vitest'
import { needsPin } from './auth'

describe('auth gate', () => {
  it('asks for the PIN only when required, signed out and not a device client', () => {
    expect(needsPin({ required: true, signedIn: false, device: false })).toBe(true)
    expect(needsPin({ required: true, signedIn: true, device: false })).toBe(false)
    expect(needsPin({ required: true, signedIn: false, device: true })).toBe(false)
    expect(needsPin({ required: false, signedIn: false, device: false })).toBe(false)
  })
})
