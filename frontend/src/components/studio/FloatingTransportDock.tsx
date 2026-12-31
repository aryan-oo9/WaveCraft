import { Repeat, Repeat1 } from "lucide-react";
import type { ReactNode } from "react";
import { FrostedGlassLayer } from "./FrostedGlassSurface";

export type VinylMood = "original" | "slowed" | "lofi" | "energy" | "spatial" | "custom";
export type PlaybackSource = "original" | "remix";
export type LoopMode = "off" | "once" | "loop";

export interface FloatingTransportDockProps {
  /** Active mood, matching VinylDock, SectionProgressBar and LiquidVolumeBar. */
  mood: VinylMood;
  accentColor?: string;
  /** Whether audio is currently playing. */
  isPlaying: boolean;
  /** Whether a remix exists and can be toggled. */
  hasRemix: boolean;
  /** Active playback source. */
  source: PlaybackSource;
  title: string;
  /** e.g. "Artist • Album • Year". */
  subtitle: string;
  /** Formatted elapsed time, e.g. "1:40". */
  elapsedLabel: string;
  /** Formatted total duration, e.g. "3:32". */
  durationLabel: string;
  /** Whether the levitating vinyl card is visible. Default true. */
  showVinyl?: boolean;
  /** Slot for `<VinylDock />`. */
  vinylSlot?: ReactNode;
  /** Slot for `<MiniDiscProgress />` protruding on the left edge of the pill. */
  discSlot?: ReactNode;
  /** Slot for `<SectionProgressBar />`. */
  progressSlot: ReactNode;
  /** Slot for `<LiquidVolumeBar />`. */
  volumeSlot: ReactNode;
  /** Custom text renderer, e.g. `<MarqueeText />`. */
  renderText?: (text: string, className: string) => ReactNode;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onChangeSource: (source: PlaybackSource) => void;
  loopMode?: LoopMode;
  onCycleLoop?: () => void;
  /** Disables transport buttons when no track is loaded. */
  disabled?: boolean;
  /** Positioning mode: "fixed" (viewport) or "contained" (inside center column). */
  positioning?: "fixed" | "contained";
  /** Extra classes for the pill element. */
  className?: string;
}

const MOODS: Record<VinylMood, { accent: string; deep: string }> = {
  original: { accent: "#10b981", deep: "#064e3b" }, // emerald
  slowed: { accent: "#6366f1", deep: "#312e81" }, // indigo
  lofi: { accent: "#f59e0b", deep: "#78350f" }, // amber
  energy: { accent: "#f43f5e", deep: "#881337" }, // rose
  spatial: { accent: "#06b6d4", deep: "#164e63" }, // cyan
  custom: { accent: "#8b5cf6", deep: "#4c1d95" }, // violet
};

// React 19 hoists this into <head> and de-duplicates it by `href`.
const CSS = `
@keyframes wc-dock-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
@keyframes wc-dock-sheen { 0%, 100% { transform: translateX(-18%); } 50% { transform: translateX(18%); } }
.wc-dock-bob { animation: wc-dock-bob 4.5s ease-in-out infinite; }
.wc-dock-sheen { animation: wc-dock-sheen 16s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .wc-dock-bob, .wc-dock-sheen { animation: none; }
}
`;

const PRESS =
  "cursor-pointer outline-none transition active:scale-95 focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-default disabled:opacity-35 disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100";

