// One person's membership of one room: presence, chat, who is sharing, and
// the media connections that follow from that.
//
// Signalling: Trystero finds the other people in the room through public
// Nostr relays, encrypted with the room code, and then opens a direct
// data channel to each of them. From then on everything (names, chat, the
// screen's own media negotiation) travels peer to peer.

import {joinRoom, type Room} from 'trystero'
import {config, rtcConfig} from '../config'
import {ChatLog, MESSAGE_MAX, validateMessage, type ChatMessage} from '../lib/chat'
import {cleanName, shortId} from '../lib/ids'
import {type ContentMode, type EncoderSupport, type QualityPreset} from '../lib/quality'
import {isClaim, ShareState, type ShareClaim} from '../lib/share'
import {health, type SendStats, type ViewerStats} from '../lib/stats'
import {Broadcaster, type LinkState} from './broadcaster'
import {applyContentMode, captureScreen} from './capture'
import {Emitter} from './emitter'
import {isSignal, PROTOCOL_VERSION, type Hello, type ShareMsg, type Signal, type ViewerReport} from './protocol'
import {Receiver, type LatencyMode, type ReceiverState} from './receiver'
import {encoderSupport, hardwareReady, warmUpEncoder} from './warmup'

export type Person = {
  id: string
  name: string
  self: boolean
  sharing: boolean
  /** How this person is receiving the current share, if they are a viewer. */
  view: ViewerReport | null
  /** Sharer only: state of the direct media link to this person. */
  link: LinkState | null
}

export type Stage =
  | {kind: 'idle'}
  | {kind: 'local'; stream: MediaStream; mode: ContentMode; preset: QualityPreset; hasAudio: boolean}
  | {kind: 'remote'; sharerId: string; sharerName: string; stream: MediaStream | null; state: ReceiverState}

export type RoomStatus = 'connecting' | 'ready' | 'error'

type Events = {
  status: RoomStatus
  people: Person[]
  stage: Stage
  chat: ChatMessage
  system: string
  notice: {text: string; tone: 'info' | 'warn'}
  stats: ViewerStats
}

type PeerEntry = {name: string; view: ViewerReport | null; link: LinkState | null; greeted: boolean}

export class Session extends Emitter<Events> {
  readonly chat = new ChatLog()
  private room: Room
  private selfId = ''
  private selfReady: Promise<string>
  private name: string
  private peers = new Map<string, PeerEntry>()
  private share = new ShareState()
  private broadcaster: Broadcaster | null = null
  private receiver: Receiver | null = null
  private stage: Stage = {kind: 'idle'}
  private latency: LatencyMode = 'live'
  private viewport: {w: number; h: number; visible: boolean} | null = null
  private sendHello: (h: Hello, target?: string) => void
  private sendChat: (m: ChatMessage) => void
  private sendShare: (m: ShareMsg) => void
  private sendSignal: (m: Signal, target: string) => void
  private sendReport: (r: ViewerReport) => void
  private reportTimer: ReturnType<typeof setInterval> | null = null
  private lastStats: ViewerStats | null = null
  private left = false
  /** This device got its network back: old paths are likely gone, find new ones. */
  private onOnline = (): void => {
    this.broadcaster?.restartAll()
    this.receiver?.askRestart()
  }

