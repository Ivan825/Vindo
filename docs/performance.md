# Performance

How Vindo's delay, smoothness, picture and bandwidth were measured, the
results, and how to reproduce them. Everything here was measured with
Chrome 159 on an M2 MacBook Air; numbers on other machines will differ,
the comparisons should not.

## Two test rigs

**[`e2e/room.mjs`](../e2e/room.mjs)** is the end-to-end check: the
production build, three Chrome instances in one room, connecting through
the real public relays, served with the production security headers. It
checks behaviour (sharing, adaptation, chat, takeover) and measures
delay on a perfect local link.

**[`e2e/bench.mjs`](../e2e/bench.mjs)** measures behaviour on bad
networks. Every media packet between sharer and viewer goes through a UDP
proxy ([`e2e/netem.mjs`](../e2e/netem.mjs)); the bench rewrites ICE
candidates in the page so there is no other way through. The proxy adds,
per direction:

| Profile | Sharer → viewer | Viewer → sharer |
| --- | --- | --- |
| `good` | 5 ms | 5 ms |
| `wifi` | 12 ms ± 10 ms jitter, 1% loss in bursts of ~2 | same |
| `lossy` | 30 ms ± 8 ms, 5% loss in bursts of ~2 | 30 ms ± 8 ms, 2% loss |
| `slow` | 25 ms ± 5 ms, 2.5 Mb/s with a 400 ms queue | 25 ms |
| `home` | 20 ms ± 6 ms, 0.5% loss; all viewers share one 6 Mb/s upload with a 300 ms queue | 20 ms |
| `bad` | 60 ms ± 20 ms, 3% loss in bursts of ~3, 1.5 Mb/s, 300 ms queue | 60 ms ± 20 ms, 2% loss |
| `home-tight` | as `home`, but the shared upload is 3 Mb/s | 20 ms |

Jitter delays packets without reordering them, as a real queue does.
The sharer and the viewers run in separate Chrome processes.