export default function FloatingTransportDock({
  mood,
  accentColor,
  isPlaying,
  hasRemix,
  source,
  title,
  subtitle,
  elapsedLabel,
  durationLabel,
  showVinyl = true,
  vinylSlot,
  discSlot,
  progressSlot,
  volumeSlot,
  renderText,
  onPlayPause,
  onPrev,
  onNext,
  onChangeSource,
  loopMode = "off",
  onCycleLoop,
  disabled = false,
  positioning = "fixed",
  className = "",
}: FloatingTransportDockProps) {
  const accent = accentColor ?? MOODS[mood].accent;
  const { deep } = MOODS[mood];
  const playState = { animationPlayState: isPlaying ? "running" : "paused" } as const;
  const toggleDisabled = disabled || !hasRemix;
  const activeSource: PlaybackSource = hasRemix ? source : "original";
  const hasVinyl = Boolean(vinylSlot);

  const text = (value: string, classes: string) =>
    renderText ? (
      renderText(value, classes)
    ) : (
      <div className={`truncate ${classes}`} title={value}>
        {value}
      </div>
    );

  return (
    // Clicks pass through everywhere except the vinyl and the pill.
    <div
      className={
        positioning === "contained"
          ? "pointer-events-none absolute inset-x-0 bottom-4 z-40 pl-7 pr-4 max-[900px]:px-2"
          : "pointer-events-none fixed inset-x-0 bottom-4 z-40 px-4 max-[900px]:px-2"
      }
    >
      <style href="wavecraft-floating-dock" precedence="default">
        {CSS}
      </style>

      <div
        className={`mx-auto flex w-full flex-col items-start ${
          positioning === "contained" ? "max-w-none" : "max-w-[1180px]"
        }`}
      >
        {/* Row 1: levitating vinyl. Stays mounted when hidden, so the disc keeps its angle. */}
        {hasVinyl && (
          <div
            className={`relative mb-3 ml-2 w-fit transition-[opacity,translate,visibility] duration-300 motion-reduce:transition-none ${
              showVinyl ? "pointer-events-auto visible" : "invisible translate-y-4 opacity-0"
            }`}
          >
            {/* Floor shadow: a static layer, cheaper than filtering a spinning disc every frame */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-6 -bottom-1 h-4 rounded-[50%] bg-black/70 blur-lg"
            />
            <div className="wc-dock-bob relative" style={playState}>
              {vinylSlot}
            </div>
          </div>
        )}

        {/* Row 2: glass pill. No overflow or backdrop-filter here, so slot tooltips and discSlot stay intact. */}
        <div
          className={`pointer-events-auto relative z-10 w-full ${
            discSlot
              ? ""
              : "rounded-[28px] shadow-[0_18px_45px_rgba(0,0,0,0.6),0_4px_14px_rgba(0,0,0,0.4)]"
          } ${className}`}
        >
          {discSlot && (
            <div className="pointer-events-auto absolute bottom-0 left-0 z-20">
              {discSlot}
            </div>
          )}

          <div
            className={
              discSlot
                ? "relative ml-[50px] rounded-l-none rounded-r-[28px] shadow-[0_18px_45px_rgba(0,0,0,0.6),0_4px_14px_rgba(0,0,0,0.4)]"
                : "relative"
            }
          >
            {/* Glass surface, clipped on its own layer */}
            <FrostedGlassLayer
              accentColor={accent}
              radiusClass={discSlot ? "rounded-l-none rounded-r-[28px]" : "rounded-[28px]"}
              borderClass={
                discSlot
                  ? "border border-l-0 border-white/[0.14]"
                  : "border border-white/[0.14]"
              }
              sheenClassName="wc-dock-sheen"
              sheenStyle={playState}
            />

            {/* Glow along the top rim */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-16 -top-px h-px opacity-70 transition-[background-color,box-shadow] duration-600 [mask-image:linear-gradient(to_right,transparent,black,transparent)] motion-reduce:transition-none"
              style={{ backgroundColor: accent, boxShadow: `0 0 12px 1px ${accent}` }}
            />

            {/* Floor light cast by the vinyl */}
            {hasVinyl && (
              <div
                aria-hidden
                className={`pointer-events-none absolute -top-2 left-6 h-4 w-44 rounded-[50%] blur-md transition-[background-color,opacity] duration-600 motion-reduce:transition-none ${
                  showVinyl ? "opacity-35" : "opacity-0"
                }`}
                style={{ backgroundColor: accent }}
              />
            )}

            <div
              className={`relative flex items-center gap-4 py-2.5 pr-5 max-[900px]:gap-3 max-[900px]:pr-3.5 max-[640px]:flex-wrap max-[640px]:gap-y-1 ${
                discSlot ? "pl-[66px] max-[900px]:pl-[62px]" : "pl-5 max-[900px]:pl-3.5"
              }`}
            >
            {/* Left: track info */}
            <div className="flex max-w-[280px] min-w-0 flex-[0.9] flex-col justify-center gap-0.5 max-[900px]:max-w-[160px] max-[640px]:max-w-none">
              {text(title, "text-[14px] font-semibold text-white")}
              <div className="max-[900px]:hidden">{text(subtitle, "text-[12px] text-white/60")}</div>
            </div>

            {/* Center: transport + progress. Takes its own row on phones. */}
            <div className="flex min-w-0 flex-[1.6] flex-col gap-1 max-[640px]:order-first max-[640px]:basis-full">
              <div className="relative z-10 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                <div />
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={onPrev}
                    disabled={disabled}
                    aria-label="Previous track"
                    className={`grid size-8 place-items-center rounded-full text-white/75 enabled:hover:bg-white/10 enabled:hover:text-white ${PRESS}`}
                  >
                    <Icon d="M6 5h2.5v14H6zM19 5.8v12.4L9.5 12z" />
                  </button>

                  <button
                    type="button"
                    onClick={onPlayPause}
                    disabled={disabled}
                    aria-label={isPlaying ? "Pause" : "Play"}
                    className={`relative grid size-9 place-items-center rounded-full bg-white text-[#0b0e14] duration-600 enabled:hover:bg-white/90 ${PRESS}`}
                    style={{
                      boxShadow: isPlaying
                        ? `0 0 0 2px ${accent}, 0 0 18px 2px ${accent}8c`
                        : `0 0 0 1px ${deep}, 0 0 10px 0 ${accent}26`,
                    }}
                  >
                    <Icon
                      d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"
                      className={`absolute size-4 transition duration-200 motion-reduce:transition-none ${
                        isPlaying ? "scale-100 opacity-100" : "scale-50 opacity-0"
                      }`}
                    />
                    <Icon
                      d="M8.5 5.5v13l10.5-6.5z"
                      className={`absolute size-4 transition duration-200 motion-reduce:transition-none ${
                        isPlaying ? "scale-50 opacity-0" : "scale-100 opacity-100"
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={onNext}
                    disabled={disabled}
                    aria-label="Next track"
                    className={`grid size-8 place-items-center rounded-full text-white/75 enabled:hover:bg-white/10 enabled:hover:text-white ${PRESS}`}
                  >
                    <Icon d="M15.5 5H18v14h-2.5zM5 5.8 14.5 12 5 18.2z" />
                  </button>

                  {onCycleLoop && (
                    <button
                      type="button"
                      onClick={onCycleLoop}
                      disabled={disabled}
                      title={
                        loopMode === "once"
                          ? "Loop: Once (replays current track once)"
                          : loopMode === "loop"
                            ? "Loop: Continuous"
                            : "Loop: Off"
                      }
                      aria-label={
                        loopMode === "once"
                          ? "Loop once"
                          : loopMode === "loop"
                            ? "Loop continuous"
                            : "Loop off"
                      }
                      style={
                        loopMode === "once"
                          ? {
                              color: accent,
                              backgroundColor: `color-mix(in srgb, ${accent} 16%, transparent)`,
                            }
                          : loopMode === "loop"
                            ? {
                                color: accent,
                                backgroundColor: `color-mix(in srgb, ${accent} 18%, transparent)`,
                                boxShadow: `0 0 12px color-mix(in srgb, ${accent} 35%, transparent)`,
                              }
                            : undefined
                      }
                      className={`grid size-8 place-items-center rounded-full transition-colors ${
                        loopMode === "off"
                          ? "text-white/60 enabled:hover:bg-white/10 enabled:hover:text-white"
                          : ""
                      } ${PRESS}`}
                    >
                      {loopMode === "once" ? (
                        <Repeat1 className="size-4" />
                      ) : (
                        <Repeat className="size-4" />
                      )}
                    </button>
                  )}
                </div>

                {/* Original | Remix aligned right above total duration */}
                <div className="flex justify-end">
                  <div
                    role="group"
                    aria-label="Playback source"
                    className={`relative grid grid-cols-2 rounded-full border border-white/10 bg-black/30 p-0.5 ${
                      toggleDisabled ? "opacity-40" : ""
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-full transition-[translate,background-color,box-shadow] duration-600 motion-reduce:transition-none ${
                        activeSource === "remix" ? "translate-x-full" : "translate-x-0"
                      }`}
                      style={{ backgroundColor: accent, boxShadow: `0 0 12px 0 ${accent}80` }}
                    />
                    {(["original", "remix"] as const).map((option) => (
                      <button
                        key={option}
                        type="button"
                        onClick={() => option !== activeSource && onChangeSource(option)}
                        disabled={toggleDisabled}
                        aria-pressed={activeSource === option}
                        className={`relative cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] leading-4 font-semibold capitalize outline-none transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-default motion-reduce:transition-none ${
                          activeSource === option ? "text-[#05070a]" : "text-white/65 enabled:hover:text-white"
                        }`}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex w-full items-center gap-2 font-mono text-[11px] text-white/55 tabular-nums">
                <span>{elapsedLabel}</span>
                {/* Negative margin trims the progress bar's hit padding from the pill height */}
                <div className="-my-1.5 min-w-0 flex-1 font-sans">{progressSlot}</div>
                <span>{durationLabel}</span>
              </div>
            </div>

            {/* Right: volume. Never shrinks below the slot's own width. */}
            <div className="flex flex-[0.65] items-center justify-end">{volumeSlot}</div>
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Icon({ d, className = "size-4" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d={d} />
    </svg>
  );
}
