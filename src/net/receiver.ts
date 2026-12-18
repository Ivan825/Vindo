// The viewer's side: one incoming media connection from the sharer.

import {config, rtcConfig} from '../config'
import {nextHold, type SyncHold} from '../lib/avsync'
import {nextLossBuffer, type LossBuffer} from '../lib/lossbuf'
import {readStats, type StatsSample, type ViewerStats} from '../lib/stats'
import {Emitter} from './emitter'
import {iceToJson, type Signal} from './protocol'

/**
 * `live`: the browser's adaptive jitter buffer, as little delay as the
 * network allows. `smooth`: a fixed extra buffer that absorbs jitter and
 * leaves time for lost packets to be resent before they are due, at the
 * cost of being about half a second behind.
 */
export type LatencyMode = 'live' | 'smooth'
export const SMOOTH_BUFFER_MS = 500

export type ReceiverState = 'requesting' | 'connecting' | 'playing' | 'failed'

type Events = {
  stream: MediaStream
  state: ReceiverState
  stats: ViewerStats
}

const REQUEST_RETRY_MS = 4000
/** Disconnected this long: ask the sharer for a new network path. */
const RESTART_AFTER_MS = 2000
/**
 * Nothing at all arriving for this long, while sound or picture should be
 * flowing, means the path is dead. Measured with e2e/bench.mjs (MOVE=8):
 * Chrome itself takes ~8 s to call such a connection disconnected, and
 * the sharer's queue of unsent frames grows all that time.
 */
const STALL_MS = 1500
/** Still not back this long after dropping: start over with a new connection. */
const RECOVER_AFTER_MS = 8000

export class Receiver extends Emitter<Events> {
  private pc: RTCPeerConnection | null = null
  private pendingIce: RTCIceCandidateInit[] = []
  private stream = new MediaStream()
  private state: ReceiverState = 'requesting'
  private timers = new Set<ReturnType<typeof setTimeout>>()
  private statsTimer: ReturnType<typeof setInterval> | null = null
  private sample: StatsSample | null = null
  private closed = false
  private latency: LatencyMode
  private view: {w: number; h: number; visible: boolean} | null = null
  private hold: SyncHold = {video: 0, audio: 0}
  private lossBuffer: LossBuffer = {ms: 0, lastLoss: null}
  /** When media last arrived, ms (performance.now()); null before the first. */
  private lastMedia: number | null = null

  constructor(
    readonly sharerId: string,
    readonly sid: string,
    latency: LatencyMode,
    private send: (msg: Signal) => void
  ) {
    super()
    this.latency = latency
  }

  start(): void {
    this.request()
    this.statsTimer = setInterval(() => void this.pollStats(), 1000)
  }

  getState(): ReceiverState {
    return this.state
  }

  async onSignal(msg: Signal): Promise<void> {
    if (this.closed || msg.sid !== this.sid) return
    if (msg.t === 'offer') {
      if (!this.pc) this.pc = this.createPc()
      try {
        await this.pc.setRemoteDescription({type: 'offer', sdp: msg.sdp})
        const answer = await this.pc.createAnswer()
        await this.pc.setLocalDescription(answer)
        this.send({t: 'answer', sid: this.sid, sdp: this.pc.localDescription?.sdp ?? answer.sdp ?? ''})
        this.sendView()
        for (const c of this.pendingIce.splice(0)) await this.pc.addIceCandidate(c).catch(() => {})
        if (this.state === 'requesting') this.setState('connecting')
      } catch (err) {
        console.warn('[vindo] could not answer offer', err)
        this.retryLater()
      }
    } else if (msg.t === 'ice') {
      if (this.pc?.remoteDescription) await this.pc.addIceCandidate(msg.c).catch(() => {})
      else this.pendingIce.push(msg.c)
    }
  }

  /**
   * Tells the sharer how big the picture is on this screen, in device
   * pixels, and whether it is visible, so it never sends more than that.
   */
  setView(w: number, h: number, visible: boolean): void {
    const next = {w: Math.round(w), h: Math.round(h), visible}
    const prev = this.view
    this.view = next
    if (prev && prev.w === next.w && prev.h === next.h && prev.visible === next.visible) return
    this.sendView()
  }

  private sendView(): void {
    if (!this.view || this.closed || !this.pc) return
    this.send({t: 'view', sid: this.sid, ...this.view})
  }

  setLatency(mode: LatencyMode): void {
    this.latency = mode
    this.applyTargets()
  }

  /** Jitter buffer targets: the chosen mode plus the lip-sync hold. */
  private applyTargets(): void {
    if (!this.pc) return
    // Smooth mode's fixed buffer already covers a resend round trip.
    const base = this.latency === 'smooth' ? SMOOTH_BUFFER_MS : this.lossBuffer.ms
    for (const r of this.pc.getReceivers()) {
      const kind = r.track?.kind
      if (kind !== 'audio' && kind !== 'video') continue
      // The sound waits as long as the picture's loss buffer too, so lips
      // stay matched; the lip-sync holds then fine-tune around that.
      setTarget(r, base + this.hold[kind])
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const t of this.timers) clearTimeout(t)
    if (this.statsTimer) clearInterval(this.statsTimer)
    if (this.pc) {
      this.send({t: 'bye', sid: this.sid})
      this.pc.close()
    }
    for (const t of this.stream.getTracks()) t.stop()
  }

  private request(): void {
    if (this.closed) return
    this.send({t: 'req', sid: this.sid})
    // If no offer arrives (the request was lost while the sharer's
    // connection was still settling), ask again.
    this.later(REQUEST_RETRY_MS, () => {
      if (this.state === 'requesting') this.request()
    })
  }

