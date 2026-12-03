export type SubtitleStyle = "normal" | "netflix" | "yellow";
export type CropMode = "fit" | "fill" | "cinema";

export interface MediaTrack {
  id: number;
  type: "video" | "audio" | "sub";
  title: string;
  lang: string;
  selected: boolean;
}

export interface PlayerState {
  isReady: boolean;
  isLoaded: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  aspectRatio: number;
  volume: number;
  isMuted: boolean;
  filename: string | null;
  filePath: string | null;
  audioTracks: MediaTrack[];
  subtitleTracks: MediaTrack[];
  subtitleStyle: SubtitleStyle;
  subtitlePos: number;
  cropMode: CropMode;
  error: string | null;
}