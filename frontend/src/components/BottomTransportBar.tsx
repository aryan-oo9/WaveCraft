import { Languages, Pause, Play, SkipBack, SkipForward, Volume2 } from "lucide-react";
import type { RemixItem, Track } from "../types/wavecraft";
import { CoverArt } from "./CoverArt";

interface BottomTransportBarProps {
  track: Track | null;
  activeRemix: RemixItem | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  effectiveMode: "original" | "remix";
  hasPrev: boolean;
  hasNext: boolean;
  activeView: "home" | "studio" | "lyrics";
  onPrevTrack: () => void;
  onNextTrack: () => void;
  onTogglePlay: () => void;
  onSetAbMode: (mode: "original" | "remix") => void;
  onVolumeChange: (vol: number) => void;
  onToggleLyricsView: () => void;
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
  effectiveMode,
  hasPrev,
  hasNext,
  activeView,
  onPrevTrack,
  onNextTrack,
  onTogglePlay,
  onSetAbMode,
  onVolumeChange,
  onToggleLyricsView,
}: BottomTransportBarProps) {
  const remixReady = activeRemix?.render.status === "completed";
  const remixLabel = activeRemix
    ? `${activeRemix.intent?.style ?? activeRemix.mode} (${activeRemix.render.remix_plan.time_pitch.tempo_ratio}x)`
    : null;

  return (
    <footer className="h-[72px] shrink-0 border-t border-white/10 bg-[#0d1016]/95 backdrop-blur-md px-4 flex items-center justify-between gap-4">
      {/* Left: Mini Cover + Track Info */}
      <div className="flex items-center gap-3 min-w-0 w-1/4">
        {track ? (
          <>
            <CoverArt
              trackId={track.id}
              title={track.title}
              hasCover={track.song_dna?.metadata?.has_cover}
              className="h-11 w-11 rounded-md"
              textClassName="text-xs"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="truncate text-xs font-semibold text-zinc-100">{track.title}</p>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                    effectiveMode === "remix"
                      ? "bg-lime-400/15 text-lime-300 border border-lime-400/30"
                      : "bg-white/5 text-zinc-400 border border-white/10"
                  }`}
                >
                  {effectiveMode === "remix" && remixLabel ? remixLabel : "Original"}
                </span>
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                {track.artist || track.song_dna?.metadata?.artist || "Unknown artist"}
              </p>
            </div>
          </>
        ) : (
          <p className="text-xs text-zinc-500">No track selected</p>
        )}
      </div>

      {/* Center: Transport + Original/Remix A/B + Time */}
      <div className="flex items-center justify-center gap-4 flex-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!hasPrev}
            onClick={onPrevTrack}
            title="Previous track"
            className="rounded-full p-1.5 text-zinc-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <SkipBack className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={!track || track.status !== "ready"}
            onClick={onTogglePlay}
            title="Play / Pause (Space)"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-100 text-zinc-950 hover:bg-white hover:scale-105 disabled:opacity-30 disabled:pointer-events-none transition-all"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
          </button>

          <button
            type="button"
            disabled={!hasNext}
            onClick={onNextTrack}
            title="Next track"
            className="rounded-full p-1.5 text-zinc-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <SkipForward className="h-4 w-4" />
          </button>
        </div>

        {remixReady && (
          <div className="inline-flex rounded-md border border-white/10 bg-zinc-950 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => onSetAbMode("original")}
              title="Switch to Original (A)"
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
              onClick={() => onSetAbMode("remix")}
              title="Switch to Remix (A)"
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

        <span className="font-mono text-xs text-zinc-400 min-w-[84px] text-center">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>
      </div>

      {/* Right: Lyrics quick toggle + Volume */}
      <div className="flex items-center justify-end gap-3 w-1/4">
        <button
          type="button"
          onClick={onToggleLyricsView}
          title="Toggle Lyrics View"
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
            activeView === "lyrics"
              ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300"
              : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
          }`}
        >
          <Languages className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Lyrics</span>
        </button>

        <label className="flex items-center gap-2 text-xs text-zinc-400">
          <Volume2 className="h-4 w-4 shrink-0" />
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            className="w-24 accent-zinc-200"
          />
        </label>
      </div>
    </footer>
  );
}