  constructor(readonly roomId: string, name: string) {
    super()
    this.name = cleanName(name) || 'Guest'
    this.room = joinRoom(
      {
        appId: config.appId,
        // The room code encrypts the handshake, so relay operators cannot
        // read connection details or tell which room is which.
        password: roomId,
        // Nothing about the user is kept in the browser between visits.
        identity: 'none',
        rtcConfig: rtcConfig(),
        ...(config.relayUrls.length ? {relayConfig: {urls: config.relayUrls}} : {})
      },
      roomId
    )

    const hello = this.room.makeAction<Hello>('hello')
    const chat = this.room.makeAction<ChatMessage>('chat')
    const share = this.room.makeAction<ShareMsg>('share')
    const signal = this.room.makeAction<Signal>('sig')
    const report = this.room.makeAction<ViewerReport>('report')

    this.sendHello = (h, target) => void hello.send(h, target ? {target} : undefined).catch(() => {})
    this.sendChat = m => void chat.send(m).catch(() => {})
    this.sendShare = m => void share.send(m).catch(() => {})
    this.sendSignal = (m, target) => void signal.send(m, {target}).catch(() => {})
    this.sendReport = r => void report.send(r).catch(() => {})

    hello.onMessage((h, {peerId}) => this.onHello(peerId, h))
    chat.onMessage(m => this.onChat(m))
    share.onMessage((m, {peerId}) => this.onShare(peerId, m))
    signal.onMessage((m, {peerId}) => this.onSignal(peerId, m))
    report.onMessage((r, {peerId}) => this.onReport(peerId, r))

    this.room.onPeerJoin(({peerId}) => {
      if (!this.peers.has(peerId)) this.peers.set(peerId, {name: '', view: null, link: null, greeted: false})
      this.sendHello(this.helloPayload(), peerId)
    })
    this.room.onPeerLeave(({peerId}) => this.onPeerLeave(peerId))
    this.room.onError(err => {
      if (err.code === 'peer-connect-failed') {
        this.emit('notice', {
          tone: 'warn',
          text: err.turnConfigured
            ? 'Could not connect to someone, even through the relay server.'
            : 'Could not connect to someone directly. A strict firewall on either side can cause this; see "TURN" in the README.'
        })
      } else if (err.code === 'relay-failed') {
        console.warn('[vindo] relay failed', err)
      } else {
        console.warn('[vindo] room error', err)
      }
    })

    if (typeof window !== 'undefined') window.addEventListener('online', this.onOnline)

    this.emit('status', 'connecting')
    this.selfReady = this.room.getSelf().then(self => {
      this.selfId = self.peerId
      this.emitPeople()
      return self.peerId
    })
    this.selfReady.catch(err => console.warn('[vindo] getSelf failed', err))
    void this.room.ready.then(
      () => this.emit('status', 'ready'),
      err => {
        console.error('[vindo] could not join room', err)
        this.emit('status', 'error')
      }
    )
    this.reportTimer = setInterval(() => this.report(), 2000)
  }

  get myName(): string {
    return this.name
  }

  get currentStage(): Stage {
    return this.stage
  }

  get latencyMode(): LatencyMode {
    return this.latency
  }

  people(): Person[] {
    const sharer = this.share.current?.peerId
    const list: Person[] = [
      {id: this.selfId || 'self', name: this.name, self: true, sharing: !!this.broadcaster, view: null, link: null}
    ]
    for (const [id, p] of this.peers) {
      if (!p.greeted) continue
      list.push({id, name: p.name, self: false, sharing: sharer === id, view: p.view, link: p.link})
    }
    return list
  }

  // ---- chat ----------------------------------------------------------

  say(text: string): void {
    const clean = text.replace(/\r\n?/g, '\n').trim().slice(0, MESSAGE_MAX)
    if (!clean) return
    const msg: ChatMessage = {id: shortId(), from: this.selfId || 'self', name: this.name, text: clean, ts: Date.now()}
    this.chat.add(msg)
    this.emit('chat', msg)
    this.sendChat(msg)
  }

  rename(name: string): void {
    const clean = cleanName(name)
    if (!clean || clean === this.name) return
    this.name = clean
    this.sendHello(this.helloPayload())
    this.emitPeople()
  }

  // ---- sharing -------------------------------------------------------

  async startShare(mode: ContentMode, preset: QualityPreset): Promise<void> {
    // Start the hardware encoder while the person picks what to share.
    const warm = warmUpEncoder()
    const stream = await captureScreen(mode)
    try {
      this.selfId ||= await this.selfReady
    } catch {
      for (const t of stream.getTracks()) t.stop()
      throw new Error('Not connected to the room yet')
    }
    if (this.left) {
      for (const t of stream.getTracks()) t.stop()
      return
    }
    const encoders: EncoderSupport = await encoderSupport()
    this.closeReceiver()
    this.stopBroadcast(false)

    const claim: ShareClaim = {peerId: this.selfId, sid: shortId(), seq: this.share.nextSeq()}
    this.share.observe(claim)
    this.broadcaster = new Broadcaster(
      stream,
      claim.sid,
      {mode, preset},
      encoders,
      (peerId, msg) => this.sendSignal(msg, peerId),
      (peerId, state) => {
        const p = this.peers.get(peerId)
        if (p) p.link = state
        this.emitPeople()
      },
      hardwareReady()
    )
    void warm.then(ok => {
      if (ok && this.broadcaster?.sid === claim.sid) void this.broadcaster.useHardware()
    })
    const video = stream.getVideoTracks()[0]
    video?.addEventListener('ended', () => {
      if (this.broadcaster?.sid === claim.sid) this.stopShare()
    })

    const hasAudio = stream.getAudioTracks().length > 0
    this.setStage({kind: 'local', stream, mode, preset, hasAudio})
    this.sendShare({on: true, claim})
    this.emit('system', 'You started sharing')
    this.emitPeople()
    if (!hasAudio) {
      this.emit('notice', {
        tone: 'warn',
        text: 'No sound is being shared. For sound, share a browser tab with "Also share tab audio" turned on.'
      })
    }
  }

