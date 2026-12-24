import { useState } from "react";
import { trackCoverUrl } from "../api/client";
import type { SongDNA, TrackStem } from "../types/wavecraft";
import { InfoTip } from "./InfoTip";

const DNA_TOOLTIPS: Record<string, string> = {
  BPM: "Detected tempo in beats per minute; sets BPM-synced delays and 8D/4D orbit speed.",
  "Integrated LUFS": "Perceived overall loudness; WaveCraft loudness-matches A/B playback using this value.",
  "True Peak": "Highest inter-sample peak level in dBTP; remixes are capped at -1.5 dBTP to prevent clipping.",
  "Dynamic Range": "Difference between loud and quiet moments; helps scale compression and reverb density.",
  "Spectral Centroid": "Center of brightness in Hz; guides how aggressively warm low-pass filters roll off highs.",
  "Bass Energy Ratio": "Share of energy in 20-250 Hz sub-bass; prevents muddy reverb tails on bass-heavy songs.",
  "Onset Density": "Transients per second; busy drum tracks automatically get tighter reverb to stay clean.",
  "Vocal Ratio": "Vocal energy vs. full mix from Demucs stems; keeps vocal clarity balanced.",
};

interface SongDnaPanelProps {
  trackId: string;
  dna: SongDNA | null;
  status: string;
  stemsCached: boolean;
  stems: TrackStem[];
  separating: boolean;
  analyzingStructure: boolean;
  onSeparate: () => void;
  onAnalyzeStructure: () => void;
  onSeekTo: (timeSec: number) => void;
  onUpdateBpm: (bpm: number) => void;
}

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function SongDnaPanel({
  trackId,
  dna,
  status,
  stemsCached,
  stems,
  separating,
  analyzingStructure,
  onSeparate,
  onAnalyzeStructure,
  onSeekTo,
  onUpdateBpm,
}: SongDnaPanelProps) {
  const [customBpm, setCustomBpm] = useState("");

  const hasAnalysis = Boolean(
    dna && typeof dna.bpm === "number" && Array.isArray(dna.tempo_candidates),
  );

  const metadataCard =
    dna?.metadata &&
    (dna.metadata.has_cover ||
      dna.metadata.title ||
      dna.metadata.artist ||
      dna.metadata.album ||
      dna.metadata.year) ? (
      <div className="flex items-center gap-3 rounded border border-zinc-800/80 bg-zinc-950/50 p-2.5 text-xs">
        {dna.metadata.has_cover && (
          <img
            src={trackCoverUrl(trackId, dna.metadata.cover_version)}
            alt="Track cover"
            className="h-12 w-12 rounded object-cover border border-zinc-800 shrink-0"
          />
        )}
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5">
            {dna.metadata.title && (
              <p className="truncate font-semibold text-zinc-100">{dna.metadata.title}</p>
            )}
            {dna.metadata.explicit && (
              <span className="shrink-0 rounded border border-zinc-600 bg-zinc-800 px-1 py-0.2 font-mono text-[9px] font-bold uppercase text-zinc-300">
                E
              </span>
            )}
            <span className="ml-auto shrink-0 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
              {dna.metadata.metadata_source === "itunes" ? "iTunes" : "Embedded"}
            </span>
          </div>
          <p className="truncate text-zinc-300">
            {[dna.metadata.artist, dna.metadata.album, dna.metadata.year]
              .filter(Boolean)
              .join(" · ") || "Embedded Tags"}
          </p>
          {dna.metadata.genre && (
            <p className="truncate text-[11px] text-zinc-500">{dna.metadata.genre}</p>
          )}
        </div>
      </div>
    ) : null;

  if (!dna || !hasAnalysis) {
    return (
      <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
        <h3 className="text-sm font-semibold text-zinc-200">Song DNA</h3>
        {metadataCard}
        <p className="text-xs text-zinc-500">
          {status === "analyzing"
            ? "Analyzing track acoustic profile..."
            : "Song DNA unavailable for this track."}
        </p>
      </div>
    );
  }

  const rows: Array<{ label: string; value: string }> = [
    {
      label: "BPM",
      value: `${dna.bpm} (conf ${(dna.bpm_confidence * 100).toFixed(0)}%)`,
    },
    {
      label: "Musical Key",
      value: `${dna.musical_key} (conf ${(dna.key_confidence * 100).toFixed(0)}%)`,
    },
    { label: "Integrated LUFS", value: `${dna.integrated_lufs} LUFS` },
    { label: "True Peak", value: `${dna.true_peak_dbtp} dBTP` },
    { label: "Dynamic Range", value: `${dna.dynamic_range_db} dB` },
    { label: "Spectral Centroid", value: `${dna.spectral_centroid_hz} Hz` },
    { label: "Bass Energy Ratio", value: `${dna.bass_energy_ratio}` },
    { label: "Onset Density", value: `${dna.onset_density} /s` },
    { label: "Preview Start", value: `${dna.preview_start_sec} s` },
    {
      label: "Vocal Ratio",
      value:
        dna.vocal_ratio === null || dna.vocal_ratio === undefined
          ? "Pending stem separation (v0.2a)"
          : `${dna.vocal_ratio}`,
    },
  ];

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-zinc-200">Song DNA</h3>
          <span className="font-mono text-[11px] text-zinc-500">v{dna.analysis_version}</span>
          {stemsCached && (
            <span className="rounded border border-sky-800 bg-sky-950/60 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">
              Stems Cached
            </span>
          )}
        </div>
        {!stemsCached ? (
          <button
            type="button"
            disabled={status !== "ready" || separating}
            onClick={onSeparate}
            className="rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {separating ? "Starting..." : "Separate Stems"}
          </button>
        ) : (
          <button
            type="button"
            disabled={status !== "ready" || analyzingStructure}
            onClick={onAnalyzeStructure}
            className="rounded border border-sky-800 bg-sky-950/60 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-900/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {analyzingStructure
              ? "Queuing..."
              : dna.segments?.length
                ? "Re-analyze Structure"
                : "Analyze Structure"}
          </button>
        )}
      </div>

      {dna.segments && dna.segments.length > 0 && (
        <div className="rounded border border-zinc-800/80 bg-zinc-950/50 px-3 py-2 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-zinc-500">
              Song Sections (Click to Seek)
            </span>
            {dna.structure_version && (
              <span className="font-mono text-[10px] text-zinc-500">{dna.structure_version}</span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {dna.segments.map((seg, idx) => (
              <button
                key={`${seg.label}-${idx}`}
                type="button"
                onClick={() => onSeekTo(seg.start)}
                className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] capitalize text-zinc-200 hover:border-emerald-500/60 hover:text-emerald-300"
              >
                {seg.label} {formatSec(seg.start)}
              </button>
            ))}
          </div>
        </div>
      )}

      {metadataCard}

      <div className="flex flex-wrap items-center gap-2 rounded border border-zinc-800/80 bg-zinc-950/50 px-3 py-2 text-xs">
        <span className="text-zinc-400">BPM Override:</span>
        {dna.tempo_candidates.map((cand) => (
          <button
            key={cand}
            type="button"
            onClick={() => onUpdateBpm(cand)}
            className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
              Math.abs(cand - dna.bpm) < 0.05
                ? "border-zinc-200 bg-zinc-100 text-zinc-950"
                : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500"
            }`}
          >
            Use {cand} BPM
          </button>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = Number(customBpm);
            if (Number.isFinite(parsed) && parsed >= 30 && parsed <= 300) {
              onUpdateBpm(parsed);
              setCustomBpm("");
            }
          }}
          className="ml-auto flex items-center gap-1"
        >
          <input
            type="number"
            min={30}
            max={300}
            step="0.1"
            value={customBpm}
            onChange={(e) => setCustomBpm(e.target.value)}
            placeholder="Custom BPM"
            className="w-24 rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-100"
          />
          <button
            type="submit"
            className="rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-200 hover:bg-zinc-700"
          >
            Set
          </button>
        </form>
      </div>

      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <div
            key={row.label}
            className="rounded border border-zinc-800/80 bg-zinc-950/50 px-3 py-2"
          >
            <dt className="flex items-center gap-1 text-[11px] uppercase tracking-wider text-zinc-500">
              <span>{row.label}</span>
              {DNA_TOOLTIPS[row.label] && <InfoTip text={DNA_TOOLTIPS[row.label]} label={row.label} />}
            </dt>
            <dd className="mt-0.5 font-mono text-xs text-zinc-200">{row.value}</dd>
          </div>
        ))}
      </dl>
      {stems.length > 0 && (
        <div className="border-t border-zinc-800/80 pt-2.5">
          <p className="mb-1.5 text-[11px] uppercase tracking-wider text-zinc-500">
            Cached Stems ({stems[0].model_name})
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {stems.map((s) => (
              <div
                key={s.stem_name}
                className="rounded border border-zinc-800/80 bg-zinc-950/50 px-2.5 py-1.5 font-mono text-xs"
              >
                <span className="text-zinc-400">{s.stem_name}: </span>
                <span className="text-zinc-200">{s.rms_db} dB</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
