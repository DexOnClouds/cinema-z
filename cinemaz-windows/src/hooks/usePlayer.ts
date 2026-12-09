import { useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  MpvConfig,
  MpvObservableProperty,
  command,
  getProperty,
  init,
  observeProperties,
  setProperty,
} from "tauri-plugin-libmpv-api";
import { CropMode, MediaTrack, PlayerState, SubtitleStyle } from "../types/player";

const OBSERVED_PROPERTIES = [
  ["pause", "flag"],
  ["time-pos", "double", "none"],
  ["duration", "double", "none"],
  ["video-params/aspect", "double", "none"],
  ["filename", "string", "none"],
  ["eof-reached", "flag", "none"],
] as const satisfies MpvObservableProperty[];

const MPV_CONFIG: MpvConfig = {
  initialOptions: {
    vo: "gpu-next",
    hwdec: "auto-safe",
    "keep-open": "yes",
    "sub-auto": "fuzzy",
    "sub-use-margins": "no",
    "sub-ass-force-margins": "no",
    "sub-scale-by-window": "no",
    "sub-font-size": 36,
  },
  observedProperties: OBSERVED_PROPERTIES,
};

let mpvInitPromise: Promise<string> | null = null;

function ensureMpvInit(): Promise<string> {
  if (mpvInitPromise) return mpvInitPromise;
  const promise = init(MPV_CONFIG).catch((err) => {
    mpvInitPromise = null;
    throw err;
  });
  mpvInitPromise = promise;
  return promise;
}

function getSavedSubStyle(): SubtitleStyle {
  const v = localStorage.getItem("cinemaz_sub_style");
  return v === "netflix" || v === "yellow" || v === "normal" ? v : "normal";
}

function getSavedSubPos(): number {
  const raw = Number(localStorage.getItem("cinemaz_sub_pos"));
  return Number.isFinite(raw) && raw >= 50 && raw <= 100 ? raw : 95;
}

async function applyMpvSubtitleStyle(style: SubtitleStyle) {
  if (style === "netflix") {
    // Clean crisp font inside subtle dark translucent box (no letter outline)
    await Promise.all([
      setProperty("sub-ass-override", "yes"),
      setProperty("sub-border-style", "opaque-box"),
      setProperty("sub-font", "Consolas"),
      setProperty("sub-font-size", 32),
      setProperty("sub-bold", false),
      setProperty("sub-color", "#FFFFFFFF"),
      setProperty("sub-border-color", "#72060606"),
      setProperty("sub-border-size", 4.5),
      setProperty("sub-back-color", "#00000000"),
      setProperty("sub-shadow-offset", 0),
      setProperty("sub-blur", 0),
    ]);
  } else if (style === "yellow") {
    // Minimal A24/indie pastel yellow with zero black border, soft drop shadow
    await Promise.all([
      setProperty("sub-ass-override", "yes"),
      setProperty("sub-border-style", "outline-and-shadow"),
      setProperty("sub-font", "Segoe UI Semibold"),
      setProperty("sub-font-size", 35),
      setProperty("sub-bold", false),
      setProperty("sub-color", "#FFFCE86C"),
      setProperty("sub-border-color", "#00000000"),
      setProperty("sub-border-size", 0),
      setProperty("sub-back-color", "#94000000"),
      setProperty("sub-shadow-offset", 1.6),
      setProperty("sub-blur", 0.35),
    ]);
  } else {
    // Clean minimal white with soft shadow (no harsh thick border)
    await Promise.all([
      setProperty("sub-ass-override", "no"),
      setProperty("sub-border-style", "outline-and-shadow"),
      setProperty("sub-font", "Segoe UI"),
      setProperty("sub-font-size", 35),
      setProperty("sub-bold", false),
      setProperty("sub-color", "#FFFFFFFF"),
      setProperty("sub-border-color", "#40000000"),
      setProperty("sub-border-size", 0.4),
      setProperty("sub-back-color", "#8C000000"),
      setProperty("sub-shadow-offset", 1.5),
      setProperty("sub-blur", 0.35),
    ]);
  }
}
async function applyMpvCrop(mode: CropMode) {
  if (mode === "fill") {
    await Promise.all([
      setProperty("panscan", 1.0),
      setProperty("video-zoom", 0.0),
    ]);
  } else if (mode === "cinema") {
    await Promise.all([
      setProperty("panscan", 1.0),
      setProperty("video-zoom", 0.38),
    ]);
  } else {
    await Promise.all([
      setProperty("panscan", 0.0),
      setProperty("video-zoom", 0.0),
    ]);
  }
}

