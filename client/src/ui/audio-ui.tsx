// The audio player UI: a persistent mini player above the phone bar (bottom of the stage on wide
// screens) and the expanded sheet. State lives in ../audio.ts, so playback survives navigation.

import { useEffect, useState } from 'preact/hooks'
import { audio } from '../audio'
import type { AudioState } from '../audio'
import { REPEAT_LABEL, speedLabel } from '../files/audio-logic'
import { formatClock } from '../files/format'
import { parentPath } from '../files/paths'
import { Button, Icon, RangeSlider, Row, Sheet } from './components'

export function useAudio(): AudioState {
  const [, setN] = useState(0)
  useEffect(() => audio.subscribe(() => setN((n) => n + 1)), [])
  return audio.get()
}

function folderName(path: string): string {
  return parentPath(path).split('/').filter(Boolean).pop() || 'Route'
}

export function MiniPlayer() {
  const s = useAudio()
  const e = audio.current()
  if (!e) return null
  const pct = s.duration > 0 ? Math.min(100, (s.position / s.duration) * 100) : 0
  return (
    <div class="mini-player" role="region" aria-label="Audio player">
      <div class="mini-progress"><div class="mini-progress-fill" style={{ width: pct + '%' }} /></div>
      <button type="button" class="mini-info" data-f="" data-fk="mini-open" tabIndex={-1} onClick={() => audio.expand(true)}>
        <span class="mini-icon"><Icon name="music" /></span>
        <span class="mini-text">
          <span class="mini-title no-liga">{e.name}</span>
          <span class="mini-sub tnum">{formatClock(s.position)} / {formatClock(s.duration)} · {folderName(e.path)}</span>
        </span>
      </button>
      <Button class="btn-icon btn-ghost mini-prev" icon="skip-previous" label="Previous" onClick={() => audio.prev()} />
      <Button class="btn-icon" icon={s.playing ? 'pause' : 'play'} label={s.playing ? 'Pause' : 'Play'} onClick={() => audio.toggle()} />
      <Button class="btn-icon btn-ghost mini-next" icon="skip-next" label="Next" onClick={() => audio.next()} />
      <Button class="btn-icon btn-ghost" icon="close" label="Close player" onClick={() => audio.close()} />
    </div>
  )
}

export function AudioSheet() {
  const s = useAudio()
  const e = audio.current()
  if (!s.expanded || !e) return null
  const repeatIcon = s.repeat === 'one' ? 'repeat-one' : 'repeat'
  return (
    <Sheet title={e.name} sub={(s.index + 1) + ' of ' + s.queue.length + ' · ' + folderName(e.path)} onClose={() => audio.expand(false)}>
      <div class="audio-body">
        <RangeSlider value={Math.floor(s.position)} max={Math.max(1, Math.floor(s.duration))} onSeek={(v) => audio.seek(v)} label="Position" fk="audio-seek" />
        <div class="audio-times tnum"><span>{formatClock(s.position)}</span><span>{formatClock(s.duration)}</span></div>
        {s.error ? <div class="error-text">{s.error}</div> : null}
        <div class="audio-controls">
          <Button class="btn-icon btn-ghost" icon="skip-previous" label="Previous" onClick={() => audio.prev()} />
          <Button class="btn-icon btn-ghost" icon="replay-10" label="Back 10 seconds" onClick={() => audio.skip(-10)} />
          <Button class="btn-icon btn-primary audio-play" primary first icon={s.playing ? 'pause' : 'play'} label={s.playing ? 'Pause' : 'Play'} onClick={() => audio.toggle()} />
          <Button class="btn-icon btn-ghost" icon="forward-10" label="Forward 10 seconds" onClick={() => audio.skip(10)} />
          <Button class="btn-icon btn-ghost" icon="skip-next" label="Next" onClick={() => audio.next()} />
        </div>
        <div class="audio-options">
          <Button class={s.repeat !== 'off' ? 'is-accent' : ''} icon={repeatIcon} onClick={() => audio.cycleRepeat()}>{REPEAT_LABEL[s.repeat]}</Button>
          <Button icon="timer" onClick={() => audio.cycleSpeed()}>{speedLabel(s.speed)}</Button>
        </div>
      </div>
      {s.queue.length > 1 ? <h3 class="sheet-section">In this folder</h3> : null}
      {s.queue.length > 1 ? s.queue.map((q, i) => (
        <Row key={q.path} label={<span class="no-liga">{q.name}</span>} current={i === s.index} icon={i === s.index && s.playing ? 'play' : 'music'}
          onClick={() => audio.play(q, s.queue)} />
      )) : null}
    </Sheet>
  )
}
