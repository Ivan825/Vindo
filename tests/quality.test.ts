import {describe, expect, it} from 'vitest'
import {audioBitrate, videoCodecOrder, videoEncoding, type EncodingInput} from '../src/lib/quality'

const base: EncodingInput = {mode: 'motion', preset: 'high', sourceWidth: 1920, sourceHeight: 1080}

describe('videoEncoding', () => {
  it('scales a 1080p capture down to the preset height', () => {
    expect(videoEncoding(base).scaleResolutionDownBy).toBe(1)
    expect(videoEncoding({...base, preset: 'medium'}).scaleResolutionDownBy).toBe(1.5)
    expect(videoEncoding({...base, preset: 'low'}).scaleResolutionDownBy).toBe(2.25)
  })

  it('never scales up a small source', () => {
    expect(videoEncoding({...base, sourceWidth: 1000, sourceHeight: 600}).scaleResolutionDownBy).toBe(1)
  })

  it('sends a small window only the pixels it shows', () => {
    // A 960x540 device-pixel box shows a 16:9 picture at 540 lines.
    const e = videoEncoding({...base, viewport: {w: 960, h: 540, visible: true}})
    expect(e.height).toBe(540)
    expect(e.scaleResolutionDownBy).toBe(2)
    expect(e.maxBitrate).toBeLessThan(videoEncoding(base).maxBitrate / 2)
  })

  it('uses the limiting side of the box (letterboxing)', () => {
    // A tall phone box: width limits the picture to 390 * 9/16 ≈ 219 lines.
    expect(videoEncoding({...base, viewport: {w: 390, h: 800, visible: true}}).height).toBe(360)
    // A full screen on a Retina laptop gets the full preset, never more.
    expect(videoEncoding({...base, viewport: {w: 3024, h: 1964, visible: true}}).height).toBe(1080)
  })

  it('snaps to standard heights so small resizes do not reconfigure the encoder', () => {
    const a = videoEncoding({...base, viewport: {w: 1200, h: 675, visible: true}})
    const b = videoEncoding({...base, viewport: {w: 1240, h: 697, visible: true}})
    expect(a.height).toBe(720)
    expect(b.height).toBe(720)
  })

  it('stops video for a viewer whose tab is hidden', () => {
    expect(videoEncoding({...base, viewport: {w: 1920, h: 1080, visible: false}}).active).toBe(false)
    expect(videoEncoding(base).active).toBe(true)
  })

  it('caps efficient codecs lower for the same quality', () => {
    const h264 = videoEncoding({...base, codec: 'video/H264'}).maxBitrate
    const vp9 = videoEncoding({...base, codec: 'video/VP9'}).maxBitrate
    const av1 = videoEncoding({...base, codec: 'video/AV1'}).maxBitrate
    expect(vp9).toBeLessThan(h264)
    expect(av1).toBeLessThan(vp9)
  })

  it('films keep frame rate, text keeps sharpness', () => {
    expect(videoEncoding(base).degradationPreference).toBe('maintain-framerate')
    expect(videoEncoding({...base, mode: 'detail'}).degradationPreference).toBe('maintain-resolution')
  })

  it('lower presets cap the bitrate lower, with a floor', () => {
    const rates = (['high', 'medium', 'low'] as const).map(p => videoEncoding({...base, preset: p}).maxBitrate)
    expect(rates[0]).toBeGreaterThan(rates[1])
    expect(rates[1]).toBeGreaterThan(rates[2])
    const tiny = videoEncoding({...base, preset: 'low', mode: 'detail', codec: 'video/AV1', viewport: {w: 200, h: 100, visible: true}})
    expect(tiny.maxBitrate).toBeGreaterThanOrEqual(250_000)
    expect(audioBitrate('high')).toBeGreaterThan(audioBitrate('low'))
  })
})

describe('videoCodecOrder', () => {
  it('uses AV1 only with a hardware encoder, VP9 otherwise', () => {
    expect(videoCodecOrder({av1: true, vp9: false, h264: true})[0]).toBe('video/AV1')
    expect(videoCodecOrder({av1: false, vp9: false, h264: true})[0]).toBe('video/VP9')
  })

  it('keeps every codec as a fallback', () => {
    expect(videoCodecOrder({av1: false, vp9: false, h264: false})).toHaveLength(4)
  })
})
