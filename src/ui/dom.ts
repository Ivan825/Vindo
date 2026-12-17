// Tiny DOM helpers. Text is always set with textContent, never innerHTML,
// so names and chat messages cannot inject markup.

type Child = Node | string | null | undefined | false
type Props = Record<string, unknown>

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue
      if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), v as EventListener)
      } else if (k === 'class') {
        el.className = String(v)
      } else if (k === 'text') {
        el.textContent = String(v)
      } else if (k in el && typeof v !== 'string') {
        ;(el as unknown as Record<string, unknown>)[k] = v
      } else {
        el.setAttribute(k, v === true ? '' : String(v))
      }
    }
  }
  append(el, children)
  return el
}

export function append(el: Element, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue
    el.append(typeof c === 'string' ? document.createTextNode(c) : c)
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Builds an SVG from trusted, static markup defined in this codebase. */
export function svg(markup: string, className = 'icon', viewBox = '0 0 24 24'): SVGSVGElement {
  const el = document.createElementNS(SVG_NS, 'svg')
  el.setAttribute('viewBox', viewBox)
  el.setAttribute('class', className)
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = markup
  return el
}

/** Splits text into text nodes and http(s) links. */
export function linkify(text: string): Node[] {
  const out: Node[] = []
  const re = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi
  let last = 0
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0
    if (i > last) out.push(document.createTextNode(text.slice(last, i)))
    out.push(h('a', {href: m[0], target: '_blank', rel: 'noopener noreferrer nofollow', text: m[0]}))
    last = i + m[0].length
  }
  if (last < text.length) out.push(document.createTextNode(text.slice(last)))
  return out
}

/** A stable, readable colour for a name. */
export function colorFor(seed: string): string {
  let hash = 0
  for (const ch of seed) hash = (hash * 31 + ch.codePointAt(0)!) | 0
  const hue = Math.abs(hash) % 360
  return `hsl(${hue} 70% 68%)`
}

export function initial(name: string): string {
  return (Array.from(name.trim())[0] ?? '?').toUpperCase()
}

export function store(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value)
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
