import { Trash2 } from "lucide-react";
import type { Track } from "../types/wavecraft";
import { CoverArt } from "./CoverArt";

interface TrackListProps {
  tracks: Track[];
  selectedId: string | null;
  deletingId: string | null;
  onSelect: (track: Track) => void;
  onDelete: (track: Track) => void;
}

export function TrackList({
  tracks,
  selectedId,
  deletingId,
  onSelect,
  onDelete,
}: TrackListProps) {
  if (tracks.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-xs text-zinc-500">
        No tracks uploaded yet.
      </p>
    );
  }

  return (
    <ul className="space-y-1 p-2">
      {tracks.map((track) => {
        const selected = track.id === selectedId;
        const hasDna = typeof track.song_dna?.bpm === "number" && track.song_dna?.musical_key;
        const artistName =
          track.artist || track.song_dna?.metadata?.artist || "Unknown artist";

        return (
          <li
            key={track.id}
            onClick={() => onSelect(track)}
            className={`group flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-xs transition-colors ${
              selected
                ? "bg-white/10 text-white"
                : "text-zinc-300 hover:bg-white/[0.05]"
            }`}
          >
            <CoverArt
              trackId={track.id}
              title={track.title}
              hasCover={track.song_dna?.metadata?.has_cover}
              coverVersion={track.song_dna?.metadata?.cover_version}
              className="h-9 w-9 rounded"
              textClassName="text-[11px]"
            />

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="truncate font-medium text-zinc-100">{track.title}</p>
                {track.stems_cached && (
                  <span
                    title="Stems cached"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400"
                  />
                )}
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                {artistName}
                {hasDna
                  ? ` · ${Math.round(track.song_dna!.bpm)} BPM · ${track.song_dna!.musical_key}`
                  : track.status !== "ready"
                    ? ` · ${track.status}`
                    : ""}
              </p>
            </div>

            <button
              type="button"
              title="Delete track"
              disabled={deletingId === track.id}
              onClick={(e) => {
                e.stopPropagation();
                onDelete(track);
              }}
              className="shrink-0 rounded p-1 text-zinc-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-white/10 hover:text-red-400 disabled:opacity-40 transition-opacity"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
