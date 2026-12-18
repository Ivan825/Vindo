# Self-hosting Vindo

Vindo builds to a folder of static files. There is nothing to run besides a
web server, and any static host works.

## Vercel

1. Fork [Ivan825/Vindo](https://github.com/Ivan825/Vindo), or use the
   *Deploy with Vercel* button in the README.
2. Import it at [vercel.com/new](https://vercel.com/new). Vercel reads
   [`vercel.json`](../vercel.json): build `npm run build`, output `dist`,
   plus cache and security headers.
3. Deploy. Every push to `main` redeploys.

Vercel's free plan is enough: the site is about 70 kB and Vercel never sees
the video, which goes between browsers.

## Other hosts

```sh
npm ci
npm run build
```

Upload `dist/` to Netlify, Cloudflare Pages, GitHub Pages, S3, nginx or
anything else that serves files. Rooms live in the `#` part of the address,
so no rewrites are needed.

If you set your own headers, keep these from `vercel.json`:

- `Permissions-Policy: display-capture=(self)`: without it, some browsers
  refuse screen capture;
- a `Content-Security-Policy` that allows `connect-src wss:` (the relays)
  and `media-src blob: mediastream:`.

## Settings

All optional, read at build time (Vite inlines `VITE_*` variables), so
redeploy after changing one. On Vercel: *Project → Settings → Environment
Variables*.

| Variable | Default | Notes |
| --- | --- | --- |
| `VITE_ICE_SERVERS` | none | JSON array of `RTCIceServer`, for TURN |
| `VITE_STUN_URLS` | `stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478` | Comma separated |
| `VITE_RELAY_URLS` | Trystero's built-in Nostr relays | Comma separated `wss://` URLs |
| `VITE_APP_ID` | `github.com/Ivan825/Vindo` | Peers only meet peers with the same app id |

Deployments with the same app id share rooms: a link from one Vindo site
works on another. Set your own `VITE_APP_ID` to keep yours separate.

## TURN

Two browsers usually connect directly, using STUN to learn their public
address. That fails when both sides are behind networks that block it:
some offices, universities, hotels and mobile carriers. Vindo then shows
*Could not connect to someone directly*.

A TURN server relays the traffic for those connections only. Direct
connections stay direct, so TURN costs nothing for the people who do not
need it. The trade-offs:

- **It is a server.** Someone runs it and pays for its bandwidth: a viewer
  using TURN sends the whole stream through it.
- **Its credentials are public.** Anything in `VITE_ICE_SERVERS` ends up in
  the page. Use credentials you are happy for your viewers to have, and a
  provider with usage limits.
- **It adds a hop**, so a few milliseconds of delay for relayed viewers.
  The connection panel (<kbd>I</kbd>) shows *via TURN relay* when that
  happens.

Vindo itself costs nothing to run: Vercel's free tier, public Nostr
relays, public STUN. TURN is the only part that can cost money, which is
why it is off unless you set it. If you never want a bill, leave it unset,
or choose a plan that stops at its limit rather than charging past it
(Metered's free Open Relay plan includes 20 GB a month; Cloudflare's TURN
includes 1,000 GB a month free, then charges $0.05/GB to the card on the
account).

Options: run [coturn](https://github.com/coturn/coturn) on a small VPS, or
use a hosted service with a free tier. Then:

```sh
VITE_ICE_SERVERS='[{"urls":["turn:turn.example.com:3478","turns:turn.example.com:5349"],"username":"vindo","credential":"change-me"}]'
```

Include a `turns:` URL on port 443 or 5349 if you can: it gets through
firewalls that only allow HTTPS.

## Your own relays

The handshake goes through public Nostr relays chosen by Trystero. To use
others, or your own (any Nostr relay works), set `VITE_RELAY_URLS`. List at
least three; Trystero publishes to several so that one being down does not
matter.