  stopShare(): void {
    if (!this.broadcaster) return
    this.stopBroadcast(true)
    this.emit('system', 'You stopped sharing')
  }

  async updateShare(mode: ContentMode, preset: QualityPreset): Promise<void> {
    if (!this.broadcaster || this.stage.kind !== 'local') return
    applyContentMode(this.broadcaster.stream, mode)
    await this.broadcaster.update({mode, preset})
    this.setStage({...this.stage, mode, preset})
  }

  /** Sharer only: what each connected viewer is being sent right now. */
  async sendStats(): Promise<{name: string; stats: SendStats}[]> {
    const list = (await this.broadcaster?.stats()) ?? []
    return list.map(({peerId, stats}) => ({name: this.nameOf(peerId), stats}))
  }

  /** The size of the picture on this screen, so the sharer sends no more than that. */
  setViewport(w: number, h: number, visible: boolean): void {
    this.viewport = {w, h, visible}
    this.receiver?.setView(w, h, visible)
  }

  setLatency(mode: LatencyMode): void {
    this.latency = mode
    this.receiver?.setLatency(mode)
  }

  // ---- leaving -------------------------------------------------------

  async leave(): Promise<void> {
    if (this.left) return
    this.left = true
    if (typeof window !== 'undefined') window.removeEventListener('online', this.onOnline)
    if (this.reportTimer) clearInterval(this.reportTimer)
    this.stopBroadcast(true)
    this.closeReceiver()
    this.chat.clear()
    await this.room.leave().catch(() => {})
  }

  // ---- incoming ------------------------------------------------------

  private onHello(peerId: string, h: Hello): void {
    if (!h || typeof h !== 'object' || h.v !== PROTOCOL_VERSION) return
    const name = cleanName(h.name) || 'Guest'
    let p = this.peers.get(peerId)
    if (!p) {
      p = {name, view: null, link: null, greeted: false}
      this.peers.set(peerId, p)
    }
    const first = !p.greeted
    const renamed = !first && p.name !== name
    const oldName = p.name
    p.name = name
    p.greeted = true
    if (first) this.emit('system', `${name} joined`)
    else if (renamed) this.emit('system', `${oldName} is now ${name}`)

    if (isClaim(h.share) && h.share.peerId === peerId) this.onClaim(peerId, h.share)
    else if (renamed && this.stage.kind === 'remote' && this.stage.sharerId === peerId) {
      this.setStage({...this.stage, sharerName: name})
    }
    this.emitPeople()
  }

  private onChat(raw: ChatMessage): void {
    const msg = validateMessage(raw)
    if (!msg || !this.chat.add(msg)) return
    this.emit('chat', msg)
  }

  private onShare(peerId: string, m: ShareMsg): void {
    if (!m || typeof m !== 'object') return
    if (m.on === true) {
      if (isClaim(m.claim) && m.claim.peerId === peerId) this.onClaim(peerId, m.claim)
    } else if (m.on === false && typeof m.sid === 'string') {
      if (this.share.current?.peerId !== peerId) return
      if (this.share.end(m.sid)) {
        this.closeReceiver()
        this.clearViews()
        this.setStage({kind: 'idle'})
        this.emit('system', `${this.nameOf(peerId)} stopped sharing`)
        this.emitPeople()
      }
    }
  }

