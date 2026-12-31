import {
  Activity,
  Disc3,
  Languages,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ApiError,
  analyzeStructure,
  createPlan,
  createPreset,
  createRemix,
  deletePreset,
  deleteRemix,
  deleteTrack,
  fetchLrclibLyrics,
  importLrcLyrics,
  listAmbience,
  listPresets,
  listTrackRemixes,
  listTracks,
  planFromPrompt,
  remixAudioUrl,
  remixRecipeUrl,
  renameRemix,
  romanizeLyrics,
  selectLyricsSource,
  separateTrack,
  trackCoverUrl,
  transcribeLyrics,
  updateLyricsOffset,
  updateTrackBpm,
} from "./api/client";
import { getTrackInitials } from "./components/CoverArt";
import { ItunesEnrichModal } from "./components/ItunesEnrichModal";
import { RemixStudioPanel } from "./components/RemixStudioPanel";
import { SongDnaPanel } from "./components/SongDnaPanel";
import { FloatingToastStack, type StudioToast } from "./components/studio/FloatingToastStack";
import { activeGlassPillStyle, FrostedGlassLayer } from "./components/studio/FrostedGlassSurface";
import FloatingTransportDock, { type LoopMode } from "./components/studio/FloatingTransportDock";
import LibrarySidebar, { type LibraryTrackItem } from "./components/studio/LibrarySidebar";
import {
  LYRICS_STYLE_OPTIONS,
  LyricsCanvas,
  LyricsControlRail,
  type LyricsDisplayLanguage,
  type LyricsStyleId,
} from "./components/studio/LyricsStage";
import { tokenize, type LyricCue as StageLyricCue } from "./components/studio/lyrics/lyricsShared";
import { useAudioEnergy } from "./components/studio/visualizer/useAudioEnergy";
import type { AtmospherePreset, RainIntensity } from "./components/studio/visualizer/cafeDirector";
import type {
  CameraViewMode,
  HighwayMoodMode,
  TrafficDensity,
} from "./components/studio/visualizer/midnightHighwayV2Director";
import { VisualizerPanel } from "./components/studio/visualizer/VisualizerPanel";
import { VisualizerStage } from "./components/studio/visualizer/VisualizerStage";
import {
  VISUALIZER_SCENES,
  type HighwayCameraMode,
  type HighwayRecipeMood,
  type VisualizerLyricsLang,
  type VisualizerQuality,
  type VisualizerSceneId,
  type VisualizerSectionOverride,
  type VisualizerSpatialOverride,
} from "./components/studio/visualizer/visualizerShared";
import MarqueeText from "./components/studio/MarqueeText";
import MiniDiscProgress from "./components/studio/MiniDiscProgress";
import type { PreviewStatus } from "./components/studio/PresetsStudio";
import { resolveActiveAccentColor, resolvePresetVisual } from "./components/studio/presetVisuals";
import RemixSleeveDeck, { type RemixSleeveItem } from "./components/studio/RemixSleeveDeck";
import SectionProgressBar from "./components/studio/SectionProgressBar";
import type { VinylMood } from "./components/studio/VinylDock";
import { WaveCraftLogo } from "./components/studio/WaveCraftLogo";
import { WaveCraftWordmark } from "./components/studio/WaveCraftWordmark";
import WaveVolumeBar from "./components/studio/WaveVolumeBar";
import { UploadForm } from "./components/UploadForm";
import {
  type PlaybackStateSnapshot,
  WaveformPlayer,
  type WaveformPlayerHandle,
} from "./components/WaveformPlayer";
import type {
  AmbienceItem,
  IntentPayload,
  JobEvent,
  LyricsSourceKey,
  PlanResponse,
  Preset,
  RemixItem,
  RemixPlan,
  SpatialMode,
  Track,
  TrackLyrics,
  TrackUploadResponse,
  WhisperLanguage,
  WhisperModel,
} from "./types/wavecraft";

type StudioView = "studio" | "lyrics" | "visualizer";

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function resolveRemixMood(remix: RemixItem): VinylMood {
  const plan = remix.render.remix_plan;
  const style = remix.intent?.style ?? "";
  const spatialMode = plan.spatial_8d.mode ?? (plan.spatial_8d.enabled ? "8d" : "off");
  if (
    spatialMode === "4d" ||
    spatialMode === "8d" ||
    spatialMode === "stereo_wide" ||
    style === "in_another_room" ||
    style === "another_room" ||
    style === "underwater" ||
    style === "spatial_8d"
  ) {
    return "spatial";
  }
  if (
    style === "slowed_reverb" ||
    style === "sad_heartbreak" ||
    style === "ambient_chill" ||
    style === "late_night_drive"
  ) {
    return "slowed";
  }
  if (style === "lofi" || style === "old_radio") {
    return "lofi";
  }
  if (
    style === "phonk_drift" ||
    style === "club_dj" ||
    style === "speed_up" ||
    style === "nightcore" ||
    style === "gym_bass"
  ) {
    return "energy";
  }
  return "custom";
}

function resolveVinylMood(
  effectiveMode: "original" | "remix",
  activeRemix: RemixItem | null,
): VinylMood {
  if (effectiveMode !== "remix" || !activeRemix || activeRemix.render.status !== "completed") {
    return "original";
  }
  return resolveRemixMood(activeRemix);
}

