import type { SongDNA, TrackStem } from "../types/wavecraft";

interface SongDnaPanelProps {
  dna: SongDNA | null;
  status: string;
  stemsCached: boolean;
  stems: TrackStem[];
  separating: boolean;
  onSeparate: () => void;
}

export function SongDnaPanel({
  dna,
  status,
  stemsCached,
  stems,
  separating,
  onSeparate,
}: SongDnaPanelProps) {
  if (!dna) {
    return (
      <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
        <h3 className="text-sm font-semibold text-zinc-200 mb-2">Song DNA</h3>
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
      value: `${dna.bpm} (conf ${(dna.bpm_confidence * 100).toFixed(0)}%, candidates: ${dna.tempo_candidates.join(" / ")})`,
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
        dna.vocal_ratio === null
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
        {!stemsCached && (
          <button
            type="button"
            disabled={status !== "ready" || separating}
            onClick={onSeparate}
            className="rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {separating ? "Starting..." : "Separate Stems"}
          </button>
        )}
      </div>
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <div
            key={row.label}
            className="rounded border border-zinc-800/80 bg-zinc-950/50 px-3 py-2"
          >
            <dt className="text-[11px] uppercase tracking-wider text-zinc-500">{row.label}</dt>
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
