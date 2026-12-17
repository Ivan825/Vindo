// Build-time settings. Every value has a default, so a plain deploy with no
// environment variables works. See .env.example.

const env = import.meta.env

const DEFAULT_STUN = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478']

function list(v: string | undefined): string[] {
  return (v ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
}

function parseIceServers(v: string | undefined): RTCIceServer[] {
  if (!v) return []
  try {
    const parsed: unknown = JSON.parse(v)
    if (!Array.isArray(parsed)) throw new Error('not an array')
    return parsed.filter(
      (s): s is RTCIceServer =>
        !!s && typeof s === 'object' && (typeof s.urls === 'string' || Array.isArray(s.urls))
    )
  } catch (err) {
    console.warn('[vindo] VITE_ICE_SERVERS is not valid JSON; ignoring it.', err)
    return []
  }
}

const stun = list(env.VITE_STUN_URLS)
const turn = parseIceServers(env.VITE_ICE_SERVERS)

export const config = {
  appId: env.VITE_APP_ID || 'github.com/Ivan825/Vindo',
  relayUrls: list(env.VITE_RELAY_URLS),
  iceServers: [{urls: stun.length ? stun : DEFAULT_STUN}, ...turn] as RTCIceServer[],
  turnConfigured: turn.length > 0,
  repoUrl: 'https://github.com/Ivan825/Vindo',
  /** `?codec=VP9` (etc.) forces a video codec, for diagnostics. */
  codecOverride: typeof location !== 'undefined' ? new URLSearchParams(location.search).get('codec') : null,
  /** Diagnostic switches from the URL, for measuring alternatives. */
  lab: typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams()
}

export function rtcConfig(): RTCConfiguration {
  return {
    iceServers: config.iceServers,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require'
  }
}
