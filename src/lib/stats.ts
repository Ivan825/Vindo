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
