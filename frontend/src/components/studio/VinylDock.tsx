import { useId, useLayoutEffect, useRef, useState } from "react";

export type VinylMood = "original" | "slowed" | "lofi" | "energy" | "spatial" | "custom";

export interface VinylDockProps {
  title: string;
  initials: string;
  coverUrl: string | null;
  mood: VinylMood;
  modeLabel: string; // e.g. "Original", "Lo-Fi 0.91x", "Slowed + Reverb"
  isPlaying: boolean;
  tempoRatio: number; // e.g. 1.0, 0.85, 1.25
  onTogglePlay: () => void;
}

/** accent: label + glow. deep: shadow side of the label and fallback gradient. */
const MOODS: Record<VinylMood, { accent: string; deep: string }> = {
  original: { accent: "#10b981", deep: "#064e3b" }, // emerald
  slowed: { accent: "#6366f1", deep: "#312e81" }, // indigo
  lofi: { accent: "#f59e0b", deep: "#78350f" }, // amber
  energy: { accent: "#f43f5e", deep: "#881337" }, // rose
  spatial: { accent: "#06b6d4", deep: "#164e63" }, // cyan
  custom: { accent: "#8b5cf6", deep: "#4c1d95" }, // violet
};

/** Seconds per revolution at 1.0x. */
const BASE_SPIN_SECONDS = 6;

// React 19 hoists this into <head> and de-duplicates it by `href`.
const CSS = `
@keyframes vd-spin { to { transform: rotate(360deg); } }
@keyframes vd-fade { from { opacity: 0; } to { opacity: 1; } }
.vd-spin { animation: vd-spin ${BASE_SPIN_SECONDS}s linear infinite; will-change: transform; }
.vd-fade { animation: vd-fade 600ms ease-out both; }
@media (prefers-reduced-motion: reduce) {
  .vd-spin { animation: none; }
  .vd-fade { animation-duration: 1ms; }
}
`;

const NOISE = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;

interface ArtLayer {
  id: number;
  key: string;
  coverUrl: string | null;
  mood: VinylMood;
  initials: string;
}

