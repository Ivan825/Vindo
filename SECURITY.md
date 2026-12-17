# Security policy

## Reporting a vulnerability

Please do not open a public issue. Report it privately through GitHub:
**Security → Report a vulnerability** on
[github.com/Ivan825/Vindo](https://github.com/Ivan825/Vindo/security/advisories/new).

Include what you found, how to reproduce it, and the impact you expect. You
will get an acknowledgement within 3 working days and a status update at
least every 7 days until it is resolved. Fixed issues are credited in the
changelog unless you ask otherwise.

## Supported versions

Only the latest commit on `main` receives fixes.

## Scope

Of particular interest:

- joining or watching a room without its link, or learning which rooms
  exist from relay traffic;
- a message from a peer that runs script, changes the page, or crashes
  other peers (names, chat, signalling, reports);
- a peer that can make another peer share their screen, or keep receiving
  it after the share has stopped;
- anything that stores or sends user data somewhere other than the people
  in the room.

Out of scope: people in a room seeing each other's IP addresses (inherent
to peer-to-peer WebRTC, see the README's Privacy section), and anyone with
a room's link being able to join it (the link is the key).
