# What changed in this version

Every item below was reproduced in a real browser (two simulated users with fake camera and
microphone) against the original code first, and re-tested against this version. The look of the
site is unchanged: the rendered HTML of every screen is identical apart from the one-class
change noted under "Deliberate changes".

## Bugs fixed

**Server**
- One malformed chat message from anyone crashed the whole server. Chat events are now validated.
- One corrupt WebSocket packet crashed the whole server. Every socket now has an error handler,
  and oversized messages are refused.
- Anyone could push messages into rooms they had not joined (call signaling and chat). Messages now
  only travel inside the room the sender joined.
- Chat's WebSocket connection was rejected by the signaling server, so chat silently ran on slow
  HTTP polling (and Vite's live-reload socket failed in dev). Fixed.
- Dead connections were never detected and stayed "in" the room. A heartbeat (every 15 seconds) now removes them.
- The error handler re-threw every error after answering. It now just logs server errors.
- Room-ID uniqueness was checked against the wrong list and IDs came from `Math.random`.
  It now checks the room storage and uses a secure random number.
- Port was hard-coded; `PORT` is now respected (default is still 5000).

**Call screen**
- A third person joining destroyed the call for the other two. They now see "Room is full".
- After a page refresh or re-join, the refreshed person saw "Waiting for peer..." forever and
  mute / video icons stopped updating. Each new person now gets a fresh connection.
- Mute or video-off pressed before the other person arrived was never shown to them (and threw an error).
- Switching camera left the old camera and a second microphone running, and mute stopped working.
- Screen share: the browser's own "Stop sharing" button opened the picker again instead of stopping;
  the label stayed on "(Screen Sharing)"; camera / mic were leaked; "video off" stopped working afterwards.
- Leaving the call never closed the signaling connection, and leaving while the camera permission
  prompt, a camera switch or the screen picker was still open left the camera / screen capture running.
- Joining and re-joining now follows one simple rule (the person already in the room starts the call), so two connection attempts can no longer cross each other and deadlock.
- Data from the other person is validated before it is shown.

**Chat**
- Two people with the same name saw each other's messages as their own.
- After a dropped connection (or a server restart) chat stayed dead until both people reloaded.
- Long words overflowed the message bubble.

**Home page**
- "Room ID copied" was shown even when copying failed.
- A name with leading spaces gave a blank avatar letter.

## Deliberate changes (the only visible differences)
- A third person gets a "Room is full" message instead of breaking the call.
- The camera-switch button is disabled while sharing the screen (it used to corrupt the sharing state).
- The screen-share button stays usable while sharing even if video is off, so sharing can always be stopped.
- Chat bubbles break long words (`break-words`).

## Clean-up
- `room.tsx`: all call logic reorganised (same screen, same buttons, same classes).
- `webrtc.ts`: the connection / signaling / data channel logic is now one `PeerSession` class.
- Server split into `signaling.ts`, `chat.ts` and `routes.ts`; shared message types in `shared/schema.ts`.
- Removed 17 unused packages left over from the Replit template (passport, express-session,
  memorystore, connect-pg-simple, @neondatabase/serverless, framer-motion, react-icons, date-fns, ...).
- Removed unused variables / imports.

## Noticed but left alone (would change behaviour)
- Pressing Enter does not send a chat message; the chat does not scroll to new messages.
- The 404 page still shows the template text "Did you forget to add the page to the router?",
  and `index.html` has no `<title>`.
- Only a STUN server is configured (see README for TURN).
- Someone without a camera or microphone cannot join (both are requested together).
- When the other person leaves, their last frame and name stay on screen until you leave too.
- The 6-digit room ID is the only protection; rooms are never deleted until the server restarts.
