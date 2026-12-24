import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useMemo } from "react";
import type { RemixItem, Track } from "../types/wavecraft";
import LiquidVolumeBar from "./studio/LiquidVolumeBar";
import MarqueeText from "./studio/MarqueeText";
import SectionProgressBar from "./studio/SectionProgressBar";
import type { VinylMood } from "./studio/VinylDock";

interface BottomTransportBarProps {
  track: Track | null;
  activeRemix: RemixItem | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  effectiveMode: "original" | "remix";
  mood: VinylMood;
  tempoRatio: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPrevTrack: () => void;
  onNextTrack: () => void;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onSetAbMode: (mode: "original" | "remix") => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function BottomTransportBar({
  track,
  activeRemix,
  playing,
  currentTime,
  duration,
  volume,
  muted,
  effectiveMode,
  mood,
  tempoRatio,
  hasPrev,
  hasNext,
  onPrevTrack,
  onNextTrack,
  onTogglePlay,
  onSeek,
  onSetAbMode,
  onVolumeChange,
  onToggleMute,
}: BottomTransportBarProps) {
  const remixReady = activeRemix?.render.status === "completed";

  const scaledSegments = useMemo(() => {
    const raw = track?.song_dna?.segments;
    if (!raw || raw.length === 0) return undefined;
    const ratio = effectiveMode === "remix" && tempoRatio > 0 ? tempoRatio : 1.0;
    if (Math.abs(ratio - 1.0) < 1e-4) return raw;
    return raw.map((seg) => ({
      ...seg,
      start: seg.start / ratio,
      end: seg.end / ratio,
    }));
  }, [track?.song_dna?.segments, effectiveMode, tempoRatio]);

  const artistLine =
    track?.artist || track?.song_dna?.metadata?.artist || "Unknown artist";
  const rawAlbum = track?.song_dna?.metadata?.album?.replace(/\s*-\s*Single$/i, "").trim() ?? "";
  const cleanAlbum =
    track && rawAlbum && rawAlbum.toLowerCase() !== track.title.trim().toLowerCase()
      ? rawAlbum
      : "";
  const subtitleLine = track
    ? [artistLine, cleanAlbum, track.song_dna?.metadata?.year].filter(Boolean).join(" • ")
    : "";

  return (
    <footer className="h-[82px] shrink-0 border-t border-white/10 bg-[#0d1016]/95 backdrop-blur-md px-4 flex items-center justify-between gap-4">
      {/* Left: YouTube Music 2-line Track Info with Spotify Marquee */}
      <div className="flex items-center min-w-0 w-1/4">
        {track ? (
          <div className="flex flex-col justify-center gap-0.5 min-w-0 w-full">
            <MarqueeText
              text={track.title}
              className="text-[14px] font-semibold leading-tight text-white"
            />
            {subtitleLine && (
              <MarqueeText
                text={subtitleLine}
                className="text-[12px] leading-tight text-white/60"
              />
            )}
          </div>
        ) : (
          <p className="text-xs text-zinc-500">No track selected</p>
        )}
      </div>

      {/* Center: Transport + Original/Remix A/B + SectionProgressBar */}
      <div className="flex flex-col items-center justify-center flex-1 max-w-2xl min-w-0 gap-0.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!hasPrev}
            onClick={onPrevTrack}
            title="Previous track"
            className="rounded-full p-1 text-zinc-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <SkipBack className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={!track || track.status !== "ready"}
            onClick={onTogglePlay}
            title="Play / Pause (Space)"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-950 hover:bg-white hover:scale-105 disabled:opacity-30 disabled:pointer-events-none transition-all"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 ml-0.5" />}
          </button>

          <button
            type="button"
            disabled={!hasNext}
            onClick={onNextTrack}
            title="Next track"
            className="rounded-full p-1 text-zinc-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <SkipForward className="h-4 w-4" />
          </button>

          {remixReady && (
            <div className="inline-flex rounded-md border border-white/10 bg-zinc-950 p-0.5 text-[11px] ml-1">
              <button
                type="button"
                onClick={() => onSetAbMode("original")}
                title="Switch to Original (A)"
                className={`rounded px-2 py-0.5 font-medium transition-colors ${
                  effectiveMode === "original"
                    ? "bg-zinc-100 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Original
              </button>
              <button
                type="button"
                onClick={() => onSetAbMode("remix")}
                title="Switch to Remix (A)"
                className={`rounded px-2 py-0.5 font-medium transition-colors ${
                  effectiveMode === "remix"
                    ? "bg-lime-400 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Remix
              </button>
            </div>
          )}
        </div>

        <div className="flex w-full items-center gap-2.5">
          <span className="font-mono text-[11px] tabular-nums text-zinc-400 w-9 text-right shrink-0">
            {formatTime(currentTime)}
          </span>
          <div className="flex-1 min-w-0">
            <SectionProgressBar
              currentTime={currentTime}
              duration={duration}
              segments={scaledSegments}
              mood={mood}
              isPlaying={playing}
              onSeek={onSeek}
            />
          </div>
          <span className="font-mono text-[11px] tabular-nums text-zinc-400 w-9 shrink-0">
            {formatTime(duration)}
          </span>
        </div>
      </div>

      {/* Right: LiquidVolumeBar */}
      <div className="flex items-center justify-end gap-3 w-1/4">
        <LiquidVolumeBar
          volume={volume}
          muted={muted}
          mood={mood}
          isPlaying={playing}
          onChange={onVolumeChange}
          onToggleMute={onToggleMute}
          className="w-36"
        />
      </div>
    </footer>
  );
}
