import { useCallback, useEffect, useState } from "react";
import { ApiError, deleteTrack, listTracks, separateTrack } from "./api/client";
import { JobStatusBar } from "./components/JobStatusBar";
import { SongDnaPanel } from "./components/SongDnaPanel";
import { TrackList } from "./components/TrackList";
import { UploadForm } from "./components/UploadForm";
import { WaveformPlayer } from "./components/WaveformPlayer";
import type { JobEvent, Track, TrackUploadResponse } from "./types/wavecraft";

export function App() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [separating, setSeparating] = useState(false);
  const [clearNoticeSignal, setClearNoticeSignal] = useState(0);
  const [error, setError] = useState<string | null>(null);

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

  useEffect(() => {
    void refreshTracks();
  }, [refreshTracks]);

  const selectedTrack = tracks.find((t) => t.id === selectedId) ?? null;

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
      if (event.status === "completed") {
        setActiveJobId(null);
        if (event.job_type === "analyze") {
          setClearNoticeSignal((n) => n + 1);
        }
      }
    },
    [refreshTracks],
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

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800 px-6 py-3">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-base font-semibold tracking-tight">WaveCraft</h1>
            <span className="font-mono text-xs text-zinc-500">v0.1c wireframe</span>
          </div>
          <span className="text-xs text-zinc-500">Local-First Audio Engine</span>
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
              <WaveformPlayer track={selectedTrack} />
              <SongDnaPanel
                dna={selectedTrack.song_dna}
                status={selectedTrack.status}
                stemsCached={selectedTrack.stems_cached}
                stems={selectedTrack.stems}
                separating={separating}
                onSeparate={() => void handleSeparate(selectedTrack)}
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
