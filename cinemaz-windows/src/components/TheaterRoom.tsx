import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChatCircleDotsIcon,
  CornersOutIcon,
  FolderOpenIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SubtitlesIcon,
  UserPlusIcon,
  UsersIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { PlayerState, SubtitleStyle } from "../types/player";
import { SyncState } from "../types/sync";
import { UserNamePill } from "./UserNamePill";

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Props {
  state: PlayerState;
  syncState: SyncState;
  isMismatchBlocked: boolean;
  unreadChat: number;
  chatOpen: boolean;
  onToggleChat: () => void;
  fromPlayer: boolean;
  onRenameUser: (name: string) => void;
  onTogglePlay: () => void;
  onChangeFile: () => void;
  onOpenWatchTogether: () => void;
  onSelectSubtitle: (id: number | "no") => void;
  onAddSubtitle: () => void;
  onSetSubtitleStyle: (style: SubtitleStyle) => void;
  onSetSubtitlePos: (pos: number) => void;
  onSetVideoMargins: (
    left: number,
    right: number,
    top: number,
    bottom: number
  ) => Promise<void>;
  onExpandComplete: () => void;
}

function shortenName(name: string | null, max = 14): string {
  if (!name) return "";
  return name.length > max ? `${name.slice(0, max).trimEnd()}...` : name;
}

function computeScreenRect(winW: number, winH: number, aspect: number): Rect {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.2 ? aspect : 16 / 9;
  const maxW = winW * 0.72;
  const maxH = winH * 0.48;

  let width = maxW;
  let height = width / safeAspect;
  if (height > maxH) {
    height = maxH;
    width = height * safeAspect;
  }

  const left = (winW - width) / 2;
  const top = Math.max(38, (winH * 0.54 - height) / 2);
  return { left, top, width, height };
}

function rectToMargins(rect: Rect, winW: number, winH: number) {
  const left = rect.left / winW;
  const right = Math.max(0, winW - (rect.left + rect.width)) / winW;
  const top = rect.top / winH;
  const bottom = Math.max(0, winH - (rect.top + rect.height)) / winH;
  return { left, right, top, bottom };
}

