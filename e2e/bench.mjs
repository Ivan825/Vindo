// Latency and smoothness benchmark under bad networks, in real Chrome.
//
// One sharer, several viewers, real public relays for the handshake. Every
// media packet between sharer and viewer goes through a UDP proxy
// (e2e/netem.mjs) that adds delay, jitter, bursty loss and capacity limits:
// the page's ICE candidates are rewritten so there is no other way through.
// The fake screen carries the sender's clock
// as black/white blocks, and viewers read it back from the decoded picture,
// so "delay" below is true glass-to-glass time.
//
//   npm run build && node e2e/bench.mjs                 (every profile)
//   NET=lossy VIEWERS=3 BENCH_SECONDS=40 node e2e/bench.mjs   (one profile)
//   MOVE=10 NET=good node e2e/bench.mjs   (every network path silently dies
//     10 s in, as when a laptop moves to another network; prints how long
//     until the first viewer's picture is live again)
//
// Prints, per profile: first picture time; glass-to-glass p50/p95 for the
// first and last third of the run (so creeping delay shows up); video
// freezes; audio concealment (the share of sound that had to be invented
// because packets were missing); audio buffer; resolution, fps, bitrate.

import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {serve} from './serve.mjs'
import {Bottleneck, PROFILES, relay} from './netem.mjs'

const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined)
const PORT = 4182
const SECONDS = Number(process.env.BENCH_SECONDS || 30)
const VIEWERS = Number(process.env.VIEWERS || 2)

// TEXT=static or TEXT=scroll: the fake screen is a page of text instead
// (shared in Vindo's text mode), and viewers score how sharp it arrives.
const TEXT = process.env.TEXT || ''

const FAKE_DISPLAY = text => {
  const BLOCKS = 24
  const SIZE = 40
  // A page of small text, the same on every machine for a given stamp, so
  // a viewer can draw exactly what was sent and compare.
  window.__drawText = (g, stamp) => {
    const scroll = text === 'scroll' ? (Math.floor(stamp / 33) * 2) % 1200 : 0
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, 1920, 1080)
    g.fillStyle = '#111111'
    g.font = '15px Helvetica, Arial, sans-serif'
    for (let i = 0; i < 100; i++) {
      const y = 120 + i * 22 - scroll
      if (y < 100 || y > 1070) continue
      g.fillText(`${String(i).padStart(3, '0')}  const frame = encode(capture(screen), {codec: 'H265', bitrate: ${(i * 7919) % 9000} }) // line ${i * 31}`, 40, y)
      g.fillText(`return pixels.map(p => (p.r * 0.299 + p.g * 0.587 + p.b * 0.114) | 0) /* ${(i * 104729) % 100000} */`, 1000, y)
    }
  }
  navigator.mediaDevices.getDisplayMedia = async () => {
    const c = document.createElement('canvas')
    c.width = 1920
    c.height = 1080
    const g = c.getContext('2d')
    let f = 0
    const draw = () => {
      f++
      if (text) {
        const stamp = Date.now() & 0xffffff
        window.__drawText(g, stamp)
        drawStamp(stamp)
        return
      }
      const grad = g.createLinearGradient(0, 0, 1920, 1080)
      grad.addColorStop(0, `hsl(${f % 360} 60% 40%)`)
      grad.addColorStop(1, `hsl(${(f + 120) % 360} 60% 30%)`)
      g.fillStyle = grad
      g.fillRect(0, 0, 1920, 1080)
      for (let i = 0; i < 40; i++) {
        g.fillStyle = `hsl(${(i * 37 + f * 3) % 360} 70% 60%)`
        g.fillRect((i * 97 + f * 11) % 1920, 120 + ((i * 53 + f * 7) % 900), 80, 80)
      }
      drawStamp(Date.now() & 0xffffff)
    }
    const drawStamp = stamp => {
      g.fillStyle = '#808080'
      g.fillRect(0, 0, BLOCKS * SIZE + 20, SIZE + 20)
      for (let b = 0; b < BLOCKS; b++) {
        g.fillStyle = (stamp >> (BLOCKS - 1 - b)) & 1 ? '#fff' : '#000'
        g.fillRect(10 + b * SIZE, 10, SIZE, SIZE)
      }
    }
    draw()
    setInterval(draw, 1000 / 30)
    const video = c.captureStream(30).getVideoTracks()[0]
    // Sound: a quiet hum, plus a loud beep starting on every whole second
    // of the wall clock, so viewers can time the audio path too.
    const ac = new AudioContext({sampleRate: 48000})
    const dest = ac.createMediaStreamDestination()
    const merger = ac.createChannelMerger(2)
    const l = ac.createOscillator()
    const r = ac.createOscillator()
    l.frequency.value = 440
    r.frequency.value = 660
    const gain = ac.createGain()
    gain.gain.value = 0.02
    l.connect(merger, 0, 0)
    r.connect(merger, 0, 1)
    merger.connect(gain).connect(dest)
    l.start()
    r.start()
    let scheduled = 0
    setInterval(() => {
      const offset = Date.now() - ac.currentTime * 1000
      const next = Math.ceil((Date.now() + 100) / 1000) * 1000
      if (next <= scheduled) return
      scheduled = next
      const at = (next - offset) / 1000
      gain.gain.setValueAtTime(0.9, at)
      gain.gain.setValueAtTime(0.02, at + 0.08)
    }, 100)
    return new MediaStream([video, dest.stream.getAudioTracks()[0]])
  }
}

