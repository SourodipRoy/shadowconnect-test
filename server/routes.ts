import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "http";
import { randomInt } from "crypto";
import { storage } from "./storage";
import { setupSignaling } from "./signaling";
import { setupChat } from "./chat";

/** Express 4 ignores rejected promises, so hand them to the error middleware. */
const asyncHandler =
  (handler: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };

/** 6-digit room ID (the ID is the only thing protecting a room, so use a secure random source). */
const generateRoomId = () => randomInt(100000, 1000000).toString();

export async function registerRoutes(app: Express): Promise<Server> {
  const httpServer = createServer(app);
  setupSignaling(httpServer);
  setupChat(httpServer);

  app.post(
    "/api/rooms",
    asyncHandler(async (_req, res) => {
      let roomId: string;
      do {
        roomId = generateRoomId();
      } while (await storage.getRoomByRoomId(roomId));

      await storage.createRoom({ roomId });
      res.json({ roomId });
    })
  );

  app.get(
    "/api/rooms/:roomId",
    asyncHandler(async (req, res) => {
      const room = await storage.getRoomByRoomId(req.params.roomId);
      if (!room) {
        res.status(404).json({ message: "Room not found" });
        return;
      }
      res.json(room);
    })
  );

  return httpServer;
}
