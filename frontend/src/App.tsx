import {
  Disc3,
  Globe,
  Languages,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  analyzeStructure,
  createPlan,
  createPreset,
  createRemix,
  deletePreset,
  deleteRemix,
  fetchLrclibLyrics,
  importLrcLyrics,
  listAmbience,
  listPresets,
  listTrackRemixes,
  listTracks,
  planFromPrompt,
  remixAudioUrl,
  remixRecipeUrl,
  romanizeLyrics,
  separateTrack,
  trackCoverUrl,
  transcribeLyrics,
  updateLyricsOffset,
  updateTrackBpm,
} from "./api/client";
import { getTrackInitials } from "./components/CoverArt";
import { ItunesEnrichModal } from "./components/ItunesEnrichModal";
import { JobStatusBar } from "./components/JobStatusBar";
import { LyricsPanel } from "./components/LyricsPanel";
import { RemixStudioPanel } from "./components/RemixStudioPanel";
import { SongDnaPanel } from "./components/SongDnaPanel";
import FloatingTransportDock from "./components/studio/FloatingTransportDock";
import LibrarySidebar, { type LibraryTrackItem } from "./components/studio/LibrarySidebar";
import MarqueeText from "./components/studio/MarqueeText";
import RemixSleeveDeck, { type RemixSleeveItem } from "./components/studio/RemixSleeveDeck";
import SectionProgressBar from "./components/studio/SectionProgressBar";
import VinylDock, { type VinylMood } from "./components/studio/VinylDock";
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
  PlanResponse,
  Preset,
  RemixItem,
  RemixPlan,
  SpatialMode,
  Track,
  TrackUploadResponse,
  WhisperLanguage,
  WhisperModel,
} from "./types/wavecraft";

type StudioView = "studio" | "lyrics";

