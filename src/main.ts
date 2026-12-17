import './styles.css'
import {parseRoomId} from './lib/ids'
import {mountLanding} from './ui/landing'
import {mountRoom} from './ui/room'

const root = document.getElementById('app')!
let inRoom = false

function route(): void {
  const hash = location.hash.slice(1)
  if (!hash) {
    mountLanding(root)
    return
  }
  const id = parseRoomId(hash)
  if (!id) {
    mountLanding(root, 'That room link is not valid. Check it, or start a new room.')
    return
  }
  inRoom = true
  mountRoom(root, id)
}

window.addEventListener('hashchange', () => {
  // Switching rooms starts from a clean page, so nothing carries over.
  if (inRoom) location.reload()
  else route()
})

route()
