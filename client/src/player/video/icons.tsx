// Player glyphs: the transit-ui set (vendored at ui/transit) plus the few a raw-file player needs
// that the family set does not have (rotate, zoom, lock, scissors, pan, ±10 s, frame step). Same
// house style: 24x24, currentColor stroke 2, round caps.

import { ICONS } from '../../ui/transit/src/icons'

const EXTRA: { [name: string]: string } = {
  rotate: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20 20M10.5 8v5M8 10.5h5"/>',
  lock: '<rect x="5" y="11" width="14" height="9.5" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9.5" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/>',
  scissors: '<circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><path d="M8.6 8.4L20 17M8.6 15.6L20 7"/>',
  pan: '<path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>',
  speed: '<path d="M4.5 17a8 8 0 1 1 15 0"/><path d="M12 13l4-4"/>',
  back10: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/>'
    + '<text x="12.6" y="15.3" font-size="7.2" text-anchor="middle" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700">10</text>',
  fwd10: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4.5h-4.5"/>'
    + '<text x="11.4" y="15.3" font-size="7.2" text-anchor="middle" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700">10</text>',
  'frame-prev': '<rect x="13" y="5" width="8" height="14" rx="1.5"/><path d="M10 12H3M6 9l-3 3 3 3"/>',
  'frame-next': '<rect x="3" y="5" width="8" height="14" rx="1.5"/><path d="M14 12h7M18 9l3 3-3 3"/>',
  volume: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  loop: '<path d="M4 11V9a3 3 0 0 1 3-3h12l-3-3M20 13v2a3 3 0 0 1-3 3H5l3 3"/>',
  'mark-in': '<path d="M8 4v16M8 4h4M8 20h4"/><path d="M13 12h7M17 9l3 3-3 3"/>',
  'mark-out': '<path d="M16 4v16M16 4h-4M16 20h-4"/><path d="M11 12H4M7 9l-3 3 3 3"/>',
}

const SET = ICONS as unknown as { [name: string]: string }

export function Ico(props: { name: string; class?: string }) {
  const markup = EXTRA[props.name] || SET[props.name] || '<rect x="7" y="7" width="10" height="10" rx="2.5"/>'
  return (
    <svg
      class={'icon vp-ico' + (props.class ? ' ' + props.class : '')}
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      focusable="false"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  )
}
