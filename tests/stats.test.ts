import {describe, expect, it} from 'vitest'
import {formatBitrate, health, readStats} from '../src/lib/stats'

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
