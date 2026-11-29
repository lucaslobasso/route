// Where the video player plugs in. src/player/video/VideoPlayer is a separate chunk, loaded when
// the first video opens. Its props are fixed (see VideoPlayerProps there): the entry, the
// folder's videos in the current sort order, open / close, and `onChanged` after a trim or
// rotate so the listing reloads.

import { useEffect, useState } from 'preact/hooks'
import type { ComponentType } from 'preact'
import type { Entry } from '../api/types'
import { Message, Spinner, errorText } from './components'
import { ViewerFrame } from './viewer-frame'

export interface VideoSlotProps {
  entry: Entry
  siblings: Entry[]
  onOpen(entry: Entry): void
  onClose(): void
  onChanged(): void
}

export function VideoSlot(props: VideoSlotProps) {
  const [Player, setPlayer] = useState<ComponentType<VideoSlotProps> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    import('../player/video/VideoPlayer').then(
      (m) => { if (live) setPlayer(() => m.default as ComponentType<VideoSlotProps>) },
      (e) => { if (live) setError(errorText(e)) },
    )
    return () => { live = false }
  }, [])
  if (Player) return <Player {...props} />
  return (
    <ViewerFrame class="viewer-video">
      {error ? <Message error text={error} onRetry={props.onClose} /> : <Spinner />}
    </ViewerFrame>
  )
}
