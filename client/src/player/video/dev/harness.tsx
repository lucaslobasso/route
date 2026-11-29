// Dev harness for the video player (not part of the app build). Run from client/:
//   npx vite --config src/player/video/dev/vite.harness.config.mjs
// with HARNESS_MEDIA pointing at a folder holding land.webm, port.webm, land-sprite.jpg and
// port-sprite.jpg (any VP9 test clips; see the ffmpeg lines in vite.harness.config.mjs).
// URL params: ?v=land|port, ?resume=<seconds>.

import { render } from 'preact'
import { useState } from 'preact/hooks'
import type { Entry } from '../../../api/types'
import '../../../ui/transit/src/tokens.css'
import '../../../ui/transit/src/accent.css'
import '../../../ui/transit/src/base.css'
import VideoPlayer from '../VideoPlayer'

const entry = (n: string): Entry => ({ name: n, path: '/Videos/Test/' + n, dir: false, size: 1, mtime: '2026-11-28T20:01:33Z', kind: 'video', ext: 'webm' })
const SIBLINGS = [entry('land.webm'), entry('port.webm')]
const w = window as unknown as { __events: string[] }
w.__events = []

function App() {
  const qs = new URLSearchParams(location.search)
  const [cur, setCur] = useState<Entry | null>(qs.get('v') === 'port' ? SIBLINGS[1] : SIBLINGS[0])
  if (!cur) return <p style={{ color: '#fff', padding: '2rem' }}>closed</p>
  return (
    <VideoPlayer
      entry={cur}
      siblings={SIBLINGS}
      onOpen={(e) => { w.__events.push('open:' + e.name); setCur(e) }}
      onClose={() => { w.__events.push('close'); setCur(null) }}
      onChanged={() => w.__events.push('changed')}
    />
  )
}

render(<App />, document.getElementById('app')!)
