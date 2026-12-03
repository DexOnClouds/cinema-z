import { useState } from "react";
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  ChatCircleDotsIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CornersInIcon,
  CornersOutIcon,
  CropIcon,
  FolderOpenIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SpeakerHighIcon,
  SpeakerLowIcon,
  SpeakerSlashIcon,
  SubtitlesIcon,
  TranslateIcon,
  UsersIcon,
} from "@phosphor-icons/react";
import { CropMode, PlayerState, SubtitleStyle } from "../types/player";
import { SyncState } from "../types/sync";

interface Props {
  state: PlayerState;
  syncState: SyncState;
  visible: boolean;
  isFullscreen: boolean;
  unreadChat: number;
  chatOpen: boolean;
  onToggleChat: () => void;
  onOpenFile: () => void;
  onOpenTheater: () => void;
  onOpenWatchTogether: () => void;
  onTogglePlay: () => void;
  onSeekTo: (seconds: number) => void;
  onSeekBy: (delta: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onSelectAudio: (id: number) => void;
  onSelectSubtitle: (id: number | "no") => void;
  onAddSubtitle: () => void;
  onSetSubtitleStyle: (style: SubtitleStyle) => void;
  onSetSubtitlePos: (pos: number) => void;
  onSetCropMode: (mode: CropMode) => void;
  onToggleFullscreen: () => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = Math.floor(sec % 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0
    ? `${hrs}:${pad(mins)}:${pad(secs)}`
    : `${mins}:${pad(secs)}`;
}

export function PlayerControls({
  state,
  syncState,
  visible,
  isFullscreen,
  unreadChat,
  chatOpen,
  onToggleChat,
  onOpenFile,
  onOpenTheater,
  onOpenWatchTogether,
  onTogglePlay,
  onSeekTo,
  onSeekBy,
  onVolumeChange,
  onToggleMute,
  onSelectAudio,
  onSelectSubtitle,
  onAddSubtitle,
  onSetSubtitleStyle,
  onSetSubtitlePos,
  onSetCropMode,
  onToggleFullscreen,
}: Props) {
  const [openMenu, setOpenMenu] = useState<"audio" | "sub" | "crop" | null>(
    null
  );

  const progress =
    state.duration > 0 ? (state.currentTime / state.duration) * 100 : 0;

  const VolumeIcon =
    state.isMuted || state.volume === 0
      ? SpeakerSlashIcon
      : state.volume < 50
        ? SpeakerLowIcon
        : SpeakerHighIcon;

  return (
    <div
      className={`hud-layer ${visible || openMenu ? "hud-visible" : "hud-hidden"}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="top-bar">
        <div className="brand-pill">
          <span className="brand-dot" />
          <span className="brand-name">CinemaZ</span>
          {state.filename && (
            <span className="movie-title" title={state.filename}>
              • {state.filename}
            </span>
          )}
        </div>

        <div className="top-bar-actions">
          {syncState.status !== "idle" && (
            <button
              className="pill-btn"
              onClick={onOpenWatchTogether}
              title="Watch Together Status"
            >
              <span
                className={`seat-dot ${
                  syncState.peerConnected
                    ? syncState.syncQuality === "nudging"
                      ? "waiting"
                      : "online"
                    : "warn"
                }`}
              />
              <span>
                {syncState.peerConnected
                  ? syncState.syncQuality === "nudging"
                    ? "Syncing..."
                    : `Synced • ${syncState.rttMs}ms`
                  : syncState.status === "disconnected"
                    ? "Disconnected"
                    : "Waiting..."}
              </span>
            </button>
          )}

          <button
            className="pill-btn"
            onClick={onOpenTheater}
            title="Return to Theater Lobby"
          >
            <UsersIcon size={17} weight="bold" />
            <span>Lobby</span>
          </button>

          <button className="pill-btn" onClick={onOpenFile} title="Open Movie">
            <FolderOpenIcon size={17} weight="bold" />
            <span>Open File</span>
          </button>
        </div>
      </div>

      <div className="bottom-dock">
        <div className="seek-row">
          <span className="time-label">{formatTime(state.currentTime)}</span>
          <div className="seek-wrapper">
            <input
              type="range"
              className="seek-slider"
              min={0}
              max={state.duration || 100}
              step={0.2}
              value={state.currentTime}
              onChange={(e) => onSeekTo(Number(e.target.value))}
              style={{
                background: `linear-gradient(to right, #ef4444 ${progress}%, rgba(255,255,255,0.2) ${progress}%)`,
              }}
            />
          </div>
          <span className="time-label">{formatTime(state.duration)}</span>
        </div>

        <div className="controls-row">
          <div className="controls-left">
            <button
              className="icon-btn play-btn"
              onClick={onTogglePlay}
              title="Play / Pause (Space)"
            >
              {state.isPlaying ? (
                <PauseIcon size={22} weight="fill" />
              ) : (
                <PlayIcon size={22} weight="fill" />
              )}
            </button>

            <button
              className="icon-btn"
              onClick={() => onSeekBy(-10)}
              title="Back 10s"
            >
              <ArrowCounterClockwiseIcon size={20} weight="bold" />
            </button>

            <button
              className="icon-btn"
              onClick={() => onSeekBy(10)}
              title="Forward 10s"
            >
              <ArrowClockwiseIcon size={20} weight="bold" />
            </button>

            <div className="volume-group">
              <button
                className="icon-btn"
                onClick={onToggleMute}
                title="Mute / Unmute"
              >
                <VolumeIcon size={20} weight="fill" />
              </button>
              <input
                type="range"
                className="volume-slider"
                min={0}
                max={100}
                value={state.isMuted ? 0 : state.volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="controls-right">
            {/* Audio Track Menu */}
            <div className="menu-anchor">
              <button
                className={`icon-btn ${openMenu === "audio" ? "active" : ""}`}
                onClick={() =>
                  setOpenMenu((m) => (m === "audio" ? null : "audio"))
                }
                title="Audio Language"
              >
                <TranslateIcon size={20} weight="bold" />
              </button>

              {openMenu === "audio" && (
                <div className="track-popover">
                  <div className="popover-header">Audio Track</div>
                  {state.audioTracks.length === 0 ? (
                    <div className="popover-empty">No audio tracks found</div>
                  ) : (
                    state.audioTracks.map((t) => (
                      <button
                        key={t.id}
                        className={`popover-item ${t.selected ? "selected" : ""}`}
                        onClick={() => {
                          onSelectAudio(t.id);
                          setOpenMenu(null);
                        }}
                      >
                        <span>{t.title}</span>
                        <span className="lang-tag">{t.lang}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Subtitles + Styles + Up/Down Position Menu */}
            <div className="menu-anchor">
              <button
                className={`icon-btn ${openMenu === "sub" ? "active" : ""}`}
                onClick={() => setOpenMenu((m) => (m === "sub" ? null : "sub"))}
                title="Subtitles & Style"
              >
                <SubtitlesIcon
                  size={20}
                  weight={
                    state.subtitleTracks.some((s) => s.selected)
                      ? "fill"
                      : "bold"
                  }
                />
              </button>

              {openMenu === "sub" && (
                <div className="track-popover sub-settings-popover">
                  <div className="popover-header">Subtitles</div>
                  <button
                    className={`popover-item ${
                      !state.subtitleTracks.some((s) => s.selected)
                        ? "selected"
                        : ""
                    }`}
                    onClick={() => {
                      onSelectSubtitle("no");
                      setOpenMenu(null);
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
                        setOpenMenu(null);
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
                      setOpenMenu(null);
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
                      title="Move Subtitles Up"
                    >
                      <ArrowUpIcon size={14} weight="bold" />
                      <span>Up</span>
                    </button>
                    <span className="pos-readout">{state.subtitlePos}%</span>
                    <button
                      className="pos-step-btn"
                      onClick={() => onSetSubtitlePos(state.subtitlePos + 3)}
                      title="Move Subtitles Down"
                    >
                      <ArrowDownIcon size={14} weight="bold" />
                      <span>Down</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Crop / Fill Screen Menu */}
            <div className="menu-anchor">
              <button
                className={`icon-btn ${
                  openMenu === "crop" || state.cropMode !== "fit" ? "active" : ""
                }`}
                onClick={() =>
                  setOpenMenu((m) => (m === "crop" ? null : "crop"))
                }
                title="Crop / Fill Screen"
              >
                <CropIcon size={20} weight="bold" />
              </button>

              {openMenu === "crop" && (
                <div className="track-popover">
                  <div className="popover-header">Screen Crop</div>
                  <button
                    className={`popover-item ${state.cropMode === "fit" ? "selected" : ""}`}
                    onClick={() => {
                      onSetCropMode("fit");
                      setOpenMenu(null);
                    }}
                  >
                    <span>Fit (Original)</span>
                  </button>
                  <button
                    className={`popover-item ${state.cropMode === "fill" ? "selected" : ""}`}
                    onClick={() => {
                      onSetCropMode("fill");
                      setOpenMenu(null);
                    }}
                  >
                    <span>Fill Screen (Crop)</span>
                  </button>
                  <button
                    className={`popover-item ${state.cropMode === "cinema" ? "selected" : ""}`}
                    onClick={() => {
                      onSetCropMode("cinema");
                      setOpenMenu(null);
                    }}
                  >
                    <span>21:9 Bar Crop</span>
                  </button>
                </div>
              )}
            </div>

            {/* Ephemeral Chat Toggle */}
            {syncState.peerConnected && (
              <button
                className={`icon-btn chat-toggle-btn ${chatOpen ? "active" : ""}`}
                onClick={onToggleChat}
                title="Chat (C)"
              >
                <ChatCircleDotsIcon size={20} weight={chatOpen ? "fill" : "bold"} />
                {unreadChat > 0 && !chatOpen && (
                  <span className="unread-dot" />
                )}
              </button>
            )}

            {/* Fullscreen */}
            <button
              className="icon-btn"
              onClick={onToggleFullscreen}
              title="Fullscreen (F)"
            >
              {isFullscreen ? (
                <CornersInIcon size={20} weight="bold" />
              ) : (
                <CornersOutIcon size={20} weight="bold" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}