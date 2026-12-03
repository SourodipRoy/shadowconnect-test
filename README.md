# ShadowConnect

One-to-one video calls with screen sharing, camera switching and text chat. One person creates a
6-digit room ID and shares it; the other person joins with it. Video and audio travel directly
between the two browsers (WebRTC); the server only helps them find each other.

## Run it

```bash
npm install
npm run dev                  # development  ->  http://localhost:5000
npm run build && npm start   # production
npm run check                # type-check
```

- The server listens on port **5000**, or on `PORT` if the hosting platform sets one.
- Browsers only allow camera and microphone on **HTTPS** (or `localhost`), so deploy behind HTTPS.

## Where things are

| File | What it does |
| --- | --- |
| `server/signaling.ts` | WebRTC signaling over `/ws` (max. 2 people per room, heartbeat, input validation) |
| `server/chat.ts` | Text chat (Socket.IO) |
| `server/routes.ts` | `POST /api/rooms`, `GET /api/rooms/:roomId` |
| `server/storage.ts` | In-memory room storage |
| `client/src/lib/webrtc.ts` | `PeerSession` (connection, data channel, re-joining) and camera / screen helpers |
| `client/src/pages/room.tsx` | The call screen |
| `client/src/pages/home.tsx` | Create / join a room |
| `shared/schema.ts` | Room schema and the signaling message types |

## Good to know

- Rooms live in memory, so restarting the server forgets them.
- A room holds two people (`MAX_PEERS_PER_ROOM` in `server/signaling.ts`); a third person is told the room is full.
- Only a STUN server is configured. On some networks (many mobile connections, strict office Wi-Fi) a
  direct connection is impossible and a **TURN server** is needed. If people get stuck on
  "Waiting for peer...", add one to `RTC_CONFIGURATION` in `client/src/lib/webrtc.ts`.
