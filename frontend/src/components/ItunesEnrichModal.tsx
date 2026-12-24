import { Disc3, Loader2, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError, enrichTrack, getItunesCandidates } from "../api/client";
import type { ItunesCandidate, Track } from "../types/wavecraft";

interface ItunesEnrichModalProps {
  track: Track;
  onClose: () => void;
  onEnriched: (updatedTrack: Track) => void;
}

function formatSec(sec: number | null): string {
  if (!sec || !Number.isFinite(sec)) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function ItunesEnrichModal({ track, onClose, onEnriched }: ItunesEnrichModalProps) {
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<ItunesCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [applyingId, setApplyingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runSearch(customQuery?: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await getItunesCandidates(track.id, customQuery);
      if (!customQuery) setQuery(res.query);
      setCandidates(res.candidates);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to search iTunes.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void runSearch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id]);

  async function handleSelect(candidate: ItunesCandidate) {
    setApplyingId(candidate.itunes_track_id);
    setError(null);
    try {
      const res = await enrichTrack(track.id, {
        force: true,
        query: query.trim() || undefined,
        itunes_track_id: candidate.itunes_track_id,
      });
      onEnriched(res.track);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to apply iTunes metadata.");
    } finally {
      setApplyingId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Fetch track info from iTunes"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl border border-white/15 bg-[#11141b] p-4 shadow-2xl space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Fetch Track Info & Cover Art</h2>
            <p className="text-[11px] text-zinc-400">
              Select a matching release from iTunes Search API
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query);
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search artist and song title..."
            className="flex-1 rounded-md border border-white/10 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
            Search
          </button>
        </form>

        {error && (
          <div className="rounded border border-red-800/70 bg-red-950/40 px-3 py-1.5 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="max-h-80 overflow-y-auto space-y-1.5 pr-1">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-xs text-zinc-400 gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Searching iTunes catalog...
            </div>
          ) : candidates.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-500">
              No matching songs found. Try editing the search query above.
            </p>
          ) : (
            candidates.map((c) => {
              const busy = applyingId === c.itunes_track_id;
              return (
                <button
                  key={c.itunes_track_id}
                  type="button"
                  disabled={applyingId !== null}
                  onClick={() => void handleSelect(c)}
                  className="flex w-full items-center gap-3 rounded-lg border border-white/10 bg-zinc-950/60 p-2.5 text-left hover:border-emerald-500/50 hover:bg-emerald-950/20 disabled:opacity-50 transition-colors"
                >
                  {c.artwork_url ? (
                    <img
                      src={c.artwork_url}
                      alt=""
                      className="h-12 w-12 rounded object-cover border border-white/10 shrink-0"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded border border-white/10 bg-zinc-900 text-zinc-500">
                      <Disc3 className="h-5 w-5" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-zinc-100">
                        {c.title}
                      </span>
                      {c.explicit && (
                        <span className="shrink-0 rounded border border-zinc-600 bg-zinc-800 px-1 font-mono text-[9px] font-bold uppercase text-zinc-300">
                          E
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-zinc-300">
                      {[c.artist, c.album, c.year].filter(Boolean).join(" · ")}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-zinc-500">
                      {[c.genre, formatSec(c.duration_sec), `Match ${Math.round(c.score)}%`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>

                  {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-400" />}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
