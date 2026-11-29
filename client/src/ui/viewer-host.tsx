// Picks the viewer for the file on top of the Files stack.

import type { Viewer } from '../files/files-nav'
import { viewerKind } from '../files/kinds'
import { ImageViewer } from '../viewers/ImageViewer'
import { PdfViewer } from '../viewers/PdfViewer'
import { TextViewer } from '../viewers/TextViewer'
import { useApp } from './app'
import { VideoSlot } from './video-slot'

export function ViewerHost(props: { viewer: Viewer }) {
  const app = useApp()
  const { entry, siblings } = props.viewer
  const close = () => app.files.closeViewer()
  const page = (e: typeof entry) => app.files.setViewerEntry(e)
  switch (viewerKind(entry)) {
    case 'image': return <ImageViewer entry={entry} siblings={siblings} onPage={page} onClose={close} />
    case 'video': return <VideoSlot entry={entry} siblings={siblings} onOpen={page} onClose={close} onChanged={app.changed} />
    case 'text': return <TextViewer entry={entry} onClose={close} />
    case 'pdf': return <PdfViewer entry={entry} onClose={close} />
    default: return null
  }
}