  private onClaim(peerId: string, claim: ShareClaim): void {
    const before = this.share.current
    if (!this.share.observe(claim)) return
    if (before?.sid === claim.sid) return // already following this share

    const name = this.nameOf(peerId)
    if (this.broadcaster) {
      // Someone started after us: they take over, as in a meeting.
      this.stopBroadcast(false)
      this.emit('notice', {tone: 'info', text: `${name} is sharing now, so your share was stopped.`})
    }
    this.closeReceiver()
    this.clearViews()
    this.emit('system', `${name} started sharing`)

    const receiver = new Receiver(peerId, claim.sid, this.latency, msg => this.sendSignal(msg, peerId))
    this.receiver = receiver
    receiver.on('stream', stream => {
      if (this.receiver !== receiver || this.stage.kind !== 'remote') return
      this.setStage({...this.stage, stream})
    })
    receiver.on('state', state => {
      if (this.receiver !== receiver || this.stage.kind !== 'remote') return
      this.setStage({...this.stage, state})
      this.report()
    })
    receiver.on('stats', stats => {
      if (this.receiver !== receiver) return
      this.lastStats = stats
      this.emit('stats', stats)
    })
    this.setStage({kind: 'remote', sharerId: peerId, sharerName: name, stream: null, state: 'requesting'})
    if (this.viewport) receiver.setView(this.viewport.w, this.viewport.h, this.viewport.visible)
    receiver.start()
    this.emitPeople()
  }

  private onSignal(peerId: string, m: Signal): void {
    if (!isSignal(m)) return
    if (this.broadcaster && m.sid === this.broadcaster.sid) {
      void this.broadcaster.onSignal(peerId, m)
    } else if (this.receiver && this.receiver.sharerId === peerId) {
      void this.receiver.onSignal(m)
    } else if (m.t === 'req') {
      // A request for a share we already ended: tell them it is over.
      this.sendShare({on: false, sid: m.sid})
    }
  }

  private onReport(peerId: string, r: ViewerReport): void {
    const p = this.peers.get(peerId)
    if (!p || !r || typeof r !== 'object' || r.sid !== this.share.current?.sid) return
    p.view = {
      sid: r.sid,
      state: r.state === 'watching' || r.state === 'failed' ? r.state : 'connecting',
      health: r.health === 'good' || r.health === 'fair' || r.health === 'poor' ? r.health : null,
      height: Number(r.height) || 0,
      fps: Number(r.fps) || 0,
      rtt: typeof r.rtt === 'number' ? r.rtt : null
    }
    this.emitPeople()
  }

  private onPeerLeave(peerId: string): void {
    const p = this.peers.get(peerId)
    this.peers.delete(peerId)
    this.broadcaster?.removeViewer(peerId, false)
    if (p?.greeted) this.emit('system', `${p.name} left`)
    if (this.share.peerLeft(peerId)) {
      this.closeReceiver()
      this.clearViews()
      this.setStage({kind: 'idle'})
    }
    this.emitPeople()
  }

  // ---- helpers -------------------------------------------------------

  private helloPayload(): Hello {
    const c = this.share.current
    return {v: PROTOCOL_VERSION, name: this.name, share: this.broadcaster && c?.peerId === this.selfId ? c : null}
  }

  private stopBroadcast(announce: boolean): void {
    const b = this.broadcaster
    if (!b) return
    this.broadcaster = null
    b.stop()
    this.share.end(b.sid)
    for (const p of this.peers.values()) p.link = null
    if (announce) this.sendShare({on: false, sid: b.sid})
    this.clearViews()
    if (this.stage.kind === 'local') this.setStage({kind: 'idle'})
    this.emitPeople()
  }

  private closeReceiver(): void {
    this.receiver?.close()
    this.receiver = null
    this.lastStats = null
  }

  private clearViews(): void {
    for (const p of this.peers.values()) p.view = null
  }

  private report(): void {
    const r = this.receiver
    const c = this.share.current
    if (!r || !c || c.sid !== r.sid) return
    const s = this.lastStats
    const state = r.getState()
    this.sendReport({
      sid: c.sid,
      state: state === 'playing' ? 'watching' : state === 'failed' ? 'failed' : 'connecting',
      health: s && state === 'playing' ? health(s) : null,
      height: s?.height ?? 0,
      fps: Math.round(s?.fps ?? 0),
      rtt: s?.rtt ?? null
    })
  }

  private nameOf(peerId: string): string {
    return this.peers.get(peerId)?.name || 'Someone'
  }

  private setStage(stage: Stage): void {
    this.stage = stage
    this.emit('stage', stage)
  }

  private emitPeople(): void {
    this.emit('people', this.people())
  }
}
