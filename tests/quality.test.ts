import {describe, expect, it} from 'vitest'
import {alignedScale, audioBitrate, hardwareCodec, videoCodecOrder, videoEncoding, type EncodingInput, captureSize} from '../src/lib/quality'

const base: EncodingInput = {mode: 'motion', preset: 'high', sourceWidth: 1920, sourceHeight: 1080}

describe('videoEncoding', () => {
  it('scales a 1080p capture down to the preset height', () => {
    expect(videoEncoding(base).scaleResolutionDownBy).toBe(1)
    expect(videoEncoding({...base, preset: 'medium'}).scaleResolutionDownBy).toBeCloseTo(1.5, 6)
    // 480 lines of 1920×1080 would be 853.3 wide; an even size close by.
    const low = videoEncoding({...base, preset: 'low'})
    expect(Math.abs(low.height - 480)).toBeLessThanOrEqual(4)
    expect(Math.floor(1920 / low.scaleResolutionDownBy) % 2).toBe(0)
  })

  it('never scales up a small source', () => {
    expect(videoEncoding({...base, sourceWidth: 1000, sourceHeight: 600}).scaleResolutionDownBy).toBe(1)
  })

  it('sends a small window only the pixels it shows', () => {
    // A 960x540 device-pixel box shows a 16:9 picture at 540 lines.
    const e = videoEncoding({...base, viewport: {w: 960, h: 540, visible: true}})
    expect(e.height).toBe(540)
    expect(e.scaleResolutionDownBy).toBeCloseTo(2, 6)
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

describe('alignedScale', () => {
  const sent = (w: number, h: number, target: number) => {
    const {height, scale} = alignedScale(w, h, target)
    return {w: Math.floor(w / scale), h: Math.floor(h / scale), height}
  }

  it('gives even sizes, as the browser will round them', () => {
    for (const [w, h] of [[1920, 1080], [2560, 1440], [1512, 823], [1437, 913], [3024, 1964]])
      for (const target of [360, 480, 540, 720, 900, 1080]) {
        if (target > h) continue
        const out = sent(w, h, target)
        expect(out.w % 2, `${w}x${h} → ${target}`).toBe(0)
        expect(out.h % 2, `${w}x${h} → ${target}`).toBe(0)
        expect(out.h).toBe(out.height)
        expect(Math.abs(out.h - target)).toBeLessThanOrEqual(8)
      }
  })

  it('keeps standard sizes exact', () => {
    expect(sent(1920, 1080, 1080)).toMatchObject({w: 1920, h: 1080})
    expect(sent(1920, 1080, 720)).toMatchObject({w: 1280, h: 720})
    expect(sent(1920, 1080, 540)).toMatchObject({w: 960, h: 540})
    expect(sent(1920, 1080, 360)).toMatchObject({w: 640, h: 360})
  })

  it('fixes 480 lines of a 1080p screen, which would be 853 wide', () => {
    const out = sent(1920, 1080, 480)
    expect(out.w % 2).toBe(0)
    expect(Math.abs(out.h - 480)).toBeLessThanOrEqual(4)
  })

  it('shrinks an odd-sized shared tab by a line', () => {
    expect(sent(1512, 823, 1080)).toMatchObject({h: 822})
  })
})

describe('videoCodecOrder', () => {
  const none = {av1: false, vp9: false, h264: false, h265: false}

  it('puts a hardware encoder first', () => {
    expect(videoCodecOrder({...none, h265: true, h264: true})[0]).toBe('video/H265')
    expect(videoCodecOrder({...none, h264: true})[0]).toBe('video/H264')
    expect(videoCodecOrder({...none, av1: true, h265: true})[0]).toBe('video/AV1')
  })

  it('uses VP9 when everything is software', () => {
    expect(videoCodecOrder(none)[0]).toBe('video/VP9')
    expect(hardwareCodec(none)).toBeNull()
  })

  it('names the hardware codec', () => {
    expect(hardwareCodec({...none, h265: true})).toBe('video/H265')
  })

  it('keeps every codec as a fallback, once', () => {
    for (const hw of [none, {...none, h265: true, h264: true}, {av1: true, vp9: true, h264: true, h265: true}]) {
      const order = videoCodecOrder(hw)
      expect(order).toHaveLength(5)
      expect(new Set(order).size).toBe(5)
    }
  })
})

describe('text mode on a large screen', () => {
  const big = {w: 2560, h: 1600, visible: true}

  it('sends up to 1440 lines of text at High, and films stay at 1080', () => {
    const text = videoEncoding({mode: 'detail', preset: 'high', sourceWidth: 2560, sourceHeight: 1600, viewport: big})
    const film = videoEncoding({mode: 'motion', preset: 'high', sourceWidth: 2560, sourceHeight: 1600, viewport: big})
    expect(text.height).toBeGreaterThanOrEqual(1432)
    expect(text.height).toBeLessThanOrEqual(1440)
    expect(film.height).toBeLessThanOrEqual(1080)
    expect(text.maxBitrate).toBeGreaterThan(3_500_000)
  })

  it('keeps 1080 text at the usual cap, and lower presets unchanged', () => {
    const t1080 = videoEncoding({mode: 'detail', preset: 'high', sourceWidth: 1920, sourceHeight: 1080, viewport: big})
    expect(t1080.height).toBe(1080)
    expect(t1080.maxBitrate).toBe(3_500_000)
    const medium = videoEncoding({mode: 'detail', preset: 'medium', sourceWidth: 2560, sourceHeight: 1600, viewport: big})
    expect(medium.height).toBeLessThanOrEqual(720)
  })

  it('captures more of the screen for text than for film', () => {
    expect(captureSize('detail').height).toBeGreaterThan(captureSize('motion').height)
  })
})