// Keeps every media RTCPeerConnection reachable for stats.
const TRACK_PCS = () => {
  const Orig = window.RTCPeerConnection
  window.__pcs = []
  window.RTCPeerConnection = function (...a) {
    const pc = new Orig(...a)
    window.__pcs.push(pc)
    return pc
  }
  window.RTCPeerConnection.prototype = Orig.prototype
  Object.setPrototypeOf(window.RTCPeerConnection, Orig)
}

// Routes media connections through the emulator. Viewers swap each of the
// sharer's candidates for a proxy in front of it; the sharer ignores the
// viewers' candidates, so it only ever answers the proxy.
const ROUTE = role => {
  const Orig = window.RTCPeerConnection
  // Vindo's media connections; not its local encoder warm-up loopback,
  // which has no ICE servers.
  const isMedia = pc =>
    /m=(video|audio)/.test(pc.remoteDescription?.sdp ?? '') && !!pc.getConfiguration().iceServers?.length
  const strip = d => (d?.sdp ? {type: d.type, sdp: d.sdp.replace(/^a=candidate:.*\r\n/gm, '')} : d)
  const srd = Orig.prototype.setRemoteDescription
  Orig.prototype.setRemoteDescription = function (d, ...rest) {
    const media = /m=(video|audio)/.test(d?.sdp ?? '') && !!this.getConfiguration().iceServers?.length
    return srd.call(this, media ? strip(d) : d, ...rest)
  }
  const add = Orig.prototype.addIceCandidate
  Orig.prototype.addIceCandidate = async function (c, ...rest) {
    if (!c || !c.candidate || !isMedia(this)) return add.call(this, c, ...rest)
    if (role === 'sharer') return
    const parts = c.candidate.split(' ')
    const [, , proto, , ip, port, , type] = parts
    if (proto.toLowerCase() !== 'udp' || type !== 'host' || ip.includes(':')) return
    const via = await window.__proxy(ip, Number(port))
    parts[5] = String(via)
    return add.call(this, {...c, candidate: parts.join(' ')}, ...rest)
  }
}

