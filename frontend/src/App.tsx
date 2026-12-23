import { useCallback, useEffect, useState } from "react";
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
  romanizeLyrics,
  separateTrack,
  transcribeLyrics,
  updateLyricsOffset,
  updateTrackBpm,
} from "./api/client";
import { JobStatusBar } from "./components/JobStatusBar";
import { LyricsPanel } from "./components/LyricsPanel";
import { RemixHistoryList } from "./components/RemixHistoryList";
import { RemixStudioPanel } from "./components/RemixStudioPanel";
import { SongDnaPanel } from "./components/SongDnaPanel";
import { TrackList } from "./components/TrackList";
import { UploadForm } from "./components/UploadForm";
import { WaveformPlayer } from "./components/WaveformPlayer";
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

export function App() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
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
  const [deletingRemixId, setDeletingRemixId] = useState<string | null>(null);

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

  const selectedTrack = tracks.find((t) => t.id === selectedId) ?? null;
  const activeRemix = remixes.find((r) => r.id === activeRemixId) ?? null;

  function handleUploaded(res: TrackUploadResponse) {
    setError(null);
    if (res.job_id) {
      setActiveJobId(res.job_id);
    }
    void refreshTracks(res.track_id);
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

  async function handleDelete(track: Track) {
    setDeletingId(track.id);
    setError(null);
    try {
      await deleteTrack(track.id);
      await refreshTracks();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Delete failed.");
    } finally {
      setDeletingId(null);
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
            spatial_8d: opts.spatialMode === "8d" || (opts.spatialMode === "off" && preset.intent.spatial_8d),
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
    setDeletingRemixId(remix.id);
    setError(null);
    try {
      await deleteRemix(remix.id);
      await refreshRemixes(selectedTrack.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to delete remix.");
    } finally {
      setDeletingRemixId(null);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 bg-[radial-gradient(ellipse_at_top,_rgba(16,185,129,0.07),_transparent_55%)]">
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur-md px-6 py-3">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-7 w-7 items-center justify-center rounded-md border border-emerald-500/30 bg-emerald-500/10 font-mono text-xs font-bold text-emerald-300">
              W
            </div>
            <div className="flex items-baseline gap-2.5">
              <h1 className="text-base font-semibold tracking-tight text-zinc-50">WaveCraft</h1>
              <span className="rounded border border-zinc-800 bg-zinc-900/90 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                v1.1 · Local-First AI Remix Studio
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-800/60 bg-emerald-950/40 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Studio Ready
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-6 p-6 lg:grid-cols-12">
        <section className="space-y-4 lg:col-span-5">
          <UploadForm onUploaded={handleUploaded} clearNoticeSignal={clearNoticeSignal} />
          {activeJobId && (
            <JobStatusBar jobId={activeJobId} onFinished={handleJobFinished} />
          )}
          {error && (
            <div className="rounded border border-red-900 bg-red-950/60 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}
          <TrackList
            tracks={tracks}
            selectedId={selectedId}
            deletingId={deletingId}
            onSelect={(t) => setSelectedId(t.id)}
            onDelete={(t) => void handleDelete(t)}
          />
        </section>

        <section className="space-y-4 lg:col-span-7">
          {selectedTrack ? (
            <>
              <WaveformPlayer
                track={selectedTrack}
                activeRemix={activeRemix}
                seekRequest={seekRequest}
                onTimeUpdate={setPlaybackTimeSec}
              />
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
              />
              <RemixHistoryList
                remixes={remixes}
                activeRemixId={activeRemixId}
                deletingId={deletingRemixId}
                onSelectRemix={(r) => setActiveRemixId(r.id)}
                onDeleteRemix={(r) => void handleDeleteRemix(r)}
              />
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
                onSeekTo={(time) => setSeekRequest((prev) => ({ time, seq: (prev?.seq ?? 0) + 1 }))}
                onUpdateBpm={(bpm) => void handleUpdateBpm(selectedTrack.id, bpm)}
              />
              <LyricsPanel
                trackId={selectedTrack.id}
                trackReady={selectedTrack.status === "ready"}
                stemsCached={selectedTrack.stems_cached}
                lyrics={selectedTrack.song_dna?.lyrics}
                currentTimeSec={playbackTimeSec}
                activeTempoRatio={
                  activeRemix?.render.status === "completed"
                    ? activeRemix.render.remix_plan.time_pitch.tempo_ratio
                    : 1.0
                }
                transcribing={transcribingLyrics}
                importing={importingLyrics}
                fetching={fetchingLyrics}
                romanizing={romanizingLyrics}
                onFetchOfficial={() => void handleFetchLyrics(selectedTrack)}
                onTranscribe={(lang, model) => void handleTranscribeLyrics(selectedTrack, lang, model)}
                onImportLrc={(lrcText) => handleImportLrc(selectedTrack, lrcText)}
                onRomanize={() => void handleRomanizeLyrics(selectedTrack)}
                onUpdateOffset={(nextOffset) => void handleOffsetLyrics(selectedTrack, nextOffset)}
                onSeekTo={(time) => setSeekRequest((prev) => ({ time, seq: (prev?.seq ?? 0) + 1 }))}
              />
            </>
          ) : (
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-10 text-center text-sm text-zinc-500">
              Select or upload a track to inspect its waveform and Song DNA.
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
export default App;
