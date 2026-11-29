// The Info sheet: details of one file / folder, or the totals of a selection. Other kinds of file
// (archives, unknown types) land here when opened, with Download.

import { fileUrl, zipUrl } from '../api/route'
import type { Entry } from '../api/types'
import { formatDateTime, formatSize, plural } from '../files/format'
import { entryTypeLabel } from '../files/kinds'
import { isTizen } from '../platform'
import { download } from './download'
import { Button, Row, Sheet } from './components'

export function FileInfoSheet(props: { entries: Entry[]; onClose: () => void }) {
  const list = props.entries
  const one = list.length === 1 ? list[0] : null
  const files = list.filter((e) => !e.dir)
  const total = files.reduce((n, e) => n + e.size, 0)
  const href = one && !one.dir ? fileUrl(one.path, true) : zipUrl(list.map((e) => e.path))
  return (
    <Sheet title={one ? one.name : plural(list.length, 'item')} sub={one ? entryTypeLabel(one) : plural(files.length, 'file') + ' · ' + formatSize(total)} onClose={props.onClose}>
      {one ? (
        <div class="info">
          <Row first label="Name" end="" sub={one.name} subClass="no-liga info-wrap" onClick={() => undefined} />
          <Row label="Location" end="" sub={one.path} subClass="no-liga info-wrap" onClick={() => undefined} />
          <Row label="Type" end={entryTypeLabel(one)} onClick={() => undefined} />
          {one.dir ? null : <Row label="Size" end={<span class="tnum">{formatSize(one.size)}</span>} onClick={() => undefined} />}
          <Row label="Modified" end={<span class="tnum">{formatDateTime(one.mtime)}</span>} onClick={() => undefined} />
        </div>
      ) : (
        <div class="info">
          <Row first label="Items" end={<span class="tnum">{list.length}</span>} onClick={() => undefined} />
          <Row label="Files" end={<span class="tnum">{files.length}</span>} onClick={() => undefined} />
          <Row label="Total size" end={<span class="tnum">{formatSize(total)}</span>} onClick={() => undefined} sub={list.length > files.length ? 'Not counting the contents of folders' : undefined} />
        </div>
      )}
      {isTizen ? null : (
        <div class="sheet-actions">
          <Button icon="download" onClick={() => download(href)}>{one && !one.dir ? 'Download' : 'Download as zip'}</Button>
        </div>
      )}
    </Sheet>
  )
}