const READ_DELAY = () => {
  const v = document.querySelector('video')
  if (!v || !v.videoWidth) return null
  const c = (window.__probe ??= document.createElement('canvas'))
  c.width = v.videoWidth
  c.height = v.videoHeight
  const g = c.getContext('2d', {willReadFrequently: true})
  g.drawImage(v, 0, 0)
  const sx = v.videoWidth / 1920
  let stamp = 0
  for (let b = 0; b < 24; b++) {
    const [R, G, B] = g.getImageData(Math.round((30 + b * 40) * sx), Math.round(30 * sx), 1, 1).data
    stamp = (stamp << 1) | (R + G + B > 384 ? 1 : 0)
  }
  let d = (Date.now() & 0xffffff) - stamp
  if (d < 0) d += 0x1000000
  return d < 10000 ? d : null
}

// How sharp the text arrived: the viewer redraws exactly the page that was
// sent for the stamp in the picture and compares, as PSNR on brightness
// (higher is sharper; ~30 dB is soft, 40+ crisp).
const READ_SHARP = () => {
  const v = document.querySelector('video')
  if (!v || !v.videoWidth || !window.__drawText) return null
  const W = 1920
  const H = 1080
  const a = (window.__sa ??= document.createElement('canvas'))
  a.width = W
  a.height = H
  const ga = a.getContext('2d', {willReadFrequently: true})
  ga.drawImage(v, 0, 0, W, H)
  let stamp = 0
  for (let b = 0; b < 24; b++) {
    const [R, G, B] = ga.getImageData(30 + b * 40, 30, 1, 1).data
    stamp = (stamp << 1) | (R + G + B > 384 ? 1 : 0)
  }
  let d = (Date.now() & 0xffffff) - stamp
  if (d < 0) d += 0x1000000
  if (d > 10000) return null
  const r = (window.__sr ??= document.createElement('canvas'))
  r.width = W
  r.height = H
  const gr = r.getContext('2d', {willReadFrequently: true})
  window.__drawText(gr, stamp)
  const x0 = 40, y0 = 110, w = 1840, h = 950
  const got = ga.getImageData(x0, y0, w, h).data
  const want = gr.getImageData(x0, y0, w, h).data
  let se = 0
  for (let i = 0; i < got.length; i += 4) {
    const e = (got[i] * 0.299 + got[i + 1] * 0.587 + got[i + 2] * 0.114) - (want[i] * 0.299 + want[i + 1] * 0.587 + want[i + 2] * 0.114)
    se += e * e
  }
  const mse = se / (w * h)
  return mse > 0 ? 10 * Math.log10((255 * 255) / mse) : 99
}

// Times each beep as it comes out of the viewer's audio graph.
const LISTEN = async () => {
  const v = document.querySelector('video')
  const ac = new AudioContext({sampleRate: 48000})
  const code = `registerProcessor('onset', class extends AudioWorkletProcessor {
    constructor() { super(); this.quiet = 0 }
    process(inputs) {
      const ch = inputs[0][0]
      if (!ch) return true
      for (let i = 0; i < ch.length; i++) {
        if (Math.abs(ch[i]) > 0.3) {
          if (this.quiet > 24000) this.port.postMessage(currentTime + i / sampleRate)
          this.quiet = 0
        } else this.quiet++
      }
      return true
    }
  })`
  await ac.audioWorklet.addModule(URL.createObjectURL(new Blob([code], {type: 'text/javascript'})))
  const node = new AudioWorkletNode(ac, 'onset')
  ac.createMediaStreamSource(new MediaStream(v.srcObject.getAudioTracks())).connect(node)
  window.__aDelays = []
  window.__outputLatency = ac.outputLatency
  node.port.onmessage = e => {
    const ts = ac.getOutputTimestamp()
    // Leave out the output device's own latency (Bluetooth headphones add
    // ~200 ms); it is the same for every app and not the network's doing.
    const heard =
      performance.timeOrigin + ts.performanceTime + (e.data - ts.contextTime) * 1000 - ac.outputLatency * 1000
    const d = heard - Math.floor(heard / 1000) * 1000
    window.__aDelays.push({at: Date.now(), d: d > 900 ? d - 1000 : d})
  }
}

