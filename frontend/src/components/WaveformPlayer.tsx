import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import WaveSurfer from "wavesurfer.js";
import { remixAudioUrl, trackAudioUrl } from "../api/client";
import type { RemixItem, Track } from "../types/wavecraft";

export interface PlaybackStateSnapshot {
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  effectiveMode: "original" | "remix";
  loudnessLabel: string | null;
}

export interface WaveformPlayerHandle {
  togglePlay: () => void;
  seekBy: (deltaSec: number) => void;
  seekTo: (timeSec: number) => void;
  toggleAbMode: () => void;
  setMode: (mode: "original" | "remix") => void;
  setVolume: (vol: number) => void;
  setMuted: (muted: boolean) => void;
  toggleMute: () => void;
}

interface WaveformPlayerProps {
  track: Track;
  activeRemix: RemixItem | null;
  seekRequest?: { time: number; seq: number } | null;
  onTimeUpdate?: (timeSec: number) => void;
  onPlaybackStateChange?: (state: PlaybackStateSnapshot) => void;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export const WaveformPlayer = forwardRef<WaveformPlayerHandle, WaveformPlayerProps>(
  function WaveformPlayer(
    { track, activeRemix, seekRequest, onTimeUpdate, onPlaybackStateChange },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const wsRef = useRef<WaveSurfer | null>(null);
    const pendingSeekRef = useRef<{ time: number; autoPlay: boolean } | null>(null);
    const onTimeUpdateRef = useRef(onTimeUpdate);
    onTimeUpdateRef.current = onTimeUpdate;
    const onPlaybackStateChangeRef = useRef(onPlaybackStateChange);
    onPlaybackStateChangeRef.current = onPlaybackStateChange;

    const [sourceMode, setSourceMode] = useState<"original" | "remix">("original");
    const [playing, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(track.song_dna?.duration_sec ?? 0);
    const [volume, setVolume] = useState(0.85);
    const [muted, setMuted] = useState(false);

    const remixReady = activeRemix?.render.status === "completed";
    const effectiveMode: "original" | "remix" =
      sourceMode === "remix" && remixReady ? "remix" : "original";

    const tempoRatio = activeRemix?.render.remix_plan.time_pitch.tempo_ratio ?? 1.0;

    // Reset to Original when switching tracks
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

    const effectiveVolume = muted
      ? 0
      : volume *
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
      const ws = WaveSurfer.create({
        container,
        height: 96,
        waveColor: effectiveMode === "remix" ? "#3f6212" : "#3f3f46",
        progressColor: effectiveMode === "remix" ? "#a3e635" : "#34d399",
        cursorColor: "#e4e4e7",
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
          const safeTime =
            d > 0
              ? Math.min(Math.max(0, pending.time), Math.max(0, d - 0.05))
              : pending.time;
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
      const ws = wsRef.current;
      if (!ws) return;
      ws.setVolume(effectiveVolume);
      const media = ws.getMediaElement();
      if (media) {
        media.muted = muted;
      }
    }, [effectiveVolume, muted]);

    useEffect(() => {
      if (!seekRequest || !wsRef.current) return;
      const mapped = effectiveMode === "remix" ? seekRequest.time / tempoRatio : seekRequest.time;
      const maxD = duration > 0 ? duration : estimatedDuration;
      const safeTime = maxD > 0 ? Math.min(Math.max(0, mapped), Math.max(0, maxD - 0.05)) : mapped;
      wsRef.current.setTime(safeTime);
      setCurrentTime(safeTime);
    }, [seekRequest, effectiveMode, tempoRatio, duration, estimatedDuration]);

    useEffect(() => {
      onPlaybackStateChangeRef.current?.({
        playing,
        currentTime,
        duration,
        volume,
        muted,
        effectiveMode,
        loudnessLabel: loudnessMatch.label,
      });
    }, [playing, currentTime, duration, volume, muted, effectiveMode, loudnessMatch.label]);

    function switchMode(nextMode: "original" | "remix") {
      if (nextMode === effectiveMode) return;
      if (nextMode === "remix" && !remixReady) return;

      const wasPlaying = playing;
      const mappedTime =
        nextMode === "remix" ? currentTime / tempoRatio : currentTime * tempoRatio;
      pendingSeekRef.current = { time: mappedTime, autoPlay: wasPlaying };
      setSourceMode(nextMode);
    }

    useImperativeHandle(
      ref,
      () => ({
        togglePlay: () => {
          if (track.status !== "ready") return;
          wsRef.current?.playPause();
        },
        seekBy: (deltaSec: number) => {
          const ws = wsRef.current;
          if (!ws) return;
          const maxD = duration > 0 ? duration : estimatedDuration;
          const target = Math.max(0, currentTime + deltaSec);
          const clamped = maxD > 0 ? Math.min(target, Math.max(0, maxD - 0.05)) : target;
          ws.setTime(clamped);
          setCurrentTime(clamped);
        },
        seekTo: (timeSec: number) => {
          const ws = wsRef.current;
          if (!ws) return;
          const maxD = duration > 0 ? duration : estimatedDuration;
          const target = Math.max(0, timeSec);
          const clamped = maxD > 0 ? Math.min(target, Math.max(0, maxD - 0.05)) : target;
          ws.setTime(clamped);
          setCurrentTime(clamped);
        },
        toggleAbMode: () => {
          if (!remixReady) return;
          switchMode(effectiveMode === "original" ? "remix" : "original");
        },
        setMode: (mode: "original" | "remix") => {
          switchMode(mode);
        },
        setVolume: (vol: number) => {
          setVolume(Math.max(0, Math.min(1, vol)));
        },
        setMuted: (nextMuted: boolean) => {
          setMuted(nextMuted);
        },
        toggleMute: () => {
          setMuted((prev) => !prev);
        },
      }),
      [track.status, duration, estimatedDuration, currentTime, remixReady, effectiveMode],
    );

    return (
      <div className="rounded-xl border border-white/10 bg-[#11141b] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium uppercase ${
                effectiveMode === "remix"
                  ? "border-lime-500/40 bg-lime-400/10 text-lime-300"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              }`}
            >
              {effectiveMode === "remix" && activeRemix
                ? `Remix · ${activeRemix.intent?.style ?? activeRemix.mode} (${tempoRatio}x)`
                : "Original Waveform"}
            </span>
            {loudnessMatch.label && (
              <span className="font-mono text-[11px] text-zinc-400">{loudnessMatch.label}</span>
            )}
          </div>
          <span className="font-mono text-[11px] text-zinc-400">
            {formatTime(currentTime)} / {formatTime(duration)}
          </span>
        </div>

        <div ref={containerRef} className="w-full rounded-lg bg-zinc-950/80 px-2 py-2.5" />
      </div>
    );
  },
);
