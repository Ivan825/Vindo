import {CAPTURE_FPS, captureSize, contentHint, type ContentMode} from '../lib/quality'

export function canShareScreen(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getDisplayMedia !== 'function') return false
  // Phones and tablets: Android Chrome defines getDisplayMedia but always
  // rejects it, so judge by the input device instead.
  return !matchMedia('(pointer: coarse) and (hover: none)').matches
}

/**
 * Asks the browser for a screen, window or tab, with its sound.
 *
 * Audio processing meant for voice calls (echo cancellation, noise
 * suppression, gain control) is turned off: it damages music and film
 * sound. The Vindo tab itself is hidden from the picker so nobody shares a
 * hall of mirrors by mistake.
 */
export async function captureScreen(mode: ContentMode): Promise<MediaStream> {
  const video = captureConstraints(mode)
  const audio = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: {ideal: 2},
    sampleRate: {ideal: 48000},
    suppressLocalAudioPlayback: false
  } as MediaTrackConstraints

  const full = {
    video,
    audio,
    systemAudio: 'include',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
    monitorTypeSurfaces: 'include',
    preferCurrentTab: false
  } as DisplayMediaStreamOptions

  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(full)
  } catch (err) {
    // Older browsers reject options they do not know with a TypeError;
    // retry with the basics. A refusal from the user is passed on.
    if (!(err instanceof TypeError)) throw err
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({video, audio: true})
    } catch (err2) {
      if (!(err2 instanceof TypeError)) throw err2
      stream = await navigator.mediaDevices.getDisplayMedia({video: true})
    }
  }

  applyContentMode(stream, mode)
  for (const t of stream.getAudioTracks()) t.contentHint = 'music'
  return stream
}

// Only a maximum frame rate, never a minimum: with no minimum, Chrome sends
// a still screen as a trickle of repeats that sharpen it ("zero-hertz"
// mode) instead of the same frame 30 times a second.
function captureConstraints(mode: ContentMode): MediaTrackConstraints {
  const size = captureSize(mode)
  return {
    frameRate: {ideal: CAPTURE_FPS, max: CAPTURE_FPS},
    width: {max: size.width},
    height: {max: size.height}
  }
}

export function applyContentMode(stream: MediaStream, mode: ContentMode): void {
  for (const t of stream.getVideoTracks()) {
    t.contentHint = contentHint(mode)
    // Switching between film and text changes the largest picture taken.
    void t.applyConstraints(captureConstraints(mode)).catch(() => {})
  }
}

/** A human label for what is being shared: "a tab", "a window", "the screen". */
export function surfaceLabel(stream: MediaStream): string {
  const track = stream.getVideoTracks()[0]
  const surface = (track?.getSettings() as {displaySurface?: string} | undefined)?.displaySurface
  if (surface === 'browser') return 'a tab'
  if (surface === 'window') return 'a window'
  if (surface === 'monitor') return 'your screen'
  return 'your screen'
}
