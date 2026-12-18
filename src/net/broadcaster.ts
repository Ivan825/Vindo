// The sharer's side: one outgoing media connection per viewer.
//
// Every viewer gets its own RTCPeerConnection straight from the sharer. There
// is no server in the middle, so the path is as short as the network allows.
// Each connection also runs its own congestion control and its own encoder
// settings, which is what lets Vindo fit each copy to its viewer: a friend
// on a weak link gets a lower bitrate, a friend in a small window gets fewer
// pixels, a friend who switched tabs gets sound only, and none of that
// affects anyone else.

import {config, rtcConfig} from '../config'
import {
  audioBitrate,
  videoCodecOrder,
  videoEncoding,
  type ContentMode,
  type EncoderSupport,
  type QualityPreset,
  type Viewport
} from '../lib/quality'
import {initialBudget, nextBudget, shares, type LinkSample} from '../lib/budget'
import {readSendStats, type SendSample, type SendStats} from '../lib/stats'
import {orderCodecs, setAudioPacketTime, setVideoStartBitrate, tuneOpus} from '../lib/sdp'
import {iceToJson, type Signal} from './protocol'

export type LinkState = RTCPeerConnectionState

type Link = {
  peerId: string
  pc: RTCPeerConnection
  video: RTCRtpTransceiver
  audio: RTCRtpTransceiver | null
  pendingIce: RTCIceCandidateInit[]
  restarts: number
  /** When the last ICE restart was started, ms. */
  restartedAt: number
  closed: boolean
  viewport: Viewport | null
  /** The video codec this viewer's browser picked, once known. */
  codec: string | null
  /** Video bytes sent so far and when, for the send rate. */
  sent: {bytes: number; at: number} | null
  /** The last reading for the connection panel. */
  shown: SendSample | null
  /** This viewer's part of the shared upload budget, bps; null when not limited. */
  share: number | null
}

export type BroadcastSettings = {mode: ContentMode; preset: QualityPreset}

const MAX_ICE_RESTARTS = 3
/**
 * How long a link may stay disconnected before it looks for a new network
 * path. Short blips (a burst of loss, a busy Wi-Fi) recover by themselves
 * within a second or two; a changed network (Wi-Fi roaming, a laptop moving
 * to a hotspot) never does, and an ICE restart finds the new route in about
 * a round trip of signalling while keeping the encoder, codec and picture.
 */
const RESTART_AFTER_MS = 2000
/** Restart requests closer together than this are the same incident. */
const RESTART_GAP_MS = 4000
/** After this long without trouble, the restart allowance is renewed. */
const RESTART_RESET_MS = 60_000
const STALE_READING_MS = 5000
const START_BITRATE_KBPS = 1500

/** No viewer's picture is squeezed below this by the shared budget, bps. */
const SHARE_FLOOR = 150_000

export class Broadcaster {
  private links = new Map<string, Link>()
  private hardware: boolean
  private budget = initialBudget()
  private budgetTimer: ReturnType<typeof setInterval>

  constructor(
    readonly stream: MediaStream,
    readonly sid: string,
    private settings: BroadcastSettings,
    private encoders: EncoderSupport,
    private send: (peerId: string, msg: Signal) => void,
    private onLinkState: (peerId: string, state: LinkState | null) => void,
    hardwareReady = false
  ) {
    this.hardware = hardwareReady
    this.budgetTimer = setInterval(() => void this.tickBudget(), 1000)
  }

  /**
   * The hardware encoder has started: move every viewer over to it. Each
   * link is renegotiated with the hardware codec first; the picture
   * continues on the old codec until the new one's first frame.
   */
  async useHardware(): Promise<void> {
    if (this.hardware) return
    this.hardware = true
    for (const link of this.links.values()) {
      setCodecPreferences(link.video, 'video', this.codecOrder())
      link.codec = null
      await this.offer(link, false)
    }
  }

