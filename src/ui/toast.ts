import {h} from './dom'

type ToastOptions = {
  tone?: 'info' | 'warn'
  timeout?: number
  action?: {label: string; run: () => void}
}

let container: HTMLElement | null = null

export function toast(text: string, opts: ToastOptions = {}): void {
  if (!container || !container.isConnected) {
    container = h('div', {class: 'toasts', role: 'status', 'aria-live': 'polite'})
    document.body.append(container)
  }
  // Show toasts over the picture too while it is full screen.
  const host = document.fullscreenElement ?? document.body
  if (container.parentElement !== host) host.append(container)

  const el = h('div', {class: `toast ${opts.tone ?? 'info'}`}, h('span', {text}))
  const close = () => el.remove()
  if (opts.action) {
    const {label, run} = opts.action
    el.append(
      h('button', {
        class: 'btn small primary',
        text: label,
        onclick: () => {
          run()
          close()
        }
      })
    )
  }
  el.append(h('button', {class: 'btn small ghost', 'aria-label': 'Dismiss', text: '✕', onclick: close}))
  container.append(el)
  while (container.children.length > 3) container.firstElementChild?.remove()
  setTimeout(close, opts.timeout ?? 5000)
}
