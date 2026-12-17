// Starts `vite preview` on a port and resolves once it answers, so tests do
// not race a slow machine (CI runners are slower than a laptop).

import {spawn} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'

export async function serve(port, timeoutMs = 30000) {
  const proc = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], {stdio: 'ignore'})
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    try {
      const res = await fetch(`http://localhost:${port}/`)
      if (res.ok) return proc
    } catch {
      // not up yet
    }
    await sleep(200)
  }
  proc.kill()
  throw new Error(`vite preview did not start on port ${port} within ${timeoutMs} ms`)
}
