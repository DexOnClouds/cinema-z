export type SyncRole = "none" | "host" | "guest";
export type ConnectionStatus =
  | "idle"
  | "hosting"
  | "connecting"
  | "connected"
  | "disconnected";

export interface PeerFileInfo {
  fileName: string;
  fileSize: number;
  partialHash: string;
  durationSecs: number;
}

export interface ChatMessage {
  id: string;
  sender: string;
  text: string;
  isSelf: boolean;
  sentAtMs: number;
}

export interface RoomListing {
  roomId: string;
  roomName: string;
  hostName: string;
  ticket: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface LastSession {
  role: "host" | "guest";
  password: string;
  roomName: string;
  hostName: string;
  ticket: string | null;
  filePath: string | null;
  fileName: string | null;
  savedAtMs: number;
}

export interface SyncState {
  localName: string;
  peerName: string | null;
  role: SyncRole;
  status: ConnectionStatus;
  ticket: string | null;
  roomName: string | null;
  roomPassword: string | null;
  peerConnected: boolean;
  peerFile: PeerFileInfo | null;
  fileMatched: boolean | null;
  fileMessage: string | null;
  rttMs: number;
  driftMs: number;
  syncQuality: "idle" | "synced" | "nudging" | "seeking";
  notification: string | null;
  error: string | null;
}

export type BackendSyncEvent =
  | { event: "roomCreated"; ticket: string; room_name: string }
  | { event: "peerConnected"; display_name: string; is_rejoin?: boolean }
  | { event: "peerRenamed"; display_name: string }
  | {
      event: "peerFileUpdated";
      file: PeerFileInfo;
      is_match: boolean;
      mismatch_reason: string | null;
      filename_differs: boolean;
    }
  | {
      event: "remoteControl";
      action: "play" | "pause" | "seek";
      position_secs: number;
      compensated_secs: number;
    }
  | {
      event: "remoteHeartbeat";
      position_secs: number;
      is_playing: boolean;
      rtt_ms: number;
    }
  | {
      event: "chatReceived";
      sender: string;
      text: string;
      sent_at_ms: number;
    }
  | {
      event: "peerTyping";
      sender: string;
      is_typing: boolean;
    }
  | { event: "peerDisconnected"; reason: string }
  | { event: "error"; message: string };