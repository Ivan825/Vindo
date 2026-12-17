# Changelog

Notable changes to Vindo. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org/).

## Unreleased

### Fixed

- A long chat grew the page instead of scrolling inside its own box, so
  the picture scrolled away. The room is now exactly one screen tall and
  only the message list scrolls.
- Sound and picture crept further behind over a session, and sound
  stretched while the picture recovered from lost packets. The browser's
  own lip sync held whichever stream was ahead back without limit,
  including for Bluetooth headphones. Sound and picture now travel as
  separate streams and each viewer lines them up itself, with limits
  (`src/lib/avsync.ts`).

### Changed

- The sharer uses the machine's hardware video encoder (H.265, H.264 or
  AV1) when it has one: a quarter of the CPU of software VP9 per viewer,
  at a lower bitrate. Shares start in VP9 at once and move to the hardware
  encoder within seconds, after it has been started in the background.
- The connection panel shows the picture and sound buffers separately.

### Added

- `e2e/bench.mjs`: a benchmark under emulated bad networks (delay,
  jitter, bursty loss, capacity limits, a shared home upload) through a
  UDP proxy (`e2e/netem.mjs`), timing both picture and sound end to end.

## 0.1.0 · 2026-12-17

First release.

### Added

- Rooms: start one, share the link, join with a name. Peers find each
  other through public Nostr relays (Trystero), with the handshake
  encrypted by the room code; everything after that is peer to peer.
- Screen sharing with stereo sound to everyone in the room, one dedicated
  WebRTC connection per viewer. Starting a share takes over from the
  current sharer; who wins is decided by a Lamport counter, so every
  browser agrees.
- Chat over data channels, kept in memory only. People who join later do
  not see earlier messages; leaving clears it.
- Per-viewer encoding: each viewer is sent only the resolution its picture
  needs, video stops while its tab is hidden, and the bitrate cap follows
  the negotiated codec.
- Codec choice measured rather than assumed: VP9 first, AV1 first only
  with a hardware encoder; H.264, VP8 and AV1 kept as fallbacks.
- 1.5 Mb/s start bitrate, Opus stereo with in-band FEC and RED, no DTX.
- Live and Smooth playback (500 ms jitter buffer), with a suggestion to
  switch when the connection struggles.
- Film and Text modes for the sharer, and a quality ceiling (1080p, 720p,
  480p).
- Connection panel (resolution, frame rate, codec, bitrate, delay, loss,
  direct or relayed), viewer health in the people list.
- Full screen with chat over the picture; keyboard shortcuts.
- Pop-out chat in an always-on-top window (Document Picture-in-Picture),
  offered when you start sharing, and an unread count in the tab title.
- Warm "living room" look in plain CSS with system fonts; phone layout
  with controls under the picture.
- End-to-end test with three Chrome instances that measures glass-to-glass
  delay, bitrate and adaptation, served with the production CSP, plus a
  pop-out chat test. Both run in CI.
- One-click Vercel deployment; `vercel.json` keeps Vercel's bot from
  commenting on commits.
