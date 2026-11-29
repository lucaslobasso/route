// A centred confirm dialog (transit-ui `.dialog`). Takes d-pad focus like a Sheet; Back or a
// tap outside cancels. Cancel has the first focus, so Enter never confirms by accident.

import { useEffect, useRef } from 'preact/hooks'
import { useKeys } from './app'
import { Button, sheetOpened } from './components'
import { ensureFocus, focusEl, focused, popScope, pushScope } from './focus'

export function ConfirmDialog(props: {
  title: string
  text: string
  confirm: string
  danger?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const prev = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    prev.current = focused()
    pushScope(el)
    sheetOpened(1)
    if (document.documentElement.classList.contains('keys')) ensureFocus()
    return () => {
      sheetOpened(-1)
      popScope(el)
      if (prev.current) focusEl(prev.current)
    }
  }, [])
  useKeys((a) => {
    if (a !== 'back') return false
    props.onCancel()
    return true
  }, true)
  return (
    <div class="sheet-layer">
      <div class="sheet-backdrop dialog-backdrop" onClick={props.onCancel} />
      <div class={'dialog' + (props.danger ? ' dialog-danger' : '')} ref={ref} role="alertdialog" aria-modal="true" aria-label={props.title}>
        <h2 class="dialog-title">{props.title}</h2>
        <p class="dialog-text">{props.text}</p>
        <div class="dialog-actions">
          <Button first onClick={props.onCancel}>Cancel</Button>
          <Button class={props.danger ? 'btn-danger' : undefined} primary={!props.danger} onClick={props.onConfirm}>{props.confirm}</Button>
        </div>
      </div>
    </div>
  )
}