  /** A viewer asked for the stream. A repeat request replaces the old link. */
  async addViewer(peerId: string): Promise<void> {
    const old = this.links.get(peerId)
    this.removeViewer(peerId, false)
    const pc = new RTCPeerConnection(rtcConfig())
    const videoTrack = this.stream.getVideoTracks()[0]
    const audioTrack = this.stream.getAudioTracks()[0]

    const lab = config.lab
    const svc = lab.get('svc')
    // Picture and sound go as separate streams, so the browser does not
    // couple their delays; each viewer lines them up itself (lib/avsync).
    // `?sync=native` restores the browser's own coupling, for comparison.
    const native = lab.get('sync') === 'native'
    const video = pc.addTransceiver(videoTrack, {
      direction: 'sendonly',
      streams: [native ? this.stream : new MediaStream([videoTrack])],
      ...(svc ? {sendEncodings: [{scalabilityMode: svc} as RTCRtpEncodingParameters]} : {})
    })
    setCodecPreferences(video, 'video', this.codecOrder())
    let audio: RTCRtpTransceiver | null = null
    if (audioTrack) {
      audio = pc.addTransceiver(audioTrack, {direction: 'sendonly', streams: [native ? this.stream : new MediaStream([audioTrack])]})
      // RED repeats each audio packet inside the next one, so a single lost
      // packet costs no sound at all, for a few extra kb/s.
      setCodecPreferences(audio, 'audio', ['audio/red', 'audio/opus'])
    }

    const link: Link = {
      peerId,
      pc,
      video,
      audio,
      pendingIce: [],
      restarts: 0,
      restartedAt: 0,
      closed: false,
      viewport: old?.viewport ?? null,
      codec: null,
      sent: null,
      shown: null,
      share: null
    }
    this.links.set(peerId, link)

    pc.onicecandidate = e => {
      if (e.candidate && e.candidate.candidate) this.send(peerId, {t: 'ice', sid: this.sid, c: iceToJson(e.candidate)})
    }
    pc.onconnectionstatechange = () => {
      if (link.closed) return
      this.onLinkState(peerId, pc.connectionState)
      const s = pc.connectionState
      if (s === 'connected') {
        link.restarts = 0
        void this.detectCodec(link)
      } else if (s === 'failed') {
        this.restartIce(link)
      } else if (s === 'disconnected') {
        setTimeout(() => {
          if (!link.closed && pc.connectionState === 'disconnected') this.restartIce(link)
        }, RESTART_AFTER_MS)
      }
    }
    this.onLinkState(peerId, 'new')
    await this.offer(link, false)
  }

  async onSignal(peerId: string, msg: Signal): Promise<void> {
    if (msg.sid !== this.sid) return
    if (msg.t === 'req') return this.addViewer(peerId)
    const link = this.links.get(peerId)
    if (!link) return
    switch (msg.t) {
      case 'bye':
        return this.removeViewer(peerId)
      case 'restart':
        return this.restartIce(link)
      case 'view':
        link.viewport = {w: msg.w, h: msg.h, visible: msg.visible}
        return this.applyEncoding(link)
      case 'answer': {
        let sdp = tuneOpus(msg.sdp, {stereo: true, maxAverageBitrate: audioBitrate(this.settings.preset)})
        sdp = setVideoStartBitrate(sdp, START_BITRATE_KBPS)
        // `?ptime=10` asks for 10 ms Opus packets: ~10-15 ms sooner, but
        // measured at 5% loss, twice the concealed sound of the default 20.
        const ptime = Number(config.lab.get('ptime'))
        if (ptime) sdp = setAudioPacketTime(sdp, ptime)
        try {
          await link.pc.setRemoteDescription({type: 'answer', sdp})
        } catch (err) {
          console.warn('[vindo] could not apply answer', err)
          return
        }
        for (const c of link.pendingIce.splice(0)) await link.pc.addIceCandidate(c).catch(() => {})
        // After a renegotiation the codec may have changed.
        if (!link.codec && link.pc.connectionState === 'connected') void this.detectCodec(link)
        return this.applyEncoding(link)
      }
      case 'ice':
        if (link.pc.remoteDescription) await link.pc.addIceCandidate(msg.c).catch(() => {})
        else link.pendingIce.push(msg.c)
        return
    }
  }

  removeViewer(peerId: string, notify = true): void {
    const link = this.links.get(peerId)
    if (!link) return
    link.closed = true
    link.pc.close()
    this.links.delete(peerId)
    if (notify) this.onLinkState(peerId, null)
  }

