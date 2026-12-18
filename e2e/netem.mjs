// A small network emulator for the benchmark: UDP proxies that add delay,
// jitter, bursty loss and a capacity-limited queue, the things that make a
// real home connection hard for live video.
//
// Each proxy stands between one viewer and the sharer. The bench rewrites
// ICE candidates so the two browsers can only reach each other through it.
// Traffic from the sharer to every viewer also passes one shared "uplink"
// bucket, like a home upload that all the copies of the stream compete for.

import dgram from 'node:dgram'

/**
 * @typedef {object} Link
 * @property {number} [delay]      one-way base delay, ms
 * @property {number} [jitter]     standard deviation of extra delay, ms
 * @property {number} [loss]       average packet loss, 0..1
 * @property {number} [burst]      average length of a loss burst, packets
 * @property {number} [rate]       capacity, bits per second (0 = unlimited)
 * @property {number} [queue]      queue limit, ms of data at `rate` (drop-tail)
 */

/** A capacity-limited FIFO with drop-tail, shared by everyone who uses it. */
export class Bottleneck {
  constructor(rate, queueMs = 300) {
    this.rate = rate
    this.queueMs = queueMs
    this.busyUntil = 0
    this.dropped = 0
    this.sent = 0
  }

  /** Returns when the packet leaves the bottleneck, or -1 if it is dropped. */
  admit(bytes, now) {
    if (!this.rate) return now
    const start = Math.max(now, this.busyUntil)
    if (start - now > this.queueMs) {
      this.dropped++
      return -1
    }
    this.busyUntil = start + ((bytes + 28) * 8 * 1000) / this.rate
    this.sent++
    return this.busyUntil
  }
}

/** One direction of a link: loss, then capacity, then delay with jitter. */
class Pipe {
  constructor(link, shared) {
    this.link = link
    this.own = link.rate ? new Bottleneck(link.rate, link.queue ?? 300) : null
    this.shared = shared ?? null
    this.bad = false
    this.lastOut = 0
  }

  lose() {
    const {loss = 0, burst = 1} = this.link
    if (!loss) return false
    // Gilbert model: from good, enter a burst with p; leave it with 1/burst.
    const leave = 1 / Math.max(1, burst)
    const enter = (loss * leave) / Math.max(1e-6, 1 - loss)
    this.bad = this.bad ? Math.random() >= leave : Math.random() < enter
    return this.bad
  }

  /** Schedules `deliver` for one packet, or drops it. */
  push(bytes, deliver) {
    if (this.lose()) return
    const now = performance.now()
    let t = now
    if (this.shared) {
      t = this.shared.admit(bytes, t)
      if (t < 0) return
    }
    if (this.own) {
      const t2 = this.own.admit(bytes, now)
      if (t2 < 0) return
      t = Math.max(t, t2)
    }
    const {delay = 0, jitter = 0} = this.link
    const extra = jitter ? Math.abs(gauss()) * jitter : 0
    // Jitter delays packets but does not reorder them, as on a real queue.
    t = Math.max(t + delay + extra, this.lastOut)
    this.lastOut = t
    setTimeout(deliver, Math.max(0, t - now))
  }
}

function gauss() {
  let u = 0
  let v = 0
  while (!u) u = Math.random()
  while (!v) v = Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/**
 * A UDP relay towards one target. Whoever sends to `port` first is the
 * client; its packets go to the target through `up`, replies come back
 * through `down`.
 */
export async function relay(targetHost, targetPort, down, up, shared) {
  const front = dgram.createSocket('udp4')
  const back = dgram.createSocket('udp4')
  const downPipe = new Pipe(down, shared)
  const upPipe = new Pipe(up)
  let client = null
  // A dead relay silently drops everything, like a network that is gone.
  let dead = false
  front.on('message', (msg, rinfo) => {
    if (dead) return
    client = rinfo
    upPipe.push(msg.length, () => back.send(msg, targetPort, targetHost))
  })
  back.on('message', msg => {
    if (!client || dead) return
    const c = client
    downPipe.push(msg.length, () => front.send(msg, c.port, c.address))
  })
  await new Promise(r => front.bind(0, '0.0.0.0', r))
  await new Promise(r => back.bind(0, '0.0.0.0', r))
  return {
    port: front.address().port,
    kill() {
      dead = true
    },
    close() {
      front.close()
      back.close()
    }
  }
}

/**
 * Network profiles. `down` is the sharer-to-viewer direction (the video),
 * `up` the way back (receipts, retransmission requests), `uplink` the
 * sharer's whole upload shared by every viewer.
 */
export const PROFILES = {
  good: {down: {delay: 5}, up: {delay: 5}},
  wifi: {down: {delay: 12, jitter: 10, loss: 0.01, burst: 2}, up: {delay: 12, jitter: 10, loss: 0.01}},
  lossy: {down: {delay: 30, jitter: 8, loss: 0.05, burst: 2}, up: {delay: 30, jitter: 8, loss: 0.02}},
  slow: {down: {delay: 25, jitter: 5, rate: 2_500_000, queue: 400}, up: {delay: 25}},
  home: {down: {delay: 20, jitter: 6, loss: 0.005}, up: {delay: 20}, uplink: {rate: 6_000_000, queue: 300}},
  // A weak home upload that cannot carry every viewer at full quality.
  'home-tight': {down: {delay: 20, jitter: 6, loss: 0.005}, up: {delay: 20}, uplink: {rate: 3_000_000, queue: 300}},
  bad: {down: {delay: 60, jitter: 20, loss: 0.03, burst: 3, rate: 1_500_000, queue: 300}, up: {delay: 60, jitter: 20, loss: 0.02}}
}
