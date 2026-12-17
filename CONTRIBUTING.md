# Contributing to Vindo

Thanks for helping. Vindo aims to be the simplest way to watch something
together with friends: open a link, and it works. Small, fast and honest
comes before more features.

## Start here

Issues labelled [good first
issue](https://github.com/Ivan825/Vindo/labels/good%20first%20issue) are
scoped for a first pull request. If none fits, these are always open:

- **Try it on your setup.** Run a room between two different machines or
  networks (home Wi-Fi and a phone hotspot, say), press <kbd>I</kbd> on the
  viewer, and open an issue with the browser, OS, codec, resolution, delay
  and loss you saw. Reports from Firefox, Safari, Windows and Linux are
  especially useful. Done when the issue is filed.
- **Improve the phone layout.** Open a room
  on a phone, find something awkward, fix it in `src/styles.css`. Done
  when `npm run check` passes and the PR has a before and after screenshot.
- **Add a unit test for an edge case.** `src/lib/` is pure functions; pick
  one and add the case you think is missing to `tests/`. Done when the test
  fails before your change (if it was a bug) and passes after.

## Ground rules

- **No servers, no storage.** Vindo stays a static page. Anything that
  needs a backend, an account or a database is out of scope; anything that
  would store user data is a bug.
- **Measure performance changes.** If a change touches encoding, codecs,
  the jitter buffer or bitrates, include `npm run e2e` output from before
  and after in the pull request.
- **Honest docs.** The README lists only what works. Unfinished work is
  marked *planned*.
- **Small commits** with messages that say what changed and why, in the
  style of the existing history: `media: …`, `ui: …`, `docs: …`.

## Development

```sh
npm ci
npm run dev        # http://localhost:5173, open it in two windows
npm run check      # typecheck, unit tests, build
npm run e2e        # end-to-end, needs Chrome and internet
```

- `src/lib/` holds pure logic with unit tests in `tests/`.
- `src/net/` holds everything WebRTC.
- `src/ui/` builds the page with a tiny DOM helper; text always goes in
  with `textContent`.

Before opening a pull request, run `npm run check`, and `npm run e2e` if
you changed anything under `src/net/` or `src/lib/quality.ts`.
