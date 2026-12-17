import {describe, expect, it} from 'vitest'
import {audioBitrate, videoCodecOrder, videoEncoding} from '../src/lib/quality'

describe('videoEncoding', () => {
  it('scales a 1080p capture down to the preset height', () => {
    expect(videoEncoding('motion', 'high', 1080).scaleResolutionDownBy).toBe(1)
    expect(videoEncoding('motion', 'medium', 1080).scaleResolutionDownBy).toBe(1.5)
    expect(videoEncoding('motion', 'low', 1080).scaleResolutionDownBy).toBe(2.25)
  })

  it('never scales up a small source', () => {
    expect(videoEncoding('detail', 'high', 600).scaleResolutionDownBy).toBe(1)
  })

  it('films keep frame rate, text keeps sharpness', () => {
    expect(videoEncoding('motion', 'high', 1080).degradationPreference).toBe('maintain-framerate')
    expect(videoEncoding('detail', 'high', 1080).degradationPreference).toBe('maintain-resolution')
  })

  it('lower presets cap the bitrate lower', () => {
    const rates = (['high', 'medium', 'low'] as const).map(p => videoEncoding('motion', p, 1080).maxBitrate)
    expect(rates[0]).toBeGreaterThan(rates[1])
    expect(rates[1]).toBeGreaterThan(rates[2])
    expect(audioBitrate('high')).toBeGreaterThan(audioBitrate('low'))
  })
})

describe('videoCodecOrder', () => {
  it('leads with H.264 for motion and VP9 for detail', () => {
    expect(videoCodecOrder('motion')[0]).toBe('video/H264')
    expect(videoCodecOrder('detail')[0]).toBe('video/VP9')
  })
})
