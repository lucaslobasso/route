// Dev-only mock mode (`npm run dev`, open `?mock=1`): an in-memory fake of the Route server, so
// the UI can be driven and screenshotted without one. It replaces `fetch` for /api/* and gives
// file / thumbnail URLs placeholder images (SVG data URLs), generated audio (a WAV tone) and
// text. Nothing here ships: main.tsx only imports it when import.meta.env.DEV.

import { urlHooks } from '../api/route'
import type { Entry, Kind, OpResult, TrashItem } from '../api/types'
import { baseName, isInside, join, parentPath, rootOf } from '../files/paths'
import { sortEntries } from '../files/sort'
import type { SortKey, SortOrder } from '../api/types'

const KINDS: { [ext: string]: Kind } = {
  mp4: 'video', mkv: 'video', mov: 'video', webm: 'video',
  m4a: 'audio', mp3: 'audio', wav: 'audio',
  jpg: 'image', jpeg: 'image', png: 'image', heic: 'image', gif: 'image',
  txt: 'text', md: 'text', log: 'text', json: 'text',
  pdf: 'pdf', zip: 'archive',
}

const DAY = 86400000
const NOW = Date.now()

interface Node {
  e: Entry
  /** Seconds, for audio / video. */
  dur?: number
}

const nodes: { [path: string]: Node } = {}
const texts: { [path: string]: string } = {}
const roots = [
  { name: 'Videos', writable: true, free: 412e9, total: 1000e9 },
  { name: 'Pictures', writable: true, free: 88e9, total: 500e9 },
  { name: 'Downloads', writable: true, free: 412e9, total: 1000e9 },
  { name: 'Documents', writable: false, free: 12e9, total: 120e9 },
]

function kindOf(name: string): Kind {
  const i = name.lastIndexOf('.')
  return (i > 0 && KINDS[name.slice(i + 1).toLowerCase()]) || 'other'
}

function addDir(path: string, ago = 3): void {
  nodes[path] = { e: { name: baseName(path), path, dir: true, size: 0, mtime: new Date(NOW - ago * DAY).toISOString(), kind: 'other', ext: '' } }
}

function addFile(dir: string, name: string, size: number, agoMs: number, dur?: number): void {
  const path = join(dir, name)
  const i = name.lastIndexOf('.')
  nodes[path] = {
    e: { name, path, dir: false, size, mtime: new Date(NOW - agoMs).toISOString(), kind: kindOf(name), ext: i > 0 ? name.slice(i + 1).toLowerCase() : '' },
    dur,
  }
}

function seed(): void {
  for (const r of roots) addDir('/' + r.name, 1)
  // Videos
  addDir('/Videos/OBS')
  addDir('/Videos/Phone')
  addDir('/Videos/Camera clips', 12)
  for (let i = 0; i < 7; i++) addFile('/Videos/OBS', '2026-11-' + (28 - i) + ' 20-01-33.mkv', (2 + i) * 1.4e9, i * DAY + 3600000, 2400 + i * 300)
  for (let i = 1; i <= 9; i++) addFile('/Videos/Phone', 'VID_2026112' + (i % 10) + '_1' + i + '0522.mp4', i * 60e6, i * 5 * 3600000, 30 + i * 20)
  addFile('/Videos', 'Holiday 2026 final cut.mp4', 2.2e9, 20 * DAY, 612)
  addFile('/Videos', 'A very long recording name from the phone camera on the lake trip in the summer.mov', 640e6, 40 * DAY, 190)
  // Pictures
  addDir('/Pictures/Camera')
  addDir('/Pictures/Screenshots', 9)
  addDir('/Pictures/Big', 30)
  for (let i = 1; i <= 36; i++) addFile('/Pictures/Camera', 'IMG_' + (4000 + i) + '.jpg', 2.1e6 + i * 1e5, i * 7 * 3600000)
  addFile('/Pictures/Camera', 'IMG_4101.heic', 3.4e6, 2 * DAY)
  addFile('/Pictures/Camera', 'IMG_4102.heic', 3.1e6, 2 * DAY)
  for (let i = 1; i <= 10; i++) addFile('/Pictures/Screenshots', 'Screenshot 2026-11-' + (10 + i) + '.png', 800e3 + i * 5e4, (i + 3) * DAY)
  for (let i = 1; i <= 2000; i++) addFile('/Pictures/Big', 'frame_' + ('0000' + i).slice(-4) + '.jpg', 400e3 + (i % 50) * 1e4, i * 600000)
  // Downloads
  addDir('/Downloads/Recordings')
  addDir('/Downloads/Old stuff', 200)
  for (let i = 1; i <= 6; i++) addFile('/Downloads/Recordings', 'Voice ' + ('0' + i).slice(-2) + ' - meeting notes.m4a', i * 1.2e6, i * DAY, 20 + i * 8)
  addFile('/Downloads', 'report-q3.pdf', 1.3e6, 5 * DAY)
  addFile('/Downloads', 'notes.txt', 2400, 1 * DAY)
  addFile('/Downloads', 'backup.zip', 380e6, 14 * DAY)
  addFile('/Downloads', 'setup.exe', 52e6, 30 * DAY)
  addFile('/Downloads', '.hidden-config', 210, 60 * DAY)
  texts['/Downloads/notes.txt'] = 'Route notes\n===========\n\n- Phone uploads land in /Videos/Phone\n- OBS VODs: /Videos/OBS (trim before sharing)\n- Trash empties itself after 30 days\n\nTODO\n  [x] move the lake trip clips\n  [ ] rename IMG_4101.heic\n  [ ] back up Documents\n'
  texts['/Downloads/.hidden-config'] = 'key=value\n'
  // Documents (read-only)
  addFile('/Documents', 'readme.md', 5200, 3 * DAY)
  addFile('/Documents', 'todo.txt', 900, 6 * DAY)
  addFile('/Documents', 'contract.pdf', 220e3, 90 * DAY)
  texts['/Documents/readme.md'] = '# Documents\n\nRead-only root: no writes from the app.\n'
  texts['/Documents/todo.txt'] = 'buy milk\ncall the bank\n'
}

