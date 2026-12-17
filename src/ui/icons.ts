import {svg} from './dom'

// Static icon paths, 24x24, drawn with currentColor strokes.
const paths = {
  screen: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  share: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 14V8M9 10.5 12 7.5l3 3M8 21h8"/>',
  stop: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="m9.5 8 5 5M14.5 8l-5 5M8 21h8"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  full: '<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>',
  exitFull: '<path d="M9 4v4a1 1 0 0 1-1 1H4M20 9h-4a1 1 0 0 1-1-1V4M15 20v-4a1 1 0 0 1 1-1h4M4 15h4a1 1 0 0 1 1 1v4"/>',
  volume: '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  send: '<path d="M4 12 20 4l-4 16-4-7z"/><path d="m12 13 8-9"/>',
  leave: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10"/>',
  chat: '<path d="M5 18.5V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8z"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  bolt: '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>',
  popout: '<path d="M14 4h6v6M20 4l-8 8"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  lamp: '<path d="M8 3h8l3 8H5z"/><path d="M12 11v9M8 21h8"/>',
  sofa: '<path d="M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3"/><path d="M2 13a2 2 0 0 1 4 0v2h12v-2a2 2 0 0 1 4 0v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM5 19v2M19 19v2"/>',
  people: '<circle cx="9" cy="8.5" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0M16 5.5a3.5 3.5 0 0 1 0 6.5M21 20a6 6 0 0 0-4-5.6"/>',
  github:
    '<path d="M9 19c-4.5 1.5-4.5-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>'
} as const

export type IconName = keyof typeof paths

export function icon(name: IconName): SVGSVGElement {
  return svg(paths[name])
}

/** The Vindo mark: a screen with a play button. */
export function mark(size = 28): SVGSVGElement {
  const el = svg(
    '<rect x="0" y="0" width="44" height="34" rx="9" fill="#f0a35e"/>' +
      '<path d="M18 10.5v13l11-6.5z" fill="#15110e"/>' +
      '<rect x="14" y="37" width="16" height="3" rx="1.5" fill="#f0a35e"/>',
    'mark',
    '0 0 44 40'
  )
  el.setAttribute('width', String(Math.round((size * 44) / 40)))
  el.setAttribute('height', String(size))
  return el
}

/** The "vindo" wordmark, drawn as strokes so it needs no web font. */
export function wordmark(height = 20): SVGSVGElement {
  const el = svg(
    '<g fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M2.5 9.5 12.5 29.5 22.5 9.5"/>' +
      '<path d="M32.5 9.5v20"/><circle cx="32.5" cy="1.5" r="0.4"/>' +
      '<path d="M42.5 29.5v-20M42.5 17.5a8 8 0 0 1 16 0v12"/>' +
      '<circle cx="76.5" cy="19.5" r="10"/><path d="M86.5 -3.5v33"/>' +
      '<circle cx="106.5" cy="19.5" r="10"/>' +
      '</g>',
    'wordmark',
    '0 -6 119 38'
  )
  el.setAttribute('height', String(height))
  el.setAttribute('width', String(Math.round((height * 119) / 38)))
  return el
}
