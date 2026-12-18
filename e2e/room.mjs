// End-to-end check in real Chrome: three people in one room, through the real
// public relays. One shares, two watch; then chat, a takeover, a late join.
//
// The fake "screen" is a 1080p canvas with the sender's clock written into
// it as 24 black/white blocks. Viewers read the blocks back out of the
// decoded video, so `now - stamp` is the real glass-to-glass delay: capture,
// encode, network, jitter buffer, decode.
//
//   npm run build && node e2e/room.mjs            (headless)
//   HEADED=1 node e2e/room.mjs                    (watch it)

import {readFileSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {serve} from './serve.mjs'

const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined)
const PORT = 4179
const BASE = `http://127.0.0.1:${PORT}/?debug${process.env.CODEC ? `&codec=${process.env.CODEC}` : ''}`
const SECONDS = Number(process.env.MEASURE_SECONDS || 20)

const CSP = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
  .headers.flatMap(h => h.headers)
  .find(h => h.key === 'Content-Security-Policy').value

const room = `e2e-${Math.random().toString(36).slice(2, 10)}`
const failures = []
const check = (ok, what) => {
  console.log(`${ok ? '  ok ' : 'FAIL '} ${what}`)
  if (!ok) failures.push(what)
}

// ---- fake screen + sound, injected before the page loads ----------------
const FAKE_DISPLAY = () => {
  const BLOCKS = 24
  const SIZE = 40
  navigator.mediaDevices.getDisplayMedia = async () => {
    const c = document.createElement('canvas')
    c.width = 1920
    c.height = 1080
    const g = c.getContext('2d')
    let f = 0
    const draw = () => {
      f++
      // Moving content so the encoder has real motion to deal with.
      const grad = g.createLinearGradient(0, 0, 1920, 1080)
      grad.addColorStop(0, `hsl(${f % 360} 60% 40%)`)
      grad.addColorStop(1, `hsl(${(f + 120) % 360} 60% 30%)`)
      g.fillStyle = grad
      g.fillRect(0, 0, 1920, 1080)
      for (let i = 0; i < 40; i++) {
        g.fillStyle = `hsl(${(i * 37 + f * 3) % 360} 70% 60%)`
        g.fillRect((i * 97 + f * 11) % 1920, 120 + ((i * 53 + f * 7) % 900), 80, 80)
      }
      g.fillStyle = '#fff'
      g.font = '48px sans-serif'
      g.fillText(`frame ${f}`, 80, 1000)
      // Clock stamp: 24 bits of milliseconds, white = 1.
      const stamp = Date.now() & 0xffffff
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
    const ac = new AudioContext({sampleRate: 48000})
    const dest = ac.createMediaStreamDestination()
    dest.channelCount = 2
    const merger = ac.createChannelMerger(2)
    const l = ac.createOscillator()
    const r = ac.createOscillator()
    l.frequency.value = 440
    r.frequency.value = 660
    l.connect(merger, 0, 0)
    r.connect(merger, 0, 1)
    merger.connect(dest)
    l.start()
    r.start()
    return new MediaStream([video, dest.stream.getAudioTracks()[0]])
  }
}

// Reads the clock stamp back out of the playing video.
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
    const x = Math.round((10 + b * 40 + 20) * sx)
    const y = Math.round(30 * sx)
    const [R, G, B] = g.getImageData(x, y, 1, 1).data
    stamp = (stamp << 1) | (R + G + B > 384 ? 1 : 0)
  }
  const now = Date.now() & 0xffffff
  let d = now - stamp
  if (d < 0) d += 0x1000000
  return d < 10000 ? d : null
}

