# How Vindo works

Vindo is a static page. Everything below happens inside the browsers of the
people in a room; the only outside service involved is a set of public
Nostr relays, used for a few seconds while people find each other.

## The pieces

| File | What it does |
| --- | --- |
| [`src/net/session.ts`](../src/net/session.ts) | One person's membership of a room: presence, chat, who is sharing, and the media connections that follow |
| [`src/net/broadcaster.ts`](../src/net/broadcaster.ts) | The sharer's side: one outgoing media connection per viewer, each with its own encoding settings |
| [`src/net/receiver.ts`](../src/net/receiver.ts) | The viewer's side: one incoming connection, jitter-buffer targets, lip sync, stats, recovery |
| [`src/net/warmup.ts`](../src/net/warmup.ts) | Finds the hardware video encoder and starts it ahead of time |
| [`src/net/capture.ts`](../src/net/capture.ts) | Asks the browser for a screen, window or tab with its sound |
| [`src/lib/quality.ts`](../src/lib/quality.ts) | Codec order, per-viewer resolution and bitrate |
| [`src/lib/sdp.ts`](../src/lib/sdp.ts) | The SDP edits Vindo makes: Opus stereo, video start bitrate, codec order |
| [`src/lib/avsync.ts`](../src/lib/avsync.ts) | Lip sync with limits, in place of the browser's own |
| [`src/lib/share.ts`](../src/lib/share.ts) | Deciding who is sharing |
| [`src/lib/chat.ts`](../src/lib/chat.ts) | Validating and de-duplicating chat messages |
| [`src/ui/`](../src/ui) | The page: home, name prompt, room |

## 1. Joining a room

The room code is the part of the address after `#`. It never reaches the
web server hosting Vindo, because browsers do not send the `#` part.

`Session` calls Trystero's `joinRoom` with:

- `appId`, so only Vindo peers meet (configurable with `VITE_APP_ID`);
- `password: roomCode`, so the handshake is encrypted (AES-GCM, key derived
  with PBKDF2) before it is published to a relay, and relay operators can
  neither read it nor tell rooms apart;
- `identity: 'none'`, so Trystero keeps no identity in the browser between
  visits.

Trystero publishes to several relays at once and opens a WebRTC data
channel to each peer it finds. From then on, the relays are not used.

## 2. Messages between peers

All of these travel over the data channels, never through a relay.

| Action | Sent by | Contents |
| --- | --- | --- |
| `hello` | everyone, to each new peer and after a rename | protocol version, name, and the current share if the sender is the sharer |
| `chat` | the writer, to everyone | id, name, text (up to 1000 characters), time |
| `share` | the sharer | `{on: true, claim}` when starting, `{on: false, sid}` when stopping |
| `sig` | sharer and one viewer | media negotiation, see below |
| `report` | each viewer, every 2 s | how they are watching: state, height, frame rate, round trip, health |

Every incoming message is validated (`isSignal`, `isClaim`,
`validateMessage`, `cleanName`) before it is used, and text is always put
on the page with `textContent`, never as HTML.

There is no chat history sync: a message reaches the people in the room
when it is sent, and no one else, ever.

## 3. Who is sharing

Only one person shares at a time, and starting a share takes over. To make
every browser agree on who that is without a server, a share is a *claim*
`{peerId, sid, seq}`:

- `seq` is a Lamport counter: a new claim takes one more than the highest
  `seq` its sender has seen;
- a claim beats another if its `seq` is higher, or, for equal `seq`, if its
  `peerId` sorts higher.

That is a total order, so two people pressing *Share* at the same moment
end with the same winner on every screen, regardless of message order or
anyone's clock ([`tests/share.test.ts`](../tests/share.test.ts)). A sharer
who sees a claim beating its own stops sharing and says who took over.

## 4. Media: one connection per viewer

When a viewer learns of a share (from `share` or from the sharer's
`hello`), it asks for the stream with a `sig` message `{t: 'req'}`. The
sharer then builds a dedicated `RTCPeerConnection` for that viewer:

