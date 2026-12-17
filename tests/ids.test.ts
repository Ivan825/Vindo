import {describe, expect, it} from 'vitest'
import {cleanName, newRoomId, parseRoomId} from '../src/lib/ids'

describe('newRoomId', () => {
  it('makes three groups of four unambiguous characters', () => {
    for (let i = 0; i < 200; i++) {
      const id = newRoomId()
      expect(id).toMatch(/^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/)
      expect(parseRoomId(id)).toBe(id)
    }
  })

  it('does not repeat', () => {
    const seen = new Set(Array.from({length: 2000}, () => newRoomId()))
    expect(seen.size).toBe(2000)
  })

  it('discards biased bytes instead of folding them', () => {
    // 248 and above would skew the alphabet; they must be skipped.
    let calls = 0
    const id = newRoomId(n => {
      calls++
      return calls === 1 ? new Uint8Array(n).fill(255) : new Uint8Array(n).fill(0)
    })
    expect(id).toBe('aaaa-aaaa-aaaa')
    expect(calls).toBe(2)
  })
})

describe('parseRoomId', () => {
  it('accepts codes, hashes and full links', () => {
    expect(parseRoomId('k7mq-x2pd-a9tf')).toBe('k7mq-x2pd-a9tf')
    expect(parseRoomId('#k7mq-x2pd-a9tf')).toBe('k7mq-x2pd-a9tf')
    expect(parseRoomId('  https://vindo.example/#K7MQ-X2PD-A9TF  ')).toBe('k7mq-x2pd-a9tf')
    expect(parseRoomId('movie-night')).toBe('movie-night')
  })

  it('rejects junk', () => {
    expect(parseRoomId('')).toBeNull()
    expect(parseRoomId('ab')).toBeNull()
    expect(parseRoomId('has space')).toBeNull()
    expect(parseRoomId('-leading')).toBeNull()
    expect(parseRoomId('<script>')).toBeNull()
    expect(parseRoomId('%E0%A4%A')).toBeNull()
    expect(parseRoomId('a'.repeat(65))).toBeNull()
  })
})

describe('cleanName', () => {
  it('trims, collapses spaces and strips control characters', () => {
    expect(cleanName('  Ada \n  Lovelace ')).toBe('Ada Lovelace')
    expect(cleanName('a\u0000b‮c')).toBe('abc')
  })

  it('caps length by characters, not UTF-16 units', () => {
    const name = cleanName('😀'.repeat(40))
    expect(Array.from(name)).toHaveLength(32)
  })

  it('returns empty for non-strings', () => {
    expect(cleanName(42)).toBe('')
    expect(cleanName(null)).toBe('')
  })
})
