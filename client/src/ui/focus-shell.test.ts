// Line's d-pad picker (focus.ts pickNext) together with the transit-ui shell rules
// (focus-shell.ts), on a tiny fake DOM: the rail, a tabs screen with hidden panes, a sheet.
import { beforeEach, describe, expect, it } from 'vitest'
import { pickNext } from './focus'
import type { Box } from './focus'
import { forgetMainFocus, inReach, isBaseScope, rememberMainFocus, shellMove } from './transit/src/focus-shell'

class El {
  attrs: { [k: string]: string }
  children: El[] = []
  parentElement: El | null = null
  shown = true
  constructor(public name: string, attrs: { [k: string]: string } = {}, public box: Box | null = null) {
    this.attrs = Object.assign({}, attrs)
  }
  add(...kids: El[]): El {
    kids.forEach((k) => { k.parentElement = this; this.children.push(k) })
    return this
  }
  hasAttribute(a: string): boolean { return Object.prototype.hasOwnProperty.call(this.attrs, a) }
  getAttribute(a: string): string | null { return this.hasAttribute(a) ? this.attrs[a] : null }
  get isConnected(): boolean {
    let n: El = this
    while (n.parentElement) n = n.parentElement
    return n.name === 'document'
  }
  get displayed(): boolean {
    for (let n: El | null = this; n; n = n.parentElement) if (!n.shown) return false
    return true
  }
  get offsetWidth(): number { return this.displayed && this.box ? this.box.right - this.box.left : 0 }
  get offsetHeight(): number { return this.displayed && this.box ? this.box.bottom - this.box.top : 0 }
  getBoundingClientRect(): Box { return this.box || { left: 0, top: 0, right: 0, bottom: 0 } }
  contains(o: El | null): boolean {
    for (let n = o; n; n = n.parentElement) if (n === this) return true
    return false
  }
  querySelectorAll(sel: string): El[] {
    const m = /^\[([\w-]+)\]$/.exec(sel)
    if (!m) throw new Error('fake DOM: [attr] only, got ' + sel)
    const out: El[] = []
    const walk = (n: El) => n.children.forEach((c) => { if (c.hasAttribute(m[1])) out.push(c); walk(c) })
    walk(this)
    return out
  }
}

const bx = (left: number, top: number, w: number, h: number): Box => ({ left, top, right: left + w, bottom: top + h })
const f = (name: string, box: Box, extra: { [k: string]: string } = {}) => new El(name, Object.assign({ 'data-f': '' }, extra), box)
const H = (e: El) => e as unknown as HTMLElement

// 1920x1080 TV: the rail (Library current), a tabs screen with the Library grid shown and the
// Updates pane hidden (kept mounted), and a sheet that is not a base scope.
function page() {
  const doc = new El('document', {}, bx(0, 0, 1920, 1080))
  const nav = {
    library: f('nav-library', bx(8, 170, 112, 102), { 'aria-current': 'page' }),
    updates: f('nav-updates', bx(8, 280, 112, 102)),
    history: f('nav-history', bx(8, 390, 112, 102)),
    settings: f('nav-settings', bx(8, 950, 112, 102)),
  }
  const rail = new El('nav', { 'data-f-shell': '', 'data-f-group': 'nav' }, bx(0, 0, 128, 1080))
    .add(nav.library, nav.updates, nav.history, nav.settings)
  const search = f('search', bx(1680, 30, 54, 54))
  const cards = [0, 1, 2, 3, 4, 5].map((i) => f('card' + i, bx(192 + i * 282, 185 + (i > 2 ? 0 : 0), 256, 384)))
  const row2 = [0, 1, 2].map((i) => f('row2-' + i, bx(192 + i * 282, 640, 256, 384)))
  const library = new El('pane-library', {}, bx(128, 0, 1792, 1080)).add(search, ...cards, ...row2)
  const hiddenItem = f('updates-item', bx(192, 160, 1550, 120))
  const updates = new El('pane-updates', {}, bx(128, 0, 1792, 1080)).add(hiddenItem)
  updates.shown = false
  const screen = new El('screen', { 'data-f-base': '' }, bx(128, 0, 1792, 1080)).add(library, updates)
  const sheetRow = f('sheet-row', bx(1400, 300, 480, 60))
  const sheet = new El('sheet', {}, bx(1380, 200, 520, 600)).add(sheetRow)
  doc.add(rail, screen, sheet)
  return { doc, nav, rail, screen, search, cards, row2, hiddenItem, sheet, sheetRow }
}

const move = (p: ReturnType<typeof page>, from: El, dir: 'left' | 'right' | 'up' | 'down', scope: El = p.screen) =>
  shellMove(H(from), dir, H(scope), isBaseScope(H(scope)), pickNext, p.doc as unknown as ParentNode) as unknown as El | null

describe('d-pad with the shell nav (focus-shell + Line pickNext)', () => {
  beforeEach(() => forgetMainFocus())

  it('Left from the first column reaches the rail on the current tab', () => {
    const p = page()
    expect(move(p, p.cards[0], 'left')).toBe(p.nav.library)
    // Even from the second row, where no rail item but History is level with it.
    expect(move(p, p.row2[0], 'left')).toBe(p.nav.library)
  })

  it('moves along the grid as before', () => {
    const p = page()
    expect(move(p, p.cards[0], 'right')).toBe(p.cards[1])
    expect(move(p, p.cards[1], 'down')).toBe(p.row2[1])
  })

  it('Up and Down move along the rail; Right returns to the element that had focus', () => {
    const p = page()
    rememberMainFocus(H(p.row2[1]))
    expect(move(p, p.nav.library, 'down')).toBe(p.nav.updates)
    expect(move(p, p.nav.updates, 'right')).toBe(p.row2[1])
  })

  it('never lands on items of a hidden tab pane', () => {
    const p = page()
    rememberMainFocus(H(p.hiddenItem))
    // The remembered element is hidden (its pane is display:none): the move falls back to geometry.
    const next = move(p, p.nav.library, 'right')
    expect(next).not.toBe(p.hiddenItem)
    expect(p.cards.indexOf(next as El)).toBeGreaterThanOrEqual(0)
  })

  it('a rail item counts as focused in a base scope, not in a sheet', () => {
    const p = page()
    expect(inReach(H(p.nav.updates), H(p.screen), isBaseScope(H(p.screen)))).toBe(true)
    expect(inReach(H(p.nav.updates), H(p.sheet), isBaseScope(H(p.sheet)))).toBe(false)
  })

  it('a sheet keeps focus inside: no way out to the rail', () => {
    const p = page()
    expect(move(p, p.sheetRow, 'left', p.sheet)).toBeNull()
  })
})