function humanizeStyle(style: string): string {
  return style
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function triggerFileDownload(url: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function App() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<StudioView>("studio");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.sidebar.collapsed") === "true";
    } catch {
      return false;
    }
  });
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadAnchorRect, setUploadAnchorRect] = useState<{
    top: number;
    bottom: number;
    left: number;
    right: number;
  } | null>(null);
  const uploadPopoverRef = useRef<HTMLDivElement>(null);

  const openUploadPopover = useCallback((anchorEl?: HTMLElement | null) => {
    if (anchorEl) {
      const r = anchorEl.getBoundingClientRect();
      setUploadAnchorRect({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
    } else {
      setUploadAnchorRect(null);
    }
    setUploadModalOpen((prev) => (anchorEl ? !prev : true));
  }, []);

  useEffect(() => {
    if (!uploadModalOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (uploadPopoverRef.current?.contains(target)) return;
      if (target?.closest("[data-upload-trigger='true']")) return;
      setUploadModalOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [uploadModalOpen]);
  const [enrichModalOpen, setEnrichModalOpen] = useState(false);

  const [activeJobs, setActiveJobs] = useState<Array<{ id: string; label?: string }>>([]);
  const enqueueActiveJob = useCallback((id: string, label?: string) => {
    setActiveJobs((prev) => (prev.some((j) => j.id === id) ? prev : [...prev, { id, label }]));
  }, []);
  const [separating, setSeparating] = useState(false);
  const [analyzingStructure, setAnalyzingStructure] = useState(false);
  const [fetchingLyrics, setFetchingLyrics] = useState(false);
  const [transcribingLyrics, setTranscribingLyrics] = useState(false);
  const [importingLyrics, setImportingLyrics] = useState(false);
  const [romanizingLyrics, setRomanizingLyrics] = useState(false);
  const [lyricsSourceByTrack, setLyricsSourceByTrack] = useState<Record<string, LyricsSourceKey>>({});
  const [lyricsDisplayLang, setLyricsDisplayLang] = useState<LyricsDisplayLanguage>("original");
  const [lyricsDisplayLayout, setLyricsDisplayLayout] = useState<LyricsStyleId>(() => {
    try {
      const saved = window.localStorage.getItem("wavecraft.lyrics.style");
      if (saved && LYRICS_STYLE_OPTIONS.some((o) => o.id === saved)) {
        return saved as LyricsStyleId;
      }
    } catch {
      // Ignore storage failures
    }
    return "list";
  });
  const handleChangeLyricsStyle = useCallback((nextStyle: LyricsStyleId) => {
    setLyricsDisplayLayout(nextStyle);
    try {
      window.localStorage.setItem("wavecraft.lyrics.style", nextStyle);
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [lyricsAutoScroll, setLyricsAutoScroll] = useState(true);
  const [lyricsShowTimestamps, setLyricsShowTimestamps] = useState(true);

  const [visualizerEnabled, setVisualizerEnabled] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem("wavecraft.visualizer.enabled");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const handleToggleVisualizerEnabled = useCallback((next: boolean) => {
    setVisualizerEnabled(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.enabled", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [visualizerScene, setVisualizerScene] = useState<VisualizerSceneId>(() => {
    try {
      const saved = window.localStorage.getItem("wavecraft.visualizer.scene");
      if (saved && VISUALIZER_SCENES.some((s) => s.id === saved)) {
        return saved as VisualizerSceneId;
      }
    } catch {
      // Ignore storage failures
    }
    return "spectrum-orbit";
  });
  const handleChangeVisualizerScene = useCallback((nextScene: VisualizerSceneId) => {
    setVisualizerScene(nextScene);
    try {
      window.localStorage.setItem("wavecraft.visualizer.scene", nextScene);
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [visualizerShowLyrics, setVisualizerShowLyrics] = useState(true);
  const [visualizerLyricsLang, setVisualizerLyricsLang] =
    useState<VisualizerLyricsLang>("original");
  const [visualizerAudioReactive, setVisualizerAudioReactive] = useState(true);
  const [visualizerReactivity, setVisualizerReactivity] = useState(1.0);
  const [visualizerQuality, setVisualizerQuality] = useState<VisualizerQuality>("balanced");
  const [visualizerCameraMode, setVisualizerCameraMode] = useState<HighwayCameraMode>(() => {
    try {
      const saved = window.localStorage.getItem("wavecraft.visualizer.camera");
      if (saved === "cockpit" || saved === "chase") return saved;
    } catch {
      // Ignore storage failures
    }
    return "cockpit";
  });
  const handleChangeVisualizerCameraMode = useCallback((mode: HighwayCameraMode) => {
    setVisualizerCameraMode(mode);
    try {
      window.localStorage.setItem("wavecraft.visualizer.camera", mode);
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [visualizerShowRearMirror, setVisualizerShowRearMirror] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.rearMirror") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleVisualizerRearMirror = useCallback((next: boolean) => {
    setVisualizerShowRearMirror(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.rearMirror", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [visualizerShowSideMirror, setVisualizerShowSideMirror] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.sideMirror") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleVisualizerSideMirror = useCallback((next: boolean) => {
    setVisualizerShowSideMirror(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.sideMirror", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [highwayV2CameraMode, setHighwayV2CameraMode] = useState<CameraViewMode>(() => {
    try {
      const saved = window.localStorage.getItem("wavecraft.visualizer.highwayV2.cameraMode");
      if (
        saved === "auto" ||
        saved === "rear_chase" ||
        saved === "low_rear" ||
        saved === "elevated_chase"
      ) {
        return saved;
      }
    } catch {
      // Ignore storage failures
    }
    return "auto";
  });
  const handleChangeHighwayV2CameraMode = useCallback((mode: CameraViewMode) => {
    setHighwayV2CameraMode(mode);
    try {
      window.localStorage.setItem("wavecraft.visualizer.highwayV2.cameraMode", mode);
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [highwayV2MoodMode, setHighwayV2MoodMode] = useState<HighwayMoodMode>(() => {
    try {
      const saved = window.localStorage.getItem("wavecraft.visualizer.highwayV2.moodMode");
      if (
        saved === "auto" ||
        saved === "midnight" ||
        saved === "golden_hour" ||
        saved === "blue_hour" ||
        saved === "noir"
      ) {
        return saved;
      }
    } catch {
      // Ignore storage failures
    }
    return "auto";
  });
  const handleChangeHighwayV2MoodMode = useCallback((mode: HighwayMoodMode) => {
    setHighwayV2MoodMode(mode);
    try {
      window.localStorage.setItem("wavecraft.visualizer.highwayV2.moodMode", mode);
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [highwayV2TrafficDensity, setHighwayV2TrafficDensity] = useState<TrafficDensity>(() => {
    try {
      const saved = window.localStorage.getItem("wavecraft.visualizer.highwayV2.trafficDensity");
      if (saved === "sparse" || saved === "balanced" || saved === "dense") return saved;
    } catch {
      // Ignore storage failures
    }
    return "balanced";
  });
  const handleChangeHighwayV2TrafficDensity = useCallback((density: TrafficDensity) => {
    setHighwayV2TrafficDensity(density);
    try {
      window.localStorage.setItem("wavecraft.visualizer.highwayV2.trafficDensity", density);
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [highwayV2ShowReflections, setHighwayV2ShowReflections] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.highwayV2.showReflections") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleHighwayV2ShowReflections = useCallback((next: boolean) => {
    setHighwayV2ShowReflections(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.highwayV2.showReflections", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [highwayV2ShowBloom, setHighwayV2ShowBloom] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.highwayV2.showBloom") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleHighwayV2ShowBloom = useCallback((next: boolean) => {
    setHighwayV2ShowBloom(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.highwayV2.showBloom", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [highwayV2ShowFog, setHighwayV2ShowFog] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.highwayV2.showFog") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleHighwayV2ShowFog = useCallback((next: boolean) => {
    setHighwayV2ShowFog(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.highwayV2.showFog", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [visualizerReducedMotion, setVisualizerReducedMotion] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.reducedMotion") === "true";
    } catch {
      return false;
    }
  });
  const handleToggleVisualizerReducedMotion = useCallback((next: boolean) => {
    setVisualizerReducedMotion(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.reducedMotion", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [cafeNextLinePreview, setCafeNextLinePreview] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.cafe.nextLinePreview") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleCafeNextLinePreview = useCallback((next: boolean) => {
    setCafeNextLinePreview(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.cafe.nextLinePreview", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [cafeRainIntensity, setCafeRainIntensity] = useState<RainIntensity>(() => {
    try {
      const saved = window.localStorage.getItem("wavecraft.visualizer.cafe.rainIntensity");
      if (saved === "light" || saved === "steady" || saved === "heavy") return saved;
    } catch {
      // Ignore storage failures
    }
    return "steady";
  });
  const handleChangeCafeRainIntensity = useCallback((next: RainIntensity) => {
    setCafeRainIntensity(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.cafe.rainIntensity", next);
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [cafeAtmosphere, setCafeAtmosphere] = useState<AtmospherePreset>(() => {
    try {
      const saved = window.localStorage.getItem("wavecraft.visualizer.cafe.atmosphere");
      if (saved === "auto" || saved === "soft" || saved === "dense") return saved;
    } catch {
      // Ignore storage failures
    }
    return "auto";
  });
  const handleChangeCafeAtmosphere = useCallback((next: AtmospherePreset) => {
    setCafeAtmosphere(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.cafe.atmosphere", next);
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [cafeShowSill, setCafeShowSill] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.cafe.showSill") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleCafeShowSill = useCallback((next: boolean) => {
    setCafeShowSill(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.cafe.showSill", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [cafeShowTraffic, setCafeShowTraffic] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.cafe.showTraffic") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleCafeShowTraffic = useCallback((next: boolean) => {
    setCafeShowTraffic(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.cafe.showTraffic", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [cafeShowReflections, setCafeShowReflections] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.cafe.showReflections") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleCafeShowReflections = useCallback((next: boolean) => {
    setCafeShowReflections(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.cafe.showReflections", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [meadowCatAnimations, setMeadowCatAnimations] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.meadow.catAnimations") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleMeadowCatAnimations = useCallback((next: boolean) => {
    setMeadowCatAnimations(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.meadow.catAnimations", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [meadowCharacterReactions, setMeadowCharacterReactions] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.meadow.characterReactions") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleMeadowCharacterReactions = useCallback((next: boolean) => {
    setMeadowCharacterReactions(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.meadow.characterReactions", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [meadowWalkmanAnimation, setMeadowWalkmanAnimation] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.meadow.walkmanAnimation") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleMeadowWalkmanAnimation = useCallback((next: boolean) => {
    setMeadowWalkmanAnimation(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.meadow.walkmanAnimation", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [meadowShowButterfly, setMeadowShowButterfly] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.meadow.showButterfly") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleMeadowShowButterfly = useCallback((next: boolean) => {
    setMeadowShowButterfly(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.meadow.showButterfly", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [meadowFloatingPetals, setMeadowFloatingPetals] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.meadow.floatingPetals") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleMeadowFloatingPetals = useCallback((next: boolean) => {
    setMeadowFloatingPetals(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.meadow.floatingPetals", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [meadowWindAnimation, setMeadowWindAnimation] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("wavecraft.visualizer.meadow.windAnimation") !== "false";
    } catch {
      return true;
    }
  });
  const handleToggleMeadowWindAnimation = useCallback((next: boolean) => {
    setMeadowWindAnimation(next);
    try {
      window.localStorage.setItem("wavecraft.visualizer.meadow.windAnimation", String(next));
    } catch {
      // Ignore storage failures
    }
  }, []);
  const [visualizerSectionOverride, setVisualizerSectionOverride] =
    useState<VisualizerSectionOverride>("auto");
  const [visualizerSpatialOverride, setVisualizerSpatialOverride] =
    useState<VisualizerSpatialOverride>("auto");
  const [visualizerFullscreen, setVisualizerFullscreen] = useState(false);
  const [visualizerFullscreenSeq, setVisualizerFullscreenSeq] = useState(0);
  const [playbackTimeSec, setPlaybackTimeSec] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number } | null>(null);
  const [loopMode, setLoopMode] = useState<LoopMode>("off");
  const cycleLoopMode = useCallback(() => {
    setLoopMode((prev) => (prev === "off" ? "once" : prev === "once" ? "loop" : "off"));
  }, []);
  const handleTrackEnded = useCallback(() => {
    if (loopMode === "once") {
      setLoopMode("off");
      playerRef.current?.replay();
    } else if (loopMode === "loop") {
      playerRef.current?.replay();
    }
  }, [loopMode]);
  const [clearNoticeSignal, setClearNoticeSignal] = useState(0);
  const [toasts, setToasts] = useState<StudioToast[]>([]);
  const toastIdRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((kind: StudioToast["kind"], text: string) => {
    const id = `toast-${++toastIdRef.current}`;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
  }, []);

  const setError = useCallback(
    (msg: string | null) => {
      if (msg === null) {
        setToasts((prev) => prev.filter((t) => t.kind !== "error"));
        return;
      }
      pushToast("error", msg);
    },
    [pushToast],
  );

  const [presets, setPresets] = useState<Preset[]>([]);
  const [ambienceItems, setAmbienceItems] = useState<AmbienceItem[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [currentPlan, setCurrentPlan] = useState<PlanResponse | null>(null);
  const [promptPlan, setPromptPlan] = useState<PlanResponse | null>(null);
  const [planning, setPlanning] = useState(false);
  const [promptPlanning, setPromptPlanning] = useState(false);
  const [rendering, setRendering] = useState(false);

  const [remixes, setRemixes] = useState<RemixItem[]>([]);
  const [activeRemixId, setActiveRemixId] = useState<string | null>(null);
  const [studioTabRequest, setStudioTabRequest] = useState<{
    tab: "presets" | "prompt" | "knobs" | "info";
    seq: number;
  } | null>(null);

  const playerRef = useRef<WaveformPlayerHandle | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewEsRef = useRef<EventSource | null>(null);
  const ephemeralPreviewIdsRef = useRef<Set<string>>(new Set());
  const [previewStatus, setPreviewStatus] = useState<PreviewStatus>("idle");
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewCurrentSec, setPreviewCurrentSec] = useState(0);
  const [previewDurationSec, setPreviewDurationSec] = useState(30);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [playbackState, setPlaybackState] = useState<PlaybackStateSnapshot>({
    playing: false,
    currentTime: 0,
    duration: 0,
    volume: 0.85,
    muted: false,
    effectiveMode: "original",
    loudnessLabel: null,
  });
  const mainPlayingRef = useRef(false);
  mainPlayingRef.current = playbackState.playing;

  const pauseMainPlayer = useCallback(() => {
    const handle = playerRef.current as Partial<WaveformPlayerHandle> | null;
    if (!handle) return;
    if (typeof handle.pause === "function") {
      handle.pause();
    } else if (mainPlayingRef.current && typeof handle.togglePlay === "function") {
      handle.togglePlay();
    }
  }, []);

  const refreshTracks = useCallback(async (selectTrackId?: string) => {
    try {
      const items = await listTracks();
      setTracks(items);
      if (selectTrackId) {
        setSelectedId(selectTrackId);
      } else {
        setSelectedId((prev) =>
          prev && items.some((t) => t.id === prev) ? prev : (items[0]?.id ?? null),
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to load tracks.");
    }
  }, []);

  const refreshRemixes = useCallback(async (trackId: string, selectRemixId?: string) => {
    try {
      const allItems = await listTrackRemixes(trackId);
      const items = allItems.filter((r) => !ephemeralPreviewIdsRef.current.has(r.id));
      setRemixes(items);
      if (selectRemixId) {
        setActiveRemixId(selectRemixId);
      } else {
        setActiveRemixId((prev) =>
          prev && items.some((r) => r.id === prev) ? prev : (items[0]?.id ?? null),
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to load remixes.");
    }
  }, []);

  const refreshPresets = useCallback(async () => {
    try {
      const items = await listPresets();
      setPresets(items);
    } catch {
      // ignore initial load error
    }
  }, []);

  useEffect(() => {
    void refreshTracks();
    void refreshPresets();
    void listAmbience().then(setAmbienceItems).catch(() => undefined);
  }, [refreshTracks, refreshPresets]);

  const resetInlinePreview = useCallback(() => {
    previewEsRef.current?.close();
    previewEsRef.current = null;
    const el = previewAudioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setPreviewStatus("idle");
    setPreviewPlaying(false);
    setPreviewCurrentSec(0);
    setPreviewDurationSec(30);
    setPreviewAudioUrl(null);
  }, []);

  useEffect(() => {
    resetInlinePreview();
    setSelectedPresetId(null);
    setCurrentPlan(null);
    setPromptPlan(null);
    if (selectedId) {
      void refreshRemixes(selectedId);
    } else {
      setRemixes([]);
      setActiveRemixId(null);
    }
  }, [selectedId, refreshRemixes, resetInlinePreview]);

  useEffect(() => {
    if (playbackState.playing) {
      previewAudioRef.current?.pause();
    }
  }, [playbackState.playing]);

  // Global keyboard shortcuts (ignored inside inputs, textareas, selects)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && uploadModalOpen) {
        setUploadModalOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === "Space") {
        e.preventDefault();
        playerRef.current?.togglePlay();
      } else if (e.key === "a" || e.key === "A") {
        e.preventDefault();
        playerRef.current?.toggleAbMode();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        playerRef.current?.seekBy(-5);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        playerRef.current?.seekBy(5);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [uploadModalOpen]);

  const selectedTrack = tracks.find((t) => t.id === selectedId) ?? null;
  const activeRemix = remixes.find((r) => r.id === activeRemixId) ?? null;
  const selectedIndex = tracks.findIndex((t) => t.id === selectedId);
  const hasPrevTrack = selectedIndex > 0;
  const hasNextTrack = selectedIndex >= 0 && selectedIndex < tracks.length - 1;

  function handleToggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("wavecraft.sidebar.collapsed", String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  function handlePrevTrack() {
    if (hasPrevTrack) {
      setSelectedId(tracks[selectedIndex - 1].id);
    }
  }

  function handleNextTrack() {
    if (hasNextTrack) {
      setSelectedId(tracks[selectedIndex + 1].id);
    }
  }

  function handleUploaded(res: TrackUploadResponse) {
    setError(null);
    if (res.job_id) {
      enqueueActiveJob(res.job_id, "Analyzing Track");
    }
    void refreshTracks(res.track_id);
    setActiveView("studio");
    setUploadModalOpen(false);
  }

  const handleJobFinished = useCallback(
    (event: JobEvent) => {
      setActiveJobs((prev) => prev.filter((j) => j.id !== event.job_id));
      void refreshTracks(event.track_id);
      if (event.job_type === "render") {
        void refreshRemixes(event.track_id);
      }
      if (event.status === "completed" && event.job_type === "analyze") {
        setClearNoticeSignal((n) => n + 1);
      }
    },
    [refreshTracks, refreshRemixes],
  );

  async function handleSeparate(track: Track) {
    setSeparating(true);
    setError(null);
    try {
      const res = await separateTrack(track.id);
      if (res.job_id) {
        enqueueActiveJob(res.job_id, "Extracting Stems");
      } else {
        await refreshTracks(track.id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to start stem separation.");
    } finally {
      setSeparating(false);
    }
  }

  async function handleAnalyzeStructure(track: Track) {
    setAnalyzingStructure(true);
    setError(null);
    try {
      const res = await analyzeStructure(track.id);
      if (res.job_id) {
        enqueueActiveJob(res.job_id, "Analyzing Structure");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to start structure analysis.");
    } finally {
      setAnalyzingStructure(false);
    }
  }

  async function handleFetchLyrics(track: Track) {
    setFetchingLyrics(true);
    setError(null);
    try {
      await fetchLrclibLyrics(track.id);
      await refreshTracks(track.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to fetch official lyrics.");
    } finally {
      setFetchingLyrics(false);
    }
  }

  async function handleOffsetLyrics(
    track: Track,
    nextOffsetSec: number,
    source?: LyricsSourceKey,
  ) {
    setError(null);
    try {
      await updateLyricsOffset(track.id, nextOffsetSec, source);
      await refreshTracks(track.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to update lyrics offset.");
    }
  }

  async function handleTranscribeLyrics(
    track: Track,
    language: WhisperLanguage,
    model: WhisperModel,
  ) {
    setTranscribingLyrics(true);
    setError(null);
    try {
      const res = await transcribeLyrics(track.id, language, model);
      if (res.job_id) {
        enqueueActiveJob(res.job_id, "Transcribing Lyrics");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to start lyrics transcription.");
    } finally {
      setTranscribingLyrics(false);
    }
  }

  async function handleImportLrc(track: Track, lrcText: string) {
    setImportingLyrics(true);
    setError(null);
    try {
      await importLrcLyrics(track.id, lrcText);
      await refreshTracks(track.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to import .lrc lyrics.");
      throw err;
    } finally {
      setImportingLyrics(false);
    }
  }

  async function handleRomanizeLyrics(
    track: Track,
    opts: {
      force?: boolean;
      source?: LyricsSourceKey;
      target?: "all" | "hinglish" | "english";
    } = {},
  ) {
    setRomanizingLyrics(true);
    setError(null);
    try {
      const res = await romanizeLyrics(track.id, opts);
      await refreshTracks(track.id);
      if (res.status === "partial") {
        pushToast(
          "warning",
          `Romanized ${res.translated_count ?? 0} lines, but ${res.untranslated_count ?? 0} lines stayed untranslated. Click Re-translate to retry.`,
        );
      } else if (res.status === "failed") {
        pushToast("error", "Groq could not romanize these lyrics. Please try again.");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to romanize/translate lyrics.");
    } finally {
      setRomanizingLyrics(false);
    }
  }

  async function handleSelectLyricsSource(track: Track, source: LyricsSourceKey) {
    setLyricsSourceByTrack((prev) => ({ ...prev, [track.id]: source }));
    try {
      await selectLyricsSource(track.id, source);
    } catch {
      // Non-fatal: local source selection stays responsive
    }
  }

  async function handleUpdateBpm(trackId: string, bpm: number) {
    setError(null);
    try {
      await updateTrackBpm(trackId, bpm);
      await refreshTracks(trackId);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to update BPM.");
    }
  }

  async function handleSelectPreset(
    preset: Preset,
    opts: {
      spatialMode: SpatialMode;
      ambienceName: string;
      ambienceLevel: "subtle" | "medium" | "present";
    },
  ) {
    if (!selectedTrack) return;
    setSelectedPresetId(preset.id);
    setPlanning(true);
    setError(null);
    try {
      let planRes: PlanResponse;
      if (preset.intent && opts.ambienceName) {
        planRes = await createPlan(selectedTrack.id, {
          intent: {
            ...preset.intent,
            spatial_mode: opts.spatialMode !== "off" ? opts.spatialMode : preset.intent.spatial_mode,
            spatial_8d:
              opts.spatialMode === "8d" ||
              (opts.spatialMode === "off" && preset.intent.spatial_8d),
            ambience: [{ name: opts.ambienceName, level: opts.ambienceLevel }],
          },
        });
      } else {
        planRes = await createPlan(selectedTrack.id, {
          preset_id: preset.id,
          ...(opts.spatialMode !== "off" ? { spatial_mode: opts.spatialMode } : {}),
        });
      }
      setCurrentPlan(planRes);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to compute adaptive plan.");
    } finally {
      setPlanning(false);
    }
  }

  async function handleSavePreset(name: string, plan: RemixPlan) {
    setError(null);
    try {
      await createPreset({
        name,
        description: `Custom knob preset (${plan.time_pitch.mode} ${plan.time_pitch.tempo_ratio}x)`,
        kind: "fixed",
        remix_plan: plan,
      });
      await refreshPresets();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to save preset.");
    }
  }

  async function handleSaveAdaptivePreset(
    name: string,
    intent: IntentPayload,
    description: string,
  ) {
    setError(null);
    try {
      await createPreset({
        name,
        description: description || `AI preset (${intent.style})`,
        kind: "adaptive",
        intent,
      });
      await refreshPresets();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to save AI preset.");
    }
  }

  async function handleDeleteTrack(trackId: string) {
    setError(null);
    try {
      await deleteTrack(trackId);
      const remaining = tracks.filter((t) => t.id !== trackId);
      setTracks(remaining);
      if (selectedId === trackId) {
        pauseMainPlayer();
        resetInlinePreview();
        setActiveRemixId(null);
        setRemixes([]);
        setCurrentPlan(null);
        setPromptPlan(null);
        setSelectedPresetId(null);
        const nextId = remaining[0]?.id ?? null;
        if (!nextId) {
          setPlaybackTimeSec(0);
          setPlaybackState((prev) => ({
            ...prev,
            playing: false,
            currentTime: 0,
            duration: 0,
            effectiveMode: "original",
          }));
        }
        setSelectedId(nextId);
      }
      pushToast("success", "Deleted track");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to delete track.");
      throw err;
    }
  }

  async function handleDeletePreset(preset: Preset) {
    setError(null);
    try {
      await deletePreset(preset.id);
      if (selectedPresetId === preset.id) {
        setSelectedPresetId(null);
        setCurrentPlan(null);
      }
      await refreshPresets();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to delete preset.");
    }
  }

  async function handlePlanPrompt(promptText: string) {
    if (!selectedTrack) return;
    setPromptPlanning(true);
    setError(null);
    try {
      const res = await planFromPrompt(selectedTrack.id, promptText);
      setPromptPlan(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to parse AI prompt.");
    } finally {
      setPromptPlanning(false);
    }
  }

  async function handlePreviewPreset(plan: RemixPlan) {
    if (!selectedTrack) return;
    resetInlinePreview();
    setPreviewStatus("loading");
    setError(null);
    try {
      const res = await createRemix(selectedTrack.id, {
        remix_plan: plan,
        mode: "preset",
        prompt_text: null,
        intent: currentPlan?.intent ?? null,
        rule_traces: currentPlan?.rule_traces ?? [],
        preview: true,
      });
      ephemeralPreviewIdsRef.current.add(res.remix_id);
      const url = remixAudioUrl(res.remix_id);

      const startPlayback = () => {
        setPreviewAudioUrl(url);
        setPreviewStatus("ready");
        pauseMainPlayer();
        window.setTimeout(() => {
          void previewAudioRef.current?.play().catch(() => {});
        }, 40);
      };

      if (!res.job_id) {
        startPlayback();
        return;
      }

      const es = new EventSource(`/api/jobs/${res.job_id}/events`);
      previewEsRef.current = es;
      es.addEventListener("job", (ev) => {
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as JobEvent;
          if (parsed.status === "completed") {
            es.close();
            if (previewEsRef.current === es) previewEsRef.current = null;
            startPlayback();
          } else if (parsed.status === "failed" || parsed.status === "cancelled") {
            es.close();
            if (previewEsRef.current === es) previewEsRef.current = null;
            setPreviewStatus("idle");
            setError(parsed.error_message || "Preview render failed.");
          }
        } catch {
          // ignore malformed SSE event
        }
      });
      es.onerror = () => {
        es.close();
        if (previewEsRef.current === es) previewEsRef.current = null;
        setPreviewStatus("idle");
      };
    } catch (err) {
      setPreviewStatus("idle");
      setError(err instanceof ApiError ? err.detail : "Failed to start preview render.");
    }
  }

  function nextCustomRemixName(items: RemixSleeveItem[]): string {
    const used = new Set(
      items.map((item) => (item.presetLabel || item.name).trim().toLowerCase()),
    );
    let n = 1;
    while (used.has(`custom remix ${n}`)) n += 1;
    return `Custom Remix ${n}`;
  }

  async function handleRenderPlan(
    plan: RemixPlan,
    mode: "preset" | "knobs" | "prompt",
    preview: boolean,
    promptText?: string,
  ) {
    if (!selectedTrack) return;
    setRendering(true);
    setError(null);
    try {
      const activePlan = mode === "prompt" ? promptPlan : currentPlan;
      const needsAutoNumber =
        mode === "knobs" ||
        (mode === "prompt" && !promptText?.trim() && !activePlan?.intent?.style);
      const nextIntent = needsAutoNumber
        ? ({
            ...(mode === "knobs" ? {} : (activePlan?.intent ?? {})),
            custom_name: nextCustomRemixName(sleeveItems),
          } as RemixItem["intent"])
        : (activePlan?.intent ?? null);
      const res = await createRemix(selectedTrack.id, {
        remix_plan: plan,
        mode,
        prompt_text: mode === "prompt" ? (promptText ?? null) : null,
        intent: nextIntent,
        rule_traces: mode === "knobs" ? [] : (activePlan?.rule_traces ?? []),
        preview,
      });
      await refreshRemixes(selectedTrack.id, res.remix_id);
      if (res.job_id) {
        enqueueActiveJob(res.job_id, preview ? "Generating Preview" : "Rendering Remix");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to start remix render.");
    } finally {
      setRendering(false);
    }
  }

  async function handleRenameRemix(remix: RemixItem, nextName: string) {
    const clean = nextName.trim();
    if (!selectedTrack || !clean) return;
    setError(null);
    try {
      await renameRemix(remix.id, clean);
      await refreshRemixes(selectedTrack.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to rename remix.");
      throw err;
    }
  }

  async function handleDeleteRemix(remix: RemixItem) {
    if (!selectedTrack) return;
    setError(null);
    try {
      await deleteRemix(remix.id);
      await refreshRemixes(selectedTrack.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to delete remix.");
    }
  }

  const activeTempoRatio =
    playbackState.effectiveMode === "remix" && activeRemix?.render.status === "completed"
      ? activeRemix.render.remix_plan.time_pitch.tempo_ratio
      : 1.0;

  const vinylMood = resolveVinylMood(playbackState.effectiveMode, activeRemix);

  const hasRemixCompleted = activeRemix?.render.status === "completed";
  const scaledSegments = useMemo(() => {
    const raw = selectedTrack?.song_dna?.segments;
    if (!raw || raw.length === 0) return undefined;
    const ratio =
      playbackState.effectiveMode === "remix" && activeTempoRatio > 0 ? activeTempoRatio : 1.0;
    if (Math.abs(ratio - 1.0) < 1e-4) return raw;
    return raw.map((seg) => ({
      ...seg,
      start: seg.start / ratio,
      end: seg.end / ratio,
    }));
  }, [selectedTrack?.song_dna?.segments, playbackState.effectiveMode, activeTempoRatio]);

  const dockArtist =
    selectedTrack?.artist || selectedTrack?.song_dna?.metadata?.artist || "Unknown artist";
  const dockRawAlbum =
    selectedTrack?.song_dna?.metadata?.album?.replace(/\s*-\s*Single$/i, "").trim() ?? "";
  const dockCleanAlbum =
    selectedTrack &&
    dockRawAlbum &&
    dockRawAlbum.toLowerCase() !== selectedTrack.title.trim().toLowerCase()
      ? dockRawAlbum
      : "";
  const dockSubtitle = selectedTrack
    ? [dockArtist, dockCleanAlbum, selectedTrack.song_dna?.metadata?.year]
        .filter(Boolean)
        .join(" • ")
    : "";

  const libraryTracks = useMemo<LibraryTrackItem[]>(
    () =>
      tracks.map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist || t.song_dna?.metadata?.artist || undefined,
        bpm: typeof t.song_dna?.bpm === "number" ? t.song_dna.bpm : null,
        durationSec:
          typeof t.song_dna?.duration_sec === "number" ? t.song_dna.duration_sec : null,
        coverUrl: t.song_dna?.metadata?.has_cover
          ? trackCoverUrl(t.id, t.song_dna?.metadata?.cover_version)
          : null,
        ready: t.status === "ready",
      })),
    [tracks],
  );

  const sleeveItems = useMemo<RemixSleeveItem[]>(() => {
    const explicitNames = remixes.map((r) => {
      const customName =
        typeof r.intent?.custom_name === "string" && r.intent.custom_name.trim()
          ? r.intent.custom_name.trim()
          : null;
      const presetLabel = customName
        ? undefined
        : r.intent?.style
          ? humanizeStyle(r.intent.style)
          : undefined;
      const promptName =
        r.mode === "prompt" && r.prompt_text?.trim() ? r.prompt_text.trim() : null;
      return {
        customName,
        presetLabel,
        explicit: customName ?? presetLabel ?? promptName,
      };
    });

    const usedNames = new Set(
      explicitNames
        .map((e) => e.explicit?.trim().toLowerCase())
        .filter((v): v is string => Boolean(v)),
    );
    const resolvedNames = explicitNames.map((e) => e.explicit);
    // Assign sequential Custom Remix 1, 2, ... to legacy unnumbered editions (oldest first).
    let nextNum = 1;
    for (let i = remixes.length - 1; i >= 0; i -= 1) {
      if (resolvedNames[i] === null) {
        while (usedNames.has(`custom remix ${nextNum}`)) nextNum += 1;
        const label = `Custom Remix ${nextNum}`;
        resolvedNames[i] = label;
        usedNames.add(label.toLowerCase());
        nextNum += 1;
      }
    }

    return remixes.map((r, idx) => {
      const plan = r.render.remix_plan;
      const rawStatus = r.render.status;
      const mappedStatus: RemixSleeveItem["status"] =
        rawStatus === "completed"
          ? "completed"
          : rawStatus === "failed"
            ? "failed"
            : rawStatus === "running" || rawStatus === "processing"
              ? "running"
              : "queued";
      const { presetLabel } = explicitNames[idx];
      const name = resolvedNames[idx] ?? "Custom Remix";
        const spatialMode = plan.spatial_8d.mode ?? (plan.spatial_8d.enabled ? "8d" : "off");
        const summaryTag =
          plan.reverb.enabled && plan.reverb.profile !== "none"
            ? `Reverb ${Math.round((plan.reverb.wet_level ?? 0) * 100)}%`
            : spatialMode !== "off"
              ? spatialMode.toUpperCase()
              : plan.delay?.enabled
                ? `Delay ${Math.round(plan.delay.delay_ms)} ms`
                : undefined;
        const metrics: RemixSleeveItem["metrics"] = [
          { label: "Tempo", value: `${plan.time_pitch.tempo_ratio.toFixed(2)}×` },
        ];
        if (plan.reverb.enabled && plan.reverb.profile !== "none") {
          metrics.push({
            label: "Reverb",
            value: `${plan.reverb.profile} ${Math.round((plan.reverb.wet_level ?? 0) * 100)}%`,
          });
        }
        if (plan.delay?.enabled) {
          metrics.push({ label: "Delay", value: `${Math.round(plan.delay.delay_ms)} ms` });
        }
        if (plan.tone_lofi.lowpass_hz) {
          metrics.push({ label: "LPF", value: `${Math.round(plan.tone_lofi.lowpass_hz)} Hz` });
        }
        if (Math.abs(plan.tone_lofi.bass_boost_db) >= 0.5) {
          const sign = plan.tone_lofi.bass_boost_db > 0 ? "+" : "";
          metrics.push({
            label: "Bass",
            value: `${sign}${plan.tone_lofi.bass_boost_db.toFixed(1)} dB`,
          });
        }
        if (plan.ambience.length > 0) {
          metrics.push({
            label: "Ambience",
            value: plan.ambience.map((a) => a.name).join(", "),
          });
        }
        const visual = resolvePresetVisual({ style: r.intent?.style, presetLabel, name });
        return {
          id: r.id,
          name,
          presetLabel,
          mood: resolveRemixMood(r),
          accentColor: visual?.accentColor,
          status: mappedStatus,
          tempoRatio: plan.time_pitch.tempo_ratio,
          summaryTag,
          artworkUrl: visual?.imageUrl ?? null,
          metrics,
          rationale: r.rule_traces,
          isLoaded: r.id === activeRemixId && playbackState.effectiveMode === "remix",
        };
      });
  }, [remixes, activeRemixId, playbackState.effectiveMode]);

  const activeAccentColor = resolveActiveAccentColor(
    playbackState.effectiveMode,
    activeRemix,
    vinylMood,
  );

  const selectedLyricsBundle = useMemo((): {
    official?: TrackLyrics;
    wc?: TrackLyrics;
    activeSource: LyricsSourceKey;
    activeLyrics?: TrackLyrics;
  } => {
    if (!selectedTrack) return { activeSource: "official" };
    const dna = selectedTrack.song_dna;
    const sources = dna?.lyrics_sources;
    const legacy = dna?.lyrics;
    const legacyIsOfficial =
      legacy?.source === "lrclib" ||
      legacy?.source === "imported_lrc" ||
      legacy?.source === "imported_srt";
    const official = sources?.official ?? (legacy && legacyIsOfficial ? legacy : undefined);
    const wc = sources?.wc ?? (legacy && !legacyIsOfficial ? legacy : undefined);
    const activeSource: LyricsSourceKey =
      lyricsSourceByTrack[selectedTrack.id] ??
      dna?.lyrics_active_source ??
      (official ? "official" : wc ? "wc" : "official");
    const activeLyrics = activeSource === "official" ? official : wc;
    return { official, wc, activeSource, activeLyrics };
  }, [selectedTrack, lyricsSourceByTrack]);

  const autoSpatialMode: SpatialMode =
    playbackState.effectiveMode === "remix" && activeRemix
      ? (activeRemix.render?.remix_plan?.spatial_8d?.mode ??
        (activeRemix.render?.remix_plan?.spatial_8d?.enabled ? "8d" : undefined) ??
        (activeRemix.intent?.spatial_mode as SpatialMode | undefined) ??
        (activeRemix.intent?.spatial_8d ? "8d" : "off"))
      : (currentPlan?.remix_plan?.spatial_8d?.mode ??
        (currentPlan?.remix_plan?.spatial_8d?.enabled ? "8d" : "off"));

  const visualizerSpatialMode: SpatialMode =
    visualizerSpatialOverride !== "auto" ? visualizerSpatialOverride : autoSpatialMode;

  const { getAudioEnergy, energyRef } = useAudioEnergy({
    getAnalyser: () => playerRef.current?.getAnalyser() ?? null,
    isPlaying: playbackState.playing,
    audioReactive: visualizerAudioReactive,
    reactivity:
      visualizerScene === "spectrum-orbit" || visualizerScene === "midnight-highway"
        ? 1.0
        : visualizerReactivity,
    spatialMode: visualizerSpatialMode,
    active: activeView === "visualizer" && visualizerEnabled,
  });

  const visualizerCues = useMemo<StageLyricCue[]>(() => {
    const active = selectedLyricsBundle.activeLyrics;
    const raw = active?.cues ?? [];
    if (!raw.length) return [];
    const isPlainLrc = active?.source === "lrclib" || active?.source === "imported_lrc";
    return raw.map((cue) => {
      const text =
        visualizerLyricsLang === "hinglish"
          ? cue.text_romanized || cue.text
          : visualizerLyricsLang === "english"
            ? cue.text_english || cue.text
            : cue.text;
      const end = isPlainLrc || cue.end <= cue.start ? cue.start : cue.end;
      const rawWords = cue.words ?? [];
      const canUseWords =
        rawWords.length > 0 &&
        (visualizerLyricsLang === "original" || rawWords.length === tokenize(text).length);
      return {
        id: cue.id,
        start: cue.start,
        end,
        text,
        words: canUseWords
          ? rawWords.map((w) => ({ text: w.word, start: w.start, end: w.end }))
          : undefined,
      };
    });
  }, [selectedLyricsBundle.activeLyrics, visualizerLyricsLang]);

  const visualizerReverbMix =
    playbackState.effectiveMode === "remix" && activeRemix?.render?.remix_plan?.reverb?.enabled
      ? (activeRemix.render.remix_plan.reverb.wet_level ?? 0.25)
      : 0;
  const visualizerBassBoost =
    playbackState.effectiveMode === "remix" && activeRemix?.render?.remix_plan?.tone_lofi
      ? Math.max(
          0,
          Math.min(1, (activeRemix.render.remix_plan.tone_lofi.bass_boost_db ?? 0) / 12),
        )
      : 0;
  const visualizerRecipeMood: HighwayRecipeMood = useMemo(() => {
    if (playbackState.effectiveMode !== "remix" || !activeRemix) return "original";
    const hint = `${activeRemix.intent?.style ?? ""} ${activeRemix.prompt_text ?? ""}`.toLowerCase();
    if (hint.includes("phonk") || hint.includes("drift") || hint.includes("gym") || hint.includes("bass")) {
      return "phonk_bass";
    }
    if (hint.includes("nightcore") || hint.includes("speed") || activeTempoRatio > 1.08) {
      return "nightcore_fast";
    }
    if (
      hint.includes("lofi") ||
      hint.includes("lo-fi") ||
      hint.includes("slowed") ||
      hint.includes("sad") ||
      hint.includes("drive") ||
      activeTempoRatio < 0.92
    ) {
      return "lofi_slowed";
    }
    return "original";
  }, [playbackState.effectiveMode, activeRemix, activeTempoRatio]);

  const navActiveStyle = activeGlassPillStyle(activeAccentColor);

  return (
    <div className="relative h-dvh overflow-hidden flex flex-col bg-[#050607] text-zinc-100">
      {/* Locked Viewport-Centered Floating Frosted Glass Nav Pill */}
      <div className="pointer-events-none fixed left-1/2 top-3 z-40 w-[min(760px,calc(100vw-2rem))] -translate-x-1/2">
        <nav
          aria-label="Studio views"
          className="pointer-events-auto relative flex min-h-[48px] w-full items-center justify-between rounded-full px-2.5 py-1.5 shadow-[0_14px_36px_rgba(0,0,0,0.55)]"
        >
          <FrostedGlassLayer accentColor={activeAccentColor} radiusClass="rounded-full" />

          <div className="relative z-10 flex items-center gap-2.5 pl-2">
            <WaveCraftLogo accentColor={activeAccentColor} className="h-[30px]" />
            <WaveCraftWordmark accentColor={activeAccentColor} className="h-[17px]" />
          </div>

          <div className="relative z-10 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveView("studio")}
              style={activeView === "studio" ? navActiveStyle : undefined}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12.5px] font-medium transition-all duration-200 ${
                activeView === "studio" ? "text-white" : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Disc3 className="h-4 w-4" />
              Studio
            </button>
            <button
              type="button"
              onClick={() => setActiveView("lyrics")}
              style={activeView === "lyrics" ? navActiveStyle : undefined}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12.5px] font-medium transition-all duration-200 ${
                activeView === "lyrics" ? "text-white" : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Languages className="h-4 w-4" />
              Lyrics
            </button>
            <button
              type="button"
              onClick={() => setActiveView("visualizer")}
              style={activeView === "visualizer" ? navActiveStyle : undefined}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12.5px] font-medium transition-all duration-200 ${
                activeView === "visualizer" ? "text-white" : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Activity className="h-4 w-4" />
              Visualizer
            </button>
          </div>
        </nav>
      </div>

      {/* Main 3-Column Body (no horizontal overflow-hidden so sidebar popout/tooltips never clip) */}
      <div className="flex-1 min-h-0 flex">
        <LibrarySidebar
          tracks={libraryTracks}
          activeTrackId={selectedId}
          activeTab={activeView === "lyrics" ? "lyrics" : "studio"}
          mood={vinylMood}
          accentColor={activeAccentColor}
          isPlaying={playbackState.playing}
          collapsed={sidebarCollapsed}
          onToggleCollapse={handleToggleSidebar}
          onSelectTrack={(id) => setSelectedId(id)}
          onPlayPause={() => playerRef.current?.togglePlay()}
          onChangeTab={(tab) => setActiveView(tab)}
          onUploadClick={(el) => openUploadPopover(el)}
          onDeleteTrack={handleDeleteTrack}
          className="hidden md:block"
        />

        {/* Center Workspace Column (flex-1, hosts scrollable content + contained FloatingTransportDock) */}
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          <main
            className={
              (activeView === "studio" ||
                activeView === "lyrics" ||
                activeView === "visualizer") &&
              selectedTrack
                ? "flex-1 min-h-0 flex flex-col overflow-hidden pl-7 pr-5 pt-[72px] pb-[128px] gap-3"
                : "flex-1 min-h-0 overflow-y-auto pl-7 pr-5 pt-[76px] pb-40 space-y-4"
            }
          >
          {/* Keep WaveformPlayer mounted across views so playback never interrupts */}
          {selectedTrack ? (
            <>
              {/* Headless audio engine (keeps WaveSurfer MediaElement playback & A/B active without visual card) */}
              <WaveformPlayer
                ref={playerRef}
                track={selectedTrack}
                activeRemix={activeRemix}
                mood={vinylMood}
                segments={selectedTrack.song_dna?.segments}
                headless
                seekRequest={seekRequest}
                onTimeUpdate={setPlaybackTimeSec}
                onPlaybackStateChange={setPlaybackState}
                onTrackEnded={handleTrackEnded}
              />

              {activeView === "studio" && (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  <RemixStudioPanel
                    trackId={selectedTrack.id}
                    trackTitle={selectedTrack.title}
                    trackArtist={selectedTrack.artist ?? undefined}
                    trackKey={selectedTrack.song_dna?.musical_key ?? null}
                    trackReady={selectedTrack.status === "ready"}
                    trackBpm={selectedTrack.song_dna?.bpm ?? null}
                    stemsCached={selectedTrack.stems_cached}
                    hasStructure={Boolean(selectedTrack.song_dna?.segments?.length)}
                    separating={separating}
                    analyzingStructure={analyzingStructure}
                    presets={presets}
                    ambienceItems={ambienceItems}
                    selectedPresetId={selectedPresetId}
                    currentPlan={currentPlan}
                    promptPlan={promptPlan}
                    planning={planning}
                    promptPlanning={promptPlanning}
                    rendering={rendering}
                    mood={vinylMood}
                    accentColor={activeAccentColor}
                    onFetchInfo={() => setEnrichModalOpen(true)}
                    onSeparate={() => void handleSeparate(selectedTrack)}
                    onAnalyzeStructure={() => void handleAnalyzeStructure(selectedTrack)}
                    onUpdateBpm={(bpm) => void handleUpdateBpm(selectedTrack.id, bpm)}
                    onSelectPreset={(p, opts) => void handleSelectPreset(p, opts)}
                    onPlanPrompt={(p) => void handlePlanPrompt(p)}
                    onDeletePreset={(p) => void handleDeletePreset(p)}
                    onSavePreset={handleSavePreset}
                    onSaveAdaptivePreset={handleSaveAdaptivePreset}
                    onRenderPlan={(plan, mode, preview, promptText) =>
                      void handleRenderPlan(plan, mode, preview, promptText)
                    }
                    previewStatus={previewStatus}
                    previewPlaying={previewPlaying}
                    previewCurrentSec={previewCurrentSec}
                    previewDurationSec={previewDurationSec}
                    onPreviewPreset={(plan) => void handlePreviewPreset(plan)}
                    onPreviewTogglePlay={() => {
                      const el = previewAudioRef.current;
                      if (!el) return;
                      if (el.paused) {
                        pauseMainPlayer();
                        void el.play().catch(() => {});
                      } else {
                        el.pause();
                      }
                    }}
                    onPreviewSeek={(sec) => {
                      const el = previewAudioRef.current;
                      if (el) {
                        el.currentTime = sec;
                        setPreviewCurrentSec(sec);
                      }
                    }}
                    onResetPreview={resetInlinePreview}
                    requestedTab={studioTabRequest}
                    infoContent={
                      <SongDnaPanel
                        trackId={selectedTrack.id}
                        trackTitle={selectedTrack.title}
                        trackArtist={selectedTrack.artist}
                        mood={vinylMood}
                        accentColor={activeAccentColor}
                        dna={selectedTrack.song_dna}
                        status={selectedTrack.status}
                        stemsCached={selectedTrack.stems_cached}
                        stems={selectedTrack.stems}
                      />
                    }
                  />
                </div>
              )}

              {activeView === "visualizer" && (
                <div className="flex h-full min-h-0 flex-col">
                  <VisualizerStage
                    enabled={visualizerEnabled}
                    onToggleEnabled={() => handleToggleVisualizerEnabled(!visualizerEnabled)}
                    sceneId={visualizerScene}
                    fullscreenRequestSeq={visualizerFullscreenSeq}
                    onFullscreenChange={setVisualizerFullscreen}
                    onTogglePlay={() => playerRef.current?.togglePlay()}
                    onSeek={(timeSec) => playerRef.current?.seekTo(timeSec)}
                    getAudioEnergy={getAudioEnergy}
                    energyRef={energyRef}
                    isPlaying={playbackState.playing}
                    currentTimeSec={playbackTimeSec}
                    getCurrentTime={() =>
                      playerRef.current?.getCurrentTime() ?? playbackTimeSec
                    }
                    durationSec={
                      playbackState.duration || selectedTrack.song_dna?.duration_sec || 0
                    }
                    tempoRatio={activeTempoRatio}
                    syncOffsetSec={selectedLyricsBundle.activeLyrics?.sync_offset_sec ?? 0}
                    cuesAlreadyScaled={false}
                    cues={visualizerCues}
                    segments={selectedTrack.song_dna?.segments}
                    trackBpm={selectedTrack.song_dna?.bpm}
                    reverbMix={visualizerReverbMix}
                    bassBoost={visualizerBassBoost}
                    recipeMood={visualizerRecipeMood}
                    cameraMode={visualizerCameraMode}
                    showRearMirror={visualizerShowRearMirror}
                    showSideMirror={visualizerShowSideMirror}
                    highwayV2CameraMode={highwayV2CameraMode}
                    highwayV2MoodMode={highwayV2MoodMode}
                    highwayV2TrafficDensity={highwayV2TrafficDensity}
                    highwayV2ShowReflections={highwayV2ShowReflections}
                    highwayV2ShowBloom={highwayV2ShowBloom}
                    highwayV2ShowFog={highwayV2ShowFog}
                    cafeNextLinePreview={cafeNextLinePreview}
                    cafeRainIntensity={cafeRainIntensity}
                    cafeAtmosphere={cafeAtmosphere}
                    cafeShowSill={cafeShowSill}
                    cafeShowTraffic={cafeShowTraffic}
                    cafeShowReflections={cafeShowReflections}
                    meadowCatAnimations={meadowCatAnimations}
                    meadowCharacterReactions={meadowCharacterReactions}
                    meadowWalkmanAnimation={meadowWalkmanAnimation}
                    meadowShowButterfly={meadowShowButterfly}
                    meadowFloatingPetals={meadowFloatingPetals}
                    meadowWindAnimation={meadowWindAnimation}
                    reducedMotion={visualizerReducedMotion}
                    accentColor={activeAccentColor}
                    coverUrl={
                      selectedTrack.song_dna?.metadata?.has_cover
                        ? trackCoverUrl(
                            selectedTrack.id,
                            selectedTrack.song_dna?.metadata?.cover_version,
                          )
                        : null
                    }
                    trackTitle={selectedTrack.title}
                    artist={selectedTrack.artist || "Unknown Artist"}
                    showLyrics={visualizerShowLyrics}
                    audioReactive={visualizerAudioReactive}
                    reactivity={visualizerReactivity}
                    quality={visualizerQuality}
                    spatialMode={visualizerSpatialMode}
                    sectionAware={Boolean(
                      activeRemix?.render?.remix_plan?.section_aware?.enabled,
                    )}
                    sectionOverride={visualizerSectionOverride}
                    isFullscreen={visualizerFullscreen}
                  />
                </div>
              )}

              {activeView === "lyrics" && (
                <div className="flex h-full min-h-0 flex-col">
                  <LyricsCanvas
                    lyrics={selectedLyricsBundle.activeLyrics}
                    activeSource={selectedLyricsBundle.activeSource}
                    displayLang={lyricsDisplayLang}
                    displayLayout={lyricsDisplayLayout}
                    autoScroll={lyricsAutoScroll}
                    showTimestamps={lyricsShowTimestamps}
                    currentTimeSec={playbackTimeSec}
                    getCurrentTime={() =>
                      playerRef.current?.getCurrentTime() ?? playbackTimeSec
                    }
                    durationSec={
                      playbackState.duration || selectedTrack.song_dna?.duration_sec || 0
                    }
                    isPlaying={playbackState.playing}
                    activeTempoRatio={activeTempoRatio}
                    accentColor={activeAccentColor}
                    coverUrl={
                      selectedTrack.song_dna?.metadata?.has_cover
                        ? trackCoverUrl(
                            selectedTrack.id,
                            selectedTrack.song_dna?.metadata?.cover_version,
                          )
                        : null
                    }
                    onSeekTo={(time) =>
                      setSeekRequest((prev) => ({ time, seq: (prev?.seq ?? 0) + 1 }))
                    }
                  />
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-white/10 bg-[#11141b] p-12 text-center space-y-3">
              <p className="text-sm text-zinc-400">
                Select or upload a track to open the Studio workspace.
              </p>
              <button
                type="button"
                onClick={() => setUploadModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Track
              </button>
            </div>
          )}
          </main>

          {/* Floating Translucent Transport Dock + Protruding MiniDiscProgress */}
          <FloatingTransportDock
            positioning="contained"
            mood={vinylMood}
            accentColor={activeAccentColor}
            isPlaying={playbackState.playing}
            hasRemix={Boolean(hasRemixCompleted)}
            source={playbackState.effectiveMode}
            title={selectedTrack?.title ?? "No track selected"}
            subtitle={dockSubtitle}
            elapsedLabel={formatTime(playbackState.currentTime)}
            durationLabel={formatTime(playbackState.duration)}
            showVinyl={false}
            disabled={!selectedTrack || selectedTrack.status !== "ready"}
            onPlayPause={() => playerRef.current?.togglePlay()}
            onPrev={handlePrevTrack}
            onNext={handleNextTrack}
            onChangeSource={(src) => playerRef.current?.setMode(src)}
            loopMode={loopMode}
            onCycleLoop={cycleLoopMode}
            renderText={(text, cls) => <MarqueeText text={text} className={cls} />}
            discSlot={
              selectedTrack ? (
                <MiniDiscProgress
                  title={selectedTrack.title}
                  initials={getTrackInitials(selectedTrack.title)}
                  coverUrl={
                    selectedTrack.song_dna?.metadata?.has_cover
                      ? trackCoverUrl(
                          selectedTrack.id,
                          selectedTrack.song_dna?.metadata?.cover_version,
                        )
                      : null
                  }
                  mood={vinylMood}
                  accentColor={activeAccentColor}
                  progress={
                    playbackState.duration > 0
                      ? playbackState.currentTime / playbackState.duration
                      : 0
                  }
                  isPlaying={playbackState.playing}
                  tempoRatio={activeTempoRatio}
                  disabled={selectedTrack.status !== "ready"}
                  onTogglePlay={() => playerRef.current?.togglePlay()}
                />
              ) : undefined
            }
            progressSlot={
              <SectionProgressBar
                currentTime={playbackState.currentTime}
                duration={playbackState.duration}
                segments={scaledSegments}
                mood={vinylMood}
                accentColor={activeAccentColor}
                isPlaying={playbackState.playing}
                onSeek={(timeSec) => playerRef.current?.seekTo(timeSec)}
              />
            }
            volumeSlot={
              <WaveVolumeBar
                volume={playbackState.volume}
                muted={playbackState.muted}
                mood={vinylMood}
                accentColor={activeAccentColor}
                isPlaying={playbackState.playing}
                onChange={(vol) => {
                  playerRef.current?.setVolume(vol);
                  if (playbackState.muted) playerRef.current?.setMuted(false);
                }}
                onToggleMute={() => playerRef.current?.toggleMute()}
                className="w-36"
              />
            }
          />
        </div>

        {/* Right Column: LyricsControlRail / VisualizerPanel / RemixSleeveDeck */}
        <aside className="hidden lg:flex h-full min-h-0 w-[320px] xl:w-[340px] shrink-0 flex-col overflow-hidden">
          {selectedTrack ? (
            activeView === "visualizer" ? (
              <VisualizerPanel
                enabled={visualizerEnabled}
                sceneId={visualizerScene}
                cameraMode={visualizerCameraMode}
                showRearMirror={visualizerShowRearMirror}
                showSideMirror={visualizerShowSideMirror}
                highwayV2CameraMode={highwayV2CameraMode}
                highwayV2MoodMode={highwayV2MoodMode}
                highwayV2TrafficDensity={highwayV2TrafficDensity}
                highwayV2ShowReflections={highwayV2ShowReflections}
                highwayV2ShowBloom={highwayV2ShowBloom}
                highwayV2ShowFog={highwayV2ShowFog}
                cafeNextLinePreview={cafeNextLinePreview}
                cafeRainIntensity={cafeRainIntensity}
                cafeAtmosphere={cafeAtmosphere}
                cafeShowSill={cafeShowSill}
                cafeShowTraffic={cafeShowTraffic}
                cafeShowReflections={cafeShowReflections}
                meadowCatAnimations={meadowCatAnimations}
                meadowCharacterReactions={meadowCharacterReactions}
                meadowWalkmanAnimation={meadowWalkmanAnimation}
                meadowShowButterfly={meadowShowButterfly}
                meadowFloatingPetals={meadowFloatingPetals}
                meadowWindAnimation={meadowWindAnimation}
                reducedMotion={visualizerReducedMotion}
                sectionOverride={visualizerSectionOverride}
                spatialOverride={visualizerSpatialOverride}
                resolvedSpatialMode={visualizerSpatialMode}
                showLyrics={visualizerShowLyrics}
                lyricsLang={visualizerLyricsLang}
                hasHinglish={Boolean(
                  selectedLyricsBundle.activeLyrics?.cues?.some((c) => Boolean(c.text_romanized)),
                )}
                hasEnglish={Boolean(
                  selectedLyricsBundle.activeLyrics?.cues?.some((c) => Boolean(c.text_english)),
                )}
                audioReactive={visualizerAudioReactive}
                reactivity={visualizerReactivity}
                quality={visualizerQuality}
                isFullscreen={visualizerFullscreen}
                accentColor={activeAccentColor}
                onToggleEnabled={handleToggleVisualizerEnabled}
                onChangeScene={handleChangeVisualizerScene}
                onChangeCameraMode={handleChangeVisualizerCameraMode}
                onToggleRearMirror={handleToggleVisualizerRearMirror}
                onToggleSideMirror={handleToggleVisualizerSideMirror}
                onChangeHighwayV2CameraMode={handleChangeHighwayV2CameraMode}
                onChangeHighwayV2MoodMode={handleChangeHighwayV2MoodMode}
                onChangeHighwayV2TrafficDensity={handleChangeHighwayV2TrafficDensity}
                onToggleHighwayV2ShowReflections={handleToggleHighwayV2ShowReflections}
                onToggleHighwayV2ShowBloom={handleToggleHighwayV2ShowBloom}
                onToggleHighwayV2ShowFog={handleToggleHighwayV2ShowFog}
                onToggleCafeNextLinePreview={handleToggleCafeNextLinePreview}
                onChangeCafeRainIntensity={handleChangeCafeRainIntensity}
                onChangeCafeAtmosphere={handleChangeCafeAtmosphere}
                onToggleCafeShowSill={handleToggleCafeShowSill}
                onToggleCafeShowTraffic={handleToggleCafeShowTraffic}
                onToggleCafeShowReflections={handleToggleCafeShowReflections}
                onToggleMeadowCatAnimations={handleToggleMeadowCatAnimations}
                onToggleMeadowCharacterReactions={handleToggleMeadowCharacterReactions}
                onToggleMeadowWalkmanAnimation={handleToggleMeadowWalkmanAnimation}
                onToggleMeadowShowButterfly={handleToggleMeadowShowButterfly}
                onToggleMeadowFloatingPetals={handleToggleMeadowFloatingPetals}
                onToggleMeadowWindAnimation={handleToggleMeadowWindAnimation}
                onToggleReducedMotion={handleToggleVisualizerReducedMotion}
                onTriggerTunnel={() =>
                  document
                    .querySelector("[data-highway-host]")
                    ?.dispatchEvent(new Event("highway:tunnel"))
                }
                onTriggerOvertake={() =>
                  document
                    .querySelector("[data-highway-host]")
                    ?.dispatchEvent(new Event("highway:overtake"))
                }
                onChangeSectionOverride={setVisualizerSectionOverride}
                onChangeSpatialOverride={setVisualizerSpatialOverride}
                onToggleShowLyrics={setVisualizerShowLyrics}
                onChangeLyricsLang={setVisualizerLyricsLang}
                onToggleAudioReactive={setVisualizerAudioReactive}
                onChangeReactivity={setVisualizerReactivity}
                onChangeQuality={setVisualizerQuality}
                onToggleFullscreen={() => setVisualizerFullscreenSeq((s) => s + 1)}
              />
            ) : activeView === "lyrics" ? (
              <LyricsControlRail
                trackId={selectedTrack.id}
                trackReady={selectedTrack.status === "ready"}
                stemsCached={selectedTrack.stems_cached}
                officialLyrics={selectedLyricsBundle.official}
                wcLyrics={selectedLyricsBundle.wc}
                activeSource={selectedLyricsBundle.activeSource}
                displayLang={lyricsDisplayLang}
                displayLayout={lyricsDisplayLayout}
                autoScroll={lyricsAutoScroll}
                showTimestamps={lyricsShowTimestamps}
                activeTempoRatio={activeTempoRatio}
                accentColor={activeAccentColor}
                fetching={fetchingLyrics}
                transcribing={transcribingLyrics}
                separating={separating}
                importing={importingLyrics}
                romanizing={romanizingLyrics}
                onSelectSource={(src) => void handleSelectLyricsSource(selectedTrack, src)}
                onChangeDisplayLang={setLyricsDisplayLang}
                onChangeDisplayLayout={handleChangeLyricsStyle}
                onToggleAutoScroll={setLyricsAutoScroll}
                onToggleTimestamps={setLyricsShowTimestamps}
                onFetchOfficial={() => void handleFetchLyrics(selectedTrack)}
                onSeparate={() => void handleSeparate(selectedTrack)}
                onTranscribe={(lang, model) =>
                  void handleTranscribeLyrics(selectedTrack, lang, model)
                }
                onImportLrc={(lrcText) => handleImportLrc(selectedTrack, lrcText)}
                onRomanize={(opts) =>
                  void handleRomanizeLyrics(selectedTrack, {
                    ...opts,
                    source: selectedLyricsBundle.activeSource,
                  })
                }
                onUpdateOffset={(nextOffset) =>
                  void handleOffsetLyrics(
                    selectedTrack,
                    nextOffset,
                    selectedLyricsBundle.activeSource,
                  )
                }
              />
            ) : (
            <RemixSleeveDeck
              remixes={sleeveItems}
              activeRemixId={activeRemixId}
              onCreateFirst={() => {
                setActiveView("studio");
                setStudioTabRequest((prev) => ({ tab: "prompt", seq: (prev?.seq ?? 0) + 1 }));
              }}
              onLoadRemix={(id) => {
                setActiveRemixId(id);
                requestAnimationFrame(() => playerRef.current?.setMode("remix"));
              }}
              onDownloadRemix={(id) =>
                triggerFileDownload(
                  remixAudioUrl(id, { format: "mp3", bitrate: "320k", download: true }),
                )
              }
              onExportRecipe={(id) => triggerFileDownload(remixRecipeUrl(id))}
              onRenameRemix={(id, nextName) => {
                const target = remixes.find((r) => r.id === id);
                if (target) return handleRenameRemix(target, nextName);
              }}
              onDeleteRemix={(id) => {
                const target = remixes.find((r) => r.id === id);
                if (target) {
                  void handleDeleteRemix(target);
                }
              }}
            />
            )
          ) : (
            <div className="flex flex-1 items-center justify-center rounded-3xl border border-white/10 bg-[#0d1118]/75 p-6 text-center text-xs text-zinc-500">
              Select a track from Your Library to view or generate remixes.
            </div>
          )}
        </aside>
      </div>

      {/* Floating Job Progress & Notification Toasts */}
      <FloatingToastStack
        activeJobs={activeJobs}
        mood={vinylMood}
        accentColor={activeAccentColor}
        toasts={toasts}
        onJobFinished={handleJobFinished}
        onDismissToast={dismissToast}
      />

      {/* Dedicated ephemeral inline preview audio element */}
      <audio
        ref={previewAudioRef}
        src={previewAudioUrl ?? undefined}
        onPlay={() => {
          pauseMainPlayer();
          setPreviewPlaying(true);
        }}
        onPause={() => setPreviewPlaying(false)}
        onEnded={() => setPreviewPlaying(false)}
        onTimeUpdate={(e) => setPreviewCurrentSec(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setPreviewDurationSec(d);
        }}
        className="hidden"
      />

      {/* Upload Popover (anchored above + Upload Track, no full-screen blur) */}
      {uploadModalOpen &&
        typeof document !== "undefined" &&
        createPortal(
          (() => {
            const width = Math.min(340, window.innerWidth - 24);
            const left = uploadAnchorRect
              ? Math.max(12, Math.min(window.innerWidth - width - 12, uploadAnchorRect.left))
              : 16;
            const bottom = uploadAnchorRect
              ? Math.max(12, window.innerHeight - uploadAnchorRect.top + 10)
              : 24;
            const caretLeft = uploadAnchorRect
              ? Math.max(
                  18,
                  Math.min(
                    width - 28,
                    (uploadAnchorRect.left + uploadAnchorRect.right) / 2 - left - 5,
                  ),
                )
              : null;

            return (
              <div
                ref={uploadPopoverRef}
                role="dialog"
                aria-label="Upload audio track"
                style={{
                  position: "fixed",
                  left,
                  bottom,
                  width,
                  zIndex: 60,
                  borderColor: `color-mix(in srgb, ${activeAccentColor} 22%, rgba(255,255,255,0.08))`,
                }}
                className="rounded-xl border bg-[#0f1116] text-white shadow-2xl"
              >
                <UploadForm
                  onUploaded={handleUploaded}
                  clearNoticeSignal={clearNoticeSignal}
                  accentColor={activeAccentColor}
                  onClose={() => setUploadModalOpen(false)}
                />
                {caretLeft !== null && (
                  <span
                    aria-hidden="true"
                    style={{
                      left: caretLeft,
                      borderColor: `color-mix(in srgb, ${activeAccentColor} 22%, rgba(255,255,255,0.08))`,
                    }}
                    className="absolute -bottom-[5px] size-2.5 rotate-45 border-r border-b bg-[#0f1116]"
                  />
                )}
              </div>
            );
          })(),
          document.body,
        )}
      {/* iTunes Metadata & Cover Art Enrichment Modal */}
      {enrichModalOpen && selectedTrack && (
        <ItunesEnrichModal
          track={selectedTrack}
          onClose={() => setEnrichModalOpen(false)}
          onEnriched={(updated) => {
            setTracks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
            void refreshTracks(updated.id);
          }}
        />
      )}
    </div>
  );
}

export default App;
