import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { PlayerState } from "../types/player";
import {
  BackendSyncEvent,
  ChatMessage,
  LastSession,
  RoomListing,
  SyncState,
} from "../types/sync";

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

const LAST_SESSION_KEY = "cinemaz_last_session";
const LAST_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function loadLastSession(): LastSession | null {
  try {
    const raw = localStorage.getItem(LAST_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastSession;
    if (!parsed || !parsed.role || !parsed.password) return null;
    if (Date.now() - (parsed.savedAtMs ?? 0) > LAST_SESSION_MAX_AGE_MS) {
      localStorage.removeItem(LAST_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveLastSession(session: LastSession) {
  try {
    localStorage.setItem(LAST_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

function clearLastSession() {
  localStorage.removeItem(LAST_SESSION_KEY);
}

const makeInitialSync = (localName: string): SyncState => ({
  localName,
  peerName: null,
  role: "none",
  status: "idle",
  ticket: null,
  roomName: null,
  roomPassword: null,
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
  const [whispers, setWhispers] = useState<ChatMessage[]>([]);
  const [peerTyping, setPeerTyping] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [pendingResume, setPendingResume] = useState<LastSession | null>(() =>
    loadLastSession()
  );

  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;

  const syncRef = useRef(syncState);
  syncRef.current = syncState;

  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;

  const lastLocalActionAtRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const whisperTimerRef = useRef<number | null>(null);
  const typingTimerRef = useRef<number | null>(null);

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
              roomName: payload.room_name,
              error: null,
            }));
            break;

          case "peerConnected": {
            setSyncState((prev) => ({
              ...prev,
              status: "connected",
              peerConnected: true,
              peerName: payload.display_name,
              error: null,
            }));
            showNotice(
              payload.is_rejoin
                ? `${payload.display_name} has rejoined`
                : `${payload.display_name} joined the theater!`
            );
            const ps = bridgeRef.current.playerState;
            if (syncRef.current.role === "host" && ps.isLoaded) {
              invoke("send_heartbeat", {
                positionSecs: ps.currentTime,
                isPlaying: ps.isPlaying,
              }).catch(console.error);
            }
            break;
          }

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
            setPeerTyping(false);
            if (typingTimerRef.current) {
              window.clearTimeout(typingTimerRef.current);
            }

            if (!chatOpenRef.current) {
              setUnreadChat((c) => c + 1);
              setWhispers((prev) => [...prev.slice(-2), msg]);
              if (whisperTimerRef.current) {
                window.clearTimeout(whisperTimerRef.current);
              }
              whisperTimerRef.current = window.setTimeout(() => {
                setWhispers([]);
              }, 6000);
            }
            break;
          }

          case "peerTyping": {
            if (typingTimerRef.current) {
              window.clearTimeout(typingTimerRef.current);
            }
            setPeerTyping(payload.is_typing);
            if (payload.is_typing) {
              typingTimerRef.current = window.setTimeout(() => {
                setPeerTyping(false);
              }, 3500);
            }
            break;
          }

          case "peerDisconnected": {
            await cur.setPlaybackSpeed(1.0);
            if (cur.playerState.isPlaying) {
              await cur.pausePlayback();
            }
            setPeerTyping(false);
            if (typingTimerRef.current) {
              window.clearTimeout(typingTimerRef.current);
            }
            const curSync = syncRef.current;
            if (
              curSync.role === "guest" &&
              curSync.roomPassword &&
              curSync.roomName
            ) {
              // Migrate room ownership to User 2 so User 1 can rejoin seamlessly
              const savedPin = curSync.roomPassword;
              const savedRoomName = curSync.roomName;
              setSyncState((prev) => ({
                ...prev,
                role: "host",
                status: "hosting",
                peerConnected: false,
                peerFile: null,
                fileMatched: null,
                fileMessage: null,
                syncQuality: "idle",
              }));
              showNotice(
                `${peerLabel} disconnected — waiting for them to rejoin`,
                null
              );
              hostRoomRef.current(savedPin, savedRoomName).catch(console.error);
            } else {
              setSyncState((prev) => ({
                ...prev,
                status: prev.role === "host" ? "hosting" : "disconnected",
                peerConnected: false,
                peerFile: null,
                fileMatched: null,
                fileMessage: null,
                syncQuality: "idle",
              }));
              showNotice(
                `${peerLabel} disconnected — waiting for them to rejoin`,
                null
              );
            }
            break;
          }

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
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    };
  }, [showNotice, clearNotice]);

  useEffect(() => {
    const { filePath, duration, isLoaded } = bridge.playerState;
    if (
      !isLoaded ||
      !filePath ||
      (syncState.status !== "hosting" && syncState.status !== "connected")
    ) {
      return;
    }

    invoke("update_local_file", {
      filePath,
      durationSecs: duration,
    }).catch(console.error);

    const existing = loadLastSession();
    if (existing) {
      saveLastSession({
        ...existing,
        filePath,
        fileName: bridge.playerState.filename ?? existing.fileName,
        savedAtMs: Date.now(),
      });
    }
  }, [
    bridge.playerState.filePath,
    bridge.playerState.filename,
    bridge.playerState.duration,
    bridge.playerState.isLoaded,
    syncState.status,
    syncState.peerConnected,
  ]);

  // Notify peer immediately if window/app is closed normally without clearing saved resume session
  useEffect(() => {
    const onBeforeUnload = () => {
      if (syncRef.current.role !== "none") {
        invoke("leave_room").catch(() => {});
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onBeforeUnload);
    };
  }, []);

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

  const listActiveRooms = useCallback(async (): Promise<RoomListing[]> => {
    return await invoke<RoomListing[]>("list_active_rooms");
  }, []);

  const hostRoom = useCallback(
    async (password: string, roomNameOverride?: string): Promise<boolean> => {
      try {
        const myName = syncRef.current.localName;
        const roomName = roomNameOverride?.trim() || `${myName}'s room`;
        setChatMessages([]);
        setUnreadChat(0);
        setWhispers([]);
        setPeerTyping(false);
        setSyncState({
          ...makeInitialSync(myName),
          role: "host",
          status: "hosting",
          roomName,
          roomPassword: password,
        });
        const ps = bridgeRef.current.playerState;
        const ticket = await invoke<string>("host_room", {
          displayName: myName,
          password,
          filePath: ps.filePath,
          durationSecs: ps.duration,
          roomNameOverride: roomNameOverride ?? null,
        });
        saveLastSession({
          role: "host",
          password,
          roomName,
          hostName: myName,
          ticket,
          filePath: ps.filePath,
          fileName: ps.filename,
          savedAtMs: Date.now(),
        });
        setSyncState((prev) => ({
          ...prev,
          role: "host",
          status: "hosting",
          ticket,
          roomName,
          roomPassword: password,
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
    },
    []
  );

  const hostRoomRef = useRef(hostRoom);
  hostRoomRef.current = hostRoom;

  const joinRoom = useCallback(
    async (
      ticket: string,
      password: string,
      roomName?: string,
      hostName?: string,
      isRejoin?: boolean
    ): Promise<boolean> => {
      try {
        const myName = syncRef.current.localName;
        setChatMessages([]);
        setUnreadChat(0);
        setWhispers([]);
        setPeerTyping(false);
        setSyncState({
          ...makeInitialSync(myName),
          role: "guest",
          status: "connecting",
          ticket: ticket.trim(),
          roomName: roomName ?? null,
          roomPassword: password,
        });
        const ps = bridgeRef.current.playerState;
        await invoke("join_room", {
          ticket: ticket.trim(),
          password,
          displayName: myName,
          filePath: ps.filePath,
          durationSecs: ps.duration,
          isRejoin: Boolean(isRejoin),
        });
        saveLastSession({
          role: "guest",
          password,
          roomName: roomName ?? `${hostName ?? "Friend"}'s room`,
          hostName: hostName ?? "Friend",
          ticket: ticket.trim(),
          filePath: ps.filePath,
          fileName: ps.filename,
          savedAtMs: Date.now(),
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
    },
    []
  );

  const leaveRoom = useCallback(async () => {
    clearLastSession();
    setPendingResume(null);
    await invoke("leave_room").catch(console.error);
    await bridgeRef.current.setPlaybackSpeed(1.0);
    setChatMessages([]);
    setUnreadChat(0);
    setWhispers([]);
    setPeerTyping(false);
    setChatOpen(false);
    setSyncState(makeInitialSync(syncRef.current.localName));
  }, []);

  const dismissResume = useCallback(() => {
    clearLastSession();
    setPendingResume(null);
  }, []);

  const resumeSession = useCallback(
    async (
      loadFilePath: (path: string) => Promise<boolean>
    ): Promise<{ fileLoaded: boolean; connected: boolean }> => {
      const session = pendingResume;
      if (!session) return { fileLoaded: false, connected: false };
      setPendingResume(null);

      let fileLoaded = false;
      if (session.filePath) {
        fileLoaded = await loadFilePath(session.filePath);
      }

      let connected = false;
      const rooms = await listActiveRooms().catch(() => []);
      const migratedOrActive = rooms.find(
        (r) => r.roomName === session.roomName || r.hostName === session.hostName
      );

      if (session.role === "host") {
        // If User 2 took over the room while User 1 was away, join it as a rejoining peer!
        if (migratedOrActive) {
          connected = await joinRoom(
            migratedOrActive.ticket,
            session.password,
            migratedOrActive.roomName,
            migratedOrActive.hostName,
            true
          );
        } else {
          connected = await hostRoom(session.password, session.roomName);
        }
      } else {
        if (migratedOrActive) {
          connected = await joinRoom(
            migratedOrActive.ticket,
            session.password,
            migratedOrActive.roomName,
            migratedOrActive.hostName,
            true
          );
        }
        if (!connected && session.ticket) {
          connected = await joinRoom(
            session.ticket,
            session.password,
            session.roomName,
            session.hostName,
            true
          );
        }
      }

      return { fileLoaded, connected };
    },
    [pendingResume, hostRoom, joinRoom, listActiveRooms]
  );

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
    await invoke("send_typing", { isTyping: false }).catch(console.error);
    await invoke("send_chat", { text: trimmed }).catch(console.error);
  }, []);

  const sendTyping = useCallback((isTyping: boolean) => {
    if (!syncRef.current.peerConnected) return;
    invoke("send_typing", { isTyping }).catch(console.error);
  }, []);

  const toggleChat = useCallback((force?: boolean) => {
    setChatOpen((prev) => {
      const next = typeof force === "boolean" ? force : !prev;
      if (next) {
        setUnreadChat(0);
        setWhispers([]);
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
    whispers,
    peerTyping,
    chatOpen,
    isMismatchBlocked,
    pendingResume,
    renameUser,
    listActiveRooms,
    hostRoom,
    joinRoom,
    leaveRoom,
    dismissResume,
    resumeSession,
    clearNotice,
    sendChatMessage,
    sendTyping,
    toggleChat,
    syncTogglePlay,
    syncSeekTo,
    syncSeekBy,
  };
}