// Totals from the viewer's inbound media.
const READ_INBOUND = async () => {
  const out = {}
  for (const pc of window.__pcs) {
    if (pc.connectionState !== 'connected') continue
    if (!pc.getReceivers().some(r => r.track?.kind === 'video')) continue
    const rep = await pc.getStats()
    for (const s of rep.values()) {
      if (s.type === 'inbound-rtp' && s.kind === 'video') out.video = s
      if (s.type === 'inbound-rtp' && s.kind === 'audio') out.audio = s
      if (s.type === 'transport' && s.selectedCandidatePairId) out.pair = rep.get(s.selectedCandidatePairId)
    }
  }
  const v = out.video ?? {}
  const a = out.audio ?? {}
  let codec = ''
  for (const pc of window.__pcs)
    if (pc.connectionState === 'connected')
      for (const s of (await pc.getStats()).values())
        if (s.type === 'codec' && /^video\/(?!rtx|red|ulpfec)/i.test(s.mimeType) && s.id === v.codecId) codec = s.mimeType.slice(6)
  return {
    codec,
    t: performance.now(),
    plis: v.pliCount ?? 0,
    keyframes: v.keyFramesDecoded ?? 0,
    vEmit: v.jitterBufferEmittedCount ?? 0,
    vJb: v.jitterBufferDelay ?? 0,
    vTarget: v.jitterBufferTargetDelay ?? 0,
    aEmit: a.jitterBufferEmittedCount ?? 0,
    aJb: a.jitterBufferDelay ?? 0,
    aTarget: a.jitterBufferTargetDelay ?? 0,
    frames: v.framesDecoded ?? 0,
    dropped: v.framesDropped ?? 0,
    freezes: v.freezeCount ?? 0,
    freezeMs: (v.totalFreezesDuration ?? 0) * 1000,
    vBufMs: v.jitterBufferEmittedCount ? (1000 * v.jitterBufferDelay) / v.jitterBufferEmittedCount : 0,
    vLost: v.packetsLost ?? 0,
    vRecv: v.packetsReceived ?? 0,
    nack: v.nackCount ?? 0,
    fec: v.fecPacketsReceived ?? 0,
    rtx: v.retransmittedPacketsReceived ?? 0,
    aNack: a.nackCount ?? 0,
    aFec: a.fecPacketsReceived ?? 0,
    width: v.frameWidth ?? 0,
    height: v.frameHeight ?? 0,
    fps: v.framesPerSecond ?? 0,
    bytes: (v.bytesReceived ?? 0) + (a.bytesReceived ?? 0),
    samples: a.totalSamplesReceived ?? 0,
    concealed: a.concealedSamples ?? 0,
    silentConcealed: a.silentConcealedSamples ?? 0,
    aBufMs: a.jitterBufferEmittedCount ? (1000 * a.jitterBufferDelay) / a.jitterBufferEmittedCount : 0,
    aTargetMs: a.jitterBufferEmittedCount ? (1000 * (a.jitterBufferTargetDelay ?? 0)) / a.jitterBufferEmittedCount : 0,
    rtt: out.pair?.currentRoundTripTime ? out.pair.currentRoundTripTime * 1000 : 0
  }
}

const READ_OUTBOUND = async () => {
  const res = []
  for (const pc of window.__pcs) {
    if (pc.connectionState !== 'connected') continue
    if (!pc.getSenders().some(s => s.track?.kind === 'video')) continue
    const rep = await pc.getStats()
    for (const s of rep.values()) {
      if (s.type === 'outbound-rtp' && s.kind === 'video')
        res.push({
          limit: s.qualityLimitationReason,
          encMs: s.framesEncoded ? (1000 * s.totalEncodeTime) / s.framesEncoded : 0,
          height: s.frameHeight,
          fps: s.framesPerSecond,
          encoder: s.encoderImplementation,
          powerEfficient: s.powerEfficientEncoder
        })
    }
  }
  return res
}

