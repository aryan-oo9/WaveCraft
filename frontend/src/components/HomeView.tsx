import { Disc3, Upload } from "lucide-react";
import type { Track } from "../types/wavecraft";
import { CoverArt } from "./CoverArt";

interface HomeViewProps {
  tracks: Track[];
  selectedId: string | null;
  onSelectTrack: (track: Track) => void;
  onOpenUpload: () => void;
}

export function HomeView({
  tracks,
  selectedId,
  onSelectTrack,
  onOpenUpload,
}: HomeViewProps) {
  if (tracks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-white/10 bg-[#11141b] p-12 text-center space-y-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
          <Disc3 className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-zinc-100">Your Studio Library is Empty</h2>
          <p className="text-xs text-zinc-400 max-w-sm">
            Upload an MP3, WAV, FLAC, M4A, or Opus track to analyze its Song DNA, separate stems, and craft adaptive remixes.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenUpload}
          className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 transition-colors"
        >
          <Upload className="h-3.5 w-3.5" />
          Upload Track
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-100">Your Tracks</h2>
          <p className="text-xs text-zinc-400">
            Select any track to open it in the Studio workspace.
          </p>
        </div>
        <span className="font-mono text-xs text-zinc-500">{tracks.length} tracks</span>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
        {tracks.map((track) => {
          const isSelected = track.id === selectedId;
          const hasDna = typeof track.song_dna?.bpm === "number" && track.song_dna?.musical_key;
          return (
            <button
              key={track.id}
              type="button"
              onClick={() => onSelectTrack(track)}
              className={`group flex flex-col rounded-xl border p-3 text-left transition-all ${
                isSelected
                  ? "border-emerald-500/60 bg-emerald-950/20"
                  : "border-white/10 bg-[#11141b] hover:border-white/20 hover:bg-white/[0.04]"
              }`}
            >
              <div className="relative mb-3 w-full">
                <CoverArt
                  trackId={track.id}
                  title={track.title}
                  hasCover={track.song_dna?.metadata?.has_cover}
                  className="aspect-square w-full rounded-lg"
                  textClassName="text-2xl"
                />
                {track.stems_cached && (
                  <span className="absolute right-2 top-2 rounded border border-sky-500/40 bg-zinc-950/85 px-1.5 py-0.5 font-mono text-[10px] font-medium text-sky-300 backdrop-blur-sm">
                    Stems
                  </span>
                )}
              </div>
              <p className="truncate text-sm font-semibold text-zinc-100 group-hover:text-white">
                {track.title}
              </p>
              <p className="truncate text-xs text-zinc-400 mt-0.5">
                {track.artist || track.song_dna?.metadata?.artist || "Unknown artist"}
              </p>
              <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[11px] text-zinc-500">
                <span className="truncate">
                  {hasDna ? `${track.song_dna?.bpm} BPM · ${track.song_dna?.musical_key}` : track.status}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
