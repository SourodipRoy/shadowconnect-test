import type { ClientMessage, ServerMessage } from "@shared/schema";

const RTC_CONFIGURATION: RTCConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
};

/** Status each person shares with the other one over the data channel. */
export interface PeerState {
  username: string;
  isMuted: boolean;
  isVideoOff: boolean;
  localCircleColor?: string;
}

/** Parses a data-channel message. Returns null unless it is a well-formed status message. */
function parsePeerState(raw: unknown): PeerState | null {
  try {
    const data = JSON.parse(String(raw));
    if (
      data?.type !== "state" ||
      typeof data.username !== "string" ||
      typeof data.isMuted !== "boolean" ||
      typeof data.isVideoOff !== "boolean"
    ) {
      return null;
    }
    return {
      username: data.username,
      isMuted: data.isMuted,
      isVideoOff: data.isVideoOff,
      localCircleColor: typeof data.localCircleColor === "string" ? data.localCircleColor : undefined
    };
  } catch {
    return null;
  }
}

function parseServerMessage(raw: unknown): ServerMessage | null {
  try {
    const message = JSON.parse(String(raw));
    return typeof message === "object" && message !== null ? (message as ServerMessage) : null;
  } catch {
    return null;
  }
}

export interface PeerSessionOptions {
  roomId: string;
  /**
   * The stream to send. It is read every time a connection is (re)built, so it
   * must always return the tracks that should be sent right now.
   */
  getLocalStream: () => MediaStream;
  onRemoteStream: (stream: MediaStream) => void;
  /** The other person's name / mute / video status arrived. */
  onPeerState: (state: PeerState) => void;
  /** The data channel is ready: send our own status now. */
  onChannelOpen: () => void;
  /** The room already has two people in it. */
  onRoomFull: () => void;
}

/**
 * One call: the signaling WebSocket, the RTCPeerConnection and the data channel
 * used to exchange mute / video / name status.
 *
 * When a newcomer arrives, the person who was already in the room creates the
 * offer, so two offers can never cross. A connection that was already used
 * cannot be reused for a new person (for example after a page refresh), so a
 * fresh one is built; that is what makes the data channel and the status
 * exchange work again after a re-join.
 */
export class PeerSession {
  private pc: RTCPeerConnection;
  private readonly ws: WebSocket;
  private channel: RTCDataChannel | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private messageQueue: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(private readonly options: PeerSessionOptions) {
    this.pc = this.createPeerConnection();

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    this.ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    this.ws.onopen = () => this.sendSignal({ type: "join", roomId: options.roomId });
    this.ws.onmessage = (event) => {
      const message = parseServerMessage(event.data);
      if (message) this.enqueue(message);
    };
  }

  /** Shares our status with the other person (once the data channel is open). */
  sendState(state: PeerState): void {
    if (this.channel?.readyState !== "open") return; // they get it as soon as the channel opens
    this.channel.send(JSON.stringify({ type: "state", ...state }));
  }

  /** Swaps the video that is being sent (camera <-> screen) without renegotiating. */
  async replaceVideoTrack(track: MediaStreamTrack): Promise<void> {
    const sender = this.pc.getSenders().find((s) => s.track?.kind === "video");
    await sender?.replaceTrack(track);
  }

  /** Hangs up and releases the connection and the signaling socket. */
  close(): void {
    if (this.closed) return;
    this.closed = true;

    this.ws.onmessage = null;
    if (this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.onopen = () => this.ws.close();
    } else {
      this.ws.close();
    }
    this.pc.close();
  }

  // -------------------------------------------------------------------------