async function main() {
  const server = await serve(PORT)
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: !process.env.HEADED,
    args: [
      '--autoplay-policy=no-user-gesture-required',
      // Test sound goes nowhere (not to the speakers or headphones).
      '--disable-audio-output',
      '--use-fake-ui-for-media-stream'
    ]
  })

  const join = async name => {
    const ctx = await browser.newContext({viewport: {width: 1280, height: 800}})
    await ctx.addInitScript(FAKE_DISPLAY)
    // Serve pages with the same security headers Vercel sends (vercel.json),
    // so anything they would block in production fails here too.
    await ctx.route(/\/(\?.*)?$/, async route => {
      const res = await route.fetch()
      await route.fulfill({response: res, headers: {...res.headers(), 'content-security-policy': CSP}})
    })
    const page = await ctx.newPage()
    page.on('console', m => {
      if (/Content Security Policy/i.test(m.text())) failures.push(`CSP violation: ${m.text()}`)
    })
    page.on('pageerror', e => console.log(`[${name}] page error:`, e.message))
    page.on('console', m => {
      // A public relay being down is expected and harmless: Trystero uses several.
      if (m.type() === 'error' && !/WebSocket connection to 'wss:/.test(m.text())) console.log(`[${name}] console:`, m.text())
    })
    await page.goto(`${BASE}#${room}`)
    await page.fill('input[aria-label="Your name"]', name)
    await page.click('button:has-text("Join the room")')
    await page.waitForFunction(() => !!window.vindo)
    await page.evaluate(() => {
      window.__stats = []
      window.__events = []
      window.vindo.on('stats', s => window.__stats.push(s))
      const v = document.querySelector('video')
      for (const ev of ['loadedmetadata', 'loadeddata', 'playing', 'resize', 'waiting', 'stalled'])
        v?.addEventListener(ev, () => window.__events.push({at: Date.now(), kind: 'video:' + ev, w: v.videoWidth}))
      window.vindo.on('stage', s => window.__events.push({at: Date.now(), kind: s.kind, state: s.state, stream: !!s.stream}))
    })
    return {name, ctx, page}
  }

  const peopleCount = p => p.page.evaluate(() => window.vindo.people().length)
  const waitPeople = async (p, n, ms = 45000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if ((await peopleCount(p)) === n) return true
      await sleep(250)
    }
    return false
  }
  const waitVideo = (p, ms = 30000) =>
    p.page
      .waitForFunction(
        () => {
          const v = document.querySelector('video')
          return v && !v.hidden && v.videoWidth > 0 && v.srcObject && !v.paused
        },
        null,
        {timeout: ms}
      )
      .then(
        () => true,
        () => false
      )

  console.log(`room ${room}`)
  const t0 = Date.now()
  const ana = await join('Ana')
  const ben = await join('Ben')
  const cy = await join('Cy')

  const allIn = (await Promise.all([ana, ben, cy].map(p => waitPeople(p, 3)))).every(Boolean)
  check(allIn, `three people found each other through the relays (${((Date.now() - t0) / 1000).toFixed(1)} s)`)
  if (!allIn) throw new Error('peers never met; relays unreachable?')

  // ---- Ana shares ----
  const t1 = Date.now()
  await ana.page.click('button:has-text("Share your screen")')
  const watching = await Promise.all([waitVideo(ben), waitVideo(cy)])
  if (process.env.TIMELINE) {
    const ev = await ben.page.evaluate(() => window.__events)
    for (const e of ev) console.log(`  +${e.at - t1} ms  ${e.kind} ${e.state ?? ''} stream=${e.stream}`)
  }
  const overlay = await ben.page.evaluate(() => getComputedStyle(document.querySelector('.stage-empty')).display)
  check(overlay === 'none', 'the empty-room panel is hidden while a share plays')
  check(watching.every(Boolean), `both viewers see Ana's screen (${((Date.now() - t1) / 1000).toFixed(1)} s to first picture)`)
  const audio = await ben.page.evaluate(() => document.querySelector('video').srcObject.getAudioTracks().length)
  check(audio === 1, 'the shared stream carries audio')

  console.log(`measuring for ${SECONDS} s…`)
  const delays = []
  for (let i = 0; i < SECONDS * 4; i++) {
    const d = await ben.page.evaluate(READ_DELAY)
    if (d !== null) delays.push(d)
    await sleep(250)
  }
  delays.sort((a, b) => a - b)
  const pct = q => delays[Math.min(delays.length - 1, Math.floor(q * delays.length))]
  const stats = await ben.page.evaluate(n => window.__stats.slice(-n), SECONDS)
  const last = stats.at(-1) ?? {}
  const avgRate = stats.slice(-10).reduce((s, x) => s + x.bitrate, 0) / Math.max(1, Math.min(10, stats.length))
  console.log(
    `  glass-to-glass delay: median ${pct(0.5)} ms, p90 ${pct(0.9)} ms, min ${delays[0]} ms (${delays.length} samples)`
  )
  console.log(
    `  picture ${last.width}x${last.height} @ ${Math.round(last.fps)} fps, ${last.codec}, ` +
      `${(avgRate / 1e6).toFixed(2)} Mb/s, loss ${((last.loss ?? 0) * 100).toFixed(2)}%, rtt ${last.rtt} ms`
  )
  check(delays.length > 10, 'clock stamps decoded from the video')
  if (process.env.TIMELINE) {
    const seq = await ben.page.evaluate(() => window.__stats.map(x => `${x.codec}@${x.height}`))
    console.log(`  codec by second: ${seq.join(' ')}`)
  }
  const early = stats.find(x => x.bitrate > 0)
  // VP9 in software, or the machine's hardware encoder once it has started.
  if (!process.env.CODEC)
    check(['VP9', 'H265', 'H264', 'AV1'].includes(last.codec), `an efficient codec is in use (got ${last.codec})`)
  console.log(`  first second of picture: ${early ? (early.bitrate / 1e6).toFixed(2) : '?'} Mb/s`)

  // ---- adaptation: send only what the viewer can see ----
  const settle = async (p, ms = 5000) => {
    await sleep(ms)
    const s = await p.page.evaluate(() => window.__stats.slice(-3))
    return {height: s.at(-1)?.height ?? 0, rate: s.reduce((a, x) => a + x.bitrate, 0) / Math.max(1, s.length)}
  }
  await ben.page.setViewportSize({width: 900, height: 700})
  const small = await settle(ben)
  await ben.page.setViewportSize({width: 2400, height: 1500})
  const big = await settle(ben)
  console.log(`  small window: ${small.height}p at ${(small.rate / 1e6).toFixed(2)} Mb/s; large window: ${big.height}p at ${(big.rate / 1e6).toFixed(2)} Mb/s`)
  check(small.height > 0 && small.height < big.height, 'a smaller window is sent fewer pixels')
  check(big.height === 1080, 'a large window gets full 1080p')
  await ben.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const hidden = await settle(ben)
  console.log(`  tab hidden: ${(hidden.rate / 1000).toFixed(0)} kb/s`)
  check(hidden.rate < 400_000, 'a hidden tab receives sound only')
  await ben.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'visible'})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const back = await settle(ben, 3000)
  check(back.rate > 1_000_000, `video resumes when the tab is shown again (${(back.rate / 1e6).toFixed(2)} Mb/s)`)
  await ben.page.setViewportSize({width: 1280, height: 800})
  const viewerReports = await ana.page.evaluate(() => window.vindo.people().filter(p => p.view?.state === 'watching').length)
  check(viewerReports === 2, 'the sharer sees both viewers reported as watching')

  // ---- chat ----
  await ben.page.fill('textarea[aria-label="Message the room"]', 'popcorn ready?')
  await ben.page.keyboard.press('Enter')
  const got = await Promise.all(
    [ana, cy].map(p =>
      p.page
        .waitForSelector('.msg .text:has-text("popcorn ready?")', {timeout: 10000})
        .then(
          () => true,
          () => false
        )
    )
  )
  check(got.every(Boolean), 'chat reaches everyone')

  // ---- the same full-screen controls for the sharer and a viewer ----
  for (const [p, other, role] of [[ana, ben, 'sharer'], [ben, ana, 'viewer']]) {
    const page = p.page
    const shown = label => page.locator(`.controls button[aria-label="${label}"]`).isVisible()
    const floats = text => page.locator(`.fs-msg:has-text("${text}")`).count()
    const say = async (from, text) => {
      await from.evaluate(t => window.vindo.say(t), text)
      await page.waitForSelector(`.messages .text:has-text("${text}")`, {state: 'attached', timeout: 10000})
    }
    await page.evaluate(() => document.activeElement?.blur())
    await page.keyboard.press('i')
    await sleep(2500)
    const panel = await page.locator('.stats-panel').innerText()
    check(/fps/.test(panel) && /b\/s/.test(panel), `${role}: connection details open`)
    if (role === 'sharer') {
      console.log(panel.replace(/^/gm, '    '))
      check(/Ben/.test(panel) && /Cy/.test(panel), 'sharer: details list every viewer')
    }
    await page.keyboard.press('i')
    check(!(await page.locator('.stats-panel').isVisible()), `${role}: and close`)
    check(!(await shown('Chat (Enter)')), `${role}: no full-screen chat buttons in the normal view`)

    await page.keyboard.press('f')
    await page.waitForFunction(() => !!document.fullscreenElement)
    check(
      (await shown('Connection details (I)')) && (await shown('Chat (Enter)')) && (await shown('Hide chat messages (C)')),
      `${role}: details, chat and hide-messages buttons in full screen`
    )
    await say(other.page, `one for ${role}`)
    check((await floats(`one for ${role}`)) === 1, `${role}: messages float over the picture`)
    await page.mouse.move(600, 400)
    await page.click('.controls button[aria-label="Hide chat messages (C)"]')
    await say(other.page, `two for ${role}`)
    check((await floats(`for ${role}`)) === 0, `${role}: no messages over the picture once hidden`)
    await page.click('.controls button[aria-label="Chat (Enter)"]')
    await page.keyboard.type(`reply from ${role}`)
    await page.keyboard.press('Enter')
    check((await floats(`reply from ${role}`)) === 1, `${role}: can still chat, and sees their own message`)
    if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/fs-${role}.png`})
    await page.mouse.move(600, 300)
    await sleep(3300)
    check(await page.evaluate(() => document.querySelector('.stage').classList.contains('idle-ui')), `${role}: controls still fade away after a click`)
    await page.keyboard.press('c')
    await say(other.page, `three for ${role}`)
    check((await floats(`three for ${role}`)) === 1, `${role}: C brings messages back`)
    await page.keyboard.press('f')
    await page.waitForFunction(() => !document.fullscreenElement)
  }

  // ---- late joiner: sees the share, but not earlier chat ----
  await cy.ctx.close()
  await waitPeople(ana, 2)
  const cy2 = await join('Cy')
  check(await waitPeople(cy2, 3), 'Cy rejoins')
  check(await waitVideo(cy2), 'a late joiner gets the ongoing share')
  const oldChat = await cy2.page.locator('.msg .text:has-text("popcorn ready?")').count()
  check(oldChat === 0, 'a late joiner does not see chat from before they joined')

  // ---- takeover ----
  await ben.page.click('button:has-text("Share instead")')
  const anaStopped = await ana.page
    .waitForFunction(() => window.vindo.currentStage.kind === 'remote', null, {timeout: 15000})
    .then(
      () => true,
      () => false
    )
  check(anaStopped, "Ben's share takes over from Ana's")
  check(await waitVideo(ana), "Ana now sees Ben's screen")
  check(await waitVideo(cy2), "Cy now sees Ben's screen")

  // ---- stop ----
  await ben.page.click('button:has-text("Stop sharing")')
  const idle = await cy2.page
    .waitForFunction(() => window.vindo.currentStage.kind === 'idle', null, {timeout: 10000})
    .then(
      () => true,
      () => false
    )
  check(idle, 'stopping clears the screen for everyone')

  await browser.close()
  server.kill()
  if (failures.length) {
    console.log(`\n${failures.length} check(s) failed`)
    process.exit(1)
  }
  console.log('\nall checks passed')
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
