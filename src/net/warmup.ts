// Starts the hardware video encoder before it is needed.
//
// The first hardware encoder a browser opens takes seconds to start: on an
// M2 Mac with Chrome 159, 5.9 s before its first frame (headed or not),
// then ~0.1 s for every one after it. So Vindo opens one early, on a
// throwaway connection to itself fed a blank picture, and closes it as
// soon as it has produced a frame. Until then, shares use the software
// encoder (first picture in under a second) and switch to hardware once
// it is ready (see Broadcaster.useHardware).
//
// Only the sharer does this, when they press Share: while Chrome starts a
// hardware encoder its GPU process also holds up starting video decoders,
// which would delay a viewer's picture.

import {CAPTURE_FPS, hardwareCodec, probeEncoders, type EncoderSupport} from '../lib/quality'

const WARM_TIMEOUT_MS = 20_000

let probed: Promise<EncoderSupport> | null = null
let warmed: Promise<boolean> | null = null
let ready = false

/** What this machine encodes in hardware. Asked once, then remembered. */
export function encoderSupport(): Promise<EncoderSupport> {
  probed ??= probeEncoders(1920, 1080).catch(() => ({av1: false, vp9: false, h264: false, h265: false}))
  return probed
}

/**
 * Starts the hardware encoder once per page; later calls share the result.
 * Resolves true once a hardware encoder has produced a frame.
 */
export function warmUpEncoder(): Promise<boolean> {
  warmed ??= encoderSupport()
    .then(hw => {
      const codec = hardwareCodec(hw)
      return codec ? runOnce(codec) : false
    })
    .then(ok => (ready = ok))
  return warmed
}

/** True once the hardware encoder has started in this page. */
export function hardwareReady(): boolean {
  return ready
}

async function runOnce(codec: string): Promise<boolean> {
  if (typeof RTCPeerConnection === 'undefined' || typeof document === 'undefined') return false
  const canvas = document.createElement('canvas')
  canvas.width = 1280
  canvas.height = 720
  const g = canvas.getContext('2d')
  if (!g || typeof canvas.captureStream !== 'function') return false
  let frame = 0
  const draw = () => {
    g.fillStyle = frame++ % 2 ? '#15110e' : '#1d1814'
    g.fillRect(0, 0, canvas.width, canvas.height)
  }
  draw()
  const timer = setInterval(draw, 1000 / CAPTURE_FPS)
  const track = canvas.captureStream(CAPTURE_FPS).getVideoTracks()[0]
  const a = new RTCPeerConnection()
  const b = new RTCPeerConnection()
  try {
    a.onicecandidate = e => void (e.candidate && b.addIceCandidate(e.candidate).catch(() => {}))
    b.onicecandidate = e => void (e.candidate && a.addIceCandidate(e.candidate).catch(() => {}))
    const t = a.addTransceiver(track, {direction: 'sendonly'})
    const caps = RTCRtpReceiver.getCapabilities?.('video')?.codecs ?? []
    const wanted = caps.filter(c => c.mimeType.toLowerCase() === codec.toLowerCase())
    if (!wanted.length) return false
    t.setCodecPreferences([...wanted, ...caps.filter(c => !wanted.includes(c))])
    await a.setLocalDescription()
    await b.setRemoteDescription(a.localDescription!)
    await b.setLocalDescription()
    await a.setRemoteDescription(b.localDescription!)
    const start = performance.now()
    while (performance.now() - start < WARM_TIMEOUT_MS) {
      await new Promise(r => setTimeout(r, 100))
      for (const s of (await t.sender.getStats()).values())
        if (s.type === 'outbound-rtp' && (s as RTCOutboundRtpStreamStats).framesEncoded) {
          console.debug(`[vindo] ${codec} encoder ready in ${Math.round(performance.now() - start)} ms`)
          return true
        }
    }
    console.debug(`[vindo] ${codec} encoder did not start within ${WARM_TIMEOUT_MS} ms`)
    return false
  } catch {
    // Nothing lost: shares keep using the software encoder.
    return false
  } finally {
    clearInterval(timer)
    track.stop()
    a.close()
    b.close()
  }
}
