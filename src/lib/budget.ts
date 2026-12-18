// One upload budget for all of a sharer's viewers.
//
// Every viewer has its own connection, and each connection runs its own
// congestion control. Nothing in the browser coordinates them, so on a
// home upload they all push until the modem's queue is full: measured with
// e2e/bench.mjs (`home-tight`: three viewers sharing a 3 Mb/s upload with a
// 300 ms queue), round trips went from ~40 ms to ~330 ms, 5-7% of packets
// were dropped at the full queue, and the picture froze 13 times in 30 s.
//
// The giveaway of a shared bottleneck is that the round trip rises on most
// connections at once. When that happens, the total is cut to a little
// under what is being sent now, which drains the queue; while every round
// trip is near its best, the total grows again by a few percent a second.
// Loss alone is not a signal: on a lossy Wi-Fi each viewer loses packets
// independently, and each connection's own control handles that.

export type LinkSample = {
  id: string
  /** Video bits per second sent to this viewer over the last interval. */
  sendRate: number
  /** Latest round-trip time to this viewer, ms, if known. */
  rtt: number | null
  /** The most this viewer should get (its own picture size and codec), bps. */
  cap: number
}

export type BudgetState = {
  /** Total video bitrate for all viewers, bps; null when not limiting. */
  total: number | null
  /** No new cut before this time, ms: a cut needs a moment to drain the queue. */
  holdUntil: number
  /** Lowest round trip seen per viewer, ms, drifting up slowly. */
  minRtt: Record<string, number>
}

export const initialBudget = (): BudgetState => ({total: null, holdUntil: 0, minRtt: {}})

/** Round trip this far above a link's best means a queue is building, ms. */
const QUEUED = 100
/** Below this, the path is clear, ms. */
const CLEAR = 40
/** A cut leaves this share of what was being sent. */
const CUT = 0.85
/** Growth per update (once a second) while every path is clear. */
const GROW = 1.06
const GROW_MIN = 100_000
const HOLD_MS = 2000
/** Never cut the whole upload below this, bps. */
const FLOOR = 600_000
/** The best round trip creeps up this much per update, so a changed route is learned, ms. */
const DRIFT = 1

export function nextBudget(prev: BudgetState, links: LinkSample[], now: number): BudgetState {
  const minRtt: Record<string, number> = {}
  for (const l of links) {
    if (l.rtt === null) {
      if (prev.minRtt[l.id] !== undefined) minRtt[l.id] = prev.minRtt[l.id]
      continue
    }
    const old = prev.minRtt[l.id]
    minRtt[l.id] = old === undefined ? l.rtt : Math.min(l.rtt, old + DRIFT)
  }
  const active = links.filter(l => l.sendRate > 0 && l.rtt !== null)
  // A single viewer has the upload to itself; its own control is enough.
  if (active.length < 2) return {total: null, holdUntil: prev.holdUntil, minRtt}

  const excess = active.map(l => (l.rtt as number) - minRtt[l.id])
  const queued = excess.filter(e => e > QUEUED).length
  const sent = active.reduce((a, l) => a + l.sendRate, 0)
  const capSum = links.reduce((a, l) => a + l.cap, 0)

  if (queued * 2 > active.length && queued >= 2) {
    if (now < prev.holdUntil) return {...prev, minRtt}
    const base = prev.total === null ? sent : Math.min(prev.total, sent)
    return {total: Math.max(FLOOR, Math.round(base * CUT)), holdUntil: now + HOLD_MS, minRtt}
  }
  if (prev.total !== null && excess.every(e => e < CLEAR)) {
    const total = Math.round(Math.max(prev.total * GROW, prev.total + GROW_MIN))
    return {total: total >= capSum ? null : total, holdUntil: prev.holdUntil, minRtt}
  }
  return {...prev, minRtt}
}

/**
 * Each viewer's share of the total, in proportion to what its picture
 * needs, never above its own cap; what a capped viewer cannot use goes to
 * the others.
 */
export function shares(total: number | null, links: Pick<LinkSample, 'id' | 'cap'>[]): Record<string, number> {
  const out: Record<string, number> = {}
  if (total === null) {
    for (const l of links) out[l.id] = l.cap
    return out
  }
  let left = total
  let open = links.filter(l => l.cap > 0)
  for (const l of links) if (l.cap <= 0) out[l.id] = 0
  while (open.length) {
    const sum = open.reduce((a, l) => a + l.cap, 0)
    const capped = open.filter(l => (left * l.cap) / sum >= l.cap)
    if (!capped.length) {
      for (const l of open) out[l.id] = Math.round((left * l.cap) / sum)
      break
    }
    for (const l of capped) {
      out[l.id] = l.cap
      left -= l.cap
    }
    open = open.filter(l => !capped.includes(l))
  }
  return out
}
