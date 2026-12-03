import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { PlayerState } from "../types/player";
import { BackendSyncEvent, ChatMessage, SyncState } from "../types/sync";

interface PlayerSyncBridge {
  playerState: PlayerState;
  applyRemotePlay: (pos: number) => Promise<void>;
  applyRemotePause: (pos: number) => Promise<void>;
  applyRemoteSeek: (pos: number) => Promise<void>;
  setPlaybackSpeed: (speed: number) => Promise<void>;
  pausePlayback: () => Promise<void>;
  togglePlay: () => Promise<boolean>;
  seekTo: (seconds: number) => Promise<number>;
  seekBy: (delta: number) => Promise<number>;
}

const ADJECTIVES = [
  "Crimson",
  "Velvet",
  "Midnight",
  "Silver",
  "Neon",
  "Amber",
  "Cosmic",
  "Shadow",
  "Scarlet",
  "Golden",
];

const NOUNS = [
  "Fox",
  "Owl",
  "Lynx",
  "Hawk",
  "Wolf",
  "Panda",
  "Falcon",
  "Tiger",
  "Raven",
  "Koala",
];

function getInitialUserName(): string {
  const saved = localStorage.getItem("cinemaz_username");
  if (saved && saved.trim()) return saved.trim();
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const num = Math.floor(10 + Math.random() * 89);
  const generated = `${adj}${noun}${num}`;
  localStorage.setItem("cinemaz_username", generated);
  return generated;
}

const makeInitialSync = (localName: string): SyncState => ({
  localName,
  peerName: null,
  role: "none",
  status: "idle",
  ticket: null,
  peerConnected: false,
  peerFile: null,
  fileMatched: null,
  fileMessage: null,
  rttMs: 0,
  driftMs: 0,
  syncQuality: "idle",
  notification: null,
  error: null,
});