// ---- placeholders ----------------------------------------------------------------------

function hue(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360
  return h
}

function svgUrl(e: Entry, big: boolean): string {
  const h = hue(e.name)
  const w = big ? 1600 : 400
  const hh = big ? 1200 : 300
  const video = e.kind === 'video'
  const label = e.name.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + hh + '" viewBox="0 0 400 300">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(' + h + ',55%,38%)"/><stop offset="1" stop-color="hsl(' + ((h + 60) % 360) + ',60%,22%)"/></linearGradient></defs>' +
    '<rect width="400" height="300" fill="url(#g)"/>' +
    '<circle cx="' + (80 + (h % 240)) + '" cy="' + (70 + (h % 90)) + '" r="46" fill="hsla(' + ((h + 180) % 360) + ',70%,70%,.55)"/>' +
    '<path d="M0 300 L120 190 L200 250 L290 160 L400 270 L400 300Z" fill="rgba(0,0,0,.28)"/>' +
    (video ? '<circle cx="200" cy="150" r="34" fill="rgba(0,0,0,.45)"/><path d="M190 132 L222 150 L190 168Z" fill="#fff"/>' : '') +
    '<text x="14" y="288" font-family="monospace" font-size="15" fill="#fff" fill-opacity=".85">' + label.slice(0, 34) + '</text></svg>'
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
}

const wavCache: { [path: string]: string } = {}
/** A quiet tone as a WAV blob URL, long enough to seek in (8 kHz mono, 8-bit). */
function wavUrl(path: string, seconds: number): string {
  if (wavCache[path]) return wavCache[path]
  const rate = 8000
  const n = Math.round(rate * seconds)
  const buf = new ArrayBuffer(44 + n)
  const v = new DataView(buf)
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true)
  str(36, 'data'); v.setUint32(40, n, true)
  const f = 180 + (hue(path) % 200)
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128 + Math.round(Math.sin((2 * Math.PI * f * i) / rate) * 6))
  return (wavCache[path] = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' })))
}

// ---- state: trash, resume, uploads -----------------------------------------------------

const trashBin: (TrashItem & { nodes: Node[] })[] = []
const resumes: { [path: string]: { position: number; duration: number; updated: string } } = {}
const uploadsById: { [id: string]: { dir: string; name: string; size: number; offset: number } } = {}
let idc = 1

function children(dir: string): Node[] {
  const out: Node[] = []
  for (const p in nodes) if (parentPath(p) === dir && p !== '/') out.push(nodes[p])
  return out
}

function subtree(path: string): string[] {
  return Object.keys(nodes).filter((p) => isInside(p, path))
}

function uniqueName(dir: string, name: string): string {
  if (!nodes[join(dir, name)]) return name
  const i = name.lastIndexOf('.')
  const stem = i > 0 ? name.slice(0, i) : name
  const ext = i > 0 ? name.slice(i) : ''
  for (let n = 2; ; n++) {
    const c = stem + ' (' + n + ')' + ext
    if (!nodes[join(dir, c)]) return c
  }
}

function moveTree(from: string, to: string, copy: boolean): void {
  for (const p of subtree(from)) {
    const np = to + p.slice(from.length)
    const n = nodes[p]
    nodes[np] = { ...n, e: { ...n.e, path: np, name: baseName(np) } }
    if (texts[p] !== undefined) texts[np] = texts[p]
    if (!copy) { delete nodes[p]; delete texts[p] }
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
const err = (status: number, error: string, message: string, extra: object = {}) => json({ error, message, ...extra }, status)

const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms))