  private createPeerConnection(): RTCPeerConnection {
    const pc = new RTCPeerConnection(RTC_CONFIGURATION);
    const localStream = this.options.getLocalStream();
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

    // A replaced connection must not call back into the session any more.
    const isCurrent = () => pc === this.pc;

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (stream && isCurrent()) this.options.onRemoteStream(stream);
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && isCurrent()) {
        this.sendSignal({ type: "ice-candidate", data: event.candidate.toJSON() });
      }
    };

    pc.ondatachannel = (event) => {
      if (isCurrent()) this.attachChannel(event.channel);
    };

    return pc;
  }

  private rebuildPeerConnection(): void {
    const previous = this.pc;
    this.pc = this.createPeerConnection();
    this.channel = null;
    this.pendingCandidates = [];
    previous.close();
  }

  /** True while the connection has not been used for any negotiation yet. */
  private isPristine(): boolean {
    return (
      this.pc.signalingState === "stable" && !this.pc.localDescription && !this.pc.remoteDescription
    );
  }

  private attachChannel(channel: RTCDataChannel): void {
    this.channel = channel;

    channel.onmessage = (event) => {
      const state = parsePeerState(event.data);
      if (state) this.options.onPeerState(state);
    };

    // A channel received from the other side may already be open.
    if (channel.readyState === "open") {
      this.options.onChannelOpen();
    } else {
      channel.onopen = () => this.options.onChannelOpen();
    }
  }

  private sendSignal(message: ClientMessage): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  /** Signaling messages are handled strictly one after another. */
  private enqueue(message: ServerMessage): void {
    this.messageQueue = this.messageQueue
      .then(() => this.handleMessage(message))
      .catch((err) => {
        if (!this.closed) console.error("WebRTC signaling error:", err);
      });
  }

  private async handleMessage(message: ServerMessage): Promise<void> {
    if (this.closed) return;

    switch (message.type) {
      case "peer-joined":
        // Someone new arrived and we were here first, so we start the call.
        await this.sendOffer();
        break;

      case "room-full":
        this.options.onRoomFull();
        break;

      case "offer":
        await this.acceptOffer(message.data);
        break;

      case "answer":
        if (this.pc.signalingState === "have-local-offer") {
          await this.pc.setRemoteDescription(message.data);
          await this.flushPendingCandidates();
        }
        break;

      case "ice-candidate":
        if (this.pc.remoteDescription) {
          await this.addIceCandidate(message.data);
        } else {
          this.pendingCandidates.push(message.data); // wait for the offer / answer
        }
        break;
    }
  }

  private async sendOffer(): Promise<void> {
    // A connection that was used before (an earlier person, or an offer nobody answered) is replaced.
    if (!this.isPristine()) this.rebuildPeerConnection();

    const pc = this.pc;
    // Created before the offer so the data channel is part of the negotiation.
    this.attachChannel(pc.createDataChannel("username"));

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.sendSignal({ type: "offer", data: offer });
  }

  private async acceptOffer(offer: RTCSessionDescriptionInit): Promise<void> {
    // An offer means a new person arrived. A connection that was already used
    // belongs to the previous person, so start again from a clean one.
    if (!this.isPristine()) this.rebuildPeerConnection();

    const pc = this.pc;
    await pc.setRemoteDescription(offer);
    await this.flushPendingCandidates();

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    this.sendSignal({ type: "answer", data: answer });
  }

  private async flushPendingCandidates(): Promise<void> {
    const candidates = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const candidate of candidates) {
      await this.addIceCandidate(candidate);
    }
  }

  private async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    try {
      await this.pc.addIceCandidate(candidate);
    } catch (err) {
      // One unusable candidate must not abort the whole negotiation.
      console.warn("Ignoring ICE candidate:", err);
    }
  }
}

// Helper function to start screen sharing
export async function startScreenShare(): Promise<MediaStream> {
  return await navigator.mediaDevices.getDisplayMedia({
    video: {
      displaySurface: "monitor", // Prefer full screen
      // `logicalSurface` is not yet part of the TypeScript DOM lib, so cast to any
      ...({ logicalSurface: true } as any),
      cursor: "always"
    },
    audio: true
  });
}

/**
 * Opens the other camera (front <-> back) and returns its video track. The
 * microphone is left alone. The caller swaps the track in and stops the old one.
 */
export async function switchCamera(currentTrack: MediaStreamTrack): Promise<MediaStreamTrack> {
  const currentFacingMode = currentTrack.getSettings().facingMode;

  // Toggle between front and back cameras
  const newFacingMode = currentFacingMode === "user" ? "environment" : "user";

  const newStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: newFacingMode }
  });

  return newStream.getVideoTracks()[0];
}
