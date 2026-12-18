// Renders the README screenshots into docs/screenshots/. Reduced motion
// holds the animated logo still.
//
//   npm run build && node e2e/screenshots.mjs

import {mkdirSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {serve} from './serve.mjs'

const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined)
const PORT = 4180
const OUT = new URL('../docs/screenshots/', import.meta.url).pathname
const room = `shot-${Math.random().toString(36).slice(2, 8)}`

// An original night scene stands in for a film being shared.
const FAKE_FILM = () => {
  navigator.mediaDevices.getDisplayMedia = async () => {
    const c = document.createElement('canvas')
    c.width = 1920
    c.height = 1080
    const g = c.getContext('2d')
    const stars = Array.from({length: 140}, (_, i) => [(i * 733) % 1920, (i * 397) % 560, ((i * 7) % 3) + 1])
    let t = 0
    const draw = () => {
      t++
      const sky = g.createLinearGradient(0, 0, 0, 1080)
      sky.addColorStop(0, '#0d1633')
      sky.addColorStop(0.55, '#3b2a5c')
      sky.addColorStop(0.8, '#c96a4a')
      sky.addColorStop(1, '#f2b36a')
      g.fillStyle = sky
      g.fillRect(0, 0, 1920, 1080)
      for (const [x, y, r] of stars) {
        g.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin((t + x) / 40))
        g.fillStyle = '#fff6e0'
        g.fillRect(x, y, r, r)
      }
      g.globalAlpha = 1
      g.fillStyle = '#fff1cf'
      g.beginPath()
      g.arc(1420, 260, 90, 0, Math.PI * 2)
      g.fill()
      const hill = (color, base, amp, freq, shift) => {
        g.fillStyle = color
        g.beginPath()
        g.moveTo(0, 1080)
        for (let x = 0; x <= 1920; x += 20) g.lineTo(x, base + Math.sin(x / freq + shift) * amp)
        g.lineTo(1920, 1080)
        g.fill()
      }
      hill('#2a1f3d', 760, 60, 260, 1)
      hill('#1b1428', 850, 50, 180, 2 + t / 400)
      hill('#0f0b17', 940, 40, 120, 3)
      // A small house with a warm window.
      g.fillStyle = '#0a0710'
      g.fillRect(460, 820, 160, 110)
      g.beginPath()
      g.moveTo(440, 825)
      g.lineTo(540, 750)
      g.lineTo(640, 825)
      g.fill()
      g.fillStyle = '#ffbf69'
      g.fillRect(500, 850, 34, 34)
      g.fillRect(560, 850, 34, 34)
    }
    draw()
    setInterval(draw, 1000 / 30)
    return c.captureStream(30)
  }
}

async function main() {
  mkdirSync(OUT, {recursive: true})
  const server = await serve(PORT)
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: !process.env.HEADED,
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-audio-output']
  })
  const open = async (w, h) => {
    const mobile = w < 600
    const ctx = await browser.newContext({viewport: {width: w, height: h}, reducedMotion: 'reduce', deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile})
    await ctx.addInitScript(FAKE_FILM)
    return ctx.newPage()
  }

  const landing = await open(1440, 900)
  await landing.goto(`http://127.0.0.1:${PORT}/`)
  await sleep(300)
  await landing.screenshot({path: `${OUT}landing.png`})

  const join = async (name, w = 1440, h = 900) => {
    const page = await open(w, h)
    await page.goto(`http://127.0.0.1:${PORT}/?debug${process.env.QUERY ?? ""}#${room}`)
    if (name === 'Maya') await page.screenshot({path: `${OUT}join.png`})
    await page.fill('input[aria-label="Your name"]', name)
    await page.click('button:has-text("Join the room")')
    await page.waitForFunction(() => !!window.vindo)
    return page
  }

  const maya = await join('Maya')
  await maya.waitForFunction(() => window.vindo.people().length >= 1)
  await sleep(1500)
  await maya.screenshot({path: `${OUT}empty-room.png`})

  const arjun = await join('Arjun')
  const lea = await join('Léa')
  const phone = await join('Sam', 390, 844)
  await maya.waitForFunction(() => window.vindo.people().length === 4, null, {timeout: 60000})

  await arjun.click('button:has-text("Share your screen")')
  await maya.waitForFunction(() => document.querySelector('video')?.videoWidth > 0, null, {timeout: 30000})
  await phone.waitForFunction(() => document.querySelector('video')?.videoWidth > 0, null, {timeout: 30000})

  const say = async (page, text) => {
    await page.fill('textarea[aria-label="Message the room"]', text)
    await page.keyboard.press('Enter')
    await sleep(400)
  }
  await say(lea, 'popcorn is ready 🍿')
  await say(arjun, 'starting from the opening scene')
  await say(maya, 'that moon though')
  await say(lea, 'shh it’s starting')
  // Past the switch to the hardware encoder (see src/net/warmup.ts).
  await sleep(10000)
  await maya.click('video')
  await maya.keyboard.press('i')
  await maya.mouse.move(500, 500)
  await sleep(1500)
  await maya.screenshot({path: `${OUT}room.png`})
  await phone.screenshot({path: `${OUT}phone.png`})

  await browser.close()
  server.kill()
  console.log(`screenshots in ${OUT}`)
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
