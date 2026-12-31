import { useEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from "react";
import { FrostedGlassLayer } from "./FrostedGlassSurface";

/* ────────────────────────────────────────────────────────────────────────────
 * Types
 * ──────────────────────────────────────────────────────────────────────────── */

export type VinylMood = "original" | "slowed" | "lofi" | "energy" | "spatial" | "custom";
export type SpatialMode = "off" | "stereo_wide" | "4d" | "8d";
export type AmbienceName = "none" | "light_rain" | "vinyl_crackle" | "cafe_hum" | "night_ambience";
export type PreviewStatus = "idle" | "loading" | "ready";

export interface PresetItem {
  id: string;
  name: string;
  tagline: string;
  description: string;
  mood: VinylMood;
  accentColor?: string;
  imageUrl?: string;
  icon?: ReactNode;
  settings: Array<{ label: string; value: string }>;
}

export interface PresetsStudioProps {
  presets: PresetItem[];
  selectedPresetId: string;
  onSelectPreset: (id: string) => void;

  spatialMode: SpatialMode;
  onSpatialModeChange: (mode: SpatialMode) => void;
  ambienceName: AmbienceName;
  onAmbienceNameChange: (name: AmbienceName) => void;
  ambienceDb?: number;
  onAmbienceDbChange?: (db: number) => void;

  onFetchInfo: () => void;
  fetchingInfo?: boolean;
  onReanalyze: () => void;
  reanalyzing?: boolean;
  hasStructure?: boolean;
  onSeparate?: () => void;
  separating?: boolean;
  stemsCached: boolean;
  detectedBpm?: number;
  onBpmOverride: (bpm: number) => void;

  previewStatus: PreviewStatus;
  previewPlaying: boolean;
  previewCurrentSec: number;
  previewDurationSec: number;
  onPreview: () => void;
  onPreviewTogglePlay: () => void;
  onPreviewSeek: (sec: number) => void;

  onTweakInKnobs: () => void;
  onRenderFull: () => void;
  renderingFull?: boolean;
  chromeAccentColor?: string;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Constants
 * ──────────────────────────────────────────────────────────────────────────── */

const MOOD_COLOR: Record<VinylMood, string> = {
  original: "#10b981",
  slowed: "#6366f1",
  lofi: "#f59e0b",
  energy: "#f43f5e",
  spatial: "#06b6d4",
  custom: "#8b5cf6",
};

const SPATIAL_OPTIONS: ReadonlyArray<{ value: SpatialMode; label: string }> = [
  { value: "off", label: "Off" },
  { value: "stereo_wide", label: "Wide" },
  { value: "4d", label: "4D" },
  { value: "8d", label: "8D" },
];

const AMBIENCE_OPTIONS: ReadonlyArray<{ value: AmbienceName; label: string }> = [
  { value: "none", label: "None" },
  { value: "light_rain", label: "Light Rain" },
  { value: "vinyl_crackle", label: "Vinyl Crackle" },
  { value: "cafe_hum", label: "Cafe Hum" },
  { value: "night_ambience", label: "Night Ambience" },
];

const PAGE_SIZE = 8;
const COLUMNS = 4;
const BPM_MIN = 20;
const BPM_MAX = 400;

/* Keyframes, pseudo-elements and range inputs: the parts utilities cannot express. */
const STYLES = `
.ps-root { font-variant-numeric: tabular-nums; }

@keyframes ps-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }
@keyframes ps-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes ps-spin { to { transform: rotate(360deg); } }
@keyframes ps-shimmer { from { transform: translateX(-100%); } to { transform: translateX(350%); } }
@keyframes ps-eq { 0%, 100% { transform: scaleY(0.35); } 50% { transform: scaleY(1); } }

.ps-in { animation: ps-in 180ms ease-out both; }
.ps-fade { animation: ps-fade 180ms ease-out both; }
.ps-spin { animation: ps-spin 700ms linear infinite; }
.ps-shimmer { animation: ps-shimmer 1.25s ease-in-out infinite; }
.ps-eq { transform-origin: bottom; animation: ps-eq 900ms ease-in-out infinite; }

.ps-sheen { position: relative; overflow: hidden; }
.ps-sheen::after {
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(115deg, transparent 35%, rgba(255,255,255,0.32) 50%, transparent 65%);
  transform: translateX(-110%);
}
.ps-sheen:not(:disabled):hover::after { transform: translateX(110%); transition: transform 650ms ease; }

.ps-range { -webkit-appearance: none; appearance: none; background: transparent; height: 16px; cursor: pointer; }
.ps-range:disabled { cursor: default; }
.ps-range::-webkit-slider-runnable-track { height: 3px; border-radius: 3px; background: rgba(255,255,255,0.12); }
.ps-range::-moz-range-track { height: 3px; border-radius: 3px; background: rgba(255,255,255,0.12); }
.ps-range::-webkit-slider-thumb {
  -webkit-appearance: none; width: 10px; height: 10px; margin-top: -3.5px; border: 0; border-radius: 50%;
  background: #fff; transition: box-shadow 160ms ease;
}
.ps-range::-moz-range-thumb { width: 10px; height: 10px; border: 0; border-radius: 50%; background: #fff; }
.ps-range:not(:disabled):hover::-webkit-slider-thumb,
.ps-range:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 35%, transparent); }
.ps-range:not(:disabled):hover::-moz-range-thumb,
.ps-range:focus-visible::-moz-range-thumb { box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 35%, transparent); }

.ps-seek { -webkit-appearance: none; appearance: none; background: transparent; opacity: 0; cursor: pointer; }
.ps-seek::-webkit-slider-thumb { -webkit-appearance: none; width: 1px; height: 16px; }
.ps-seek::-moz-range-thumb { width: 1px; height: 16px; border: 0; }
.ps-seek:disabled { cursor: default; }

.ps-no-spinner { -moz-appearance: textfield; }
.ps-no-spinner::-webkit-inner-spin-button, .ps-no-spinner::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }

@media (prefers-reduced-motion: reduce) {
  .ps-root *, .ps-root *::before, .ps-root *::after { transition: none !important; }
  .ps-in, .ps-fade, .ps-shimmer, .ps-eq { animation: none !important; }
  .ps-shimmer, .ps-sheen::after { display: none; }
}
`;

const PANEL = "bg-transparent";
const FOCUS = "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]";
const FLAT_BUTTON = `inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-white/[0.07] bg-[#0f1117] text-zinc-200 transition duration-150 hover:border-white/[0.16] hover:brightness-125 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 ${FOCUS}`;

/* ────────────────────────────────────────────────────────────────────────────
 * Helpers
 * ──────────────────────────────────────────────────────────────────────────── */

type CssVars = CSSProperties & { "--accent"?: string };

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));
const tint = (color: string, percent: number): string =>
  `color-mix(in srgb, ${color} ${percent}%, transparent)`;

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="ps-spin inline-block size-3 shrink-0 rounded-full border-[1.5px] border-current border-r-transparent"
    />
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M2.5 6.2 5 8.7l4.5-5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Poster card
 * ──────────────────────────────────────────────────────────────────────────── */

