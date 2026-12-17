// Room codes and display names.

// No 0/o, 1/l/i: codes are read aloud and typed from phones.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,62}[a-z0-9]$/

export const NAME_MAX = 32

/**
 * A new random room code like `k7mq-x2pd-a9tf`: 12 characters from a
 * 31-letter alphabet, about 59 bits. The code is the only thing that keeps
 * a room private, so it must not be guessable.
 */
export function newRoomId(random: (n: number) => Uint8Array = randomBytes): string {
  const out: string[] = []
  // Rejection sampling keeps every letter equally likely.
  const limit = 256 - (256 % ALPHABET.length)
  while (out.length < 12) {
    for (const b of random(16)) {
      if (b < limit && out.length < 12) out.push(ALPHABET[b % ALPHABET.length])
    }
  }
  return `${out.slice(0, 4).join('')}-${out.slice(4, 8).join('')}-${out.slice(8).join('')}`
}

function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n))
}

/**
 * Accepts a room code, `#code`, or a full invite link and returns the
 * normalised code, or null if there is no valid code in the input.
 */
export function parseRoomId(input: string): string | null {
  let s = input.trim()
  const hash = s.indexOf('#')
  if (hash >= 0) s = s.slice(hash + 1)
  s = s.replace(/^\/+|\/+$/g, '').toLowerCase()
  try {
    s = decodeURIComponent(s)
  } catch {
    return null
  }
  return ROOM_RE.test(s) ? s : null
}

/** Trims, removes control characters, collapses spaces and caps the length. */
export function cleanName(input: unknown): string {
  if (typeof input !== 'string') return ''
  const s = input
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(s).slice(0, NAME_MAX).join('').trim()
}

/** Short random id for messages and share sessions. */
export function shortId(): string {
  const b = randomBytes(9)
  return Array.from(b, x => x.toString(36).padStart(2, '0')).join('').slice(0, 12)
}
