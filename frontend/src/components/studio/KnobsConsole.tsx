/**
 * KnobsConsole — WaveCraft's DSP hardware rack (Center Workbench › Knobs tab).
 *
 *   import { KnobsConsole, RotaryKnob, KNOBS_DEFAULTS } from "./KnobsConsole";
 *   import Demo from "./KnobsConsole"; // standalone preview
 *
 * Dependencies: React 19, Tailwind CSS, lucide-react.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  AudioLines,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  Gauge,
  Layers,
  LoaderCircle,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
  Waves,
} from "lucide-react";

/* ────────────────────────────── Contracts ────────────────────────────── */

export type VinylMood =
  | "original" | "slowed" | "lofi" | "energy" | "spatial" | "custom";

export type SpatialMode = "off" | "stereo_wide" | "4d" | "8d";
export type TimeMode = "varispeed" | "stretch";
export type ReverbProfile = "none" | "headphone_light" | "room" | "hall" | "cathedral";
export type AmbienceName = "none" | "light_rain" | "vinyl_crackle" | "cafe_hum" | "night_ambience";
export type DelayDivision = "1/4" | "1/8" | "dot_1/8" | "slap";

export interface KnobsState {
  vocals_gain: number; drums_gain: number; bass_gain: number; other_gain: number;
  vocals_muted: boolean; drums_muted: boolean; bass_muted: boolean; other_muted: boolean;
  time_mode: TimeMode; tempo_ratio: number; pitch_semitones: number;
  reverb_profile: ReverbProfile; reverb_wet: number;
  reverb_room_size: number; reverb_damping: number;
  reverb_highpass_hz: number; reverb_lowpass_hz: number; reverb_pre_delay_ms: number;
  lowpass_hz: number; highpass_hz: number; bass_boost_db: number;
  drive_db: number; mid_bump_db: number; bitcrush_bits: number;
  spatial_mode: SpatialMode; stereo_width: number; mono_below_hz: number;
  spatial_bars: number; spatial_depth: number;
  ambience_name: AmbienceName; ambience_db: number;
  delay_enabled: boolean; delay_division: DelayDivision;
  delay_ms: number; delay_feedback: number; delay_mix: number;
  delay_highpass_hz: number; delay_lowpass_hz: number;
  chorus_enabled: boolean;
  chorus_rate_hz: number; chorus_depth: number; chorus_mix: number;
  filter_sweep_enabled: boolean; filter_sweep_intro_sec: number;
  filter_sweep_outro_sec: number; filter_sweep_start_hz: number;
  sidechain_enabled: boolean; sidechain_depth: number; sidechain_attack_ms: number;
  section_aware: boolean;
  target_lufs: number;
}

export interface KnobsConsoleProps {
  mood: VinylMood;
  accentColor?: string;
  value: KnobsState;
  isDirty?: boolean;
  isBusy?: boolean;
  trackBpm?: number | null;
  bottomInset?: number;
  onChange: (patch: Partial<KnobsState>) => void;
  onReset: () => void;
  onPreview30s: () => void;
  onRenderFull: () => void;
  onSavePreset: (name: string) => void;
  onImportRecipe?: () => void;
}

/** Neutral rack. Double-click on a knob returns it to the value listed here. */
export const KNOBS_DEFAULTS: Readonly<KnobsState> = {
  vocals_gain: 1, drums_gain: 1, bass_gain: 1, other_gain: 1,
  vocals_muted: false, drums_muted: false, bass_muted: false, other_muted: false,
  time_mode: "varispeed", tempo_ratio: 1, pitch_semitones: 0,
  reverb_profile: "none", reverb_wet: 0,
  reverb_room_size: 0.35, reverb_damping: 0.5,
  reverb_highpass_hz: 250, reverb_lowpass_hz: 9000, reverb_pre_delay_ms: 20,
  lowpass_hz: 20000, highpass_hz: 20, bass_boost_db: 0,
  drive_db: 0, mid_bump_db: 0, bitcrush_bits: 24,
  spatial_mode: "off", stereo_width: 1, mono_below_hz: 0,
  spatial_bars: 4, spatial_depth: 0.75,
  ambience_name: "none", ambience_db: -18,
  delay_enabled: false, delay_division: "1/4",
  delay_ms: 375, delay_feedback: 0.35, delay_mix: 0.2,
  delay_highpass_hz: 250, delay_lowpass_hz: 4500,
  chorus_enabled: false, chorus_rate_hz: 1.2, chorus_depth: 0.4, chorus_mix: 0.25,
  filter_sweep_enabled: false, filter_sweep_intro_sec: 4, filter_sweep_outro_sec: 4,
  filter_sweep_start_hz: 420,
  sidechain_enabled: false, sidechain_depth: 0.3, sidechain_attack_ms: 25,
  section_aware: false,
  target_lufs: -14,
};

const MOOD_PALETTE: Record<VinylMood, { accent: string; deep: string }> = {
  original: { accent: "#10b981", deep: "#064e3b" },
  slowed: { accent: "#6366f1", deep: "#312e81" },
  lofi: { accent: "#f59e0b", deep: "#78350f" },
  energy: { accent: "#f43f5e", deep: "#881337" },
  spatial: { accent: "#06b6d4", deep: "#164e63" },
  custom: { accent: "#8b5cf6", deep: "#4c1d95" },
};

/* ──────────────────────────────── Styles ─────────────────────────────── */

