import { useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface ChatMessage {
  username: string;
  message: string;
  /** Decided when the message is added, so two people with the same name are not mixed up. */
  isSelf: boolean;
}

export default function ChatSheet({ roomId, username }: { roomId: string; username: string }) {
  const socketRef = useRef<Socket | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");

  useEffect(() => {
    const socket = io({ path: "/socket.io" });
    socketRef.current = socket;

    // The server forgets a connection's rooms when it drops, so join again on every (re)connect.
    socket.on("connect", () => {
      socket.emit("join-room", roomId);
    });

    socket.on("chat-message", (msg: { username: string; message: string }) => {
      if (typeof msg?.message !== "string") return;
      setMessages((prev) => [...prev, { username: msg.username, message: msg.message, isSelf: false }]);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [roomId]);

  const sendMessage = () => {
    const message = input.trim();
    const socket = socketRef.current;
    if (!message || !socket) return;

    socket.emit("chat-message", { roomId, message, username });
    setMessages((prev) => [...prev, { username, message, isSelf: true }]);
    setInput("");
  };

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="secondary">Chat</Button>
      </SheetTrigger>
      <SheetContent side="right" className="flex flex-col">
        <SheetHeader>
          <SheetTitle>Chat</SheetTitle>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto mt-4 space-y-2 flex flex-col">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={
                "p-2 rounded max-w-xs break-words " +
                (m.isSelf
                  ? "bg-primary text-primary-foreground self-end"
                  : "bg-secondary text-secondary-foreground self-start")
              }
            >
              {m.message}
            </div>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Type a message" />
          <Button onClick={sendMessage}>Send</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
