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
import type { RemixItem, SongSegment, Track } from "../types/wavecraft";
import type { VinylMood } from "./studio/VinylDock";

const MOOD_HEX: Record<VinylMood, string> = {
  original: "#10b981",
  slowed: "#6366f1",
  lofi: "#f59e0b",
  energy: "#f43f5e",
  spatial: "#06b6d4",
  custom: "#8b5cf6",
};

let sharedAudioCtx: AudioContext | null = null;
const analyserByMedia = new WeakMap<HTMLMediaElement, AnalyserNode>();

function ensureAnalyser(media: HTMLMediaElement | null): AnalyserNode | null {
  if (!media) return null;
  try {
    const existing = analyserByMedia.get(media);
    if (existing) {
      if (sharedAudioCtx?.state === "suspended") {
        void sharedAudioCtx.resume();
      }
      return existing;
    }
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume();
    }
    const source = sharedAudioCtx.createMediaElementSource(media);
    const analyser = sharedAudioCtx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.78;
    analyser.minDecibels = -65;
    analyser.maxDecibels = 0;
    source.connect(analyser);
    analyser.connect(sharedAudioCtx.destination);
    analyserByMedia.set(media, analyser);
    return analyser;
  } catch {
    return null;
  }
}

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
  pause: () => void;
  replay: () => void;
  seekBy: (deltaSec: number) => void;
  seekTo: (timeSec: number) => void;
  toggleAbMode: () => void;
  setMode: (mode: "original" | "remix") => void;
  setVolume: (vol: number) => void;
  setMuted: (muted: boolean) => void;
  toggleMute: () => void;
  getCurrentTime: () => number;
  getAnalyser: () => AnalyserNode | null;
}

interface WaveformPlayerProps {
  track: Track;
  activeRemix: RemixItem | null;
  mood?: VinylMood;
  segments?: SongSegment[];
  headless?: boolean;
  seekRequest?: { time: number; seq: number } | null;
  onTimeUpdate?: (timeSec: number) => void;
  onPlaybackStateChange?: (state: PlaybackStateSnapshot) => void;
  onTrackEnded?: () => void;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export const WaveformPlayer = forwardRef<WaveformPlayerHandle, WaveformPlayerProps>(
  function WaveformPlayer(
    {
      track,
      activeRemix,
      mood = "original",
      segments,
      headless = false,
      seekRequest,
      onTimeUpdate,
      onPlaybackStateChange,
      onTrackEnded,
    },
    ref,
  ) {
    const moodHex = MOOD_HEX[mood];
    const moodHexRef = useRef(moodHex);
    moodHexRef.current = moodHex;
    const containerRef = useRef<HTMLDivElement | null>(null);
    const wsRef = useRef<WaveSurfer | null>(null);
    const pendingSeekRef = useRef<{ time: number; autoPlay: boolean } | null>(null);
    const onTimeUpdateRef = useRef(onTimeUpdate);
    onTimeUpdateRef.current = onTimeUpdate;
    const onPlaybackStateChangeRef = useRef(onPlaybackStateChange);
    onPlaybackStateChangeRef.current = onPlaybackStateChange;
    const onTrackEndedRef = useRef(onTrackEnded);
    onTrackEndedRef.current = onTrackEnded;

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
      const activeHex = moodHexRef.current;
      const ws = WaveSurfer.create({
        container,
        height: 72,
        waveColor: `${activeHex}47`,
        progressColor: activeHex,
        cursorColor: "rgba(255,255,255,0.85)",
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
      ws.on("play", () => {
        ensureAnalyser(ws.getMediaElement());
        setPlaying(true);
      });
      ws.on("pause", () => setPlaying(false));
      ws.on("finish", () => {
        setPlaying(false);
        onTrackEndedRef.current?.();
      });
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
      wsRef.current?.setOptions({
        waveColor: `${moodHex}47`,
        progressColor: moodHex,
        cursorColor: "rgba(255,255,255,0.85)",
      });
    }, [moodHex]);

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
        pause: () => {
          wsRef.current?.pause();
        },
        replay: () => {
          const ws = wsRef.current;
          if (!ws) return;
          ws.setTime(0);
          void ws.play();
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
        getCurrentTime: () =>
          wsRef.current?.getMediaElement()?.currentTime ??
          wsRef.current?.getCurrentTime() ??
          currentTime,
        getAnalyser: () => ensureAnalyser(wsRef.current?.getMediaElement() ?? null),
      }),
      [track.status, duration, estimatedDuration, currentTime, remixReady, effectiveMode],
    );

    const displaySegments = useMemo(() => {
      const raw = segments ?? track.song_dna?.segments;
      if (!raw || raw.length === 0) return [];
      const ratio = effectiveMode === "remix" && tempoRatio > 0 ? tempoRatio : 1.0;
      const out: Array<{ label: string; start: number; end: number }> = [];
      for (const seg of raw) {
        const label = seg.label.trim();
        if (!label || label.toLowerCase() === "start") continue;
        const start = seg.start / ratio;
        const end = seg.end / ratio;
        const prev = out[out.length - 1];
        if (
          prev &&
          prev.label.toLowerCase() === label.toLowerCase() &&
          Math.abs(prev.start - start) < 1.0
        ) {
          prev.end = Math.max(prev.end, end);
          continue;
        }
        out.push({ label, start, end });
      }
      return out;
    }, [segments, track.song_dna?.segments, effectiveMode, tempoRatio]);

    if (headless) {
      return (
        <div
          ref={containerRef}
          aria-hidden="true"
          className="pointer-events-none fixed -left-[9999px] top-0 h-10 w-40 opacity-0"
        />
      );
    }

    return (
      <div className="rounded-xl border border-white/10 bg-[#11141b] px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-medium uppercase transition-colors duration-300"
              style={{
                borderColor: `${moodHex}66`,
                backgroundColor: `${moodHex}1a`,
                color: "#f4f4f5",
              }}
            >
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: moodHex }}
              />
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

        <div ref={containerRef} className="w-full rounded-lg bg-zinc-950/80 px-2 py-2" />

        {displaySegments.length > 0 && (
          <div className="border-t border-white/[0.06] pt-2">
            <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {displaySegments.map((seg, idx) => {
                const isActive = currentTime >= seg.start && currentTime < seg.end;
                return (
                  <button
                    key={`${seg.label}-${idx}`}
                    type="button"
                    title={`${seg.label} · ${formatTime(seg.start)}`}
                    onClick={() => {
                      const ws = wsRef.current;
                      if (!ws) return;
                      const maxD = duration > 0 ? duration : estimatedDuration;
                      const clamped =
                        maxD > 0
                          ? Math.min(Math.max(0, seg.start), Math.max(0, maxD - 0.05))
                          : Math.max(0, seg.start);
                      ws.setTime(clamped);
                      setCurrentTime(clamped);
                    }}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] capitalize transition-colors ${
                      isActive
                        ? "border-white/20 bg-white/[0.08] font-medium text-white"
                        : "border-white/[0.06] bg-white/[0.02] text-zinc-400 hover:border-white/15 hover:text-zinc-200"
                    }`}
                  >
                    <span
                      className="size-1.5 shrink-0 rounded-full transition-shadow"
                      style={{
                        backgroundColor: isActive ? moodHex : "rgba(255,255,255,0.28)",
                        boxShadow: isActive ? `0 0 8px ${moodHex}` : undefined,
                      }}
                    />
                    {seg.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  },
);
