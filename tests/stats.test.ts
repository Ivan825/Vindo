import {describe, expect, it} from 'vitest'
import {formatBitrate, health, readSendStats, readStats} from '../src/lib/stats'

const report = (bytes: number, packets: number, lost: number) => [
  {
    id: 'v',
    type: 'inbound-rtp',
    kind: 'video',
    bytesReceived: bytes,
    packetsReceived: packets,
    packetsLost: lost,
    frameWidth: 1920,
    frameHeight: 1080,
    framesPerSecond: 30,
    jitterBufferDelay: 2,
    jitterBufferEmittedCount: 40,
    codecId: 'c'
  },
  {id: 'a', type: 'inbound-rtp', kind: 'audio', bytesReceived: 1000},
  {id: 'c', type: 'codec', mimeType: 'video/H264'},
  {id: 'p', type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.042, localCandidateId: 'l'},
  {id: 'l', type: 'local-candidate', candidateType: 'host'}
]

describe('readStats', () => {
  it('reports each buffer over the last interval, not since the start', () => {
    const at = (vDelay: number, vCount: number, aDelay: number, aCount: number) => [
      {id: 'v', type: 'inbound-rtp', kind: 'video', jitterBufferDelay: vDelay, jitterBufferEmittedCount: vCount},
      {id: 'a', type: 'inbound-rtp', kind: 'audio', jitterBufferDelay: aDelay, jitterBufferEmittedCount: aCount}
    ]
    const first = readStats(at(3, 30, 48, 48000), null, 0)
    expect(first.stats).toMatchObject({buffer: 100, audioBuffer: 1})
    // The next second: 30 frames waited 20 ms each, sound 40 ms.
    const next = readStats(at(3.6, 60, 48 + 1.92 * 1000 * 0.04 * 25, 96000), first.sample, 1000)
    expect(next.stats.buffer).toBe(20)
    expect(next.stats.audioBuffer).toBe(40)
  })

  it('reads picture, codec, round trip and buffer', () => {
    const {stats} = readStats(report(0, 0, 0), null, 0)
    expect(stats).toMatchObject({width: 1920, height: 1080, fps: 30, rtt: 42, buffer: 50, codec: 'H264', relayed: false})
  })

  it('computes bitrate and loss over the interval', () => {
    const first = readStats(report(0, 0, 0), null, 0)
    const {stats} = readStats(report(500_000, 990, 10), first.sample, 1000)
    expect(stats.bitrate).toBe(4_000_000) // bytes received in the second, in bits
    expect(stats.loss).toBeCloseTo(0.01)
  })

  it('spots a TURN relay', () => {
    const r = report(0, 0, 0)
    ;(r[4] as Record<string, unknown>).candidateType = 'relay'
    expect(readStats(r, null, 0).stats.relayed).toBe(true)
  })
})

describe('health', () => {
  it('rates connections', () => {
    expect(health({loss: 0, rtt: 30, fps: 30})).toBe('good')
    expect(health({loss: 0.02, rtt: 30, fps: 30})).toBe('fair')
    expect(health({loss: 0.1, rtt: 30, fps: 30})).toBe('poor')
    expect(health({loss: 0, rtt: 600, fps: 30})).toBe('poor')
  })
})

describe('formatBitrate', () => {
  it('formats', () => {
    expect(formatBitrate(4_200_000)).toBe('4.2 Mb/s')
    expect(formatBitrate(96_000)).toBe('96 kb/s')
  })
})

describe('readSendStats', () => {
  const report = (video: number, audio: number, active = true) => [
    {id: 'v', type: 'outbound-rtp', kind: 'video', bytesSent: video, frameWidth: 1280, frameHeight: 720, framesPerSecond: 30, active, codecId: 'c'},
    {id: 'a', type: 'outbound-rtp', kind: 'audio', bytesSent: audio},
    {id: 'r', type: 'remote-inbound-rtp', kind: 'video', fractionLost: 0.02},
    {id: 's', type: 'media-source', kind: 'video', framesPerSecond: 60},
    {id: 'c', type: 'codec', mimeType: 'video/H265'},
    {id: 'p', type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.03, localCandidateId: 'l'},
    {id: 'l', type: 'local-candidate', candidateType: 'relay'}
  ]

  it('reads what a viewer is sent, with the rate since the last reading', () => {
    const first = readSendStats(report(1000, 1000), null, 0)
    expect(first.stats).toEqual({
      width: 1280, height: 720, fps: 30, bitrate: null, loss: 0.02, rtt: 30, relayed: true, codec: 'H265', picture: true, captureFps: 60
    })
    const next = readSendStats(report(226_000, 26_000), first.sample, 1000)
    expect(next.stats.bitrate).toBe(2_000_000)
  })

  it('says when only sound is being sent', () => {
    expect(readSendStats(report(0, 0, false), null, 0).stats.picture).toBe(false)
  })
})
