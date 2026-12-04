import type { Server } from "http";
import { Server as IOServer } from "socket.io";

const MAX_ROOM_ID_LENGTH = 64;

interface ChatPayload {
  roomId: string;
  message: string;
  username: string;
}

function isRoomId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ROOM_ID_LENGTH;
}

function isChatPayload(value: unknown): value is ChatPayload {
  if (typeof value !== "object" || value === null) return false;
  const payload = value as Record<string, unknown>;
  return (
    isRoomId(payload.roomId) &&
    typeof payload.message === "string" &&
    typeof payload.username === "string"
  );
}

/** Text chat between the people in a room (Socket.IO). */
export function setupChat(httpServer: Server): void {
  const io = new IOServer(httpServer, { path: "/socket.io" });

  io.on("connection", (socket) => {
    socket.on("join-room", (roomId: unknown) => {
      // A connection belongs to one room (its own private room counts as the first entry).
      if (isRoomId(roomId) && socket.rooms.size <= 1) {
        socket.join(roomId);
      }
    });

    socket.on("chat-message", (payload: unknown) => {
      // Ignore malformed events (they used to crash the server) and
      // messages aimed at rooms this connection never joined.
      if (!isChatPayload(payload) || !socket.rooms.has(payload.roomId)) return;

      socket.to(payload.roomId).emit("chat-message", {
        message: payload.message,
        username: payload.username
      });
    });
  });
}
