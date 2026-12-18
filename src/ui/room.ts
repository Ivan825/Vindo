import type {ChatMessage} from '../lib/chat'
import {MESSAGE_MAX} from '../lib/chat'
import {cleanName, NAME_MAX} from '../lib/ids'
import {PRESET_LABEL, type ContentMode, type QualityPreset} from '../lib/quality'
import {formatBitrate, health, type SendStats, type ViewerStats} from '../lib/stats'
import {canShareScreen, surfaceLabel} from '../net/capture'
import type {LatencyMode} from '../net/receiver'
import {Session, type Person, type RoomStatus, type Stage} from '../net/session'
import {colorFor, h, initial, linkify, store} from './dom'
import {icon, mark, wordmark, type IconName} from './icons'
import {toast} from './toast'

const NAME_KEY = 'vindo:name'
const VOLUME_KEY = 'vindo:volume'
const LATENCY_KEY = 'vindo:latency'
const FS_CHAT_KEY = 'vindo:fullscreen-chat'

/** Asks for a display name, then joins. */
export function mountRoom(root: HTMLElement, roomId: string): void {
  document.title = 'Join · Vindo'
  const input = h('input', {
    class: 'field',
    placeholder: 'Your name',
    'aria-label': 'Your name',
    maxlength: String(NAME_MAX),
    autocomplete: 'nickname',
    required: true,
    value: store(NAME_KEY) ?? ''
  })
  const submit = (e: Event) => {
    e.preventDefault()
    const name = cleanName(input.value)
    if (!name) {
      input.focus()
      return
    }
    store(NAME_KEY, name)
    backdrop.remove()
    enterRoom(root, roomId, name)
  }
  const backdrop = h(
    'div',
    {class: 'modal-backdrop'},
    h(
      'div',
      {class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'join-title'},
      mark(48),
      h('h2', {id: 'join-title', text: 'Pull up a chair'}),
      h('p', null, 'What should your friends call you in ', h('code', {text: roomId}), '?'),
      h(
        'form',
        {onsubmit: submit},
        input,
        h('button', {class: 'btn primary', type: 'submit'}, icon('sofa'), 'Join the room')
      ),
      h('p', {
        class: 'fine',
        text: 'Your name is only seen by people in this room. Chat is not saved anywhere and is gone when you leave.'
      })
    )
  )
  root.replaceChildren(backdrop)
  input.focus()
  input.select()
}