export default function VinylDock({
  title,
  initials,
  coverUrl,
  mood,
  modeLabel,
  isPlaying,
  tempoRatio,
  onTogglePlay,
}: VinylDockProps) {
  const { accent, deep } = MOODS[mood];

  // Artwork layers: each change stacks a new layer that fades in over the old one.
  const artKey = JSON.stringify([coverUrl, mood, initials]);
  const [layers, setLayers] = useState<ArtLayer[]>(() => [
    { id: 0, key: artKey, coverUrl, mood, initials },
  ]);
  const newest = layers[layers.length - 1];
  if (newest.key !== artKey) {
    // Adjusting state during render avoids a one-frame flash of stale artwork.
    setLayers([...layers.slice(-2), { id: newest.id + 1, key: artKey, coverUrl, mood, initials }]);
  }
  const dropLayersBelow = (id: number) =>
    setLayers((current) => current.filter((layer) => layer.id >= id));

  // Changing `animation-duration` mid-spin would make the disc jump to a new angle.
  // Changing the playback rate keeps the angle: one turn takes 6 / rate seconds.
  const spinRef = useRef<HTMLSpanElement>(null);
  const rate = Number.isFinite(tempoRatio) ? Math.max(0.5, tempoRatio) : 1;
  useLayoutEffect(() => {
    spinRef.current?.getAnimations?.().forEach((animation) => animation.updatePlaybackRate(rate));
  }, [rate]);

  return (
    <div className="relative w-full shrink-0 px-3 pt-3 pb-4">
      <style href="wavecraft-vinyl-dock" precedence="default">
        {CSS}
      </style>

      <button
        type="button"
        onClick={onTogglePlay}
        aria-label={`${isPlaying ? "Pause" : "Play"} ${title}`}
        className="group relative block size-42 cursor-pointer rounded-xl outline-none"
      >
        {/* Ambient mood glow */}
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-2 rounded-full blur-2xl transition-[background-color,opacity] duration-700 ${
            isPlaying ? "opacity-40" : "opacity-20"
          }`}
          style={{ backgroundColor: accent }}
        />

        {/* Disc: outer element slides, inner element spins, lighting stays still */}
        <span
          aria-hidden
          className={`absolute top-1.5 left-1.5 block size-39 rounded-full shadow-[4px_6px_18px_rgba(0,0,0,0.6)] transition-[translate] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
            isPlaying ? "translate-x-19.5" : "translate-x-16"
          }`}
        >
          <span
            ref={spinRef}
            className="vd-spin absolute inset-0 block rounded-full"
            style={{ animationPlayState: isPlaying ? "running" : "paused" }}
          >
            <VinylFace
              accent={accent}
              deep={deep}
              initials={initials}
              coverUrl={coverUrl}
            />
          </span>

          {/* Specular sheen */}
          <span
            className="pointer-events-none absolute inset-0 rounded-full"
            style={{
              background:
                "conic-gradient(from 20deg, transparent 0deg, rgba(255,255,255,0.13) 32deg, transparent 70deg, transparent 180deg, rgba(255,255,255,0.09) 214deg, transparent 250deg, transparent 360deg)",
              maskImage: "radial-gradient(circle, transparent 38%, black 41%)",
            }}
          />

          {/* Spindle hole */}
          <span className="absolute top-1/2 left-1/2 size-2.5 -translate-1/2 rounded-full bg-[#07070a] shadow-[inset_0_1px_2px_rgba(0,0,0,0.9),0_0_0_1.5px_rgba(255,255,255,0.35)]" />
        </span>

        {/* Sleeve */}
        <span className="relative z-10 block size-42 overflow-hidden rounded-xl bg-[#0c0c11] shadow-[0_12px_28px_-8px_rgba(0,0,0,0.8),6px_0_14px_-6px_rgba(0,0,0,0.7)]">
          {layers.map((layer, index) => (
            <Artwork
              key={layer.id}
              layer={layer}
              isBase={index === 0}
              onFadedIn={() => dropLayersBelow(layer.id)}
            />
          ))}

          {/* Mode chip (hidden during Original playback) */}
          {mood !== "original" && (
            <span className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-full border border-white/10 bg-black/55 px-2 py-0.5 text-[10px] font-medium tracking-wide text-white/85 backdrop-blur-md">
              <span
                className="size-1.5 shrink-0 rounded-full transition-colors duration-700"
                style={{ backgroundColor: accent }}
              />
              <span className="truncate">{modeLabel}</span>
            </span>
          )}

          {/* Glass Play/Pause overlay */}
          <span className="absolute inset-0 grid place-items-center bg-black/25 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
            <span className="grid size-12 place-items-center rounded-full border border-white/20 bg-white/10 text-white shadow-lg backdrop-blur-md transition-transform duration-200 group-active:scale-90">
              <svg viewBox="0 0 24 24" fill="currentColor" className="size-5" aria-hidden>
                {isPlaying ? (
                  <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
                ) : (
                  <path d="M8 5.5v13a.6.6 0 0 0 .92.5l10.2-6.5a.6.6 0 0 0 0-1L8.92 5a.6.6 0 0 0-.92.5Z" />
                )}
              </svg>
            </span>
          </span>

          {/* Crisp edge + focus ring */}
          <span className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-white/12 ring-inset group-focus-visible:ring-2 group-focus-visible:ring-white/70" />
        </span>
      </button>
    </div>
  );
}

/** One sleeve face: mood-gradient fallback, with the cover image on top if it loads. */
function Artwork({
  layer,
  isBase,
  onFadedIn,
}: {
  layer: ArtLayer;
  isBase: boolean;
  onFadedIn: () => void;
}) {
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const { accent, deep } = MOODS[layer.mood];
  const hasImage = Boolean(layer.coverUrl) && status !== "error";
  // An incoming layer waits for its image, so the old art never flashes to the fallback.
  const ready = !hasImage || status === "loaded";
  const visibility = isBase ? "" : ready ? "vd-fade" : "opacity-0";

  return (
    <span
      className={`absolute inset-0 block ${visibility}`}
      onAnimationEnd={onFadedIn}
      aria-hidden
    >
      <span
        className="absolute inset-0 grid place-items-center"
        style={{
          background: `radial-gradient(120% 90% at 15% 0%, ${accent}66, transparent 60%), linear-gradient(150deg, ${deep}, #0b0b10 75%)`,
        }}
      >
        {/* Studio texture: film grain + faint sound-wave rings */}
        <span className="absolute inset-0 opacity-[0.14] mix-blend-overlay" style={{ backgroundImage: NOISE }} />
        <span
          className="absolute inset-0 opacity-60"
          style={{
            background:
              "repeating-radial-gradient(circle at 100% 100%, transparent 0 11px, rgba(255,255,255,0.05) 11px 12px)",
          }}
        />
        <span className="relative text-5xl font-semibold tracking-tight text-white/90 uppercase drop-shadow-lg">
          {layer.initials.slice(0, 2)}
        </span>
      </span>

      {layer.coverUrl && status !== "error" && (
        <img
          src={layer.coverUrl}
          alt=""
          draggable={false}
          // Covers images that finished loading before React attached `onLoad`.
          ref={(img) => {
            if (img?.complete && img.naturalWidth > 0 && status !== "loaded") {
              setStatus("loaded");
            }
          }}
          onLoad={() => setStatus("loaded")}
          onError={() => setStatus("error")}
          className={`absolute inset-0 size-full object-cover transition-opacity duration-300 ${
            status === "loaded" ? "opacity-100" : "opacity-0"
          }`}
        />
      )}
    </span>
  );
}

