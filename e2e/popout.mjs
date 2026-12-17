// Pop-out chat: the chat moves into a Document Picture-in-Picture window,
// works there, and comes back when the window closes.
//
//   npm run build && node e2e/popout.mjs

import {spawn} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright-core'
const server = spawn('npx', ['vite', 'preview', '--port', '4181', '--strictPort'], {stdio: 'ignore'})
await sleep(1500)
const b = await chromium.launch({executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true})
const ctx = await b.newContext()
const p = await ctx.newPage()
await p.goto('http://localhost:4181/?debug#pip-test-room')
await p.fill('input[aria-label="Your name"]', 'Ana')
await p.click('button:has-text("Join the room")')
console.log('pip api:', await p.evaluate(() => 'documentPictureInPicture' in window))
const popup = ctx.waitForEvent('page', {timeout: 5000}).catch(() => null)
await p.click('button:has-text("Pop out")')
const win = await popup
await sleep(500)
console.log('placeholder shown:', await p.locator('.chat-away').count())
console.log('pip window page:', !!win)
const inPip = await p.evaluate(() => {
  const w = window.documentPictureInPicture?.window
  return w ? {hasChat: !!w.document.querySelector('.chat textarea'), bg: getComputedStyle(w.document.body).backgroundColor} : null
})
console.log('chat inside pip:', JSON.stringify(inPip))
if (win) {
  await win.fill('textarea', 'hello from the pip window')
  await win.keyboard.press('Enter')
  await sleep(300)
  console.log('message rendered:', await win.locator('.msg .text:has-text("hello from the pip window")').count())
    await p.evaluate(() => window.documentPictureInPicture.window.close())
  await sleep(500)
  console.log('chat back in page:', await p.locator('.side .chat textarea').count(), 'placeholder gone:', (await p.locator('.chat-away').count()) === 0)
}
await b.close(); server.kill()
