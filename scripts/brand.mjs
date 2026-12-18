// Writes the logo files from the pixels in src/ui/logo.ts:
//
//   npm run brand
//
// and, with Chrome installed, brand/social-preview.png. Run it after
// e2e/screenshots.mjs if the room has changed, as the preview shows it.

import {existsSync, writeFileSync} from 'node:fs'
import {chromium} from 'playwright-core'
import {LOGO_CSS, ROWS, TV_WIDTH, WORD_WIDTH, faviconMarkup, tvMarkup, wordMarkup} from '../src/ui/logo.ts'

const root = new URL('../', import.meta.url)
const GAP = 4
const PIXEL = 5

const file = (path, width, body, css = LOGO_CSS) =>
  writeFileSync(
    new URL(path, root),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${ROWS}" width="${width * PIXEL}" height="${ROWS * PIXEL}" role="img" aria-label="Vindo">\n` +
      `<title>Vindo</title>\n${css ? `<style>${css}</style>\n` : ''}${body}\n</svg>\n`
  )

const logo = ink => `${tvMarkup()}\n<g transform="translate(${TV_WIDTH + GAP} 0)">${wordMarkup(ink)}</g>`
file('brand/logo-dark.svg', TV_WIDTH + GAP + WORD_WIDTH, logo('#f4ebdd'))
file('brand/logo-light.svg', TV_WIDTH + GAP + WORD_WIDTH, logo('#2a1d12'))
file('brand/mark.svg', TV_WIDTH, tvMarkup())
file('public/favicon.svg', ROWS, faviconMarkup(), '')

const chrome =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '')
if (existsSync(chrome)) {
  const browser = await chromium.launch({executablePath: chrome})
  const page = await browser.newPage({viewport: {width: 1280, height: 640}, reducedMotion: 'reduce'})
  await page.goto(new URL('brand/social-preview.html', root).href)
  await page.screenshot({path: new URL('brand/social-preview.png', root).pathname})
  await browser.close()
} else {
  console.warn('Chrome not found (set CHROME_PATH): brand/social-preview.png not updated')
}
