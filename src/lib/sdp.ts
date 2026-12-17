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

type CodecLike = {mimeType: string}

/**
 * Moves the preferred codecs (by MIME type, in order) to the front and keeps
 * everything else, including RTX, RED and FEC, in its original order.
 * Nothing is removed, so negotiation can always fall back.
 */
export function orderCodecs<T extends CodecLike>(codecs: readonly T[], preferred: readonly string[]): T[] {
  const rank = (c: T) => {
    const i = preferred.findIndex(p => p.toLowerCase() === c.mimeType.toLowerCase())
    return i < 0 ? preferred.length : i
  }
  return codecs
    .map((c, i) => ({c, i, r: rank(c)}))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(x => x.c)
}