1. **Transceivers** are send-only: one video, and one audio if the capture
   has sound. They belong to two separate streams, so the browser does not
   tie their delays together (see [Lip sync](#7-lip-sync)).
2. **Codec order** comes from `videoCodecOrder`: a hardware encoder first
   (AV1, then H.265, then H.264, whichever the sharer's machine has, asked
   through WebCodecs), otherwise VP9, then VP8, AV1, H.264, H.265. Among
   H.264 variants, High profile goes first. Nothing is removed, so the
   viewer's browser can always pick something it decodes. Audio prefers
   RED over Opus.
3. **Offer** goes to the viewer, which answers. Before applying the answer,
   the sharer edits it (`tuneOpus`, `setVideoStartBitrate`):
   - `stereo=1;sprop-stereo=1`: the answer's Opus line is what tells Chrome
     the receiver wants stereo; without it, Chrome sends mono;
   - `maxaveragebitrate`, `useinbandfec=1`, `usedtx=0`;
   - `x-google-start-bitrate=1500` on video codecs.
4. **ICE candidates** trickle both ways over `sig`.
5. **Encoding settings** are applied with `setParameters` and re-applied
   whenever something changes: the viewer's picture size, the negotiated
   codec (read from stats once connected), or the sharer's Film/Text and
   quality choices.

The viewer reports its picture size in device pixels and whether the page
is visible (`{t: 'view', w, h, visible}`), whenever that changes, debounced
by 250 ms. `videoEncoding` turns that into the settings for that viewer:

```
shown height  = min(w / sourceWidth, h / sourceHeight) × sourceHeight
sent height   = smallest of 360, 480, 540, 720, 900, 1080, 1440 ≥ 0.95 × shown,
                capped at the preset (1080/720/480) and the source
scale         = source height / sent height
max bitrate   = base[preset][mode] × codec factor × (sent / preset height)^1.5,
                at least 250 kb/s
active        = visible
```

Snapping to standard heights means dragging a window around does not
reconfigure the encoder on every pixel. In Text mode at High, the ceiling
is 1440 lines (and the capture up to 2560×1600), so small type on a large
screen keeps its strokes.

### Sharing the upload

Each viewer's connection runs its own congestion control, and nothing in
the browser coordinates them. On a home upload they all push until the
modem's queue is full: round trips rise for everyone at once, packets
drop at the full queue, and every picture freezes. So once a second the
sharer reads each link's video send rate and round trip (`getStats`) and
runs `nextBudget` (`src/lib/budget.ts`):

- **Round trip 100 ms or more above its best on most links at once**: a
  shared queue is building. The total is cut to 85% of what is being sent
  (never below 600 kb/s), then held for 2 s while the queue drains.
- **Every link within 40 ms of its best**: the total grows by 6% a second
  (at least 100 kb/s), and stops limiting once it reaches the sum of the
  viewers' own caps.
- **One viewer slow on its own**: left to that link's own control. Loss
  alone is not a signal either; on a lossy Wi-Fi every viewer loses
  packets independently.

The total is split in proportion to each viewer's own cap (its picture
size and codec), and a viewer that cannot use its share passes it on. A
single viewer is never limited. `?budget=0` turns it off.

### The hardware encoder

Each viewer has their own encoder on the sharer's machine, so encoding is
paid once per viewer. In software that is expensive: VP9 at 1080p to
three viewers took two full cores on an M2 MacBook Air; the hardware H.265
encoder did the same for half a core. But the first hardware encoder a
browser opens takes about 6 s to produce a frame (about 0.1 s for every
one after it).

So when someone presses Share, `warmUpEncoder` opens a throwaway
connection from the page to itself, with the hardware codec and a blank
picture, while they are still choosing what to share. The share starts at
once in software (VP9). As soon as the warm-up has produced a frame, the
sharer renegotiates each viewer's connection with the hardware codec
first (`Broadcaster.useHardware`); the picture carries on in VP9 until the
first hardware frame arrives, so there is no gap. Only the sharer warms
up: while Chrome starts a hardware encoder, it also holds up starting
decoders, which would delay a viewer's picture.

## 5. Recovery

- If a viewer's request gets no offer within 4 s, it asks again.
- If nothing at all arrives for 1.5 s while sound or picture should be
  flowing, the viewer asks the sharer for an ICE restart (a `restart`
  signal). Chrome itself takes about 8 s to call such a connection
  `disconnected`; a laptop that moved networks would otherwise sit frozen
  all that time while the sharer queued frames it could not send. The
  restart finds a new route over the existing connection, so the codec,
  encoder and picture carry on: measured with `MOVE=8` in `e2e/bench.mjs`,
  the picture is live again 2.7-2.8 s after every path dies, against
  10-12 s when waiting for the browser.
- The sharer also restarts ICE by itself after 2 s `disconnected`, on
  `failed`, and when its own device comes back `online`; at most three
  restarts per incident, renewed after a quiet minute.
- A connection still not back 8 s after dropping is thrown away; the
  viewer asks for a fresh one after 1.5 s.
- If the sharer leaves or closes the tab, everyone's stage clears.

## 6. Playback

The viewer's `<video>` plays with sound if the browser allows it. If the
browser wants a click first, it plays muted and shows *Tap to turn on
sound*.

`Live` leaves the jitter buffer to WebRTC's own adaptive logic (as little
delay as the network allows), plus a loss buffer (`src/lib/lossbuf.ts`):
a lost video packet is recovered by asking for it again, which takes one
round trip, and if the copy arrives after its frame is due the picture
freezes, often until the next keyframe. So while a link is losing packets
(loss averaging 2% or more over a few seconds, or a freeze together with
loss), the viewer raises `jitterBufferTarget` on both receivers to the
round-trip time plus 80 ms, at most 350 ms. It never shrinks while the
loss lasts, and drains by 25 ms a second once the link has been clean for
8 s. The fixed buffers that told us the size (3 viewers, sharer in Low
Power Mode, freezes per 30 s): at 5% loss and an 80 ms round trip, none 11,
+150 ms 3; at 3% loss and 200 ms, none 9, +150 ms 9, +300 ms 3.

