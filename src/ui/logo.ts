// The Vindo logo: a pixel-art television and the word "vindo" in pixel
// letters. This is the only place it is drawn. The page builds it inline
// (icons.ts), and `npm run brand` writes the README logos and the favicon
// from the same pixels, so edit the art here and run that.
//
// One character is one pixel and one SVG unit. Show it at a whole number of
// screen pixels per unit (16 rows: 32px, 48px, ...) to keep the edges sharp.

const COLOURS: Record<string, string> = {
  a: '#f0a35e', // case
  l: '#f6b679', // lit top edge
  d: '#c2763c', // shaded edge, antenna
  k: '#15110e', // screen, dials
  w: '#f4ebdd' // picture
}

export const ROWS = 16
export const TV_WIDTH = 20
export const WORD_WIDTH = 35

const TV = [
  '...d...........d....',
  '....d.........d.....',
  '.....d.......d......',
  '......dd...dd.......',
  '.llllllllllllllllll.',
  'laaaaaaaaaaaaaaaaaaa',
  'aaakkkkkkkkkkaaaaaaa',
  'aakkkkkkkkkkkkaakkaa',
  'aakkkkkkkkkkkkaakkaa',
  'aakkkkkkkkkkkkaaaaaa',
  'aakkkkkkkkkkkkaakkaa',
  'aakkkkkkkkkkkkaaaaaa',
  'aaakkkkkkkkkkaaakkaa',
  'aaaaaaaaaaaaaaaaaaad',
  '.dddddddddddddddddd.',
  '...dd..........dd...'
]

// What is on the screen, placed at SCREEN_X, SCREEN_Y.
const SCREEN_X = 2
const SCREEN_Y = 6
const PLAY = ['', '....ww', '....www', '....wwww', '....www', '....ww', '']
const NOISE = [
  ['..w..w.ww', '.w.ww...w.w', 'w...w.ww..w.', '.ww...w..w.w', 'w..w.w..ww', '.w..ww.w...w', '..w...w.w'],
  ['.w.ww..w.w', 'w..w..ww..w', '.w.w.w...ww', 'w..ww..w.w', '.ww...ww..ww', 'w..w.w..w', '.ww..w.w']
]

// A 16 by 16 set for browser tabs, where the full one would blur.
const FAVICON = [
  '..d..........d..',
  '...d........d...',
  '....dd....dd....',
  '.llllllllllllll.',
  'laaaaaaaaaaaaaaa',
  'aakkkkkkkkkkkkaa',
  'aakkkkwkkkkkkkaa',
  'aakkkkwwkkkkkkaa',
  'aakkkkwwwkkkkkaa',
  'aakkkkwwkkkkkkaa',
  'aakkkkwkkkkkkkaa',
  'aakkkkkkkkkkkkaa',
  'aaaaaaaaaaaaaaaa',
  'aaaaaaaaaaaaaaad',
  '.dddddddddddddd.',
  '..dd........dd..'
]

// Letters sit on the same line as the bottom of the set.
const BASELINE = 14
const LETTERS = [
  ['ww...ww', 'ww...ww', 'ww...ww', 'ww...ww', '.ww.ww.', '..www..', '...w...'],
  ['ww', 'ww', 'ww', 'ww', 'ww', 'ww', 'ww'],
  ['wwwww.', 'ww..ww', 'ww..ww', 'ww..ww', 'ww..ww', 'ww..ww', 'ww..ww'],
  ['....ww', '....ww', '....ww', '.wwwww', 'ww..ww', 'ww..ww', 'ww..ww', 'ww..ww', 'ww..ww', '.wwwww'],
  ['.wwww.', 'ww..ww', 'ww..ww', 'ww..ww', 'ww..ww', 'ww..ww', '.wwww.']
]

// The animation, in ms. Every change falls on a multiple of STEP (2% of the
// loop), and they all happen between FIRST and LAST.
const LOOP = 6000
const STEP = 120
const FIRST = 1800
const LAST = 3360

/** One path covering every pixel of one colour, in horizontal runs. */
function trace(rows: string[], colour: string, x0: number, y0: number): string {
  let d = ''
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== colour) continue
      const start = x
      while (row[x + 1] === colour) x++
      const n = x + 1 - start
      d += `M${x0 + start} ${y0 + y}h${n}v1h-${n}z`
    }
  })
  return d
}

