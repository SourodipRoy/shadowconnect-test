import { pgTable, text, serial } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const rooms = pgTable("rooms", {
  id: serial("id").primaryKey(),
  roomId: text("room_id").notNull().unique(),
  createdAt: text("created_at").notNull()
});

export const insertRoomSchema = createInsertSchema(rooms).omit({
  id: true,
  createdAt: true
});

export type InsertRoom = z.infer<typeof insertRoomSchema>;
export type Room = typeof rooms.$inferSelect;

// ---------------------------------------------------------------------------
// WebRTC signaling protocol (browser <-> server, over the /ws WebSocket).
//
//   1. The browser sends { type: "join", roomId } as soon as the socket opens.
//   2. If the room already has two people the server answers { type: "room-full" }.
//   3. Otherwise everyone already in the room is told { type: "peer-joined" }.
//      That person creates the offer, so there is exactly one offer per pairing.
//   4. The server forwards offer / answer / ice-candidate messages to the other person.
// ---------------------------------------------------------------------------

/** Messages the browser sends to the server. */
export type ClientMessage =
  | { type: "join"; roomId: string }
  | { type: "offer" | "answer"; data: RTCSessionDescriptionInit }
  | { type: "ice-candidate"; data: RTCIceCandidateInit };

/** Messages the server sends to the browser. */
export type ServerMessage =
  | { type: "peer-joined" }
  | { type: "room-full" }
  | { type: "offer" | "answer"; data: RTCSessionDescriptionInit }
  | { type: "ice-candidate"; data: RTCIceCandidateInit };
