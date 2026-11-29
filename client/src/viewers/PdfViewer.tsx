// PDF viewer: the browser's own viewer in an iframe, plus "Open in new tab". Not on the TV.

import type { Entry } from '../api/types'
import { fileUrl } from '../api/route'
import { isTizen } from '../platform'
import { useKeys } from '../ui/app'
import { Button, Message } from '../ui/components'
import { ViewerFrame } from '../ui/viewer-frame'

export function PdfViewer(props: { entry: Entry; onClose: () => void }) {
  const e = props.entry
  useKeys((a) => {
    if (a !== 'back') return false
    props.onClose()
    return true
  }, true)
  return (
    <ViewerFrame class="viewer-pdf">
      <div class="viewer-bar viewer-bar-solid">
        <Button class="btn-icon btn-ghost" icon="chevron-left" label="Close" first onClick={props.onClose} />
        <div class="viewer-title"><div class="viewer-name no-liga">{e.name}</div></div>
        {isTizen ? null : <Button class="btn-sm" icon="external-link" onClick={() => window.open(fileUrl(e.path), '_blank')}>Open in new tab</Button>}
      </div>
      <div class="viewer-pdf-body">
        {isTizen
          ? <Message icon="page" title="Not supported on TV" text="PDF files can be read on a phone, tablet or computer." />
          : <iframe class="pdf-frame" src={fileUrl(e.path)} title={e.name} />}
      </div>
    </ViewerFrame>
  )
}