function paint(rows: string[]): string {
  return Object.entries(COLOURS)
    .map(([key, fill]) => [fill, trace(rows, key, 0, 0)])
    .filter(([, d]) => d)
    .map(([fill, d]) => `<path fill="${fill}" d="${d}"/>`)
    .join('')
}

/** The set: every few seconds it loses the channel and finds it again. */
export function tvMarkup(): string {
  const on = (rows: string[], cls: string) =>
    `<path class="${cls}" fill="${COLOURS.w}" d="${trace(rows, 'w', SCREEN_X, SCREEN_Y)}"/>`
  return (
    '<g shape-rendering="crispEdges">' +
    paint(TV) +
    on(PLAY, 'vl-play') +
    on(NOISE[0]!, 'vl-n1') +
    on(NOISE[1]!, 'vl-n2') +
    `<path class="vl-line" fill="${COLOURS.w}" d="M2 9h12v1h-12z"/>` +
    `<path class="vl-dial" fill="${COLOURS.w}" d="M16 10h2v1h-2z"/>` +
    '</g>'
  )
}

/** The word: as the picture returns, its letters hop one after another. */
export function wordMarkup(fill: string): string {
  let x = 0
  const letters = LETTERS.map((rows, i) => {
    const d = trace(rows, 'w', x, BASELINE - rows.length + 1)
    const dot = i === 1 ? `<path class="vl-dot" d="M${x} 5h2v2h-2z"/>` : ''
    x += rows[rows.length - 1]!.length + 2
    return `<g class="vl-hop" style="animation-delay:${i * STEP}ms"><path d="${d}"/>${dot}</g>`
  })
  return `<g shape-rendering="crispEdges" fill="${fill}">${letters.join('')}</g>`
}

export function faviconMarkup(): string {
  return `<g shape-rendering="crispEdges">${paint(FAVICON)}</g>`
}

// Everything moves in whole pixels and hard steps, as old hardware did. At
// rest (and with reduced motion) the set shows the play sign.
export const LOGO_CSS =
  '.vl-n1,.vl-n2,.vl-line,.vl-dial{opacity:0}' +
  `.vl-play,.vl-n1,.vl-n2,.vl-line,.vl-dial,.vl-hop,.vl-dot{animation:${LOOP}ms step-end infinite}` +
  '.vl-play{animation-name:vl-play}.vl-n1{animation-name:vl-n1}.vl-n2{animation-name:vl-n2}' +
  '.vl-line{animation-name:vl-line}.vl-dial{animation-name:vl-dial}' +
  `.vl-hop{animation-name:vl-hop}.vl-dot{animation-name:vl-dot;animation-delay:${STEP}ms}` +
  '@keyframes vl-play{0%,42%{opacity:1}30%{opacity:0}}' +
  '@keyframes vl-n1{0%,32%,36%,40%{opacity:0}30%,34%,38%{opacity:.85}}' +
  '@keyframes vl-n2{0%,34%,38%,40%{opacity:0}32%,36%{opacity:.85}}' +
  '@keyframes vl-line{0%,42%{opacity:0}40%{opacity:1}}' +
  '@keyframes vl-dial{0%,42%{opacity:0}30%{opacity:1}}' +
  `@keyframes vl-hop{0%,48%{transform:none;fill:inherit}42%,46%{transform:translateY(-1px);fill:${COLOURS.a}}44%{transform:translateY(-2px);fill:${COLOURS.a}}}` +
  '@keyframes vl-dot{0%,50%{transform:none}44%,48%{transform:translateY(-1px)}46%{transform:translateY(-2px)}}' +
  '@media (prefers-reduced-motion:reduce){.vl-play,.vl-n1,.vl-n2,.vl-line,.vl-dial,.vl-hop,.vl-dot{animation:none}}'

/**
 * Runs the animation from a timer. Left to itself Chrome redraws a stepped
 * animation 60 times a second (about 5% of a core, next to a film), so on the
 * page the keyframes are held paused and moved on only when a pixel changes.
 * Stops by itself once the element has left the page.
 */
export function animateLogo(el: SVGSVGElement): void {
  let t = FIRST
  const tick = () => {
    if (!el.isConnected) return
    // Empty with reduced motion, or while hidden.
    for (const a of el.getAnimations({subtree: true})) a.currentTime = t + 1
    const done = t >= LAST
    t = done ? FIRST : t + STEP
    setTimeout(tick, done ? LOOP - (LAST - FIRST) : STEP)
  }
  setTimeout(tick, FIRST)
}

export const HELD_CSS = '.mark *,.wordmark *{animation-play-state:paused}'
