// Everything that differs between a browser, the Windows (WebView2) shell and a Samsung TV
// lives here. The shells hook in through these functions only.

declare const __TIZEN__: boolean

/* eslint-disable @typescript-eslint/no-explicit-any */
const w = window as any

export const isTizen: boolean = __TIZEN__ || typeof w.tizen !== 'undefined'

/** Running inside the Windows WebView2 shell (windows/), which serves the page from the server. */
export const isWindowsApp: boolean = !isTizen && !!(w.chrome && w.chrome.webview)

/** The WebView2 message bridge in the Windows app (window caption, fullscreen); null elsewhere. */
export const webviewBridge: { postMessage(m: unknown): void; addEventListener(t: 'message', l: (e: { data: unknown }) => void): void } | null =
  isWindowsApp ? w.chrome.webview : null

/** A coarse pointer (tablet / phone): tap zones and swipes matter more than hover. */
export function isTouch(): boolean {
  try {
    return 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0
  } catch (e) {
    return false
  }
}

export type Action =
  | 'left' | 'right' | 'up' | 'down' | 'enter' | 'back'
  | 'playpause' | 'prev' | 'next'
  /** F on a keyboard: the readers toggle fullscreen. */
  | 'fullscreen'
  /** Opens the actions of the focused item: Tools or the red key on a Samsung remote. */
  | 'menu'
  /** N on a keyboard, the yellow key on a Samsung remote: the reader's night light. */
  | 'nightlight'

const KEYS: { [code: number]: Action } = {
  37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'enter',
  10009: 'back', 27: 'back',
  10252: 'playpause', 10232: 'prev', 10233: 'next',
  412: 'prev', 417: 'next', // rewind / fast-forward flip chapters in the reader
  33: 'prev', 34: 'next', // PageUp / PageDown
  10135: 'menu', 403: 'menu',
  405: 'nightlight', // ColorF2Yellow
}

/** On-screen keyboard keys of the Samsung IME. */
export const IME_DONE = 65376
export const IME_CANCEL = 65385

export function actionFor(e: KeyboardEvent): Action | null {
  const a = KEYS[e.keyCode]
  if (a) return a
  if (!isTizen) {
    if (e.keyCode === 32) return 'playpause'
    if (e.keyCode === 8) return 'back'
    if (e.keyCode === 70 && !e.ctrlKey && !e.metaKey && !e.altKey) return 'fullscreen'
    if (e.keyCode === 78 && !e.ctrlKey && !e.metaKey && !e.altKey) return 'nightlight'
    if (e.keyCode === 93) return 'menu' // the context-menu key of a PC keyboard
  }
  return null
}

/** Extra remote keys are only delivered to a Tizen app after it asks for them. */
export function registerRemoteKeys(): void {
  if (!isTizen) return
  try {
    w.tizen.tvinputdevice.registerKeyBatch(['MediaPlayPause', 'MediaRewind', 'MediaFastForward', 'MediaTrackPrevious', 'MediaTrackNext'])
  } catch (e) {
    // Older firmware: arrows, enter and back still work.
  }
  try {
    w.tizen.tvinputdevice.registerKeyBatch(['Tools', 'ColorF0Red', 'ColorF2Yellow'])
  } catch (e) {
    // Long-pressing Enter still opens actions.
  }
}

export function exitApp(): void {
  if (!isTizen) return
  try {
    w.tizen.application.getCurrentApplication().exit()
  } catch (e) {
    // nothing else to do
  }
}

/** Keeps a TV from starting its screen saver while reading. */
export function setScreenSaver(on: boolean): void {
  if (!isTizen) return
  try {
    const ac = w.webapis.appcommon
    ac.setScreenSaver(on ? ac.AppCommonScreenSaverState.SCREEN_SAVER_ON : ac.AppCommonScreenSaverState.SCREEN_SAVER_OFF)
  } catch (e) {
    // not fatal
  }
}

/** Width to request page images at: the TV gets them downscaled by the server. */
export function pageImageWidth(): number {
  const dpr = window.devicePixelRatio || 1
  return Math.min(2400, Math.round(Math.max(window.innerWidth, window.innerHeight) * dpr))
}
