import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  FilmSlateIcon,
  LinkIcon,
  PlayIcon,
  XIcon,
} from "@phosphor-icons/react";
import { usePlayer } from "./hooks/usePlayer";
import { useWatchSync } from "./hooks/useWatchSync";
import { PlayerControls } from "./components/PlayerControls";
import { TheaterRoom } from "./components/TheaterRoom";
import { WatchTogetherModal } from "./components/WatchTogetherModal";
import { UserNamePill } from "./components/UserNamePill";
import { ChatDrawer } from "./components/ChatDrawer";
import "./App.css";

type ViewMode = "home" | "theater" | "playing";

interface Star {
  id: number;
  left: number;
  top: number;
  size: number;
  opacity: number;
  twinkleDuration: number;
  driftDuration: number;
  delay: number;
}

const STARS: Star[] = Array.from({ length: 65 }, (_, i) => {
  const s1 = Math.sin(i * 12.9898) * 43758.5453;
  const s2 = Math.sin(i * 78.233) * 43758.5453;
  const s3 = Math.sin(i * 39.425) * 43758.5453;
  const r1 = s1 - Math.floor(s1);
  const r2 = s2 - Math.floor(s2);
  const r3 = s3 - Math.floor(s3);
  return {
    id: i,
    left: r1 * 100,
    top: r2 * 100,
    size: 1 + (i % 3) * 0.7,
    opacity: 0.2 + r3 * 0.55,
    twinkleDuration: 3.5 + r1 * 4.5,
    driftDuration: 28 + r2 * 34,
    delay: -(r3 * 12),
  };
});

