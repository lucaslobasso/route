// The full-screen layer every viewer sits in: its own focus scope (d-pad stays inside), above the
// nav. Back (history, TV Back, Escape) is handled by Main, which closes the viewer.

import { useEffect, useRef } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { ensureFocus, popScope, pushScope } from './focus'

export function ViewerFrame(props: { class?: string; children: ComponentChildren; focusFirst?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    pushScope(el)
    if (props.focusFirst !== false && document.documentElement.classList.contains('keys')) ensureFocus()
    return () => popScope(el)
  }, [])
  return <div class={'viewer ' + (props.class || '')} ref={ref} role="dialog" aria-modal="true">{props.children}</div>
}
