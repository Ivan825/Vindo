// Small, careful SDP edits. Only remote descriptions are edited, which every
// browser accepts.

export type OpusOptions = {
  stereo: boolean
  maxAverageBitrate: number
}

/**
 * Sets Opus parameters on every Opus payload type in `sdp`.
 *
 * The sharer applies this to the viewer's answer: the answer's fmtp line
 * tells the sender what the receiver accepts, so `stereo=1` there is what
 * makes Chrome encode in stereo instead of its default mono. In-band FEC
 * lets a viewer rebuild a lost audio packet from the next one, and DTX is
 * turned off so quiet film passages are not replaced by comfort noise.
 */
export function tuneOpus(sdp: string, opts: OpusOptions): string {
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n'
  const lines = sdp.split(eol)
  const opusPts = new Set<string>()
  for (const line of lines) {
    const m = /^a=rtpmap:(\d+) opus\/48000(?:\/2)?$/i.exec(line)
    if (m) opusPts.add(m[1])
  }
  if (opusPts.size === 0) return sdp

  const wanted: Record<string, string> = {
    stereo: opts.stereo ? '1' : '0',
    'sprop-stereo': opts.stereo ? '1' : '0',
    maxaveragebitrate: String(Math.round(opts.maxAverageBitrate)),
    useinbandfec: '1',
    usedtx: '0'
  }

  const seen = new Set<string>()
  const out: string[] = []
  for (const line of lines) {
    const m = /^a=fmtp:(\d+) (.*)$/.exec(line)
    if (m && opusPts.has(m[1])) {
      seen.add(m[1])
      out.push(`a=fmtp:${m[1]} ${mergeParams(m[2], wanted)}`)
    } else {
      out.push(line)
    }
  }

  // Payload types with an rtpmap but no fmtp line get one right after it.
  for (const pt of opusPts) {
    if (seen.has(pt)) continue
    const i = out.findIndex(l => l.toLowerCase().startsWith(`a=rtpmap:${pt} opus/`))
    out.splice(i + 1, 0, `a=fmtp:${pt} ${mergeParams('', wanted)}`)
  }
  return out.join(eol)
}

function mergeParams(existing: string, wanted: Record<string, string>): string {
  const params = new Map<string, string>()
  for (const part of existing.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k) params.set(k.toLowerCase(), v.join('='))
  }
  for (const [k, v] of Object.entries(wanted)) params.set(k, v)
  return Array.from(params, ([k, v]) => (v === '' ? k : `${k}=${v}`)).join(';')
}

type CodecLike = {mimeType: string; sdpFmtpLine?: string}

/**
 * Moves the preferred codecs (by MIME type, in order) to the front and keeps
 * everything else, including RTX, RED and FEC, in its original order.
 * Nothing is removed, so negotiation can always fall back.
 *
 * Among H.264 variants, High profile goes before Main and Baseline (the
 * same picture for ~10-15% fewer bits; every hardware decoder handles it),
 * and packetization mode 1 before 0.
 */
export function orderCodecs<T extends CodecLike>(codecs: readonly T[], preferred: readonly string[]): T[] {
  const rank = (c: T) => {
    const i = preferred.findIndex(p => p.toLowerCase() === c.mimeType.toLowerCase())
    return i < 0 ? preferred.length : i
  }
  return codecs
    .map((c, i) => ({c, i, r: rank(c), h: h264Rank(c)}))
    .sort((a, b) => a.r - b.r || a.h - b.h || a.i - b.i)
    .map(x => x.c)
}

function h264Rank(c: CodecLike): number {
  if (c.mimeType.toLowerCase() !== 'video/h264') return 0
  const fmtp = (c.sdpFmtpLine ?? '').toLowerCase()
  const profile = /profile-level-id=([0-9a-f]{4})/.exec(fmtp)?.[1] ?? ''
  const order = ['6400', '4d00', '42e0', '4200']
  const p = order.indexOf(profile)
  return (p < 0 ? order.length : p) * 2 + (/packetization-mode=1/.test(fmtp) ? 0 : 1)
}

/**
 * Asks for Opus packets of `ms` milliseconds by adding `a=ptime` to the
 * audio section. Chrome sends 20 ms packets by default. 10 ms ones arrive
 * ~10-15 ms sooner, but measured at 5% bursty loss they doubled the sound
 * that had to be concealed, so this is a diagnostic switch (`?ptime=`).
 */
export function setAudioPacketTime(sdp: string, ms: number): string {
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n'
  const lines = sdp.split(eol)
  const out: string[] = []
  let inAudio = false
  let done = false
  for (const line of lines) {
    if (line.startsWith('m=')) inAudio = line.startsWith('m=audio')
    if (inAudio && line.startsWith('a=ptime:')) continue
    out.push(line)
    if (inAudio && !done && /^a=rtpmap:\d+ opus\/48000/i.test(line)) {
      out.push(`a=ptime:${ms}`)
      done = true
    }
  }
  return out.join(eol)
}

const VIDEO_CODECS = /^(vp8|vp9|av1|h264|h265)$/i

/**
 * Sets Chrome's starting bitrate for video, in kb/s, on every video codec.
 *
 * Without it, congestion control starts at 300 kb/s and takes several
 * seconds to climb, so the first moments of a share are blurry. A higher
 * start gets a sharp picture sooner; on a slower link the estimate still
 * drops to fit within the first second.
 */
export function setVideoStartBitrate(sdp: string, kbps: number): string {
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n'
  const lines = sdp.split(eol)
  const pts = new Set<string>()
  for (const line of lines) {
    const m = /^a=rtpmap:(\d+) ([A-Za-z0-9]+)\/90000$/.exec(line)
    if (m && VIDEO_CODECS.test(m[2])) pts.add(m[1])
  }
  if (pts.size === 0) return sdp
  const wanted = {'x-google-start-bitrate': String(Math.round(kbps))}
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of lines) {
    const m = /^a=fmtp:(\d+) (.*)$/.exec(line)
    if (m && pts.has(m[1])) {
      seen.add(m[1])
      out.push(`a=fmtp:${m[1]} ${mergeParams(m[2], wanted)}`)
    } else {
      out.push(line)
    }
  }
  for (const pt of pts) {
    if (seen.has(pt)) continue
    const i = out.findIndex(l => l.startsWith(`a=rtpmap:${pt} `))
    out.splice(i + 1, 0, `a=fmtp:${pt} ${mergeParams('', wanted)}`)
  }
  return out.join(eol)
}