  async update(settings: BroadcastSettings): Promise<void> {
    this.settings = settings
    await Promise.all(Array.from(this.links.values(), link => this.applyEncoding(link)))
  }

  /** What each viewer is being sent right now, for display. */
  sentHeight(peerId: string): number | null {
    const link = this.links.get(peerId)
    if (!link) return null
    return this.encodingFor(link).height
  }

  /** What each connected viewer is being sent, for the connection panel. */
  async stats(): Promise<{peerId: string; stats: SendStats}[]> {
    const out: {peerId: string; stats: SendStats}[] = []
    for (const link of this.links.values()) {
      if (link.closed || link.pc.connectionState !== 'connected') continue
      try {
        const report = await link.pc.getStats()
        const now = performance.now()
        // A reading from when the panel was last open says nothing about now.
        const prev = link.shown && now - link.shown.at < STALE_READING_MS ? link.shown : null
        const {stats, sample} = readSendStats(report.values(), prev, now)
        link.shown = sample
        out.push({peerId: link.peerId, stats})
      } catch {
        // The link closed while it was being read.
      }
    }
    return out
  }

  stop(): void {
    clearInterval(this.budgetTimer)
    for (const id of Array.from(this.links.keys())) {
      this.send(id, {t: 'bye', sid: this.sid})
      this.removeViewer(id)
    }
    for (const t of this.stream.getTracks()) t.stop()
  }

  /**
   * Once a second: measure what each viewer is being sent and how long its
   * round trip is, and share the upload between them (lib/budget).
   * `?budget=0` leaves each connection to its own congestion control.
   */
  private async tickBudget(): Promise<void> {
    if (config.lab.get('budget') === '0') return
    const samples: LinkSample[] = []
    const measured: Link[] = []
    for (const link of this.links.values()) {
      if (link.closed || link.pc.connectionState !== 'connected') continue
      let bytes = 0
      let rtt: number | null = null
      try {
        for (const s of (await link.video.sender.getStats()).values()) {
          if (s.type === 'outbound-rtp') bytes += (s as RTCOutboundRtpStreamStats).bytesSent ?? 0
          const r = (s as {roundTripTime?: number}).roundTripTime
          if (s.type === 'remote-inbound-rtp' && typeof r === 'number') rtt = Math.round(r * 1000)
        }
      } catch {
        continue
      }
      const now = performance.now()
      const rate = link.sent && now > link.sent.at ? ((bytes - link.sent.bytes) * 8000) / (now - link.sent.at) : 0
      link.sent = {bytes, at: now}
      const enc = this.encodingFor(link)
      samples.push({id: link.peerId, sendRate: Math.max(0, rate), rtt, cap: enc.active ? enc.maxBitrate : 0})
      measured.push(link)
    }
    this.budget = nextBudget(this.budget, samples, performance.now())
    const split = shares(this.budget.total, samples)
    for (const link of measured) {
      const share = this.budget.total === null ? null : (split[link.peerId] ?? null)
      if (share === link.share) continue
      link.share = share
      void this.applyEncoding(link)
    }
  }

  /** The network changed under every link at once (laptop moved networks). */
  restartAll(): void {
    for (const link of this.links.values()) if (link.pc.connectionState !== 'connected') this.restartIce(link)
  }

  /** Looks for a new network path for one viewer, keeping the media as is. */
  private restartIce(link: Link): void {
    // `?restart=0` leaves recovery to the viewer starting over, as before.
    if (config.lab.get('restart') === '0' && link.pc.connectionState !== 'failed') return
    const now = Date.now()
    if (now - link.restartedAt > RESTART_RESET_MS) link.restarts = 0
    if (link.closed || link.restarts >= MAX_ICE_RESTARTS || now - link.restartedAt < RESTART_GAP_MS) return
    link.restarts++
    link.restartedAt = now
    void this.offer(link, true)
  }

  private codecOrder(): string[] {
    // Until the hardware encoder has started, software codecs only.
    const order = videoCodecOrder(
      this.hardware ? this.encoders : {av1: false, vp9: false, h264: false, h265: false}
    )
    const forced = config.codecOverride
    return forced ? [`video/${forced}`, ...order] : order
  }

