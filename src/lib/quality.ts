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

/**
 * Largest picture captured from the screen. Text on a 1440p or Retina
 * screen squeezed to 1080 lines loses the thin strokes of small type, so
 * text mode keeps up to 1440 lines; film mode stays at 1080, where motion
 * matters more than the finest detail and every pixel costs encoder time.
 */
export function captureSize(mode: ContentMode): {width: number; height: number} {
  return mode === 'detail' ? {width: 2560, height: 1600} : {width: 1920, height: 1080}
}

/** Tallest picture sent at a preset: text at High may use the full 1440. */
function presetHeight(preset: QualityPreset, mode: ContentMode): number {
  return mode === 'detail' && preset === 'high' ? 1440 : PRESET_HEIGHT[preset]
}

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
  const ceiling = Math.min(presetHeight(i.preset, i.mode), srcH)

  let height = ceiling
  if (i.viewport && i.viewport.w > 0 && i.viewport.h > 0) {
    // How tall the picture is on the viewer's screen (object-fit: contain).
    const shown = Math.min(i.viewport.w / srcW, i.viewport.h / srcH) * srcH
    const step = STEPS.find(s => s >= shown * 0.95) ?? STEPS[STEPS.length - 1]
    height = Math.min(ceiling, step)
  }

  const aligned = alignedScale(srcW, srcH, height)
  height = aligned.height
  const scale = aligned.scale
  const factor = CODEC_FACTOR[(i.codec ?? '').toLowerCase()] ?? 1
  // Bits needed grow a little slower than pixel count.
  const pixelShare = Math.pow(height / PRESET_HEIGHT[i.preset], 1.5)
  const most = Math.pow(presetHeight(i.preset, i.mode) / PRESET_HEIGHT[i.preset], 1.5)
  const maxBitrate = Math.max(MIN_BITRATE, Math.round(BASE_BITRATE[i.preset][i.mode] * factor * Math.min(most, pixelShare)))

  return {
    // A viewer who switched tabs keeps the sound but gets no video at all.
    active: i.viewport ? i.viewport.visible : true,
    maxBitrate,
    maxFramerate: CAPTURE_FPS,
    scaleResolutionDownBy: scale,
    height,
    // Under pressure, films keep their frame rate and lose sharpness; text
    // keeps its sharpness and drops frames.
    degradationPreference: i.mode === 'motion' ? 'maintain-framerate' : 'maintain-resolution'
  }
}

/**
 * The scale to send at for a picture about `target` lines tall, chosen so
 * the browser's rounding gives even width and height, preferably multiples
 * of 8, within a few lines of the target.
 *
 * Measured with Chrome 159 on macOS: the hardware HEVC encoder refuses odd
 * sizes (853×480, 1512×823, all fine one pixel smaller), and Chrome then
 * falls back to another codec for the rest of the page. A 1920×1080 screen
 * scaled to 480 lines is 853.3 wide; a shared tab can be any size.
 */
export function alignedScale(srcW: number, srcH: number, target: number): {height: number; scale: number} {
  const top = Math.min(Math.round(target), srcH)
  let best: {height: number; scale: number; score: number} | null = null
  for (let h = top - 8; h <= top + 8; h++) {
    if (h <= 0 || h > srcH) continue
    // Chrome divides and rounds down; a hair under the exact ratio keeps
    // that from landing one pixel short.
    const scale = h === srcH ? 1 : srcH / h - 1e-9
    const w = h === srcH ? srcW : Math.floor(srcW / scale)
    if (w % 2 || h % 2) continue
    const score = Math.abs(h - top) + (w % 8 || h % 8 ? 3 : 0) + (h > top ? 0.5 : 0)
    if (!best || score < best.score) best = {height: h, scale, score}
  }
  return best ? {height: best.height, scale: best.scale} : {height: top, scale: srcH / top}
}

export function audioBitrate(preset: QualityPreset): number {
  return AUDIO_BITRATE[preset]
}

