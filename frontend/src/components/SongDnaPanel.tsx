import { Activity, AudioLines, Disc3, Layers, Mic, Music, Waves } from "lucide-react";
import { useEffect, useRef } from "react";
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
  currentTimeSec?: number;
  isPlaying?: boolean;
  getAnalyser?: () => AnalyserNode | null;
  dna: SongDNA | null;
  status: string;
  stemsCached: boolean;
  stems: TrackStem[];
  onSeekTo: (timeSec: number) => void;
}

function formatSec(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function sectionFill(label: string): string {
  const l = label.toLowerCase();
  if (l.includes("chorus") || l.includes("drop")) return "rgba(16, 185, 129, 0.16)";
  if (l.includes("verse")) return "rgba(148, 163, 184, 0.11)";
  if (l.includes("bridge") || l.includes("pre")) return "rgba(99, 102, 241, 0.16)";
  if (l.includes("outro") || l.includes("end")) return "rgba(139, 92, 246, 0.15)";
  if (l.includes("intro")) return "rgba(113, 113, 122, 0.15)";
  return "rgba(245, 158, 11, 0.14)";
}

const STEM_ORDER = [
  { key: "vocals", label: "Vocals", Icon: Mic },
  { key: "drums", label: "Drums", Icon: Disc3 },
  { key: "bass", label: "Bass", Icon: Waves },
  { key: "other", label: "Other", Icon: Music },
] as const;

const FREQ_TICKS = [
  { hz: 20, label: "20 Hz" },
  { hz: 50, label: "50 Hz" },
  { hz: 100, label: "100 Hz" },
  { hz: 200, label: "200 Hz" },
  { hz: 500, label: "500 Hz" },
  { hz: 1000, label: "1 kHz" },
  { hz: 2000, label: "2 kHz" },
  { hz: 5000, label: "5 kHz" },
  { hz: 10000, label: "10 kHz" },
  { hz: 20000, label: "20 kHz" },
];

const DB_TICKS = [0, -12, -24, -36, -48, -60];

export function SongDnaPanel({
  trackId,
  trackTitle = "Untitled Track",
  trackArtist = null,
  mood = "original",
  currentTimeSec = 0,
  isPlaying = false,
  getAnalyser,
  dna,
  status,
  stemsCached,
  stems,
  onSeekTo,
}: SongDnaPanelProps) {
  const accent = MOOD_ACCENT[mood];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastFrameRef = useRef<Float32Array | null>(null);
  const hasPlayedRef = useRef(false);

  const hasAnalysis = Boolean(
    dna && typeof dna.bpm === "number" && Array.isArray(dna.tempo_candidates),
  );

  const meta = dna?.metadata;
  const displayTitle = meta?.title || trackTitle;
  const displayArtist = meta?.artist || trackArtist;
  const effectiveDuration = dna?.duration_sec ?? null;
  const metaPrimary = [
    meta?.year,
    meta?.genre,
    effectiveDuration !== null ? formatSec(effectiveDuration) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const metaSecondary =
    meta?.album && meta.album !== displayTitle ? meta.album : null;

  const segments = dna?.segments ?? [];
  const totalSec =
    effectiveDuration && effectiveDuration > 0
      ? effectiveDuration
      : segments.length > 0
        ? Math.max(1, segments[segments.length - 1].end)
        : 1;
  const playheadPct = Math.min(100, Math.max(0, (currentTimeSec / totalSec) * 100));

  const ledgerRows: Array<{ label: string; value: string }> =
    hasAnalysis && dna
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

  useEffect(() => {
    hasPlayedRef.current = false;
    lastFrameRef.current = null;
  }, [trackId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;

    const drawSpectrum = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(200, Math.floor(rect.width));
      const h = Math.max(120, Math.floor(rect.height));

      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const padLeft = 36;
      const padRight = 10;
      const padTop = 10;
      const padBottom = 22;
      const plotW = Math.max(40, w - padLeft - padRight);
      const plotH = Math.max(40, h - padTop - padBottom);

      // Horizontal dB gridlines
      ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (const db of DB_TICKS) {
        const y = padTop + ((-db) / 60) * plotH;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();

        ctx.fillStyle = "rgba(161, 161, 170, 0.65)";
        ctx.fillText(`${db}`, padLeft - 6, y);
      }

      // Logarithmic frequency X-axis labels
      const logMin = Math.log10(20);
      const logMax = Math.log10(20000);
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (const tick of FREQ_TICKS) {
        const frac = (Math.log10(tick.hz) - logMin) / (logMax - logMin);
        const x = padLeft + frac * plotW;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.03)";
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();

        ctx.fillStyle = "rgba(161, 161, 170, 0.65)";
        ctx.fillText(tick.label, x, padTop + plotH + 6);
      }

      // Sample live FFT if playing, otherwise hold last rendered frame or flat -60 dB baseline
      const analyser = isPlaying ? getAnalyser?.() ?? null : null;
      if (analyser) {
        const bins = new Float32Array(analyser.frequencyBinCount);
        analyser.getFloatFrequencyData(bins);
        lastFrameRef.current = bins;
        hasPlayedRef.current = true;
      }

      const bins = lastFrameRef.current;
      const sampleRate = analyser?.context.sampleRate ?? 44100;
      const fftSize = (bins?.length ?? 1024) * 2;
      const points = 96;

      ctx.beginPath();
      for (let i = 0; i <= points; i++) {
        const t = i / points;
        const freq = Math.pow(10, logMin + t * (logMax - logMin));
        let dbVal = -60;
        if (bins && hasPlayedRef.current) {
          const binIdx = Math.min(
            bins.length - 1,
            Math.max(0, Math.round((freq * fftSize) / sampleRate)),
          );
          const raw = bins[binIdx];
          if (Number.isFinite(raw)) {
            dbVal = Math.min(0, Math.max(-60, raw));
          }
        }
        const x = padLeft + t * plotW;
        const y = padTop + ((-dbVal) / 60) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      ctx.strokeStyle = hasPlayedRef.current ? accent : "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = hasPlayedRef.current ? 1.75 : 1;
      ctx.stroke();

      if (hasPlayedRef.current) {
        ctx.lineTo(padLeft + plotW, padTop + plotH);
        ctx.lineTo(padLeft, padTop + plotH);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
        grad.addColorStop(0, `${accent}44`);
        grad.addColorStop(1, `${accent}00`);
        ctx.fillStyle = grad;
        ctx.fill();
      } else {
        ctx.font = "12px ui-sans-serif, system-ui, sans-serif";
        ctx.fillStyle = "rgba(161, 161, 170, 0.65)";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("Play track to inspect live spectrum", padLeft + plotW / 2, padTop + plotH / 2);
      }

      ctx.restore();
    };

    const loop = () => {
      drawSpectrum();
      if (isPlaying) {
        rafId = window.requestAnimationFrame(loop);
      }
    };

    drawSpectrum();
    if (isPlaying) {
      rafId = window.requestAnimationFrame(loop);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, accent, getAnalyser]);

  return (
    <div className="flex flex-col">
      {/* Band 1 — Track Identity + Extracted Stems */}
      <section className="flex flex-col gap-6 border-b border-white/[0.06] pb-6 lg:flex-row lg:items-center">
        {/* Left (~52%) */}
        <div className="flex min-w-0 items-center gap-5 lg:w-[52%]">
          {meta?.has_cover ? (
            <img
              src={trackCoverUrl(trackId, meta.cover_version)}
              alt="Track cover"
              className="h-24 w-24 sm:h-[136px] sm:w-[136px] shrink-0 rounded-xl border border-white/[0.08] object-cover"
            />
          ) : (
            <div className="flex h-24 w-24 sm:h-[136px] sm:w-[136px] shrink-0 items-center justify-center rounded-xl border border-white/[0.06] bg-[#0d0f13] text-zinc-500">
              <Music className="h-9 w-9" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[26px] font-semibold leading-tight tracking-tight text-zinc-100">
              {displayTitle}
            </h3>
            {displayArtist && (
              <p className="mt-1.5 truncate text-[15px] text-zinc-400">{displayArtist}</p>
            )}
            {metaPrimary && (
              <p className="mt-2 truncate text-[12.5px] text-zinc-500 tabular-nums">
                {metaPrimary}
              </p>
            )}
            {metaSecondary && (
              <p className="mt-1 truncate text-[12px] text-zinc-600">{metaSecondary}</p>
            )}
          </div>
        </div>

        {/* Vertical hairline divider */}
        <div className="hidden w-px self-stretch bg-white/[0.06] lg:block" />

        {/* Right (~48%) — Extracted Stems */}
        <div className="min-w-0 flex-1 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[14px] font-medium text-zinc-200">
              <Layers className="h-4 w-4 text-zinc-400" />
              Extracted Stems
            </span>
            <span className="text-[12px] text-zinc-500 tabular-nums">
              {stemsCached && stems.length > 0 ? `(${stems.length})` : "Not cached"}
            </span>
          </div>

          {stemsCached && stems.length > 0 ? (
            <div className="space-y-3.5">
              {STEM_ORDER.map(({ key, label, Icon }) => {
                const stem = stems.find((s) => s.stem_name.toLowerCase() === key);
                const rms = stem?.rms_db ?? null;
                const pct =
                  rms !== null ? Math.min(100, Math.max(4, ((rms + 40) / 40) * 100)) : 0;
                return (
                  <div key={key} className="flex items-center gap-3">
                    <span className="inline-flex w-20 shrink-0 items-center gap-2 text-[13px] text-zinc-300">
                      <Icon className="h-3.5 w-3.5 text-zinc-500" />
                      {label}
                    </span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${pct}%`, backgroundColor: accent }}
                      />
                    </div>
                    <span className="w-16 shrink-0 text-right text-[12.5px] text-zinc-200 tabular-nums">
                      {rms !== null ? `${rms.toFixed(1)} dB` : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-[13px] text-zinc-500">
              No extracted stems yet for this track.
            </p>
          )}
        </div>
      </section>

      {/* Band 2 — Song Sections */}
      <section className="space-y-3 border-b border-white/[0.06] py-6">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[14px] font-medium text-zinc-200">
            <AudioLines className="h-4 w-4 text-zinc-400" />
            Song Sections
          </span>
          <span className="text-[12px] text-zinc-500 tabular-nums">
            {segments.length > 0
              ? `${segments.length} sections · ${formatSec(totalSec)}`
              : "Not analyzed"}
          </span>
        </div>

        {segments.length > 0 ? (
          <div>
            <div className="relative flex h-10 w-full gap-px overflow-hidden rounded-md bg-white/[0.04]">
              {segments.map((seg, idx) => {
                const dur = Math.max(0.1, seg.end - seg.start);
                const widthPct = (dur / totalSec) * 100;
                const showLabel = widthPct >= 7;
                return (
                  <button
                    key={`${seg.label}-${idx}`}
                    type="button"
                    onClick={() => onSeekTo(seg.start)}
                    title={`${seg.label} (${formatSec(seg.start)} – ${formatSec(seg.end)})`}
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: sectionFill(seg.label),
                    }}
                    className="flex h-full min-w-0 items-center justify-center px-1.5 text-[12px] font-medium capitalize text-zinc-100 transition-opacity hover:opacity-85"
                  >
                    {showLabel && <span className="truncate">{seg.label}</span>}
                  </button>
                );
              })}

              {/* Vertical glowing playhead */}
              <div
                aria-hidden
                style={{
                  left: `${playheadPct}%`,
                  backgroundColor: accent,
                  boxShadow: `0 0 10px ${accent}`,
                }}
                className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2"
              />
            </div>

            {/* Aligned start timestamps directly beneath each segment */}
            <div className="mt-2 flex w-full items-center">
              {segments.map((seg, idx) => {
                const dur = Math.max(0.1, seg.end - seg.start);
                const widthPct = (dur / totalSec) * 100;
                const isActive =
                  currentTimeSec >= seg.start && currentTimeSec < seg.end;
                return (
                  <button
                    key={`ts-${seg.label}-${idx}`}
                    type="button"
                    onClick={() => onSeekTo(seg.start)}
                    style={{
                      width: `${widthPct}%`,
                      color: isActive ? accent : undefined,
                    }}
                    className={`min-w-0 truncate text-center text-[11px] tabular-nums transition-colors hover:text-zinc-200 ${
                      isActive ? "font-semibold" : "text-zinc-500"
                    }`}
                  >
                    {widthPct >= 5.5 ? formatSec(seg.start) : ""}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="text-[13px] text-zinc-500">
            No structure sections analyzed yet for this track.
          </p>
        )}
      </section>

      {/* Band 3 — Song DNA */}
      <section className="space-y-4 border-b border-white/[0.06] py-6">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[14px] font-medium text-zinc-200">
            <Activity className="h-4 w-4 text-zinc-400" />
            Song DNA
          </span>
          {dna?.analysis_version && (
            <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">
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
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center">
            {/* Left hero (~38%, NO bordered box) */}
            <div className="flex items-center lg:w-[38%]">
              <div>
                <p className="text-[11px] text-zinc-500">BPM</p>
                <p
                  className="mt-1 text-[34px] font-semibold leading-none tabular-nums"
                  style={{ color: accent }}
                >
                  {dna.bpm}
                </p>
                <p className="mt-1.5 text-[11px] text-zinc-500 tabular-nums">
                  (conf {(dna.bpm_confidence * 100).toFixed(0)}%)
                </p>
              </div>

              <div className="mx-6 h-14 w-px bg-white/[0.06]" />

              <div className="min-w-0">
                <p className="text-[11px] text-zinc-500">Musical Key</p>
                <p
                  className="mt-1 truncate text-[28px] sm:text-[32px] font-semibold leading-none"
                  style={{ color: accent }}
                >
                  {dna.musical_key}
                </p>
                <p className="mt-1.5 text-[11px] text-zinc-500 tabular-nums">
                  (conf {(dna.key_confidence * 100).toFixed(0)}%)
                </p>
              </div>
            </div>

            {/* Right 2-column ledger (~62%) */}
            <dl className="grid flex-1 grid-cols-1 gap-x-8 sm:grid-cols-2">
              {ledgerRows.map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between gap-2 border-b border-white/[0.06] py-2"
                >
                  <dt className="text-[12px] text-zinc-400">{row.label}</dt>
                  <dd className="text-[14px] font-medium tabular-nums text-zinc-100">
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </section>

      {/* Band 4 — Song Spectrum */}
      <section className="space-y-3 pt-6">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[14px] font-medium text-zinc-200">
            <Activity className="h-4 w-4 text-zinc-400" />
            Song Spectrum
          </span>
          <span className="text-[11px] font-mono text-zinc-500">
            {isPlaying ? "Live FFT" : "Paused"}
          </span>
        </div>

        <canvas ref={canvasRef} className="block h-[190px] w-full" />
      </section>
    </div>
  );
}
