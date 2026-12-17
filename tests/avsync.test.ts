import {describe, expect, it} from 'vitest'
import {AUDIO_HOLD_MAX, nextHold, VIDEO_HOLD_MAX, type SyncHold} from '../src/lib/avsync'

const zero: SyncHold = {video: 0, audio: 0}
const strip = (h: SyncHold) => ({video: h.video, audio: h.audio})

/** Runs the controller against a simple model of the two jitter buffers. */
function settle(natural: {video: number; audio: number}, outputLatency: number, steps = 30): SyncHold {
  let hold = zero
  for (let i = 0; i < steps; i++) {
    // A target is a minimum: the buffer is the larger of the two.
    hold = nextHold(hold, {
      videoBuffer: Math.max(natural.video, hold.video),
      audioBuffer: Math.max(natural.audio, hold.audio),
      outputLatency
    })
  }
  return hold
}

describe('nextHold', () => {
  it('leaves streams that are already in step alone', () => {
    expect(strip(nextHold(zero, {videoBuffer: 60, audioBuffer: 50, outputLatency: 15}))).toEqual(zero)
  })

  it('does not hold anything for sound slightly after its picture', () => {
    // Clean link, built-in speakers: the usual case. Nothing should wait.
    expect(strip(nextHold(zero, {videoBuffer: 9, audioBuffer: 40, outputLatency: 16}))).toEqual(zero)
  })

  it('holds the picture back for Bluetooth headphones', () => {
    const hold = settle({video: 20, audio: 50}, 190)
    expect(hold.audio).toBe(0)
    const late = 50 + 190 - Math.max(20, hold.video)
    expect(late).toBeLessThanOrEqual(60)
    expect(late).toBeGreaterThanOrEqual(0)
  })

  it('holds sound back only a little when the picture is late', () => {
    const hold = settle({video: 600, audio: 40}, 10)
    expect(hold.video).toBe(0)
    expect(hold.audio).toBe(AUDIO_HOLD_MAX)
  })

  it('never holds the picture back beyond its limit', () => {
    expect(settle({video: 10, audio: 60}, 2000).video).toBe(VIDEO_HOLD_MAX)
  })

  it('waits for a mismatch to last, then moves gradually', () => {
    const input = {videoBuffer: 10, audioBuffer: 40, outputLatency: 200}
    let h = nextHold(zero, input)
    for (let i = 0; i < 3; i++) h = nextHold(h, input)
    expect(h.video).toBe(0)
    h = nextHold(h, input)
    expect(h.video).toBeGreaterThan(0)
    expect(h.video).toBeLessThanOrEqual(60)
  })

  it('ignores a passing spike in the sound buffer', () => {
    let h = zero
    for (const audioBuffer of [40, 115, 117, 115, 80, 50, 40, 40]) h = nextHold(h, {videoBuffer: 9, audioBuffer, outputLatency: 16})
    expect(h.video).toBe(0)
  })

  it('lets go of a hold once it is no longer needed', () => {
    // Headphones unplugged: the picture was held 200 ms for them.
    let h: SyncHold = {video: 200, audio: 0}
    for (let i = 0; i < 10; i++) h = nextHold(h, {videoBuffer: Math.max(9, h.video), audioBuffer: 40, outputLatency: 16})
    expect(h.video).toBeLessThanOrEqual(40)
  })

  it('releases one hold before adding the other', () => {
    const next = nextHold({video: 0, audio: 80}, {videoBuffer: 20, audioBuffer: 90, outputLatency: 150})
    expect(next.audio).toBeLessThan(80)
    expect(next.video).toBe(0)
  })
})
