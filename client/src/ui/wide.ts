// "Wide" = the shell shows the side rail (>= 900px, or the TV): the same breakpoint as nav.css.

import { useEffect, useState } from 'preact/hooks'

const QUERY = '(min-width: 900px)'

export function isWide(): boolean {
  if (document.documentElement.classList.contains('tv')) return true
  try {
    return window.matchMedia(QUERY).matches
  } catch (e) {
    return true
  }
}

export function useWide(): boolean {
  const [wide, setWide] = useState(isWide)
  useEffect(() => {
    let mq: MediaQueryList
    try {
      mq = window.matchMedia(QUERY)
    } catch (e) {
      return
    }
    const h = () => setWide(isWide())
    // Chromium 63 only has addListener.
    if (mq.addEventListener) mq.addEventListener('change', h)
    else mq.addListener(h)
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', h)
      else mq.removeListener(h)
    }
  }, [])
  return wide
}