const pct = (xs, q) => {
  if (!xs.length) return NaN
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}

async function run(server, profile, lab) {
  const QUERY = `?debug${process.env.CODEC ? `&codec=${process.env.CODEC}` : ''}${lab ? `&${lab}` : ''}`
  const room = `bench-${Math.random().toString(36).slice(2, 10)}`
  const net = PROFILES[profile]
  if (!net) throw new Error(`unknown profile ${profile}`)
  const uplink = net.uplink ? new Bottleneck(net.uplink.rate, net.uplink.queue) : null
  const relays = []
  const args = [
    '--autoplay-policy=no-user-gesture-required',
    // Test sound goes nowhere (not to the speakers or headphones).
    '--disable-audio-output',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    // Real host addresses in candidates, so the proxies know where to send.
    '--disable-features=WebRtcHideLocalIpsWithMdns'
  ]
  const sharerBrowser = await chromium.launch({executablePath: CHROME, headless: !process.env.HEADED, args})
  const viewerBrowser = process.env.SAME
    ? sharerBrowser
    : await chromium.launch({executablePath: CHROME, headless: !process.env.HEADED, args})
  const join = async (browser, name, role) => {
    const ctx = await browser.newContext({viewport: {width: 1600, height: 900}, deviceScaleFactor: Number(process.env.DPR || 1)})
    await ctx.addInitScript(FAKE_DISPLAY, TEXT)
    await ctx.addInitScript(TRACK_PCS)
    await ctx.addInitScript(ROUTE, role)
    if (role === 'viewer')
      await ctx.exposeFunction('__proxy', async (ip, port) => {
        const r = await relay(ip, port, net.down, net.up, uplink)
        relays.push(r)
        return r.port
      })
    const page = await ctx.newPage()
    page.on('pageerror', e => console.log(`[${name}] page error:`, e.message))
    if (process.env.STARTUP) page.on('console', m => /\[vindo\]/.test(m.text()) && console.log(`[${name}] ${m.text()}`))
    await page.goto(`http://127.0.0.1:${PORT}/${QUERY}#${room}`)
    await page.fill('input[aria-label="Your name"]', name)
    await page.click('button:has-text("Join the room")')
    await page.waitForFunction(() => !!window.vindo)
    return page
  }
  try {
    const sharer = await join(sharerBrowser, 'Host', 'sharer')
    // Chrome only reveals which encoder runs (hardware or software) to pages
    // with capture permission; a brief fake microphone grants it.
    await sharer.evaluate(async () => {
      const s = await navigator.mediaDevices.getUserMedia({audio: true})
      for (const t of s.getTracks()) t.stop()
    })
    const viewers = []
    for (let i = 0; i < VIEWERS; i++) viewers.push(await join(viewerBrowser, `V${i + 1}`, 'viewer'))
    const all = [sharer, ...viewers]
    const end = Date.now() + 60000
    while (Date.now() < end) {
      const n = await Promise.all(all.map(p => p.evaluate(() => window.vindo.people().length)))
      if (n.every(x => x === all.length)) break
      await sleep(300)
    }
    const t0 = Date.now()
    await sharer.click('button:has-text("Share your screen")')
    if (TEXT) await sharer.evaluate(() => setTimeout(() => window.vindo.updateShare('detail', 'high'), 500))
    if (process.env.STARTUP) {
      const OUT = async () => {
        const r = []
        for (const pc of window.__pcs) {
          if (!pc.getSenders().some(s => s.track?.kind === 'video')) continue
          for (const s of (await pc.getStats()).values())
            if (s.type === 'outbound-rtp' && s.kind === 'video')
              r.push(`enc ${s.framesEncoded ?? 0} key ${s.keyFramesEncoded ?? 0} sent ${s.framesSent ?? 0} ${s.frameHeight ?? 0}p ${s.encoderImplementation ?? '?'} pli ${s.pliCount ?? 0} fir ${s.firCount ?? 0} limit ${s.qualityLimitationReason} ${pc.connectionState}`)
        }
        return r[0] ?? 'no sender'
      }
      const IN = async () => {
        for (const pc of window.__pcs)
          for (const s of (await pc.getStats()).values())
            if (s.type === 'inbound-rtp' && s.kind === 'video')
              return `recv ${s.framesReceived ?? 0} dec ${s.framesDecoded ?? 0} key ${s.keyFramesDecoded ?? 0} drop ${s.framesDropped ?? 0} pli ${s.pliCount ?? 0} ${s.decoderImplementation ?? '?'} ${pc.connectionState}`
        return 'no receiver'
      }
      for (let i = 0; i < 40; i++) {
        console.log(`  +${Date.now() - t0} ms | sharer ${await sharer.evaluate(OUT)} | viewer ${await viewers[0].evaluate(IN)}`)
        await sleep(250)
      }
    }
    const firsts = await Promise.all(
      viewers.map(p =>
        p
          .waitForFunction(() => {
            const v = document.querySelector('video')
            return v && v.videoWidth > 0 && !v.paused && v.srcObject
          }, null, {timeout: 45000})
          .then(() => Date.now() - t0, () => NaN)
      )
    )
    const v1 = viewers[0]
    await v1.evaluate(() => {
      window.__states = []
      window.vindo.on('stage', st => window.__states.push(`${Math.round(performance.now())}:${st.kind}/${st.state ?? ''}`))
      for (const pc of window.__pcs)
        pc.addEventListener('connectionstatechange', () =>
          window.__states.push(`${Math.round(performance.now())}:pc ${pc.connectionState}`)
        )
    })
    await v1.evaluate(LISTEN).catch(e => console.log('audio timing unavailable:', e.message))
    const cdp = await sharerBrowser.newBrowserCDPSession()
    const cpuTime = async () =>
      (await cdp.send('SystemInfo.getProcessInfo')).processInfo.reduce((a, p) => a + p.cpuTime, 0)
    const cpu0 = await cpuTime()
    const before = await v1.evaluate(READ_INBOUND)
    const delays = []
    const unreadable = []
    const shots = []
    const sharp = []
    let sharpAt = 0
    const t1 = Date.now()
    let prev = before
    let sec = 1
    const move = Number(process.env.MOVE || 0) * 1000
    let movedAt = 0
    let recovered = null
    while (Date.now() - t1 < SECONDS * 1000) {
      if (move && !movedAt && Date.now() - t1 >= move) {
        movedAt = Date.now()
        for (const r of relays) r.kill()
        console.log(`    [${profile}] network moved: ${relays.length} paths cut`)
      }
      const d = await v1.evaluate(READ_DELAY)
      // A frame captured after the move has arrived: the picture is live again.
      if (movedAt && recovered === null && d !== null && d < Date.now() - movedAt - 50) {
        recovered = Date.now() - movedAt
        console.log(`    [${profile}] picture live again ${recovered} ms after the move`)
      }
      if (d !== null) delays.push({at: Date.now() - t1, d})
      if (TEXT && Date.now() - sharpAt > 1000) {
        sharpAt = Date.now()
        const q = await v1.evaluate(READ_SHARP)
        if (q !== null) sharp.push(q)
      }
      else unreadable.push(Date.now() - t1)
      if (process.env.SHOTS) shots.push({at: Date.now() - t1, b: (await v1.screenshot({clip: {x: 300, y: 300, width: 200, height: 120}})).length})
      if (process.env.TIMELINE && Date.now() - t1 >= sec * 1000) {
        const cur = await v1.evaluate(READ_INBOUND)
        const ds = delays.filter(x => x.at >= (sec - 1) * 1000).map(x => x.d)
        const bad = unreadable.filter(at => at >= (sec - 1) * 1000).length
        const look = await v1.evaluate(() => {
          const v = document.querySelector('video')
          const c = document.createElement('canvas')
          c.width = 64
          c.height = 36
          const g = c.getContext('2d')
          g.drawImage(v, 0, 0, 64, 36)
          const d = g.getImageData(0, 0, 64, 36).data
          let sum = 0
          for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2]
          return Math.round(sum / (d.length / 4) / 3)
        })
        const ad = await v1.evaluate(() => window.__aDelays?.at(-1)?.d)
        const per = (k, n) => ((cur[k] - prev[k]) * 1000) / Math.max(1, cur[n] - prev[n])
        console.log(
          `  t=${String(sec).padStart(2)}s ${cur.codec} bright ${String(look).padStart(3)} shots min ${Math.min(...shots.filter(x => x.at >= (sec - 1) * 1000).map(x => x.b))} B of ${shots.filter(x => x.at >= (sec - 1) * 1000).length} unreadable ${bad} | video ${f(pct(ds, 0.5)).padStart(5)} audio ${f(ad).padStart(5)} ms | video buf ${f(per('vJb', 'vEmit')).padStart(4)} ` +
            `(target ${f(per('vTarget', 'vEmit')).padStart(4)}) | audio buf ${f(per('aJb', 'aEmit')).padStart(4)} ` +
            `(target ${f(per('aTarget', 'aEmit')).padStart(4)}) | ${cur.height}p ${String(cur.frames - prev.frames).padStart(2)} fr ` +
            `${f(((cur.bytes - prev.bytes) * 8) / 1000).padStart(5)} kb/s | lost ${cur.vLost - prev.vLost} nack ${cur.nack - prev.nack} ` +
            `rtx ${cur.rtx - prev.rtx} pli ${cur.plis - prev.plis} key ${cur.keyframes - prev.keyframes} freeze ${cur.freezes - prev.freezes}`
        )
        prev = cur
        sec++
      }
      await sleep(100)
    }
    const after = await v1.evaluate(READ_INBOUND)
    const aDelays = (await v1.evaluate(() => window.__aDelays ?? [])).map(x => x.d)
    const states = await v1.evaluate(() => window.__states)
    if (states.length) console.log(`    [${profile}] connection events: ${states.join(', ')}`)
    const out = await sharer.evaluate(READ_OUTBOUND)
    // Share of one CPU core the sharer's whole browser used, fake screen included.
    const sharerCpu = ((await cpuTime()) - cpu0) / SECONDS
    const third = (SECONDS * 1000) / 3
    const early = delays.filter(x => x.at < third).map(x => x.d)
    const late = delays.filter(x => x.at >= 2 * third).map(x => x.d)
    const allD = delays.map(x => x.d)
    const dt = SECONDS
    const frames = after.frames - before.frames
    const samples = after.samples - before.samples
    const concealed = after.concealed - before.concealed - (after.silentConcealed - before.silentConcealed)
    return {
      profile,
      firstPicture: Math.max(...firsts),
      p50: pct(allD, 0.5),
      audioP50: pct(aDelays, 0.5),
      audioP95: pct(aDelays, 0.95),
      audioMax: Math.max(...aDelays),
      p95: pct(allD, 0.95),
      max: Math.max(...allD),
      earlyP50: pct(early, 0.5),
      lateP50: pct(late, 0.5),
      freezes: after.freezes - before.freezes,
      freezeMs: Math.round(after.freezeMs - before.freezeMs),
      fps: frames / dt,
      dropped: after.dropped - before.dropped,
      loss: (after.vLost - before.vLost) / Math.max(1, after.vRecv - before.vRecv + after.vLost - before.vLost),
      audioConcealedPct: samples ? (100 * concealed) / samples : NaN,
      aBufMs: after.aBufMs,
      vBufMs: after.vBufMs,
      height: after.height,
      codec: after.codec,
      fec: after.fec - before.fec,
      rtx: after.rtx - before.rtx,
      aNack: after.aNack - before.aNack,
      mbps: ((after.bytes - before.bytes) * 8) / dt / 1e6,
      rtt: after.rtt,
      sender: out,
      sharerCpu,
      sharp: sharp.length ? sharp.sort((a, b) => a - b)[sharp.length >> 1] : NaN
    }
  } finally {
    await sharerBrowser.close()
    if (viewerBrowser !== sharerBrowser) await viewerBrowser.close()
    for (const r of relays) r.close()
  }
}

