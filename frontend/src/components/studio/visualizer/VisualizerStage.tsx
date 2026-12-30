import { Maximize2, Minimize2, Pause, Play } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SongSegment, SpatialMode } from "../../../types/wavecraft";
import { resolveActiveCueIndex } from "../lyrics/BoldBlockLyrics";
import { findLastStartedIndex, tokenize } from "../lyrics/lyricsShared";
import { effectiveCueEnd, resolveCueTime } from "../lyrics/lyricsShared";
import type {
  CafeSection,
  CafeTrackContext,
} from "./cafeDirector";
import type {
  MeadowSection,
  MeadowTrackContext,
} from "./meadowDirector";
import type {
  HighwaySection,
  HighwayTrackContext,
} from "./midnightHighwayV2Director";
import type {
  LyricCue as StadiumLyricCue,
  SongSection,
  SpatialMode as StadiumSpatialMode,
  TrackLightingContext,
} from "./StadiumVisualizer";
import {
  VISUALIZER_SCENES,
  type VisualizerSceneId,
  type VisualizerSceneProps,
} from "./visualizerShared";

const StadiumVisualizer = lazy(() => import("./StadiumVisualizer"));
const MidnightHighwayVisualizer = lazy(() => import("./MidnightHighwayV2Visualizer"));
const RainyCafeVisualizer = lazy(() => import("./RainyCafeVisualizer"));
const SundayMeadowVisualizer = lazy(() => import("./SundayMeadowVisualizer"));

function mapHighwaySection(section: SongSection): HighwaySection {
  if (section === "build") return "verse";
  if (section === "drop") return "chorus";
  return section;
}

function mapCafeSection(section: SongSection): CafeSection {
  if (section === "build") return "verse";
  if (section === "drop") return "chorus";
  return section;
}

function mapMeadowSection(section: SongSection): MeadowSection {
  if (section === "build") return "verse";
  if (section === "drop") return "chorus";
  return section;
}

function mapSpatialMode(mode: SpatialMode): StadiumSpatialMode {
  if (mode === "stereo_wide") return "wide";
  return mode;
}

function estimateDynamicSection(
  rawTimeSec: number,
  durationSec: number,
  bass: number,
  mid: number,
  overall: number,
): SongSection {
  if (durationSec > 0) {
    const progress = rawTimeSec / durationSec;
    if (progress < 0.08) return "intro";
    if (progress > 0.9) return "outro";
    if (progress >= 0.6 && progress <= 0.74 && overall < 0.36) return "bridge";
  }
  if (bass > 0.7) return "drop";
  if (bass > 0.52 || overall > 0.48) return "chorus";
  if (mid > 0.4 && bass < 0.42) return "build";
  return "verse";
}

function resolveSongSection(
  segments: SongSegment[] | undefined,
  rawTimeSec: number,
  durationSec: number,
  tempoRatio: number,
  bass: number,
  mid: number,
  overall: number,
): SongSection {
  if (!segments || segments.length === 0) {
    return estimateDynamicSection(rawTimeSec, durationSec, bass, mid, overall);
  }
  const origSec = rawTimeSec * (tempoRatio > 0 ? tempoRatio : 1);
  const seg = segments.find((s) => origSec >= s.start && origSec <= s.end);
  const label = (seg?.label ?? "").trim().toLowerCase();
  if (!label) {
    return estimateDynamicSection(rawTimeSec, durationSec, bass, mid, overall);
  }
  if (label.includes("intro")) return "intro";
  if (label.includes("outro") || label.includes("end")) return "outro";
  if (label.includes("bridge")) return "bridge";
  if (label.includes("pre") || label.includes("build") || label.includes("riser")) return "build";
  if (label.includes("drop") || label.includes("solo") || label.includes("inst")) return "drop";
  if (label.includes("chorus") || label.includes("refrain") || label.includes("hook")) return "chorus";
  return "verse";
}

