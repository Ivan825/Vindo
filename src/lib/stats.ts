// Turns RTCStatsReport entries into the numbers a viewer cares about.

export type ViewerStats = {
  width: number
  height: number
  fps: number
  /** Video + audio, bits per second, over the last interval. */
  bitrate: number
  /** Fraction of video packets lost over the last interval, 0 to 1. */
  loss: number
  /** Video packets this viewer asked to have resent over the last interval. */
  nacks: number
  /** Times the picture froze over the last interval. */
  freezes: number
  /** Round-trip time to the sharer, milliseconds. */
  rtt: number | null
  /** Time video frames waited in the jitter buffer over the last interval, ms. */
  buffer: number | null
  /** Same for audio, ms. */
  audioBuffer: number | null
  /** True if the connection goes through a TURN relay. */
  relayed: boolean
  codec: string
}

export type StatsSample = {
  at: number
  bytes: number
  videoPackets: number
  videoLost: number
  nacks: number
  freezes: number
  /** Jitter buffer totals (seconds, count) per kind, for interval averages. */
  jb: Record<'audio' | 'video', [number, number]>
}

type Entry = Record<string, unknown> & {type: string; id: string}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function readStats(
  entries: Iterable<Entry>,
  prev: StatsSample | null,
  now: number
): {stats: ViewerStats; sample: StatsSample} {
  const byId = new Map<string, Entry>()
  for (const e of entries) byId.set(e.id, e)

  let bytes = 0
  let videoPackets = 0
  let videoLost = 0
  let nacks = 0
  let freezes = 0
  let width = 0
  let height = 0
  let fps = 0
  const jb: StatsSample['jb'] = {audio: [0, 0], video: [0, 0]}
  let codec = ''
  let rtt: number | null = null
  let relayed = false

  for (const e of byId.values()) {
    if (e.type === 'inbound-rtp') {
      bytes += num(e.bytesReceived)
      if (e.kind === 'audio' || e.kind === 'video')
        jb[e.kind] = [num(e.jitterBufferDelay), num(e.jitterBufferEmittedCount)]
      if (e.kind === 'video') {
        videoPackets += num(e.packetsReceived)
        videoLost += num(e.packetsLost)
        nacks += num(e.nackCount)
        freezes += num(e.freezeCount)
        width = num(e.frameWidth)
        height = num(e.frameHeight)
        fps = num(e.framesPerSecond)
        const c = typeof e.codecId === 'string' ? byId.get(e.codecId) : undefined
        if (c && typeof c.mimeType === 'string') codec = c.mimeType.replace(/^video\//i, '')
      }
    } else if (e.type === 'candidate-pair' && (e.nominated || e.state === 'succeeded')) {
      if (e.currentRoundTripTime !== undefined && (rtt === null || e.nominated)) {
        rtt = Math.round(num(e.currentRoundTripTime) * 1000)
        const local = typeof e.localCandidateId === 'string' ? byId.get(e.localCandidateId) : undefined
        relayed = local?.candidateType === 'relay'
      }
    }
  }

  const sample: StatsSample = {at: now, bytes, videoPackets, videoLost, nacks, freezes, jb}
  // Average wait over the last interval, or since the start without one.
  const wait = (kind: 'audio' | 'video'): number | null => {
    const [delay, count] = jb[kind]
    const [d0, c0] = prev?.jb?.[kind] ?? [0, 0]
    const n = count - c0
    return n > 0 && delay >= d0 ? Math.round(((delay - d0) / n) * 1000) : null
  }
  const buffer = wait('video')
  const audioBuffer = wait('audio')
  let bitrate = 0
  let loss = 0
  let nackDelta = 0
  let freezeDelta = 0
  if (prev && now > prev.at) {
    nackDelta = Math.max(0, nacks - (prev.nacks ?? 0))
    freezeDelta = Math.max(0, freezes - (prev.freezes ?? 0))
    bitrate = Math.max(0, ((bytes - prev.bytes) * 8 * 1000) / (now - prev.at))
    const recv = videoPackets - prev.videoPackets
    const lost = videoLost - prev.videoLost
    if (recv + lost > 0) loss = Math.max(0, lost) / (recv + Math.max(0, lost))
  }
  return {stats: {width, height, fps, bitrate, loss, nacks: nackDelta, freezes: freezeDelta, rtt, buffer, audioBuffer, relayed, codec}, sample}
}

/** What one viewer is being sent, as the sharer's browser measures it. */
export type SendStats = {
  width: number
  height: number
  fps: number
  /** Video + audio, bits per second, since the previous reading; null on the first. */
  bitrate: number | null
  /** Fraction of video packets this viewer reports lost, 0 to 1. */
  loss: number
  rtt: number | null
  relayed: boolean
  codec: string
  /** False while the picture is off because nobody is looking at it. */
  picture: boolean
  /** Frames per second coming out of the capture itself. */
  captureFps: number
}

export type SendSample = {at: number; bytes: number}

export function readSendStats(
  entries: Iterable<Entry>,
  prev: SendSample | null,
  now: number
): {stats: SendStats; sample: SendSample} {
  const byId = new Map<string, Entry>()
  for (const e of entries) byId.set(e.id, e)
  const stats: SendStats = {
    width: 0, height: 0, fps: 0, bitrate: null, loss: 0, rtt: null, relayed: false, codec: '', picture: true, captureFps: 0
  }
  let bytes = 0
  for (const e of byId.values()) {
    if (e.type === 'outbound-rtp') {
      bytes += num(e.bytesSent)
      if (e.kind !== 'video') continue
      stats.width = num(e.frameWidth)
      stats.height = num(e.frameHeight)
      stats.fps = num(e.framesPerSecond)
      stats.picture = e.active !== false
      const c = typeof e.codecId === 'string' ? byId.get(e.codecId) : undefined
      if (c && typeof c.mimeType === 'string') stats.codec = c.mimeType.replace(/^video\//i, '')
    } else if (e.type === 'remote-inbound-rtp' && e.kind === 'video') {
      stats.loss = Math.max(0, num(e.fractionLost))
    } else if (e.type === 'media-source' && e.kind === 'video') {
      stats.captureFps = num(e.framesPerSecond)
    } else if (e.type === 'candidate-pair' && (e.nominated || e.state === 'succeeded')) {
      if (e.currentRoundTripTime !== undefined && (stats.rtt === null || e.nominated)) {
        stats.rtt = Math.round(num(e.currentRoundTripTime) * 1000)
        const local = typeof e.localCandidateId === 'string' ? byId.get(e.localCandidateId) : undefined
        stats.relayed = local?.candidateType === 'relay'
      }
    }
  }
  if (prev && now > prev.at) stats.bitrate = Math.max(0, ((bytes - prev.bytes) * 8 * 1000) / (now - prev.at))
  return {stats, sample: {at: now, bytes}}
}

export function formatBitrate(bps: number): string {
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} Mb/s`
  return `${Math.round(bps / 1000)} kb/s`
}

/** A one-word health rating for the viewer's connection. */
export function health(s: Pick<ViewerStats, 'loss' | 'rtt' | 'fps'>): 'good' | 'fair' | 'poor' {
  const rtt = s.rtt ?? 0
  if (s.loss > 0.05 || rtt > 400 || (s.fps > 0 && s.fps < 10)) return 'poor'
  if (s.loss > 0.01 || rtt > 150 || (s.fps > 0 && s.fps < 20)) return 'fair'
  return 'good'
}
