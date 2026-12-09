import { useCallback, useEffect, useState } from "react";
import {
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  LockIcon,
  PlusCircleIcon,
  SignInIcon,
  SignOutIcon,
  UsersIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { RoomListing, SyncState } from "../types/sync";

interface Props {
  isOpen: boolean;
  initialTab?: "host" | "join";
  hasMovieLoaded: boolean;
  syncState: SyncState;
  onClose: () => void;
  onListRooms: () => Promise<RoomListing[]>;
  onHostRoom: (password: string) => Promise<boolean>;
  onJoinRoom: (
    ticket: string,
    password: string,
    roomName?: string,
    hostName?: string
  ) => Promise<boolean>;
  onLeaveRoom: () => Promise<void>;
}

function formatTimeAgo(createdAtMs: number): string {
  const diffSecs = Math.max(0, Math.floor((Date.now() - createdAtMs) / 1000));
  if (diffSecs < 15) return "Just now";
  if (diffSecs < 60) return `${diffSecs}s ago`;
  const mins = Math.floor(diffSecs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

function sanitizePin(val: string): string {
  return val.replace(/\D/g, "").slice(0, 4);
}

export function WatchTogetherModal({
  isOpen,
  initialTab = "host",
  hasMovieLoaded,
  syncState,
  onClose,
  onListRooms,
  onHostRoom,
  onJoinRoom,
  onLeaveRoom,
}: Props) {
  const [tab, setTab] = useState<"host" | "join">(initialTab);
  const [hostPin, setHostPin] = useState("");
  const [joinPin, setJoinPin] = useState("");
  const [rooms, setRooms] = useState<RoomListing[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [selectedRoom, setSelectedRoom] = useState<RoomListing | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const refreshRooms = useCallback(async () => {
    setLoadingRooms(true);
    try {
      const list = await onListRooms();
      setRooms(list);
      setSelectedRoom((prev) =>
        prev ? list.find((r) => r.roomId === prev.roomId) ?? null : null
      );
    } catch {
      setRooms([]);
    } finally {
      setLoadingRooms(false);
    }
  }, [onListRooms]);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setHostPin("");
      setJoinPin("");
      setSelectedRoom(null);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (isOpen && tab === "join" && syncState.status === "idle") {
      refreshRooms();
    }
  }, [isOpen, tab, syncState.status, refreshRooms]);

  if (!isOpen) return null;

  const isInRoom =
    syncState.status === "hosting" ||
    syncState.status === "connecting" ||
    syncState.status === "connected" ||
    syncState.status === "disconnected";

  const handleHostSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hostPin.length !== 4 || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onHostRoom(hostPin);
      if (ok) {
        setHostPin("");
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRoom || joinPin.length !== 4 || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onJoinRoom(
        selectedRoom.ticket,
        joinPin,
        selectedRoom.roomName,
        selectedRoom.hostName
      );
      if (ok) {
        setJoinPin("");
        setSelectedRoom(null);
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="invite-modal-backdrop" onClick={onClose}>
      <div className="invite-modal" onClick={(e) => e.stopPropagation()}>
        <div className="invite-modal-head">
          <div className="modal-title-row">
            <UsersIcon size={20} weight="bold" className="accent-red" />
            <h3>
              {isInRoom
                ? syncState.roomName ?? "Watch Together"
                : tab === "host"
                  ? "Create Room"
                  : "Join Room"}
            </h3>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        {!isInRoom ? (
          <>
            <div className="modal-tabs">
              <button
                className={`modal-tab ${tab === "host" ? "active" : ""}`}
                onClick={() => setTab("host")}
              >
                Create
              </button>
              <button
                className={`modal-tab ${tab === "join" ? "active" : ""}`}
                onClick={() => setTab("join")}
              >
                Join
              </button>
            </div>

            {tab === "host" ? (
              <form className="modal-body" onSubmit={handleHostSubmit}>
                <p className="invite-modal-text">
                  Creating <strong>{syncState.localName}&apos;s room</strong>.
                  Set a 4-digit password for your friend.
                </p>
                <div className="pin-input-wrap">
                  <LockIcon size={17} weight="bold" className="pin-input-icon" />
                  <input
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={4}
                    autoFocus
                    className="pin-input"
                    placeholder="4-digit password"
                    value={hostPin}
                    onChange={(e) => setHostPin(sanitizePin(e.target.value))}
                  />
                </div>
                <button
                  type="submit"
                  className="lobby-primary-btn full-w"
                  disabled={hostPin.length !== 4 || submitting}
                >
                  <PlusCircleIcon size={17} weight="bold" />
                  <span>{submitting ? "Creating..." : "Create"}</span>
                </button>
              </form>
            ) : (
              <div className="modal-body">
                <div className="rooms-header-row">
                  <span className="rooms-header-label">Active Rooms</span>
                  <button
                    type="button"
                    className="rooms-refresh-btn"
                    onClick={refreshRooms}
                    disabled={loadingRooms}
                    title="Refresh active rooms"
                  >
                    <ArrowsClockwiseIcon
                      size={15}
                      weight="bold"
                      className={loadingRooms ? "spin-icon" : ""}
                    />
                    <span>{loadingRooms ? "Scanning..." : "Refresh"}</span>
                  </button>
                </div>

                <div className="room-list">
                  {loadingRooms && rooms.length === 0 ? (
                    <div className="room-list-empty">
                      Looking for active rooms...
                    </div>
                  ) : rooms.length === 0 ? (
                    <div className="room-list-empty">
                      No active rooms right now. Ask your friend to create one!
                    </div>
                  ) : (
                    rooms.map((room) => {
                      const isSelected = selectedRoom?.roomId === room.roomId;
                      return (
                        <button
                          key={room.roomId}
                          type="button"
                          className={`room-item ${isSelected ? "selected" : ""}`}
                          onClick={() => {
                            setSelectedRoom(room);
                            setJoinPin("");
                          }}
                        >
                          <span className="room-item-left">
                            <span className="seat-dot online" />
                            <span className="room-item-name">
                              {room.roomName}
                            </span>
                          </span>
                          <span className="room-item-time">
                            {formatTimeAgo(room.createdAtMs)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                {selectedRoom && (
                  <form className="join-pin-form" onSubmit={handleJoinSubmit}>
                    <p className="invite-modal-text">
                      Enter the 4-digit password for{" "}
                      <strong>{selectedRoom.roomName}</strong>
                    </p>
                    <div className="pin-input-wrap">
                      <LockIcon
                        size={17}
                        weight="bold"
                        className="pin-input-icon"
                      />
                      <input
                        type="password"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={4}
                        autoFocus
                        className="pin-input"
                        placeholder="4-digit password"
                        value={joinPin}
                        onChange={(e) => setJoinPin(sanitizePin(e.target.value))}
                      />
                    </div>
                    <button
                      type="submit"
                      className="lobby-primary-btn full-w"
                      disabled={joinPin.length !== 4 || submitting}
                    >
                      <SignInIcon size={17} weight="bold" />
                      <span>{submitting ? "Joining..." : "Join"}</span>
                    </button>
                  </form>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="modal-body">
            {syncState.status === "hosting" && !syncState.peerConnected && (
              <div className="room-status-card">
                <div className="room-status-row">
                  <span className="seat-dot online" />
                  <strong>
                    {syncState.roomName ?? `${syncState.localName}'s room`}
                  </strong>
                  {syncState.roomPassword && (
                    <span className="ping-badge">
                      PIN: {syncState.roomPassword}
                    </span>
                  )}
                </div>
                <p className="invite-modal-text" style={{ marginTop: 8 }}>
                  Room is live. Waiting for your friend to join...
                </p>
              </div>
            )}

            {syncState.status === "connecting" && (
              <p className="invite-modal-text">
                Connecting to {syncState.roomName ?? "friend's room"}...
              </p>
            )}

            {syncState.peerConnected && (
              <div className="room-status-card">
                <div className="room-status-row">
                  <span className="seat-dot online" />
                  <strong>{syncState.peerName ?? "Friend"} Connected</strong>
                  <span className="ping-badge">{syncState.rttMs} ms ping</span>
                </div>

                {syncState.peerFile && (
                  <div
                    className={`file-match-box ${
                      syncState.fileMatched ? "ok" : "warn"
                    }`}
                  >
                    {syncState.fileMatched ? (
                      <CheckCircleIcon size={17} weight="fill" />
                    ) : (
                      <WarningCircleIcon size={17} weight="fill" />
                    )}
                    <div>
                      <div className="match-title">
                        {syncState.fileMatched
                          ? hasMovieLoaded
                            ? "Files Verified & Ready"
                            : "Select your movie file to match"
                          : "Playback Blocked — File Mismatch"}
                      </div>
                      <div className="match-sub">
                        {syncState.peerName ?? "Friend"}:{" "}
                        {syncState.peerFile.fileName}
                        {syncState.fileMessage
                          ? ` — ${syncState.fileMessage}`
                          : ""}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {syncState.status === "disconnected" && (
              <div className="file-match-box warn">
                <WarningCircleIcon size={17} weight="fill" />
                <div>
                  <div className="match-title">Disconnected</div>
                  <div className="match-sub">
                    {syncState.notification ?? "Friend left the room."}
                  </div>
                </div>
              </div>
            )}

            <button
              className="lobby-ghost-btn full-w"
              style={{ marginTop: 14, justifyContent: "center" }}
              onClick={async () => {
                await onLeaveRoom();
                onClose();
              }}
            >
              <SignOutIcon size={17} weight="bold" />
              <span>Leave Room</span>
            </button>
          </div>
        )}

        {syncState.error && (
          <div className="error-banner" style={{ marginTop: 12 }}>
            {syncState.error}
          </div>
        )}
      </div>
    </div>
  );
}
