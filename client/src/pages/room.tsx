import { useEffect, useRef, useState } from "react";
import { useParams, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Mic, MicOff, Video, VideoOff, Phone, Monitor, CameraIcon } from "lucide-react";
import { PeerSession, startScreenShare, switchCamera } from "@/lib/webrtc";
import { cn } from "@/lib/utils";
import ChatSheet from "@/components/chat-sheet";

type FacingMode = "user" | "environment";

const randomCircleColor = () => `hsl(${Math.random() * 360}, 70%, 60%)`;

/** "user" / "environment" for phone cameras; undefined for most desktop webcams. */
function getFacingMode(track: MediaStreamTrack | null | undefined): FacingMode | null {
  const mode = track?.getSettings().facingMode;
  return mode === "user" || mode === "environment" ? mode : null;
}

export default function Room() {
  const { roomId } = useParams<{ roomId: string }>();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const username = new URLSearchParams(window.location.search).get("username") || "Anonymous";

  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [facingMode, setFacingMode] = useState<FacingMode | null>(null);
  const [localCircleColor] = useState(randomCircleColor); // color of the avatar circle shown when our video is off
  const [remote, setRemote] = useState(() => ({
    username: "",
    isMuted: false,
    isVideoOff: false,
    circleColor: randomCircleColor()
  }));

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const session = useRef<PeerSession | null>(null);

  // Everything that has to be released when the call ends.
  const micTrack = useRef<MediaStreamTrack | null>(null);
  const cameraTrack = useRef<MediaStreamTrack | null>(null);
  const screenStream = useRef<MediaStream | null>(null);
  /** What is being sent right now: the microphone plus the camera (or the shared screen). */
  const outgoingStream = useRef<MediaStream | null>(null);

  /** Latest mute / video flags, readable from callbacks created before the latest render. */
  const flags = useRef({ isMuted: false, isVideoOff: false });

  /** False once the page is left, so slow async work (pickers, cameras) does not start anything new. */
  const isActive = useRef(true);

  const shareLocalState = () => {
    session.current?.sendState({
      username,
      isMuted: flags.current.isMuted,
      isVideoOff: flags.current.isVideoOff,
      localCircleColor
    });
  };

  useEffect(() => {
    isActive.current = true;
    let cancelled = false;

    const start = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true
        });

        // The user left while the browser was still asking for permission.
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        micTrack.current = stream.getAudioTracks()[0] ?? null;
        cameraTrack.current = stream.getVideoTracks()[0] ?? null;
        outgoingStream.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
        setFacingMode(getFacingMode(cameraTrack.current));

        session.current = new PeerSession({
          roomId,
          getLocalStream: () => outgoingStream.current ?? stream,
          onRemoteStream: (remoteStream) => {
            if (remoteVideoRef.current) {
              remoteVideoRef.current.srcObject = remoteStream;
            }
          },
          onPeerState: (state) => {
            setRemote((previous) => ({
              username: state.username,
              isMuted: state.isMuted,
              isVideoOff: state.isVideoOff,
              circleColor: state.localCircleColor || previous.circleColor
            }));
          },
          onChannelOpen: shareLocalState,
          onRoomFull: () => {
            toast({
              title: "Room is full",
              description: "This room already has two participants",
              variant: "destructive"
            });
            navigate("/");
          }
        });
      } catch (err) {
        console.error("Could not start the call:", err);
        if (!cancelled) {
          toast({
            title: "Media Error",
            description: "Could not access camera or microphone",
            variant: "destructive"
          });
        }
      }
    };

    start();

    return () => {
      cancelled = true;
      isActive.current = false;
      session.current?.close();
      session.current = null;

      micTrack.current?.stop();
      cameraTrack.current?.stop();
      screenStream.current?.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      micTrack.current = null;
      cameraTrack.current = null;
      screenStream.current = null;
      outgoingStream.current = null;
    };
  }, [roomId]);

  const toggleMute = () => {
    const mic = micTrack.current;
    if (!mic) return;

    const muted = !isMuted;
    mic.enabled = !muted;
    flags.current.isMuted = muted;
    setIsMuted(muted);
    shareLocalState();
  };

  const toggleVideo = () => {
    const track = outgoingStream.current?.getVideoTracks()[0];
    if (!track) return;

    const videoOff = !isVideoOff;
    track.enabled = !videoOff;
    flags.current.isVideoOff = videoOff;
    setIsVideoOff(videoOff);
    shareLocalState();
  };

  /** Sends `track` to the other person (and shows it locally) in place of the current video. */
  const switchOutgoingVideo = async (track: MediaStreamTrack) => {
    track.enabled = !flags.current.isVideoOff;
    await session.current?.replaceVideoTrack(track);

    const stream = new MediaStream(
      [micTrack.current, track].filter((t): t is MediaStreamTrack => t !== null)
    );
    outgoingStream.current = stream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
    }
  };

  const reportScreenShareError = (err: unknown) => {
    console.error("Screen share error:", err);
    toast({
      title: "Screen Share Error",
      description: "Could not share screen. Please make sure to select a screen to share.",
      variant: "destructive"
    });
  };

  // Only touches refs, so it is safe to call from the browser's "Stop sharing" button as well.
  const stopScreenShare = async () => {
    const shared = screenStream.current;
    const camera = cameraTrack.current;
    if (!shared || !camera) return; // already stopped

    screenStream.current = null;
    try {
      await switchOutgoingVideo(camera); // back to the camera
    } finally {
      shared.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      setFacingMode(getFacingMode(camera));
      setIsScreenSharing(false);
    }
  };

  const startSharingScreen = async () => {
    const shared = await startScreenShare();
    if (!isActive.current) {
      shared.getTracks().forEach((track) => track.stop()); // the user left while the picker was open
      return;
    }
    const screenTrack = shared.getVideoTracks()[0];

    try {
      if (!screenTrack) throw new Error("The shared screen has no video track");
      await switchOutgoingVideo(screenTrack);
    } catch (err) {
      shared.getTracks().forEach((track) => track.stop());
      throw err;
    }

    screenStream.current = shared;
    // Fired when the user clicks the browser's own "Stop sharing" button.
    screenTrack.onended = () => {
      stopScreenShare().catch(reportScreenShareError);
    };

    setFacingMode(null);
    setIsScreenSharing(true);
  };

  const toggleScreenShare = async () => {
    try {
      if (isScreenSharing) {
        await stopScreenShare();
      } else {
        await startSharingScreen();
      }
    } catch (err) {
      reportScreenShareError(err);
    }
  };

  const handleCameraSwitch = async () => {
    const current = cameraTrack.current;
    if (!current || isVideoOff || isScreenSharing) return;

    let next: MediaStreamTrack | undefined;
    try {
      next = await switchCamera(current);
      if (!isActive.current) {
        next.stop(); // the user left while the camera was opening
        return;
      }
      await switchOutgoingVideo(next);
      cameraTrack.current = next;
      current.stop(); // release the camera we just left
      setFacingMode(getFacingMode(next));
    } catch (err) {
      next?.stop();
      console.error("Camera switch error:", err);
      toast({
        title: "Camera Switch Error",
        description: "Could not switch camera. Make sure you have multiple cameras available.",
        variant: "destructive"
      });
    }
  };

  const endCall = () => {
    navigate("/"); // leaving the page releases the camera, microphone and connection (see the effect above)
  };

  return (
    <div className="min-h-screen bg-background p-4 flex flex-col">
      <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="relative aspect-video overflow-hidden p-0 bg-transparent">
          <div className="absolute inset-0 flex items-center justify-center">
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className={cn("w-full h-full object-cover", isVideoOff && "hidden")}
              style={{ transform: facingMode === "user" ? "scaleX(-1)" : "none" }}
            />
            {isVideoOff && (
              <div className="w-full h-full flex items-center justify-center">
                <div
                  className="w-32 h-32 rounded-full flex items-center justify-center text-4xl font-bold text-white"
                  style={{ backgroundColor: localCircleColor }}
                >
                  {username.charAt(0).toUpperCase()}
                </div>
              </div>
            )}
          </div>

          <div className="absolute bottom-4 left-4 text-sm text-white bg-black/50 px-2 py-1 rounded flex items-center gap-2">
            You {isScreenSharing && "(Screen Sharing)"}
            {isMuted && <MicOff className="w-4 h-4" />}
            {isVideoOff && <VideoOff className="w-4 h-4" />}
          </div>
        </Card>
        <Card className="relative aspect-video overflow-hidden p-0 bg-transparent">
          <div className="absolute inset-0 flex items-center justify-center">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className={cn("w-full h-full object-cover", remote.isVideoOff && "hidden")}
            />
            {remote.isVideoOff && (
              <div className="w-full h-full flex items-center justify-center">
                <div
                  className="w-32 h-32 rounded-full flex items-center justify-center text-4xl font-bold text-white"
                  style={{ backgroundColor: remote.circleColor }}
                >
                  {(remote.username || "Anonymous").charAt(0).toUpperCase()}
                </div>
              </div>
            )}
          </div>

          <div className="absolute bottom-4 left-4 text-sm text-white bg-black/50 px-2 py-1 rounded flex items-center gap-2">
            {remote.username || "Waiting for peer..."}
            {remote.isMuted && <MicOff className="w-4 h-4" />}
            {remote.isVideoOff && <VideoOff className="w-4 h-4" />}
          </div>
        </Card>
      </div>
      <div className="fixed bottom-8 left-1/2 -translate-x-1/2 flex gap-4 bg-secondary p-4 rounded-full shadow-lg">
        <ChatSheet roomId={roomId} username={username} />
        <Button
          variant={isMuted ? "destructive" : "secondary"}
          size="icon"
          onClick={toggleMute}
          className="hover:bg-secondary-foreground/10 active:bg-secondary-foreground/20"
        >
          {isMuted ? <MicOff /> : <Mic />}
        </Button>
        <Button
          variant={isVideoOff ? "destructive" : "secondary"}
          size="icon"
          onClick={toggleVideo}
          className="hover:bg-secondary-foreground/10 active:bg-secondary-foreground/20"
        >
          {isVideoOff ? <VideoOff /> : <Video />}
        </Button>
        <Button
          variant={isScreenSharing ? "destructive" : "secondary"}
          size="icon"
          onClick={toggleScreenShare}
          disabled={isVideoOff && !isScreenSharing}
          className="hover:bg-secondary-foreground/10 active:bg-secondary-foreground/20"
        >
          <Monitor />
        </Button>
        <Button
          variant="secondary"
          size="icon"
          onClick={handleCameraSwitch}
          disabled={isVideoOff || isScreenSharing}
          className="hover:bg-secondary-foreground/10 active:bg-secondary-foreground/20"
        >
          <CameraIcon />
        </Button>
        <Button
          variant="destructive"
          size="icon"
          onClick={endCall}
          className="hover:bg-destructive/90 active:bg-destructive/80"
        >
          <Phone />
        </Button>
      </div>
    </div>
  );
}
