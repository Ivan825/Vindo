// Encoding decisions for the shared screen: codec, resolution and bitrate,
// per viewer.
//
// The guiding rule is: never send a viewer more than they can see. Each
// viewer reports the size of its video element in device pixels, and the
// sharer encodes that viewer's copy at the smallest standard height that
// still fills it. A friend watching in a side-by-side window gets ~540p; the
// moment they go full screen it steps up to the full preset. Pixels nobody
// sees cost bandwidth for nothing.

/** `motion`: films, video, games. `detail`: text, code, slides. */
export type ContentMode = 'motion' | 'detail'
export type QualityPreset = 'high' | 'medium' | 'low'

export type Viewport = {w: number; h: number; visible: boolean}

export type VideoEncoding = {
  active: boolean
  maxBitrate: number
  maxFramerate: number
  scaleResolutionDownBy: number
  /** Height actually sent, for display and tests. */
  height: number
  degradationPreference: RTCDegradationPreference
}

export const CAPTURE_FPS = 30

const PRESET_HEIGHT: Record<QualityPreset, number> = {high: 1080, medium: 720, low: 480}
const STEPS = [360, 480, 540, 720, 900, 1080, 1440]

// Bitrate ceilings at the preset's full height, for H.264-class efficiency.
// Congestion control picks the real rate below these, per viewer.
const BASE_BITRATE: Record<QualityPreset, Record<ContentMode, number>> = {
  high: {motion: 6_000_000, detail: 3_500_000},
  medium: {motion: 2_800_000, detail: 1_600_000},
  low: {motion: 1_200_000, detail: 700_000}
}
const MIN_BITRATE = 250_000

// Newer codecs reach the same picture quality with fewer bits.
const CODEC_FACTOR: Record<string, number> = {
  'video/av1': 0.6,
  'video/vp9': 0.75,
  'video/h265': 0.7,
  'video/h264': 1,
  'video/vp8': 1
}

// Opus stereo is close to transparent from ~96 kb/s. RED roughly doubles
// what goes on the wire, in exchange for riding out lost packets.
const AUDIO_BITRATE: Record<QualityPreset, number> = {high: 112_000, medium: 96_000, low: 64_000}

export type EncodingInput = {
  mode: ContentMode
  preset: QualityPreset
  sourceWidth: number
  sourceHeight: number
  viewport?: Viewport | null
  codec?: string | null
}

export function videoEncoding(i: EncodingInput): VideoEncoding {
  const srcH = Math.max(1, i.sourceHeight || 1080)
  const srcW = Math.max(1, i.sourceWidth || Math.round((srcH * 16) / 9))
  const ceiling = Math.min(PRESET_HEIGHT[i.preset], srcH)

  let height = ceiling
  if (i.viewport && i.viewport.w > 0 && i.viewport.h > 0) {
    // How tall the picture is on the viewer's screen (object-fit: contain).
    const shown = Math.min(i.viewport.w / srcW, i.viewport.h / srcH) * srcH
    const step = STEPS.find(s => s >= shown * 0.95) ?? STEPS[STEPS.length - 1]
    height = Math.min(ceiling, step)
  }

  const scale = srcH / height
  const factor = CODEC_FACTOR[(i.codec ?? '').toLowerCase()] ?? 1
  // Bits needed grow a little slower than pixel count.
  const pixelShare = Math.pow(height / PRESET_HEIGHT[i.preset], 1.5)
  const maxBitrate = Math.max(MIN_BITRATE, Math.round(BASE_BITRATE[i.preset][i.mode] * factor * Math.min(1, pixelShare)))

  return {
    // A viewer who switched tabs keeps the sound but gets no video at all.
    active: i.viewport ? i.viewport.visible : true,
    maxBitrate,
    maxFramerate: CAPTURE_FPS,
    scaleResolutionDownBy: Math.round(scale * 1000) / 1000,
    height,
    // Under pressure, films keep their frame rate and lose sharpness; text
    // keeps its sharpness and drops frames.
    degradationPreference: i.mode === 'motion' ? 'maintain-framerate' : 'maintain-resolution'
  }
}

export function audioBitrate(preset: QualityPreset): number {
  return AUDIO_BITRATE[preset]
}

/** What the sharer's machine can encode in hardware. */
export type EncoderSupport = {av1: boolean; vp9: boolean; h264: boolean}

/**
 * Codec order offered to viewers. Every codec stays in the list; each
 * viewer's browser picks the first one it can decode, so an older browser
 * still gets a picture.
 *
 * Measured on Chrome 159 sharing 1080p30 to two viewers (see e2e/room.mjs):
 *   VP9   0.7 s to first picture,  52 ms glass-to-glass
 *   VP8   0.5 s,                   64 ms, fell back to 720p under CPU load
 *   AV1   0.5 s,                   59 ms median, but 640 ms p90 in software
 *   H.264 10.7 s,                 111 ms
 * So: AV1 only when the machine encodes it in hardware, VP9 otherwise.
 */
export function videoCodecOrder(hw: EncoderSupport): string[] {
  if (hw.av1) return ['video/AV1', 'video/VP9', 'video/VP8', 'video/H264']
  return ['video/VP9', 'video/VP8', 'video/AV1', 'video/H264']
}

/** Asks the browser which video codecs it can encode in hardware. */
export async function probeEncoders(width: number, height: number): Promise<EncoderSupport> {
  const caps = typeof navigator !== 'undefined' ? navigator.mediaCapabilities : undefined
  const ask = async (contentType: string) => {
    try {
      const r = await caps!.encodingInfo({
        type: 'webrtc',
        video: {contentType, width, height, bitrate: 3_000_000, framerate: CAPTURE_FPS}
      } as MediaEncodingConfiguration)
      return r.supported && r.powerEfficient
    } catch {
      return false
    }
  }
  if (!caps?.encodingInfo) return {av1: false, vp9: false, h264: false}
  const [av1, vp9, h264] = await Promise.all([ask('video/AV1'), ask('video/VP9'), ask('video/H264')])
  return {av1, vp9, h264}
}

export function contentHint(mode: ContentMode): string {
  return mode === 'motion' ? 'motion' : 'detail'
}

export const PRESET_LABEL: Record<QualityPreset, string> = {
  high: '1080p',
  medium: '720p',
  low: '480p'
}
