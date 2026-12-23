import { Trash2 } from "lucide-react";
import type { Track } from "../types/wavecraft";

interface TrackListProps {
  tracks: Track[];
  selectedId: string | null;
  deletingId: string | null;
  onSelect: (track: Track) => void;
  onDelete: (track: Track) => void;
}

function StatusBadge({ status }: { status: string }) {
  const styles =
    status === "ready"
      ? "border-emerald-800 bg-emerald-950/60 text-emerald-300"
      : status === "failed"
        ? "border-red-800 bg-red-950/60 text-red-300"
        : "border-amber-800 bg-amber-950/60 text-amber-300";

  return (
    <span className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${styles}`}>
      {status}
    </span>
  );
}

export function TrackList({
  tracks,
  selectedId,
  deletingId,
  onSelect,
  onDelete,
}: TrackListProps) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-zinc-200">Track Library</h2>
        <span className="text-xs text-zinc-500">{tracks.length} tracks</span>
      </div>

      {tracks.length === 0 ? (
        <p className="text-xs text-zinc-500 py-4 text-center">
          No tracks uploaded yet.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {tracks.map((track) => {
            const selected = track.id === selectedId;
            return (
              <li
                key={track.id}
                onClick={() => onSelect(track)}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded border px-3 py-2 text-sm transition-colors ${
                  selected
                    ? "border-zinc-500 bg-zinc-800/80"
                    : "border-zinc-800 bg-zinc-950/50 hover:border-zinc-700"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-zinc-100">{track.title}</p>
                  <p className="truncate text-xs text-zinc-500">
                    {track.artist || "Unknown artist"}
                    {typeof track.song_dna?.bpm === "number" && track.song_dna?.musical_key
                      ? ` · ${track.song_dna.bpm} BPM · ${track.song_dna.musical_key}`
                      : ""}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {track.stems_cached && (
                    <span className="rounded border border-sky-800 bg-sky-950/60 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">
                      stems
                    </span>
                  )}
                  <StatusBadge status={track.status} />
                  <button
                    type="button"
                    title="Delete track"
                    disabled={deletingId === track.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(track);
                    }}
                    className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-red-400 disabled:opacity-40"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