interface VisualizerStageProps extends VisualizerSceneProps {
  sceneId: VisualizerSceneId;
  fullscreenRequestSeq: number;
  onFullscreenChange: (isFullscreen: boolean) => void;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function PlaceholderScene({
  sceneId,
  getAudioEnergy,
  isPlaying,
  currentTimeSec,
  getCurrentTime,
  durationSec,
  tempoRatio,
  syncOffsetSec,
  cuesAlreadyScaled,
  cues,
  accentColor,
  coverUrl,
  showLyrics,
  audioReactive,
  quality,
}: VisualizerSceneProps & { sceneId: VisualizerSceneId }) {
  const sceneMeta = VISUALIZER_SCENES.find((s) => s.id === sceneId) ?? VISUALIZER_SCENES[0];
  const ringRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const energy = getAudioEnergy();
      const pulse = audioReactive && isPlaying ? energy.bass : 0;
      if (ringRef.current) {
        const scale = 1 + pulse * 0.24;
        ringRef.current.style.transform = `scale(${scale.toFixed(3)})`;
        ringRef.current.style.opacity = `${(0.22 + pulse * 0.55).toFixed(3)}`;
      }
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${Math.max(0.08, 0.12 + energy.overall * 0.88).toFixed(3)})`;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [getAudioEnergy, audioReactive, isPlaying]);

  const rawTime = getCurrentTime() || currentTimeSec;
  const cueTime = resolveCueTime(rawTime, tempoRatio, syncOffsetSec, cuesAlreadyScaled);
  const cueDur = durationSec > 0 ? resolveCueTime(durationSec, tempoRatio, syncOffsetSec, cuesAlreadyScaled) : Infinity;
  const activeIdx = showLyrics ? resolveActiveCueIndex(cues, cueTime, cueDur) : -1;
  const activeLine = activeIdx >= 0 ? cues[activeIdx]?.text : null;

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden px-8 text-center">
      {coverUrl && (
        <img
          src={coverUrl}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-[0.06] blur-3xl saturate-150"
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(ellipse 56% 48% at 50% 48%, color-mix(in srgb, ${accentColor} 12%, transparent), transparent 72%)`,
        }}
      />

      <div className="relative z-10 flex flex-col items-center">
        <div className="relative mb-6 flex h-24 w-24 items-center justify-center">
          <div
            ref={ringRef}
            className="absolute inset-0 rounded-full border transition-transform duration-75"
            style={{
              borderColor: accentColor,
              boxShadow: `0 0 36px color-mix(in srgb, ${accentColor} 35%, transparent)`,
            }}
          />
          <div
            className="h-3 w-3 rounded-full"
            style={{
              backgroundColor: accentColor,
              boxShadow: `0 0 18px ${accentColor}`,
            }}
          />
        </div>

        <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-zinc-500">
          {quality === "high" ? "High Quality" : "Balanced"} · Ready
        </p>
        <h2 className="mt-2 text-xl font-semibold tracking-tight text-white sm:text-2xl">
          {sceneMeta.label}
        </h2>
        <p className="mt-1 text-xs text-zinc-400">{sceneMeta.subtitle}</p>

        <div className="mt-5 h-[2px] w-44 overflow-hidden rounded-full bg-white/[0.08]">
          <div
            ref={barRef}
            className="h-full w-full origin-center rounded-full"
            style={{ backgroundColor: accentColor }}
          />
        </div>

        {showLyrics && activeLine && (
          <p
            className="mt-8 max-w-xl text-base font-medium leading-relaxed text-zinc-200 sm:text-lg"
            style={{
              textShadow: `0 0 24px color-mix(in srgb, ${accentColor} 35%, transparent)`,
            }}
          >
            {activeLine}
          </p>
        )}
      </div>
    </div>
  );
}

