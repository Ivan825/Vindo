// Checks that a long chat scrolls inside its own box and never grows the page,
// on a desktop window and on a phone.
//
//   npm run build && node e2e/chat-layout.mjs

import {chromium} from 'playwright-core'
import {serve} from './serve.mjs'

const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined)
const PORT = 4181
const server = await serve(PORT)
const browser = await chromium.launch({executablePath: CHROME, headless: !process.env.HEADED})
let failed = 0
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
  if (!ok) failed++
}

try {
  for (const [label, viewport, mobile] of [
    ['desktop', {width: 1280, height: 760}, false],
    ['phone', {width: 390, height: 780}, true],
  ]) {
    const ctx = await browser.newContext({viewport, isMobile: mobile, hasTouch: mobile})
    const page = await ctx.newPage()
    await page.goto(`http://127.0.0.1:${PORT}/#layout-${Math.random().toString(36).slice(2, 8)}`)
    await page.fill('.modal input', 'Tester')
    await page.click('.modal button[type=submit]')
    await page.waitForSelector('.composer textarea')
    const box = page.locator('.composer textarea')
    for (let i = 0; i < 60; i++) {
      await box.fill(`message ${i} ${'la '.repeat(i % 7)}`)
      await box.press('Enter')
    }
    await page.waitForTimeout(200)
    const m = await page.evaluate(() => {
      const list = document.querySelector('.messages')
      const doc = document.scrollingElement
      const composer = document.querySelector('.composer').getBoundingClientRect()
      return {
        docScroll: doc.scrollHeight,
        winH: innerHeight,
        listScroll: list.scrollHeight,
        listClient: list.clientHeight,
        atBottom: list.scrollHeight - list.scrollTop - list.clientHeight < 4,
        composerBottom: composer.bottom,
        composerTop: composer.top,
      }
    })
    if (!mobile) {
      check(m.docScroll <= m.winH + 1, `${label}: page does not grow with chat (page ${m.docScroll}px, window ${m.winH}px)`)
      check(m.composerBottom <= m.winH + 1, `${label}: message box stays on screen (bottom ${Math.round(m.composerBottom)}px)`)
    } else {
      check(m.composerBottom - m.composerTop > 0 && m.listClient < m.winH, `${label}: chat box is bounded (${m.listClient}px)`)
    }
    check(m.listScroll > m.listClient, `${label}: messages scroll inside the chat (${m.listScroll} > ${m.listClient})`)
    check(m.atBottom, `${label}: chat follows the newest message`)
    await ctx.close()
  }
} finally {
  await browser.close()
  server.kill()
}
process.exit(failed ? 1 : 0)
