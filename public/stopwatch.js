// Vindo stopwatch: glass-to-glass delay of any screen share, on one computer.
//
// The clock (#clock) draws the time as 24 black/white cells between a
// magenta and a cyan marker, every frame. Shared through any app and
// captured back from the viewer's window, each frame says when it was
// drawn; on the same computer the two clocks are the same clock, so
// now - stamp is the whole path: capture, encode, network, any server,
// jitter buffer, decode, display, plus this page's own capture, which
// Calibrate measures (by reading the clock tab directly) and takes off.
//
// No inline script: Vindo's Content-Security-Policy allows only 'self'.

const BITS = 24
const MASK = 0xffffff
const CELLS = BITS + 2

// ---- clock ------------------------------------------------------------

function runClock() {
  document.body.classList.add('clock')
  document.title = 'Vindo stopwatch · clock'
  const canvas = document.getElementById('face')
  const g = canvas.getContext('2d')
  const fit = () => {
    canvas.width = Math.round(innerWidth * devicePixelRatio)
    canvas.height = Math.round(innerHeight * devicePixelRatio)
  }
  fit()
  addEventListener('resize', fit)
  let frame = 0
  const draw = () => {
    const w = canvas.width
    const h = canvas.height
    const stamp = Date.now() & MASK
    g.fillStyle = '#202020'
    g.fillRect(0, 0, w, h)
    // Something moving across the page, so every app treats it as motion.
    frame++
    const x = ((frame * 6) % (w + 200)) - 200
    g.fillStyle = '#4a6fa5'
    g.fillRect(x, h * 0.55, 200, h * 0.3)
    const cell = Math.max(12, Math.min(72, Math.floor((w * 0.9) / CELLS)))
    const left = Math.round((w - cell * CELLS) / 2)
    const top = Math.round(h * 0.12)
    g.fillStyle = '#808080'
    g.fillRect(left - cell / 2, top - cell / 2, cell * (CELLS + 1), cell * 2)
    g.fillStyle = '#ff00ff'
    g.fillRect(left, top, cell, cell)
    for (let b = 0; b < BITS; b++) {
      g.fillStyle = (stamp >> (BITS - 1 - b)) & 1 ? '#ffffff' : '#000000'
      g.fillRect(left + (b + 1) * cell, top, cell, cell)
    }
    g.fillStyle = '#00ffff'
    g.fillRect(left + (CELLS - 1) * cell, top, cell, cell)
    g.fillStyle = '#f3ebe1'
    g.font = `${Math.round(cell * 1.2)}px ui-monospace, monospace`
    g.textAlign = 'center'
    g.fillText(String(Date.now() % 100000).padStart(5, '0'), w / 2, top + cell * 3.5)
    requestAnimationFrame(draw)
  }
  requestAnimationFrame(draw)
}

// ---- reader -----------------------------------------------------------

const $ = id => document.getElementById(id)
const OFFSET_KEY = 'vindo-stopwatch-offset'
let offset = Number(localStorage.getItem(OFFSET_KEY)) || 0
let session = null

function median(xs, q = 0.5) {
  if (!xs.length) return NaN
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}

/** Finds the magenta and cyan markers in a frame. */
function findMarkers(data, w, h) {
  let mx = 0, my = 0, mn = 0, cx = 0, cy = 0, cn = 0
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4
      const r = data[i], gg = data[i + 1], b = data[i + 2]
      if (r > 150 && b > 150 && gg < 100) { mx += x; my += y; mn++ }
      else if (gg > 150 && b > 150 && r < 100) { cx += x; cy += y; cn++ }
    }
  }
  if (mn < 4 || cn < 4) return null
  const m = {x: mx / mn, y: my / mn}
  const c = {x: cx / cn, y: cy / cn}
  const span = c.x - m.x
  if (span < CELLS * 2 || Math.abs(c.y - m.y) > span / CELLS) return null
  return {m, c}
}

/** Reads the 24-bit stamp between the markers. */
function readStamp(data, w, h, k) {
  const step = {x: (k.c.x - k.m.x) / (CELLS - 1), y: (k.c.y - k.m.y) / (CELLS - 1)}
  const r = Math.max(0, Math.floor(Math.abs(step.x) / 5))
  let v = 0
  for (let b = 0; b < BITS; b++) {
    const px = Math.round(k.m.x + step.x * (b + 1))
    const py = Math.round(k.m.y + step.y * (b + 1))
    let sum = 0, n = 0
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = px + dx, y = py + dy
        if (x < 0 || y < 0 || x >= w || y >= h) continue
        const i = (y * w + x) * 4
        sum += data[i] + data[i + 1] + data[i + 2]
        n++
      }
    if (!n) return null
    v = (v << 1) | (sum / n / 3 > 128 ? 1 : 0)
  }
  return v >>> 0
}

