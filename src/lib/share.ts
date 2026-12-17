// Who is sharing. Only one person shares at a time; whoever starts last
// takes over. "Last" is decided with a Lamport counter rather than clocks,
// so a peer whose clock is wrong cannot win or lose unfairly.

export type ShareClaim = {
  peerId: string
  sid: string
  seq: number
}

/** True if claim `a` should replace claim `b`. */
export function supersedes(a: ShareClaim, b: ShareClaim | null): boolean {
  if (!b) return true
  if (a.seq !== b.seq) return a.seq > b.seq
  return a.peerId > b.peerId
}

export function isClaim(x: unknown): x is ShareClaim {
  if (!x || typeof x !== 'object') return false
  const c = x as Record<string, unknown>
  return (
    typeof c.peerId === 'string' &&
    typeof c.sid === 'string' &&
    c.sid.length > 0 &&
    c.sid.length <= 32 &&
    typeof c.seq === 'number' &&
    Number.isSafeInteger(c.seq) &&
    c.seq >= 0
  )
}

export class ShareState {
  current: ShareClaim | null = null
  private maxSeq = 0

  /** Sequence number for a new claim, higher than any seen so far. */
  nextSeq(): number {
    return ++this.maxSeq
  }

  /**
   * Records a claim seen from the room. Returns true if it is now the
   * active share.
   */
  observe(claim: ShareClaim): boolean {
    this.maxSeq = Math.max(this.maxSeq, claim.seq)
    if (this.current && this.current.sid === claim.sid) return true
    if (!supersedes(claim, this.current)) return false
    this.current = claim
    return true
  }

  /** Clears the active share if it is the given one. Returns true if cleared. */
  end(sid: string): boolean {
    if (this.current?.sid !== sid) return false
    this.current = null
    return true
  }

  /** Clears the active share if it belongs to a peer who left. */
  peerLeft(peerId: string): boolean {
    if (this.current?.peerId !== peerId) return false
    this.current = null
    return true
  }
}