const STYLES = `
@property --kc-accent { syntax: "<color>"; inherits: true; initial-value: #10b981; }
@property --kc-deep { syntax: "<color>"; inherits: true; initial-value: #064e3b; }

.kc-root { transition: --kc-accent .4s ease, --kc-deep .4s ease; color-scheme: dark; }
.kc-surface { background: #07080b; border: 1px solid rgba(255,255,255,.06); }
.kc-panel { background: #0a0b0f; border: 1px solid rgba(255,255,255,.06); }
.kc-panel-active {
  border-color: color-mix(in srgb, var(--kc-accent) 26%, transparent);
}
.kc-scroll { scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.1) transparent; }
.kc-focus:focus-visible { outline: 2px solid var(--kc-accent); outline-offset: 2px; }
.kc-ghost { color: rgba(255,255,255,.55); transition: background-color .15s, color .15s; }
.kc-ghost:hover:not(:disabled) { background: rgba(255,255,255,.06); color: #fff; }
.kc-ghost:disabled { opacity: .35; }
.kc-tinted { background: color-mix(in srgb, var(--kc-accent) 20%, transparent);
  border: 1px solid color-mix(in srgb, var(--kc-accent) 50%, transparent);
  color: color-mix(in srgb, var(--kc-accent) 35%, white); }
button.kc-tinted:hover:not(:disabled) { background: color-mix(in srgb, var(--kc-accent) 32%, transparent); }
.kc-tinted:disabled { opacity: .4; }
.kc-cta {
  background: var(--kc-accent);
  color: #07090d;
  font-weight: 600;
  box-shadow: 0 0 18px -4px color-mix(in srgb, var(--kc-accent) 70%, transparent);
  transition: filter .15s, opacity .15s;
}
.kc-cta:hover:not(:disabled) { filter: brightness(1.08); }
.kc-cta:disabled { opacity: .4; }
.kc-field { background: rgba(8,10,15,.7); border: 1px solid rgba(255,255,255,.08);
  color: rgba(255,255,255,.85); }
.kc-field option { background: #11141c; }
.kc-dim { transition: opacity .2s; }

.kc-dial { touch-action: none; user-select: none; border-radius: 999px; transition: transform .15s; }
.kc-dial[data-dragging="true"] { transform: scale(1.03); cursor: grabbing; }
.kc-arc { transition: stroke-dasharray .15s, stroke-dashoffset .15s, opacity .15s;
  filter: drop-shadow(0 0 4.5px color-mix(in srgb, var(--kc-accent) 80%, transparent)); }
.kc-pointer { transition: transform .15s; transform-origin: 0 0; }
.kc-dial[data-dragging="true"] .kc-arc { transition: none;
  filter: drop-shadow(0 0 6px var(--kc-accent)); }
.kc-dial[data-dragging="true"] .kc-pointer { transition: none; }

@media (prefers-reduced-motion: reduce) {
  .kc-root, .kc-root *, .kc-root *::before, .kc-root *::after {
    animation: none !important; transition: none !important; }
  .kc-dial[data-dragging="true"] { transform: none; }
}
`;

/* ────────────────────────────── RotaryKnob ───────────────────────────── */

export interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  onChange: (value: number) => void;
  size?: "sm" | "md" | "lg";
  /** Arc grows from 12 o'clock. Use for ranges centred on zero. */
  bipolar?: boolean;
  /** Value at which the arc is empty. Defaults to `min`. Ignored when bipolar. */
  origin?: number;
  /** `log` spreads frequency ranges evenly by ear. Requires min > 0. */
  scale?: "linear" | "log";
  showTicks?: boolean;
  /** Not interactive, unlit. */
  disabled?: boolean;
  /** Looks muted but stays adjustable. */
  dimmed?: boolean;
  formatValue?: (value: number) => string;
  /** Accent comes from `--kc-accent`; set it on a parent when used standalone. */
  className?: string;
}

const START = 135;
const SWEEP = 270;
const DRAG_RANGE_PX = 180;
const TICKS = 23;

