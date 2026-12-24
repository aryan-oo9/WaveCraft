import {
  Activity,
  AudioLines,
  Check,
  Disc3,
  Globe,
  Layers,
  Mic,
  Music,
  Sparkles,
  Waves,
} from "lucide-react";
import { useState } from "react";
import { trackCoverUrl } from "../api/client";
import type { SongDNA, TrackStem } from "../types/wavecraft";
import { InfoTip } from "./InfoTip";
import type { VinylMood } from "./studio/VinylDock";

const MOOD_ACCENT: Record<VinylMood, string> = {
  original: "#10b981",
  slowed: "#6366f1",
  lofi: "#f59e0b",
  energy: "#f43f5e",
  spatial: "#06b6d4",
  custom: "#8b5cf6",
};

const DNA_TOOLTIPS: Record<string, string> = {
  "Integrated LUFS": "Perceived overall loudness; WaveCraft loudness-matches A/B playback using this value.",
  "True Peak": "Highest inter-sample peak level in dBTP; remixes are capped at -1.5 dBTP to prevent clipping.",
  "Dynamic Range": "Difference between loud and quiet moments; helps scale compression and reverb density.",
  "Spectral Centroid": "Center of brightness in Hz; guides how aggressively warm low-pass filters roll off highs.",
  "Bass Energy Ratio": "Share of energy in 20-250 Hz sub-bass; prevents muddy reverb tails on bass-heavy songs.",
  "Onset Density": "Transients per second; busy drum tracks automatically get tighter reverb to stay clean.",
  "Preview Start": "Auto-detected chorus/peak start timestamp used for 30s previews.",
  "Vocal Ratio": "Vocal energy vs. full mix from Demucs stems; keeps vocal clarity balanced.",
};

interface SongDnaPanelProps {
  trackId: string;
  trackTitle?: string;
  trackArtist?: string | null;
  durationSec?: number | null;
  mood?: VinylMood;
  currentTimeSec?: number;
  dna: SongDNA | null;
  status: string;
  stemsCached: boolean;
  stems: TrackStem[];
  separating: boolean;
  analyzingStructure: boolean;
  onFetchInfo?: () => void;
  onSeparate: () => void;
  onAnalyzeStructure: () => void;
  onSeekTo: (timeSec: number) => void;
  onUpdateBpm: (bpm: number) => void;
}