`Smooth` adds a fixed 500 ms to `jitterBufferTarget` on both audio and video
receivers (or `playoutDelayHint` on older Chrome), which covers a resend
round trip on almost any link, at the cost of being half a second behind.

## 7. Lip sync

Browsers line up audio and video from the same stream by holding back
whichever is ahead, without limit. Measured over an emulated Wi-Fi link,
that turned every video hiccup into held-back sound: delay crept from about
100 ms to a second, with seconds of frozen picture. It also holds the
picture back to match Bluetooth headphones, which take 150-250 ms to play
sound, and then keeps chasing them.

Vindo sends sound and picture as separate streams, which turns that off,
and each viewer lines them up itself once a second (`nextHold`):

```
late = sound jitter buffer + output device latency − picture jitter buffer
```

(The rest of the path, capture to jitter buffer, takes the same time for
both within a few milliseconds, measured.) Output latency comes from an
idle `AudioContext` on the default device.

- Sound up to 60 ms after its picture, or up to 20 ms before it, is left
  alone: people do not notice it (ITU-R BT.1359), so nothing waits.
- Sound later than that, lasting 5 s (headphones): the picture is held
  back, up to 400 ms.
- Sound earlier than that, lasting 5 s (the picture is recovering lost
  packets): the sound is held back, but by 100 ms at most. Beyond that the
  sound stays on time.
- A hold that is no longer needed is let go of at once.

The holds are applied through `jitterBufferTarget`, in steps of at most
60 ms per second, on top of the Live or Smooth base. `?sync=native` turns
this off and restores the browser's own sync, for comparison.