export function usePlayer() {
  const [state, setState] = useState<PlayerState>(() => ({
    isReady: false,
    isLoaded: false,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    aspectRatio: 16 / 9,
    volume: 100,
    isMuted: false,
    filename: null,
    filePath: null,
    audioTracks: [],
    subtitleTracks: [],
    subtitleStyle: getSavedSubStyle(),
    subtitlePos: getSavedSubPos(),
    cropMode: "fit",
    error: null,
  }));

  const lastVolumeRef = useRef(100);
  const currentTimeRef = useRef(0);
  const isPlayingRef = useRef(false);
  const isLoadedRef = useRef(false);
  const durationRef = useRef(0);
  const speedRef = useRef(1.0);
  const cropModeRef = useRef<CropMode>("fit");

  useEffect(() => {
    currentTimeRef.current = state.currentTime;
    isPlayingRef.current = state.isPlaying;
    isLoadedRef.current = state.isLoaded;
    durationRef.current = state.duration;
    cropModeRef.current = state.cropMode;
  }, [
    state.currentTime,
    state.isPlaying,
    state.isLoaded,
    state.duration,
    state.cropMode,
  ]);

  const refreshTracks = useCallback(async () => {
    try {
      const count = (await getProperty("track-list/count", "int64")) ?? 0;
      const audioTracks: MediaTrack[] = [];
      const subtitleTracks: MediaTrack[] = [];

      for (let i = 0; i < count; i++) {
        const type = await getProperty(`track-list/${i}/type`, "string");
        if (type !== "audio" && type !== "sub") continue;

        const id = await getProperty(`track-list/${i}/id`, "int64");
        if (id === null) continue;

        let selected = false;
        let lang = "";
        let title = "";

        try {
          selected =
            (await getProperty(`track-list/${i}/selected`, "flag")) ?? false;
        } catch {
          selected = false;
        }
        try {
          lang = (await getProperty(`track-list/${i}/lang`, "string")) ?? "";
        } catch {
          lang = "";
        }
        try {
          title = (await getProperty(`track-list/${i}/title`, "string")) ?? "";
        } catch {
          title = "";
        }

        const track: MediaTrack = {
          id,
          type,
          lang: lang || "und",
          title: title || (lang ? lang.toUpperCase() : `Track ${id}`),
          selected,
        };

        if (type === "audio") audioTracks.push(track);
        if (type === "sub") subtitleTracks.push(track);
      }

      setState((prev) => ({ ...prev, audioTracks, subtitleTracks }));
    } catch (err) {
      console.error("Failed to read tracks:", err);
    }
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    async function setup() {
      try {
        await ensureMpvInit();
        if (cancelled) return;

        await applyMpvSubtitleStyle(getSavedSubStyle());
        await setProperty("sub-pos", getSavedSubPos());

        unlisten = await observeProperties(
          OBSERVED_PROPERTIES,
          ({ name, data }) => {
            switch (name) {
              case "pause":
                isPlayingRef.current = !data;
                setState((prev) => ({ ...prev, isPlaying: !data }));
                break;
              case "time-pos":
                if (typeof data === "number") {
                  currentTimeRef.current = data;
                  setState((prev) => ({ ...prev, currentTime: data }));
                }
                break;
              case "duration":
                if (typeof data === "number") {
                  durationRef.current = data;
                  setState((prev) => ({
                    ...prev,
                    duration: data,
                    isLoaded: data > 0,
                  }));
                  refreshTracks();
                }
                break;
              case "video-params/aspect":
                if (typeof data === "number" && data > 0.2) {
                  setState((prev) => ({ ...prev, aspectRatio: data }));
                }
                break;
              case "filename":
                setState((prev) => ({
                  ...prev,
                  filename: data ?? null,
                  isLoaded: Boolean(data),
                }));
                break;
              case "eof-reached":
                if (data === true) {
                  isPlayingRef.current = false;
                  setState((prev) => ({ ...prev, isPlaying: false }));
                }
                break;
            }
          }
        );

        setState((prev) => ({ ...prev, isReady: true, error: null }));
      } catch (err) {
        console.error("mpv init error:", err);
        setState((prev) => ({
          ...prev,
          error: `Failed to start video engine: ${String(err)}`,
        }));
      }
    }

    setup();

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, [refreshTracks]);

  const setVideoMargins = useCallback(
    async (left: number, right: number, top: number, bottom: number) => {
      const clamp = (v: number) => Math.max(0, Math.min(0.95, v));
      await Promise.all([
        setProperty("video-margin-ratio-left", clamp(left)),
        setProperty("video-margin-ratio-right", clamp(right)),
        setProperty("video-margin-ratio-top", clamp(top)),
        setProperty("video-margin-ratio-bottom", clamp(bottom)),
      ]);
    },
    []
  );

  const setSubtitleStyle = useCallback(async (style: SubtitleStyle) => {
    localStorage.setItem("cinemaz_sub_style", style);
    await applyMpvSubtitleStyle(style);
    setState((prev) => ({ ...prev, subtitleStyle: style }));
  }, []);

  const setSubtitlePos = useCallback(async (pos: number) => {
    const clamped = Math.max(50, Math.min(100, Math.round(pos)));
    localStorage.setItem("cinemaz_sub_pos", String(clamped));
    await setProperty("sub-pos", clamped);
    setState((prev) => ({ ...prev, subtitlePos: clamped }));
  }, []);

  const setCropMode = useCallback(async (mode: CropMode) => {
    cropModeRef.current = mode;
    await applyMpvCrop(mode);
    setState((prev) => ({ ...prev, cropMode: mode }));
  }, []);

  const syncCropForView = useCallback(async (inTheater: boolean) => {
    if (inTheater) {
      await applyMpvCrop("fit");
    } else {
      await applyMpvCrop(cropModeRef.current);
    }
  }, []);

  const setPlaybackSpeed = useCallback(async (speed: number) => {
    if (Math.abs(speedRef.current - speed) < 0.005) return;
    speedRef.current = speed;
    await setProperty("speed", speed);
  }, []);

  const loadFilePath = useCallback(async (selected: string): Promise<boolean> => {
    try {
      await setProperty("pause", true);
      await setProperty("speed", 1.0);
      speedRef.current = 1.0;
      await applyMpvCrop("fit");
      await command("loadfile", [selected, "replace"]);
      await setProperty("pause", true);

      const fallbackName = selected.split(/[/\\]/).pop() ?? selected;

      setState((prev) => ({
        ...prev,
        filePath: selected,
        filename: fallbackName,
        isLoaded: true,
        isPlaying: false,
        currentTime: 0,
        error: null,
      }));
      return true;
    } catch (err) {
      console.error("Failed to open file:", err);
      setState((prev) => ({
        ...prev,
        error: `Could not load video: ${String(err)}`,
      }));
      return false;
    }
  }, []);

  const openFile = useCallback(async (): Promise<boolean> => {
    try {
      const selected = await open({
        multiple: false,
        title: "Select a Movie or Video",
        filters: [
          {
            name: "Video Files",
            extensions: [
              "mp4",
              "mkv",
              "avi",
              "mov",
              "webm",
              "m4v",
              "flv",
              "wmv",
              "ts",
            ],
          },
          { name: "All Files", extensions: ["*"] },
        ],
      });

      if (!selected || Array.isArray(selected)) return false;
      return await loadFilePath(selected);
    } catch (err) {
      console.error("Failed to open file:", err);
      setState((prev) => ({
        ...prev,
        error: `Could not load video: ${String(err)}`,
      }));
      return false;
    }
  }, [loadFilePath]);

  const startPlayback = useCallback(async () => {
    if (!isLoadedRef.current) return;
    await setProperty("pause", false);
    isPlayingRef.current = true;
    setState((prev) => ({ ...prev, isPlaying: true }));
  }, []);

  const pausePlayback = useCallback(async () => {
    if (!isLoadedRef.current) return;
    await setProperty("pause", true);
    await setPlaybackSpeed(1.0);
    isPlayingRef.current = false;
    setState((prev) => ({ ...prev, isPlaying: false }));
  }, [setPlaybackSpeed]);

  const togglePlay = useCallback(async (): Promise<boolean> => {
    if (!isLoadedRef.current) return false;
    const nextPaused = isPlayingRef.current;
    await setProperty("pause", nextPaused);
    if (nextPaused) {
      await setPlaybackSpeed(1.0);
    }
    return !nextPaused;
  }, [setPlaybackSpeed]);

  const seekTo = useCallback(async (seconds: number): Promise<number> => {
    if (!isLoadedRef.current) return 0;
    const dur = durationRef.current;
    const clamped = Math.max(0, Math.min(seconds, dur || seconds));
    await setProperty("time-pos", clamped);
    currentTimeRef.current = clamped;
    setState((prev) => ({ ...prev, currentTime: clamped }));
    return clamped;
  }, []);

  const seekBy = useCallback(async (delta: number): Promise<number> => {
    if (!isLoadedRef.current) return 0;
    const dur = durationRef.current;
    const target = Math.max(
      0,
      Math.min(currentTimeRef.current + delta, dur || currentTimeRef.current + delta)
    );
    await setProperty("time-pos", target);
    currentTimeRef.current = target;
    setState((prev) => ({ ...prev, currentTime: target }));
    return target;
  }, []);

  const applyRemotePlay = useCallback(
    async (positionSecs: number) => {
      if (!isLoadedRef.current) return;
      if (Math.abs(currentTimeRef.current - positionSecs) > 0.3) {
        await seekTo(positionSecs);
      }
      await setPlaybackSpeed(1.0);
      await setProperty("pause", false);
      isPlayingRef.current = true;
      setState((prev) => ({ ...prev, isPlaying: true }));
    },
    [seekTo, setPlaybackSpeed]
  );

  const applyRemotePause = useCallback(
    async (positionSecs: number) => {
      if (!isLoadedRef.current) return;
      await setProperty("pause", true);
      await setPlaybackSpeed(1.0);
      if (Math.abs(currentTimeRef.current - positionSecs) > 0.35) {
        await seekTo(positionSecs);
      }
      isPlayingRef.current = false;
      setState((prev) => ({ ...prev, isPlaying: false }));
    },
    [seekTo, setPlaybackSpeed]
  );

  const applyRemoteSeek = useCallback(
    async (positionSecs: number) => {
      if (!isLoadedRef.current) return;
      await seekTo(positionSecs);
    },
    [seekTo]
  );

  const changeVolume = useCallback(async (val: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    if (clamped > 0) lastVolumeRef.current = clamped;
    await setProperty("volume", clamped);
    await setProperty("mute", clamped === 0);
    setState((prev) => ({
      ...prev,
      volume: clamped,
      isMuted: clamped === 0,
    }));
  }, []);

  const toggleMute = useCallback(async () => {
    if (state.isMuted || state.volume === 0) {
      const restore = lastVolumeRef.current || 80;
      await changeVolume(restore);
    } else {
      lastVolumeRef.current = state.volume;
      await setProperty("mute", true);
      setState((prev) => ({ ...prev, isMuted: true }));
    }
  }, [state.isMuted, state.volume, changeVolume]);

  const selectAudioTrack = useCallback(
    async (id: number) => {
      await command("set", ["aid", String(id)]);
      await refreshTracks();
    },
    [refreshTracks]
  );

  const selectSubtitleTrack = useCallback(
    async (id: number | "no") => {
      await command("set", ["sid", id === "no" ? "no" : String(id)]);
      await refreshTracks();
    },
    [refreshTracks]
  );

  const addExternalSubtitle = useCallback(async () => {
    const subPath = await open({
      multiple: false,
      title: "Select Subtitle File",
      filters: [
        {
          name: "Subtitle Files",
          extensions: ["srt", "ass", "ssa", "vtt", "sub"],
        },
      ],
    });
    if (!subPath || Array.isArray(subPath)) return;

    await command("sub-add", [subPath, "select"]);
    setTimeout(refreshTracks, 250);
  }, [refreshTracks]);

  return {
    state,
    openFile,
    loadFilePath,
    startPlayback,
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
  };
}