Both rigs time the picture the same way: every frame of the fake screen
carries the sender's clock as 24 black and white blocks, and the viewer
reads them back out of the frame its `<video>` element is showing. The
bench also times the sound: a beep starts on every whole second of the
sender's clock, and an `AudioWorklet` on the viewer finds each onset to
the sample. Both machines share one clock, so these are true
glass-to-glass delays. The audio figure leaves out the output device's
own latency (see [Lip sync](#lip-sync) for why that matters), and test
sound goes to a silent output.

Caveats: all browsers share one machine's CPU, which is harsher on the
sharer than a real room; and runs vary, so the tables give medians of
several 30-second runs with three viewers.

## Results

### Before and after

The same bench, old behaviour (`?sync=native&codec=VP9`) against the
current build. Median of two 30 s runs, three viewers each.

| Network | Picture p50 / p95 | Sound p50 | Freezes per 30 s | Sharer CPU |
| --- | --- | --- | --- | --- |
| good | 58 / 78 → 62 / 89 ms | 84 → 86 ms | 0 → 0 | 176% → **81%** |
| wifi | 125 / 151 → 123 / 146 ms | 127 → 117 ms | 0 → 0 | 161% → **69%** |
| lossy | 159 / 281 → 172 / **224** ms | 148 → **128** ms | 1 → 3 | 162% → **62%** |
| slow | 171 / 266 → 168 / **194** ms | 200 → 199 ms | 0 → 0 | 157% → **70%** |
| home | 225 / 495 → **169 / 197** ms | 250 → **185** ms | 2 → 1 | 143% → **58%** |
| bad | 364 / 771 → 389 / 539 ms | 373 → 330 ms | 6 → 6 | 133% → **62%** |

(`bad` varies the most between runs; its row is from the four-run
comparison below.) Bitrate fell too: on `lossy`, 5.0 → 2.6–2.8 Mb/s for
the same picture size, because H.265 needs fewer bits than VP9.

### Lip sync

The largest single fix. Browsers keep audio and video from one stream in
sync by holding back whichever is ahead, without limit. Measured on the
`wifi` profile with sync left to Chrome, the picture's delay crept from
~100 ms to ~250 ms over 30 s, and in one run to a second, with 10 s of
frozen picture and the sound held back by a second to match. With the
streams decoupled, both arrived within ~10 ms of each other and stayed
there (picture 123 ms, sound ~130 ms, median of three runs).

The same mechanism chases headphone latency. This Mac's Bluetooth
headphones report 192 ms of output latency; with them, Chrome held the
picture back ~200 ms even on a perfect link. That part is right (the
lips should match what you hear), so Vindo keeps it, but bounded: see
[how it works](how-it-works.md#7-lip-sync).

### Encoders

Each viewer has their own encoder on the sharer's machine. 1080p30 to
three viewers, whole sharer browser:

| Codec | Sharer CPU | Bitrate | Picture delay |
| --- | --- | --- | --- |
| **H.265, hardware** | **50%** | **4.1 Mb/s** | 67 ms |
| H.264, hardware | 50% | 5.4 Mb/s | 68 ms |
| VP9, software | 209% | 4.7 Mb/s | 63 ms |
| VP8, software | 220%, fell to 26 fps | 4.4 Mb/s | 64 ms |
| AV1, software | 332% | 3.4 Mb/s | 102 ms |

Under loss, four 30 s runs each, same build, only the codec differs:

| | H.265 | VP9 |
| --- | --- | --- |
| `lossy` picture p50 / p95 | 168 / 218 ms | 167 / 215 ms |
| `lossy` freezes per 30 s | 2 (388 ms) | 1 (221 ms) |
| `bad` freezes per 30 s | 6 (1.9 s) | 5 (1.4 s) |
| `lossy` bitrate | 2.6 Mb/s | 4.4 Mb/s |
| Sharer CPU | 62–71% | 140–168% |

VP9 rides out heavy loss slightly better (about one more short freeze
per 30 s at 5% loss); H.265 costs 40% less bandwidth and less than half
the CPU. A sharer playing a film on a laptop has little CPU to spare, and
an overloaded sharer stutters for everyone, so hardware goes first.
`?codec=VP9` on the sharer's address forces VP9.

Two things about hardware encoders, both measured:

- **The first one takes ~6 s to start** (5.9 s headed or headless, then
  ~0.1 s for every one after it). The first build of Vindo offered H.264
  first and measured 10.7 s to the first picture; this is why. Shares now
  start in VP9 (0.5–0.7 s) while a throwaway connection warms the
  hardware encoder, then switch over without a gap.
- **The switch itself is invisible to viewers.** Sampling a viewer's
  screen every 100 ms across the switch found no blank or unreadable
  frame. The sharer's own preview can go blank for about a second at that
  moment (Chrome's GPU process is busy starting the encoders); the shared
  tab itself is not affected.
- **macOS's HEVC encoder refuses odd sizes** (853×480 and 1512×823 fail,
  852×480 and 1512×822 work), and Chrome then uses another codec for the
  rest of the page. Vindo picks scale factors that give even sizes.

### Sound

At 5% bursty loss, with RED and in-band FEC, 0.7–0.9% of the sound had
to be concealed. Two things that did not help, measured and dropped:

- **10 ms Opus packets** reached viewers 10–15 ms sooner but doubled the
  concealed sound under loss (1.6% instead of 0.8%) and raised it on
  Wi-Fi. Available as `?ptime=10`.
- **More RED redundancy** (two or three earlier packets per packet) made
  no difference; Chrome appears to send one either way. Audio NACK did
  not help either.

### Local link (e2e/room.mjs)

| | Result |
| --- | --- |
| Peers find each other through the relays | 2.5–7.4 s |
| Share pressed to first picture | 0.4–1.0 s |
| Glass-to-glass delay, median | 43–66 ms |
| First second of picture | ~1.5 Mb/s (start bitrate) |
| Viewer window 900×700 (picture ≈ 360 lines) | 360p at ~1.0 Mb/s |
| Viewer window 2400×1500 | 1080p at ~4.4 Mb/s |
| Viewer tab hidden | ~227 kb/s (stereo Opus + RED, no video) |
| Tab shown again | video back within 3 s |

### Loss buffer and recovery

Measured on the same machine on battery in Low Power Mode, one viewer
(fewer browsers competing for the throttled CPU), hardware H.265 in every
run, medians of 3 runs of 30 s. `lossbuf=0` is the build without the loss
buffer.

| Network | Without | With the loss buffer |
| --- | --- | --- |
| `wifi` picture p50 / p95 | 113 / 147 ms | 120 / 158 ms (within run-to-run noise) |
| `wifi` freezes | 0 | 0 |
| `lossy` picture p50 / p95 | 169 / 249 ms | 233 / 266 ms |
| `lossy` freezes per 30 s | 3 (784 ms) | **0** |
| `bad` picture p50 / p95 | 405 / 615 ms | 487 / **572** ms |
| `bad` frozen time per 30 s | 1327 ms | **797 ms** |

The first version also started on single bad seconds, which cost Wi-Fi
~50 ms for nothing (0 freezes either way); it now waits for loss to
average 2% over a few seconds, or for a freeze that comes with loss.

Recovery when every network path dies silently 8 s into a run (`MOVE=8
NET=good`), time until a frame captured after the cut is on screen:

| | Picture live again |
| --- | --- |
| Before (wait for the browser, then start over) | not within the remaining 16 s |
| ICE restart once Chrome reports `disconnected` | 9.6-12.2 s |
| **ICE restart once the viewer sees 1.5 s of nothing** | **2.7-2.8 s** (3 of 3 runs) |

The second-by-second trace (`TIMELINE=1`) showed where the time went:
Chrome took about 8 s to report `disconnected`, and when the path came
back the sharer flushed 8 s of queued video (22 Mb in one second), which
the viewer had to discard before a fresh keyframe.

### Shared upload

Three viewers, plugged in, medians of 2 runs of 30 s. `budget=0` is the
build without the shared budget (each connection on its own).

| | `home-tight` (3 Mb/s shared) without → with | `home` (6 Mb/s shared) without → with |
| --- | --- | --- |
| Freezes per 30 s | 24 (11.8 s frozen) → **3 (1.5 s)** | 1 → 0 |
| Picture p50 / p95 | 715 / 1416 → **367 / 720** ms | 171 / 389 → 173 / 346 ms |
| Sound p50 | 657 → **424** ms | 229 → 186 ms |
| Video packets lost | 11-16% → **1.4-2%** | 0.5% → 0.5% |
| Round trip | ~330 → **~80** ms | ~60 → ~80 ms |

On `bad`, where each viewer has its own slow, lossy line rather than a
shared one, the two builds were within run-to-run noise (4 and 6 freezes).

### Text

`TEXT=static` and `TEXT=scroll` share a page of 15 px code-like text in
Text mode; the viewer redraws exactly the page that was sent for each
frame's stamp and scores the received picture as PSNR on brightness
(higher is sharper). One viewer at 1080p, plugged in:

| Codec | Still text | Scrolling text | Bitrate | Sharer CPU |
| --- | --- | --- | --- | --- |
| **H.265, hardware** | **49.6 dB** | **50.5 dB** | 0.66-0.70 Mb/s | 37-41% |
| VP9, software | 47.6 dB | 49.3 dB | 0.56-0.66 Mb/s | 43-56% |
| AV1, software | 46.9 dB | 48.6 dB | 0.38-0.47 Mb/s | 38-56% |

Software VP9 and AV1 have screen-content modes that hardware encoders
lack, so they were expected to win on text. They did not: the hardware
encoder spends a few more bits and arrives sharpest, so Text mode keeps
the same codec order. What did change is the ceiling: up to 1440 lines
in Text mode at High, which this 1080-line test does not exercise.

### The stopwatch (any app)

`public/stopwatch.html` measures any screen share from the outside, so
Vindo can be compared with Meet, Zoom, Discord or Teams on the same
computer, network and content. Its clock tab draws the time as black and
white cells between a magenta and a cyan marker on every frame; its
reader captures the viewer's window, finds the markers, and takes the
stamp from the time it reads it. On one computer both use the same clock,
so the result is the whole path, plus the reader's own capture, which
*Calibrate* measures by reading the clock tab directly and takes off
(9 ms here, every frame read at 60 fps).

Vindo through it, plugged in, a real tab capture of the clock (not the
bench's fake screen), sharer and viewer in separate Chrome instances, 30 s:

| | Result |
| --- | --- |
| Delay median / worst 5% / max | 57 / 59 / 69 ms, ~9 ms of it the reader's own |
| New frames per second | 29.5 (the capture runs at 30) |
| Freezes | 0 |

Measuring another app is the same: share the clock tab in it, join as
the viewer in another window, point the reader at that window.

On Low Power Mode itself: with three viewers and the sharer in one
throttled laptop, runs that stayed on software VP9 froze many times a
minute even on a clean link, while runs on the hardware encoder were
smooth. Starting the hardware encoder early matters most on exactly the
machines that have the least to spare.

## Reproduce

```sh
npm ci
npm run build
npm run e2e                    # MEASURE_SECONDS=30 for a longer measurement
CODEC=AV1 npm run e2e          # force a codec
HEADED=1 npm run e2e           # watch the browsers

npm run bench                                  # every network profile, once
NET=wifi,lossy REPEAT=3 npm run bench          # chosen profiles, repeated
LAB="sync=native&codec=VP9;" npm run bench     # compare against the old behaviour
TIMELINE=1 NET=wifi npm run bench              # second-by-second buffers and losses
MOVE=8 NET=good npm run bench                  # cut every path at 8 s, time the recovery
TEXT=scroll DPR=2 VIEWERS=1 npm run bench      # share scrolling text, score its sharpness
VIEWERS=3 NET=home-tight LAB=";budget=0" npm run bench   # shared upload, with and without the budget
```

`LAB` takes `;`-separated sets of diagnostic URL switches; an empty entry
is the default build. The switches: `codec=` (force a video codec),
`sync=native` (the browser's own lip sync), `ptime=` (Opus packet length),
`svc=` (a scalability mode such as `L1T3`), `lossbuf=0` (no loss buffer),
`buf=` (a fixed extra buffer in ms instead), `restart=0` (no ICE restart
on a stall or `disconnected`), `budget=0` (no shared upload budget). Other variables: `VIEWERS`,
`BENCH_SECONDS`, `DPR` (device pixel ratio, 2 for 1080p pictures),
`VERBOSE`, `STARTUP` (frame-by-frame start of a share), `SAME` (all in one
browser), `HEADED`.

## Raw output

The latest `e2e/room.mjs` run:

```
room e2e-4j6f2cdm
  ok  three people found each other through the relays (2.1 s)
  ok  the empty-room panel is hidden while a share plays
  ok  both viewers see Ana's screen (0.4 s to first picture)
  ok  the shared stream carries audio
measuring for 20 s…
  glass-to-glass delay: median 44 ms, p90 63 ms, min 17 ms (77 samples)
  picture 856x482 @ 30 fps, H264, 1.48 Mb/s, loss 0.00%, rtt 0 ms
  ok  clock stamps decoded from the video
  ok  an efficient codec is in use (got H264)
  first second of picture: 1.70 Mb/s
  small window: 360p at 1.01 Mb/s; large window: 1080p at 4.44 Mb/s
  ok  a smaller window is sent fewer pixels
  ok  a large window gets full 1080p
  tab hidden: 227 kb/s
  ok  a hidden tab receives sound only
  ok  video resumes when the tab is shown again (2.92 Mb/s)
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
