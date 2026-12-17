import {describe, expect, it} from 'vitest'
import {ChatLog, MESSAGE_MAX, validateMessage} from '../src/lib/chat'

const msg = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  from: 'peer1',
  name: 'Ada',
  text: 'hello',
  ts: 1000,
  ...extra
})

describe('validateMessage', () => {
  it('accepts a well-formed message', () => {
    expect(validateMessage(msg('abc123'))).toEqual(msg('abc123'))
  })

  it('cleans the name and text', () => {
    const m = validateMessage(msg('abc123', {name: '  Ada\u0000  ', text: '  hi\r\nthere  '}))
    expect(m?.name).toBe('Ada')
    expect(m?.text).toBe('hi\nthere')
  })

  it('caps long text', () => {
    const m = validateMessage(msg('abc123', {text: 'x'.repeat(MESSAGE_MAX + 50)}))
    expect(m?.text).toHaveLength(MESSAGE_MAX)
  })

  it('rejects malformed input', () => {
    expect(validateMessage(null)).toBeNull()
    expect(validateMessage('hi')).toBeNull()
    expect(validateMessage(msg('BAD ID'))).toBeNull()
    expect(validateMessage(msg('abc123', {text: '   '}))).toBeNull()
    expect(validateMessage(msg('abc123', {name: ''}))).toBeNull()
    expect(validateMessage(msg('abc123', {ts: Number.NaN}))).toBeNull()
    expect(validateMessage(msg('abc123', {from: ''}))).toBeNull()
  })
})

describe('ChatLog', () => {
  it('drops duplicates', () => {
    const log = new ChatLog()
    expect(log.add(msg('aaaaaa'))).toBe(true)
    expect(log.add(msg('aaaaaa'))).toBe(false)
    expect(log.size).toBe(1)
  })

  it('forgets everything on clear, as when leaving the room', () => {
    const log = new ChatLog()
    log.add(msg('aaaaaa'))
    log.clear()
    expect(log.size).toBe(0)
    expect(log.add(msg('aaaaaa'))).toBe(true)
  })

  it('keeps memory bounded', () => {
    const log = new ChatLog()
    for (let i = 0; i < 700; i++) log.add(msg(`m${String(i).padStart(6, '0')}`))
    expect(log.size).toBe(500)
  })
})
