import { Disc3, Mic, Music, Waves } from "lucide-react";
import { trackCoverUrl } from "../api/client";
import type { SongDNA, TrackStem } from "../types/wavecraft";
import type { VinylMood } from "./studio/VinylDock";

const MOOD_ACCENT: Record<VinylMood, string> = {
  original: "#10b981",
  slowed: "#6366f1",
  lofi: "#f59e0b",
  energy: "#f43f5e",
  spatial: "#06b6d4",
  custom: "#8b5cf6",
};

interface SongDnaPanelProps {
  trackId: string;
  trackTitle?: string;
  trackArtist?: string | null;
  mood?: VinylMood;
  accentColor?: string;
  dna: SongDNA | null;
  status: string;
  stemsCached: boolean;
  stems: TrackStem[];
}

function formatSec(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

const STEM_ORDER = [
  { key: "vocals", label: "Vocals", Icon: Mic },
  { key: "drums", label: "Drums", Icon: Disc3 },
  { key: "bass", label: "Bass", Icon: Waves },
  { key: "other", label: "Other", Icon: Music },
] as const;

type MetricId =
  | "lufs"
  | "peak"
  | "range"
  | "centroid"
  | "bass"
  | "onset"
  | "preview"
  | "vocal";

function MetricContour({ id, accent }: { id: MetricId; accent: string }) {
  const common =
    "pointer-events-none absolute right-2 bottom-1.5 h-10 w-16 opacity-[0.16]";
  switch (id) {
    case "lufs":
      return (
        <svg viewBox="0 0 64 40" fill="none" className={common} aria-hidden>
          <path d="M4 34 Q 26 24, 60 28" stroke={accent} strokeWidth="1.2" />
          <path d="M12 38 Q 34 14, 60 18" stroke={accent} strokeWidth="1.2" />
          <path d="M24 39 Q 42 6, 62 10" stroke={accent} strokeWidth="1.2" />
        </svg>
      );
    case "peak":
      return (
        <svg viewBox="0 0 64 40" fill="none" className={common} aria-hidden>
          <path d="M6 34 L 28 14 L 44 26 L 58 8" stroke={accent} strokeWidth="1.3" />
          <path d="M16 38 L 34 22 L 48 32 L 60 18" stroke={accent} strokeOpacity="0.5" strokeWidth="1" />
        </svg>
      );
    case "range":
      return (
        <svg viewBox="0 0 64 40" fill="none" className={common} aria-hidden>
          <path d="M14 10 H 54" stroke={accent} strokeWidth="1.2" />
          <path d="M14 30 H 54" stroke={accent} strokeWidth="1.2" />
          <path d="M34 10 V 30" stroke={accent} strokeOpacity="0.5" strokeWidth="1.1" strokeDasharray="2 2" />
        </svg>
      );
    case "centroid":
      return (
        <svg viewBox="0 0 64 40" fill="none" className={common} aria-hidden>
          <path d="M4 34 C 18 34, 24 8, 36 8 C 48 8, 52 30, 62 34" stroke={accent} strokeWidth="1.3" />
          <path d="M10 37 C 24 37, 28 18, 38 18 C 48 18, 54 34, 62 37" stroke={accent} strokeOpacity="0.5" strokeWidth="1" />
        </svg>
      );
    case "bass":
      return (
        <svg viewBox="0 0 64 40" fill="none" className={common} aria-hidden>
          <path d="M2 28 C 16 12, 32 38, 48 18 C 54 12, 60 22, 64 20" stroke={accent} strokeWidth="1.4" />
          <path d="M2 34 C 18 22, 34 40, 52 26" stroke={accent} strokeOpacity="0.5" strokeWidth="1" />
        </svg>
      );
    case "onset":
      return (
        <svg viewBox="0 0 64 40" fill="none" className={common} aria-hidden>
          <path d="M14 34 V 20 M24 34 V 10 M34 34 V 22 M44 34 V 14 M54 34 V 24" stroke={accent} strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case "preview":
      return (
        <svg viewBox="0 0 64 40" fill="none" className={common} aria-hidden>
          <polygon points="24,10 50,22 24,34" stroke={accent} strokeWidth="1.3" />
          <polygon points="18,14 38,23 18,32" stroke={accent} strokeOpacity="0.5" strokeWidth="1" />
        </svg>
      );
    case "vocal":
      return (
        <svg viewBox="0 0 64 40" fill="none" className={common} aria-hidden>
          <path d="M4 24 Q 16 10, 28 24 T 52 24 T 64 24" stroke={accent} strokeWidth="1.3" />
          <path d="M8 29 Q 20 18, 32 29 T 56 29" stroke={accent} strokeOpacity="0.5" strokeWidth="1" />
        </svg>
      );
  }
}

export function SongDnaPanel({
  trackId,
  trackTitle = "Untitled Track",
  trackArtist = null,
  mood = "original",
  accentColor,
  dna,
  status,
  stemsCached,
  stems,
}: SongDnaPanelProps) {
  const accent = accentColor ?? MOOD_ACCENT[mood];

  const hasAnalysis = Boolean(
    dna && typeof dna.bpm === "number" && Array.isArray(dna.tempo_candidates),
  );

  const meta = dna?.metadata;
  const displayTitle = meta?.title || trackTitle;
  const displayArtist = meta?.artist || trackArtist;
  const effectiveDuration = dna?.duration_sec ?? null;
  const metaLeft = [meta?.year, meta?.genre].filter(Boolean).join(" · ");
  const durationLabel = effectiveDuration !== null ? formatSec(effectiveDuration) : null;
  const metaSecondary =
    meta?.album && meta.album !== displayTitle ? meta.album : null;
  const cardBorderStyle = {
    borderColor: `color-mix(in srgb, ${accent} 24%, rgba(255,255,255,0.06))`,
  };

  const tiles: Array<{ id: MetricId; label: string; value: string }> =
    hasAnalysis && dna
      ? [
          { id: "lufs", label: "INTEGRATED LUFS", value: `${dna.integrated_lufs} LUFS` },
          { id: "peak", label: "TRUE PEAK", value: `${dna.true_peak_dbtp} dBTP` },
          { id: "range", label: "DYNAMIC RANGE", value: `${dna.dynamic_range_db} dB` },
          { id: "centroid", label: "SPECTRAL CENTROID", value: `${dna.spectral_centroid_hz} Hz` },
          { id: "bass", label: "BASS ENERGY RATIO", value: `${dna.bass_energy_ratio}` },
          { id: "onset", label: "ONSET DENSITY", value: `${dna.onset_density} /s` },
          {
            id: "preview",
            label: "PREVIEW START",
            value:
              dna.preview_start_sec !== null && dna.preview_start_sec !== undefined
                ? `${dna.preview_start_sec} s`
                : "—",
          },
          {
            id: "vocal",
            label: "VOCAL RATIO",
            value:
              dna.vocal_ratio !== null && dna.vocal_ratio !== undefined
                ? `${dna.vocal_ratio}`
                : "—",
          },
        ]
      : [
          { id: "lufs", label: "INTEGRATED LUFS", value: "—" },
          { id: "peak", label: "TRUE PEAK", value: "—" },
          { id: "range", label: "DYNAMIC RANGE", value: "—" },
          { id: "centroid", label: "SPECTRAL CENTROID", value: "—" },
          { id: "bass", label: "BASS ENERGY RATIO", value: "—" },
          { id: "onset", label: "ONSET DENSITY", value: "—" },
          { id: "preview", label: "PREVIEW START", value: "—" },
          { id: "vocal", label: "VOCAL RATIO", value: "—" },
        ];

  return (
    <div className="flex flex-col">
      {/* Band 1 — Open Editorial Hero + Extracted Stems */}
      <section className="flex flex-col gap-5 pb-6 lg:flex-row lg:items-center">
        {/* Left (~52%) */}
        <div className="flex min-w-0 items-center gap-5 lg:w-[52%]">
          {meta?.has_cover ? (
            <img
              src={trackCoverUrl(trackId, meta.cover_version)}
              alt="Track cover"
              className="h-28 w-28 sm:h-[152px] sm:w-[152px] shrink-0 rounded-xl object-cover"
            />
          ) : (
            <div
              className="flex h-28 w-28 sm:h-[152px] sm:w-[152px] shrink-0 items-center justify-center rounded-xl border bg-[#0d0f13]"
              style={{
                borderColor: `color-mix(in srgb, ${accent} 30%, transparent)`,
                color: accent,
              }}
            >
              <Music className="h-10 w-10" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <h3 className="line-clamp-2 text-[24px] sm:text-[26px] font-semibold leading-tight tracking-tight text-zinc-100">
              {displayTitle}
            </h3>
            {displayArtist && (
              <p className="mt-1.5 truncate text-[15px] text-zinc-400">{displayArtist}</p>
            )}
            {(metaLeft || durationLabel) && (
              <p className="mt-2 truncate text-[13px] text-zinc-400 tabular-nums">
                {metaLeft}
                {metaLeft && durationLabel && " · "}
                {durationLabel && (
                  <span
                    className="font-medium"
                    style={{ color: `color-mix(in srgb, ${accent} 65%, #e4e4e7)` }}
                  >
                    {durationLabel}
                  </span>
                )}
              </p>
            )}
            {metaSecondary && (
              <p className="mt-1 truncate text-[12px] text-zinc-500">{metaSecondary}</p>
            )}
          </div>
        </div>

        {/* Vertical hairline divider */}
        <div
          className="hidden w-px my-2 self-stretch lg:block"
          style={{ backgroundColor: `color-mix(in srgb, ${accent} 20%, transparent)` }}
        />

        {/* Right (~48%) — Extracted Stems */}
        <div className="min-w-0 flex-1">
          <p
            className="mb-3.5 text-[13px] font-semibold uppercase tracking-[0.16em]"
            style={{ color: accent }}
          >
            {stemsCached && stems.length > 0
              ? `EXTRACTED STEMS · ${stems.length}`
              : "EXTRACTED STEMS · NOT EXTRACTED"}
          </p>

          {stemsCached && stems.length > 0 ? (
            <div className="space-y-3.5">
              {STEM_ORDER.map(({ key, label, Icon }) => {
                const stem = stems.find((s) => s.stem_name.toLowerCase() === key);
                const rms = stem?.rms_db ?? null;
                const pct =
                  rms !== null ? Math.min(100, Math.max(4, ((rms + 40) / 40) * 100)) : 0;
                return (
                  <div key={key} className="flex items-center gap-3">
                    <span className="inline-flex w-22 shrink-0 items-center gap-2 text-[13.5px] font-medium text-zinc-200">
                      <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                      {label}
                    </span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${pct}%`, backgroundColor: accent }}
                      />
                    </div>
                    <span className="w-18 shrink-0 text-right text-[13px] font-medium text-zinc-100 tabular-nums">
                      {rms !== null ? `${rms.toFixed(1)} dB` : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-6 text-center text-[13px] text-zinc-500">
              No extracted stems cached for this track yet.
            </p>
          )}
        </div>
      </section>

      {/* Floating 1px accent divider between Hero/Stems and SONG DNA */}
      <div
        aria-hidden="true"
        className="mx-6 h-px shrink-0"
        style={{ backgroundColor: `color-mix(in srgb, ${accent} 26%, transparent)` }}
      />

      {/* Band 2 — SONG DNA Grid (G4 Contour Wave + H1 Uppercase) */}
      <section className="pt-6">
        <div className="mb-3.5 flex items-center justify-between gap-2">
          <span
            className="text-[13px] font-semibold uppercase tracking-[0.16em]"
            style={{ color: accent }}
          >
            SONG DNA
          </span>
          {dna?.analysis_version && (
            <span
              className="text-[12px] font-semibold italic uppercase tracking-[0.14em] tabular-nums"
              style={{ color: accent }}
            >
              ANALYSIS V{dna.analysis_version}
            </span>
          )}
        </div>

        {!hasAnalysis || !dna ? (
          <p className="text-[13px] text-zinc-500">
            {status === "analyzing"
              ? "Analyzing track acoustic profile..."
              : "Song DNA unavailable for this track."}
          </p>
        ) : (
          <>
            {/* Row A — 2 Large Hero Tiles */}
            <div className="mb-3.5 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div
                className="relative overflow-hidden rounded-xl border bg-[#0a0b0f] px-5 py-4"
                style={cardBorderStyle}
              >
                <p
                  className="text-[12.5px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: accent }}
                >
                  BPM
                </p>
                <p
                  className="mt-1 text-[36px] font-semibold leading-tight tabular-nums"
                  style={{ color: accent }}
                >
                  {dna.bpm}
                </p>
                <svg
                  viewBox="0 0 120 72"
                  fill="none"
                  className="pointer-events-none absolute right-0 bottom-0 h-20 w-32 opacity-[0.16]"
                  aria-hidden
                >
                  <path d="M24 72 A 56 56 0 0 1 120 26" stroke={accent} strokeWidth="1.4" />
                  <path d="M44 72 A 40 40 0 0 1 120 40" stroke={accent} strokeWidth="1.4" />
                  <path d="M64 72 A 24 24 0 0 1 120 54" stroke={accent} strokeWidth="1.4" />
                </svg>
              </div>

              <div
                className="relative overflow-hidden rounded-xl border bg-[#0a0b0f] px-5 py-4"
                style={cardBorderStyle}
              >
                <p
                  className="text-[12.5px] font-semibold uppercase tracking-[0.16em]"
                  style={{ color: accent }}
                >
                  MUSICAL KEY
                </p>
                <p
                  className="mt-1 truncate text-[32px] font-semibold uppercase leading-tight"
                  style={{ color: accent }}
                >
                  {dna.musical_key}
                </p>
                <svg
                  viewBox="0 0 120 72"
                  fill="none"
                  className="pointer-events-none absolute right-0 bottom-0 h-20 w-32 opacity-[0.16]"
                  aria-hidden
                >
                  <path d="M8 62 C 36 42, 74 66, 120 28" stroke={accent} strokeWidth="1.4" />
                  <path d="M22 70 C 48 50, 82 72, 120 40" stroke={accent} strokeWidth="1.4" />
                  <path d="M40 72 C 66 58, 92 74, 120 52" stroke={accent} strokeWidth="1.4" />
                </svg>
              </div>
            </div>

            {/* Row B — Compact 4 × 2 Acoustic DNA Tiles */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {tiles.map((tile) => (
                <div
                  key={tile.id}
                  className="relative overflow-hidden rounded-xl border bg-[#0a0b0f] px-4 py-3.5"
                  style={cardBorderStyle}
                >
                  <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-zinc-400">
                    {tile.label}
                  </p>
                  <p className="mt-1.5 text-[19px] font-semibold text-zinc-100 tabular-nums">
                    {tile.value}
                  </p>
                  <MetricContour id={tile.id} accent={accent} />
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
