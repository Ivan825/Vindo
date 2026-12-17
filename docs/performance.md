# Performance

How Vindo's delay, picture and bandwidth were measured, the results, and
how to reproduce them.

## Method

[`e2e/room.mjs`](../e2e/room.mjs) starts the production build and opens
three Chrome instances in one room, connecting through the real public
relays. The sharer's "screen" is a 1080p canvas redrawn 30 times a second
with moving shapes, plus a stereo test tone. Every frame carries the
sender's clock: 24 bits of milliseconds drawn as black and white 40 px
blocks in the top-left corner.

Four times a second, the viewer copies the frame currently shown by its
`<video>` element into a canvas, reads the blocks back, and subtracts that
from its own clock. All three browsers run on one machine, so they share a
clock, and the difference is the whole path: capture, encode, packetise,
send, jitter buffer, decode and display.

What this does and does not measure:

- It measures **Vindo's own delay**: encoder settings, jitter buffer,
  codec. It does **not** include network distance, since there is none.
  For a real room, add the one-way delay between sharer and viewer (half
  the round trip shown in the connection panel).
- All three browsers compete for one CPU, which is harsher on the sharer
  than a real room, where each viewer has its own machine. The spread
  between runs (43 to 66 ms median) is mostly that contention.
- Bitrates come from the viewer's `getStats()`, sampled once a second.

## Results

Chrome 159, macOS, 1080p30 shared to two viewers.

| | Result |
| --- | --- |
| Peers find each other through the relays | 2.6–7.4 s |
| Share pressed to first picture | 0.5–0.8 s |
| Glass-to-glass delay, median | 43–66 ms |
| Glass-to-glass delay, p90 | 58–131 ms |
| Packet loss | 0% |
| First second of picture | ~1.5 Mb/s (start bitrate) |
| Viewer window 900×700 (picture ≈ 360 lines) | 360p at ~1.1 Mb/s |
| Viewer window 2400×1500 | 1080p at ~4.6 Mb/s |
| Viewer tab hidden | ~227 kb/s (stereo Opus + RED, no video) |
| Tab shown again | video back within 3 s |

### Choosing the codec

The same run, forcing each codec first with `?codec=` (a diagnostic
switch, see [`src/config.ts`](../src/config.ts)):

| Codec | First picture | Median delay | p90 delay | Notes |
| --- | --- | --- | --- | --- |
| H.264 | 10.7 s | 111 ms | 141 ms | 1080p, 5.5 Mb/s |
| VP8 | 0.5 s | 64 ms | 82 ms | dropped itself to 720p under CPU load |
| **VP9** | **0.7 s** | **52 ms** | **76 ms** | 1080p, 4.9 Mb/s |
| AV1 | 0.5 s | 59 ms | 639 ms | 3.8 Mb/s, but software encoding stalled |

The first build offered H.264 first, on the theory that hardware encoding
would be fastest. The measurement said otherwise: the first picture took
over ten seconds and the delay was twice VP9's. VP9 is now first. AV1 is
offered first only when `navigator.mediaCapabilities.encodingInfo` reports
a power-efficient (hardware) AV1 encoder on the sharer's machine.

### Before and after

| | First build | Now |
| --- | --- | --- |
| First picture | 10–15 s | 0.5–0.8 s |
| Median delay | 213 ms | 43–66 ms |
| Viewer in a normal window | ~5.9 Mb/s at 1080p | ~1.1 Mb/s at 360–480p |
| Viewer with tab hidden | full video | ~227 kb/s |

## Reproduce

```sh
npm ci
npm run build
npm run e2e                    # MEASURE_SECONDS=30 for a longer measurement
CODEC=AV1 npm run e2e          # force a codec
HEADED=1 npm run e2e           # watch the browsers
```

## Raw output

The run the results table is taken from:

```
room e2e-ql7lrgeg
  ok  three people found each other through the relays (2.7 s)
  ok  the empty-room panel is hidden while a share plays
  ok  both viewers see Ana's screen (0.5 s to first picture)
  ok  the shared stream carries audio
measuring for 15 s…
  glass-to-glass delay: median 66 ms, p90 131 ms, min 27 ms (60 samples)
  picture 853x480 @ 30 fps, VP9, 1.57 Mb/s, loss 0.00%, rtt 0 ms
  ok  clock stamps decoded from the video
  ok  VP9 is chosen by default (got VP9)
  first second of picture: 1.63 Mb/s
  small window: 360p at 1.06 Mb/s; large window: 1080p at 4.62 Mb/s
  ok  a smaller window is sent fewer pixels
  ok  a large window gets full 1080p
  tab hidden: 227 kb/s
  ok  a hidden tab receives sound only
  ok  video resumes when the tab is shown again (2.98 Mb/s)
  ok  the sharer sees both viewers reported as watching
  ok  chat reaches everyone
  ok  Cy rejoins
  ok  a late joiner gets the ongoing share
  ok  a late joiner does not see chat from before they joined
  ok  Ben's share takes over from Ana's
  ok  Ana now sees Ben's screen
  ok  Cy now sees Ben's screen
  ok  stopping clears the screen for everyone

all checks passed
```
