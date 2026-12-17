// Pop-out chat: the chat moves into a Document Picture-in-Picture window,
// works there, and comes back when the window closes.
//
//   npm run build && node e2e/popout.mjs

import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {serve} from './serve.mjs'

const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined)
const PORT = 4181

const failures = []
const check = (ok, what) => {
  console.log(`${ok ? '  ok ' : 'FAIL '} ${what}`)
  if (!ok) failures.push(what)
}

const server = await serve(PORT)
const browser = await chromium.launch({executablePath: CHROME, headless: !process.env.HEADED})
try {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto(`http://127.0.0.1:${PORT}/?debug#popout-${Math.random().toString(36).slice(2, 8)}`)
  await page.fill('input[aria-label="Your name"]', 'Ana')
  await page.click('button:has-text("Join the room")')

  if (!(await page.evaluate(() => 'documentPictureInPicture' in window))) {
    check(await page.locator('button:has-text("Pop out")').isHidden(), 'no Pop out button without Document Picture-in-Picture')
  } else {
    const opened = ctx.waitForEvent('page', {timeout: 5000}).catch(() => null)
    await page.click('button:has-text("Pop out")')
    const win = await opened
    check(!!win, 'Pop out opens a picture-in-picture window')
    check((await page.locator('.chat-away').count()) === 1, 'the room shows where the chat went')
    if (win) {
      await win.fill('textarea', 'hello from the pop-out')
      await win.keyboard.press('Enter')
      await sleep(300)
      check((await win.locator('.msg .text:has-text("hello from the pop-out")').count()) === 1, 'chat works inside the pop-out')
      await page.evaluate(() => window.documentPictureInPicture.window.close())
      await sleep(500)
      check((await page.locator('.side .chat textarea').count()) === 1, 'closing the pop-out brings the chat back')
      check((await page.locator('.chat-away').count()) === 0, 'and removes the placeholder')
    }
  }
} finally {
  await browser.close()
  server.kill()
}

if (failures.length) {
  console.log(`\n${failures.length} check(s) failed`)
  process.exit(1)
}
console.log('\npop-out checks passed')