  private createPc(): RTCPeerConnection {
    const pc = new RTCPeerConnection(rtcConfig())
    pc.onicecandidate = e => {
      if (e.candidate && e.candidate.candidate) this.send({t: 'ice', sid: this.sid, c: iceToJson(e.candidate)})
    }
    pc.ontrack = e => {
      this.applyTargets()
      const src = e.streams[0]
      const tracks = src ? src.getTracks() : [e.track]
      for (const t of tracks) {
        if (!this.stream.getTrackById(t.id)) {
          for (const old of this.stream.getTracks().filter(o => o.kind === t.kind)) this.stream.removeTrack(old)
          this.stream.addTrack(t)
        }
      }
      this.emit('stream', this.stream)
    }
    pc.onconnectionstatechange = () => {
      if (this.closed) return
      const s = pc.connectionState
      if (s === 'connected') this.setState('playing')
      else if (s === 'failed') this.retryLater()
      else if (s === 'disconnected') {
        // A short blip recovers by itself. If it lasts, the network has
        // probably changed (Wi-Fi roaming, a new hotspot): ask the sharer
        // to find a new path, which keeps the codec and picture. If even
        // that fails, start over.
        this.later(RESTART_AFTER_MS, () => {
          if (!this.closed && pc === this.pc && pc.connectionState === 'disconnected') this.askRestart()
        })
        this.later(RECOVER_AFTER_MS, () => {
          if (!this.closed && pc === this.pc && pc.connectionState !== 'connected') this.retryLater()
        })
      }
    }
    return pc
  }

  /**
   * Asks the sharer for an ICE restart. Also called when this device's
   * network comes back, since the old path is then usually gone.
   */
  askRestart(stalled = false): void {
    if (this.closed || !this.pc || (!stalled && this.pc.connectionState === 'connected')) return
    if (config.lab.get('restart') === '0') return
    this.send({t: 'restart', sid: this.sid})
  }

  /** Throws the connection away and asks the sharer for a fresh one. */
  private retryLater(): void {
    if (this.closed) return
    this.setState('failed')
    this.pc?.close()
    this.pc = null
    this.pendingIce = []
    this.later(1500, () => {
      if (this.closed) return
      this.setState('requesting')
      this.request()
    })
  }

  private setState(s: ReceiverState): void {
    if (this.state === s) return
    this.state = s
    this.emit('state', s)
  }

  private later(ms: number, fn: () => void): void {
    const t = setTimeout(() => {
      this.timers.delete(t)
      fn()
    }, ms)
    this.timers.add(t)
  }

  /**
   * Notices a dead path long before the browser does. Sound arrives 50
   * times a second, and a visible picture at least every second or so, so a
   * silence of STALL_MS means the network under the connection has gone.
   */
  private checkStall(bitrate: number): void {
    const now = performance.now()
    const expecting = this.view?.visible !== false || this.stream.getAudioTracks().length > 0
    if (bitrate > 0 || !expecting) {
      this.lastMedia = now
      return
    }
    if (this.lastMedia !== null && now - this.lastMedia >= STALL_MS) {
      this.lastMedia = now
      this.askRestart(true)
    }
  }

  private async pollStats(): Promise<void> {
    const pc = this.pc
    if (!pc || this.closed || pc.connectionState !== 'connected') return
    try {
      const report = await pc.getStats()
      const entries = Array.from(report.values()) as Array<Record<string, unknown> & {type: string; id: string}>
      const {stats, sample} = readStats(entries, this.sample, performance.now())
      this.sample = sample
      this.emit('stats', stats)
      this.checkStall(stats.bitrate)
      let changed = false
      // `?lossbuf=0` turns the loss buffer off; `?buf=N` fixes it at N ms.
      const fixed = config.lab.get('buf')
      const next =
        fixed !== null
          ? {ms: Number(fixed) || 0, lastLoss: null}
          : config.lab.get('lossbuf') === '0'
            ? this.lossBuffer
            : nextLossBuffer(this.lossBuffer, {freezes: stats.freezes, nacks: stats.nacks, loss: stats.loss, rtt: stats.rtt, now: performance.now()})
      if (next.ms !== this.lossBuffer.ms) changed = true
      this.lossBuffer = next
      if (stats.buffer !== null && stats.audioBuffer !== null && !config.lab.has('sync')) {
        const next = nextHold(this.hold, {
          videoBuffer: stats.buffer,
          audioBuffer: stats.audioBuffer,
          outputLatency: outputLatencyMs()
        })
        if (next.video !== this.hold.video || next.audio !== this.hold.audio) {
          this.hold = next
          changed = true
        }
      }
      if (changed) this.applyTargets()
    } catch {
      // the connection closed while reading
    }
  }
}

function setTarget(r: RTCRtpReceiver, ms: number): void {
  const rx = r as unknown as {jitterBufferTarget?: number | null; playoutDelayHint?: number | null}
  try {
    if ('jitterBufferTarget' in r) {
      if (rx.jitterBufferTarget !== ms) rx.jitterBufferTarget = ms
    } else if ('playoutDelayHint' in r) rx.playoutDelayHint = ms / 1000
  } catch {
    // not supported in this browser
  }
}

/**
 * How long the output device takes to play sound, in ms: a few ms for
 * built-in speakers, ~150-250 ms for Bluetooth headphones. Read from an
 * idle AudioContext on the default device, which the video plays to too.
 */
let probe: AudioContext | null = null
export function outputLatencyMs(): number {
  try {
    if (!probe && typeof AudioContext !== 'undefined') probe = new AudioContext()
    if (!probe) return 0
    if (probe.state === 'suspended') void probe.resume().catch(() => {})
    const s = probe.outputLatency
    return typeof s === 'number' && Number.isFinite(s) ? Math.min(500, Math.round(s * 1000)) : 0
  } catch {
    return 0
  }
}
