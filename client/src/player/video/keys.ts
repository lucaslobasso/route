// Keyboard + TV remote keys -> player intents. Pure (takes the fields of a KeyboardEvent), so the
// map is unit-tested. What an arrow does (seek, pan, move focus, volume) is decided by the player
// from its state; here it is only 'left' / 'right' / 'up' / 'down' (or 'pan-*' with Shift).

export type KeyIntent =
  | 'playpause' | 'play' | 'pause' | 'stop' | 'back' | 'enter'
  | 'left' | 'right' | 'up' | 'down'
  | 'pan-left' | 'pan-right' | 'pan-up' | 'pan-down'
  | 'seek-back' | 'seek-fwd' | 'rew' | 'ff'
  | 'mute' | 'fullscreen' | 'frame-back' | 'frame-fwd' | 'speed-down' | 'speed-up'
  | 'zoom-cycle' | 'zoom-lock' | 'zoom-reset' | 'zoom-in' | 'zoom-out'
  | 'rotate' | 'trim-in' | 'trim-out' | 'next' | 'prev'

export interface KeyLike {
  key?: string
  keyCode?: number
  shiftKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  metaKey?: boolean
}

// Remote / media keys by keyCode (Tizen sends keyCodes; key names vary by firmware).
const CODES: { [code: number]: KeyIntent } = {
  13: 'enter', 10009: 'back', 27: 'back',
  10252: 'playpause', 415: 'play', 19: 'pause', 413: 'stop',
  412: 'rew', 417: 'ff', 10232: 'prev', 10233: 'next',
  427: 'next', 428: 'prev', // Channel Up / Down
  33: 'next', 34: 'prev', // Page Up / Down
}

const ARROWS: { [code: number]: 'left' | 'up' | 'right' | 'down' } = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' }
const ARROW_KEYS: { [k: string]: 'left' | 'up' | 'right' | 'down' } = { ArrowLeft: 'left', ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down' }

// Printable keys (desktop keyboards), by e.key in lower case.
const CHARS: { [k: string]: KeyIntent } = {
  ' ': 'playpause', k: 'playpause', j: 'seek-back', l: 'seek-fwd', m: 'mute', f: 'fullscreen',
  ',': 'frame-back', '.': 'frame-fwd', '[': 'speed-down', ']': 'speed-up',
  z: 'zoom-cycle', '0': 'zoom-reset', '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out', _: 'zoom-out',
  r: 'rotate', i: 'trim-in', o: 'trim-out', n: 'next', p: 'prev',
}

// keyCode fallback for printable keys (old engines without e.key).
const CHAR_CODES: { [code: number]: string } = {
  32: ' ', 75: 'k', 74: 'j', 76: 'l', 77: 'm', 70: 'f', 188: ',', 190: '.', 219: '[', 221: ']',
  90: 'z', 48: '0', 96: '0', 187: '=', 107: '+', 189: '-', 109: '-', 82: 'r', 73: 'i', 79: 'o', 78: 'n', 80: 'p',
}

export function keyIntent(e: KeyLike): KeyIntent | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  const code = e.keyCode || 0
  const arrow = (e.key && ARROW_KEYS[e.key]) || ARROWS[code]
  if (arrow) return e.shiftKey ? (('pan-' + arrow) as KeyIntent) : arrow
  if (CODES[code]) return CODES[code]
  if (e.key === 'Escape' || e.key === 'Backspace' || code === 8) return 'back'
  let ch = e.key && e.key.length === 1 ? e.key.toLowerCase() : CHAR_CODES[code]
  if (!ch) return null
  if (ch === 'z' && e.shiftKey) return 'zoom-lock'
  if (ch === '=' && e.shiftKey) ch = '+'
  return CHARS[ch] || null
}
