import {describe, expect, it} from 'vitest'
import {isSignal} from '../src/net/protocol'

describe('isSignal', () => {
  it('accepts every message type the two sides exchange', () => {
    expect(isSignal({t: 'req', sid: 's'})).toBe(true)
    expect(isSignal({t: 'bye', sid: 's'})).toBe(true)
    expect(isSignal({t: 'restart', sid: 's'})).toBe(true)
    expect(isSignal({t: 'offer', sid: 's', sdp: 'v=0'})).toBe(true)
    expect(isSignal({t: 'view', sid: 's', w: 1280, h: 720, visible: true})).toBe(true)
    expect(isSignal({t: 'ice', sid: 's', c: {candidate: 'candidate:1'}})).toBe(true)
  })

  it('rejects malformed or unknown messages', () => {
    expect(isSignal(null)).toBe(false)
    expect(isSignal({t: 'restart'})).toBe(false)
    expect(isSignal({t: 'reboot', sid: 's'})).toBe(false)
    expect(isSignal({t: 'view', sid: 's', w: -1, h: 720, visible: true})).toBe(false)
    expect(isSignal({t: 'offer', sid: 's', sdp: 'x'.repeat(100_001)})).toBe(false)
  })
})
