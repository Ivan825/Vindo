// Serves the production build (dist/) on a port, in-process, through Vite's
// own preview API: it resolves only once the server is listening, and
// closing it leaves no stray processes behind (spawning `npx vite preview`
// and killing it orphaned the real server on Linux CI runners).

import {preview} from 'vite'

export async function serve(port) {
  const server = await preview({preview: {port, strictPort: true, host: '127.0.0.1'}, logLevel: 'silent'})
  return {kill: () => void server.close()}
}
