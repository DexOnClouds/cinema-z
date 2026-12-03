use crate::player::FileFingerprint;
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

pub const CINEMAZ_ALPN: &[u8] = b"cinemaz/sync/1";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ControlAction {
    Play,
    Pause,
    Seek,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SyncWireMessage {
    Hello {
        role: String,
        display_name: String,
        file: Option<FileFingerprint>,
    },
    Rename {
        display_name: String,
    },
    FileInfo {
        file: FileFingerprint,
    },
    Control {
        action: ControlAction,
        position_secs: f64,
        sent_at_ms: u64,
    },
    Heartbeat {
        position_secs: f64,
        is_playing: bool,
        sent_at_ms: u64,
    },
    Chat {
        text: String,
        sent_at_ms: u64,
    },
    Ping {
        sent_at_ms: u64,
    },
    Pong {
        echoed_ms: u64,
    },
    Leave,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum SyncEventToFrontend {
    RoomCreated {
        ticket: String,
    },
    PeerConnected {
        display_name: String,
    },
    PeerRenamed {
        display_name: String,
    },
    PeerFileUpdated {
        file: FileFingerprint,
        is_match: bool,
        mismatch_reason: Option<String>,
        filename_differs: bool,
    },
    RemoteControl {
        action: ControlAction,
        position_secs: f64,
        compensated_secs: f64,
    },
    RemoteHeartbeat {
        position_secs: f64,
        is_playing: bool,
        rtt_ms: u64,
    },
    ChatReceived {
        sender: String,
        text: String,
        sent_at_ms: u64,
    },
    PeerDisconnected {
        reason: String,
    },
    Error {
        message: String,
    },
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}