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

export interface SyncState {
  localName: string;
  peerName: string | null;
  role: SyncRole;
  status: ConnectionStatus;
  ticket: string | null;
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
  | { event: "roomCreated"; ticket: string }
  | { event: "peerConnected"; display_name: string }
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
  | { event: "peerDisconnected"; reason: string }
  | { event: "error"; message: string };