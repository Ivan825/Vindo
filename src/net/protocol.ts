// Messages peers send each other over the room's data channels.

import type {ShareClaim} from '../lib/share'

export const PROTOCOL_VERSION = 1

export type Hello = {
  v: number
  name: string
  share: ShareClaim | null
}

export type ShareMsg = {on: true; claim: ShareClaim} | {on: false; sid: string}

export type IceInit = {
  candidate: string
  sdpMid: string | null
  sdpMLineIndex: number | null
  usernameFragment: string | null
}

/** Media negotiation between the sharer and one viewer. */
export type Signal =
  | {t: 'req'; sid: string}
  | {t: 'offer'; sid: string; sdp: string}
  | {t: 'answer'; sid: string; sdp: string}
  | {t: 'ice'; sid: string; c: IceInit}
  | {t: 'bye'; sid: string}
  /** Viewer to sharer: the connection dropped; find a new network path, keep everything else. */
  | {t: 'restart'; sid: string}
  /** Viewer to sharer: the size of my picture in device pixels, and whether it is on screen. */
  | {t: 'view'; sid: string; w: number; h: number; visible: boolean}

/** What a viewer reports about its own playback, shown in the people list. */
export type ViewerReport = {
  sid: string
  state: 'connecting' | 'watching' | 'failed'
  health: 'good' | 'fair' | 'poor' | null
  height: number
  fps: number
  rtt: number | null
}

export function iceToJson(c: RTCIceCandidate): IceInit {
  return {
    candidate: c.candidate,
    sdpMid: c.sdpMid,
    sdpMLineIndex: c.sdpMLineIndex,
    usernameFragment: c.usernameFragment
  }
}

export function isSignal(x: unknown): x is Signal {
  if (!x || typeof x !== 'object') return false
  const s = x as Record<string, unknown>
  if (typeof s.sid !== 'string') return false
  switch (s.t) {
    case 'req':
    case 'bye':
    case 'restart':
      return true
    case 'offer':
    case 'answer':
      return typeof s.sdp === 'string' && s.sdp.length < 100_000
    case 'view':
      return (
        typeof s.w === 'number' &&
        typeof s.h === 'number' &&
        Number.isFinite(s.w) &&
        Number.isFinite(s.h) &&
        s.w >= 0 &&
        s.h >= 0 &&
        s.w < 20000 &&
        s.h < 20000 &&
        typeof s.visible === 'boolean'
      )
    case 'ice':
      return !!s.c && typeof s.c === 'object' && typeof (s.c as IceInit).candidate === 'string'
    default:
      return false
  }
}
