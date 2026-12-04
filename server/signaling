import type { Server } from "http";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import type { ClientMessage, ServerMessage } from "@shared/schema";

/** The call screen has two video tiles, so a room holds at most two people. */
const MAX_PEERS_PER_ROOM = 2;

/**
 * How often every socket is pinged. A socket that did not answer the previous
 * ping is dropped, which frees its room slot. The pings also stop proxies from
 * closing a connection that is idle while someone waits for the other person.
 */
const HEARTBEAT_INTERVAL_MS = 15_000;

/** Offers, answers and ICE candidates are a few KB; anything bigger is not legitimate. */
const MAX_MESSAGE_BYTES = 128 * 1024;

const MAX_ROOM_ID_LENGTH = 64;
const SIGNALING_PATH = "/ws";

type TrackedSocket = WebSocket & { isAlive?: boolean };

/** Parses and validates a raw message. Returns null for anything malformed. */
function parseClientMessage(raw: RawData): ClientMessage | null {
  let message: any;
  try {
    message = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  if (typeof message !== "object" || message === null) return null;

  switch (message.type) {
    case "join": {
      const { roomId } = message;
      const valid =
        typeof roomId === "string" && roomId.length > 0 && roomId.length <= MAX_ROOM_ID_LENGTH;
      return valid ? { type: "join", roomId } : null;
    }
    case "offer":
    case "answer":
    case "ice-candidate": {
      const valid = typeof message.data === "object" && message.data !== null;
      // Only forward the fields we know about.
      return valid ? { type: message.type, data: message.data } : null;
    }
    default:
      return null;
  }
}

function send(ws: WebSocket, message: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

/**
 * WebRTC signaling. People who share a room ID exchange the offer / answer /
 * ICE candidates needed to set up a direct connection; video and audio never
 * pass through the server.
 */
export function setupSignaling(httpServer: Server): void {
  // "noServer" + a manual upgrade handler: a WebSocketServer attached directly to the
  // HTTP server would reject every other upgrade request, which silently broke
  // Socket.IO's WebSocket upgrade (chat) and Vite's hot-reload socket.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  httpServer.on("upgrade", (req, socket, head) => {
    const pathname = (req.url ?? "").split("?")[0];
    if (pathname !== SIGNALING_PATH) return; // Socket.IO / Vite handle their own upgrades

    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  const rooms = new Map<string, Set<WebSocket>>();
  const roomOf = new Map<WebSocket, string>();

  const join = (ws: WebSocket, roomId: string) => {
    if (roomOf.has(ws)) return; // already in a room

    const room = rooms.get(roomId) ?? new Set<WebSocket>();
    if (room.size >= MAX_PEERS_PER_ROOM) {
      send(ws, { type: "room-full" });
      ws.close();
      return;
    }

    room.add(ws);
    rooms.set(roomId, room);
    roomOf.set(ws, roomId);

    // Whoever is already here starts the call with the newcomer.
    room.forEach((peer) => {
      if (peer !== ws) send(peer, { type: "peer-joined" });
    });
  };

  const leave = (ws: WebSocket) => {
    const roomId = roomOf.get(ws);
    if (roomId === undefined) return;

    roomOf.delete(ws);
    const room = rooms.get(roomId);
    room?.delete(ws);
    if (room?.size === 0) {
      rooms.delete(roomId);
    }
  };

  wss.on("connection", (socket) => {
    const ws: TrackedSocket = socket;
    ws.isAlive = true;

    ws.on("pong", () => {
      ws.isAlive = true;
    });

    // Without an "error" listener a single corrupt frame would crash the whole server.
    ws.on("error", (err) => {
      console.error("WebSocket error:", err.message);
    });

    ws.on("close", () => leave(ws));

    ws.on("message", (raw) => {
      const message = parseClientMessage(raw);
      if (!message) return;

      if (message.type === "join") {
        join(ws, message.roomId);
        return;
      }

      // Only forward within the room this socket actually joined.
      const roomId = roomOf.get(ws);
      if (roomId === undefined) return;

      rooms.get(roomId)?.forEach((peer) => {
        if (peer !== ws) send(peer, message);
      });
    });
  });

  const heartbeat = setInterval(() => {
    wss.clients.forEach((client: TrackedSocket) => {
      if (client.isAlive === false) {
        client.terminate();
        return;
      }
      client.isAlive = false;
      client.ping();
    });
  }, HEARTBEAT_INTERVAL_MS);

  httpServer.on("close", () => clearInterval(heartbeat));
}
