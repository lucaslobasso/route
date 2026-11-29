// Display formatting. Pure.

export function formatSize(bytes: number): string {
  if (!(bytes >= 0)) return ''
  if (bytes < 1000) return bytes + ' B'
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = bytes
  let i = -1
  do {
    v /= 1024
    i++
  } while (v >= 1000 && i < units.length - 1)
  return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + ' ' + units[i]
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "28 Nov 2026" (with the year only when it is not the current one: "28 Nov"). */
export function formatDate(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso)
  if (!t) return ''
  const d = new Date(t)
  const same = d.getFullYear() === new Date(now).getFullYear()
  return d.getDate() + ' ' + MONTHS[d.getMonth()] + (same ? '' : ' ' + d.getFullYear())
}

export function formatDateTime(iso: string): string {
  const t = Date.parse(iso)
  if (!t) return ''
  const d = new Date(t)
  const p = (n: number) => (n < 10 ? '0' : '') + n
  return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + ', ' + p(d.getHours()) + ':' + p(d.getMinutes())
}

/** 75 -> "1:15", 3725 -> "1:02:05". */
export function formatClock(seconds: number): string {
  if (!(seconds >= 0) || !isFinite(seconds)) return '0:00'
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const p = (n: number) => (n < 10 ? '0' : '') + n
  return h > 0 ? h + ':' + p(m) + ':' + p(r) : m + ':' + p(r)
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", else the date. */
export function relativeTime(ms: number, now: number = Date.now()): string {
  if (!ms) return ''
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return Math.floor(s / 60) + ' min ago'
  if (s < 86400) return Math.floor(s / 3600) + ' h ago'
  const d = Math.floor(s / 86400)
  if (d === 1) return 'yesterday'
  if (d < 7) return d + ' days ago'
  return formatDate(new Date(ms).toISOString(), now)
}

export function percent(loaded: number, total: number): number {
  if (!(total > 0)) return 0
  return Math.max(0, Math.min(100, Math.round((loaded / total) * 100)))
}

export function plural(n: number, one: string, many?: string): string {
  return n + ' ' + (n === 1 ? one : many || one + 's')
}
