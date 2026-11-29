// The root tabs (rail / bottom bar items). Pure, so it can be tested without a DOM.

import type { NavItem } from './transit/src/Nav'

export type Tab = 'files' | 'recent' | 'search' | 'settings'

/** Every tab, in rail order (settings pinned at the bottom of the rail, above the clock). */
export const TAB_ORDER: Tab[] = ['files', 'recent', 'search', 'settings']

export interface Start {
  tab: Tab
  /** `?path=` deep link into Files. */
  path: string | null
}

/** `?tab=` (the PWA shortcuts in manifest.webmanifest) and `?path=` (a folder to open). */
export function startState(search: string): Start {
  const q = search || ''
  const t = /[?&]tab=([a-z]+)/.exec(q)
  const p = /[?&]path=([^&]*)/.exec(q)
  let path: string | null = null
  if (p) {
    try {
      const d = decodeURIComponent(p[1].replace(/\+/g, ' '))
      if (d.charAt(0) === '/') path = d
    } catch (e) {
      path = null
    }
  }
  const tab = t && TAB_ORDER.indexOf(t[1] as Tab) >= 0 ? (t[1] as Tab) : 'files'
  return { tab: path && !t ? 'files' : tab, path }
}

export function navItems(): { items: NavItem[]; foot: NavItem[] } {
  return {
    items: [
      { id: 'files', label: 'Files', icon: 'folder' },
      { id: 'recent', label: 'Recent', icon: 'history' },
      { id: 'search', label: 'Search', icon: 'search' },
    ],
    foot: [{ id: 'settings', label: 'Settings', icon: 'settings' }],
  }
}

/** The phone bar's order: Files, Recent, Search, Settings. */
export function barOrder(nav: { items: NavItem[]; foot: NavItem[] }): string[] {
  return nav.items.concat(nav.foot).filter((i) => !i.hidden).map((i) => i.id)
}