/** What the sharer's machine can encode in hardware. */
export type EncoderSupport = {av1: boolean; vp9: boolean; h264: boolean; h265: boolean}

/**
 * Codec order offered to viewers. Every codec stays in the list; each
 * viewer's browser picks the first one it can decode, so an older browser
 * still gets a picture.
 *
 * Each viewer gets their own encoder on the sharer's machine, so the cost
 * of encoding is paid once per viewer. Measured on an M2 MacBook Air,
 * Chrome 159, 1080p30 to three viewers (e2e/bench.mjs, whole browser):
 *   H.265 hardware   50% of one core, 4.1 Mb/s
 *   H.264 hardware   50%,             5.4 Mb/s
 *   VP9 software    209%,             4.7 Mb/s
 *   VP8 software    220%, and fell to 26 fps
 *   AV1 software    332%,             3.4 Mb/s
 * A sharer who is also playing the film has no cores to spare, so a
 * hardware encoder goes first whenever there is one. Without one, VP9 has
 * the best picture per bit and per CPU of the software encoders.
 */
export function videoCodecOrder(hw: EncoderSupport): string[] {
  const order: string[] = []
  if (hw.av1) order.push('video/AV1')
  if (hw.h265) order.push('video/H265')
  if (hw.h264) order.push('video/H264')
  if (hw.vp9) order.push('video/VP9')
  for (const c of ['video/VP9', 'video/VP8', 'video/AV1', 'video/H264', 'video/H265'])
    if (!order.includes(c)) order.push(c)
  return order
}

/** The codec a hardware encoder will be used for, if any. */
export function hardwareCodec(hw: EncoderSupport): string | null {
  const first = videoCodecOrder(hw)[0]
  const key = first.slice('video/'.length).toLowerCase() as keyof EncoderSupport
  return hw[key] ? first : null
}

const WEBCODECS_ID: Record<keyof EncoderSupport, string> = {
  av1: 'av01.0.08M.08',
  vp9: 'vp09.00.40.08',
  h264: 'avc1.640028',
  h265: 'hvc1.1.6.L120.B0'
}

/**
 * Asks the browser which video codecs it can encode in hardware.
 *
 * WebCodecs with `prefer-hardware` asks the GPU process directly and is
 * accurate; Media Capabilities' `powerEfficient` is the fallback, though on
 * macOS it calls the hardware H.264 encoder software.
 */
export async function probeEncoders(width: number, height: number): Promise<EncoderSupport> {
  const none: EncoderSupport = {av1: false, vp9: false, h264: false, h265: false}
  const keys = Object.keys(none) as Array<keyof EncoderSupport>
  if (typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function') {
    const results = await Promise.all(
      keys.map(k =>
        VideoEncoder.isConfigSupported({
          codec: WEBCODECS_ID[k],
          width,
          height,
          bitrate: 3_000_000,
          framerate: CAPTURE_FPS,
          hardwareAcceleration: 'prefer-hardware'
        }).then(
          r => !!r.supported,
          () => false
        )
      )
    )
    return Object.fromEntries(keys.map((k, i) => [k, results[i]])) as EncoderSupport
  }
  const caps = typeof navigator !== 'undefined' ? navigator.mediaCapabilities : undefined
  if (!caps?.encodingInfo) return none
  const ask = async (contentType: string) => {
    try {
      const r = await caps.encodingInfo({
        type: 'webrtc',
        video: {contentType, width, height, bitrate: 3_000_000, framerate: CAPTURE_FPS}
      } as MediaEncodingConfiguration)
      return r.supported && r.powerEfficient
    } catch {
      return false
    }
  }
  const [av1, vp9, h264, h265] = await Promise.all(['video/AV1', 'video/VP9', 'video/H264', 'video/H265'].map(ask))
  return {av1, vp9, h264, h265}
}

export function contentHint(mode: ContentMode): string {
  return mode === 'motion' ? 'motion' : 'detail'
}

export const PRESET_LABEL: Record<QualityPreset, string> = {
  high: '1080p',
  medium: '720p',
  low: '480p'
}
