import type { SongDNA } from "../types/wavecraft";

interface SongDnaPanelProps {
  dna: SongDNA | null;
  status: string;
}

export function SongDnaPanel({ dna, status }: SongDnaPanelProps) {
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
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-zinc-200">Song DNA</h3>
        <span className="font-mono text-[11px] text-zinc-500">v{dna.analysis_version}</span>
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
    </div>
  );
}
