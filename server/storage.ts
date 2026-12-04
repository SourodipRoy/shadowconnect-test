import type { Room, InsertRoom } from "@shared/schema";

export interface IStorage {
  createRoom(room: InsertRoom): Promise<Room>;
  getRoomByRoomId(roomId: string): Promise<Room | undefined>;
}

export class MemStorage implements IStorage {
  /** Rooms keyed by their public 6-digit room ID. */
  private rooms = new Map<string, Room>();
  private nextId = 1;

  async createRoom(insertRoom: InsertRoom): Promise<Room> {
    const room: Room = {
      id: this.nextId++,
      ...insertRoom,
      createdAt: new Date().toISOString()
    };
    this.rooms.set(room.roomId, room);
    return room;
  }

  async getRoomByRoomId(roomId: string): Promise<Room | undefined> {
    return this.rooms.get(roomId);
  }
}

export const storage = new MemStorage();
