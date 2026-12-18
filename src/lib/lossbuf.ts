// A video buffer that grows only while packets are being lost.
//
// A lost video packet is recovered by asking the sharer to send it again,
// which takes one network round trip. If the frame is due on screen before
// the copy arrives, the picture freezes until the next complete frame,
// often a full keyframe later. Chrome's own jitter buffer adapts to jitter
// but not reliably to that round trip.
//
// Measured with e2e/bench.mjs (3 viewers, Chrome 159, a sharer laptop in
// Low Power Mode), freezes per 30 s with a fixed extra video buffer:
//   5% loss, ~80 ms round trip:   none 11, +150 ms 3
//   3% loss, ~200 ms round trip:  none 9,  +150 ms 9, +300 ms 3
// So the buffer that helps is about one round trip plus a margin, and only
// when there is loss to recover from. With one viewer and the hardware
// encoder (3 runs each, medians), it cut frozen time from 822 to 205 ms per
// 30 s at 5% loss and from 1327 to 797 ms on the bad profile, for 60-80 ms
// more delay while it lasts. On a clean link, or a Wi-Fi that loses a
// packet now and then but recovers in time, it would cost delay for
// nothing: it starts only when the picture actually freezes or loss is
// heavy, and drains away once the link is clean again.

export type LossBuffer = {
  /** Extra video buffer to ask for now, ms. */
  ms: number
  /** Time of the last update that saw loss, ms (performance.now()). */
  lastLoss: number | null
  /** Loss averaged over the last few seconds, 0 to 1. */
  avgLoss?: number
}

export type LossInput = {
  /** Times the picture froze over the last interval. */
  freezes: number
  /** Video packets the viewer asked to have resent over the last interval. */
  nacks: number
  /** Fraction of video packets lost over the last interval, 0 to 1. */
  loss: number
  /** Round-trip time to the sharer, ms, if known. */
  rtt: number | null
  now: number
}

/** Margin on top of the round trip: the resend request waits a little, and the frame needs decoding. */
const MARGIN = 80
/** Never more than this, ms: beyond it the delay itself spoils the experience. */
export const LOSS_BUFFER_MAX = 350
/** A link counts as clean after this long without loss, ms. */
const CLEAN_AFTER = 8000
/** How fast the buffer drains once clean, ms per update (once a second). */
const DRAIN = 25
/**
 * Loss this heavy, kept up for several seconds, will freeze the picture
 * sooner or later. A single bad second does not count: Wi-Fi loses a burst
 * now and then and recovers it in time (bench `wifi`: 0 freezes either way,
 * but 50 ms more delay when a one-second burst was allowed to trigger it).
 */
const HEAVY_LOSS = 0.02
/** Weight of the newest second in the loss average (~3 s memory). */
const AVG = 0.3

export function nextLossBuffer(prev: LossBuffer, i: LossInput): LossBuffer {
  // A freeze counts only alongside loss: a still screen sends almost no
  // frames, and the browser counts those gaps as freezes too.
  const avgLoss = (prev.avgLoss ?? i.loss) * (1 - AVG) + i.loss * AVG
  const lossy = avgLoss >= HEAVY_LOSS || (i.freezes > 0 && (i.nacks > 0 || i.loss > 0))
  if (lossy) {
    const want = Math.min(LOSS_BUFFER_MAX, Math.round((i.rtt ?? 150) + MARGIN))
    // Grow at once (Chrome then eases the delay in), never shrink while
    // loss continues: a buffer that keeps changing size is its own stutter.
    return {ms: Math.max(prev.ms, want), lastLoss: i.now, avgLoss}
  }
  if (prev.ms > 0 && (prev.lastLoss === null || i.now - prev.lastLoss >= CLEAN_AFTER))
    return {ms: Math.max(0, prev.ms - DRAIN), lastLoss: prev.lastLoss, avgLoss}
  return {...prev, avgLoss}
}