function writableAt(path: string): boolean {
  const r = roots.filter((x) => '/' + x.name === rootOf(path))[0]
  return !!r && r.writable
}

async function handle(method: string, u: URL, init?: RequestInit): Promise<Response> {
  const p = u.pathname
  const q = u.searchParams
  await wait(60)
  if (p === '/api/auth/state') return json({ required: false, signedIn: true, name: 'mock', device: false })
  if (p === '/api/auth/users') return json([{ name: 'mock' }])
  if (p === '/api/roots') return json(roots)
  if (p === '/api/ls') {
    const dir = q.get('path') || '/'
    if (dir === '/') return json({ path: '/', entries: roots.map((r) => nodes['/' + r.name].e) })
    if (!nodes[dir] || !nodes[dir].e.dir) return err(404, 'not_found', 'No such folder')
    const hidden = q.get('hidden') === '1'
    const list = children(dir).map((n) => n.e).filter((e) => hidden || e.name.charAt(0) !== '.')
    return json({ path: dir, entries: sortEntries(list, (q.get('sort') || 'name') as SortKey, (q.get('order') || 'asc') as SortOrder) })
  }
  if (p === '/api/search') {
    const base = q.get('path') || '/'
    const term = (q.get('q') || '').toLowerCase()
    const limit = Number(q.get('limit')) || 200
    const all = Object.keys(nodes).filter((x) => x !== '/' && isInside(x, base) && x !== base && baseName(x).toLowerCase().indexOf(term) >= 0 && baseName(x).charAt(0) !== '.')
    return json({ entries: all.slice(0, limit).map((x) => nodes[x].e), truncated: all.length > limit })
  }
  if (p === '/api/resume') {
    const path = q.get('path') || ''
    if (method === 'PUT') {
      const b = JSON.parse(String(init && init.body))
      if (b.duration > 0 && b.position >= b.duration * 0.95) delete resumes[b.path]
      else resumes[b.path] = { position: b.position, duration: b.duration, updated: new Date().toISOString() }
      return new Response(null, { status: 204 })
    }
    return resumes[path] ? json(resumes[path]) : err(404, 'not_found', 'No resume')
  }
  if (p === '/api/trash') return json(trashBin.map((t) => ({ id: t.id, name: t.name, originalPath: t.originalPath, deletedAt: t.deletedAt, size: t.size, dir: t.dir })))
  if (p === '/api/trash/restore') {
    const b = JSON.parse(String(init && init.body)) as { ids: string[]; conflict: string }
    const taken = trashBin.filter((t) => b.ids.indexOf(t.id) >= 0 && nodes[t.originalPath]).map((t) => t.originalPath)
    if (taken.length && b.conflict === 'fail') return err(409, 'conflict', 'Exists', { conflicts: taken })
    const done: string[] = []
    for (const id of b.ids) {
      const i = trashBin.findIndex((t) => t.id === id)
      if (i < 0) continue
      const t = trashBin[i]
      let target = t.originalPath
      if (nodes[target]) {
        if (b.conflict === 'skip') continue
        if (b.conflict === 'rename') target = join(parentPath(target), uniqueName(parentPath(target), baseName(target)))
      }
      for (const n of t.nodes) {
        const np = target + n.e.path.slice(t.originalPath.length)
        nodes[np] = { ...n, e: { ...n.e, path: np, name: baseName(np) } }
      }
      trashBin.splice(i, 1)
      done.push(target)
    }
    return json({ done, skipped: [], conflicts: [] } as OpResult)
  }
  if (p === '/api/trash/purge') {
    const b = JSON.parse(String(init && init.body || '{}')) as { ids?: string[] }
    if (b.ids) for (const id of b.ids) { const i = trashBin.findIndex((t) => t.id === id); if (i >= 0) trashBin.splice(i, 1) }
    else trashBin.length = 0
    return new Response(null, { status: 204 })
  }
  if (p === '/api/ops') return ops(JSON.parse(String(init && init.body)))
  if (p === '/api/upload/init') {
    const b = JSON.parse(String(init && init.body)) as { dir: string; name: string; size: number; conflict: string }
    if (!writableAt(b.dir)) return err(403, 'read_only', 'Read-only')
    const id = 'u' + idc++
    uploadsById[id] = { dir: b.dir, name: b.name, size: b.size, offset: 0 }
    return json({ id, offset: 0 })
  }
  const up = /^\/api\/upload\/([^/]+)(\/finish)?$/.exec(p)
  if (up) {
    const s = uploadsById[up[1]]
    if (!s) return err(404, 'not_found', 'No upload')
    if (method === 'DELETE') { delete uploadsById[up[1]]; return new Response(null, { status: 204 }) }
    if (up[2]) {
      const name = uniqueName(s.dir, s.name)
      addFile(s.dir, name, s.size, 0)
      delete uploadsById[up[1]]
      return json({ path: join(s.dir, name) })
    }
    await wait(700)
    const body = init && init.body
    s.offset += body && typeof (body as Blob).size === 'number' ? (body as Blob).size : 0
    return json({ offset: s.offset })
  }
  if (p.indexOf('/api/state/') === 0) return method === 'PUT' ? new Response(null, { status: 204 }) : err(404, 'not_found', 'No state')
  if (p === '/api/probe') {
    const n = nodes[q.get('path') || '']
    return json({ duration: n && n.dur || 60, container: 'mp4', video: { codec: 'h264', width: 1920, height: 1080, fps: 30, rotation: 0 }, audio: [{ index: 0, codec: 'aac', channels: 2 }], subtitles: [], directPlay: { web: true, tizen: true } })
  }
  return err(404, 'not_found', 'Mock has no ' + p)
}