const MOOD_GLOW_RGBA: Record<VinylMood, string> = {
  original: "rgba(16, 185, 129, 0.14)",
  slowed: "rgba(99, 102, 241, 0.15)",
  lofi: "rgba(245, 158, 11, 0.14)",
  energy: "rgba(244, 63, 94, 0.15)",
  spatial: "rgba(6, 182, 212, 0.15)",
  custom: "rgba(139, 92, 246, 0.15)",
};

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
  const [enrichModalOpen, setEnrichModalOpen] = useState(false);

  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [separating, setSeparating] = useState(false);
  const [analyzingStructure, setAnalyzingStructure] = useState(false);
  const [fetchingLyrics, setFetchingLyrics] = useState(false);
  const [transcribingLyrics, setTranscribingLyrics] = useState(false);
  const [importingLyrics, setImportingLyrics] = useState(false);
  const [romanizingLyrics, setRomanizingLyrics] = useState(false);
  const [playbackTimeSec, setPlaybackTimeSec] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ time: number; seq: number } | null>(null);
  const [clearNoticeSignal, setClearNoticeSignal] = useState(0);
  const [error, setError] = useState<string | null>(null);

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
  const [playbackState, setPlaybackState] = useState<PlaybackStateSnapshot>({
    playing: false,
    currentTime: 0,
    duration: 0,
    volume: 0.85,
    muted: false,
    effectiveMode: "original",
    loudnessLabel: null,
  });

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
      const items = await listTrackRemixes(trackId);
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

  useEffect(() => {
    setSelectedPresetId(null);
    setCurrentPlan(null);
    setPromptPlan(null);
    if (selectedId) {
      void refreshRemixes(selectedId);
    } else {
      setRemixes([]);
      setActiveRemixId(null);
    }
  }, [selectedId, refreshRemixes]);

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
      setActiveJobId(res.job_id);
    }
    void refreshTracks(res.track_id);
    setActiveView("studio");
    setUploadModalOpen(false);
  }

  const handleJobFinished = useCallback(
    (event: JobEvent) => {
      void refreshTracks(event.track_id);
      if (event.job_type === "render") {
        void refreshRemixes(event.track_id);
      }
      if (event.status === "completed") {
        setActiveJobId(null);
        if (event.job_type === "analyze") {
          setClearNoticeSignal((n) => n + 1);
        }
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
        setActiveJobId(res.job_id);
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
        setActiveJobId(res.job_id);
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

  async function handleOffsetLyrics(track: Track, nextOffsetSec: number) {
    setError(null);
    try {
      await updateLyricsOffset(track.id, nextOffsetSec);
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
        setActiveJobId(res.job_id);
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

  async function handleRomanizeLyrics(track: Track) {
    setRomanizingLyrics(true);
    setError(null);
    try {
      await romanizeLyrics(track.id);
      await refreshTracks(track.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to romanize/translate lyrics.");
    } finally {
      setRomanizingLyrics(false);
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
      const res = await createRemix(selectedTrack.id, {
        remix_plan: plan,
        mode,
        prompt_text: mode === "prompt" ? (promptText ?? null) : null,
        intent: mode === "knobs" ? null : (activePlan?.intent ?? null),
        rule_traces: mode === "knobs" ? [] : (activePlan?.rule_traces ?? []),
        preview,
      });
      await refreshRemixes(selectedTrack.id, res.remix_id);
      if (res.job_id) {
        setActiveJobId(res.job_id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to start remix render.");
    } finally {
      setRendering(false);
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
  const vinylModeLabel =
    playbackState.effectiveMode === "remix" && activeRemix?.render.status === "completed"
      ? `${activeRemix.intent?.style ?? activeRemix.mode} ${activeTempoRatio}x`
      : "Original";

  const selectedHasDna = Boolean(
    selectedTrack &&
      selectedTrack.song_dna &&
      typeof selectedTrack.song_dna.bpm === "number",
  );

  const selectedLyrics = selectedTrack?.song_dna?.lyrics;
  const lyricsCues = selectedLyrics?.cues ?? [];
  const lyricsSyncOffset = selectedLyrics?.sync_offset_sec ?? 0.0;
  const effectiveLyricsTime = playbackTimeSec * (activeTempoRatio > 0 ? activeTempoRatio : 1.0) - lyricsSyncOffset;
  const activeCueIndex = lyricsCues.findIndex(
    (c) => effectiveLyricsTime >= c.start && effectiveLyricsTime <= c.end,
  );
  const previewSliceStart = Math.max(0, activeCueIndex > 0 ? activeCueIndex - 1 : 0);
  const previewCues = lyricsCues.slice(previewSliceStart, previewSliceStart + 4);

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

  const sleeveItems = useMemo<RemixSleeveItem[]>(
    () =>
      remixes.map((r) => {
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
        const presetLabel = r.intent?.style ? humanizeStyle(r.intent.style) : undefined;
        const name =
          presetLabel ??
          (r.mode === "prompt" && r.prompt_text ? r.prompt_text : "Custom Remix");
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
        return {
          id: r.id,
          name,
          presetLabel,
          mood: resolveRemixMood(r),
          status: mappedStatus,
          tempoRatio: plan.time_pitch.tempo_ratio,
          summaryTag,
          artworkUrl: null,
          metrics,
          rationale: r.rule_traces,
          isLoaded: r.id === activeRemixId && playbackState.effectiveMode === "remix",
        };
      }),
    [remixes, activeRemixId, playbackState.effectiveMode],
  );

  return (
    <div
      className="relative h-screen overflow-hidden flex flex-col bg-[#090b0f] text-zinc-100"
      style={{
        backgroundImage: `radial-gradient(ellipse 70% 45% at 50% 100%, ${MOOD_GLOW_RGBA[vinylMood]}, transparent 70%)`,
      }}
    >
      {/* Top Slim Header (~52px) */}
      <header className="h-[52px] shrink-0 border-b border-white/10 bg-[#0d1016]/90 backdrop-blur-md px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/15 font-mono text-xs font-bold text-emerald-300">
            W
          </div>
          <span className="text-sm font-semibold tracking-tight text-zinc-50">WaveCraft</span>
          <span className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
            v1.4
          </span>
        </div>

        {/* Center View Switcher */}
        <nav
          aria-label="Studio views"
          className="inline-flex rounded-lg border border-white/10 bg-zinc-950 p-0.5 text-xs"
        >
          <button
            type="button"
            onClick={() => setActiveView("studio")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
              activeView === "studio"
                ? "bg-zinc-100 text-zinc-950"
                : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            <Disc3 className="h-3.5 w-3.5" />
            Studio
          </button>
          <button
            type="button"
            onClick={() => setActiveView("lyrics")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${
              activeView === "lyrics"
                ? "bg-zinc-100 text-zinc-950"
                : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            <Languages className="h-3.5 w-3.5" />
            Lyrics
          </button>
        </nav>

        {/* Right: Studio status */}
        <div className="flex items-center gap-2.5">
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              activeJobId
                ? "border-amber-700/60 bg-amber-950/40 text-amber-300"
                : "border-emerald-800/60 bg-emerald-950/40 text-emerald-300"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                activeJobId ? "bg-amber-400 animate-ping" : "bg-emerald-400 animate-pulse"
              }`}
            />
            {activeJobId ? "Processing" : "Studio Ready"}
          </span>
        </div>
      </header>

      {/* Main 3-Column Body (no horizontal overflow-hidden so sidebar popout/tooltips never clip) */}
      <div className="flex-1 min-h-0 flex">
        <LibrarySidebar
          tracks={libraryTracks}
          activeTrackId={selectedId}
          activeTab={activeView}
          mood={vinylMood}
          isPlaying={playbackState.playing}
          collapsed={sidebarCollapsed}
          onToggleCollapse={handleToggleSidebar}
          onSelectTrack={(id) => setSelectedId(id)}
          onPlayPause={() => playerRef.current?.togglePlay()}
          onChangeTab={(tab) => setActiveView(tab)}
          onUploadClick={() => setUploadModalOpen(true)}
          className="hidden md:block"
        />

        {/* Center Workspace Column (flex-1, hosts scrollable content + contained FloatingTransportDock) */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <main className="flex-1 min-h-0 overflow-y-auto bg-[radial-gradient(ellipse_at_top,_rgba(16,185,129,0.06),_transparent_55%)] pl-7 pr-5 pt-5 pb-52 space-y-4">
          {activeJobId && (
            <JobStatusBar jobId={activeJobId} onFinished={handleJobFinished} />
          )}
          {error && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-red-800/70 bg-red-950/50 px-3.5 py-2 text-xs text-red-300">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-red-400 hover:text-red-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Keep WaveformPlayer mounted across views so playback never interrupts */}
          {selectedTrack ? (
            <>
              {activeView === "studio" && (
                <div className="rounded-xl border border-white/10 bg-[#11141b] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] min-w-0">
                    {selectedHasDna ? (
                      <>
                        <span className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-zinc-200">
                          {selectedTrack.song_dna?.bpm} BPM
                        </span>
                        <span className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-zinc-200">
                          {selectedTrack.song_dna?.musical_key}
                        </span>
                        {selectedTrack.song_dna?.metadata?.genre && (
                          <span className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-zinc-300">
                            {selectedTrack.song_dna.metadata.genre}
                          </span>
                        )}
                        {selectedTrack.song_dna?.metadata?.explicit && (
                          <span className="rounded border border-zinc-600 bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold uppercase text-zinc-200">
                            Explicit
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="rounded border border-amber-700/60 bg-amber-950/40 px-2 py-0.5 text-amber-300">
                        {selectedTrack.status}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEnrichModalOpen(true)}
                      title="Fetch metadata and cover art from iTunes"
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/10 transition-colors"
                    >
                      <Globe className="h-3.5 w-3.5" />
                      Fetch Info
                    </button>
                    {!selectedTrack.stems_cached ? (
                      <button
                        type="button"
                        disabled={selectedTrack.status !== "ready" || separating}
                        onClick={() => void handleSeparate(selectedTrack)}
                        className="rounded-md border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-white/15 disabled:opacity-40 transition-colors"
                      >
                        {separating ? "Starting..." : "Separate Stems"}
                      </button>
                    ) : (
                      <>
                        <span className="rounded-md border border-sky-700/60 bg-sky-950/50 px-2.5 py-1 text-[11px] font-medium text-sky-300">
                          Stems Cached
                        </span>
                        <button
                          type="button"
                          disabled={selectedTrack.status !== "ready" || analyzingStructure}
                          onClick={() => void handleAnalyzeStructure(selectedTrack)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-sky-700/60 bg-sky-950/40 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-900/50 disabled:opacity-40 transition-colors"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          {analyzingStructure
                            ? "Queuing..."
                            : selectedTrack.song_dna?.segments?.length
                              ? "Re-analyze Structure"
                              : "Analyze Structure"}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              <div className={activeView === "studio" ? "block" : "hidden"}>
                <WaveformPlayer
                  ref={playerRef}
                  track={selectedTrack}
                  activeRemix={activeRemix}
                  seekRequest={seekRequest}
                  onTimeUpdate={setPlaybackTimeSec}
                  onPlaybackStateChange={setPlaybackState}
                />
              </div>

              {activeView === "studio" && (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setActiveView("lyrics")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setActiveView("lyrics");
                    }
                  }}
                  className="rounded-xl border border-white/10 bg-[#11141b] p-4 space-y-3 cursor-pointer hover:border-white/20 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Languages className="h-4 w-4 text-zinc-400" />
                      <h2 className="text-sm font-semibold text-zinc-200">Lyrics Preview</h2>
                      {selectedLyrics && (
                        <span className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-400">
                          {selectedLyrics.source ?? "synced"}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-zinc-500">Click to expand</span>
                  </div>

                  {lyricsCues.length > 0 ? (
                    <div className="space-y-1">
                      {previewCues.map((cue) => {
                        const isActive = activeCueIndex >= 0 && lyricsCues[activeCueIndex]?.id === cue.id;
                        return (
                          <button
                            key={cue.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSeekRequest((prev) => ({
                                time: Math.max(0, cue.start + lyricsSyncOffset),
                                seq: (prev?.seq ?? 0) + 1,
                              }));
                            }}
                            className={`block w-full truncate rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                              isActive
                                ? "bg-emerald-950/60 text-emerald-200 border border-emerald-700/50 font-medium"
                                : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
                            }`}
                          >
                            {cue.text_romanized ?? cue.text}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs text-zinc-500">
                      <span>No synced lyrics loaded for this track yet.</span>
                      <button
                        type="button"
                        disabled={selectedTrack.status !== "ready" || fetchingLyrics}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleFetchLyrics(selectedTrack);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700/70 bg-emerald-950/40 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-40"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        {fetchingLyrics ? "Searching..." : "Fetch Official Lyrics"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {activeView === "lyrics" && (
                <LyricsPanel
                  trackId={selectedTrack.id}
                  trackReady={selectedTrack.status === "ready"}
                  stemsCached={selectedTrack.stems_cached}
                  lyrics={selectedTrack.song_dna?.lyrics}
                  currentTimeSec={playbackTimeSec}
                  activeTempoRatio={activeTempoRatio}
                  fullHeight
                  transcribing={transcribingLyrics}
                  importing={importingLyrics}
                  fetching={fetchingLyrics}
                  romanizing={romanizingLyrics}
                  onFetchOfficial={() => void handleFetchLyrics(selectedTrack)}
                  onTranscribe={(lang, model) =>
                    void handleTranscribeLyrics(selectedTrack, lang, model)
                  }
                  onImportLrc={(lrcText) => handleImportLrc(selectedTrack, lrcText)}
                  onRomanize={() => void handleRomanizeLyrics(selectedTrack)}
                  onUpdateOffset={(nextOffset) => void handleOffsetLyrics(selectedTrack, nextOffset)}
                  onSeekTo={(time) =>
                    setSeekRequest((prev) => ({ time, seq: (prev?.seq ?? 0) + 1 }))
                  }
                />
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

          {/* Floating Translucent Transport Dock + Levitating Vinyl (contained inside center workspace) */}
          <FloatingTransportDock
            positioning="contained"
            mood={vinylMood}
            isPlaying={playbackState.playing}
            hasRemix={Boolean(hasRemixCompleted)}
            source={playbackState.effectiveMode}
            title={selectedTrack?.title ?? "No track selected"}
            subtitle={dockSubtitle}
            elapsedLabel={formatTime(playbackState.currentTime)}
            durationLabel={formatTime(playbackState.duration)}
            showVinyl={Boolean(selectedTrack)}
            disabled={!selectedTrack || selectedTrack.status !== "ready"}
            onPlayPause={() => playerRef.current?.togglePlay()}
            onPrev={handlePrevTrack}
            onNext={handleNextTrack}
            onChangeSource={(src) => playerRef.current?.setMode(src)}
            renderText={(text, cls) => <MarqueeText text={text} className={cls} />}
            vinylSlot={
              selectedTrack ? (
                <VinylDock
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
                  modeLabel={vinylModeLabel}
                  isPlaying={playbackState.playing}
                  tempoRatio={activeTempoRatio}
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
                isPlaying={playbackState.playing}
                onSeek={(timeSec) => playerRef.current?.seekTo(timeSec)}
              />
            }
            volumeSlot={
              <WaveVolumeBar
                volume={playbackState.volume}
                muted={playbackState.muted}
                mood={vinylMood}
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

        {/* Right Studio Panel (w-[420px] xl:w-[440px], independently scrollable, 4 tabs) */}
        <aside className="hidden lg:flex w-[420px] xl:w-[440px] shrink-0 flex-col border-l border-white/10 bg-[#11141b] overflow-y-auto p-4 pb-6">
          {selectedTrack ? (
            <RemixStudioPanel
              trackReady={selectedTrack.status === "ready"}
              trackBpm={selectedTrack.song_dna?.bpm ?? null}
              stemsCached={selectedTrack.stems_cached}
              separating={separating}
              presets={presets}
              ambienceItems={ambienceItems}
              selectedPresetId={selectedPresetId}
              currentPlan={currentPlan}
              promptPlan={promptPlan}
              planning={planning}
              promptPlanning={promptPlanning}
              rendering={rendering}
              onSeparate={() => void handleSeparate(selectedTrack)}
              onSelectPreset={(p, opts) => void handleSelectPreset(p, opts)}
              onPlanPrompt={(p) => void handlePlanPrompt(p)}
              onDeletePreset={(p) => void handleDeletePreset(p)}
              onSavePreset={handleSavePreset}
              onSaveAdaptivePreset={handleSaveAdaptivePreset}
              onRenderPlan={(plan, mode, preview, promptText) =>
                void handleRenderPlan(plan, mode, preview, promptText)
              }
              requestedTab={studioTabRequest}
              presetsFooter={
                <RemixSleeveDeck
                  remixes={sleeveItems}
                  activeRemixId={activeRemixId}
                  onCreateFirst={() =>
                    setStudioTabRequest((prev) => ({ tab: "prompt", seq: (prev?.seq ?? 0) + 1 }))
                  }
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
                  onDeleteRemix={(id) => {
                    const target = remixes.find((r) => r.id === id);
                    if (target && window.confirm("Delete this remix?")) {
                      void handleDeleteRemix(target);
                    }
                  }}
                />
              }
              infoContent={
                <>
                  <SongDnaPanel
                    trackId={selectedTrack.id}
                    dna={selectedTrack.song_dna}
                    status={selectedTrack.status}
                    stemsCached={selectedTrack.stems_cached}
                    stems={selectedTrack.stems}
                    separating={separating}
                    analyzingStructure={analyzingStructure}
                    onSeparate={() => void handleSeparate(selectedTrack)}
                    onAnalyzeStructure={() => void handleAnalyzeStructure(selectedTrack)}
                    onSeekTo={(time) =>
                      setSeekRequest((prev) => ({ time, seq: (prev?.seq ?? 0) + 1 }))
                    }
                    onUpdateBpm={(bpm) => void handleUpdateBpm(selectedTrack.id, bpm)}
                  />
                  <LyricsPanel
                    trackId={selectedTrack.id}
                    trackReady={selectedTrack.status === "ready"}
                    stemsCached={selectedTrack.stems_cached}
                    lyrics={selectedTrack.song_dna?.lyrics}
                    currentTimeSec={playbackTimeSec}
                    activeTempoRatio={activeTempoRatio}
                    hideLyricsBox
                    transcribing={transcribingLyrics}
                    importing={importingLyrics}
                    fetching={fetchingLyrics}
                    romanizing={romanizingLyrics}
                    onFetchOfficial={() => void handleFetchLyrics(selectedTrack)}
                    onTranscribe={(lang, model) =>
                      void handleTranscribeLyrics(selectedTrack, lang, model)
                    }
                    onImportLrc={(lrcText) => handleImportLrc(selectedTrack, lrcText)}
                    onRomanize={() => void handleRomanizeLyrics(selectedTrack)}
                    onUpdateOffset={(nextOffset) =>
                      void handleOffsetLyrics(selectedTrack, nextOffset)
                    }
                    onSeekTo={(time) =>
                      setSeekRequest((prev) => ({ time, seq: (prev?.seq ?? 0) + 1 }))
                    }
                  />
                </>
              }
            />
          ) : (
            <div className="flex flex-1 items-center justify-center text-center text-xs text-zinc-500 px-6">
              Select a track from Your Library to configure presets, AI prompts, knobs, and Song DNA.
            </div>
          )}
        </aside>
      </div>

      {/* Upload Modal */}
      {uploadModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Upload audio track"
          onClick={() => setUploadModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-lg rounded-xl border border-white/15 bg-[#11141b] p-2 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setUploadModalOpen(false)}
              aria-label="Close upload modal"
              className="absolute right-4 top-4 rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
            <UploadForm onUploaded={handleUploaded} clearNoticeSignal={clearNoticeSignal} />
          </div>
        </div>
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
