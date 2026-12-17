import {config} from '../config'
import {newRoomId, parseRoomId} from '../lib/ids'
import {h} from './dom'
import {icon, mark, wordmark} from './icons'

export function mountLanding(root: HTMLElement, error?: string): void {
  document.title = 'Vindo · watch together'
  const errorEl = h('div', {class: 'form-error', role: 'alert', text: error ?? ''})
  const codeInput = h('input', {
    class: 'field',
    placeholder: 'Room link or code',
    'aria-label': 'Room link or code',
    autocomplete: 'off',
    spellcheck: 'false'
  })

  const join = (e: Event) => {
    e.preventDefault()
    const id = parseRoomId(codeInput.value)
    if (!id) {
      errorEl.textContent = 'That does not look like a Vindo link or room code.'
      codeInput.focus()
      return
    }
    location.hash = id
  }

  const fact = (name: Parameters<typeof icon>[0], title: string, body: string) =>
    h('div', {class: 'fact'}, icon(name), h('h3', {text: title}), h('p', {text: body}))

  root.replaceChildren(
    h(
      'div',
      {class: 'landing'},
      h(
        'header',
        {class: 'landing-top'},
        h('a', {class: 'brand', href: './', 'aria-label': 'Vindo home'}, mark(26), wordmark(20)),
        h('a', {class: 'gh', href: config.repoUrl, target: '_blank', rel: 'noopener'}, icon('github'), 'Source')
      ),
      h(
        'main',
        {class: 'hero'},
        h('h1', null, 'Pull up a chair. ', h('em', {text: 'Watch together.'})),
        h('p', {
          class: 'lede',
          text:
            'Share one screen with its sound to a room of friends, and chat while you watch. ' +
            'Straight from browser to browser. No sign-up, no app, nothing stored.'
        }),
        h(
          'div',
          {class: 'actions'},
          h(
            'button',
            {class: 'btn primary', onclick: () => (location.hash = newRoomId())},
            icon('screen'),
            'Start a room'
          ),
          h(
            'form',
            {class: 'join-form', onsubmit: join},
            codeInput,
            h('button', {class: 'btn', type: 'submit', text: 'Join'})
          )
        ),
        errorEl,
        h(
          'section',
          {class: 'facts', 'aria-label': 'How Vindo works'},
          fact('bolt', 'Direct and fast', 'Your screen goes straight to each friend over WebRTC, tuned for low delay.'),
          fact('chat', 'Screen, sound, chat', 'One person shares a tab, window or screen with audio. Everyone chats.'),
          fact('lock', 'Nothing kept', 'No accounts, no database. The chat disappears when you leave the room.')
        )
      ),
      h(
        'footer',
        {class: 'landing-foot'},
        'Vindo is open source under the Apache 2.0 licence. ',
        h('a', {href: config.repoUrl, target: '_blank', rel: 'noopener', text: 'Host your own'}),
        '.'
      )
    )
  )
}