const f = (x, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '-')

const line = r =>
  `first ${f(r.firstPicture / 1000, 1)} s | video p50 ${f(r.p50)} p95 ${f(r.p95)} max ${f(r.max)} ms ` +
  `| audio p50 ${f(r.audioP50)} p95 ${f(r.audioP95)} max ${f(r.audioMax)} ms ` +
  `(start ${f(r.earlyP50)} → end ${f(r.lateP50)}) | freezes ${r.freezes} (${r.freezeMs} ms) | ` +
  `${r.codec} ${r.height}p ${f(r.fps, 1)} fps, ${f(r.mbps, 2)} Mb/s, loss ${f(r.loss * 100, 1)}% | ` +
  `audio concealed ${f(r.audioConcealedPct, 2)}%, abuf ${f(r.aBufMs)} ms, vbuf ${f(r.vBufMs)} ms | rtt ${f(r.rtt)} ms | fec ${r.fec} rtx ${r.rtx} | sharer CPU ${f(r.sharerCpu * 100)}%` +
  (Number.isFinite(r.sharp) ? ` | sharp ${f(r.sharp, 1)} dB` : '')

const median = xs => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b)
  if (!s.length) return NaN
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

async function main() {
  const server = await serve(PORT)
  const names = process.env.NET ? process.env.NET.split(',') : Object.keys(PROFILES)
  // LAB="a=1;b=2" compares variants; an empty entry is the default build.
  const labs = process.env.LAB !== undefined ? process.env.LAB.split(';') : ['']
  const repeat = Number(process.env.REPEAT || 1)
  const rows = []
  try {
    for (const p of names) {
      for (const lab of labs) {
        const runs = []
        for (let i = 0; i < repeat; i++) {
          const tag = `${p}${lab ? ` [${lab}]` : ''}${repeat > 1 ? ` #${i + 1}` : ''}`
          const r = await run(server, p, lab)
          runs.push(r)
          rows.push({...r, lab})
          console.log(`${tag}: ${line(r)}`)
          if (process.env.VERBOSE)
            for (const s of r.sender)
              console.log(`    sender: ${s.encoder} ${s.height}p ${s.fps} fps, enc ${f(s.encMs, 1)} ms/frame, limited by ${s.limit}`)
        }
        if (repeat > 1) {
          const m = k => median(runs.map(r => r[k]))
          console.log(
            `== ${p}${lab ? ` [${lab}]` : ''} median of ${repeat}: video p50 ${f(m('p50'))} p95 ${f(m('p95'))} ms, ` +
              `audio p50 ${f(m('audioP50'))} p95 ${f(m('audioP95'))} ms, ` +
              `end p50 ${f(m('lateP50'))} ms, freezes ${f(m('freezes'))} (${f(m('freezeMs'))} ms), ` +
              `${f(m('fps'), 1)} fps, ${f(m('mbps'), 2)} Mb/s, ${TEXT ? `sharp ${f(m('sharp'), 1)} dB, ` : ''}audio concealed ${f(m('audioConcealedPct'), 2)}%, abuf ${f(m('aBufMs'))} ms, sharer CPU ${f(m('sharerCpu') * 100)}%`
          )
        }
      }
    }
  } finally {
    server.kill()
  }
  if (process.env.JSON) console.log(JSON.stringify(rows, null, 2))
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
