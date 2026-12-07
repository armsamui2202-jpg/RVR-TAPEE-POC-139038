# RVR TAPEE POC 139038 — Server Update

## Included
- Main channel `139038` and five subchannels: incident, fire, rescue, coordination, control.
- Per-channel member roster and online counts.
- PTT floor control: only one member may transmit in a channel at a time.
- Targeted WebRTC offer/answer/ICE signaling between members in the same channel.
- Client-side buffering for ICE candidates that arrive before the remote description.
- Responsive Thai radio interface; root URL (`/`) opens the radio screen.

## Run locally
1. Install Node.js 18 or newer.
2. In this folder run `npm install`.
3. Run `npm start`.
4. Open `http://localhost:3000`.

Microphone access requires HTTPS in production (or localhost during local testing). For reliable audio across mobile networks, configure a TURN server in `public/radio.html`; the included public STUN server alone cannot guarantee connectivity on every carrier or NAT.

## Deploy to Render
- Build command: `npm install`
- Start command: `npm start`
- Environment: Node
- Keep the service on a persistent web service (not a static site).

## Important operational note
This is a mesh WebRTC design: every participant sends audio directly to other participants in the same channel. It is suitable for a small group test, but bandwidth and device load rise as the number of simultaneous members grows. For larger deployments, use an SFU media server and a TURN service. The PTT lock is in-memory and resets when the server restarts; multiple server instances require shared state (for example Redis).
