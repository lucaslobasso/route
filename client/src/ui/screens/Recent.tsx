// Recent: files opened lately (last 50, kept on this device) and "Continue" for audio and video
// that were left part-way (positions from the server, falling back to this device).

import { useEffect, useRef, useState } from 'preact/hooks'
import { getResume } from '../../api/route'
import type { Entry } from '../../api/types'
import { formatClock, formatSize, relativeTime } from '../../files/format'
import { parentPath } from '../../files/paths'
import { continueItems, removeRecent } from '../../files/recent'
import type { ContinueItem, RecentItem, ResumeMap } from '../../files/recent'
import { loadRecent, loadResumeMap, saveRecent } from '../../store'
import { useApp } from '../app'
import { Button, Header, Icon, Message, useReactivated } from '../components'
import { FileThumb } from '../file-views'
import { usePullRefresh } from '../transit/src/use-pull-refresh'

function asEntry(r: RecentItem): Entry {
  return { name: r.name, path: r.path, dir: false, size: r.size, mtime: r.mtime, kind: r.kind, ext: r.ext }
}

export function RecentScreen(props: { active: boolean }) {
  const app = useApp()
  const [recent, setRecent] = useState<RecentItem[]>(loadRecent)
  const [resume, setResume] = useState<ResumeMap>(loadResumeMap)

  const refresh = (): Promise<void> => {
    const items = loadRecent()
    setRecent(items)
    const local = loadResumeMap()
    setResume(local)
    // The server keeps the positions per user; ask for the media among the first few.
    const media = items.filter((i) => i.kind === 'video' || i.kind === 'audio').slice(0, 12)
    return Promise.all(media.map((m) => getResume(m.path).then((r) => ({ m, r }), () => ({ m, r: null })))).then((rs) => {
      const merged: ResumeMap = { ...local }
      for (const x of rs) {
        if (x.r && x.r.position > 5 && x.r.duration > 0 && x.r.position < x.r.duration * 0.95) {
          merged[x.m.path] = { position: x.r.position, duration: x.r.duration, at: Date.parse(x.r.updated) || x.m.at }
        }
      }
      setResume(merged)
    })
  }
  useEffect(() => { refresh() }, [])
  useReactivated(props.active, () => { refresh() })
  const page = useRef<HTMLDivElement>(null)
  usePullRefresh(page, refresh, { enabled: props.active })

  const cont = continueItems(recent, resume)
  const open = (r: RecentItem) => app.openEntry(asEntry(r))
  const forget = (path: string) => {
    const next = removeRecent(recent, path)
    saveRecent(next)
    setRecent(next)
  }

  return (
    <div class="tab-screen">
      <Header title="Recent" />
      <div class="page" data-vscroll="" ref={page}>
        {recent.length === 0 ? (
          <Message icon="history" title="Nothing opened yet" text="Files you open show up here, with a Continue row for recordings and videos you left half-way." />
        ) : (
          <>
            {cont.length ? <h3 class="sheet-section">Continue</h3> : null}
            {cont.length ? (
              <div class="continue-row" data-hscroll="">
                {cont.map((c, i) => <ContinueCard key={c.item.path} c={c} first={i === 0} onOpen={() => open(c.item)} />)}
              </div>
            ) : null}
            <h3 class="sheet-section">Opened</h3>
            {recent.map((r, i) => (
              <div key={r.path} class="frow" data-f="" data-f-first={i === 0 && cont.length === 0 ? '' : undefined} tabIndex={-1} role="button" onClick={() => open(r)}>
                <FileThumb entry={asEntry(r)} />
                <div class="frow-main">
                  <div class="frow-name no-liga">{r.name}</div>
                  <div class="frow-sub no-liga">{parentPath(r.path)} · {formatSize(r.size)} · {relativeTime(r.at)}</div>
                </div>
                <Button class="btn-icon btn-ghost btn-sm" icon="close" label="Remove from recent" onClick={() => forget(r.path)} />
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}

function ContinueCard(props: { c: ContinueItem; first: boolean; onOpen: () => void }) {
  const e = asEntry(props.c.item)
  return (
    <div class="ccard" data-f="" data-f-first={props.first ? '' : undefined} tabIndex={-1} role="button" onClick={props.onOpen}>
      <div class="ccard-box">
        <FileThumb entry={e} size={256} class="fthumb-fill" />
        <div class="ccard-bar"><div class="progress"><div class="progress-fill" style={{ width: props.c.percent + '%' }} /></div></div>
      </div>
      <div class="ccard-name no-liga clamp-2">{e.name}</div>
      <div class="ccard-sub tnum"><Icon name="play" /> {formatClock(props.c.position)} of {formatClock(props.c.duration)}</div>
    </div>
  )
}
