import {cleanName} from './ids'

export const MESSAGE_MAX = 1000
const KEPT = 500

export type ChatMessage = {
  id: string
  from: string
  name: string
  text: string
  ts: number
}

/** Returns a clean message, or null if `x` is not a valid chat message. */
export function validateMessage(x: unknown): ChatMessage | null {
  if (!x || typeof x !== 'object') return null
  const m = x as Record<string, unknown>
  if (typeof m.id !== 'string' || !/^[a-z0-9]{6,24}$/.test(m.id)) return null
  if (typeof m.from !== 'string' || m.from.length === 0 || m.from.length > 128) return null
  if (typeof m.ts !== 'number' || !Number.isFinite(m.ts)) return null
  const name = cleanName(m.name)
  if (!name) return null
  if (typeof m.text !== 'string') return null
  const text = m.text.replace(/\r\n?/g, '\n').trim().slice(0, MESSAGE_MAX)
  if (!text) return null
  return {id: m.id, from: m.from, name, text, ts: m.ts}
}

/**
 * This session's chat. It lives only in memory: nothing is written to disk,
 * and nothing is sent to people who join later. Leaving or reloading the
 * page clears it, like a meeting chat.
 */
export class ChatLog {
  private ids = new Set<string>()
  private order: string[] = []

  /** Records a message; returns false if it was already seen. */
  add(msg: ChatMessage): boolean {
    if (this.ids.has(msg.id)) return false
    this.ids.add(msg.id)
    this.order.push(msg.id)
    if (this.order.length > KEPT) this.ids.delete(this.order.shift()!)
    return true
  }

  get size(): number {
    return this.order.length
  }

  clear(): void {
    this.ids.clear()
    this.order = []
  }
}