export function VisualizerStage({
  sceneId,
  fullscreenRequestSeq,
  onFullscreenChange,
  onTogglePlay,
  onSeek,
  ...sceneProps
}: VisualizerStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [fsHudVisible, setFsHudVisible] = useState(true);
  const idleTimerRef = useRef<number | null>(null);
  const lastSeqRef = useRef(fullscreenRequestSeq);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement === stageRef.current) {
        await document.exitFullscreen();
      } else if (stageRef.current) {
        await stageRef.current.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejection if blocked by browser policy
    }
  }, []);

  useEffect(() => {
    const onChange = () => {
      const active = document.fullscreenElement === stageRef.current;
      onFullscreenChange(active);
      if (active) setFsHudVisible(true);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [onFullscreenChange]);

  useEffect(() => {
    if (fullscreenRequestSeq !== lastSeqRef.current) {
      lastSeqRef.current = fullscreenRequestSeq;
      void toggleFullscreen();
    }
  }, [fullscreenRequestSeq, toggleFullscreen]);

  const bumpHud = useCallback(() => {
    if (!sceneProps.isFullscreen) return;
    setFsHudVisible(true);
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
    }
    idleTimerRef.current = window.setTimeout(() => {
      setFsHudVisible(false);
    }, 2500);
  }, [sceneProps.isFullscreen]);

  useEffect(() => {
    if (!sceneProps.isFullscreen) {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      setFsHudVisible(true);
      return;
    }
    bumpHud();
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
    };
  }, [sceneProps.isFullscreen, bumpHud]);

  const {
    enabled,
    onToggleEnabled,
    energyRef,
    isPlaying,
    accentColor,
    spatialMode,
    sectionOverride,
    segments,
    trackBpm,
    reverbMix = 0,
    bassBoost = 0,
    recipeMood = "original",
    cameraMode: _cameraMode,
    showRearMirror: _showRearMirror,
    showSideMirror: _showSideMirror,
    highwayV2CameraMode,
    highwayV2MoodMode,
    highwayV2TrafficDensity,
    highwayV2ShowReflections,
    highwayV2ShowBloom,
    highwayV2ShowFog,
    highwayV2ReducedMotion,
    cafeNextLinePreview,
    cafeRainIntensity,
    cafeAtmosphere,
    cafeShowSill,
    cafeShowTraffic,
    cafeShowReflections,
    cafeReducedMotion,
    meadowCatAnimations,
    meadowCharacterReactions,
    meadowWalkmanAnimation,
    meadowShowButterfly,
    meadowFloatingPetals,
    meadowWindAnimation,
    meadowReducedMotion,
    audioReactive,
    reactivity,
    quality,
    coverUrl,
    showLyrics,
    cues,
    currentTimeSec,
    getCurrentTime,
    durationSec,
    tempoRatio,
    syncOffsetSec,
    cuesAlreadyScaled,
  } = sceneProps;

  const rawTime = getCurrentTime() || currentTimeSec;
  const cueTime = resolveCueTime(rawTime, tempoRatio, syncOffsetSec, cuesAlreadyScaled);
  const cueDur =
    durationSec > 0
      ? resolveCueTime(durationSec, tempoRatio, syncOffsetSec, cuesAlreadyScaled)
      : Infinity;

  const activeSection: SongSection =
    sectionOverride !== "auto"
      ? sectionOverride
      : resolveSongSection(
          segments,
          rawTime,
          durationSec,
          tempoRatio,
          energyRef.current.bass,
          energyRef.current.mid,
          energyRef.current.overall,
        );

  const lyricAnalysis = useMemo<{
    cue: StadiumLyricCue | null;
    upcomingLines: Array<{
      id: number | string;
      text: string;
      startTime: number;
      endTime: number;
    }>;
    timeSinceLyric: number;
    vocalDensity: number;
  }>(() => {
    if (!cues.length) {
      return { cue: null, upcomingLines: [], timeSinceLyric: 0, vocalDensity: 0.4 };
    }
    const lastIdx = findLastStartedIndex(cues, cueTime);
    const activeIdx =
      lastIdx >= 0 && cueTime < effectiveCueEnd(cues, lastIdx, cueDur) ? lastIdx : -1;

    let timeSinceLyric = 0;
    let vocalDensity = 0.4;
    if (activeIdx >= 0) {
      const active = cues[activeIdx];
      const end = effectiveCueEnd(cues, activeIdx, cueDur);
      const span = Math.max(0.5, end - active.start);
      const words = tokenize(active.text).length;
      vocalDensity = Math.max(0, Math.min(1, words / span / 4.5));
    } else if (lastIdx >= 0) {
      const prevEnd = effectiveCueEnd(cues, lastIdx, cueDur);
      timeSinceLyric = Math.max(0, cueTime - prevEnd);
    } else {
      timeSinceLyric = Math.max(0, cueTime);
    }

    if (!showLyrics) {
      return { cue: null, upcomingLines: [], timeSinceLyric, vocalDensity };
    }
    const startFrom = activeIdx >= 0 ? activeIdx : lastIdx >= 0 ? lastIdx + 1 : 0;
    const upcomingLines = cues.slice(startFrom, startFrom + 4).map((c, offset) => ({
      id: startFrom + offset,
      text: c.text,
      startTime: c.start,
      endTime: effectiveCueEnd(cues, startFrom + offset, cueDur),
    }));
    if (activeIdx < 0) {
      return {
        cue: { nextLine: cues[startFrom]?.text },
        upcomingLines,
        timeSinceLyric,
        vocalDensity,
      };
    }
    const cue = cues[activeIdx];
    const end = effectiveCueEnd(cues, activeIdx, cueDur);
    const span = Math.max(0.1, end - cue.start);
    const progress = Math.max(0, Math.min(1, (cueTime - cue.start) / span));
    return {
      cue: {
        currentLine: cue.text,
        nextLine: cues[activeIdx + 1]?.text,
        progress,
      },
      upcomingLines,
      timeSinceLyric,
      vocalDensity,
    };
  }, [cues, cueTime, cueDur, showLyrics]);

  const trackContext = useMemo<TrackLightingContext>(
    () => ({
      bpm: trackBpm && trackBpm > 0 ? trackBpm : 112,
      progress: durationSec > 0 ? Math.max(0, Math.min(1, rawTime / durationSec)) : 0.35,
      playbackRate: tempoRatio > 0 ? tempoRatio : 1,
      reverbMix,
      reactivity: audioReactive ? reactivity : 0,
      timeSinceLyric: lyricAnalysis.timeSinceLyric,
      vocalDensity: lyricAnalysis.vocalDensity,
    }),
    [
      trackBpm,
      durationSec,
      rawTime,
      tempoRatio,
      reverbMix,
      audioReactive,
      reactivity,
      lyricAnalysis.timeSinceLyric,
      lyricAnalysis.vocalDensity,
    ],
  );

  const isInstSegment = useMemo(() => {
    if (sectionOverride !== "auto" || !segments?.length) return false;
    const origSec = rawTime * (tempoRatio > 0 ? tempoRatio : 1);
    const seg = segments.find((s) => origSec >= s.start && origSec <= s.end);
    const label = (seg?.label ?? "").trim().toLowerCase();
    return label.includes("inst");
  }, [sectionOverride, segments, rawTime, tempoRatio]);

  const highwayContext = useMemo<HighwayTrackContext>(
    () => ({
      bpm: trackBpm && trackBpm > 0 ? trackBpm : 112,
      playbackRate: tempoRatio > 0 ? tempoRatio : 1,
      reverbMix,
      bassBoost,
      recipeMood,
      progress: durationSec > 0 ? Math.max(0, Math.min(1, rawTime / durationSec)) : 0.35,
      reactivity: audioReactive ? reactivity : 0,
    }),
    [trackBpm, tempoRatio, reverbMix, bassBoost, recipeMood, durationSec, rawTime, audioReactive, reactivity],
  );

  return (
    <div
      ref={stageRef}
      onMouseMove={bumpHud}
      onMouseDown={bumpHud}
      className={`relative flex h-full min-h-[420px] w-full flex-1 flex-col overflow-hidden bg-[#050607] ${
        sceneProps.isFullscreen ? "rounded-none border-0" : "rounded-2xl border border-white/[0.06]"
      }`}
    >
      {/* Floating top-right Fullscreen button */}
      <button
        type="button"
        onClick={() => void toggleFullscreen()}
        aria-label={sceneProps.isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
        title={sceneProps.isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
        className={`absolute right-4 top-4 z-30 grid h-9 w-9 place-items-center rounded-xl border border-white/[0.1] bg-[#0a0b0f]/80 text-zinc-300 backdrop-blur-md transition-all hover:border-white/[0.22] hover:text-white ${
          sceneProps.isFullscreen && !fsHudVisible ? "pointer-events-none opacity-0" : "opacity-100"
        }`}
      >
        {sceneProps.isFullscreen ? (
          <Minimize2 className="h-4 w-4" />
        ) : (
          <Maximize2 className="h-4 w-4" />
        )}
      </button>

      {/* Active Scene Slot inside Suspense — completely unmounted when paused to save GPU */}
      <div className="relative h-full w-full flex-1 min-h-[360px]">
        {!enabled ? (
          <div className="relative flex h-full w-full flex-col items-center justify-center overflow-hidden bg-[#050607] px-6 text-center">
            {coverUrl && (
              <img
                src={coverUrl}
                alt=""
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-[0.06] blur-3xl saturate-150"
              />
            )}
            <div className="relative z-10 flex flex-col items-center gap-3">
              <p className="text-sm font-semibold text-zinc-200">
                Visualizer paused to save GPU
              </p>
              <p className="max-w-xs text-xs text-zinc-500">
                WebGL context released. Audio & synced lyrics continue uninterrupted.
              </p>
              <button
                type="button"
                onClick={onToggleEnabled}
                style={{
                  borderColor: `color-mix(in srgb, ${accentColor} 42%, transparent)`,
                  backgroundColor: `color-mix(in srgb, ${accentColor} 14%, #0a0b0f)`,
                }}
                className="mt-1 inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90"
              >
                Turn On
              </button>
            </div>
          </div>
        ) : (
          <Suspense fallback={<div className="h-full w-full bg-[#06070A]" />}>
            {sceneId === "spectrum-orbit" ? (
              <StadiumVisualizer
                energyRef={energyRef}
                isPlaying={isPlaying}
                accentColor={accentColor}
                spatialMode={mapSpatialMode(spatialMode)}
                section={activeSection}
                quality={quality}
                coverUrl={coverUrl}
                showLyrics={showLyrics}
                lyricCue={lyricAnalysis.cue}
                trackContext={trackContext}
                className="w-full h-full"
              />
            ) : sceneId === "midnight-highway" ? (
              <div
                className="relative h-full w-full"
                style={{
                  ["--wc-dock-clearance" as string]: sceneProps.isFullscreen ? "76px" : "0px",
                }}
              >
                <MidnightHighwayVisualizer
                  energyRef={energyRef}
                  isPlaying={isPlaying}
                  accentColor={accentColor}
                  spatialMode={mapSpatialMode(spatialMode)}
                  section={isInstSegment ? "inst" : mapHighwaySection(activeSection)}
                  quality={quality}
                  cameraMode={highwayV2CameraMode}
                  moodMode={highwayV2MoodMode}
                  trafficDensity={highwayV2TrafficDensity}
                  showReflections={highwayV2ShowReflections}
                  showBloom={highwayV2ShowBloom}
                  showFog={highwayV2ShowFog}
                  reducedMotion={highwayV2ReducedMotion}
                  showLyrics={showLyrics}
                  lyricCue={
                    lyricAnalysis.cue
                      ? {
                          ...lyricAnalysis.cue,
                          currentTime: cueTime,
                          upcomingLines: lyricAnalysis.upcomingLines,
                        }
                      : null
                  }
                  trackContext={highwayContext}
                  className="w-full h-full"
                />
              </div>
            ) : sceneId === "rainy-cafe" ? (
              <RainyCafeVisualizer
                energyRef={energyRef}
                isPlaying={isPlaying}
                accentColor={accentColor}
                spatialMode={mapSpatialMode(spatialMode)}
                section={isInstSegment ? "inst" : mapCafeSection(activeSection)}
                quality={quality}
                showLyrics={showLyrics}
                nextLinePreview={cafeNextLinePreview}
                rainIntensity={cafeRainIntensity}
                atmosphere={cafeAtmosphere}
                showCafeSill={cafeShowSill}
                showTraffic={cafeShowTraffic}
                showInteriorReflections={cafeShowReflections}
                reducedMotion={cafeReducedMotion}
                lyricCue={
                  lyricAnalysis.cue
                    ? {
                        ...lyricAnalysis.cue,
                        currentTime: cueTime,
                        upcomingLines: lyricAnalysis.upcomingLines,
                      }
                    : null
                }
                trackContext={highwayContext satisfies CafeTrackContext}
                className="w-full h-full"
              />
            ) : sceneId === "sunday-meadow" ? (
              <SundayMeadowVisualizer
                energyRef={energyRef}
                isPlaying={isPlaying}
                accentColor={accentColor}
                spatialMode={mapSpatialMode(spatialMode)}
                section={isInstSegment ? "inst" : mapMeadowSection(activeSection)}
                quality={quality}
                showLyrics={showLyrics}
                catAnimations={meadowCatAnimations}
                characterReactions={meadowCharacterReactions}
                walkmanAnimation={meadowWalkmanAnimation}
                showButterfly={meadowShowButterfly}
                floatingPetals={meadowFloatingPetals}
                windAnimation={meadowWindAnimation}
                reducedMotion={meadowReducedMotion}
                lyricCue={
                  lyricAnalysis.cue
                    ? {
                        ...lyricAnalysis.cue,
                        currentTime: cueTime,
                        upcomingLines: lyricAnalysis.upcomingLines,
                      }
                    : null
                }
                trackContext={highwayContext satisfies MeadowTrackContext}
                className="w-full h-full"
              />
            ) : (
              <PlaceholderScene sceneId={sceneId} {...sceneProps} />
            )}
          </Suspense>
        )}
      </div>

      {/* Fullscreen Auto-Hiding Transport Pill */}
      {sceneProps.isFullscreen && (
        <div
          className={`absolute bottom-6 left-1/2 z-30 flex w-[min(560px,calc(100%-2rem))] -translate-x-1/2 items-center gap-3 rounded-full border border-white/[0.12] bg-[#0a0b0f]/85 px-4 py-2 shadow-2xl backdrop-blur-xl transition-opacity duration-300 ${
            fsHudVisible ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={sceneProps.isPlaying ? "Pause" : "Play"}
            style={{ backgroundColor: sceneProps.accentColor }}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#050607] transition-transform hover:scale-105"
          >
            {sceneProps.isPlaying ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="h-3.5 w-3.5 translate-x-[1px] fill-current" />
            )}
          </button>

          <div className="min-w-0 max-w-[140px] shrink-0">
            <p className="truncate text-[12px] font-semibold text-white">
              {sceneProps.trackTitle}
            </p>
            <p className="truncate text-[10px] text-zinc-400">{sceneProps.artist}</p>
          </div>

          <span className="font-mono text-[10px] tabular-nums text-zinc-400">
            {formatTime(sceneProps.currentTimeSec)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(1, sceneProps.durationSec)}
            step={0.1}
            value={Math.min(sceneProps.currentTimeSec, Math.max(1, sceneProps.durationSec))}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Seek playback"
            style={{ accentColor: sceneProps.accentColor }}
            className="min-w-0 flex-1 cursor-pointer"
          />
          <span className="font-mono text-[10px] tabular-nums text-zinc-500">
            {formatTime(sceneProps.durationSec)}
          </span>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label="Exit Fullscreen"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-zinc-300 hover:bg-white/[0.08] hover:text-white"
          >
            <Minimize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
