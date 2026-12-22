import { Pause, Play, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import { trackAudioUrl } from "../api/client";
import type { Track } from "../types/wavecraft";

interface WaveformPlayerProps {
  track: Track;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function WaveformPlayer({ track }: WaveformPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(track.song_dna?.duration_sec ?? 0);
  const [volume, setVolume] = useState(0.85);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    setPlaying(false);
    setCurrentTime(0);
    setDuration(track.song_dna?.duration_sec ?? 0);

    const peaks = track.waveform_peaks?.peaks;
    const ws = WaveSurfer.create({
      container,
      height: 84,
      waveColor: "#52525b",
      progressColor: "#f4f4f5",
      cursorColor: "#a1a1aa",
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      backend: "MediaElement",
      url: trackAudioUrl(track.id),
      peaks: peaks ? [peaks] : undefined,
      duration: track.song_dna?.duration_sec,
    });

    ws.setVolume(volume);
    ws.on("play", () => setPlaying(true));
    ws.on("pause", () => setPlaying(false));
    ws.on("finish", () => setPlaying(false));
    ws.on("timeupdate", (t) => setCurrentTime(t));
    ws.on("ready", (d) => {
      if (d > 0) setDuration(d);
    });

    wsRef.current = ws;
    return () => {
      ws.destroy();
      wsRef.current = null;
    };
  }, [track.id, track.waveform_peaks, track.song_dna?.duration_sec]);

  useEffect(() => {
    wsRef.current?.setVolume(volume);
  }, [volume]);

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-zinc-100">{track.title}</h2>
          <p className="truncate text-xs text-zinc-400">
            {track.artist || "Unknown artist"} · {track.status}
          </p>
        </div>
        <span className="font-mono text-xs text-zinc-400 shrink-0">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>
      </div>

      <div ref={containerRef} className="w-full rounded bg-zinc-950/70 px-2 py-2" />

      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => wsRef.current?.playPause()}
          disabled={track.status !== "ready"}
          className="inline-flex items-center gap-2 rounded bg-zinc-100 px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          {playing ? "Pause" : "Play"}
        </button>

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
