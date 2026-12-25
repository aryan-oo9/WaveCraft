import { useLayoutEffect, useRef, useState } from "react";
import type { VinylMood } from "./VinylDock";

export interface MiniDiscProgressProps {
  title: string;
  initials: string;
  coverUrl: string | null;
  mood: VinylMood;
  accentColor?: string;
  /** Normalized playback progress in [0, 1]. */
  progress: number;
  isPlaying: boolean;
  tempoRatio: number;
  disabled?: boolean;
  onTogglePlay: () => void;
}

const MOOD_ACCENTS: Record<VinylMood, { accent: string; deep: string }> = {
  original: { accent: "#10b981", deep: "#064e3b" },
  slowed: { accent: "#6366f1", deep: "#312e81" },
  lofi: { accent: "#f59e0b", deep: "#78350f" },
  energy: { accent: "#f43f5e", deep: "#881337" },
  spatial: { accent: "#06b6d4", deep: "#164e63" },
  custom: { accent: "#8b5cf6", deep: "#4c1d95" },
};

const RADIUS = 48;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const BASE_SPIN_SECONDS = 12;

const CSS = `
@keyframes wc-mini-spin { to { transform: rotate(360deg); } }
.wc-mini-spin { animation: wc-mini-spin ${BASE_SPIN_SECONDS}s linear infinite; will-change: transform; }
.wc-mini-arc { transition: stroke 400ms ease, stroke-dashoffset 120ms linear; }
@media (prefers-reduced-motion: reduce) {
  .wc-mini-spin { animation: none !important; }
  .wc-mini-arc { transition: none !important; }
}
`;

export default function MiniDiscProgress({
  title,
  initials,
  coverUrl,
  mood,
  accentColor,
  progress,
  isPlaying,
  tempoRatio,
  disabled = false,
  onTogglePlay,
}: MiniDiscProgressProps) {
  const accent = accentColor ?? MOOD_ACCENTS[mood].accent;
  const { deep } = MOOD_ACCENTS[mood];
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const spinRef = useRef<HTMLSpanElement>(null);

  const clampedProgress = Number.isFinite(progress)
    ? Math.min(1, Math.max(0, progress))
    : 0;
  const dashOffset = CIRCUMFERENCE * (1 - clampedProgress);
  const showCover = Boolean(coverUrl) && failedUrl !== coverUrl;
  const rate = Number.isFinite(tempoRatio) ? Math.min(2, Math.max(0.5, tempoRatio)) : 1;

  useLayoutEffect(() => {
    spinRef.current?.getAnimations?.().forEach((anim) => anim.updatePlaybackRate(rate));
  }, [rate]);

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onTogglePlay}
      aria-label={`${isPlaying ? "Pause" : "Play"} ${title}`}
      className="group relative grid size-[100px] shrink-0 cursor-pointer place-items-center rounded-full outline-none transition-transform duration-200 hover:scale-[1.03] active:scale-95 focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-default disabled:opacity-50 disabled:hover:scale-100 motion-reduce:transition-none"
    >
      <style href="wavecraft-mini-disc" precedence="default">
        {CSS}
      </style>

      {/* Opaque dark backing circle + right-side cast shadow so pill never ghosts behind ring */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-full bg-[#0a0c10] shadow-[6px_0_16px_rgba(0,0,0,0.45)]"
      />

      {/* Circular Edge Progress Ring */}
      <svg
        viewBox="0 0 100 100"
        aria-hidden
        className="pointer-events-none absolute inset-0 size-full -rotate-90"
      >
        <circle
          cx="50"
          cy="50"
          r={RADIUS}
          fill="none"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth="2.5"
        />
        <circle
          cx="50"
          cy="50"
          r={RADIUS}
          fill="none"
          stroke={accent}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={dashOffset}
          className="wc-mini-arc"
          style={{
            filter: isPlaying ? `drop-shadow(0 0 6px ${accent}80)` : undefined,
          }}
        />
      </svg>

      {/* Dark Bezel Ring */}
      <span
        aria-hidden
        className="grid size-[90px] place-items-center rounded-full border border-white/10 shadow-[0_8px_20px_rgba(0,0,0,0.65)]"
        style={{ backgroundColor: "rgba(10, 12, 16, 0.92)" }}
      >
        {/* Inner Spinning Cover Disc (86px x 86px) */}
        <span
          ref={spinRef}
          className="wc-mini-spin relative grid size-[86px] place-items-center overflow-hidden rounded-full"
          style={{
            animationPlayState: isPlaying ? "running" : "paused",
            background: `radial-gradient(120% 90% at 20% 10%, ${accent}55, transparent 60%), linear-gradient(150deg, ${deep}, #090b10 80%)`,
          }}
        >
          {showCover && coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              draggable={false}
              onError={() => setFailedUrl(coverUrl)}
              className="size-full rounded-full object-cover"
            />
          ) : (
            <span className="font-mono text-xl font-bold tracking-tight text-white/90 uppercase select-none">
              {initials.slice(0, 2)}
            </span>
          )}

          {/* Subtle radial groove & sheen overlay */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-full"
            style={{
              background:
                "repeating-radial-gradient(circle, transparent 0 5px, rgba(255,255,255,0.035) 5px 6px), conic-gradient(from 25deg, transparent 0deg, rgba(255,255,255,0.12) 35deg, transparent 75deg, transparent 190deg, rgba(255,255,255,0.08) 220deg, transparent 255deg)",
            }}
          />
        </span>
      </span>

      {/* Centered 8px Spindle Pinhole (stays stationary above spin) */}
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-1/2 size-2 -translate-1/2 rounded-full border border-white/[0.22] bg-[#07090d] shadow-inner"
      />
    </button>
  );
}