function ops(b: { op: string; path?: string; name?: string; paths?: string[]; to?: string; conflict?: string; text?: string }): Response {
  const bad = (path: string) => (writableAt(path) ? null : err(403, 'read_only', 'This folder is read-only'))
  switch (b.op) {
    case 'mkdir': {
      const r = bad(b.path!)
      if (r) return r
      if (nodes[b.path!]) return err(409, 'conflict', 'Exists', { conflicts: [b.path] })
      addDir(b.path!, 0)
      return new Response(null, { status: 204 })
    }
    case 'rename': {
      const r = bad(b.path!)
      if (r) return r
      const np = join(parentPath(b.path!), b.name!)
      if (nodes[np]) return err(409, 'conflict', 'A file with that name exists', { conflicts: [np] })
      moveTree(b.path!, np, false)
      return new Response(null, { status: 204 })
    }
    case 'write': {
      const r = bad(b.path!)
      if (r) return r
      texts[b.path!] = b.text || ''
      nodes[b.path!].e = { ...nodes[b.path!].e, size: (b.text || '').length, mtime: new Date().toISOString() }
      return new Response(null, { status: 204 })
    }
    case 'delete': {
      for (const path of b.paths!) {
        const r = bad(path)
        if (r) return r
      }
      for (const path of b.paths!) {
        const sub = subtree(path)
        const removed = sub.map((x) => nodes[x])
        const n = nodes[path]
        trashBin.unshift({ id: 't' + idc++, name: baseName(path), originalPath: path, deletedAt: new Date().toISOString(), size: n.e.size, dir: n.e.dir, nodes: removed })
        for (const x of sub) delete nodes[x]
      }
      return new Response(null, { status: 204 })
    }
    case 'move':
    case 'copy': {
      const copy = b.op === 'copy'
      if (!writableAt(b.to!) || (!copy && b.paths!.some((x) => !writableAt(x)))) return err(403, 'read_only', 'Read-only')
      const clashes = b.paths!.filter((x) => nodes[join(b.to!, baseName(x))]).map((x) => join(b.to!, baseName(x)))
      if (clashes.length && b.conflict === 'fail') return err(409, 'conflict', 'Names already exist', { conflicts: clashes })
      const res: OpResult = { done: [], skipped: [], conflicts: [] }
      for (const x of b.paths!) {
        let target = join(b.to!, baseName(x))
        if (nodes[target]) {
          if (b.conflict === 'skip') { res.skipped.push(x); continue }
          if (b.conflict === 'rename') target = join(b.to!, uniqueName(b.to!, baseName(x)))
          else for (const s of subtree(target)) delete nodes[s]
        }
        moveTree(x, target, copy)
        res.done.push(target)
      }
      return json(res)
    }
  }
  return err(400, 'bad_op', 'Unknown op')
}

export function installMock(): void {
  seed()
  const real = window.fetch.bind(window)
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const u = new URL(href, location.href)
    if (u.origin === location.origin && u.pathname.indexOf('/api/') === 0) return handle((init && init.method) || 'GET', u, init)
    return real(input as RequestInfo, init)
  }) as typeof fetch
  urlHooks.thumb = (path) => (nodes[path] ? svgUrl(nodes[path].e, false) : null)
  urlHooks.file = (path) => {
    const n = nodes[path]
    if (!n) return null
    if (n.e.kind === 'image') return svgUrl(n.e, true)
    if (n.e.kind === 'audio') return wavUrl(path, n.dur || 60)
    if (n.e.kind === 'text') return 'data:text/plain;charset=utf-8,' + encodeURIComponent(texts[path] !== undefined ? texts[path] : 'Contents of ' + n.e.name + '\n')
    return null
  }
}
