<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.svg">
    <img src="brand/logo-light.svg" alt="Vindo" width="295">
  </picture>
</p>

<p align="center"><b>Pull up a chair. Watch together.</b><br>
One shared screen with its sound, plus chat, straight from browser to browser.<br>
No accounts, no servers of its own, nothing stored.</p>

<p align="center">
  <a href="https://github.com/Ivan825/Vindo/actions/workflows/ci.yml"><img src="https://github.com/Ivan825/Vindo/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache--2.0-blue" alt="Apache-2.0"></a>
  <img src="https://img.shields.io/badge/backend-none-F0A35E" alt="No backend">
  <img src="https://img.shields.io/badge/bundle-70%20kB%20gzipped-8C7C6A" alt="70 kB gzipped">
</p>

<p align="center">
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FIvan825%2FVindo&project-name=vindo&repository-name=vindo"><img src="https://vercel.com/button" alt="Deploy your own Vindo with Vercel"></a>
</p>

<p align="center">
  <a href="#deploy-your-own">Deploy your own</a> ·
  <a href="#use-it">Use it</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#latency-quality-and-bandwidth">Performance</a> ·
  <a href="#run-it-locally">Run locally</a> ·
  <a href="docs/how-it-works.md">Architecture</a> ·
  <a href="docs/performance.md">Measurements</a>
</p>

---

Vindo is a room for watching something together. Open a link, type your
name, and you are in. One person shares a browser tab, a window or the whole
screen with its sound; everyone else watches and chats. It is a static web
page: there is no Vindo server, no database and no sign-in. Rooms exist only
while people are in them, and the chat disappears when you leave.

**There is no official Vindo website.** Everyone runs their own copy: one
click on the button above gives you a free Vercel deployment with your own
link in about a minute, and you send that link to your friends. Copies on
different sites can still share rooms.

<p align="center">
  <img src="docs/screenshots/room.png" alt="A Vindo room: Arjun shares a night scene at 1080p, the connection panel shows 1080p at 29 fps in hardware-encoded H.264 with no loss, and four friends chat on the right" width="860">
</p>