const SIZES = {
  sm: { px: 68, box: 68 },
  md: { px: 88, box: 88 },
  lg: { px: 124, box: 142 }, // extra room for the tick ring
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function polar(c: number, r: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [c + r * Math.cos(a), c + r * Math.sin(a)];
}

export function RotaryKnob({
  label, value, min, max, step, defaultValue, onChange,
  size = "md", bipolar = false, origin, scale = "linear", showTicks = false,
  disabled = false, dimmed = false, formatValue = (v) => String(v), className = "",
}: RotaryKnobProps) {
  const gradientId = useId();
  const dialRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; frac: number; last: number } | null>(null);
  const wheelArmed = useRef(false);
  const wheelSum = useRef(0);
  const [hover, setHover] = useState(false);
  const [dragging, setDragging] = useState(false);

  const toFrac = (v: number) => {
    const c = clamp(v, min, max);
    return scale === "log" ? Math.log(c / min) / Math.log(max / min) : (c - min) / (max - min);
  };
  const fromFrac = (f: number) =>
    scale === "log" ? min * Math.pow(max / min, f) : min + f * (max - min);
  const quantize = (v: number) => {
    const decimals = (String(step).split(".")[1] ?? "").length;
    const snapped = min + Math.round((v - min) / step) * step;
    return Number(clamp(snapped, min, max).toFixed(decimals));
  };
  const commit = (v: number) => {
    if (v !== value) onChange(v);
  };
  /** One detent. Log knobs move by travel so high frequencies aren't sluggish. */
  const nudge = (dir: 1 | -1) => {
    let next = quantize(value + dir * step);
    if (scale === "log") {
      const byTravel = quantize(fromFrac(clamp(toFrac(value) + dir * 0.02, 0, 1)));
      if (Math.abs(byTravel - value) > step) next = byTravel;
    }
    commit(next);
  };
  const reset = () => commit(defaultValue);

  // React's onWheel is passive, so attach natively to stop the rack scrolling.
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  useEffect(() => {
    wheelRef.current = (e) => {
      // Armed only once the pointer has moved over the dial (or it has focus),
      // so scrolling the rack past a knob never changes it.
      if (disabled || !(wheelArmed.current || document.activeElement === dialRef.current)) return;
      e.preventDefault();
      wheelSum.current += (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 40 : 1);
      if (Math.abs(wheelSum.current) < 40) return;
      nudge(wheelSum.current < 0 ? 1 : -1);
      wheelSum.current = 0;
    };
  });
  useEffect(() => {
    const el = dialRef.current;
    if (!el) return;
    const listener = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener("wheel", listener, { passive: false });
    return () => el.removeEventListener("wheel", listener);
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, frac: toFrac(value), last: value };
    setDragging(true);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    wheelArmed.current = true;
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (dx === 0) return;
    d.x = e.clientX;
    // Accumulate unquantized travel so Shift-fine works with coarse steps.
    d.frac = clamp(d.frac + (dx / DRAG_RANGE_PX) * (e.shiftKey ? 0.2 : 1), 0, 1);
    const next = quantize(fromFrac(d.frac));
    if (next !== d.last) {
      d.last = next;
      onChange(next);
    }
  };
  const endDrag = () => {
    drag.current = null;
    setDragging(false);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const actions: Record<string, () => void> = {
      ArrowUp: () => nudge(1),
      ArrowRight: () => nudge(1),
      ArrowDown: () => nudge(-1),
      ArrowLeft: () => nudge(-1),
      Home: () => commit(min),
      End: () => commit(max),
      "0": reset,
      Backspace: reset,
    };
    const action = actions[e.key];
    if (!action) return;
    e.preventDefault();
    action();
  };

  const { px, box } = SIZES[size];
  const c = box / 2;
  const capR = px / 2 - (size === "lg" ? 16 : 11);
  const bevel = Math.max(2, capR * 0.08);
  const rimR = capR + bevel;
  const rimCy = c - bevel;
  const arcStroke = size === "lg" ? 4 : 3.5;
  const arcGap = Math.max(4, capR * 0.14);
  const arcR = rimR + arcGap + arcStroke / 2;

  const frac = toFrac(value);
  const originFrac = bipolar ? 0.5 : toFrac(origin ?? min);
  const lit = !disabled && Math.abs(frac - originFrac) > 0.001;
  const arcStart = Math.min(frac, originFrac) * 100;
  const arcLength = Math.abs(frac - originFrac) * 100;
  const angle = START + frac * SWEEP;
  const [x0, y0] = polar(c, arcR, START);
  const [x1, y1] = polar(c, arcR, START + SWEEP);
  const arcPath = `M ${x0} ${y0 - bevel} A ${arcR} ${arcR} 0 1 1 ${x1} ${y1 - bevel}`;
  const text = formatValue(value);
  const widestText = [
    formatValue(min),
    formatValue(max),
    formatValue(defaultValue),
    ...(scale === "log" ? [formatValue(Math.min(max - step, 999)), formatValue(Math.max(min, max - step))] : []),
  ].reduce((a, b) => (b.length > a.length ? b : a), text);

  return (
    <div
      className={`kc-dim relative flex min-w-[60px] flex-col items-center ${disabled ? "pointer-events-none opacity-40" : dimmed ? "opacity-40" : ""} ${className}`}
    >
      <div className="relative flex items-center justify-center">
        {(hover || dragging) && !disabled && (
          <span
            role="tooltip"
            className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/10 bg-[#0d1017]/95 px-2 py-0.5 text-[10px] tabular-nums text-white/75 shadow-lg"
          >
            {dragging ? `${text} · Shift = fine` : "Drag ↔ · 2× click reset"}
          </span>
        )}
        <div
          ref={dialRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={text}
        aria-orientation="horizontal"
        aria-disabled={disabled || undefined}
        data-dragging={dragging}
        className="kc-dial kc-focus cursor-ew-resize"
        style={{ width: box, height: box }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => {
          setHover(false);
          wheelArmed.current = false;
          wheelSum.current = 0;
        }}
        onDoubleClick={reset}
        onKeyDown={onKeyDown}
      >
        <svg width={box} height={box} viewBox={`0 0 ${box} ${box}`} overflow="visible" aria-hidden>
          <defs>
            <linearGradient id={gradientId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#12151c" />
              <stop offset="45%" stopColor="#07080c" />
              <stop offset="100%" stopColor="#050608" />
            </linearGradient>
            <linearGradient id={`${gradientId}-bevel`} x1="0%" y1="0%" x2="0%" y2="100%">
              {disabled || dimmed ? (
                <>
                  <stop offset="0%" stopColor="#2a2f3a" />
                  <stop offset="100%" stopColor="#111318" />
                </>
              ) : (
                <>
                  <stop offset="0%" stopColor="color-mix(in srgb, var(--kc-accent) 35%, #ffffff)" />
                  <stop offset="45%" stopColor="var(--kc-accent)" stopOpacity={0.85} />
                  <stop offset="100%" stopColor="var(--kc-accent)" stopOpacity={0.08} />
                </>
              )}
            </linearGradient>
            <linearGradient id={`${gradientId}-arc`} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="var(--kc-accent)" />
              <stop offset="100%" stopColor="color-mix(in srgb, var(--kc-accent) 42%, white)" />
            </linearGradient>
            <filter id={`${gradientId}-halo`} x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation={size === "lg" ? 3.8 : 3.0} />
            </filter>
            <filter id={`${gradientId}-bloom`} x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation={size === "lg" ? 1.5 : 1.2} />
            </filter>
            <filter id={`${gradientId}-pool`} x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur stdDeviation={size === "lg" ? 5.5 : 4.2} />
            </filter>
          </defs>

          {showTicks &&
            Array.from({ length: TICKS }, (_, i) => {
              const a = START + (i / (TICKS - 1)) * SWEEP;
              const near = !disabled && Math.abs(a - angle) < 20;
              const tickInner = arcR + arcStroke / 2 + 3;
              const [ax, ay] = polar(c, tickInner, a);
              const [bx, by] = polar(c, tickInner + (near ? 5 : 3), a);
              return (
                <line
                  key={i} x1={ax} y1={ay - bevel} x2={bx} y2={by - bevel} strokeWidth="1" strokeLinecap="round"
                  stroke={near ? "var(--kc-accent)" : "rgba(255,255,255,.18)"}
                />
              );
            })}

          <path d={arcPath} fill="none" stroke="rgba(255,255,255,.10)" strokeWidth={arcStroke} strokeLinecap="round" />
          {/* Ambient neon glow pass */}
          <path
            data-arc
            d={arcPath}
            pathLength={100}
            fill="none"
            stroke="var(--kc-accent)"
            strokeWidth={size === "lg" ? 10 : 8}
            strokeLinecap="round"
            strokeDasharray={`${lit ? arcLength : 0} 200`}
            strokeDashoffset={-arcStart}
            opacity={lit ? 0.36 : 0}
            style={{ filter: "blur(3.5px)" }}
          />
          {/* Crisp core arc pass */}
          <path
            className="kc-arc"
            data-arc
            d={arcPath}
            pathLength={100}
            fill="none"
            stroke={`url(#${gradientId}-arc)`}
            strokeWidth={arcStroke}
            strokeLinecap="round"
            strokeDasharray={`${lit ? arcLength : 0} 200`}
            strokeDashoffset={-arcStart}
            opacity={lit ? 1 : 0}
            style={{ filter: "drop-shadow(0 0 3px var(--kc-accent))" }}
          />
          {bipolar && (
            <line x1={c} x2={c} y1={rimCy - arcR - 3} y2={rimCy - arcR + 3} stroke="rgba(255,255,255,.45)" strokeWidth="1" />
          )}

          {/* Tangent-bottom 3D bevel rim behind the cap */}
          <circle
            cx={c}
            cy={rimCy}
            r={rimR}
            fill={`url(#${gradientId}-bevel)`}
            style={
              disabled || dimmed
                ? undefined
                : { filter: "drop-shadow(0 0 6px color-mix(in srgb, var(--kc-accent) 40%, transparent))" }
            }
          />

          {/* Plain pitch-black satin cap */}
          <circle cx={c} cy={c} r={capR} fill={`url(#${gradientId})`} />

          {/* Self-lit 4-layer radial diamond pointer inside the pitch-black cap */}
          <g className="kc-pointer" style={{ transformOrigin: `${c}px ${c}px`, transform: `rotate(${angle + 90}deg)` }}>
            {(() => {
              const yOuter = c - capR + capR * 0.08;
              const yInner = c - capR + capR * 0.38;
              const yMid = (yOuter + yInner) / 2;
              const hw = capR * 0.075;
              const pts = `${c},${yOuter} ${c + hw},${yMid} ${c},${yInner} ${c - hw},${yMid}`;
              const activeGlow = !disabled && !dimmed;
              return (
                <>
                  {activeGlow && (
                    <>
                      <polygon
                        points={pts}
                        fill="var(--kc-accent)"
                        opacity={0.65}
                        filter={`url(#${gradientId}-halo)`}
                      />
                      <polygon
                        points={pts}
                        fill="var(--kc-accent)"
                        opacity={0.9}
                        filter={`url(#${gradientId}-bloom)`}
                      />
                      <circle
                        cx={c}
                        cy={yMid}
                        r={capR * 0.24}
                        fill="var(--kc-accent)"
                        opacity={0.22}
                        filter={`url(#${gradientId}-pool)`}
                      />
                    </>
                  )}
                  <polygon
                    points={pts}
                    fill={activeGlow ? "#ffffff" : "#4b5563"}
                  />
                </>
              );
            })()}
          </g>
        </svg>
        </div>
      </div>
      <span className="mt-0.5 flex items-center justify-center whitespace-nowrap">
        <span className="text-[11px] text-zinc-400">{label}</span>
        <span className="mx-1 text-zinc-600">·</span>
        <span className="inline-grid items-center">
          <span
            aria-hidden="true"
            className="invisible pointer-events-none col-start-1 row-start-1 select-none whitespace-nowrap text-[11.5px] font-medium tabular-nums"
          >
            {widestText}
          </span>
          <span className="col-start-1 row-start-1 text-left whitespace-nowrap text-[11.5px] font-medium tabular-nums text-white">
            {text}
          </span>
        </span>
      </span>
    </div>
  );
}

/* ────────────────────────────── Rack pieces ──────────────────────────── */

function Module({ title, icon, active, aside, children, className = "" }: {
  title: string; icon?: ReactNode; active?: boolean; aside?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section
      aria-label={title}
      className={`kc-panel ${active ? "kc-panel-active" : ""} flex min-w-0 flex-col rounded-xl px-3.5 py-2 ${className}`}
    >
      <header className="mb-1.5 flex min-h-6 flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[12px] font-semibold tracking-tight text-white/85">
          {icon && (
            <span className="flex shrink-0 opacity-85" style={{ color: "var(--kc-accent)" }}>
              {icon}
            </span>
          )}
          {title}
        </h3>
        {aside}
      </header>
      {children}
    </section>
  );
}

function Segmented<T extends string>({ label, options, value, onChange, disabled }: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="flex rounded-lg bg-black/30 p-0.5">
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          disabled={disabled}
          aria-pressed={id === value}
          onClick={() => onChange(id)}
          className={`kc-focus h-6 whitespace-nowrap rounded-md px-2 text-[11px] ${id === value ? "kc-tinted" : "kc-ghost border border-transparent"}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Toggle({ label, checked, onChange }: {
  label: string; checked: boolean; onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="kc-focus flex items-center gap-2 rounded-full text-xs font-medium text-white/80"
    >
      <span className={`flex h-4 w-7 items-center rounded-full p-px ${checked ? "kc-tinted" : "border border-white/10 bg-black/40"}`}>
        <span
          className={`h-3 w-3 rounded-full transition-transform ${checked ? "translate-x-3" : ""}`}
          style={{ background: checked ? "var(--kc-accent)" : "rgba(255,255,255,.35)" }}
        />
      </span>
      {label}
    </button>
  );
}

function Select<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => {
        const match = options.find(([id]) => id === e.target.value);
        if (match) onChange(match[0]);
      }}
      className="kc-field kc-focus h-7 min-w-0 rounded-lg px-2 text-[11px]"
    >
      {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select>
  );
}

/* ─────────────────────────── Options & formats ───────────────────────── */

const TIME_MODES = [["varispeed", "Varispeed"], ["stretch", "Stretch"]] as const;
const SPATIAL = [["off", "Off"], ["stereo_wide", "Wide"], ["4d", "4D"], ["8d", "8D"]] as const;
const PROFILES = [
  ["none", "No profile"], ["headphone_light", "Headphone Light"], ["room", "Room"],
  ["hall", "Hall"], ["cathedral", "Cathedral"],
] as const;
const AMBIENCE = [
  ["none", "None"], ["light_rain", "Light Rain"], ["vinyl_crackle", "Vinyl Crackle"],
  ["cafe_hum", "Cafe Hum"], ["night_ambience", "Night Ambience"],
] as const;
const DIVISIONS = [["1/4", "1/4"], ["1/8", "1/8"], ["dot_1/8", "Dot 1/8"], ["slap", "Slap"]] as const;
const STEMS = [
  ["Vocals", "vocals_gain", "vocals_muted"], ["Drums", "drums_gain", "drums_muted"],
  ["Bass", "bass_gain", "bass_muted"], ["Other", "other_gain", "other_muted"],
] as const;

/** Delay length in beats. Slap is a fixed time, independent of tempo. */
const BEATS: Record<Exclude<DelayDivision, "slap">, number> = { "1/4": 1, "1/8": 0.5, "dot_1/8": 0.75 };
const SLAP_MS = 110;

const gain = (v: number) => v.toFixed(2);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const hz = (v: number) => (v >= 1000 ? `${Number((v / 1000).toFixed(1))} kHz` : `${Math.round(v)} Hz`);
const ms = (v: number) => `${Math.round(v)} ms`;
const sec = (v: number) => `${v} s`;
const signed = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
const db = (v: number) => `${v.toFixed(1)} dB`;

/* ───────────────────────────── Bottom dock ───────────────────────────── */

function ActionDock({ isDirty, isBusy, onReset, onPreview30s, onRenderFull, onSavePreset, onImportRecipe }: KnobsConsoleProps) {
  const [name, setName] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!saved) return;
    const t = window.setTimeout(() => setSaved(false), 1600);
    return () => window.clearTimeout(t);
  }, [saved]);

  const button = "kc-focus flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium";

  return (
    <footer className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-white/[0.07] px-3 pt-2 pb-1">
      <form
        className="flex min-w-0 items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          onSavePreset(name.trim());
          setName("");
          setSaved(true);
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Preset name"
          placeholder="Save preset name..."
          maxLength={60}
          className="kc-field kc-focus h-8 w-44 min-w-0 rounded-lg px-2.5 text-xs placeholder:text-white/35"
        />
        <button type="submit" disabled={!name.trim()} className={`kc-ghost ${button} border border-white/[0.08]`}>
          {saved ? <Check size={13} /> : <Save size={13} />}
          {saved ? "Sent" : "Save Preset"}
        </button>
        {onImportRecipe && (
          <button type="button" onClick={onImportRecipe} className={`kc-ghost ${button}`}>
            <FileDown size={13} /> Import Recipe
          </button>
        )}
      </form>
      <div className="ml-auto flex items-center gap-1.5">
        <button type="button" onClick={onReset} disabled={isDirty === false} className={`kc-ghost ${button}`}>
          <RotateCcw size={13} /> Reset
        </button>
        <button type="button" onClick={onPreview30s} disabled={isBusy} className={`kc-ghost ${button} bg-white/[0.06]`}>
          <Play size={13} /> Preview 30s
        </button>
        <button type="button" onClick={onRenderFull} disabled={isBusy} aria-busy={isBusy} className={`kc-cta ${button}`}>
          {isBusy ? <LoaderCircle size={13} className="animate-spin" /> : <Download size={13} />}
          Render Full
        </button>
      </div>
    </footer>
  );
}

/* ───────────────────────────── KnobsConsole ──────────────────────────── */

type NumericKey = {
  [K in keyof KnobsState]: KnobsState[K] extends number ? K : never;
}[keyof KnobsState];

type KnobConfig = Omit<RotaryKnobProps, "value" | "defaultValue" | "onChange">;

export function KnobsConsole(props: KnobsConsoleProps) {
  const { mood, accentColor, value: s, onChange, trackBpm, bottomInset = 10 } = props;
  const palette = MOOD_PALETTE[mood];
  const varispeed = s.time_mode === "varispeed";

  const stemsActive =
    s.vocals_muted ||
    s.drums_muted ||
    s.bass_muted ||
    s.other_muted ||
    s.vocals_gain !== 1 ||
    s.drums_gain !== 1 ||
    s.bass_gain !== 1 ||
    s.other_gain !== 1;
  const tempoActive = s.tempo_ratio !== 1 || s.time_mode === "stretch";
  const reverbActive = s.reverb_profile !== "none" || s.reverb_wet > 0;
  const spatialActive =
    s.spatial_mode !== "off" ||
    s.stereo_width !== 1 ||
    s.mono_below_hz > 0 ||
    s.ambience_name !== "none";
  const toneActive =
    s.lowpass_hz < 20000 ||
    s.highpass_hz > 20 ||
    s.bass_boost_db !== 0 ||
    s.drive_db > 0 ||
    s.mid_bump_db > 0 ||
    s.bitcrush_bits < 24;
  const dynamicsActive =
    s.filter_sweep_enabled ||
    s.sidechain_enabled ||
    s.section_aware ||
    s.target_lufs !== -14;

  const knob = (key: NumericKey, config: KnobConfig) => (
    <RotaryKnob
      {...config}
      value={s[key]}
      defaultValue={KNOBS_DEFAULTS[key]}
      onChange={(v) => onChange({ [key]: v })}
    />
  );

  const setDivision = (division: DelayDivision) => {
    let time: number | undefined;
    if (division === "slap") time = SLAP_MS;
    else if (trackBpm) time = clamp(Math.round((60000 / trackBpm) * BEATS[division]), 50, 1200);
    onChange(time === undefined ? { delay_division: division } : { delay_division: division, delay_ms: time });
  };

  const stepTempo = (delta: number) =>
    onChange({ tempo_ratio: Number(clamp(s.tempo_ratio + delta, 0.65, 1.35).toFixed(2)) });
  const stepAmbience = (dir: 1 | -1) => {
    const idx = AMBIENCE.findIndex(([id]) => id === s.ambience_name);
    const cur = idx === -1 ? 0 : idx;
    const next = (cur + dir + AMBIENCE.length) % AMBIENCE.length;
    onChange({ ambience_name: AMBIENCE[next][0] });
  };
  const currentAmbienceLabel =
    AMBIENCE.find(([id]) => id === s.ambience_name)?.[1] ?? "None";
  const ambienceActive = s.ambience_name !== "none";
  const spatialOrbitActive = s.spatial_mode === "4d" || s.spatial_mode === "8d";
  const tempoButton = "kc-panel kc-ghost kc-focus flex h-8 w-8 shrink-0 items-center justify-center rounded-full";

  return (
    <div
      className="kc-root kc-surface flex h-full min-h-0 w-full flex-col overflow-hidden rounded-2xl text-white antialiased"
      style={{ "--kc-accent": accentColor ?? palette.accent, "--kc-deep": palette.deep, paddingBottom: bottomInset } as CSSProperties}
    >
      <style>{STYLES}</style>

      <div className="kc-scroll min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5">
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
          {/* Row 1 */}
          <Module title="Stems" icon={<Layers size={13} />} active={stemsActive}>
            <div className="flex flex-1 items-center justify-around gap-2">
              {STEMS.map(([label, gainKey, muteKey]) => {
                const muted = s[muteKey];
                return (
                  <div key={gainKey} className="flex flex-col items-center gap-1">
                    {knob(gainKey, { label, min: 0, max: 1.5, step: 0.02, origin: 1, dimmed: muted, formatValue: gain })}
                    <button
                      type="button"
                      aria-pressed={muted}
                      aria-label={`Mute ${label}`}
                      title={muted ? `Unmute ${label}` : `Mute ${label}`}
                      onClick={() => onChange({ [muteKey]: !muted })}
                      className="kc-ghost kc-focus flex h-6 w-9 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.03]"
                      style={muted ? { color: "#fda4af", background: "rgba(244,63,94,.16)", borderColor: "rgba(244,63,94,.35)" } : undefined}
                    >
                      {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    </button>
                  </div>
                );
              })}
            </div>
          </Module>

          <Module
            title="Tempo & Pitch"
            icon={<Gauge size={13} />}
            active={tempoActive}
            aside={<Segmented label="Time mode" options={TIME_MODES} value={s.time_mode} onChange={(time_mode) => onChange({ time_mode })} />}
          >
            <div className="flex flex-1 items-center justify-center gap-2">
              <button type="button" aria-label="Tempo down 0.02" onClick={() => stepTempo(-0.02)} className={tempoButton}>
                <Minus size={14} />
              </button>
              {knob("tempo_ratio", { label: "Tempo Ratio", size: "lg", showTicks: true, min: 0.65, max: 1.35, step: 0.01, origin: 1, formatValue: (v) => `${v.toFixed(2)}×` })}
              <button type="button" aria-label="Tempo up 0.02" onClick={() => stepTempo(0.02)} className={tempoButton}>
                <Plus size={14} />
              </button>
              <div className="ml-4 flex w-[76px] flex-col items-center">
                {knob("pitch_semitones", { label: "Pitch (st)", bipolar: true, min: -6, max: 6, step: 0.5, disabled: varispeed, formatValue: signed })}
                <p className="mt-0.5 h-4 whitespace-nowrap text-[10px] tabular-nums text-white/40">
                  {varispeed ? `Follows ${signed(12 * Math.log2(s.tempo_ratio))} st` : ""}
                </p>
              </div>
            </div>
          </Module>

          {/* Row 2 */}
          <Module
            title="Abbey Road Reverb"
            icon={<Waves size={13} />}
            active={reverbActive}
            aside={<Select label="Reverb profile" options={PROFILES} value={s.reverb_profile} onChange={(reverb_profile) => onChange({ reverb_profile })} />}
          >
            <div className="grid flex-1 grid-cols-3 content-around justify-items-center gap-x-2 gap-y-2">
              {knob("reverb_wet", { label: "Wet", min: 0, max: 1, step: 0.01, formatValue: gain })}
              {knob("reverb_room_size", { label: "Room Size", min: 0, max: 1, step: 0.01, formatValue: gain })}
              {knob("reverb_damping", { label: "Damping", min: 0, max: 1, step: 0.01, formatValue: gain })}
              {knob("reverb_highpass_hz", { label: "HPF", min: 20, max: 2000, step: 10, origin: 250, scale: "log", formatValue: hz })}
              {knob("reverb_lowpass_hz", { label: "LPF", min: 1000, max: 20000, step: 100, origin: 9000, scale: "log", formatValue: hz })}
              {knob("reverb_pre_delay_ms", { label: "Pre-Delay", min: 0, max: 80, step: 1, origin: 20, formatValue: ms })}
            </div>
          </Module>

          <Module
            title="Stereo & Spatial"
            icon={<AudioLines size={13} />}
            active={spatialActive}
            aside={<Segmented label="Spatial mode" options={SPATIAL} value={s.spatial_mode} onChange={(spatial_mode) => onChange({ spatial_mode })} />}
          >
            <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
              {/* Left side — Ambience */}
              <div className="flex flex-col items-center justify-center gap-2 sm:w-[42%]">
                {knob("ambience_db", {
                  label: "Ambience Level",
                  size: "md",
                  min: -48,
                  max: 0,
                  step: 1,
                  origin: -18,
                  disabled: !ambienceActive,
                  formatValue: db,
                })}
                <div
                  role="group"
                  aria-label="Ambience source"
                  className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#0d0f13] px-1 py-0.5"
                >
                  <button
                    type="button"
                    aria-label="Previous ambience"
                    onClick={() => stepAmbience(-1)}
                    className="kc-ghost kc-focus flex h-5 w-5 items-center justify-center rounded-full"
                  >
                    <ChevronLeft size={12} />
                  </button>
                  <span className="min-w-[82px] truncate text-center text-[11px] font-medium text-zinc-200">
                    {currentAmbienceLabel}
                  </span>
                  <button
                    type="button"
                    aria-label="Next ambience"
                    onClick={() => stepAmbience(1)}
                    className="kc-ghost kc-focus flex h-5 w-5 items-center justify-center rounded-full"
                  >
                    <ChevronRight size={12} />
                  </button>
                </div>
              </div>

              <div className="hidden w-px self-stretch bg-white/[0.06] sm:block" />

              {/* Right side — 2x2 Spatial Grid (always mounted, dimmed unless 4D/8D) */}
              <div className="grid flex-1 grid-cols-2 justify-items-center gap-x-2 gap-y-2">
                {knob("stereo_width", { label: "Width", size: "md", min: 0, max: 1.6, step: 0.05, origin: 1, formatValue: pct })}
                {knob("mono_below_hz", { label: "Mono Bass", size: "md", min: 0, max: 250, step: 5, formatValue: (v) => (v === 0 ? "Off" : hz(v)) })}
                {knob("spatial_bars", { label: "Cycle Bars", size: "md", min: 0.5, max: 16, step: 0.5, origin: 4, disabled: !spatialOrbitActive, formatValue: (v) => `${v.toFixed(1)}` })}
                {knob("spatial_depth", { label: "Depth", size: "md", min: 0, max: 1, step: 0.05, origin: 0.75, disabled: !spatialOrbitActive, formatValue: pct })}
              </div>
            </div>
          </Module>

          {/* Row 3 */}
          <Module title="Tone / Lo-Fi & Drive" icon={<SlidersHorizontal size={13} />} active={toneActive}>
            <div className="grid flex-1 grid-cols-3 content-around justify-items-center gap-x-2 gap-y-2">
              {knob("lowpass_hz", { label: "Lowpass", min: 400, max: 20000, step: 100, origin: 20000, scale: "log", formatValue: (v) => (v >= 20000 ? "Off" : hz(v)) })}
              {knob("highpass_hz", { label: "Highpass", min: 20, max: 1000, step: 5, scale: "log", formatValue: hz })}
              {knob("bass_boost_db", { label: "Bass (dB)", bipolar: true, min: -12, max: 12, step: 0.5, formatValue: signed })}
              {knob("drive_db", { label: "Warm Drive", min: 0, max: 18, step: 0.5, formatValue: db })}
              {knob("mid_bump_db", { label: "Mid Bump", min: 0, max: 8, step: 0.5, formatValue: db })}
              {knob("bitcrush_bits", { label: "Bitcrush", min: 4, max: 24, step: 1, origin: 24, formatValue: (v) => (v >= 24 ? "Off" : `${v} bit`) })}
            </div>
          </Module>

          <div className="flex min-w-0 flex-col gap-3">
            <Module
              title="BPM Delay"
              icon={<Timer size={13} />}
              active={s.delay_enabled}
              aside={<Toggle label={trackBpm ? `${Math.round(trackBpm)} BPM` : "Delay"} checked={s.delay_enabled} onChange={(delay_enabled) => onChange({ delay_enabled })} />}
            >
              <div className={`kc-dim flex flex-col gap-2.5 ${s.delay_enabled ? "" : "pointer-events-none opacity-40"}`} inert={!s.delay_enabled}>
                {/* Top row: divisions + HPF / LPF */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Segmented label="Delay division" options={DIVISIONS} value={s.delay_division} onChange={setDivision} />
                  <div className="flex items-center gap-3">
                    {knob("delay_highpass_hz", { label: "HPF", size: "sm", min: 80, max: 1000, step: 10, origin: 250, scale: "log", formatValue: hz, className: s.delay_enabled ? "" : "[&_[data-arc]]:!opacity-0" })}
                    {knob("delay_lowpass_hz", { label: "LPF", size: "sm", min: 1500, max: 12000, step: 100, origin: 4500, scale: "log", formatValue: hz, className: s.delay_enabled ? "" : "[&_[data-arc]]:!opacity-0" })}
                  </div>
                </div>
                {/* Bottom row: Time, Feedback, Mix */}
                <div className="flex justify-around gap-2 border-t border-white/[0.06] pt-2.5">
                  {knob("delay_ms", { label: "Time", size: "md", min: 50, max: 1200, step: 1, formatValue: ms, className: s.delay_enabled ? "" : "[&_[data-arc]]:!opacity-0" })}
                  {knob("delay_feedback", { label: "Feedback", size: "md", min: 0, max: 0.65, step: 0.01, formatValue: pct, className: s.delay_enabled ? "" : "[&_[data-arc]]:!opacity-0" })}
                  {knob("delay_mix", { label: "Mix", size: "md", min: 0, max: 0.55, step: 0.01, formatValue: pct, className: s.delay_enabled ? "" : "[&_[data-arc]]:!opacity-0" })}
                </div>
              </div>
            </Module>
            <Module
              title="Chorus / Wobble"
              icon={<Sparkles size={13} />}
              active={s.chorus_enabled}
              aside={<Toggle label="Chorus" checked={s.chorus_enabled} onChange={(chorus_enabled) => onChange({ chorus_enabled })} />}
            >
              <div className={`kc-dim flex justify-around ${s.chorus_enabled ? "" : "pointer-events-none opacity-40 [&_[data-arc]]:!opacity-0"}`} inert={!s.chorus_enabled}>
                {knob("chorus_rate_hz", { label: "Rate", size: "sm", min: 0.1, max: 5, step: 0.1, formatValue: (v) => `${v.toFixed(1)} Hz` })}
                {knob("chorus_depth", { label: "Depth", size: "sm", min: 0, max: 1, step: 0.01, formatValue: pct })}
                {knob("chorus_mix", { label: "Mix", size: "sm", min: 0, max: 0.65, step: 0.01, formatValue: pct })}
              </div>
            </Module>
          </div>

          {/* Row 4 */}
          <Module title="Dynamics & Automation" icon={<Activity size={13} />} active={dynamicsActive} className="lg:col-span-2">
            <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[1.35fr_1px_1fr_1px_1fr]">
              {/* Column 1 — DJ Filter Sweep */}
              <div className="flex flex-col gap-2">
                <Toggle label="DJ Filter Sweep" checked={s.filter_sweep_enabled} onChange={(filter_sweep_enabled) => onChange({ filter_sweep_enabled })} />
                <div className={`kc-dim flex justify-around gap-2 ${s.filter_sweep_enabled ? "" : "pointer-events-none opacity-40 [&_[data-arc]]:!opacity-0"}`} inert={!s.filter_sweep_enabled}>
                  {knob("filter_sweep_intro_sec", { label: "Intro", size: "sm", min: 0, max: 15, step: 0.5, formatValue: sec })}
                  {knob("filter_sweep_outro_sec", { label: "Outro", size: "sm", min: 0, max: 15, step: 0.5, formatValue: sec })}
                  {knob("filter_sweep_start_hz", { label: "Start Hz", size: "sm", min: 250, max: 1200, step: 10, origin: 420, scale: "log", formatValue: hz })}
                </div>
              </div>

              <div className="hidden w-px self-stretch bg-white/[0.06] lg:block" />

              {/* Column 2 — Sidechain Pump */}
              <div className="flex flex-col gap-2">
                <Toggle label="Sidechain Pump" checked={s.sidechain_enabled} onChange={(sidechain_enabled) => onChange({ sidechain_enabled })} />
                <div className={`kc-dim flex justify-around gap-2 ${s.sidechain_enabled ? "" : "pointer-events-none opacity-40 [&_[data-arc]]:!opacity-0"}`} inert={!s.sidechain_enabled}>
                  {knob("sidechain_depth", { label: "Depth", size: "sm", min: 0, max: 0.65, step: 0.01, formatValue: pct })}
                  {knob("sidechain_attack_ms", { label: "Attack", size: "sm", min: 5, max: 100, step: 1, origin: 25, formatValue: ms })}
                </div>
              </div>

              <div className="hidden w-px self-stretch bg-white/[0.06] lg:block" />

              {/* Column 3 — Section-Aware & Master */}
              <div className="flex items-center justify-around gap-3">
                <div>
                  <Toggle label="Section-Aware" checked={s.section_aware} onChange={(section_aware) => onChange({ section_aware })} />
                  <p className="ml-9 mt-1 text-[10px] text-white/40">Dry Verse → Wide Chorus</p>
                </div>
                {knob("target_lufs", { label: "Target LUFS", size: "md", min: -30, max: -6, step: 0.5, origin: -14, formatValue: (v) => `${v.toFixed(1)}` })}
              </div>
            </div>
          </Module>
        </div>
      </div>

      <ActionDock {...props} />
    </div>
  );
}