/** The rotating face of the record: grooves and mood-colored center label. */
function VinylFace({
  accent,
  deep,
  initials,
  coverUrl,
}: {
  accent: string;
  deep: string;
  initials: string;
  coverUrl: string | null;
}) {
  const id = useId();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showCover = Boolean(coverUrl) && failedUrl !== coverUrl;
  const colorFade = { transition: "fill 700ms, stop-color 700ms, stroke 700ms" };

  return (
    <svg viewBox="0 0 156 156" className="block size-full">
      <defs>
        <radialGradient id={`${id}-body`}>
          <stop offset="35%" stopColor="#09090c" />
          <stop offset="80%" stopColor="#17171d" />
          <stop offset="100%" stopColor="#0b0b0e" />
        </radialGradient>
        <linearGradient id={`${id}-label`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" style={{ stopColor: accent, ...colorFade }} />
          <stop offset="100%" style={{ stopColor: deep, ...colorFade }} />
        </linearGradient>
        <clipPath id={`${id}-label-clip`}>
          <circle cx="78" cy="78" r="27" />
        </clipPath>
      </defs>

      <circle cx="78" cy="78" r="78" fill={`url(#${id}-body)`} />
      <circle cx="78" cy="78" r="77.4" fill="none" stroke="#fff" strokeOpacity="0.14" />

      {/* Fine grooves */}
      {Array.from({ length: 17 }, (_, i) => (
        <circle
          key={i}
          cx="78"
          cy="78"
          r={35 + i * 2.4}
          fill="none"
          stroke="#fff"
          strokeWidth="0.5"
          strokeOpacity={i % 6 === 5 ? 0.16 : 0.055}
        />
      ))}

      {/* Uneven glints make the rotation visible */}
      <g fill="none" stroke="#fff" strokeLinecap="round" strokeOpacity="0.2" strokeWidth="0.7">
        <path d="M 78 16 A 62 62 0 0 1 121.8 34.2" />
        <path d="M 78 128 A 50 50 0 0 1 42.6 113.4" />
      </g>

      {/* Center label fallback (mood gradient + monogram) */}
      <circle cx="78" cy="78" r="30" fill={`url(#${id}-label)`} />
      {!showCover && (
        <>
          <text
            x="78"
            y="61"
            textAnchor="middle"
            fill="#fff"
            fontSize="9"
            fontWeight="700"
            letterSpacing="1"
          >
            {initials.slice(0, 2).toUpperCase()}
          </text>
          <rect x="68" y="96" width="20" height="2" rx="1" fill="#fff" fillOpacity="0.55" />
          <rect x="72" y="100.5" width="12" height="1.5" rx="0.75" fill="#fff" fillOpacity="0.3" />
        </>
      )}

      {/* Real cover art cropped into rotating center label */}
      {showCover && coverUrl && (
        <image
          href={coverUrl}
          x="51"
          y="51"
          width="54"
          height="54"
          preserveAspectRatio="xMidYMid slice"
          clipPath={`url(#${id}-label-clip)`}
          onError={() => setFailedUrl(coverUrl)}
        />
      )}

      {/* Crisp mood accent ring + subtle inner rim */}
      <circle
        cx="78"
        cy="78"
        r="28.75"
        fill="none"
        stroke={accent}
        strokeWidth="2.5"
        style={colorFade}
      />
      <circle cx="78" cy="78" r="26.5" fill="none" stroke="#fff" strokeOpacity="0.25" strokeWidth="0.6" />
    </svg>
  );
}