interface PosterCardProps {
  preset: PresetItem;
  selected: boolean;
  onSelect: () => void;
  buttonRef: (node: HTMLButtonElement | null) => void;
}

function PosterCard({ preset, selected, onSelect, buttonRef }: PosterCardProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const color = preset.accentColor ?? MOOD_COLOR[preset.mood];
  const imageUrl = preset.imageUrl && preset.imageUrl !== failedUrl ? preset.imageUrl : null;

  return (
    <button
      ref={buttonRef}
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      style={{ "--accent": color } as CssVars}
      className={`group relative isolate block size-full overflow-hidden rounded-lg bg-[#0a0b0f] text-left transition duration-150 active:scale-[0.985] ${FOCUS}`}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 transition duration-300 ease-out group-hover:scale-[1.03] motion-reduce:group-hover:scale-100"
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt=""
            draggable={false}
            onError={() => setFailedUrl(imageUrl)}
            className="size-full object-cover"
          />
        ) : (
          <span
            className="block size-full"
            style={{
              background: [
                `radial-gradient(120% 80% at 80% 8%, ${tint(color, 30)}, transparent 62%)`,
                `linear-gradient(155deg, transparent 28%, ${tint(color, 11)} 48%, transparent 68%)`,
                "#0f1117",
              ].join(", "),
            }}
          />
        )}
      </span>

      <span
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-3/4 bg-gradient-to-t from-[#0a0b0f] via-[#0a0b0f]/80 to-transparent transition duration-300 group-hover:-translate-y-0.5 motion-reduce:group-hover:translate-y-0"
      />

      <span className="absolute inset-x-0 bottom-0 block px-3 pb-3">
        <span className="line-clamp-2 text-[15px] font-semibold leading-[1.18] tracking-[-0.015em] text-white">
          {preset.name}
        </span>
        <span className="mt-1 block truncate text-[11.5px] font-medium leading-tight tracking-[0.01em] text-zinc-400">
          {preset.tagline}
        </span>
      </span>

      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-lg border border-white/[0.07] transition-colors duration-200 group-hover:border-white/[0.16]"
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 rounded-lg border-[1.5px] border-[var(--accent)] transition-opacity duration-200 ${selected ? "opacity-100" : "opacity-0"}`}
        style={{ boxShadow: `inset 0 0 14px ${tint(color, 28)}` }}
      />
      <span
        aria-hidden="true"
        className={`absolute right-1.5 top-1.5 grid size-4 place-items-center rounded-full bg-[var(--accent)] text-[#050608] transition duration-200 ${selected ? "scale-100 opacity-100" : "scale-[0.7] opacity-0"}`}
      >
        <CheckIcon />
      </span>
    </button>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Segment 1: poster carousel
 * ──────────────────────────────────────────────────────────────────────────── */

interface CarouselProps {
  presets: PresetItem[];
  activeId: string | undefined;
  onSelectPreset: (id: string) => void;
}

function PosterCarousel({ presets, activeId, onSelectPreset }: CarouselProps) {
  const activeIndex = Math.max(0, presets.findIndex((p) => p.id === activeId));
  const pageCount = Math.max(1, Math.ceil(presets.length / PAGE_SIZE));

  const [page, setPage] = useState(() => Math.floor(activeIndex / PAGE_SIZE));
  const [syncedId, setSyncedId] = useState(activeId);
  const [mounted, setMounted] = useState(false);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingFocus = useRef<number | null>(null);
  const lastWheelAt = useRef(0);
  const lastWheelEventAt = useRef(0);
  const wheelAcc = useRef(0);
  const carouselRef = useRef<HTMLElement | null>(null);
  const pageStateRef = useRef({ currentPage: 0, pageCount: 1 });

  // Follow selection changes made by the parent (adjusting state during render).
  if (activeId !== syncedId) {
    setSyncedId(activeId);
    setPage(Math.floor(activeIndex / PAGE_SIZE));
  }
  const currentPage = clamp(page, 0, pageCount - 1);
  pageStateRef.current = { currentPage, pageCount };

  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  // Runs after the target page has lost `inert`, so the card can take focus.
  useEffect(() => {
    if (pendingFocus.current === null) return;
    cardRefs.current[pendingFocus.current]?.focus({ preventScroll: true });
    pendingFocus.current = null;
  }, [currentPage]);

  const goTo = (next: number) => setPage(clamp(next, 0, pageCount - 1));

  useEffect(() => {
    const el = carouselRef.current;
    if (!el) return;
    const onWheel = (event: globalThis.WheelEvent) => {
      const { currentPage: cur, pageCount: total } = pageStateRef.current;
      if (total <= 1) return;

      const raw = Math.abs(event.deltaX) >= Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (raw === 0) return;

      event.preventDefault();

      const now = performance.now();
      if (now - lastWheelAt.current < 320) {
        wheelAcc.current = 0;
        return;
      }

      if (now - lastWheelEventAt.current > 180) {
        wheelAcc.current = 0;
      }
      lastWheelEventAt.current = now;
      wheelAcc.current += raw;

      if (Math.abs(wheelAcc.current) < 8) return;

      const dir = wheelAcc.current > 0 ? 1 : -1;
      wheelAcc.current = 0;
      lastWheelAt.current = now;

      const next = clamp(cur + dir, 0, total - 1);
      if (next !== cur) setPage(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next = clamp(currentPage + (event.key === "ArrowRight" ? 1 : -1), 0, pageCount - 1);
    if (next === currentPage) return;
    const focused = cardRefs.current.findIndex((node) => node !== null && node === document.activeElement);
    if (focused >= 0) {
      pendingFocus.current = Math.min(next * PAGE_SIZE + (focused % PAGE_SIZE), presets.length - 1);
    }
    goTo(next);
  };

  const navArrow =
    `absolute top-1/2 z-10 grid size-8 -translate-y-1/2 place-items-center rounded-full border border-white/[0.12] bg-[#050608]/95 text-white shadow-lg transition duration-150 hover:scale-105 hover:border-white/[0.28] hover:bg-black active:scale-95 disabled:pointer-events-none disabled:opacity-0 ${FOCUS}`;

  return (
    <section
      ref={carouselRef}
      aria-label="Presets"
      aria-roledescription="carousel"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className={`${PANEL} ${FOCUS} overscroll-x-contain flex min-h-0 flex-1 flex-col p-3`}
    >
      {presets.length === 0 ? (
        <p className="m-auto text-xs text-[#6b7280]">No presets available</p>
      ) : (
        <>
          <div className="relative min-h-0 flex-1 overflow-clip">
            <div
              className="flex h-full transition-transform duration-[320ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ transform: `translateX(-${currentPage * 100}%)` }}
            >
              {Array.from({ length: pageCount }, (_, pageIndex) => {
                const visible = pageIndex === currentPage;
                const start = pageIndex * PAGE_SIZE;
                return (
                  <div
                    key={pageIndex}
                    inert={!visible}
                    className={`grid h-full w-full shrink-0 grid-cols-4 grid-rows-2 gap-2.5 transition-opacity duration-300 ${visible ? "opacity-100" : "opacity-0"}`}
                  >
                    {presets.slice(start, start + PAGE_SIZE).map((preset, slot) => {
                      const shown = visible && mounted;
                      const delay = shown ? (slot % COLUMNS) * 25 + Math.floor(slot / COLUMNS) * 30 : 0;
                      return (
                        <div
                          key={preset.id}
                          className={`min-h-0 min-w-0 transition duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${shown ? "translate-y-0 opacity-100" : "translate-y-1.5 opacity-0"}`}
                          style={{ transitionDelay: `${delay}ms` }}
                        >
                          <PosterCard
                            preset={preset}
                            selected={preset.id === activeId}
                            onSelect={() => onSelectPreset(preset.id)}
                            buttonRef={(node) => {
                              cardRefs.current[start + slot] = node;
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            {pageCount > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Previous page"
                  className={`${navArrow} left-2`}
                  disabled={currentPage === 0}
                  onClick={() => goTo(currentPage - 1)}
                >
                  <svg viewBox="0 0 24 24" className="size-4 -translate-x-px" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M14.5 6.5 9 12l5.5 5.5" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="Next page"
                  className={`${navArrow} right-2`}
                  disabled={currentPage >= pageCount - 1}
                  onClick={() => goTo(currentPage + 1)}
                >
                  <svg viewBox="0 0 24 24" className="size-4 translate-x-px" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M9.5 6.5 15 12l-5.5 5.5" />
                  </svg>
                </button>
              </>
            )}
          </div>

          {pageCount > 1 && (
            <div role="tablist" aria-label="Preset pages" className="mt-2.5 flex shrink-0 items-center justify-center gap-1.5">
              {Array.from({ length: pageCount }, (_, i) => {
                const active = i === currentPage;
                return (
                  <button
                    key={i}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={`Page ${i + 1} of ${pageCount}`}
                    onClick={() => goTo(i)}
                    className={`h-1.5 rounded-full transition-all duration-200 ${FOCUS} ${
                      active ? "w-4 bg-[var(--accent)]" : "w-1.5 bg-white/25 hover:bg-white/45"
                    }`}
                  />
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Segment 2: utility strip
 * ──────────────────────────────────────────────────────────────────────────── */

type UtilityStripProps = Pick<
  PresetsStudioProps,
  | "spatialMode"
  | "onSpatialModeChange"
  | "ambienceName"
  | "onAmbienceNameChange"
  | "onFetchInfo"
  | "fetchingInfo"
  | "onReanalyze"
  | "reanalyzing"
  | "hasStructure"
  | "onSeparate"
  | "separating"
  | "stemsCached"
  | "detectedBpm"
  | "onBpmOverride"
  | "chromeAccentColor"
>;

function UtilityStrip({
  spatialMode,
  onSpatialModeChange,
  ambienceName,
  onAmbienceNameChange,
  onFetchInfo,
  fetchingInfo = false,
  onReanalyze,
  reanalyzing = false,
  hasStructure = false,
  onSeparate,
  separating = false,
  stemsCached,
  detectedBpm,
  onBpmOverride,
  chromeAccentColor = "#10b981",
}: UtilityStripProps) {
  const [bpmDraft, setBpmDraft] = useState("");
  const draftValue = Number(bpmDraft);
  const draftValid = bpmDraft.trim() !== "" && draftValue >= BPM_MIN && draftValue <= BPM_MAX;

  const ambienceIndex = Math.max(0, AMBIENCE_OPTIONS.findIndex((o) => o.value === ambienceName));
  const stepAmbience = (delta: number) => {
    const length = AMBIENCE_OPTIONS.length;
    onAmbienceNameChange(AMBIENCE_OPTIONS[(ambienceIndex + delta + length) % length].value);
  };

  const submitBpm = () => {
    if (!draftValid) return;
    onBpmOverride(draftValue);
    setBpmDraft("");
  };

  const scaledBpm = (factor: number): number | null => {
    if (detectedBpm === undefined) return null;
    const value = Math.round(detectedBpm * factor * 10) / 10;
    return value >= BPM_MIN && value <= BPM_MAX ? value : null;
  };
  const half = scaledBpm(0.5);
  const double = scaledBpm(2);

  const label = "shrink-0 text-[12.5px] font-semibold tracking-wide text-[var(--accent)]";
  const glassBtn =
    `relative inline-flex h-8 w-full items-center justify-center gap-1.5 overflow-hidden whitespace-nowrap rounded-lg px-3 text-[11.5px] font-medium text-zinc-100 transition duration-150 hover:brightness-115 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 ${FOCUS}`;
  const smallBtn = `${FLAT_BUTTON} h-7 px-2.5 text-[11px]`;
  const arrow = `grid h-full w-6 shrink-0 place-items-center pb-0.5 leading-none text-[#9ca3af] transition duration-100 hover:text-white ${FOCUS}`;

  return (
    <section aria-label="Mix overrides and track tools" className={`${PANEL} flex shrink-0 flex-col gap-2.5 px-3.5 py-3`}>
      <div className="grid grid-cols-3 gap-2">
        <button type="button" className={glassBtn} disabled={fetchingInfo} aria-busy={fetchingInfo} onClick={onFetchInfo}>
          <FrostedGlassLayer accentColor={chromeAccentColor} radiusClass="rounded-lg" />
          <span className="relative z-10 inline-flex items-center gap-1.5">
            {fetchingInfo && <Spinner />}
            Fetch Info
          </span>
        </button>
        <button
          type="button"
          className={glassBtn}
          disabled={!stemsCached || reanalyzing}
          aria-busy={reanalyzing}
          title={!stemsCached ? "Separate stems first" : undefined}
          onClick={onReanalyze}
        >
          <FrostedGlassLayer accentColor={chromeAccentColor} radiusClass="rounded-lg" />
          <span className="relative z-10 inline-flex items-center gap-1.5">
            {reanalyzing && <Spinner />}
            {reanalyzing
              ? "Analyzing…"
              : hasStructure
                ? "Re-analyze Structure"
                : "Analyze Structure"}
          </span>
        </button>
        {stemsCached ? (
          <div className="relative flex h-8 min-w-0 items-center justify-center overflow-hidden rounded-lg px-2.5 text-[11.5px] font-medium text-zinc-100">
            <FrostedGlassLayer
              accentColor={chromeAccentColor}
              radiusClass="rounded-lg"
              borderClass="border border-white/[0.14]"
            />
            <span className="relative z-10 truncate">Stems Cached ✓</span>
          </div>
        ) : (
          <button
            type="button"
            className={`${glassBtn} hover:text-white`}
            disabled={separating || !onSeparate}
            aria-busy={separating}
            onClick={onSeparate}
          >
            <FrostedGlassLayer
              accentColor={chromeAccentColor}
              radiusClass="rounded-lg"
              borderClass="border border-white/[0.16]"
            />
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {separating && <Spinner />}
              {separating ? "Separating…" : "Separate Stems"}
            </span>
          </button>
        )}
      </div>

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex shrink-0 items-center gap-2">
          <span className={label}>Spatial</span>
          <div role="group" aria-label="Spatial mode" className="flex h-7 shrink-0 items-center rounded-md border border-white/[0.07] bg-[#0f1117] p-0.5">
            {SPATIAL_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={spatialMode === option.value}
                onClick={() => onSpatialModeChange(option.value)}
                className={`h-6 rounded-[4px] px-2 text-[11px] transition-colors duration-[180ms] ${FOCUS} ${
                  spatialMode === option.value ? "bg-white/[0.12] text-white" : "text-[#6b7280] hover:text-zinc-200"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-white/[0.08]" />

        <div className="flex shrink-0 items-center gap-2">
          <span className={label}>Ambience</span>
          <div className="flex h-7 shrink-0 items-center rounded-md border border-white/[0.07] bg-[#0f1117]">
            <button type="button" aria-label="Previous ambience" className={`${arrow} active:-translate-x-px`} onClick={() => stepAmbience(-1)}>
              ‹
            </button>
            <span aria-live="polite" className="w-[92px] text-center text-[11px] text-white">
              <span key={ambienceName} className="ps-fade block truncate">
                {AMBIENCE_OPTIONS[ambienceIndex].label}
              </span>
            </span>
            <button type="button" aria-label="Next ambience" className={`${arrow} active:translate-x-px`} onClick={() => stepAmbience(1)}>
              ›
            </button>
          </div>
        </div>

        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-white/[0.08]" />

        <div className="flex shrink-0 items-center gap-1.5">
          <span className={label}>BPM</span>
          <button type="button" aria-label="Halve BPM" className={`${smallBtn} !px-2`} disabled={half === null} onClick={() => half !== null && onBpmOverride(half)}>
            ½×
          </button>
          <button type="button" aria-label="Double BPM" className={`${smallBtn} !px-2`} disabled={double === null} onClick={() => double !== null && onBpmOverride(double)}>
            2×
          </button>
          <input
            type="number"
            inputMode="decimal"
            aria-label="BPM Override"
            min={BPM_MIN}
            max={BPM_MAX}
            value={bpmDraft}
            placeholder={detectedBpm === undefined ? "—" : String(Math.round(detectedBpm * 10) / 10)}
            onChange={(e) => setBpmDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitBpm();
            }}
            className={`ps-no-spinner h-7 w-13 rounded-md border border-white/[0.07] bg-[#0f1117] text-center text-[11px] text-white placeholder:text-[#6b7280] ${FOCUS}`}
          />
          <button type="button" className={smallBtn} disabled={!draftValid} onClick={submitBpm}>
            Set
          </button>
        </div>
      </div>
    </section>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Inline preview player
 * ──────────────────────────────────────────────────────────────────────────── */

type PlayerProps = Pick<
  PresetsStudioProps,
  "previewStatus" | "previewPlaying" | "previewCurrentSec" | "previewDurationSec" | "onPreviewTogglePlay" | "onPreviewSeek"
>;

function PreviewPlayer({
  previewStatus,
  previewPlaying,
  previewCurrentSec,
  previewDurationSec,
  onPreviewTogglePlay,
  onPreviewSeek,
}: PlayerProps) {
  const [hover, setHover] = useState<number | null>(null);
  const ready = previewStatus === "ready";
  const loading = previewStatus === "loading";
  const playing = ready && previewPlaying;

  const duration = previewDurationSec > 0 ? previewDurationSec : 30;
  const current = ready ? clamp(previewCurrentSec, 0, duration) : 0;
  const percent = (current / duration) * 100;

  const trackHover = (event: PointerEvent<HTMLInputElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setHover(clamp((event.clientX - box.left) / box.width, 0, 1) * 100);
  };

  const handleKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    const delta =
      event.key === "ArrowRight" || event.key === "ArrowUp" ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1
      : 0;
    if (delta === 0) return;
    event.preventDefault();
    onPreviewSeek(clamp(current + delta, 0, duration));
  };

  const status = loading ? "Generating preview…" : ready ? (playing ? "Playing" : current > 0 ? "Paused" : "Preview ready") : "Generate preview to listen";

  return (
    <div className="mb-3 shrink-0">
      <p aria-live="polite" className="mb-1.5 text-[11px] text-[#6b7280]">{status}</p>
      <div className={`flex items-center gap-2.5 transition-opacity duration-200 ${previewStatus === "idle" ? "opacity-40" : "opacity-100"}`}>
        <button
          type="button"
          aria-label={playing ? "Pause preview" : "Play preview"}
          aria-busy={loading}
          disabled={!ready}
          onClick={onPreviewTogglePlay}
          className={`grid size-8 shrink-0 place-items-center rounded-full border border-white/[0.1] bg-[#0f1117] text-white transition duration-150 hover:border-[var(--accent)] active:scale-95 disabled:pointer-events-none ${FOCUS}`}
        >
          {loading ? (
            <Spinner />
          ) : (
            <svg viewBox="0 0 12 12" className="size-3 text-[var(--accent)]" fill="currentColor" aria-hidden="true">
              {playing ? <path d="M3 2h2.2v8H3zM6.8 2H9v8H6.8z" /> : <path d="M3.5 2 10 6l-6.5 4z" />}
            </svg>
          )}
        </button>

        <div className="min-w-0 flex-1">
          <div className="group relative flex h-4 items-center">
            <div className={`relative h-1 w-full overflow-hidden rounded-full bg-white/[0.1] transition-[height] duration-150 ${ready ? "group-hover:h-1.5" : ""}`}>
              <div className="h-full bg-[var(--accent)]" style={{ width: `${percent}%` }} />
              {loading && (
                <div
                  className="ps-shimmer absolute inset-y-0 left-0 w-2/5"
                  style={{ background: "linear-gradient(90deg, transparent, var(--accent), transparent)" }}
                />
              )}
            </div>
            {ready && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 -ml-[5px] -mt-[5px] size-2.5 rounded-full bg-white opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100"
                style={{ left: `${hover ?? percent}%` }}
              />
            )}
            <input
              type="range"
              aria-label="Seek preview"
              aria-valuetext={`${formatTime(current)} of ${formatTime(duration)}`}
              min={0}
              max={duration}
              step={0.1}
              value={current}
              disabled={!ready}
              onChange={(e) => onPreviewSeek(Number(e.target.value))}
              onKeyDown={handleKeys}
              onPointerMove={trackHover}
              onPointerLeave={() => setHover(null)}
              className="ps-seek absolute inset-0 m-0 h-full w-full"
            />
            <span aria-hidden="true" className="pointer-events-none absolute -inset-x-1 inset-y-0 rounded-sm group-has-[:focus-visible]:ring-1 group-has-[:focus-visible]:ring-[var(--accent)]" />
          </div>
          <div className="flex items-center justify-between text-[10.5px] text-[#9ca3af]">
            <span>{formatTime(current)}</span>
            {ready && (
              <span aria-hidden="true" className={`flex h-2.5 items-end gap-0.5 transition-opacity duration-200 ${playing ? "opacity-100" : "opacity-40"}`}>
                {[0, -300, -600].map((delay) => (
                  <span
                    key={delay}
                    className="ps-eq h-full w-0.5 bg-[var(--accent)]"
                    style={{ animationDelay: `${delay}ms`, animationPlayState: playing ? "running" : "paused" }}
                  />
                ))}
              </span>
            )}
            <span>{formatTime(duration)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Root
 * ──────────────────────────────────────────────────────────────────────────── */

export function PresetsStudio(props: PresetsStudioProps) {
  const {
    presets,
    selectedPresetId,
    onSelectPreset,
    previewStatus,
    onPreview,
    onTweakInKnobs,
    onRenderFull,
    renderingFull = false,
  } = props;

  const match = presets.find((p) => p.id === selectedPresetId);
  const selected: PresetItem | undefined = match ?? presets[0];
  const fallbackId = match ? undefined : presets[0]?.id;
  const accent = selected
    ? (selected.accentColor ?? MOOD_COLOR[selected.mood])
    : MOOD_COLOR.original;
  const previewLoading = previewStatus === "loading";

  // Keep the parent in step with what is on screen, so actions never target an empty id.
  useEffect(() => {
    if (fallbackId !== undefined) onSelectPreset(fallbackId);
  }, [fallbackId, onSelectPreset]);

  const action = `${FLAT_BUTTON} h-9 w-full text-[12.5px] font-medium`;

  return (
    <div className="ps-root flex h-full min-h-0 w-full flex-col font-sans text-white antialiased" style={{ "--accent": accent } as CssVars}>
      <style href="wavecraft-presets-studio" precedence="default">{STYLES}</style>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_268px] grid-rows-[minmax(0,1fr)_auto]">
        {/* Top-left: Preset poster carousel */}
        <div className="relative flex min-h-0 min-w-0 flex-col pb-3 pr-3">
          <PosterCarousel presets={presets} activeId={selected?.id} onSelectPreset={onSelectPreset} />
          {/* Vertical arm of the floating inverted-T (⊥), rising from the junction with a 24px top gap */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 right-0 top-6 w-px"
            style={{ backgroundColor: tint(accent, 28) }}
          />
        </div>

        {/* Top-right: Preset inspector + inline preview player */}
        <aside aria-label="Preset inspector" className="flex min-h-0 flex-col overflow-hidden pb-3 pl-3">
          <div key={selected?.id ?? "empty"} className="ps-in flex min-h-0 flex-1 flex-col">
            <div className="relative h-[184px] shrink-0 overflow-hidden rounded-lg bg-[#0f1117]">
              {selected?.imageUrl ? (
                <img
                  src={selected.imageUrl}
                  alt=""
                  draggable={false}
                  className="size-full object-cover object-top"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="block size-full"
                  style={{
                    background: [
                      `radial-gradient(120% 80% at 80% 10%, ${tint(accent, 34)}, transparent 65%)`,
                      `linear-gradient(155deg, transparent 28%, ${tint(accent, 14)} 48%, transparent 68%)`,
                      "#0f1117",
                    ].join(", "),
                  }}
                />
              )}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    "linear-gradient(to bottom, transparent 0%, transparent 56%, rgba(10,11,15,0.68) 82%, #0a0b0f 100%)",
                }}
              />
            </div>

            <div className="relative z-10 -mt-7 mt-auto flex min-h-0 flex-col px-1.5 pb-2 pt-0">
              <header className="mb-2.5 shrink-0">
                <h3 className="truncate text-[16px] font-bold leading-tight text-white">
                  {selected?.name ?? "No preset"}
                </h3>
                <p className="mt-1 text-[12px] leading-snug text-zinc-400">
                  {selected?.description ?? "Add a preset to see its settings here."}
                </p>
              </header>

              <dl className="max-h-full divide-y divide-white/[0.06] overflow-y-auto border-y border-white/[0.06] py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {selected?.settings.map((setting, index) => (
                  <div key={`${setting.label}-${index}`} className="flex items-baseline justify-between gap-3 py-1 text-[12px]">
                    <dt className="shrink-0 text-[#9ca3af]">{setting.label}</dt>
                    <dd className="min-w-0 text-right text-white">{setting.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>

          <div className="shrink-0 px-1.5 pt-1">
            <PreviewPlayer {...props} />
          </div>
        </aside>

        {/* Bottom-left: Utility strip (left horizontal arm of ⊥ meets junction on right) */}
        <div className="relative flex min-w-0 flex-col justify-center pr-3 pt-3">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-6 right-0 top-0 h-px"
            style={{ backgroundColor: tint(accent, 28) }}
          />
          <UtilityStrip {...props} />
        </div>

        {/* Bottom-right: Action buttons (right horizontal arm of ⊥ meets junction on left) */}
        <div className="relative flex flex-col justify-center gap-2 pl-3 pt-3">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-0 right-6 top-0 h-px"
            style={{ backgroundColor: tint(accent, 28) }}
          />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={`${action} !border-white/[0.14] !bg-transparent hover:!border-white/[0.28]`} disabled={!selected || previewLoading} aria-busy={previewLoading} onClick={onPreview}>
              {previewLoading && <Spinner />}
              Preview 30s
            </button>
            <button type="button" className={action} disabled={!selected} onClick={onTweakInKnobs}>
              Tweak in Knobs
            </button>
          </div>
          <button
            type="button"
            disabled={!selected || renderingFull}
            aria-busy={renderingFull}
            onClick={onRenderFull}
            className={`ps-sheen inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] text-[12.5px] font-semibold text-[#050608] transition duration-200 hover:brightness-110 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white`}
          >
            {renderingFull && <Spinner />}
            {renderingFull ? "Rendering…" : "Render Full"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
 * SAMPLE HARNESS (commented out, so no mock data reaches the bundle)
 * Copy into PresetsStudio.demo.tsx and remove the comment markers.
 * ════════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { PresetsStudio } from "./PresetsStudio";
import type { AmbienceName, PresetItem, PreviewStatus, SpatialMode, VinylMood } from "./PresetsStudio";

const SAMPLE: Array<[string, string, VinylMood]> = [
  ["Studio Original", "Clean · True", "original"],
  ["Slowed + Reverb", "Dreamy · Deep", "slowed"],
  ["Midnight Lofi", "Warm · Dusty", "lofi"],
  ["Festival Drive", "High Energy · Wide", "energy"],
  ["Orbit 8D", "Immersive · Motion", "spatial"],
  ["Velvet Night", "Soft · Slow", "slowed"],
  ["Tape Memory", "Vintage · Mellow", "lofi"],
  ["Bass Cathedral", "Heavy · Huge", "energy"],
  ["Glass Horizon", "Airy · Wide", "spatial"],
  ["Rainy Window", "Calm · Hazy", "lofi"],
  ["Nightcore Lift", "Fast · Bright", "energy"],
  ["Deep Current", "Sub · Slow", "slowed"],
  ["Vocal Halo", "Clear · Open", "original"],
  ["Halo 4D", "Circling · Lush", "spatial"],
  ["My Blend", "Custom · Saved", "custom"],
];

const presets: PresetItem[] = SAMPLE.map(([name, tagline, mood], i) => ({
  id: `preset-${i + 1}`,
  name,
  tagline,
  mood,
  description: `${name} reshapes the track. Character: ${tagline.toLowerCase().replace(" · ", ", ")}.`,
  icon: "♪",
  settings: [
    { label: "Tempo", value: mood === "slowed" ? "0.85×" : mood === "energy" ? "1.12×" : "1.00×" },
    { label: "Bass", value: "+4 dB" },
    { label: "Reverb", value: mood === "slowed" ? "42%" : "18%" },
    { label: "Spatial", value: mood === "spatial" ? "8D" : "Wide" },
    { label: "Ambience", value: mood === "lofi" ? "Vinyl Crackle" : "None" },
  ],
}));

export default function PresetsStudioDemo() {
  const [selectedPresetId, setSelectedPresetId] = useState("preset-1");
  const [spatialMode, setSpatialMode] = useState<SpatialMode>("off");
  const [ambienceName, setAmbienceName] = useState<AmbienceName>("none");
  const [ambienceDb, setAmbienceDb] = useState(-24);
  const [bpm, setBpm] = useState(124);
  const [previewStatus, setPreviewStatus] = useState<PreviewStatus>("idle");
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [sec, setSec] = useState(0);

  useEffect(() => {
    if (previewStatus !== "loading") return;
    const timer = window.setTimeout(() => setPreviewStatus("ready"), 1400);
    return () => window.clearTimeout(timer);
  }, [previewStatus]);

  useEffect(() => {
    if (!previewPlaying) return;
    const timer = window.setInterval(() => setSec((s) => (s >= 30 ? 0 : s + 0.1)), 100);
    return () => window.clearInterval(timer);
  }, [previewPlaying]);

  const resetPreview = () => {
    setPreviewStatus("idle");
    setPreviewPlaying(false);
    setSec(0);
  };

  return (
    <div className="h-[640px] w-[840px] bg-black">
      <PresetsStudio
        presets={presets}
        selectedPresetId={selectedPresetId}
        onSelectPreset={(id) => {
          setSelectedPresetId(id);
          resetPreview();
        }}
        spatialMode={spatialMode}
        onSpatialModeChange={setSpatialMode}
        ambienceName={ambienceName}
        onAmbienceNameChange={setAmbienceName}
        ambienceDb={ambienceDb}
        onAmbienceDbChange={setAmbienceDb}
        onFetchInfo={() => undefined}
        onReanalyze={() => undefined}
        stemsCached
        detectedBpm={bpm}
        onBpmOverride={setBpm}
        previewStatus={previewStatus}
        previewPlaying={previewPlaying}
        previewCurrentSec={sec}
        previewDurationSec={30}
        onPreview={() => {
          resetPreview();
          setPreviewStatus("loading");
        }}
        onPreviewTogglePlay={() => setPreviewPlaying((p) => !p)}
        onPreviewSeek={setSec}
        onTweakInKnobs={() => undefined}
        onRenderFull={() => undefined}
      />
    </div>
  );
}

 * ════════════════════════════════════════════════════════════════════════════ */
