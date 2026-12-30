import type { MutableRefObject } from "react";
import type { SongSegment, SpatialMode } from "../../../types/wavecraft";
import type { LyricCue } from "../lyrics/lyricsShared";
import type { AtmospherePreset, RainIntensity } from "./cafeDirector";
import type {
  CameraViewMode,
  HighwayMoodMode,
  TrafficDensity,
} from "./midnightHighwayV2Director";
import type { AudioEnergyFrame, SongSection } from "./StadiumVisualizer";

export type VisualizerSectionOverride = "auto" | SongSection;
export type VisualizerSpatialOverride = "auto" | SpatialMode;
export type HighwayCameraMode = "cockpit" | "chase";
export type HighwayRecipeMood = "original" | "lofi_slowed" | "nightcore_fast" | "phonk_bass";

export type VisualizerSceneId =
  | "spectrum-orbit"
  | "midnight-highway"
  | "rainy-cafe"
  | "sunday-meadow"
  | "dusk-silhouette";

export type VisualizerQuality = "balanced" | "high";

export type VisualizerLyricsLang = "original" | "hinglish" | "english";

export const VISUALIZER_SCENES: ReadonlyArray<{
  id: VisualizerSceneId;
  label: string;
  subtitle: string;
}> = [
  {
    id: "spectrum-orbit",
    label: "Concert Stadium",
    subtitle: "3D concert arena & spatial soundfield",
  },
  {
    id: "midnight-highway",
    label: "Midnight Highway",
    subtitle: "Late-night coastal road & neon horizon",
  },
  {
    id: "rainy-cafe",
    label: "Rainy Cafe Window",
    subtitle: "Warm glass droplets & lo-fi ambience",
  },
  {
    id: "sunday-meadow",
    label: "Sunday Meadow",
    subtitle: "Sunlit hillside, Walkman & wildflowers",
  },
  {
    id: "dusk-silhouette",
    label: "Dusk Silhouette",
    subtitle: "Minimalist twilight horizon & breath",
  },
];

export interface AudioEnergySnapshot {
  bass: number;
  mid: number;
  treble: number;
  overall: number;
  bins: Uint8Array<ArrayBuffer>;
}

export interface VisualizerSceneProps {
  enabled: boolean;
  onToggleEnabled: () => void;
  getAudioEnergy: () => AudioEnergySnapshot;
  energyRef: MutableRefObject<AudioEnergyFrame>;
  isPlaying: boolean;
  currentTimeSec: number;
  getCurrentTime: () => number;
  durationSec: number;
  tempoRatio: number;
  syncOffsetSec: number;
  cuesAlreadyScaled: boolean;
  cues: LyricCue[];
  segments?: SongSegment[];
  trackBpm?: number | null;
  reverbMix?: number;
  bassBoost?: number;
  recipeMood?: HighwayRecipeMood;
  cameraMode: HighwayCameraMode;
  showRearMirror: boolean;
  showSideMirror: boolean;
  highwayV2CameraMode: CameraViewMode;
  highwayV2MoodMode: HighwayMoodMode;
  highwayV2TrafficDensity: TrafficDensity;
  highwayV2ShowReflections: boolean;
  highwayV2ShowBloom: boolean;
  highwayV2ShowFog: boolean;
  highwayV2ReducedMotion: boolean;
  cafeNextLinePreview: boolean;
  cafeRainIntensity: RainIntensity;
  cafeAtmosphere: AtmospherePreset;
  cafeShowSill: boolean;
  cafeShowTraffic: boolean;
  cafeShowReflections: boolean;
  cafeReducedMotion: boolean;
  meadowCatAnimations: boolean;
  meadowCharacterReactions: boolean;
  meadowWalkmanAnimation: boolean;
  meadowShowButterfly: boolean;
  meadowFloatingPetals: boolean;
  meadowWindAnimation: boolean;
  meadowReducedMotion: boolean;
  accentColor: string;
  coverUrl: string | null;
  trackTitle: string;
  artist: string;
  showLyrics: boolean;
  audioReactive: boolean;
  reactivity: number;
  quality: VisualizerQuality;
  spatialMode: SpatialMode;
  sectionAware: boolean;
  sectionOverride: VisualizerSectionOverride;
  isFullscreen: boolean;
}
