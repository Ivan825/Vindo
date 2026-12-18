import {describe, expect, it} from 'vitest'
import {LOSS_BUFFER_MAX, nextLossBuffer, type LossBuffer} from '../src/lib/lossbuf'

const clean = {freezes: 0, nacks: 0, loss: 0, rtt: 80}
const empty: LossBuffer = {ms: 0, lastLoss: null}

describe('nextLossBuffer', () => {
  it('stays at zero on a clean link', () => {
    let b = empty
    for (let t = 0; t < 30; t++) b = nextLossBuffer(b, {...clean, now: t * 1000})
    expect(b.ms).toBe(0)
  })

  it('ignores light loss that does not freeze the picture', () => {
    expect(nextLossBuffer(empty, {...clean, loss: 0.01, now: 0}).ms).toBe(0)
  })

  it('ignores a single bad second on an otherwise clean link', () => {
    let b = empty
    for (let t = 0; t < 5; t++) b = nextLossBuffer(b, {...clean, loss: 0.008, now: t * 1000})
    b = nextLossBuffer(b, {...clean, loss: 0.04, now: 5000})
    expect(b.ms).toBe(0)
  })

  it('ignores freezes without loss: a still screen sends few frames', () => {
    expect(nextLossBuffer(empty, {...clean, freezes: 2, now: 0}).ms).toBe(0)
  })

  it('starts on a freeze even when loss looks light', () => {
    expect(nextLossBuffer(empty, {freezes: 1, nacks: 4, loss: 0.005, rtt: 40, now: 0}).ms).toBe(120)
  })

  it('grows to a round trip plus margin when packets are lost', () => {
    expect(nextLossBuffer(empty, {freezes: 0, nacks: 20, loss: 0.03, rtt: 80, now: 0}).ms).toBe(160)
    expect(nextLossBuffer(empty, {freezes: 0, nacks: 20, loss: 0.03, rtt: 200, now: 0}).ms).toBe(280)
  })

  it('is capped, and assumes a typical round trip when it is unknown', () => {
    expect(nextLossBuffer(empty, {freezes: 2, nacks: 20, loss: 0.1, rtt: 900, now: 0}).ms).toBe(LOSS_BUFFER_MAX)
    expect(nextLossBuffer(empty, {freezes: 0, nacks: 20, loss: 0.05, rtt: null, now: 0}).ms).toBe(230)
  })

  it('does not shrink while loss continues, even if the round trip drops', () => {
    let b = nextLossBuffer(empty, {freezes: 0, nacks: 20, loss: 0.03, rtt: 200, now: 0})
    b = nextLossBuffer(b, {freezes: 0, nacks: 20, loss: 0.03, rtt: 40, now: 1000})
    expect(b.ms).toBe(280)
  })

  it('drains gradually once the link has been clean for a while', () => {
    let b = nextLossBuffer(empty, {freezes: 0, nacks: 20, loss: 0.03, rtt: 120, now: 0})
    expect(b.ms).toBe(200)
    const seen: number[] = []
    for (let t = 1; t < 40; t++) {
      b = nextLossBuffer(b, {...clean, now: t * 1000})
      seen.push(b.ms)
    }
    // Held for at least 8 s after the loss, then a steady 25 ms a second.
    expect(seen.slice(0, 8).every(ms => ms === 200)).toBe(true)
    for (let i = 1; i < seen.length; i++) expect(seen[i - 1] - seen[i]).toBeGreaterThanOrEqual(0)
    for (let i = 1; i < seen.length; i++) expect(seen[i - 1] - seen[i]).toBeLessThanOrEqual(25)
    expect(b.ms).toBe(0)
  })

  it('a new burst of loss during draining stops the drain', () => {
    let b: LossBuffer = {ms: 120, lastLoss: 0}
    b = nextLossBuffer(b, {...clean, now: 10_000})
    expect(b.ms).toBe(95)
    b = nextLossBuffer(b, {freezes: 1, nacks: 3, loss: 0, rtt: 60, now: 11_000})
    expect(b.ms).toBe(140)
    b = nextLossBuffer(b, {...clean, now: 12_000})
    expect(b.ms).toBe(140)
  })
})
