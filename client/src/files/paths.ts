// Virtual path helpers ("/<Root>/<rel>"). Pure.

export interface Crumb {
  name: string
  path: string
}

/** "/" is the list of roots; its crumb is called "Folders". */
export const ROOTS_NAME = 'Folders'

export function normalize(path: string): string {
  const parts = path.split('/').filter((p) => p !== '' && p !== '.')
  return '/' + parts.join('/')
}

export function segments(path: string): string[] {
  return path.split('/').filter((p) => p !== '')
}

/** The crumbs of a path, starting with the roots crumb: "/A/B" -> [Folders, A, B]. */
export function crumbs(path: string): Crumb[] {
  const out: Crumb[] = [{ name: ROOTS_NAME, path: '/' }]
  let acc = ''
  for (const s of segments(path)) {
    acc += '/' + s
    out.push({ name: s, path: acc })
  }
  return out
}

/** "/A/B/C" -> ["/", "/A", "/A/B", "/A/B/C"]: the stack a deep link opens with. */
export function ancestors(path: string): string[] {
  return crumbs(path).map((c) => c.path)
}

export function parentPath(path: string): string {
  const s = segments(path)
  s.pop()
  return s.length ? '/' + s.join('/') : '/'
}

export function baseName(path: string): string {
  const s = segments(path)
  return s.length ? s[s.length - 1] : ''
}

export function rootOf(path: string): string {
  const s = segments(path)
  return s.length ? '/' + s[0] : '/'
}

export function join(dir: string, name: string): string {
  return (dir === '/' ? '' : dir.replace(/\/+$/, '')) + '/' + name
}

/** True when `path` is `dir` or lies below it. */
export function isInside(path: string, dir: string): boolean {
  if (dir === '/') return true
  return path === dir || path.indexOf(dir + '/') === 0
}

export function splitName(name: string): { stem: string; ext: string } {
  const i = name.lastIndexOf('.')
  if (i <= 0 || i === name.length - 1) return { stem: name, ext: '' }
  return { stem: name.slice(0, i), ext: name.slice(i + 1) }
}

/**
 * Shortens a long name in the middle, keeping the start and the end (the extension stays visible):
 * "A very long recording name.m4a" -> "A very long…name.m4a".
 */
export function middleEllipsis(name: string, max: number): string {
  if (name.length <= max || max < 5) return name
  const keep = max - 1
  const tail = Math.ceil(keep / 2.5)
  const head = keep - tail
  return name.slice(0, head).replace(/\s+$/, '') + '…' + name.slice(name.length - tail).replace(/^\s+/, '')
}

/** Why `paths` cannot be moved or copied into `to`, or null when it can. */
export function invalidTarget(paths: string[], to: string, op: 'move' | 'copy'): string | null {
  if (to === '/') return 'Pick a folder inside one of the roots.'
  for (const p of paths) {
    if (isInside(to, p)) return 'A folder cannot go into itself.'
    if (op === 'move' && parentPath(p) === to) return 'Already in this folder.'
  }
  return null
}

/** Why `name` cannot be a file or folder name, or null. */
export function nameProblem(name: string): string | null {
  const v = name.trim()
  if (!v) return null
  if (/[\\/:*?"<>|]/.test(v)) return 'A name cannot contain \\ / : * ? " < > |'
  if (v === '.' || v === '..') return 'Not a valid name.'
  return null
}