async function measure(calibrating) {
  stop()
  let stream
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({video: {frameRate: {ideal: 60}}, audio: false, selfBrowserSurface: 'exclude'})
  } catch (err) {
    $('log').textContent = `Could not capture a window: ${err?.message || err}`
    return
  }
  const video = $('preview')
  video.srcObject = stream
  await video.play().catch(() => {})
  const canvas = document.createElement('canvas')
  const g = canvas.getContext('2d', {willReadFrequently: true})
  const s = {stream, calibrating, delays: [], newAt: [], freezes: 0, read: 0, last: null, lastNewAt: 0, markers: null, sinceFind: 0, started: Date.now()}
  session = s
  $('stop').disabled = false
  $('copy').disabled = true
  stream.getVideoTracks()[0].addEventListener('ended', () => stop())

  const onFrame = () => {
    if (session !== s) return
    const vw = video.videoWidth, vh = video.videoHeight
    if (vw && vh) {
      const scale = Math.min(1, 1600 / vw)
      const w = Math.round(vw * scale), h = Math.round(vh * scale)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; s.markers = null }
      g.drawImage(video, 0, 0, w, h)
      const data = g.getImageData(0, 0, w, h).data
      const now = Date.now()
      if (!s.markers || ++s.sinceFind > 60) { s.markers = findMarkers(data, w, h); s.sinceFind = 0 }
      const stamp = s.markers ? readStamp(data, w, h, s.markers) : null
      const delay = stamp === null ? NaN : ((now & MASK) - stamp + MASK + 1) & MASK
      if (Number.isFinite(delay) && delay < 10_000) {
        s.read++
        if (stamp !== s.last) {
          if (s.lastNewAt && now - s.lastNewAt > 200) s.freezes++
          s.lastNewAt = now
          s.last = stamp
          s.newAt.push(now)
          s.delays.push(delay)
        }
      } else {
        s.markers = null
      }
    }
    video.requestVideoFrameCallback(onFrame)
  }
  video.requestVideoFrameCallback(onFrame)
  s.timer = setInterval(() => show(s), 500)
}

function show(s) {
  const off = s.calibrating ? 0 : offset
  const d = s.delays.map(x => x - off)
  const now = Date.now()
  const fps = s.newAt.filter(t => now - t < 1000).length
  $('now').textContent = d.length ? `${Math.round(d[d.length - 1])} ms` : '–'
  $('p50').textContent = d.length ? `${Math.round(median(d))} ms` : '–'
  $('p95').textContent = d.length ? `${Math.round(median(d, 0.95))} ms` : '–'
  $('fps').textContent = String(fps)
  $('freezes').textContent = String(s.freezes)
  $('read').textContent = String(s.read)
}

function stop() {
  const s = session
  if (!s) return
  session = null
  clearInterval(s.timer)
  for (const t of s.stream.getTracks()) t.stop()
  $('preview').srcObject = null
  $('stop').disabled = true
  if (s.calibrating) {
    if (s.delays.length > 20) {
      offset = Math.round(median(s.delays))
      localStorage.setItem(OFFSET_KEY, String(offset))
      $('log').textContent = `Calibration offset: ${offset} ms (the measuring itself), taken off every result.`
    } else {
      $('log').textContent = 'Calibration failed: the clock was not readable. Pick the tab showing the clock, and keep it visible.'
    }
    return
  }
  const d = s.delays.map(x => x - offset)
  const secs = (Date.now() - s.started) / 1000
  const text =
    `Stopwatch result, ${new Date().toISOString()}\n` +
    `duration ${secs.toFixed(0)} s, frames read ${s.read}, new frames ${s.delays.length} (${(s.delays.length / secs).toFixed(1)} fps)\n` +
    `delay median ${Math.round(median(d))} ms, worst 5% ${Math.round(median(d, 0.95))} ms, max ${Math.round(Math.max(...d))} ms\n` +
    `freezes (200 ms+ without a new frame): ${s.freezes} (${(s.freezes / (secs / 30)).toFixed(1)} per 30 s)\n` +
    `calibration offset ${offset} ms`
  $('log').textContent = text
  $('copy').disabled = false
  $('copy').onclick = () => navigator.clipboard?.writeText(text)
}

function runReader() {
  $('measure').onclick = () => measure(false)
  $('calibrate').onclick = () => measure(true)
  $('stop').onclick = () => stop()
  $('clock-link').onclick = e => {
    e.preventDefault()
    window.open(`${location.pathname}#clock`, '_blank')
  }
  if (offset) $('log').textContent = `Calibration offset: ${offset} ms (the measuring itself), taken off every result.`
  if (!navigator.mediaDevices?.getDisplayMedia || !('requestVideoFrameCallback' in HTMLVideoElement.prototype)) {
    $('log').textContent = 'This browser cannot capture windows here. Use a recent Chrome or Edge on a computer.'
    $('measure').disabled = $('calibrate').disabled = true
  }
}

if (location.hash === '#clock') runClock()
else runReader()
addEventListener('hashchange', () => location.reload())