function formatClock(sec: number): string {
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function useWatchSync(bridge: PlayerSyncBridge) {
  const [syncState, setSyncState] = useState<SyncState>(() =>
    makeInitialSync(getInitialUserName())
  );
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [whisper, setWhisper] = useState<ChatMessage | null>(null);
  const [chatOpen, setChatOpen] = useState(false);

  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;

  const syncRef = useRef(syncState);
  syncRef.current = syncState;

  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;

  const lastLocalActionAtRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const whisperTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((msg: string, durationMs: number | null = 3200) => {
    setSyncState((prev) => ({ ...prev, notification: msg }));
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    if (durationMs !== null) {
      toastTimerRef.current = window.setTimeout(() => {
        setSyncState((prev) =>
          prev.notification === msg ? { ...prev, notification: null } : prev
        );
      }, durationMs);
    }
  }, []);

  const clearNotice = useCallback(() => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setSyncState((prev) => ({ ...prev, notification: null }));
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    async function bind() {
      unlisten = await listen<BackendSyncEvent>("sync-event", async (e) => {
        if (cancelled) return;
        const payload = e.payload;
        const cur = bridgeRef.current;
        const peerLabel = syncRef.current.peerName || "Friend";

        switch (payload.event) {
          case "roomCreated":
            setSyncState((prev) => ({
              ...prev,
              status: "hosting",
              ticket: payload.ticket,
              error: null,
            }));
            break;

          case "peerConnected":
            setSyncState((prev) => ({
              ...prev,
              status: "connected",
              peerConnected: true,
              peerName: payload.display_name,
              error: null,
            }));
            showNotice(`${payload.display_name} joined the theater!`);
            break;

          case "peerRenamed":
            setSyncState((prev) => ({
              ...prev,
              peerName: payload.display_name,
            }));
            break;

          case "peerFileUpdated": {
            setSyncState((prev) => ({
              ...prev,
              peerFile: payload.file,
              fileMatched: payload.is_match,
              fileMessage: payload.mismatch_reason,
            }));

            if (!payload.is_match) {
              if (cur.playerState.isPlaying) {
                await cur.pausePlayback();
              }
              showNotice(
                payload.mismatch_reason ??
                  "File mismatch — choose the same movie to watch together",
                null
              );
            } else if (payload.filename_differs && payload.mismatch_reason) {
              showNotice(payload.mismatch_reason, 1400);
            } else {
              clearNotice();
            }
            break;
          }

          case "remoteControl": {
            if (syncRef.current.fileMatched === false) break;

            const target = payload.compensated_secs;
            if (payload.action === "play") {
              await cur.applyRemotePlay(target);
              showNotice(`${peerLabel} started playback`);
            } else if (payload.action === "pause") {
              await cur.applyRemotePause(payload.position_secs);
              showNotice(`${peerLabel} paused the movie`);
            } else if (payload.action === "seek") {
              await cur.applyRemoteSeek(payload.position_secs);
              showNotice(`${peerLabel} jumped to ${formatClock(payload.position_secs)}`);
            }
            break;
          }

          case "remoteHeartbeat": {
            const ps = cur.playerState;
            if (!ps.isLoaded) break;

            if (syncRef.current.fileMatched === false) {
              if (ps.isPlaying) await cur.pausePlayback();
              break;
            }

            const oneWaySecs = payload.rtt_ms / 2000;
            const targetPos = payload.is_playing
              ? payload.position_secs + oneWaySecs
              : payload.position_secs;

            const driftSecs = targetPos - ps.currentTime;
            const absDrift = Math.abs(driftSecs);
            const driftMs = Math.round(driftSecs * 1000);

            const recentlyActed =
              performance.now() - lastLocalActionAtRef.current < 900;

            if (!recentlyActed && payload.is_playing !== ps.isPlaying) {
              if (payload.is_playing) {
                await cur.applyRemotePlay(targetPos);
              } else {
                await cur.applyRemotePause(payload.position_secs);
              }
            }

            let quality: SyncState["syncQuality"] = "synced";
            if (payload.is_playing && ps.isPlaying) {
              if (absDrift > 1.5) {
                quality = "seeking";
                await cur.applyRemoteSeek(targetPos);
                await cur.setPlaybackSpeed(1.0);
              } else if (absDrift >= 0.22) {
                quality = "nudging";
                await cur.setPlaybackSpeed(driftSecs > 0 ? 1.06 : 0.94);
              } else {
                quality = "synced";
                await cur.setPlaybackSpeed(1.0);
              }
            } else {
              await cur.setPlaybackSpeed(1.0);
            }

            setSyncState((prev) => ({
              ...prev,
              rttMs: payload.rtt_ms,
              driftMs,
              syncQuality: quality,
            }));
            break;
          }

          case "chatReceived": {
            const msg: ChatMessage = {
              id: `${payload.sent_at_ms}-${Math.random().toString(36).slice(2, 7)}`,
              sender: payload.sender,
              text: payload.text,
              isSelf: false,
              sentAtMs: payload.sent_at_ms,
            };
            setChatMessages((prev) => [...prev.slice(-99), msg]);

            if (!chatOpenRef.current) {
              setUnreadChat((c) => c + 1);
              setWhisper(msg);
              if (whisperTimerRef.current) {
                window.clearTimeout(whisperTimerRef.current);
              }
              whisperTimerRef.current = window.setTimeout(() => {
                setWhisper(null);
              }, 4500);
            }
            break;
          }

          case "peerDisconnected":
            await cur.setPlaybackSpeed(1.0);
            if (cur.playerState.isPlaying) {
              await cur.pausePlayback();
            }
            setSyncState((prev) => ({
              ...prev,
              status: "disconnected",
              peerConnected: false,
              syncQuality: "idle",
            }));
            showNotice(`${peerLabel} disconnected — playback paused`, null);
            break;

          case "error":
            setSyncState((prev) => ({ ...prev, error: payload.message }));
            break;
        }
      });
    }

    bind();

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (whisperTimerRef.current) window.clearTimeout(whisperTimerRef.current);
    };
  }, [showNotice, clearNotice]);

  useEffect(() => {
    const { filePath, duration, isLoaded } = bridge.playerState;
    if (!isLoaded || !filePath || syncState.role === "none") return;

    invoke("update_local_file", {
      filePath,
      durationSecs: duration,
    }).catch(console.error);
  }, [
    bridge.playerState.filePath,
    bridge.playerState.duration,
    bridge.playerState.isLoaded,
    syncState.role,
  ]);

  useEffect(() => {
    if (!syncState.peerConnected || !bridge.playerState.isLoaded) return;

    const timer = window.setInterval(() => {
      const ps = bridgeRef.current.playerState;
      if (!ps.isLoaded) return;
      invoke("send_heartbeat", {
        positionSecs: ps.currentTime,
        isPlaying: ps.isPlaying,
      }).catch(console.error);
    }, 1200);

    return () => window.clearInterval(timer);
  }, [syncState.peerConnected, bridge.playerState.isLoaded]);

  const renameUser = useCallback(async (nextName: string) => {
    const cleaned = nextName.trim().slice(0, 20);
    if (!cleaned) return;
    localStorage.setItem("cinemaz_username", cleaned);
    setSyncState((prev) => ({ ...prev, localName: cleaned }));
    if (syncRef.current.role !== "none") {
      await invoke("update_display_name", { displayName: cleaned }).catch(
        console.error
      );
    }
  }, []);

  const hostRoom = useCallback(async () => {
    try {
      const myName = syncRef.current.localName;
      setChatMessages([]);
      setUnreadChat(0);
      setWhisper(null);
      setSyncState({
        ...makeInitialSync(myName),
        role: "host",
        status: "hosting",
      });
      const ps = bridgeRef.current.playerState;
      const ticket = await invoke<string>("host_room", {
        displayName: myName,
        filePath: ps.filePath,
        durationSecs: ps.duration,
      });
      setSyncState((prev) => ({
        ...prev,
        role: "host",
        status: "hosting",
        ticket,
        error: null,
      }));
    } catch (err) {
      setSyncState((prev) => ({
        ...prev,
        status: "idle",
        role: "none",
        error: String(err),
      }));
    }
  }, []);

  const joinRoom = useCallback(async (ticket: string): Promise<boolean> => {
    try {
      const myName = syncRef.current.localName;
      setChatMessages([]);
      setUnreadChat(0);
      setWhisper(null);
      setSyncState({
        ...makeInitialSync(myName),
        role: "guest",
        status: "connecting",
        ticket: ticket.trim(),
      });
      const ps = bridgeRef.current.playerState;
      await invoke("join_room", {
        ticket: ticket.trim(),
        displayName: myName,
        filePath: ps.filePath,
        durationSecs: ps.duration,
      });
      setSyncState((prev) => ({
        ...prev,
        role: "guest",
        status: "connected",
        peerConnected: true,
        error: null,
      }));
      return true;
    } catch (err) {
      setSyncState((prev) => ({
        ...prev,
        status: "idle",
        role: "none",
        error: String(err),
      }));
      return false;
    }
  }, []);

  const leaveRoom = useCallback(async () => {
    await invoke("leave_room").catch(console.error);
    await bridgeRef.current.setPlaybackSpeed(1.0);
    setChatMessages([]);
    setUnreadChat(0);
    setWhisper(null);
    setChatOpen(false);
    setSyncState(makeInitialSync(syncRef.current.localName));
  }, []);

  const sendChatMessage = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !syncRef.current.peerConnected) return;

    const now = Date.now();
    const localMsg: ChatMessage = {
      id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
      sender: syncRef.current.localName,
      text: trimmed,
      isSelf: true,
      sentAtMs: now,
    };
    setChatMessages((prev) => [...prev.slice(-99), localMsg]);
    await invoke("send_chat", { text: trimmed }).catch(console.error);
  }, []);

  const toggleChat = useCallback((force?: boolean) => {
    setChatOpen((prev) => {
      const next = typeof force === "boolean" ? force : !prev;
      if (next) {
        setUnreadChat(0);
        setWhisper(null);
      }
      return next;
    });
  }, []);

  const isMismatchBlocked =
    syncState.peerConnected && syncState.fileMatched === false;

  const syncTogglePlay = useCallback(async () => {
    if (isMismatchBlocked) {
      showNotice(
        syncRef.current.fileMessage ??
          "Cannot play: selected files do not match",
        null
      );
      return;
    }
    lastLocalActionAtRef.current = performance.now();
    const nowPlaying = await bridgeRef.current.togglePlay();
    if (syncRef.current.peerConnected) {
      await invoke("send_control", {
        action: nowPlaying ? "play" : "pause",
        positionSecs: bridgeRef.current.playerState.currentTime,
      }).catch(console.error);
    }
  }, [isMismatchBlocked, showNotice]);

  const syncSeekTo = useCallback(
    async (seconds: number) => {
      if (isMismatchBlocked) return;
      lastLocalActionAtRef.current = performance.now();
      const target = await bridgeRef.current.seekTo(seconds);
      if (syncRef.current.peerConnected) {
        await invoke("send_control", {
          action: "seek",
          positionSecs: target,
        }).catch(console.error);
      }
    },
    [isMismatchBlocked]
  );

  const syncSeekBy = useCallback(
    async (delta: number) => {
      if (isMismatchBlocked) return;
      lastLocalActionAtRef.current = performance.now();
      const target = await bridgeRef.current.seekBy(delta);
      if (syncRef.current.peerConnected) {
        await invoke("send_control", {
          action: "seek",
          positionSecs: target,
        }).catch(console.error);
      }
    },
    [isMismatchBlocked]
  );

  return {
    syncState,
    chatMessages,
    unreadChat,
    whisper,
    chatOpen,
    isMismatchBlocked,
    renameUser,
    hostRoom,
    joinRoom,
    leaveRoom,
    clearNotice,
    sendChatMessage,
    toggleChat,
    syncTogglePlay,
    syncSeekTo,
    syncSeekBy,
  };
}