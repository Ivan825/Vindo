// Lip sync that never lets one stream drag the other far behind.
//
// The browser's own audio/video sync holds back whichever stream is ahead
// until the other catches up, without limit. Measured on Chrome 159 over a
// Wi-Fi-like link (e2e/bench.mjs), that turned every video hiccup into a
// held-back soundtrack: delay crept from ~100 ms to ~1 s, sound stretched,
// and a 25 s run had 10 s of frozen picture. With the streams decoupled,
// both arrived within ~10 ms of each other and stayed at ~130 ms.
//
// So the sharer sends sound and picture as separate streams, and each
// viewer lines them up itself, within limits:
//
// - Picture early (the usual case with Bluetooth headphones, which add
//   ~150-250 ms before sound is heard): hold the picture back by up to
//   VIDEO_HOLD_MAX so lips match.
// - Picture late (it is recovering lost packets): hold the sound back by
//   at most AUDIO_HOLD_MAX. Beyond that the sound stays on time; a moment
//   of slightly early sound is far less noticeable than sound that slows
//   down and falls behind.

/** Longest the picture is held back to match slow headphones, ms. */
export const VIDEO_HOLD_MAX = 400
/** Longest the sound is held back to wait for a struggling picture, ms. */
export const AUDIO_HOLD_MAX = 100
// What people notice is lopsided: sound up to ~60 ms after its picture
// passes unnoticed (sound is always a little late in a real room), sound
// before its picture stands out from ~20-45 ms (ITU-R BT.1359). Inside
// this window nothing is held back, so nothing waits that need not.
const LATE_OK = 60
const EARLY_OK = 20
/** Where to bring sound that is too late, ms after the picture. */
const AIM_LATE = 30
/** Largest change per update, ms, so adjustments are gradual. */
const STEP = 60
/** Updates in a row a mismatch must last before anything is held back. */
const PATIENCE = 5

export type SyncHold = {
  video: number
  audio: number
  /** Updates in a row sound was too late (> 0) or too early (< 0). */
  streak?: number
}

export type SyncInput = {
  /** Time the picture currently waits in its jitter buffer, ms. */
  videoBuffer: number
  /** Time the sound currently waits in its jitter buffer, ms. */
  audioBuffer: number
  /** Extra time the output device takes to play sound, ms. */
  outputLatency: number
}

/**
 * One step of the controller. `hold` is what is applied now; the result is
 * what to apply next. Buffers include the current holds.
 *
 * Over the network both streams take about as long apart from their jitter
 * buffers (capture + encode vs capture + 20 ms Opus frames), so the picture
 * is seen at about videoBuffer and the sound heard at about audioBuffer +
 * outputLatency, plus the same constant.
 */
export function nextHold(hold: SyncHold, input: SyncInput): SyncHold {
  // How long after its picture the sound is heard.
  const late = input.audioBuffer + input.outputLatency - input.videoBuffer
  let {video, audio} = hold
  const prev = hold.streak ?? 0
  const streak = late > LATE_OK ? Math.max(0, prev) + 1 : late < -EARLY_OK ? Math.min(0, prev) - 1 : 0

  if (late > LATE_OK) {
    // Picture seen well before its sound. Stop holding sound at once; hold
    // the picture only once it has lasted, so a passing hiccup in the
    // sound does not leave the picture waiting for nothing.
    let need = Math.min(late - AIM_LATE, STEP)
    const fromAudio = Math.min(audio, need)
    audio -= fromAudio
    need -= fromAudio
    if (streak >= PATIENCE) video = Math.min(VIDEO_HOLD_MAX, video + need)
  } else if (late < -EARLY_OK) {
    // Sound heard before its picture. Stop holding the picture at once;
    // hold sound only once it has lasted, and only a little.
    let need = Math.min(-late, STEP)
    const fromVideo = Math.min(video, need)
    video -= fromVideo
    need -= fromVideo
    if (-streak >= PATIENCE) audio = Math.min(AUDIO_HOLD_MAX, audio + need)
  } else {
    // In step. Let go of any hold that is no longer needed, as far as the
    // window allows: less waiting is always better.
    const room = Math.max(0, LATE_OK - 10 - late)
    const v = Math.min(video, room, STEP)
    video -= v
    const roomA = Math.max(0, late - v + EARLY_OK - 10)
    audio -= Math.min(audio, roomA, STEP)
  }
  return {video: Math.round(video), audio: Math.round(audio), streak}
}
