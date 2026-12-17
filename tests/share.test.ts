import {describe, expect, it} from 'vitest'
import {isClaim, ShareState, supersedes} from '../src/lib/share'

describe('supersedes', () => {
  it('prefers the higher sequence number', () => {
    expect(supersedes({peerId: 'a', sid: 'x', seq: 2}, {peerId: 'z', sid: 'y', seq: 1})).toBe(true)
    expect(supersedes({peerId: 'z', sid: 'x', seq: 1}, {peerId: 'a', sid: 'y', seq: 2})).toBe(false)
  })

  it('breaks ties by peer id so every peer agrees', () => {
    const a = {peerId: 'a', sid: 'x', seq: 3}
    const b = {peerId: 'b', sid: 'y', seq: 3}
    expect(supersedes(b, a)).toBe(true)
    expect(supersedes(a, b)).toBe(false)
  })
})

describe('ShareState', () => {
  it('a new share always beats every share seen before it', () => {
    const s = new ShareState()
    s.observe({peerId: 'zzz', sid: 'one', seq: 7})
    const mine = {peerId: 'aaa', sid: 'two', seq: s.nextSeq()}
    expect(mine.seq).toBe(8)
    expect(s.observe(mine)).toBe(true)
    expect(s.current?.sid).toBe('two')
  })

  it('ignores an older claim that arrives late', () => {
    const s = new ShareState()
    s.observe({peerId: 'a', sid: 'new', seq: 5})
    expect(s.observe({peerId: 'b', sid: 'old', seq: 4})).toBe(false)
    expect(s.current?.sid).toBe('new')
  })

  it('two people starting at once end with the same winner everywhere', () => {
    const claims = [
      {peerId: 'p1', sid: 's1', seq: 1},
      {peerId: 'p2', sid: 's2', seq: 1}
    ]
    const x = new ShareState()
    const y = new ShareState()
    claims.forEach(c => x.observe(c))
    ;[...claims].reverse().forEach(c => y.observe(c))
    expect(x.current?.sid).toBe('s2')
    expect(y.current?.sid).toBe('s2')
  })

  it('ends a share only by its own id, or when its owner leaves', () => {
    const s = new ShareState()
    s.observe({peerId: 'a', sid: 'one', seq: 1})
    expect(s.end('other')).toBe(false)
    expect(s.peerLeft('b')).toBe(false)
    expect(s.peerLeft('a')).toBe(true)
    expect(s.current).toBeNull()
  })
})

describe('isClaim', () => {
  it('validates shape', () => {
    expect(isClaim({peerId: 'a', sid: 'x', seq: 1})).toBe(true)
    expect(isClaim({peerId: 'a', sid: '', seq: 1})).toBe(false)
    expect(isClaim({peerId: 'a', sid: 'x', seq: -1})).toBe(false)
    expect(isClaim({peerId: 'a', sid: 'x', seq: 1.5})).toBe(false)
    expect(isClaim(null)).toBe(false)
  })
})