function App() {
  const {
    state,
    openFile,
    pausePlayback,
    togglePlay,
    seekTo,
    seekBy,
    changeVolume,
    toggleMute,
    selectAudioTrack,
    selectSubtitleTrack,
    addExternalSubtitle,
    setSubtitleStyle,
    setSubtitlePos,
    setCropMode,
    syncCropForView,
    setVideoMargins,
    setPlaybackSpeed,
    applyRemotePlay,
    applyRemotePause,
    applyRemoteSeek,
  } = usePlayer();

  const {
    syncState,
    isMismatchBlocked,
    renameUser,
    hostRoom,
    joinRoom,
    leaveRoom,
    chatMessages,
    unreadChat,
    whisper,
    chatOpen,
    clearNotice,
    sendChatMessage,
    toggleChat,
    syncTogglePlay,
    syncSeekTo,
    syncSeekBy,
  } = useWatchSync({
    playerState: state,
    applyRemotePlay,
    applyRemotePause,
    applyRemoteSeek,
    setPlaybackSpeed,
    pausePlayback,
    togglePlay,
    seekTo,
    seekBy,
  });

  const [viewMode, setViewMode] = useState<ViewMode>("home");
  const [fromPlayer, setFromPlayer] = useState(false);
  const [revealingPlayer, setRevealingPlayer] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<"host" | "join">("host");

  const hideTimerRef = useRef<number | null>(null);
  const revealTimerRef = useRef<number | null>(null);

  const showHudTemporarily = useCallback(() => {
    setHudVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (state.isPlaying) {
      hideTimerRef.current = window.setTimeout(() => {
        setHudVisible(false);
      }, 2600);
    }
  }, [state.isPlaying]);

  useEffect(() => {
    if (!state.isPlaying) {
      setHudVisible(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    } else {
      showHudTemporarily();
    }
  }, [state.isPlaying, showHudTemporarily]);

  // Apply crop mode only in main expanded player, keep "fit" in mini theater screen
  useEffect(() => {
    if (viewMode === "theater") {
      syncCropForView(true).catch(console.error);
    } else if (viewMode === "playing") {
      syncCropForView(false).catch(console.error);
    }
  }, [viewMode, syncCropForView]);

  useEffect(() => {
    if (isMismatchBlocked && viewMode === "playing") {
      setFromPlayer(true);
      setViewMode("theater");
    }
  }, [isMismatchBlocked, viewMode]);

  useEffect(() => {
    return () => {
      if (revealTimerRef.current) window.clearTimeout(revealTimerRef.current);
    };
  }, []);

  const handleSelectMovie = useCallback(async () => {
    const loaded = await openFile();
    if (loaded) {
      setFromPlayer(false);
      setViewMode("theater");
    }
  }, [openFile]);

  const handleExpandComplete = useCallback(() => {
    setRevealingPlayer(true);
    setViewMode("playing");
    if (revealTimerRef.current) window.clearTimeout(revealTimerRef.current);
    revealTimerRef.current = window.setTimeout(() => {
      setRevealingPlayer(false);
    }, 280);
  }, []);

  const handleReturnToTheater = useCallback(() => {
    setFromPlayer(true);
    setViewMode("theater");
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const win = getCurrentWindow();
    const next = !(await win.isFullscreen());
    await win.setFullscreen(next);
    setIsFullscreen(next);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        modalOpen ||
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA"
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
        e.preventDefault();
        if (state.isReady) handleSelectMovie();
        return;
      }

      if (viewMode === "theater" && state.isLoaded) {
        if (e.code === "Space") {
          e.preventDefault();
          syncTogglePlay();
        } else if (e.code === "ArrowRight") {
          syncSeekBy(5);
        } else if (e.code === "ArrowLeft") {
          syncSeekBy(-5);
        }
        return;
      }

      if (viewMode !== "playing" || !state.isLoaded) return;
      if (e.code === "Space") {
        e.preventDefault();
        syncTogglePlay();
      } else if (e.code === "ArrowRight") {
        syncSeekBy(5);
        showHudTemporarily();
      } else if (e.code === "ArrowLeft") {
        syncSeekBy(-5);
        showHudTemporarily();
      } else if (e.key.toLowerCase() === "c" && syncState.peerConnected) {
        toggleChat();
      } else if (e.key.toLowerCase() === "f") {
        toggleFullscreen();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    modalOpen,
    viewMode,
    state.isReady,
    state.isLoaded,
    handleSelectMovie,
    syncTogglePlay,
    syncSeekBy,
    syncState.peerConnected,
    toggleChat,
    toggleFullscreen,
    showHudTemporarily,
  ]);

  const shellClass = viewMode === "home" ? "idle-mode" : "playing-mode";

  return (
    <main
      className={`app-shell ${shellClass} ${
        viewMode === "playing" && !hudVisible ? "cursor-hidden" : ""
      }`}
      onMouseMove={viewMode === "playing" ? showHudTemporarily : undefined}
      onClick={() => {
        if (viewMode === "playing" && state.isLoaded) syncTogglePlay();
      }}
      onDoubleClick={() => {
        if (viewMode === "playing" && state.isLoaded) toggleFullscreen();
      }}
    >
      {viewMode === "home" && (
        <div className="home-stage" onClick={(e) => e.stopPropagation()}>
          <div className="starfield" aria-hidden="true">
            {STARS.map((star) => (
              <span
                key={star.id}
                className="star"
                style={{
                  left: `${star.left}%`,
                  top: `${star.top}%`,
                  width: `${star.size}px`,
                  height: `${star.size}px`,
                  opacity: star.opacity,
                  animationDuration: `${star.twinkleDuration}s, ${star.driftDuration}s`,
                  animationDelay: `${star.delay}s, ${star.delay}s`,
                }}
              />
            ))}
          </div>

          <div className="home-user-corner">
            <UserNamePill
              name={syncState.localName}
              dotOnline
              onRename={renameUser}
            />
          </div>

          <div className="home-center">
            <button
              className="glass-folder-btn"
              onClick={handleSelectMovie}
              disabled={!state.isReady}
              aria-label="Select a movie file"
            >
              <div className="folder-ambient-glow" />
              <div className="folder-tab" />
              <div className="folder-back" />

              <div className="folder-inner-card">
                <div className="inner-card-glow" />
                <FilmSlateIcon size={34} weight="duotone" />
                <div className="inner-card-lines">
                  <span />
                  <span />
                </div>
              </div>

              <div className="folder-front">
                <div className="folder-play-wrap">
                  <PlayIcon size={46} weight="fill" />
                </div>
              </div>
            </button>

            <div className="home-prompt">
              <h2>
                {state.isReady ? "Select a movie file" : "Starting engine..."}
              </h2>
              <p>Click the folder or press Ctrl + O</p>
            </div>

            <button
              className="home-join-pill"
              onClick={() => {
                setModalTab("join");
                setModalOpen(true);
              }}
            >
              <LinkIcon size={15} weight="bold" />
              <span>
                {syncState.peerConnected
                  ? `With ${syncState.peerName ?? "Friend"} — Select your movie`
                  : "Join a Friend's Room"}
              </span>
            </button>

            {state.error && <div className="error-banner">{state.error}</div>}
          </div>

          <div className="home-footer">
            <span>MP4 · MKV · AVI · HEVC · Embedded &amp; External Subtitles</span>
          </div>
        </div>
      )}

      {viewMode === "theater" && (
        <TheaterRoom
          state={state}
          syncState={syncState}
          isMismatchBlocked={isMismatchBlocked}
          unreadChat={unreadChat}
          chatOpen={chatOpen}
          onToggleChat={() => toggleChat()}
          fromPlayer={fromPlayer}
          onRenameUser={renameUser}
          onTogglePlay={syncTogglePlay}
          onChangeFile={handleSelectMovie}
          onOpenWatchTogether={() => {
            setModalTab("host");
            setModalOpen(true);
          }}
          onSelectSubtitle={selectSubtitleTrack}
          onAddSubtitle={addExternalSubtitle}
          onSetSubtitleStyle={setSubtitleStyle}
          onSetSubtitlePos={setSubtitlePos}
          onSetVideoMargins={setVideoMargins}
          onExpandComplete={handleExpandComplete}
        />
      )}

      {viewMode === "playing" && (
        <>
          {revealingPlayer && <div className="player-reveal-veil" />}
          <PlayerControls
            state={state}
            syncState={syncState}
            visible={hudVisible}
            isFullscreen={isFullscreen}
            unreadChat={unreadChat}
            chatOpen={chatOpen}
            onToggleChat={() => toggleChat()}
            onOpenFile={handleSelectMovie}
            onOpenTheater={handleReturnToTheater}
            onOpenWatchTogether={() => {
              setModalTab("host");
              setModalOpen(true);
            }}
            onTogglePlay={syncTogglePlay}
            onSeekTo={syncSeekTo}
            onSeekBy={syncSeekBy}
            onVolumeChange={changeVolume}
            onToggleMute={toggleMute}
            onSelectAudio={selectAudioTrack}
            onSelectSubtitle={selectSubtitleTrack}
            onAddSubtitle={addExternalSubtitle}
            onSetSubtitleStyle={setSubtitleStyle}
            onSetSubtitlePos={setSubtitlePos}
            onSetCropMode={setCropMode}
            onToggleFullscreen={toggleFullscreen}
          />
        </>
      )}

      {syncState.notification && (
        <div className="sync-toast" onClick={(e) => e.stopPropagation()}>
          <span>{syncState.notification}</span>
          <button className="sync-toast-close" onClick={clearNotice}>
            <XIcon size={14} weight="bold" />
          </button>
        </div>
      )}

      {(viewMode === "theater" || viewMode === "playing") && (
        <ChatDrawer
          isOpen={chatOpen}
          peerConnected={syncState.peerConnected}
          peerName={syncState.peerName}
          messages={chatMessages}
          whisper={whisper}
          onSend={sendChatMessage}
          onClose={() => toggleChat(false)}
          onOpen={() => toggleChat(true)}
        />
      )}

      <WatchTogetherModal
        isOpen={modalOpen}
        initialTab={modalTab}
        hasMovieLoaded={state.isLoaded}
        syncState={syncState}
        onClose={() => setModalOpen(false)}
        onHostRoom={hostRoom}
        onJoinRoom={joinRoom}
        onLeaveRoom={leaveRoom}
      />
    </main>
  );
}

export default App;