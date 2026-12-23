import { Pause, Play, Volume2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import { remixAudioUrl, trackAudioUrl } from "../api/client";
import { applyLiveWebAudioPreview } from "../audio/livePreview";
import type { RemixItem, RemixPlan, Track } from "../types/wavecraft";

interface WaveformPlayerProps {
  track: Track;
  activeRemix: RemixItem | null;
  seekRequest?: { time: number; seq: number } | null;
  onTimeUpdate?: (timeSec: number) => void;
  livePreviewEnabled?: boolean;
  livePreviewPlan?: RemixPlan | null;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function WaveformPlayer({
  track,
  activeRemix,
  seekRequest,
  onTimeUpdate,
  livePreviewEnabled = false,
  livePreviewPlan = null,
}: WaveformPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const pendingSeekRef = useRef<{ time: number; autoPlay: boolean } | null>(null);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  onTimeUpdateRef.current = onTimeUpdate;

  const [sourceMode, setSourceMode] = useState<"original" | "remix">("original");
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(track.song_dna?.duration_sec ?? 0);
  const [volume, setVolume] = useState(0.85);

  const remixReady = activeRemix?.render.status === "completed";
  const effectiveMode: "original" | "remix" =
    sourceMode === "remix" && remixReady ? "remix" : "original";

  const tempoRatio = activeRemix?.render.remix_plan.time_pitch.tempo_ratio ?? 1.0;

  // Reset to Original when switching tracks, or auto-switch to Remix when a new completed remix is loaded
  useEffect(() => {
    setSourceMode("original");
    pendingSeekRef.current = null;
  }, [track.id]);

  useEffect(() => {
    if (!remixReady && sourceMode === "remix") {
      setSourceMode("original");
    }
  }, [remixReady, sourceMode]);

  // Compute loudness-matching gain factor so louder Original doesn't bias A/B listening
  const loudnessMatch = useMemo(() => {
    if (!activeRemix || !remixReady) {
      return { originalScale: 1.0, remixScale: 1.0, label: null as string | null };
    }
    const origLufs = track.song_dna?.integrated_lufs;
    const targetLufs = activeRemix.render.remix_plan.mastering.target_lufs ?? -14.0;
    if (origLufs === undefined || origLufs === null || !Number.isFinite(origLufs)) {
      return { originalScale: 1.0, remixScale: 1.0, label: null as string | null };
    }
    const diffDb = origLufs - targetLufs;
    if (Math.abs(diffDb) < 0.3) {
      return { originalScale: 1.0, remixScale: 1.0, label: "LUFS matched" };
    }
    if (diffDb > 0) {
      const scale = Math.max(0.15, Math.pow(10, -diffDb / 20));
      return {
        originalScale: scale,
        remixScale: 1.0,
        label: `Original trimmed ${(-diffDb).toFixed(1)} dB to match ${targetLufs} LUFS`,
      };
    }
    const scale = Math.max(0.15, Math.pow(10, diffDb / 20));
    return {
      originalScale: 1.0,
      remixScale: scale,
      label: `Remix trimmed ${diffDb.toFixed(1)} dB to match Original`,
    };
  }, [activeRemix, remixReady, track.song_dna?.integrated_lufs]);

  const effectiveVolume =
    volume *
    (effectiveMode === "original" ? loudnessMatch.originalScale : loudnessMatch.remixScale);

  const audioUrl =
    effectiveMode === "remix" && activeRemix
      ? remixAudioUrl(activeRemix.id)
      : trackAudioUrl(track.id);

  const estimatedDuration =
    effectiveMode === "remix" && track.song_dna?.duration_sec
      ? track.song_dna.duration_sec / Math.max(tempoRatio, 0.5)
      : (track.song_dna?.duration_sec ?? 0);

  const hasPeaks = Boolean(track.waveform_peaks?.peaks?.length);
  const peaksRef = useRef(track.waveform_peaks?.peaks);
  peaksRef.current = track.waveform_peaks?.peaks;
  const estimatedDurationRef = useRef(estimatedDuration);
  estimatedDurationRef.current = estimatedDuration;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    setPlaying(false);
    const initialDuration = estimatedDurationRef.current;
    setDuration(initialDuration);

    const peaks = peaksRef.current;
    const mediaEl = document.createElement("audio");
    mediaEl.crossOrigin = "anonymous";
    const ws = WaveSurfer.create({
      container,
      height: 84,
      waveColor: effectiveMode === "remix" ? "#3f6212" : "#52525b",
      progressColor: effectiveMode === "remix" ? "#a3e635" : "#f4f4f5",
      cursorColor: "#a1a1aa",
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      backend: "MediaElement",
      media: mediaEl,
      url: audioUrl,
      peaks: effectiveMode === "original" && peaks ? [peaks] : undefined,
      duration: initialDuration > 0 ? initialDuration : undefined,
    });

    ws.setVolume(effectiveVolume);
    ws.on("play", () => setPlaying(true));
    ws.on("pause", () => setPlaying(false));
    ws.on("finish", () => setPlaying(false));
    ws.on("timeupdate", (t) => {
      setCurrentTime(t);
      onTimeUpdateRef.current?.(t);
    });
    ws.on("ready", (d) => {
      if (d > 0) setDuration(d);
      const pending = pendingSeekRef.current;
      if (pending) {
        pendingSeekRef.current = null;
        const safeTime = d > 0 ? Math.min(Math.max(0, pending.time), Math.max(0, d - 0.05)) : pending.time;
        ws.setTime(safeTime);
        setCurrentTime(safeTime);
        if (pending.autoPlay) {
          void ws.play();
        }
      }
    });

    wsRef.current = ws;
    return () => {
      const media = ws.getMediaElement();
      ws.pause();
      if (media) {
        media.pause();
        media.currentTime = 0;
        media.removeAttribute("src");
        media.load();
      }
      ws.destroy();
      wsRef.current = null;
    };
  }, [audioUrl, effectiveMode, track.id, hasPeaks]);

  useEffect(() => {
    wsRef.current?.setVolume(effectiveVolume);
  }, [effectiveVolume]);

  useEffect(() => {
    const mediaEl = wsRef.current?.getMediaElement() ?? null;
    applyLiveWebAudioPreview(
      mediaEl,
      effectiveMode === "original" && livePreviewEnabled,
      livePreviewPlan,
    );
  }, [effectiveMode, livePreviewEnabled, livePreviewPlan, audioUrl]);

  useEffect(() => {
    if (!seekRequest || !wsRef.current) return;
    const mapped = effectiveMode === "remix" ? seekRequest.time / tempoRatio : seekRequest.time;
    const maxD = duration > 0 ? duration : estimatedDuration;
    const safeTime = maxD > 0 ? Math.min(Math.max(0, mapped), Math.max(0, maxD - 0.05)) : mapped;
    wsRef.current.setTime(safeTime);
    setCurrentTime(safeTime);
  }, [seekRequest, effectiveMode, tempoRatio, duration, estimatedDuration]);

  function handleToggleAb(nextMode: "original" | "remix") {
    if (nextMode === effectiveMode) return;
    if (nextMode === "remix" && !remixReady) return;

    const wasPlaying = playing;
    const mappedTime =
      nextMode === "remix" ? currentTime / tempoRatio : currentTime * tempoRatio;
    pendingSeekRef.current = { time: mappedTime, autoPlay: wasPlaying };
    setSourceMode(nextMode);
  }

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-zinc-100">{track.title}</h2>
          <p className="truncate text-xs text-zinc-400">
            {track.artist || "Unknown artist"} ·{" "}
            {effectiveMode === "remix" && activeRemix
              ? `Remix (${activeRemix.intent?.style ?? activeRemix.mode}, ${tempoRatio}x)`
              : `Original (${track.status})`}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {remixReady && (
            <div className="inline-flex rounded border border-zinc-700 bg-zinc-950 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => handleToggleAb("original")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  effectiveMode === "original"
                    ? "bg-zinc-100 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Original
              </button>
              <button
                type="button"
                onClick={() => handleToggleAb("remix")}
                className={`rounded px-2.5 py-1 font-medium transition-colors ${
                  effectiveMode === "remix"
                    ? "bg-lime-400 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Remix
              </button>
            </div>
          )}
          <span className="font-mono text-xs text-zinc-400 shrink-0">
            {formatTime(currentTime)} / {formatTime(duration)}
          </span>
        </div>
      </div>

      <div ref={containerRef} className="w-full rounded bg-zinc-950/70 px-2 py-2" />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => wsRef.current?.playPause()}
            disabled={track.status !== "ready"}
            className="inline-flex items-center gap-2 rounded bg-zinc-100 px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            {playing ? "Pause" : "Play"}
          </button>
          {loudnessMatch.label && (
            <span className="font-mono text-[11px] text-zinc-500">{loudnessMatch.label}</span>
          )}
        </div>

        <label className="flex items-center gap-2 text-xs text-zinc-400">
          <Volume2 className="h-4 w-4" />
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            className="w-28 accent-zinc-200"
          />
        </label>
      </div>
    </div>
  );
}