function formatSec(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function sectionTone(label: string): string {
  const l = label.toLowerCase();
  if (l.includes("chorus") || l.includes("drop")) return "bg-emerald-500/20 text-emerald-200";
  if (l.includes("verse")) return "bg-slate-500/15 text-zinc-200";
  if (l.includes("bridge") || l.includes("pre")) return "bg-indigo-500/20 text-indigo-200";
  if (l.includes("outro") || l.includes("end")) return "bg-violet-500/20 text-violet-200";
  if (l.includes("intro")) return "bg-zinc-500/20 text-zinc-300";
  return "bg-amber-500/15 text-amber-200";
}

const STEM_ORDER = [
  { key: "vocals", label: "Vocals", Icon: Mic },
  { key: "drums", label: "Drums", Icon: Disc3 },
  { key: "bass", label: "Bass", Icon: Waves },
  { key: "other", label: "Other", Icon: Music },
] as const;

export function SongDnaPanel({
  trackId,
  trackTitle = "Untitled Track",
  trackArtist = null,
  durationSec = null,
  mood = "original",
  currentTimeSec = 0,
  dna,
  status,
  stemsCached,
  stems,
  separating,
  analyzingStructure,
  onFetchInfo,
  onSeparate,
  onAnalyzeStructure,
  onSeekTo,
  onUpdateBpm,
}: SongDnaPanelProps) {
  const [customBpm, setCustomBpm] = useState("");
  const accent = MOOD_ACCENT[mood];

  const hasAnalysis = Boolean(
    dna && typeof dna.bpm === "number" && Array.isArray(dna.tempo_candidates),
  );

  const meta = dna?.metadata;
  const displayTitle = meta?.title || trackTitle;
  const displayArtist = meta?.artist || trackArtist;
  const effectiveDuration = dna?.duration_sec ?? durationSec ?? null;
  const subtitleParts = [
    displayArtist,
    meta?.year,
    meta?.genre,
    effectiveDuration !== null ? formatSec(effectiveDuration) : null,
  ].filter(Boolean);

  const segments = dna?.segments ?? [];
  const totalSec =
    effectiveDuration && effectiveDuration > 0
      ? effectiveDuration
      : segments.length > 0
        ? Math.max(1, segments[segments.length - 1].end)
        : 1;
  const playheadPct = Math.min(100, Math.max(0, (currentTimeSec / totalSec) * 100));

  const stemModelName = stems[0]?.model_name ? stems[0].model_name.toUpperCase() : "HTDEMUCS";

  const ledgerRows: Array<{ label: string; value: string }> = hasAnalysis && dna
    ? [
        { label: "Integrated LUFS", value: `${dna.integrated_lufs} LUFS` },
        { label: "True Peak", value: `${dna.true_peak_dbtp} dBTP` },
        { label: "Dynamic Range", value: `${dna.dynamic_range_db} dB` },
        { label: "Spectral Centroid", value: `${dna.spectral_centroid_hz} Hz` },
        { label: "Bass Energy Ratio", value: `${dna.bass_energy_ratio}` },
        { label: "Onset Density", value: `${dna.onset_density} /s` },
        {
          label: "Preview Start",
          value:
            dna.preview_start_sec !== null && dna.preview_start_sec !== undefined
              ? `${dna.preview_start_sec} s`
              : "—",
        },
        {
          label: "Vocal Ratio",
          value:
            dna.vocal_ratio !== null && dna.vocal_ratio !== undefined
              ? `${dna.vocal_ratio}`
              : "—",
        },
      ]
    : [
        { label: "Integrated LUFS", value: "—" },
        { label: "True Peak", value: "—" },
        { label: "Dynamic Range", value: "—" },
        { label: "Spectral Centroid", value: "—" },
        { label: "Bass Energy Ratio", value: "—" },
        { label: "Onset Density", value: "—" },
        { label: "Preview Start", value: "—" },
        { label: "Vocal Ratio", value: "—" },
      ];

  const halfBpm = hasAnalysis && dna ? Math.max(30, Number((dna.bpm * 0.5).toFixed(1))) : null;
  const doubleBpm = hasAnalysis && dna ? Math.min(300, Number((dna.bpm * 2.0).toFixed(1))) : null;

  return (
    <div className="flex flex-col gap-3.5">
      {/* Card 1 — Song Identity Header */}
      <section className="rounded-xl border border-white/[0.06] bg-[#0a0b0f] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3.5">
            {meta?.has_cover ? (
              <img
                src={trackCoverUrl(trackId, meta.cover_version)}
                alt="Track cover"
                className="h-14 w-14 sm:h-16 sm:w-16 shrink-0 rounded-lg border border-white/[0.08] object-cover"
              />
            ) : (
              <div className="flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-lg border border-white/[0.06] bg-[#0f1117] text-zinc-500">
                <Music className="h-6 w-6" />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-sm font-semibold tracking-tight text-zinc-100">
                  {displayTitle}
                </h3>
                {meta?.explicit && (
                  <span className="shrink-0 border border-white/10 bg-[#0f1117] px-1 py-0.2 font-mono text-[9px] font-semibold uppercase text-zinc-400">
                    E
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-zinc-400 tabular-nums">
                {subtitleParts.length > 0 ? subtitleParts.join(" · ") : "No metadata tags"}
              </p>
              <p className="text-[11px] text-zinc-500">
                {stemsCached ? (
                  <span className="inline-flex items-center gap-1 text-emerald-400/90">
                    <Check className="h-3 w-3" /> Stems Cached
                  </span>
                ) : (
                  <span>Stems not cached</span>
                )}
                {dna?.analysis_version && (
                  <span> · Analysis v{dna.analysis_version}</span>
                )}
                {dna?.structure_version && (
                  <span> · Structure {dna.structure_version}</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onFetchInfo && (
              <button
                type="button"
                onClick={onFetchInfo}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0f1117] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/20 hover:bg-[#151821] transition-colors"
              >
                <Globe className="h-3.5 w-3.5 text-zinc-400" />
                Fetch Info
              </button>
            )}
            {!stemsCached ? (
              <button
                type="button"
                disabled={status !== "ready" || separating}
                onClick={onSeparate}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0f1117] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/20 hover:bg-[#151821] disabled:cursor-not-allowed disabled:opacity-40 transition-colors"
              >
                <Layers className="h-3.5 w-3.5 text-zinc-400" />
                {separating ? "Starting..." : "Separate Stems"}
              </button>
            ) : (
              <button
                type="button"
                disabled={status !== "ready" || analyzingStructure}
                onClick={onAnalyzeStructure}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0f1117] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-white/20 hover:bg-[#151821] disabled:cursor-not-allowed disabled:opacity-40 transition-colors"
              >
                <Sparkles className="h-3.5 w-3.5 text-zinc-400" />
                {analyzingStructure
                  ? "Queuing..."
                  : segments.length > 0
                    ? "Re-analyze Structure"
                    : "Analyze Structure"}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Card 2 — Song Sections Timeline */}
      <section className="rounded-xl border border-white/[0.06] bg-[#0a0b0f] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AudioLines className="h-4 w-4 text-zinc-400" />
            <h4 className="text-xs font-semibold tracking-wide text-zinc-200">Song Sections</h4>
          </div>
          <span className="text-[11px] text-zinc-500 tabular-nums">
            {segments.length > 0
              ? `${segments.length} sections · ${formatSec(totalSec)}`
              : "Not analyzed"}
          </span>
        </div>

        {segments.length > 0 ? (
          <div className="space-y-2">
            <div className="relative flex h-9 w-full overflow-hidden rounded-lg border border-white/[0.06] bg-[#0f1117]">
              {segments.map((seg, idx) => {
                const dur = Math.max(0.1, seg.end - seg.start);
                const widthPct = (dur / totalSec) * 100;
                const isActive =
                  currentTimeSec >= seg.start && currentTimeSec < seg.end;
                return (
                  <button
                    key={`${seg.label}-${idx}`}
                    type="button"
                    onClick={() => onSeekTo(seg.start)}
                    title={`${seg.label} (${formatSec(seg.start)} – ${formatSec(seg.end)})`}
                    style={{
                      width: `${widthPct}%`,
                      borderColor: isActive ? accent : undefined,
                    }}
                    className={`relative flex h-full min-w-0 items-center justify-center border-r border-white/[0.06] last:border-r-0 px-1 text-[10px] font-medium capitalize transition-colors hover:brightness-125 ${sectionTone(seg.label)}`}
                  >
                    <span className="truncate">{seg.label}</span>
                  </button>
                );
              })}
              {/* Live playhead */}
              <div
                aria-hidden
                style={{
                  left: `${playheadPct}%`,
                  backgroundColor: accent,
                  boxShadow: `0 0 8px ${accent}`,
                }}
                className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2"
              />
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums">
              {segments.map((seg, idx) => {
                const isActive =
                  currentTimeSec >= seg.start && currentTimeSec < seg.end;
                return (
                  <button
                    key={`lbl-${seg.label}-${idx}`}
                    type="button"
                    onClick={() => onSeekTo(seg.start)}
                    style={isActive ? { color: accent } : undefined}
                    className={`inline-flex items-center gap-1 capitalize transition-colors hover:text-zinc-100 ${
                      isActive ? "font-semibold" : "text-zinc-500"
                    }`}
                  >
                    <span>{seg.label}</span>
                    <span className="text-[10px] opacity-75">{formatSec(seg.start)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.05] bg-[#0d0f13] px-3 py-2.5 text-xs text-zinc-500">
            <span>
              {stemsCached
                ? "Run structure analysis to see clickable song sections."
                : "Separate stems first to enable structure analysis."}
            </span>
            {stemsCached && (
              <button
                type="button"
                disabled={status !== "ready" || analyzingStructure}
                onClick={onAnalyzeStructure}
                className="shrink-0 rounded-lg border border-white/[0.08] bg-[#0f1117] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:border-white/20 disabled:opacity-40"
              >
                {analyzingStructure ? "Queuing..." : "Analyze Structure"}
              </button>
            )}
          </div>
        )}
      </section>

      {/* Card 3 — Song DNA Metrics (Hero + 2-Column Ledger) */}
      <section className="rounded-xl border border-white/[0.06] bg-[#0a0b0f] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-zinc-400" />
            <h4 className="text-xs font-semibold tracking-wide text-zinc-200">Song DNA</h4>
          </div>

          {hasAnalysis && dna && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-zinc-500 mr-1">BPM Override</span>
              {halfBpm !== null && (
                <button
                  type="button"
                  onClick={() => onUpdateBpm(halfBpm)}
                  className="rounded border border-white/[0.08] bg-[#0f1117] px-2 py-0.5 font-mono text-zinc-300 hover:border-white/20 hover:text-white"
                >
                  ½× {halfBpm}
                </button>
              )}
              {doubleBpm !== null && (
                <button
                  type="button"
                  onClick={() => onUpdateBpm(doubleBpm)}
                  className="rounded border border-white/[0.08] bg-[#0f1117] px-2 py-0.5 font-mono text-zinc-300 hover:border-white/20 hover:text-white"
                >
                  2× {doubleBpm}
                </button>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = Number(customBpm);
                  if (Number.isFinite(parsed) && parsed >= 30 && parsed <= 300) {
                    onUpdateBpm(parsed);
                    setCustomBpm("");
                  }
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="number"
                  min={30}
                  max={300}
                  step="0.1"
                  value={customBpm}
                  onChange={(e) => setCustomBpm(e.target.value)}
                  placeholder="BPM"
                  className="w-16 rounded border border-white/[0.08] bg-[#0f1117] px-2 py-0.5 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-600 focus:border-white/25 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded border border-white/[0.08] bg-[#0f1117] px-2 py-0.5 text-[11px] font-medium text-zinc-200 hover:border-white/20"
                >
                  Set
                </button>
              </form>
            </div>
          )}
        </div>

        {!hasAnalysis ? (
          <p className="text-xs text-zinc-500">
            {status === "analyzing"
              ? "Analyzing track acoustic profile..."
              : "Song DNA unavailable for this track."}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[35%_1fr]">
            {/* Left hero panel (~35%) */}
            <div className="flex flex-col justify-center gap-3 rounded-lg border border-white/[0.06] bg-[#0d0f13] p-3.5">
              <div>
                <p className="text-[11px] text-zinc-400">BPM</p>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span
                    className="text-2xl font-semibold tracking-tight tabular-nums"
                    style={{ color: accent }}
                  >
                    {dna!.bpm}
                  </span>
                  <span className="text-[11px] text-zinc-500 tabular-nums">
                    (conf {(dna!.bpm_confidence * 100).toFixed(0)}%)
                  </span>
                </div>
              </div>
              <div className="border-t border-white/[0.06]" />
              <div>
                <p className="text-[11px] text-zinc-400">Musical Key</p>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span
                    className="text-xl font-semibold tracking-tight"
                    style={{ color: accent }}
                  >
                    {dna!.musical_key}
                  </span>
                  <span className="text-[11px] text-zinc-500 tabular-nums">
                    (conf {(dna!.key_confidence * 100).toFixed(0)}%)
                  </span>
                </div>
              </div>
            </div>

            {/* Right 2-column ledger (~65%) */}
            <dl className="grid grid-cols-1 gap-x-5 sm:grid-cols-2 content-start">
              {ledgerRows.map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between gap-2 border-b border-white/[0.05] py-2 text-xs"
                >
                  <dt className="flex items-center gap-1 text-zinc-400">
                    <span>{row.label}</span>
                    {DNA_TOOLTIPS[row.label] && (
                      <InfoTip text={DNA_TOOLTIPS[row.label]} label={row.label} />
                    )}
                  </dt>
                  <dd className="font-medium tabular-nums text-zinc-100">{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </section>

      {/* Card 4 — Cached Stems */}
      <section className="rounded-xl border border-white/[0.06] bg-[#0a0b0f] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-zinc-400" />
            <h4 className="text-xs font-semibold tracking-wide text-zinc-200">
              Cached Stems ({stemModelName})
            </h4>
          </div>
          <span className="text-[11px] text-zinc-500">
            {stemsCached && stems.length > 0 ? `${stems.length} stems · Normalized` : "Not cached"}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {STEM_ORDER.map(({ key, label, Icon }) => {
            const stem = stems.find((s) => s.stem_name.toLowerCase() === key);
            const rms = stem?.rms_db ?? null;
            // Map -40 dB -> 0%, 0 dB -> 100%
            const pct = rms !== null ? Math.min(100, Math.max(4, ((rms + 40) / 40) * 100)) : 0;
            return (
              <div
                key={key}
                className="rounded-lg border border-white/[0.06] bg-[#0d0f13] p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-1.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-zinc-300">
                    <Icon className="h-3.5 w-3.5 text-zinc-500" />
                    {label}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-zinc-200">
                    {rms !== null ? `${rms.toFixed(1)} dB` : "Not cached"}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: accent,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