export function TheaterRoom({
  state,
  syncState,
  isMismatchBlocked,
  unreadChat,
  chatOpen,
  onToggleChat,
  fromPlayer,
  onRenameUser,
  onTogglePlay,
  onChangeFile,
  onOpenWatchTogether,
  onSelectSubtitle,
  onAddSubtitle,
  onSetSubtitleStyle,
  onSetSubtitlePos,
  onSetVideoMargins,
  onExpandComplete,
}: Props) {
  const [winSize, setWinSize] = useState({
    w: window.innerWidth,
    h: window.innerHeight,
  });
  const [isExpanding, setIsExpanding] = useState(false);
  const [hudActive, setHudActive] = useState(true);
  const [subMenuOpen, setSubMenuOpen] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const expandTimerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const wasBothReadyRef = useRef(false);

  useEffect(() => {
    const onResize = () => {
      setWinSize({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (expandTimerRef.current) window.clearTimeout(expandTimerRef.current);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
  }, []);

  const pingActivity = useCallback(() => {
    setHudActive(true);
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    if (state.isPlaying) {
      idleTimerRef.current = window.setTimeout(() => {
        setHudActive(false);
      }, 2000);
    }
  }, [state.isPlaying]);

  useEffect(() => {
    if (!state.isPlaying) {
      setHudActive(true);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    } else {
      pingActivity();
    }
  }, [state.isPlaying, pingActivity]);

  const baseRect = useMemo(
    () => computeScreenRect(winSize.w, winSize.h, state.aspectRatio),
    [winSize.w, winSize.h, state.aspectRatio]
  );

  useEffect(() => {
    if (isExpanding) return;
    const m = rectToMargins(baseRect, winSize.w, winSize.h);
    onSetVideoMargins(m.left, m.right, m.top, m.bottom).catch(console.error);
  }, [baseRect, winSize.w, winSize.h, isExpanding, onSetVideoMargins]);

  const handleExpand = () => {
    if (isExpanding || isMismatchBlocked) return;
    setSubMenuOpen(false);
    setIsExpanding(true);

    expandTimerRef.current = window.setTimeout(async () => {
      await onSetVideoMargins(0, 0, 0, 0);
      onExpandComplete();
    }, 380);
  };

  const screenCenterX = baseRect.left + baseRect.width / 2;
  const screenCenterY = baseRect.top + baseRect.height / 2;
  const expandScale = Math.max(
    winSize.w / Math.max(1, baseRect.width),
    winSize.h / Math.max(1, baseRect.height)
  );

  const lightsOff = state.isPlaying && !isExpanding;
  const friendJoined = syncState.peerConnected;
  const inRoom = syncState.status !== "idle";
  const selfReady = state.isLoaded;
  const peerReady = syncState.peerConnected && syncState.peerFile !== null;
  const bothReady = inRoom && selfReady && peerReady && !isMismatchBlocked;
  const showGetReady = inRoom && !isMismatchBlocked && (!selfReady || !peerReady);

  useEffect(() => {
    if (!bothReady) {
      wasBothReadyRef.current = false;
      setCountdown(null);
      return;
    }
    // Only run the 3-2-1 countdown on initial start, not when returning from expanded player
    if (wasBothReadyRef.current || state.isPlaying || fromPlayer || state.currentTime > 2.0) {
      wasBothReadyRef.current = true;
      return;
    }
    wasBothReadyRef.current = true;
    setCountdown(3);

    const t1 = window.setTimeout(() => setCountdown(2), 850);
    const t2 = window.setTimeout(() => setCountdown(1), 1700);
    const t3 = window.setTimeout(() => {
      setCountdown(null);
      if (syncState.role === "host") {
        onTogglePlay();
      }
    }, 2550);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [bothReady]);

  useEffect(() => {
    if (state.isPlaying && countdown !== null) {
      setCountdown(null);
    }
  }, [state.isPlaying, countdown]);

  return (
    <div
      className={`theater-stage ${lightsOff ? "lights-off" : "lights-on"} ${
        fromPlayer ? "return-ease-out" : ""
      } ${isExpanding ? "expanding" : ""} ${
        lightsOff && !hudActive && !subMenuOpen ? "cursor-hidden" : ""
      }`}
      onMouseMove={pingActivity}
      onClick={(e) => {
        e.stopPropagation();
        if (subMenuOpen) setSubMenuOpen(false);
      }}
    >
      {state.filename && (
        <div
          className={`theater-file-tag ${lightsOff || isExpanding ? "hidden-fade" : ""}`}
          title={state.filename}
        >
          {shortenName(state.filename, 14)}
        </div>
      )}

      {!isExpanding && syncState.status !== "idle" && (
        <button
          className={`theater-sync-badge ${lightsOff ? "hidden-fade" : ""}`}
          onClick={onOpenWatchTogether}
        >
          <span
            className={`seat-dot ${
              syncState.peerConnected
                ? isMismatchBlocked
                  ? "warn"
                  : "online"
                : "waiting"
            }`}
          />
          <span>
            {syncState.peerConnected
              ? isMismatchBlocked
                ? "File Mismatch"
                : `Synced • ${syncState.rttMs}ms`
              : syncState.status === "hosting"
                ? "Waiting for Friend..."
                : syncState.status === "disconnected"
                  ? "Disconnected"
                  : "Connecting..."}
          </span>
        </button>
      )}

      <div
        className={`theater-ceiling ${lightsOff || isExpanding ? "lights-dimmed" : ""}`}
        aria-hidden="true"
      >
        <div className="spotlight-dot s1" />
        <div className="spotlight-dot s2" />
        <div className="spotlight-dot s3" />
        <div className="spotlight-dot s4" />
        <div className="spotlight-dot s5" />
      </div>

      <div
        className={`cinema-screen-cutout ${isExpanding ? "zoom-screen" : ""}`}
        style={{
          left: `${baseRect.left}px`,
          top: `${baseRect.top}px`,
          width: `${baseRect.width}px`,
          height: `${baseRect.height}px`,
          transformOrigin: "center center",
          transform: isExpanding ? `scale(${expandScale * 1.04})` : "scale(1)",
        }}
        onClick={handleExpand}
        title={
          isMismatchBlocked
            ? "Playback blocked — select matching file"
            : "Click to Expand Screen"
        }
      >
        {isMismatchBlocked && !isExpanding ? (
          <div className="mismatch-screen-overlay" onClick={(e) => e.stopPropagation()}>
            <div className="mismatch-card">
              <WarningCircleIcon size={28} weight="fill" className="accent-red" />
              <div className="mismatch-heading">Different Movie Selected</div>
              <p className="mismatch-sub">
                {syncState.fileMessage ??
                  `Pick the same movie as ${syncState.peerName ?? "your friend"} to watch together.`}
              </p>
              <button className="lobby-primary-btn" onClick={onChangeFile}>
                <FolderOpenIcon size={16} weight="bold" />
                <span>Choose Matching File</span>
              </button>
            </div>
          </div>
        ) : showGetReady && !isExpanding ? (
          <div className="get-ready-overlay" onClick={(e) => e.stopPropagation()}>
            <div className="get-ready-title">Please get ready</div>
            <div className="get-ready-sub">
              {syncState.roomName ?? "Watch Together"}
            </div>
            <div className="ready-status-list">
              <div className="ready-status-row">
                <span className="ready-user-name">{syncState.localName} (You)</span>
                <span className={`ready-pill ${selfReady ? "ready" : "not-ready"}`}>
                  {selfReady ? "Ready" : "Not Ready"}
                </span>
              </div>
              <div className="ready-status-row">
                <span className="ready-user-name">
                  {syncState.peerConnected
                    ? syncState.peerName ?? "Friend"
                    : "Waiting for friend"}
                </span>
                <span className={`ready-pill ${peerReady ? "ready" : "not-ready"}`}>
                  {syncState.peerConnected
                    ? peerReady
                      ? "Ready"
                      : "Not Ready"
                    : "Waiting..."}
                </span>
              </div>
            </div>
            {!selfReady && (
              <button className="lobby-primary-btn" onClick={onChangeFile}>
                <FolderOpenIcon size={16} weight="bold" />
                <span>Select Movie</span>
              </button>
            )}
          </div>
        ) : countdown !== null && !isExpanding ? (
          <div className="countdown-overlay" onClick={(e) => e.stopPropagation()}>
            <span key={countdown} className="countdown-digit">
              {countdown}
            </span>
          </div>
        ) : (
          !state.isPlaying &&
          !isExpanding && (
            <div className="paused-frame-overlay">
              <div className="paused-icon-circle">
                <PauseIcon size={28} weight="fill" />
              </div>
            </div>
          )
        )}

        {!isExpanding && !isMismatchBlocked && (
          <div className="expand-corner-hint">
            <CornersOutIcon size={14} weight="bold" />
            <span>Expand</span>
          </div>
        )}
      </div>

      <div className={`expand-veil ${isExpanding ? "active" : ""}`} />

      <div
        className={`seats-zone ${isExpanding ? "camera-zoom-past" : ""}`}
        style={{
          transformOrigin: `${screenCenterX}px ${screenCenterY}px`,
        }}
      >
        <div className={`floor-spotlight ${lightsOff ? "off" : ""}`} />

        <div className="seats-pair">
          <div className="seat-slot occupied">
            <svg
              className="cinema-chair-svg"
              viewBox="0 0 190 190"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <linearGradient id="chairBack1" x1="95" y1="42" x2="95" y2="162" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#b91c1c" />
                  <stop offset="60%" stopColor="#88131d" />
                  <stop offset="100%" stopColor="#4c0910" />
                </linearGradient>
                <linearGradient id="chairEdge1" x1="95" y1="42" x2="95" y2="95" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#f87171" stopOpacity="0.42" />
                  <stop offset="100%" stopColor="#88131d" stopOpacity="0" />
                </linearGradient>
              </defs>

              <ellipse cx="95" cy="178" rx="54" ry="8" fill="rgba(0,0,0,0.85)" />

              <g>
                <path
                  d="M58 68C58 50 74 44 95 44C116 44 132 50 132 68V85H58V68Z"
                  fill="#1e1b24"
                />
                <rect x="88" y="34" width="14" height="14" rx="5" fill="#27222d" />
                <circle cx="95" cy="24" r="16" fill="#18151d" />
                <path
                  d="M79 25C79 14 86 7 95 7C104 7 111 14 111 25C108 19 102 17 95 17C88 17 82 19 79 25Z"
                  fill="#292330"
                />
                <path
                  d="M82 14C86 9.5 90.5 8 95 8C99.5 8 104 9.5 108 14"
                  stroke="rgba(248,113,113,0.45)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </g>

              <rect x="52" y="146" width="8" height="30" rx="2" fill="#19151b" />
              <rect x="130" y="146" width="8" height="30" rx="2" fill="#19151b" />
              <rect x="42" y="172" width="28" height="5" rx="2.5" fill="#110e13" />
              <rect x="120" y="172" width="28" height="5" rx="2.5" fill="#110e13" />

              <rect x="31" y="106" width="22" height="40" rx="8" fill="#4f0d15" />
              <rect x="29" y="102" width="24" height="12" rx="6" fill="#9f1b24" />
              <rect x="137" y="106" width="22" height="40" rx="8" fill="#4f0d15" />
              <rect x="137" y="102" width="24" height="12" rx="6" fill="#9f1b24" />

              <rect x="46" y="42" width="98" height="114" rx="28" fill="url(#chairBack1)" />
              <rect x="46" y="42" width="98" height="114" rx="28" stroke="url(#chairEdge1)" strokeWidth="2" />
              <rect x="58" y="56" width="74" height="86" rx="18" fill="rgba(0,0,0,0.16)" />

              <g transform="translate(134, 71)">
                <circle cx="9" cy="11" r="4.5" fill="#fef08a" />
                <circle cx="15" cy="9" r="5" fill="#fde047" />
                <circle cx="21" cy="11" r="4.5" fill="#fef08a" />
                <circle cx="12" cy="13" r="4" fill="#fef9c3" />
                <circle cx="18" cy="13" r="4" fill="#fef9c3" />
                <polygon points="5,13 25,13 22,32 8,32" fill="#f8fafc" />
                <polygon points="8.5,13 11.5,13 11,32 9,32" fill="#dc2626" />
                <polygon points="14,13 17,13 16.5,32 14.5,32" fill="#dc2626" />
                <polygon points="19.5,13 22.5,13 21,32 19,32" fill="#dc2626" />
              </g>
            </svg>

            {!lightsOff && (
              <UserNamePill
                name={syncState.localName}
                suffix="(You)"
                dotOnline
                className="seat-label"
                onRename={onRenameUser}
              />
            )}
          </div>

          <button
            className={`seat-slot friend-seat ${friendJoined ? "occupied" : "empty"}`}
            onClick={onOpenWatchTogether}
            title="Invite or manage Watch Together room"
          >
            <svg
              className="cinema-chair-svg"
              viewBox="0 0 190 190"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <linearGradient id="chairBack2" x1="95" y1="42" x2="95" y2="162" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor={friendJoined ? "#b91c1c" : "#961923"} />
                  <stop offset="60%" stopColor={friendJoined ? "#88131d" : "#681118"} />
                  <stop offset="100%" stopColor="#3b070d" />
                </linearGradient>
              </defs>

              <ellipse cx="95" cy="178" rx="54" ry="8" fill="rgba(0,0,0,0.85)" />

              {friendJoined && (
                <g>
                  <path
                    d="M58 68C58 50 74 44 95 44C116 44 132 50 132 68V85H58V68Z"
                    fill="#1b2028"
                  />
                  <rect x="88" y="34" width="14" height="14" rx="5" fill="#252932" />
                  <circle cx="95" cy="24" r="16" fill="#161921" />
                  <path
                    d="M82 14C86 9.5 90.5 8 95 8C99.5 8 104 9.5 108 14"
                    stroke="rgba(74,222,128,0.5)"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </g>
              )}

              <rect x="52" y="146" width="8" height="30" rx="2" fill="#19151b" />
              <rect x="130" y="146" width="8" height="30" rx="2" fill="#19151b" />
              <rect x="42" y="172" width="28" height="5" rx="2.5" fill="#110e13" />
              <rect x="120" y="172" width="28" height="5" rx="2.5" fill="#110e13" />

              <rect x="31" y="106" width="22" height="40" rx="8" fill="#460b12" />
              <rect x="29" y="102" width="24" height="12" rx="6" fill="#88161f" />
              <rect x="137" y="106" width="22" height="40" rx="8" fill="#460b12" />
              <rect x="137" y="102" width="24" height="12" rx="6" fill="#88161f" />

              <rect x="46" y="42" width="98" height="114" rx="28" fill="url(#chairBack2)" />
              <rect
                x="46"
                y="42"
                width="98"
                height="114"
                rx="28"
                stroke={
                  friendJoined
                    ? isMismatchBlocked
                      ? "rgba(239, 68, 68, 0.7)"
                      : "rgba(74, 222, 128, 0.45)"
                    : "rgba(255, 255, 255, 0.14)"
                }
                strokeWidth="2"
                strokeDasharray={friendJoined ? undefined : "5 4"}
              />
              <rect x="58" y="56" width="74" height="86" rx="18" fill="rgba(0,0,0,0.18)" />
            </svg>

            {!lightsOff && !friendJoined && (
              <div className="seat-invite-overlay">
                <UserPlusIcon size={18} weight="bold" />
                <span>Add Friend</span>
              </div>
            )}

            {!lightsOff && friendJoined && (
              <div className="seat-label friend">
                <span className={`seat-dot ${isMismatchBlocked ? "warn" : "online"}`} />
                <span>{syncState.peerName ?? "Friend"}</span>
              </div>
            )}
          </button>
        </div>
      </div>

      <div
        className={`lobby-footer-bar ${
          isExpanding || (lightsOff && !hudActive && !subMenuOpen) ? "zoom-away" : ""
        }`}
      >
        <button
          className="lobby-ghost-btn"
          onClick={onTogglePlay}
          disabled={isMismatchBlocked}
        >
          {state.isPlaying ? (
            <PauseIcon size={17} weight="fill" />
          ) : (
            <PlayIcon size={17} weight="fill" />
          )}
          <span>{state.isPlaying ? "Pause" : "Play Here"}</span>
        </button>

        {/* Subtitles & Style inside Mini Theater */}
        <div className="menu-anchor" onClick={(e) => e.stopPropagation()}>
          <button
            className={`lobby-ghost-btn ${subMenuOpen ? "active-ghost" : ""}`}
            onClick={() => setSubMenuOpen((o) => !o)}
            title="Subtitles & Style"
          >
            <SubtitlesIcon
              size={17}
              weight={
                state.subtitleTracks.some((s) => s.selected) ? "fill" : "bold"
              }
            />
            <span>Subtitles</span>
          </button>

          {subMenuOpen && (
            <div className="track-popover sub-settings-popover theater-sub-pop">
              <div className="popover-header">Subtitles</div>
              <button
                className={`popover-item ${
                  !state.subtitleTracks.some((s) => s.selected) ? "selected" : ""
                }`}
                onClick={() => {
                  onSelectSubtitle("no");
                  setSubMenuOpen(false);
                }}
              >
                <span>Off</span>
              </button>

              {state.subtitleTracks.map((t) => (
                <button
                  key={t.id}
                  className={`popover-item ${t.selected ? "selected" : ""}`}
                  onClick={() => {
                    onSelectSubtitle(t.id);
                    setSubMenuOpen(false);
                  }}
                >
                  <span>{t.title}</span>
                  <span className="lang-tag">{t.lang}</span>
                </button>
              ))}

              <button
                className="popover-item add-sub-btn"
                onClick={() => {
                  onAddSubtitle();
                  setSubMenuOpen(false);
                }}
              >
                <PlusIcon size={15} weight="bold" />
                <span>Load External (.srt/.ass)</span>
              </button>

              <div className="popover-divider" />
              <div className="popover-header">Subtitle Style</div>
              <div className="style-chip-row">
                {(["normal", "netflix", "yellow"] as SubtitleStyle[]).map(
                  (st) => (
                    <button
                      key={st}
                      className={`style-chip ${st} ${
                        state.subtitleStyle === st ? "active" : ""
                      }`}
                      onClick={() => onSetSubtitleStyle(st)}
                    >
                      {st === "normal"
                        ? "Normal"
                        : st === "netflix"
                          ? "Netflix"
                          : "Yellow"}
                    </button>
                  )
                )}
              </div>

              <div className="popover-divider" />
              <div className="popover-header">Position</div>
              <div className="sub-pos-row">
                <button
                  className="pos-step-btn"
                  onClick={() => onSetSubtitlePos(state.subtitlePos - 3)}
                >
                  <ArrowUpIcon size={14} weight="bold" />
                  <span>Up</span>
                </button>
                <span className="pos-readout">{state.subtitlePos}%</span>
                <button
                  className="pos-step-btn"
                  onClick={() => onSetSubtitlePos(state.subtitlePos + 3)}
                >
                  <ArrowDownIcon size={14} weight="bold" />
                  <span>Down</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <button className="lobby-ghost-btn" onClick={onChangeFile}>
          <FolderOpenIcon size={17} weight="bold" />
          <span>Change File</span>
        </button>

        <button className="lobby-ghost-btn" onClick={onOpenWatchTogether}>
          <UsersIcon size={17} weight="bold" />
          <span>
            {friendJoined
              ? syncState.peerName ?? "Connected"
              : syncState.status === "hosting"
                ? "Invite Code"
                : "Watch Together"}
          </span>
        </button>

                {friendJoined && (
          <button
            className={`lobby-ghost-btn chat-toggle-btn ${chatOpen ? "active-ghost" : ""}`}
            onClick={onToggleChat}
            title="Chat (C)"
          >
            <ChatCircleDotsIcon size={17} weight={chatOpen ? "fill" : "bold"} />
            <span>Chat</span>
            {unreadChat > 0 && !chatOpen && <span className="unread-dot" />}
          </button>
        )}

        <button
          className="lobby-primary-btn"
          onClick={handleExpand}
          disabled={isMismatchBlocked}
        >
          <CornersOutIcon size={17} weight="bold" />
          <span>Expand Screen</span>
        </button>
      </div>
    </div>
  );
}