  private async offer(link: Link, iceRestart: boolean): Promise<void> {
    try {
      const offer = await link.pc.createOffer({iceRestart})
      if (link.closed) return
      await link.pc.setLocalDescription(offer)
      this.send(link.peerId, {t: 'offer', sid: this.sid, sdp: link.pc.localDescription?.sdp ?? offer.sdp ?? ''})
    } catch (err) {
      console.warn('[vindo] could not create offer', err)
    }
  }

  /** Reads which codec was negotiated, since its efficiency sets the bitrate cap. */
  private async detectCodec(link: Link): Promise<void> {
    for (let i = 0; i < 5 && !link.closed && !link.codec; i++) {
      try {
        const report = await link.video.sender.getStats()
        for (const s of report.values()) {
          if (s.type === 'outbound-rtp' && s.codecId) {
            const c = report.get(s.codecId)
            if (c?.mimeType) link.codec = c.mimeType
          }
        }
      } catch {
        return
      }
      if (!link.codec) await new Promise(r => setTimeout(r, 400))
    }
    if (link.codec) await this.applyEncoding(link)
  }

  private encodingFor(link: Link) {
    const s = this.stream.getVideoTracks()[0]?.getSettings() ?? {}
    return videoEncoding({
      mode: this.settings.mode,
      preset: this.settings.preset,
      sourceWidth: s.width ?? 1920,
      sourceHeight: s.height ?? 1080,
      viewport: link.viewport,
      codec: link.codec
    })
  }

  private async applyEncoding(link: Link): Promise<void> {
    if (link.closed) return
    const enc = this.encodingFor(link)

    await setParams(link.video.sender, p => {
      const e = (p.encodings[0] ??= {}) as RTCRtpEncodingParameters & {networkPriority?: string}
      e.active = enc.active
      e.maxBitrate = link.share === null ? enc.maxBitrate : Math.max(SHARE_FLOOR, Math.min(enc.maxBitrate, link.share))
      e.maxFramerate = enc.maxFramerate
      e.scaleResolutionDownBy = enc.scaleResolutionDownBy
      // Below the sound's 'high', so when the link is short the picture
      // gives way first. Both are marked urgent on the network.
      e.priority = 'medium'
      e.networkPriority = 'high'
      ;(p as RTCRtpSendParameters & {degradationPreference?: string}).degradationPreference =
        enc.degradationPreference
    })
    if (link.audio) {
      await setParams(link.audio.sender, p => {
        const e = (p.encodings[0] ??= {}) as RTCRtpEncodingParameters & {networkPriority?: string}
        e.maxBitrate = audioBitrate(this.settings.preset)
        // Sound matters more than picture: a stutter in audio is far more
        // noticeable than a soft frame.
        e.priority = 'high'
        e.networkPriority = 'high'
      })
    }
  }
}

async function setParams(sender: RTCRtpSender, edit: (p: RTCRtpSendParameters) => void): Promise<void> {
  const p = sender.getParameters()
  if (!p.encodings) p.encodings = []
  edit(p)
  try {
    await sender.setParameters(p)
  } catch (err) {
    // Some browsers reject fields they do not support; keep the rest.
    const q = sender.getParameters()
    if (!q.encodings?.length) return
    const e = q.encodings[0]
    const want = p.encodings[0]
    if (want.active !== undefined) e.active = want.active
    e.maxBitrate = want.maxBitrate
    if (want.maxFramerate) e.maxFramerate = want.maxFramerate
    if (want.scaleResolutionDownBy) e.scaleResolutionDownBy = want.scaleResolutionDownBy
    await sender.setParameters(q).catch(() => console.warn('[vindo] setParameters failed', err))
  }
}

function setCodecPreferences(t: RTCRtpTransceiver, kind: 'audio' | 'video', order: string[]): void {
  if (typeof t.setCodecPreferences !== 'function') return
  // Which capability list is accepted for a send-only transceiver differs
  // between browser versions, so try the receiver's list, then the sender's.
  for (const caps of [RTCRtpReceiver.getCapabilities?.(kind), RTCRtpSender.getCapabilities?.(kind)]) {
    if (!caps?.codecs?.length) continue
    try {
      t.setCodecPreferences(orderCodecs(caps.codecs, order))
      return
    } catch {
      // try the next list
    }
  }
}