function enterRoom(root: HTMLElement, roomId: string, name: string): void {
  document.title = `${roomId} · Vindo`
  const session = new Session(roomId, name)
  // `?debug` exposes the session for tests and troubleshooting.
  if (new URLSearchParams(location.search).has('debug')) {
    ;(window as unknown as {vindo: Session}).vindo = session
  }
  const canShare = canShareScreen()
  const inviteUrl = `${location.origin}${location.pathname}#${roomId}`

  // ---- persistent view state ----
  let people: Person[] = session.people()
  let stage: Stage = session.currentStage
  let status: RoomStatus = 'connecting'
  let mode: ContentMode = 'motion'
  let preset: QualityPreset = 'high'
  let latency: LatencyMode = store(LATENCY_KEY) === 'smooth' ? 'smooth' : 'live'
  let volume = clamp(Number(store(VOLUME_KEY) ?? '1'), 0, 1)
  let muted = false
  let soundBlocked = false
  let showStats = false
  let pollingSent = false
  // Whether chat messages float over the picture in full screen.
  let fsMessages = store(FS_CHAT_KEY) !== 'off'
  let lastStats: ViewerStats | null = null
  let poorSeconds = 0
  let suggestedSmooth = false
  let starting = false
  let wakeLock: {release: () => Promise<void>} | null = null
  session.setLatency(latency)

  // ---- elements ----
  const video = h('video', {playsInline: true, autoplay: true, hidden: true}) as HTMLVideoElement
  video.disablePictureInPicture = false
  const empty = h('div', {class: 'stage-empty'})
  const pillArea = h('div')
  const healthArea = h('div')
  const statsPanel = h('div', {class: 'stats-panel', hidden: true})
  const center = h('div', {class: 'center-overlay'})
  const controls = h('div', {class: 'controls on-video'})
  const fsChat = h('div', {class: 'fs-chat', 'aria-live': 'polite'})
  const fsInput = h('input', {placeholder: 'Say something…', maxlength: String(MESSAGE_MAX), 'aria-label': 'Message'})
  const fsForm = h('form', {class: 'fs-input', hidden: true}, fsInput)
  fsChat.append(fsForm)

  const stageEl = h(
    'section',
    {class: 'stage', 'aria-label': 'Shared screen'},
    video,
    empty,
    h('div', {class: 'stage-top'}, pillArea, healthArea),
    statsPanel,
    center,
    fsChat,
    controls
  )

  const peopleList = h('ul')
  const peopleCount = h('span', {class: 'count'})
  const messages = h('ul', {class: 'messages', 'aria-live': 'polite'})
  const emptyChat = h('li', {class: 'empty', text: 'Say hi. Messages last only while you are in the room.'})
  messages.append(emptyChat)
  const textarea = h('textarea', {
    class: 'field',
    rows: '1',
    placeholder: 'Message the room',
    'aria-label': 'Message the room',
    maxlength: String(MESSAGE_MAX)
  }) as HTMLTextAreaElement
  const sendBtn = h('button', {class: 'btn primary', type: 'submit', 'aria-label': 'Send'}, icon('send'))
  const composer = h('form', {class: 'composer'}, textarea, sendBtn)

  const popBtn = h(
    'button',
    {class: 'btn small ghost', title: 'Keep the chat in a small window above every tab', hidden: !('documentPictureInPicture' in window)},
    icon('popout'),
    'Pop out'
  )
  const chatPanel = h(
    'section',
    {class: 'panel chat', 'aria-label': 'Chat'},
    h('div', {class: 'chat-head'}, h('h2', {text: 'Chat'}), popBtn),
    messages,
    composer
  )

  const connEl = h('span', {class: 'conn'})
  const copyBtn = h('button', {class: 'btn small ghost icon-only', title: 'Copy invite link', 'aria-label': 'Copy invite link'}, icon('copy'))

  root.replaceChildren(
    h(
      'div',
      {class: 'room'},
      h(
        'header',
        {class: 'topbar'},
        h('a', {class: 'brand', href: location.pathname, 'aria-label': 'Leave and go home'}, mark(), h('span', {class: 'hide-sm'}, wordmark())),
        h('div', {class: 'room-chip', title: 'Room code'}, h('span', {text: roomId}), copyBtn),
        h('div', {class: 'spacer'}),
        connEl,
        h('button', {class: 'btn small danger', onclick: leave}, icon('leave'), h('span', {class: 'hide-sm', text: 'Leave'}))
      ),
      h(
        'main',
        {class: 'layout'},
        stageEl,
        h(
          'aside',
          {class: 'side'},
          h('section', {class: 'panel people', 'aria-label': 'People'}, h('h2', null, 'In the room', peopleCount), peopleList),
          chatPanel
        )
      )
    )
  )

  // ---- actions ----

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteUrl)
      toast('Invite link copied. Send it to your friends.')
    } catch {
      toast(`Copy this link: ${inviteUrl}`, {timeout: 10000})
    }
  }
  copyBtn.addEventListener('click', copyInvite)

  async function startShare() {
    if (starting) return
    starting = true
    renderControls()
    try {
      await session.startShare(mode, preset)
    } catch (err) {
      const name = (err as Error)?.name
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        toast('Could not start sharing. ' + ((err as Error)?.message ?? ''), {tone: 'warn'})
      }
    } finally {
      starting = false
      renderControls()
    }
  }

  async function leave() {
    await session.leave()
    location.href = location.pathname
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void stageEl.requestFullscreen?.().catch(() => {})
  }

  function setMuted(m: boolean) {
    muted = m
    video.muted = m || stage.kind !== 'remote'
    renderControls()
  }

  function setLatency(m: LatencyMode) {
    latency = m
    store(LATENCY_KEY, m)
    session.setLatency(m)
    renderControls()
  }

  function say(text: string) {
    if (!text.trim()) return
    session.say(text)
  }

  // ---- chat ----

  composer.addEventListener('submit', e => {
    e.preventDefault()
    say(textarea.value)
    textarea.value = ''
    autoGrow()
    textarea.focus()
  })
  textarea.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      composer.requestSubmit()
    }
  })
  const autoGrow = () => {
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight + 2, 120)}px`
  }
  textarea.addEventListener('input', autoGrow)

  fsForm.addEventListener('submit', e => {
    e.preventDefault()
    say(fsInput.value)
    fsInput.value = ''
    fsForm.hidden = true
    stageEl.focus()
  })
  fsInput.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      fsForm.hidden = true
    }
  })

  let lastSender = ''
  let lastAt = 0

  function addItem(li: HTMLLIElement) {
    emptyChat.remove()
    const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80
    messages.append(li)
    if (nearBottom || li.classList.contains('mine')) messages.scrollTop = messages.scrollHeight
  }

  function addMessage(m: ChatMessage) {
    const mine = m.from === session.people()[0].id || m.from === 'self'
    const grouped = m.from === lastSender && m.ts - lastAt < 120_000
    lastSender = m.from
    lastAt = m.ts
    const li = h('li', {class: `msg${mine ? ' mine' : ''}${grouped ? '' : ' first'}`})
    if (!grouped) {
      const time = new Date(m.ts).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
      li.append(
        h(
          'div',
          {class: 'meta'},
          h('b', {text: mine ? 'You' : m.name, style: mine ? '' : `color:${colorFor(m.from)}`}),
          h('time', {text: time})
        )
      )
    }
    const text = h('div', {class: 'text'})
    text.append(...linkify(m.text))
    li.append(text)
    addItem(li)

    // Over the picture while full screen. With messages turned off, your own
    // still shows, so you know it was sent.
    if (fsMessages || mine) {
      floatOver(8000, h('b', {text: mine ? 'You' : m.name, style: `color:${colorFor(m.from)}`}), m.text)
    }
  }

  function floatOver(ms: number, ...content: (Node | string)[]) {
    if (document.fullscreenElement !== stageEl) return
    const bubble = h('div', {class: 'fs-msg'}, ...content)
    fsChat.insertBefore(bubble, fsForm)
    while (fsChat.querySelectorAll('.fs-msg').length > 5) fsChat.querySelector('.fs-msg')?.remove()
    setTimeout(() => bubble.classList.add('gone'), ms)
    setTimeout(() => bubble.remove(), ms + 700)
  }

  function toggleFsMessages() {
    fsMessages = !fsMessages
    store(FS_CHAT_KEY, fsMessages ? 'on' : 'off')
    for (const el of fsChat.querySelectorAll('.fs-msg')) el.remove()
    floatOver(2500, fsMessages ? 'Chat messages will show here.' : 'Chat messages hidden. Press C to show them again.')
    renderControls()
    wake()
  }

  function addSystem(text: string) {
    lastSender = ''
    addItem(h('li', {class: 'msg system', text}))
  }

  // ---- people ----

  let renaming = false

  function renderPeople() {
    peopleCount.textContent = String(people.length)
    const sharerIsMe = stage.kind === 'local'
    peopleList.replaceChildren(
      ...people.map(p => {
        const sub = h('div', {class: 'sub'})
        if (p.sharing) {
          sub.append(h('span', {class: 'badge', text: 'Sharing'}))
        } else if (sharerIsMe && !p.self) {
          sub.append(...viewerLine(p))
        } else if (p.view && !p.self) {
          sub.append(...viewerLine(p))
        } else if (p.self && stage.kind === 'remote' && lastStats) {
          const s = lastStats
          sub.append(h('span', {class: `dot ${health(s)}`}), `Watching · ${s.height}p`)
        }

        let nameEl: HTMLElement
        if (p.self && renaming) {
          const input = h('input', {class: 'field rename', value: p.name, maxlength: String(NAME_MAX), 'aria-label': 'Your name'})
          const done = () => {
            if (!renaming) return
            renaming = false
            const n = cleanName(input.value)
            if (n) {
              session.rename(n)
              store(NAME_KEY, n)
            }
            renderPeople()
          }
          input.addEventListener('keydown', e => {
            if (e.key === 'Enter') done()
            if (e.key === 'Escape') {
              renaming = false
              renderPeople()
            }
          })
          input.addEventListener('blur', done)
          queueMicrotask(() => input.focus())
          nameEl = input
        } else {
          nameEl = h(
            'div',
            {class: 'name'},
            h('span', {text: p.name}),
            p.self ? h('span', {class: 'you', text: '(you)'}) : null,
            p.self
              ? h('button', {
                  class: 'link-btn',
                  text: 'rename',
                  onclick: () => {
                    renaming = true
                    renderPeople()
                  }
                })
              : null
          )
        }
        return h(
          'li',
          {class: 'person'},
          h('div', {class: 'avatar', style: `background:${colorFor(p.id)}`, text: initial(p.name)}),
          h('div', {class: 'who'}, nameEl, sub.childNodes.length ? sub : null)
        )
      })
    )
  }

  function viewerLine(p: Person): (Node | string)[] {
    const v = p.view
    if (v && v.state === 'watching') {
      const bits = [v.height ? `${v.height}p` : null, v.rtt !== null ? `${v.rtt} ms` : null].filter(Boolean)
      return [h('span', {class: `dot ${v.health ?? ''}`}), ['Watching', ...bits].join(' · ')]
    }
    if (v && v.state === 'failed') return [h('span', {class: 'dot poor'}), 'Reconnecting…']
    if (p.link === 'connected') return [h('span', {class: 'dot good'}), 'Watching']
    if (p.link === 'failed') return [h('span', {class: 'dot poor'}), 'Could not connect']
    return [h('span', {class: 'dot pulse'}), 'Connecting…']
  }

  // ---- stage ----

  function renderStage() {
    const others = people.length - 1
    stageEl.classList.toggle('is-empty', stage.kind === 'idle')
    center.replaceChildren()
    pillArea.replaceChildren()
    if (stage.kind !== 'remote') healthArea.replaceChildren()
    renderStats()

    if (stage.kind === 'idle') {
      if (video.srcObject) video.srcObject = null
      video.hidden = true
      empty.hidden = false
      const alone = others === 0
      empty.replaceChildren(
        h('div', {class: 'lamp'}, icon(alone ? 'lamp' : 'sofa')),
        h('h2', {text: status === 'connecting' ? 'Lighting the lamp…' : alone ? 'The room is quiet' : 'Everyone’s settled in'}),
        h('p', {
          text:
            status === 'error'
              ? 'Could not reach the room. Check your connection and reload.'
              : alone
                ? 'Send your friends the link. When they open it, they will land right here on the couch with you.'
                : canShare
                  ? 'Nothing is playing yet. Put something on for the room.'
                  : 'Nothing is playing yet. When someone shares their screen, it appears here.'
        }),
        h(
          'div',
          {class: 'row'},
          canShare
            ? h('button', {class: 'btn primary', onclick: startShare, disabled: starting}, icon('share'), 'Share your screen')
            : null,
          alone ? h('button', {class: 'btn', onclick: copyInvite}, icon('copy'), 'Copy invite link') : null
        ),
        canShare
          ? h('p', {
              class: 'tip',
              text: 'For a film with sound, play it in a browser tab and share that tab with “Also share tab audio” on.'
            })
          : h('p', {class: 'tip', text: 'Sharing needs a desktop browser. You can still watch and chat from here.'})
      )
    } else if (stage.kind === 'local') {
      empty.hidden = true
      video.hidden = false
      if (video.srcObject !== stage.stream) video.srcObject = stage.stream
      video.muted = true
      void video.play().catch(() => {})
      pillArea.append(
        h('span', {class: 'pill live'}, h('span', {class: 'dot'}), `You’re sharing ${surfaceLabel(stage.stream)}${stage.hasAudio ? ' with sound' : ' (no sound)'}`)
      )
    } else {
      empty.hidden = true
      pillArea.append(h('span', {class: 'pill live'}, h('span', {class: 'dot'}), `${stage.sharerName} is sharing`))
      if (stage.stream) {
        video.hidden = false
        if (video.srcObject !== stage.stream) {
          video.srcObject = stage.stream
          playWithSound()
        }
      } else {
        video.hidden = true
      }
      if (stage.state !== 'playing' || !stage.stream) {
        const text =
          stage.state === 'failed' ? 'Reconnecting…' : `Pulling up ${stage.sharerName}’s screen…`
        center.append(h('div', {class: 'waiting'}, h('div', {class: 'spinner'}), text))
      } else if (soundBlocked) {
        center.append(
          h('button', {class: 'btn primary', onclick: () => playWithSound(true)}, icon('volume'), 'Tap to turn on sound')
        )
      }
    }
    renderControls()
  }

  function playWithSound(fromClick = false) {
    video.volume = volume
    video.muted = muted
    video.play().then(
      () => {
        if (soundBlocked) {
          soundBlocked = false
          renderStage()
        }
      },
      err => {
        if ((err as Error)?.name !== 'NotAllowedError') return
        // The browser wants a click before playing sound. Play silently
        // for now and offer a button.
        video.muted = true
        void video.play().catch(() => {})
        if (!fromClick) {
          soundBlocked = true
          renderStage()
        }
      }
    )
  }

  function ctrlButton(iconName: IconName, label: string, onclick: () => void, extra = '') {
    return h('button', {class: `btn icon-only ${extra}`, title: label, 'aria-label': label, onclick}, icon(iconName))
  }

  function seg<T extends string>(label: string, value: T, options: [T, string, string][], onchange: (v: T) => void) {
    return h(
      'div',
      {class: 'seg', role: 'group', 'aria-label': label},
      ...options.map(([v, text, title]) =>
        h('button', {'aria-pressed': String(v === value), title, text, onclick: () => onchange(v)})
      )
    )
  }

  function renderControls() {
    const left = h('div', {class: 'group'})
    const right = h('div', {class: 'group'})

    if (stage.kind === 'local') {
      left.append(
        h('button', {class: 'btn danger', onclick: () => session.stopShare()}, icon('stop'), 'Stop sharing'),
        seg<ContentMode>(
          'Content type',
          mode,
          [
            ['motion', 'Film', 'Films, video and games: smooth motion first'],
            ['detail', 'Text', 'Slides, code and documents: sharp text first']
          ],
          m => {
            mode = m
            void session.updateShare(mode, preset)
            renderControls()
          }
        )
      )
      const select = h(
        'select',
        {class: 'select', 'aria-label': 'Quality', title: 'Highest quality sent. It drops automatically on slow connections.'},
        ...(['high', 'medium', 'low'] as QualityPreset[]).map(q =>
          h('option', {value: q, selected: q === preset, text: `Up to ${PRESET_LABEL[q]}`})
        )
      )
      select.addEventListener('change', () => {
        preset = select.value as QualityPreset
        void session.updateShare(mode, preset)
      })
      left.append(select)
    } else if (stage.kind === 'remote') {
      if (canShare) left.append(h('button', {class: 'btn', onclick: startShare, disabled: starting, title: 'Take over and share your screen'}, icon('share'), h('span', {class: 'hide-sm', text: 'Share instead'})))
      const range = h('input', {type: 'range', min: '0', max: '1', step: '0.05', value: String(muted ? 0 : volume), 'aria-label': 'Volume'})
      range.addEventListener('input', () => {
        volume = Number(range.value)
        video.volume = volume
        store(VOLUME_KEY, String(volume))
        if (muted && volume > 0) {
          muted = false
          video.muted = false
        }
      })
      right.append(
        h('div', {class: 'volume'}, ctrlButton(muted || volume === 0 ? 'mute' : 'volume', 'Mute (M)', () => setMuted(!muted)), range),
        seg<LatencyMode>(
          'Playback',
          latency,
          [
            ['live', 'Live', 'As little delay as your connection allows'],
            ['smooth', 'Smooth', 'Adds half a second of buffer so a shaky connection stutters less']
          ],
          setLatency
        )
      )
    }
    // The same for the sharer and the viewers.
    right.append(
      ctrlButton('info', 'Connection details (I)', toggleStats),
      ctrlButton('chat', 'Chat (Enter)', openFsChat, 'fs-only'),
      ctrlButton(
        fsMessages ? 'bell' : 'bellOff',
        fsMessages ? 'Hide chat messages (C)' : 'Show chat messages (C)',
        toggleFsMessages,
        'fs-only'
      ),
      ctrlButton(document.fullscreenElement ? 'exitFull' : 'full', 'Full screen (F)', toggleFullscreen)
    )
    controls.replaceChildren(left, h('div', {class: 'grow'}), right)
    controls.hidden = stage.kind === 'idle'
  }

  function openFsChat() {
    fsForm.hidden = false
    fsInput.focus()
  }

  function toggleStats() {
    showStats = !showStats
    renderStats()
  }

  /** While you share: what each viewer is being sent, read once a second. */
  async function pollSent() {
    if (pollingSent) return
    pollingSent = true
    while (showStats && stage.kind === 'local') {
      const sent = await session.sendStats()
      if (!showStats || stage.kind !== 'local') break
      statsPanel.textContent = sentText(stage.stream, sent)
      statsPanel.hidden = false
      await new Promise(r => setTimeout(r, 1000))
    }
    pollingSent = false
  }

  function renderStats() {
    if (stage.kind === 'local') {
      if (showStats) void pollSent()
      else statsPanel.hidden = true
      return
    }
    const s = lastStats
    statsPanel.hidden = !showStats || stage.kind !== 'remote' || !s
    if (!s || stage.kind !== 'remote') return
    const rating = health(s)
    healthArea.replaceChildren(
      h('span', {class: 'pill', title: 'Your connection to the sharer'}, h('span', {class: `dot ${rating}`}), rating === 'good' ? 'Good' : rating === 'fair' ? 'Fair' : 'Weak')
    )
    if (!statsPanel.hidden) {
      statsPanel.textContent = [
        `picture  ${s.width}×${s.height} · ${Math.round(s.fps)} fps${s.codec ? ` · ${s.codec}` : ''}`,
        `rate     ${formatBitrate(s.bitrate)}`,
        `delay    ${s.rtt ?? '–'} ms round trip`,
        `buffer   picture ${s.buffer ?? '–'} ms · sound ${s.audioBuffer ?? '–'} ms`,
        `loss     ${(s.loss * 100).toFixed(1)}%`,
        `route    ${s.relayed ? 'via TURN relay' : 'direct'}`,
        `mode     ${latency === 'smooth' ? 'smooth (+500 ms buffer)' : 'live'}`
      ].join('\n')
    }
  }

  // ---- status ----

  function renderConn() {
    const others = people.length - 1
    connEl.replaceChildren(
      h('span', {class: `dot ${status === 'ready' ? 'good' : status === 'error' ? 'poor' : 'pulse'}`}),
      h(
        'span',
        {class: 'hide-sm'},
        status === 'ready' ? (others === 0 ? 'Waiting for friends' : `${others + 1} here`) : status === 'error' ? 'Offline' : 'Connecting'
      )
    )
  }

  // ---- idle controls auto-hide (only while something is playing) ----

  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const wake = () => {
    stageEl.classList.remove('idle-ui')
    if (idleTimer) clearTimeout(idleTimer)
    if (stage.kind === 'idle') return
    idleTimer = setTimeout(() => {
      if (!controls.matches(':hover') && !controls.querySelector(':focus-visible')) stageEl.classList.add('idle-ui')
    }, 2800)
  }
  stageEl.addEventListener('pointermove', wake)
  stageEl.addEventListener('pointerdown', wake)
  stageEl.addEventListener('focusin', wake)
  stageEl.addEventListener('dblclick', e => {
    if (e.target === video) toggleFullscreen()
  })
  stageEl.tabIndex = -1

  document.addEventListener('fullscreenchange', () => {
    fsForm.hidden = true
    renderControls()
    wake()
  })

  document.addEventListener('keydown', e => {
    const t = e.target as HTMLElement
    if (t.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'f' || e.key === 'F') {
      if (stage.kind !== 'idle') toggleFullscreen()
    } else if ((e.key === 'm' || e.key === 'M') && stage.kind === 'remote') {
      setMuted(!muted)
    } else if ((e.key === 'i' || e.key === 'I') && stage.kind !== 'idle') {
      toggleStats()
    } else if ((e.key === 'c' || e.key === 'C') && document.fullscreenElement === stageEl) {
      toggleFsMessages()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (document.fullscreenElement === stageEl) openFsChat()
      else textarea.focus()
    }
  })

  // ---- chat in its own window (Document Picture-in-Picture) ----
  //
  // The sharer usually watches the film in another tab, and cannot see this
  // one. A picture-in-picture window stays above every tab, so the chat can
  // live there. Chrome and Edge only; the button is hidden elsewhere.

  type PipApi = {requestWindow: (o: {width: number; height: number}) => Promise<Window>}
  let pipWindow: Window | null = null

  async function popOutChat() {
    const api = (window as unknown as {documentPictureInPicture?: PipApi}).documentPictureInPicture
    if (!api || pipWindow) return
    let win: Window
    try {
      win = await api.requestWindow({width: 380, height: 600})
    } catch {
      return
    }
    pipWindow = win
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        const style = win.document.createElement('style')
        style.textContent = Array.from(sheet.cssRules, r => r.cssText).join('\n')
        win.document.head.append(style)
      } catch {
        if (sheet.href) {
          const link = win.document.createElement('link')
          link.rel = 'stylesheet'
          link.href = sheet.href
          win.document.head.append(link)
        }
      }
    }
    win.document.title = `Chat · ${roomId}`
    win.document.body.className = 'pip-body'
    const placeholder = h(
      'section',
      {class: 'panel chat-away'},
      h('p', {text: 'The chat is in its own window, above your other tabs.'}),
      h('button', {class: 'btn small', text: 'Bring it back', onclick: () => win.close()})
    )
    chatPanel.replaceWith(placeholder)
    popBtn.hidden = true
    win.document.body.append(chatPanel)
    messages.scrollTop = messages.scrollHeight
    textarea.focus()
    win.addEventListener('pagehide', () => {
      placeholder.replaceWith(chatPanel)
      popBtn.hidden = false
      pipWindow = null
      messages.scrollTop = messages.scrollHeight
    })
  }
  popBtn.addEventListener('click', () => void popOutChat())

  // ---- unread count in the tab title while you are elsewhere ----

  let unread = 0
  let baseTitle = document.title
  const setTitle = (t: string) => {
    baseTitle = t
    document.title = unread ? `(${unread}) ${t}` : t
  }
  const markRead = () => {
    if (document.visibilityState !== 'visible') return
    unread = 0
    document.title = baseTitle
  }
  document.addEventListener('visibilitychange', markRead)
  const countUnread = () => {
    if (document.visibilityState === 'visible' || pipWindow) return
    unread++
    document.title = `(${unread}) ${baseTitle}`
  }

  // ---- session events ----

  session.on('status', s => {
    status = s
    renderConn()
    renderStage()
  })
  session.on('people', list => {
    people = list
    renderPeople()
    renderConn()
    if (stage.kind === 'idle') renderStage()
  })
  session.on('stage', s => {
    const was = stage.kind
    stage = s
    if (s.kind !== 'remote') {
      lastStats = null
      soundBlocked = false
      poorSeconds = 0
    }
    if (s.kind === 'local' && was !== 'local') void holdWakeLock()
    if (s.kind !== 'local' && was === 'local') releaseWakeLock()
    setTitle(s.kind === 'remote' ? `${s.sharerName} is sharing · Vindo` : `${roomId} · Vindo`)
    if (s.kind === 'local' && was !== 'local' && pipWindow === null && 'documentPictureInPicture' in window) {
      toast('Watching in another tab? Pop the chat out so you can still see it.', {
        timeout: 12000,
        action: {label: 'Pop out chat', run: () => void popOutChat()}
      })
    }
    renderStage()
    renderPeople()
    wake()
  })
  session.on('chat', m => {
    addMessage(m)
    if (m.from !== session.people()[0].id) countUnread()
  })
  session.on('system', addSystem)
  session.on('notice', n => toast(n.text, {tone: n.tone, timeout: n.tone === 'warn' ? 9000 : 5000}))
  session.on('stats', s => {
    lastStats = s
    renderStats()
    // A shaky connection in live mode: suggest the buffer, once.
    poorSeconds = health(s) === 'poor' ? poorSeconds + 1 : 0
    if (poorSeconds >= 8 && latency === 'live' && !suggestedSmooth) {
      suggestedSmooth = true
      toast('Your connection is struggling. Smooth mode adds a short buffer so the picture stutters less.', {
        tone: 'warn',
        timeout: 12000,
        action: {label: 'Use Smooth', run: () => setLatency('smooth')}
      })
    }
  })

  // Re-render the viewer line about once every few seconds, not every tick.
  setInterval(() => {
    if (stage.kind === 'remote') renderPeople()
  }, 3000)

  async function holdWakeLock() {
    try {
      const wl = (navigator as Navigator & {wakeLock?: {request: (t: 'screen') => Promise<{release: () => Promise<void>}>}}).wakeLock
      wakeLock = (await wl?.request('screen')) ?? null
    } catch {
      wakeLock = null
    }
  }
  function releaseWakeLock() {
    void wakeLock?.release().catch(() => {})
    wakeLock = null
  }

  // Tell the sharer how many pixels this screen actually shows, and whether
  // anyone is looking. Debounced: window drags fire many resizes.
  let viewTimer: ReturnType<typeof setTimeout> | null = null
  const reportView = () => {
    if (viewTimer) clearTimeout(viewTimer)
    viewTimer = setTimeout(() => {
      const dpr = window.devicePixelRatio || 1
      const box = stageEl.getBoundingClientRect()
      const pip = document.pictureInPictureElement === video
      const visible = pip || document.visibilityState === 'visible'
      // In picture-in-picture the window size is unknown here; ask for full quality.
      session.setViewport(pip ? 0 : box.width * dpr, pip ? 0 : box.height * dpr, visible)
    }, 250)
  }
  new ResizeObserver(reportView).observe(stageEl)
  document.addEventListener('visibilitychange', reportView)
  document.addEventListener('fullscreenchange', reportView)
  video.addEventListener('enterpictureinpicture', reportView)
  video.addEventListener('leavepictureinpicture', reportView)
  reportView()

  window.addEventListener('pagehide', () => void session.leave())

  renderPeople()
  renderConn()
  renderStage()
  if (!matchMedia('(max-width: 860px)').matches) textarea.focus()
}

/** The sharer's connection panel: the capture, then a line per viewer. */
function sentText(stream: MediaStream, sent: {name: string; stats: SendStats}[]): string {
  const src = stream.getVideoTracks()[0]?.getSettings() ?? {}
  const fps = Math.round(sent[0]?.stats.captureFps ?? 0)
  const total = sent.reduce((sum, v) => sum + (v.stats.bitrate ?? 0), 0)
  const label = (text: string) => {
    const chars = Array.from(text)
    return (chars.length > 8 ? [...chars.slice(0, 7), '…'] : chars).join('').padEnd(9)
  }
  return [
    `${label('capture')}${src.width ?? '–'}×${src.height ?? '–'}${fps ? ` · ${fps} fps` : ''}`,
    `${label('upload')}${sent.length ? `${formatBitrate(total)} to ${sent.length} ${sent.length === 1 ? 'viewer' : 'viewers'}` : 'nobody is watching yet'}`,
    ...sent.map(({name, stats: s}) =>
      label(name) +
      [
        s.picture ? `${s.height}p · ${Math.round(s.fps)} fps` : 'sound only, not looking',
        s.picture && s.codec,
        s.bitrate !== null && formatBitrate(s.bitrate),
        s.rtt !== null && `${s.rtt} ms`,
        `${(s.loss * 100).toFixed(1)}% loss`,
        s.relayed ? 'via TURN relay' : 'direct'
      ]
        .filter(Boolean)
        .join(' · ')
    )
  ].join('\n')
}

function clamp(n: number, lo: number, hi: number): number {
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : hi
}
