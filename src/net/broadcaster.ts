// The sharer's side: one outgoing media connection per viewer.
//
// Every viewer gets its own RTCPeerConnection straight from the sharer. There
// is no server in the middle, so the path is as short as the network allows,
// and each connection runs its own congestion control: a viewer on a weak
// link gets a lower bitrate without slowing down anyone else.

import {rtcConfig} from '../config'
import {audioBitrate, videoCodecOrder, videoEncoding, type ContentMode, type QualityPreset} from '../lib/quality'
import {orderCodecs, tuneOpus} from '../lib/sdp'
import {iceToJson, type Signal} from './protocol'

export type LinkState = RTCPeerConnectionState

type Link = {
  peerId: string
  pc: RTCPeerConnection
  video: RTCRtpTransceiver
  audio: RTCRtpTransceiver | null
  pendingIce: RTCIceCandidateInit[]
  restarts: number
  closed: boolean
}

export type BroadcastSettings = {mode: ContentMode; preset: QualityPreset}

const MAX_ICE_RESTARTS = 3

export class Broadcaster {
  private links = new Map<string, Link>()

  constructor(
    readonly stream: MediaStream,
    readonly sid: string,
    private settings: BroadcastSettings,
    private send: (peerId: string, msg: Signal) => void,
    private onLinkState: (peerId: string, state: LinkState | null) => void
  ) {}

  /** A viewer asked for the stream. A repeat request replaces the old link. */
  async addViewer(peerId: string): Promise<void> {
    this.removeViewer(peerId, false)
    const pc = new RTCPeerConnection(rtcConfig())
    const videoTrack = this.stream.getVideoTracks()[0]
    const audioTrack = this.stream.getAudioTracks()[0]

    const video = pc.addTransceiver(videoTrack, {direction: 'sendonly', streams: [this.stream]})
    setCodecPreferences(video, 'video', videoCodecOrder(this.settings.mode))
    let audio: RTCRtpTransceiver | null = null
    if (audioTrack) {
      audio = pc.addTransceiver(audioTrack, {direction: 'sendonly', streams: [this.stream]})
      // RED sends each audio packet again inside the next one, so a single
      // lost packet costs no sound at all.
      setCodecPreferences(audio, 'audio', ['audio/red', 'audio/opus'])
    }

    const link: Link = {peerId, pc, video, audio, pendingIce: [], restarts: 0, closed: false}
    this.links.set(peerId, link)

    pc.onicecandidate = e => {
      if (e.candidate && e.candidate.candidate) this.send(peerId, {t: 'ice', sid: this.sid, c: iceToJson(e.candidate)})
    }
    pc.onconnectionstatechange = () => {
      if (link.closed) return
      this.onLinkState(peerId, pc.connectionState)
      if (pc.connectionState === 'failed' && link.restarts < MAX_ICE_RESTARTS) {
        link.restarts++
        void this.offer(link, true)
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
    if (msg.t === 'bye') return this.removeViewer(peerId)
    if (msg.t === 'answer') {
      const sdp = tuneOpus(msg.sdp, {stereo: true, maxAverageBitrate: audioBitrate(this.settings.preset)})
      try {
        await link.pc.setRemoteDescription({type: 'answer', sdp})
      } catch (err) {
        console.warn('[vindo] could not apply answer', err)
        return
      }
      for (const c of link.pendingIce.splice(0)) await link.pc.addIceCandidate(c).catch(() => {})
      await this.applyEncoding(link)
    } else if (msg.t === 'ice') {
      if (link.pc.remoteDescription) await link.pc.addIceCandidate(msg.c).catch(() => {})
      else link.pendingIce.push(msg.c)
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
    const codecChanged = settings.mode !== this.settings.mode
    this.settings = settings
    await Promise.all(
      Array.from(this.links.values(), async link => {
        if (codecChanged) {
          // A new codec order only takes effect after renegotiation.
          setCodecPreferences(link.video, 'video', videoCodecOrder(settings.mode))
          await this.offer(link, false)
        } else {
          await this.applyEncoding(link)
        }
      })
    )
  }

  viewerIds(): string[] {
    return Array.from(this.links.keys())
  }

  stop(): void {
    for (const id of Array.from(this.links.keys())) {
      this.send(id, {t: 'bye', sid: this.sid})
      this.removeViewer(id)
    }
    for (const t of this.stream.getTracks()) t.stop()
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

  private async applyEncoding(link: Link): Promise<void> {
    if (link.closed) return
    const track = this.stream.getVideoTracks()[0]
    const height = track?.getSettings().height ?? 1080
    const enc = videoEncoding(this.settings.mode, this.settings.preset, height)

    await setParams(link.video.sender, p => {
      const e = (p.encodings[0] ??= {}) as RTCRtpEncodingParameters & {networkPriority?: string}
      e.maxBitrate = enc.maxBitrate
      e.maxFramerate = enc.maxFramerate
      e.scaleResolutionDownBy = enc.scaleResolutionDownBy
      e.priority = 'high'
      e.networkPriority = 'high'
      ;(p as RTCRtpSendParameters & {degradationPreference?: string}).degradationPreference =
        enc.degradationPreference
    })
    if (link.audio) {
      await setParams(link.audio.sender, p => {
        const e = (p.encodings[0] ??= {}) as RTCRtpEncodingParameters & {networkPriority?: string}
        e.maxBitrate = audioBitrate(this.settings.preset)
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
