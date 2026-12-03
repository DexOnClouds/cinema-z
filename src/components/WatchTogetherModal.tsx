import { useState } from "react";
import {
  CheckCircleIcon,
  CheckIcon,
  CopyIcon,
  LinkIcon,
  SignOutIcon,
  UsersIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { SyncState } from "../types/sync";

interface Props {
  isOpen: boolean;
  initialTab?: "host" | "join";
  hasMovieLoaded: boolean;
  syncState: SyncState;
  onClose: () => void;
  onHostRoom: () => Promise<void>;
  onJoinRoom: (ticket: string) => Promise<boolean>;
  onLeaveRoom: () => Promise<void>;
}

export function WatchTogetherModal({
  isOpen,
  initialTab = "host",
  hasMovieLoaded,
  syncState,
  onClose,
  onHostRoom,
  onJoinRoom,
  onLeaveRoom,
}: Props) {
  const [tab, setTab] = useState<"host" | "join">(initialTab);
  const [joinCode, setJoinCode] = useState("");
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleCopy = async () => {
    if (!syncState.ticket) return;
    await navigator.clipboard.writeText(syncState.ticket);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    const ok = await onJoinRoom(joinCode);
    if (ok) {
      setJoinCode("");
      onClose();
    }
  };

  const isInRoom =
    syncState.status === "hosting" ||
    syncState.status === "connecting" ||
    syncState.status === "connected" ||
    syncState.status === "disconnected";

  return (
    <div className="invite-modal-backdrop" onClick={onClose}>
      <div className="invite-modal" onClick={(e) => e.stopPropagation()}>
        <div className="invite-modal-head">
          <div className="modal-title-row">
            <UsersIcon size={20} weight="bold" className="accent-red" />
            <h3>Watch Together</h3>
          </div>
          <button className="icon-btn" onClick={onClose}>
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
                Host Room
              </button>
              <button
                className={`modal-tab ${tab === "join" ? "active" : ""}`}
                onClick={() => setTab("join")}
              >
                Join Room
              </button>
            </div>

            {tab === "host" ? (
              <div className="modal-body">
                <p className="invite-modal-text">
                  Create a private peer-to-peer room as{" "}
                  <strong>{syncState.localName}</strong>. Send the invite code
                  to your friend so you both play your local files in sync.
                </p>
                <button
                  className="lobby-primary-btn full-w"
                  onClick={onHostRoom}
                >
                  <UsersIcon size={17} weight="bold" />
                  <span>Create Invite Code</span>
                </button>
              </div>
            ) : (
              <form className="modal-body" onSubmit={handleJoinSubmit}>
                <p className="invite-modal-text">
                  Joining as <strong>{syncState.localName}</strong>. Paste the
                  CinemaZ invite code below.
                </p>
                <textarea
                  className="ticket-input"
                  rows={3}
                  placeholder="Paste invite code here..."
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                />
                <button
                  type="submit"
                  className="lobby-primary-btn full-w"
                  disabled={!joinCode.trim()}
                >
                  <LinkIcon size={17} weight="bold" />
                  <span>Connect to Room</span>
                </button>
              </form>
            )}
          </>
        ) : (
          <div className="modal-body">
            {syncState.status === "hosting" && !syncState.peerConnected && (
              <>
                <p className="invite-modal-text">
                  Share this code with your friend. Waiting for them to join...
                </p>
                <div className="ticket-box">
                  <code className="ticket-code">
                    {syncState.ticket ?? "Generating code..."}
                  </code>
                  <button
                    className="copy-ticket-btn"
                    onClick={handleCopy}
                    disabled={!syncState.ticket}
                  >
                    {copied ? (
                      <CheckIcon size={16} weight="bold" />
                    ) : (
                      <CopyIcon size={16} weight="bold" />
                    )}
                    <span>{copied ? "Copied" : "Copy"}</span>
                  </button>
                </div>
              </>
            )}

            {syncState.status === "connecting" && (
              <p className="invite-modal-text">
                Connecting peer-to-peer to friend&apos;s theater...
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
                        {syncState.peerName ?? "Friend"}: {syncState.peerFile.fileName}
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