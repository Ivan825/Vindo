// Encoding settings for the shared screen.

/** `motion`: films, video, games. `detail`: text, code, slides. */
export type ContentMode = 'motion' | 'detail'
export type QualityPreset = 'high' | 'medium' | 'low'

export type VideoEncoding = {
  maxBitrate: number
  maxFramerate: number
  scaleResolutionDownBy: number
  degradationPreference: RTCDegradationPreference
}

const HEIGHT: Record<QualityPreset, number> = {high: 1080, medium: 720, low: 480}

// Upper bounds per viewer. Congestion control picks the real rate below
// these from moment to moment, so a slow viewer gets a lower rate without
// affecting anyone else.
const BITRATE: Record<QualityPreset, Record<ContentMode, number>> = {
  high: {motion: 6_000_000, detail: 3_500_000},
  medium: {motion: 2_500_000, detail: 1_500_000},
  low: {motion: 1_000_000, detail: 600_000}
}

const AUDIO_BITRATE: Record<QualityPreset, number> = {
  high: 160_000,
  medium: 128_000,
  low: 96_000
}

export const CAPTURE_FPS = 30

export function videoEncoding(mode: ContentMode, preset: QualityPreset, sourceHeight: number): VideoEncoding {
  const target = HEIGHT[preset]
  const scale = sourceHeight > target ? sourceHeight / target : 1
  return {
    maxBitrate: BITRATE[preset][mode],
    maxFramerate: CAPTURE_FPS,
    scaleResolutionDownBy: Math.round(scale * 100) / 100,
    // Under pressure, films keep their frame rate and lose sharpness; text
    // keeps its sharpness and drops frames.
    degradationPreference: mode === 'motion' ? 'maintain-framerate' : 'maintain-resolution'
  }
}

export function audioBitrate(preset: QualityPreset): number {
  return AUDIO_BITRATE[preset]
}

/** Codec order offered to viewers. Anything not listed still works as a fallback. */
export function videoCodecOrder(mode: ContentMode): string[] {
  // H.264 is hardware-encoded on most machines: low CPU and low encode
  // delay for full-motion video. VP9 keeps text sharper at a given bitrate.
  return mode === 'motion'
    ? ['video/H264', 'video/VP9', 'video/VP8', 'video/AV1']
    : ['video/VP9', 'video/H264', 'video/VP8', 'video/AV1']
}

export function contentHint(mode: ContentMode): string {
  return mode === 'motion' ? 'motion' : 'detail'
}

export const PRESET_LABEL: Record<QualityPreset, string> = {
  high: '1080p',
  medium: '720p',
  low: '480p'
}