> **Early, and working.** Everything listed below is built and covered by
> the unit tests or by the end-to-end test in [`e2e/room.mjs`](e2e/room.mjs),
> which runs three real Chrome instances through the public relays. Limits
> are listed [plainly at the end](#limitations).

## Use it

1. [Deploy your own copy](#deploy-your-own) (once), open it and press
   **Start a room**. You get a link like
   `https://your-vindo.vercel.app/#k7mq-x2pd-a9tf`.
2. Send the link to your friends. Opening it asks for a name, which is what
   the chat shows.
3. Press **Share your screen**. For a film with sound, play it in a browser
   tab and share that tab with **Also share tab audio** turned on.

Anyone in the room can share; starting a share takes over from whoever was
sharing, as in a meeting. Viewers can watch and chat from phones; sharing
needs a desktop browser.

| Shortcut | What it does |
| --- | --- |
| <kbd>F</kbd> or double-click | Full screen. Chat messages float over the picture |
| <kbd>Enter</kbd> | Jump to the chat box (in full screen, opens one over the picture) |
| <kbd>M</kbd> | Mute or unmute |
| <kbd>C</kbd> | In full screen, hide or show the chat messages over the picture |
| <kbd>I</kbd> | Connection details: resolution, frame rate, codec, bitrate, delay, loss, route. The sharer sees them for every viewer |

## What you get

- **Screen and sound, no camera or microphone.** Tab, window or full-screen
  capture with stereo audio. Voice-call processing (echo cancellation, noise
  suppression, automatic gain) is turned off, because it damages music and
  film sound.
- **Chat that only lives in the room.** Messages travel peer to peer and
  are held in memory. People who join later do not see earlier messages, and
  leaving or reloading clears them. Links in messages are clickable.
- **Chat that floats above your film.** The sharer usually watches in
  another tab. *Pop out* moves the chat into a small always-on-top window
  (Document Picture-in-Picture, Chrome and Edge), and Vindo offers it the
  moment you start sharing. While you are in another tab, the tab title
  counts unread messages.
- **Live or Smooth.** *Live* plays with as little delay as the connection
  allows. *Smooth* adds half a second of buffer, enough for lost packets to
  be resent before they are due, so a shaky connection stutters less. Vindo
  suggests Smooth if your connection struggles for several seconds.
- **Film or Text.** The sharer says what kind of content is on screen.
  *Film* keeps the frame rate and gives up sharpness under pressure; *Text*
  keeps slides and code sharp and gives up frames.
- **Who is watching how.** The people list shows each viewer's resolution,
  round-trip time and connection health, so the sharer can see who is
  struggling.
- **A room that feels like one.** Warm lamplight colours, soft chat bubbles,
  a glow behind the screen. All of it is plain CSS with the device's own
  fonts: no images or web fonts to download, nothing competing with the
  picture for bandwidth.

<p align="center">
  <img src="docs/screenshots/landing.png" alt="The Vindo home page: Pull up a chair. Watch together." width="420">
  &nbsp;
  <img src="docs/screenshots/phone.png" alt="A Vindo room on a phone: the picture on top, controls under it, chat below" width="180">
</p>

## How it works

```mermaid
flowchart LR
  R[("Public Nostr relays<br/>handshake only, encrypted")]
  S["Sharer's browser"]
  V1["Viewer"]
  V2["Viewer"]
  R -. find each other .- S
  R -. find each other .- V1
  R -. find each other .- V2
  S == "screen + sound<br/>(own connection per viewer)" ==> V1
  S == "screen + sound" ==> V2
  S <-- "names, chat" --> V1
  V1 <-- "names, chat" --> V2
  S <-- "names, chat" --> V2
```

- **Finding each other.** Browsers cannot connect directly until they have
  exchanged connection details. Vindo uses [Trystero](https://github.com/dmotz/trystero)
  to do that exchange through public Nostr relays. The room code is used as
  the password, so the handshake is encrypted before it reaches a relay and
  relay operators cannot read it or tell rooms apart. This is the only part
  that touches anyone else's server, and it lasts a few seconds.
- **Everything else is direct.** Names, chat and "who is sharing" go over
  WebRTC data channels between the browsers. The screen goes from the sharer
  to each viewer over its own WebRTC media connection, negotiated over those
  same data channels. Nothing passes through a server.
- **One connection per viewer** is what lets Vindo fit each copy to its
  viewer: its own congestion control, its own resolution, its own codec.
  A friend on hotel Wi-Fi gets a lower bitrate without affecting anyone else.
- **Who shares** is decided with a Lamport counter, not clocks: whoever
  started last wins on every screen, even if someone's clock is wrong.

More detail, including the message protocol: [docs/how-it-works.md](docs/how-it-works.md).

## Latency, quality and bandwidth

Each of these was measured, not assumed. The tests write the sharer's
clock into the shared picture as black and white blocks, and a beep into
the sound on every whole second; viewers read both back from what they
actually play. So the delays below are the whole path: capture, encode,
network, jitter buffer, decode.

| | Result (Chrome 159, M2 MacBook Air, three viewers) |
| --- | --- |
| Share pressed to first picture | **0.5–0.7 s** |
| Delay on a clean link, median | picture **~60 ms**, sound **~85 ms** |
| Delay on Wi-Fi-like jitter and 1% loss | picture **~120 ms**, sound **~117 ms**, no freezes, no creep |
| 5% packet loss (one viewer) | **no freezes** (was 3 per 30 s), picture ~230 ms |
| Every network path cut mid-stream (one viewer) | picture live again in **< 3 s** (was 10-12 s) |
| Three viewers on one 3 Mb/s home upload | **3 freezes** per 30 s (was 24), picture ~370 ms (was ~715) |
| Sharer's CPU, 1080p to three viewers | **~50%** of one core with the hardware encoder (software VP9: ~210%) |
| Viewer in a normal window | 360–480p at **~1.0 Mb/s**, instead of 1080p at ~4.4 Mb/s |
| Viewer whose tab is hidden | **~230 kb/s**, sound only |

Every network figure comes from [`e2e/bench.mjs`](e2e/bench.mjs), which
puts each media connection through an emulated network (delay, jitter,
bursty loss, capacity limits, a shared home upload). Before and after
numbers, and how to run it: [docs/performance.md](docs/performance.md).

What produces those numbers:

- **Sound and picture are never dragged behind each other.** Browsers
  lip-sync by holding back whichever stream is ahead, without limit;
  measured over Wi-Fi-like conditions, that let delay creep from ~100 ms
  towards a second and stretched the sound while the picture recovered
  lost packets. Vindo sends them as separate streams and lines them up
  itself, within limits: the picture waits up to 400 ms for slow
  (Bluetooth) headphones, the sound waits at most 100 ms for a struggling
  picture, and small offsets nobody can notice are left alone.
- **The hardware encoder, without the wait.** Each viewer has their own
  encoder on the sharer's machine, so encoding is paid per viewer. Vindo
  uses the machine's hardware encoder (H.265, H.264 or AV1) when there is
  one. The first one a browser opens takes about 6 s to start, so shares
  begin instantly in VP9 while it warms up, then switch over seamlessly.
- **Each viewer gets only the pixels it shows.** Every viewer reports the
  size of its picture in device pixels; the sharer encodes that viewer's
  copy at the smallest standard height that fills it, at sizes hardware
  encoders accept. Going full screen steps up within a second.
- **Hidden tabs get sound only.** If a viewer switches tabs, the sharer
  stops encoding video for them; it resumes when they come back.
  Picture-in-picture counts as visible.
- **Bitrate caps follow the codec and the picture size.** A 1080p film is
  capped at 6 Mb/s in H.264 terms, less with more efficient codecs, scaled
  down for smaller pictures. Congestion control picks the actual rate
  below the cap, moment by moment.
- **A sharp start.** WebRTC normally starts at 300 kb/s and climbs for
  several seconds. Vindo asks Chrome to start at 1.5 Mb/s.
- **Sound that survives loss.** Opus in stereo at up to 112 kb/s, with
  in-band FEC, no silence suppression, and RED, which repeats each packet
  inside the next. At 5% bursty loss, under 1% of the sound had to be
  concealed.
- **Lost video is resent in time.** NACK and retransmission repair lost
  packets, and while a link is losing them, each viewer's buffer grows to
  just over one round trip so the copies arrive before they are due. At 5%
  loss that took freezes from 3 per 30 s to none, for ~60 ms more delay
  while the loss lasts; on a clean link it costs nothing.
- **One upload, shared fairly.** Every viewer has their own connection,
  and on a home upload they used to crowd each other out until everyone
  froze. The sharer now splits one budget between them, cutting it the
  moment round trips rise on most connections at once. Three viewers on a
  3 Mb/s upload: 24 freezes per 30 s became 3, and the delay halved.
- **A changed network is recovered in place.** Browsers take about 8 s to
  notice a dead connection. Each viewer notices within 1.5 s and the
  sharer finds a new route without starting over: when every network path
  was cut mid-stream, the picture was live again in under 3 s, against
  10-12 s before.

## Deploy your own

Vindo is a static site. Anyone can host a copy, for free, and copies can
talk to each other.

**Vercel, in one click (free plan is enough)**

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FIvan825%2FVindo&project-name=vindo&repository-name=vindo)

1. Press the button and sign in to Vercel with GitHub.
2. Vercel copies Vindo into a new repository on your account and deploys
   it. No settings to fill in.
3. You get a link like `https://vindo-yourname.vercel.app`. That is your
   Vindo; send room links from it to your friends.

[`vercel.json`](vercel.json) sets the build and the security headers.

To pick up later improvements: the button makes a plain copy, so pull
from this repository into it (`git pull https://github.com/Ivan825/Vindo
main`) and push; Vercel redeploys. If you would rather update with one
click, **fork** this repository instead, import the fork at
[vercel.com/new](https://vercel.com/new), and use GitHub's *Sync fork*
button when you want the latest.

Your deployment is yours: it is not listed anywhere, and this repository
does not link to it. Vercel never sees the video, which goes straight
between browsers, so the free plan's bandwidth is not touched by watching.

**Anywhere else** (Netlify, Cloudflare Pages, GitHub Pages, any web server):

```sh
npm ci
npm run build      # the site is now in dist/
```

Upload `dist/`. Room links use the `#` part of the address, so no rewrite
rules are needed on any host.

**Settings** are optional build-time variables; see
[`.env.example`](.env.example).

| Variable | What it is for |
| --- | --- |
| `VITE_ICE_SERVERS` | TURN servers, as JSON, for friends behind strict firewalls |
| `VITE_STUN_URLS` | STUN servers, comma separated (default: Google and Cloudflare) |
| `VITE_RELAY_URLS` | Nostr relays for the handshake (default: Trystero's list) |
| `VITE_APP_ID` | Change it to keep your deployment's rooms separate from everyone else's |

Most home and mobile connections connect directly. Some office, campus and
carrier networks block direct connections; for those, add a TURN server.
How to do that, and what it costs: [docs/self-hosting.md](docs/self-hosting.md#turn).

## Run it locally

Needs Node 22 or newer.

```sh
git clone https://github.com/Ivan825/Vindo.git && cd Vindo
npm ci
npm run dev        # http://localhost:5173
```

Open the link in two browser windows to try a room by yourself.

```sh
npm run check      # typecheck, unit tests, production build
npm run e2e        # three real Chrome instances: share, watch, chat, take over, measure
```

`npm run e2e` needs Google Chrome (set `CHROME_PATH` if it is not in the
usual place) and internet access to reach the relays. `HEADED=1` shows the
browsers.

## Privacy

- **Nothing is stored by Vindo, because there is nowhere to store it.**
  Your browser keeps your last name, volume and Live/Smooth choice in local
  storage so you do not retype them. That is all.
- **Relays** see an encrypted handshake and your IP address while you
  connect. They cannot read the handshake or tell which room it is for.
- **People in your room** see your name and, as with any peer-to-peer call,
  your IP address. If that matters, use a TURN relay or a VPN.
- **Chat and the screen are encrypted in transit** (DTLS and SRTP, as in
  every WebRTC call) and go only to the people in the room.
- **The room link is the key.** Anyone with it can join, so share it like
  you would share a door code.

## Browser support

| | Watch and chat | Share | Share with sound |
| --- | --- | --- | --- |
| Chrome, Edge, Brave, Arc (desktop) | Yes | Yes | Tab audio everywhere; whole-screen audio on Windows and ChromeOS |
| Firefox (desktop) | Yes | Yes | No (Firefox does not capture audio) |
| Safari (macOS) | Yes | Yes | No |
| Phones and tablets | Yes | No | No |

## Limitations

- **The sharer uploads one copy per viewer.** That is what keeps the delay
  low and lets each copy fit its viewer, but a sharer with 10 Mb/s of upload
  and five viewers in full screen will see quality drop (Vindo shares the
  upload out so that it drops evenly instead of freezing). Rooms are meant for
  a handful of friends; past about eight viewers, expect it to strain.
- **Direct connections can fail.** Without a TURN server, two people behind
  strict firewalls may not connect at all. Vindo says so when it happens.
- **The handshake depends on public relays.** Trystero spreads it over
  several, so one being down does not matter, but if all are unreachable no
  one can join. You can point Vindo at your own relays.
- **Delay figures are from one machine.** The end-to-end test runs every
  browser on one computer, so it measures Vindo's own delay, not your
  network's. Real rooms add the one-way network delay between sharer and
  viewer.
- **Protected streams may show black.** Some streaming sites block screen
  capture of their video. That is the site's choice and Vindo cannot change
  it.

## Compare it yourself

[`/stopwatch.html`](public/stopwatch.html) on any Vindo deployment measures
the real delay of any screen share on one computer: open its clock in a
tab, share that tab in Vindo, Meet, Zoom, Discord or Teams, watch it as
the viewer, and point the stopwatch at the viewer's window. It reports
the delay, frame rate and freezes, after taking off its own measuring
time. Same computer, same network, same content: a fair comparison, and
nothing leaves the page.

## Documentation

- [How it works](docs/how-it-works.md): architecture, the protocol between peers, how sharing is decided
- [Performance](docs/performance.md): what was measured, how, and how to reproduce it
- [Self-hosting](docs/self-hosting.md): deploying, settings, TURN
- [Changelog](CHANGELOG.md)

## Contributing

Bug reports and pull requests are welcome; start with
[CONTRIBUTING.md](CONTRIBUTING.md). Security issues go through
[SECURITY.md](SECURITY.md), not public issues.

## Licence

[Apache 2.0](LICENSE). Vindo uses [Trystero](https://github.com/dmotz/trystero)
(MIT) for finding peers.
