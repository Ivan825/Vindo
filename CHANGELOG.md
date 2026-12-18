# Changelog

Notable changes to Vindo. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org/).

## Unreleased

### Fixed

- The sharer's controls lacked the connection details and full-screen chat
  buttons that viewers have. Both now get the same ones, and the sharer's
  details show what each viewer is being sent.
- The controls stayed over the picture after one of them was clicked.
- A long chat grew the page instead of scrolling inside its own box, so
  the picture scrolled away. The room is now exactly one screen tall and
  only the message list scrolls.
- Sound and picture crept further behind over a session, and sound
  stretched while the picture recovered from lost packets. The browser's
  own lip sync held whichever stream was ahead back without limit,
  including for Bluetooth headphones. Sound and picture now travel as
  separate streams and each viewer lines them up itself, with limits
  (`src/lib/avsync.ts`).
- A viewer whose network changed under them (Wi-Fi roaming, a laptop
  moving to a hotspot) waited about 8 s for the browser to notice, then
  threw the connection away; the picture took 10-20 s to come back. Each
  viewer now notices a dead path itself within 1.5 s and the sharer finds
  a new route in place (an ICE restart), keeping the encoder and picture:
  back in under 3 s.
- The picture froze several times a minute on links that lose packets:
  lost video is resent, but the copy often arrived after the frame was due.
  While a link is losing packets, each viewer's video buffer now grows to
  one round trip plus a margin, and drains again once the link is clean
  (`src/lib/lossbuf.ts`). At 5% loss: 3 freezes per 30 s → 0, for ~60 ms
  more delay while the loss lasts.

- With several viewers on a modest home upload, every viewer's connection
  pushed as if it had the upload to itself: the modem's queue filled,
  round trips went from ~40 ms to ~330 ms, 11-16% of packets were dropped
  and pictures froze 24 times in 30 s. The sharer now shares one upload
  budget between its viewers (`src/lib/budget.ts`): 3 freezes, half the
  delay.

### Changed

- New logo: a pixel-art retro television and pixel lettering. Every few
  seconds the set loses its channel and finds it again, and the letters
  hop. It holds still for people who ask for reduced motion. It is drawn
  once, in `src/ui/logo.ts`; `npm run brand` writes the README logos, the
  favicon and the social preview from it.
- The sharer uses the machine's hardware video encoder (H.265, H.264 or
  AV1) when it has one: a quarter of the CPU of software VP9 per viewer,
  at a lower bitrate. Shares start in VP9 at once and move to the hardware
  encoder within seconds, after it has been started in the background.
- The connection panel shows the picture and sound buffers separately.
- When a link is short of bandwidth, the picture now gives way before the
  sound (it had the same priority).
- Text mode captures up to 2560×1600 and sends up to 1440 lines at High,
  so small type on a large screen stays sharp. Film mode is unchanged.

### Added

- A button (and <kbd>C</kbd>) in full screen that stops chat messages from
  appearing over the picture. The choice is remembered.
- `e2e/bench.mjs`: a benchmark under emulated bad networks (delay,
  jitter, bursty loss, capacity limits, a shared home upload) through a
  UDP proxy (`e2e/netem.mjs`), timing both picture and sound end to end.
  `MOVE=<s>` silently cuts every network path mid-run and times the
  recovery; a `home-tight` profile shares a 3 Mb/s upload among viewers;
  `TEXT=static|scroll` shares a page of text and scores how sharp it
  arrives.
- A stopwatch page (`/stopwatch.html`) that measures the real delay, frame
  rate and freezes of any screen share (Vindo, Meet, Zoom, Discord, Teams)
  on one computer, by sharing a clock and reading it back from the
  viewer's window. Nothing leaves the page.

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
