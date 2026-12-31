/**
 * ChatStudio — WaveCraft's conversational remix studio (Center Workbench › AI tab).
 *
 *   import { ChatStudio } from "./ChatStudio";   // the component
 *   import Demo from "./ChatStudio";             // standalone preview with a fake backend
 *
 * Dependencies: React 19, Tailwind CSS, lucide-react. Keyframes ship in this file.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  AudioLines,
  Check,
  CloudMoon,
  Coffee,
  Download,
  Headphones,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Wand2,
  Zap,
  type LucideIcon,
} from "lucide-react";

/* ────────────────────────────── Contracts ────────────────────────────── */

export type VinylMood =
  | "original" | "slowed" | "lofi" | "energy" | "spatial" | "custom";

export type Params = Record<string, number | string>;

export interface DiffChange {
  param: string;
  from: number | string;
  to: number | string;
  reason: "request" | "preset" | "taste";
}

export interface RecipeVersion {
  version_id: string;
  parent_id: string | null;
  preset_id: string | null;
  preset_label?: string;
  source?: "llm" | "starter" | "knobs";
  params: Params;
  diff?: DiffChange[];
  created_at?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status?: "streaming" | "complete" | "error";
  recipe?: RecipeVersion | null;
  error?: {
    code: "llm_unavailable" | "gpu_busy" | "rate_limited" | "invalid_plan" | "internal";
    message: string;
    retryable: boolean;
  } | null;
  created_at?: string;
}

export interface StarterCard {
  id: string;
  title: string;
  subtitle: string;
  preset_id: string;
  mood?: VinylMood;
}

export type TurnStage =
  | "idle" | "loading_model" | "planning" | "replying" | "gpu_busy";

export interface LlmHealth {
  provider: "ollama" | "groq";
  reachable: boolean;
  model_loaded: boolean;
  gpu_busy: boolean;
}

export interface ChatStudioProps {
  trackTitle: string;
  trackArtist?: string;
  trackBpm?: number | null;
  trackKey?: string | null;
  mood: VinylMood;
  accentColor?: string;
  health: LlmHealth | null;
  starters: StarterCard[];
  messages: ChatMessage[];
  activeVersionId: string | null;
  turnStage: TurnStage;
  isStreaming: boolean;
  onSendMessage: (text: string) => void;
  onSelectStarter: (starter: StarterCard) => void;
  onCancelStream?: () => void;
  onRetryLast?: () => void;
  onUndo?: () => void;
  onClearChat?: () => void;
  onRevertToVersion?: (versionId: string) => void;
  onPreview30s: (versionId: string) => void;
  onRenderFull: (versionId: string) => void;
  onTweakInKnobs: (versionId: string, params: Params) => void;
  onImportRecipe?: (file: File) => void;
  importingRecipe?: boolean;
  importError?: string | null;
  onWarmModel?: () => void;
  /** Local model name shown for the `ollama` provider. */
  localModelName?: string;
  /** Bottom padding in px, to clear the FloatingTransportDock disc. */
  bottomInset?: number;
}

/* ─────────────────────────────── Palette ─────────────────────────────── */

export const MOOD_PALETTE: Record<VinylMood, { accent: string; deep: string }> = {
  original: { accent: "#10b981", deep: "#064e3b" },
  slowed: { accent: "#6366f1", deep: "#312e81" },
  lofi: { accent: "#f59e0b", deep: "#78350f" },
  energy: { accent: "#f43f5e", deep: "#881337" },
  spatial: { accent: "#06b6d4", deep: "#164e63" },
  custom: { accent: "#8b5cf6", deep: "#4c1d95" },
};

const MOOD_ICON: Record<VinylMood, LucideIcon> = {
  original: AudioLines,
  slowed: CloudMoon,
  lofi: Coffee,
  energy: Zap,
  spatial: Headphones,
  custom: Wand2,
};

/* ─────────────────────────── Param formatting ────────────────────────── */

type Unit = "ratio" | "st" | "pct" | "db" | "hz" | "ms" | "sec" | "bits" | "mode" | "plain";

interface ParamSpec {
  label: string;
  unit: Unit;
  /** Returns true when the value has no audible effect. */
  neutral: (v: number | string) => boolean;
  /** Only meaningful while this other param is above zero. */
  needs?: string;
}

const near = (target: number) => (v: number | string) =>
  typeof v === "number" && Math.abs(v - target) < 0.001;
const isMode = (neutralVal: string) => (v: number | string) =>
  String(v).toLowerCase() === neutralVal;

const PARAMS: Record<string, ParamSpec> = {
  // Listed in display priority order.
  spatial_mode: { label: "Spatial", unit: "mode", neutral: isMode("off") },
  time_mode: { label: "Time mode", unit: "mode", neutral: isMode("varispeed") },
  tempo_ratio: { label: "Tempo", unit: "ratio", neutral: near(1) },
  pitch_semitones: { label: "Pitch", unit: "st", neutral: near(0) },
  reverb_profile: { label: "Reverb mode", unit: "mode", neutral: isMode("none") },
  reverb_wet: { label: "Reverb", unit: "pct", neutral: near(0) },
  delay_mix: { label: "Delay", unit: "pct", neutral: near(0) },
  delay_ms: { label: "Delay time", unit: "ms", neutral: near(0), needs: "delay_mix" },
  bass_boost_db: { label: "Bass", unit: "db", neutral: near(0) },
  vocals_gain: { label: "Vocals", unit: "ratio", neutral: near(1) },
  lowpass_hz: { label: "Low-pass", unit: "hz", neutral: (v) => typeof v === "number" && (v <= 0 || v >= 20000) },
  bitcrush_bits: { label: "Bitcrush", unit: "bits", neutral: (v) => typeof v === "number" && v >= 23.5 },
  stereo_width: { label: "Width", unit: "ratio", neutral: near(1) },
  ambience_name: { label: "Ambience", unit: "mode", neutral: isMode("none") },
  ambience_db: { label: "Ambience vol", unit: "db", neutral: near(-18), needs: "ambience_name" },
  section_aware: { label: "Section-aware", unit: "mode", neutral: isMode("off") },
  filter_sweep: { label: "Filter sweep", unit: "mode", neutral: isMode("off") },
  filter_sweep_intro_sec: { label: "Intro sweep", unit: "sec", neutral: near(0) },
  filter_sweep_outro_sec: { label: "Outro sweep", unit: "sec", neutral: near(0) },
  filter_sweep_start_hz: { label: "Sweep cutoff", unit: "hz", neutral: near(420), needs: "filter_sweep" },
  drive_db: { label: "Drive", unit: "db", neutral: near(0) },
  drums_gain: { label: "Drums", unit: "ratio", neutral: near(1) },
  bass_gain: { label: "Bass stem", unit: "ratio", neutral: near(1) },
  other_gain: { label: "Instruments", unit: "ratio", neutral: near(1) },
  mid_bump_db: { label: "Mids", unit: "db", neutral: near(0) },
  highpass_hz: { label: "High-pass", unit: "hz", neutral: (v) => typeof v === "number" && v <= 20 },
  sidechain_depth: { label: "Sidechain", unit: "pct", neutral: near(0) },
  sidechain_attack_ms: { label: "Pump attack", unit: "ms", neutral: near(25), needs: "sidechain_depth" },
  chorus_mix: { label: "Chorus", unit: "pct", neutral: near(0) },
  chorus_rate_hz: { label: "Chorus rate", unit: "hz", neutral: near(0.6), needs: "chorus_mix" },
  chorus_depth: { label: "Chorus depth", unit: "pct", neutral: near(0.25), needs: "chorus_mix" },
  spatial_bars: { label: "Pan cycle", unit: "plain", neutral: near(4), needs: "spatial_mode" },
  spatial_depth: { label: "Spatial depth", unit: "pct", neutral: near(0.75), needs: "spatial_mode" },
  mono_below_hz: { label: "Mono below", unit: "hz", neutral: near(0) },
  reverb_room_size: { label: "Room", unit: "plain", neutral: near(0), needs: "reverb_wet" },
  reverb_pre_delay_ms: { label: "Pre-delay", unit: "ms", neutral: near(0), needs: "reverb_wet" },
  reverb_damping: { label: "Damping", unit: "plain", neutral: near(0), needs: "reverb_wet" },
  reverb_highpass_hz: { label: "Reverb low cut", unit: "hz", neutral: (v) => typeof v === "number" && v <= 20, needs: "reverb_wet" },
  reverb_lowpass_hz: { label: "Reverb high cut", unit: "hz", neutral: (v) => typeof v === "number" && (v <= 0 || v >= 20000), needs: "reverb_wet" },
  delay_feedback: { label: "Feedback", unit: "pct", neutral: near(0), needs: "delay_mix" },
  delay_highpass_hz: { label: "Delay HPF", unit: "hz", neutral: near(250), needs: "delay_mix" },
  delay_lowpass_hz: { label: "Delay LPF", unit: "hz", neutral: near(4500), needs: "delay_mix" },
  target_lufs: { label: "Target LUFS", unit: "db", neutral: near(-14) },
};

const MODE_LABELS: Record<string, string> = {
  off: "Off",
  on: "On",
  none: "None",
  stereo_wide: "Wide",
  "4d": "4D",
  "8d": "8D",
  varispeed: "Varispeed",
  stretch: "Pitch-Locked",
};

const PRIORITY = Object.keys(PARAMS);

function humanize(key?: string): string {
  if (!key) return "";
  const words = key.replace(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const specFor = (key: string): ParamSpec =>
  PARAMS[key] ?? { label: humanize(key), unit: "plain", neutral: near(0) };

function formatValue(key: string, v: number | string, withUnit = true): string {
  if (typeof v === "string") {
    return MODE_LABELS[v.toLowerCase()] ?? humanize(v);
  }
  const spec = specFor(key);
  const signed = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(1)}`;
  switch (spec.unit) {
    case "ratio":
      return `${v.toFixed(2)}×`;
    case "st":
      return withUnit ? `${signed(v)} st` : signed(v);
    case "db":
      return withUnit ? `${signed(v)} dB` : signed(v);
    case "pct":
      return `${Math.round(v * 100)}%`;
    case "ms":
      return `${Math.round(v)} ms`;
    case "sec":
      return `${v.toFixed(1)} s`;
    case "bits":
      return `${Math.round(v)}-bit`;
    case "hz":
      if (spec.neutral(v)) return "Off";
      return v >= 1000 ? `${Number((v / 1000).toFixed(1))} kHz` : `${Math.round(v)} Hz`;
    default:
      return v.toFixed(2);
  }
}

function keyMetrics(params: Params, limit = 6): [string, number | string][] {
  const rank = (k: string) => {
    const i = PRIORITY.indexOf(k);
    return i === -1 ? PRIORITY.length : i;
  };
  return Object.entries(params)
    .filter(([k, v]) => {
      const spec = specFor(k);
      if (spec.neutral(v)) return false;
      if (!spec.needs) return true;
      const dep = params[spec.needs];
      if (typeof dep === "string") {
        return dep !== "off" && dep !== "none";
      }
      return (dep ?? 0) > 0;
    })
    .sort(([a], [b]) => rank(a) - rank(b))
    .slice(0, limit);
}

/* ──────────────────────────────── Styles ─────────────────────────────── */

const STYLES = `
@property --cs-accent { syntax: "<color>"; inherits: true; initial-value: #10b981; }
@property --cs-deep { syntax: "<color>"; inherits: true; initial-value: #064e3b; }

.cs-root { transition: --cs-accent .4s ease, --cs-deep .4s ease; }
.cs-surface { background: #08090c; border: 1px solid rgba(255,255,255,.06); }
.cs-panel { background: #0f1116; border: 1px solid rgba(255,255,255,.06); }
.cs-scroll { scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.1) transparent; }
.cs-focus:focus-visible { outline: 2px solid var(--cs-accent); outline-offset: 2px; }
.cs-ghost { color: rgba(255,255,255,.55); transition: background-color .15s, color .15s; }
.cs-ghost:hover:not(:disabled) { background: rgba(255,255,255,.06); color: #fff; }
.cs-ghost:disabled { opacity: .35; cursor: default; }
.cs-primary { background: color-mix(in srgb, var(--cs-accent) 20%, transparent);
  border: 1px solid color-mix(in srgb, var(--cs-accent) 50%, transparent);
  color: color-mix(in srgb, var(--cs-accent) 35%, white); transition: background-color .15s; }
.cs-primary:hover:not(:disabled) { background: color-mix(in srgb, var(--cs-accent) 32%, transparent); }
.cs-primary:disabled { opacity: .35; cursor: default; }

@keyframes cs-rise { from { opacity: 0; transform: translateY(8px); } }
.cs-rise { animation: cs-rise .34s cubic-bezier(.2,.7,.2,1) backwards; }

@keyframes cs-leave { to { opacity: 0; transform: scale(.97); } }
.cs-leave { animation: cs-leave .32s ease forwards; pointer-events: none; }

@keyframes cs-expand { from { grid-template-rows: 0fr; opacity: 0; } }
.cs-expand { display: grid; grid-template-rows: 1fr; animation: cs-expand .42s cubic-bezier(.2,.7,.2,1); }

@keyframes cs-sheen {
  20% { border-color: var(--cs-accent);
        box-shadow: 0 0 22px -6px var(--cs-accent), inset 0 1px 0 rgba(255,255,255,.08); }
}
.cs-sheen { animation: cs-sheen 1.3s ease .2s; }

@keyframes cs-pulse {
  30% { background: color-mix(in srgb, var(--cs-accent) 28%, transparent);
        border-color: var(--cs-accent); }
}
.cs-pulse { animation: cs-pulse .9s ease .45s 2; }

@keyframes cs-blink { 50% { opacity: 0; } }
@keyframes cs-caret-out { from { opacity: 1; } to { opacity: 0; width: 0; margin: 0; } }
.cs-caret { display: inline-block; width: 2px; height: 1.05em; margin-left: 2px;
  vertical-align: text-bottom; border-radius: 1px; background: var(--cs-accent);
  animation: cs-blink 1s steps(1) infinite; }
.cs-caret-done { animation: cs-caret-out .35s ease forwards; }

@keyframes cs-eq { 50% { transform: scaleY(.35); } }
.cs-bar { width: 2px; border-radius: 2px; background: var(--cs-accent); transform-origin: center; }
.cs-breathing .cs-bar { animation: cs-eq 1.1s ease-in-out infinite; }

.cs-card { transition: transform .2s ease, border-color .2s ease, background-color .2s ease; }
.cs-card:hover { transform: translateY(-2px); background: rgba(255,255,255,.05);
  border-color: color-mix(in srgb, var(--cs-tint) 45%, transparent); }
.cs-arrow { opacity: 0; transform: translateX(-4px); transition: opacity .2s, transform .2s; }
.cs-card:hover .cs-arrow, .cs-card:focus-visible .cs-arrow { opacity: 1; transform: none; }

@media (prefers-reduced-motion: reduce) {
  .cs-root, .cs-root *, .cs-root *::before, .cs-root *::after {
    animation: none !important; transition: none !important; scroll-behavior: auto !important; }
  .cs-card:hover { transform: none; }
  .cs-caret-done { display: none; }
}
`;

/* ──────────────────────────────── Hooks ──────────────────────────────── */

const MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(MOTION_QUERY);
      mq.addEventListener("change", notify);
      return () => mq.removeEventListener("change", notify);
    },
    () => window.matchMedia(MOTION_QUERY).matches,
    () => false,
  );
}

/** Follows the bottom of the thread until the user scrolls up. */
function useStickToBottom(reduced: boolean, threadKey: number) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastTop = useRef(0);
  const prevCount = useRef(threadKey);
  const [detached, setDetached] = useState(false);

  const jump = useCallback(() => {
    stick.current = true;
    setDetached(false);
    const el = scrollRef.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [reduced]);

  const release = useCallback(() => {
    const el = scrollRef.current;
    if (!el || el.scrollHeight <= el.clientHeight) return;
    stick.current = false;
    setDetached(true);
  }, []);

  // A new turn (the user sent something) always re-attaches.
  useLayoutEffect(() => {
    if (threadKey > prevCount.current || threadKey === 0) jump();
    prevCount.current = threadKey;
  }, [threadKey, jump]);

  // Tokens, cards and status rows all change content height.
  useEffect(() => {
    const content = contentRef.current;
    const el = scrollRef.current;
    if (!content || !el) return;
    const observer = new ResizeObserver(() => {
      if (stick.current) {
        el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
      }
    });
    observer.observe(content);
    observer.observe(el);
    return () => observer.disconnect();
  }, [reduced]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Our own scrolling only moves downward, so upward movement is the user.
    if (distance < 40) {
      stick.current = true;
      setDetached(false);
    } else if (el.scrollTop < lastTop.current - 2) {
      release();
    }
    lastTop.current = el.scrollTop;
  };

  return { scrollRef, contentRef, detached, jump, release, onScroll };
}

/* ───────────────────────────── Small pieces ──────────────────────────── */

function HealthPill({
  health,
  model,
  onWarm,
}: {
  health: LlmHealth | null;
  model: string;
  onWarm?: () => void;
}) {
  let dot = "rgba(255,255,255,.3)";
  let label = "Checking…";
  let canWarm = false;

  if (health) {
    const name = health.provider === "groq" ? "groq" : model;
    if (!health.reachable) {
      dot = "#fb7185";
      label = "Offline";
    } else if (health.gpu_busy) {
      dot = "#fbbf24";
      label = "GPU busy (audio job)";
    } else if (health.model_loaded) {
      dot = "var(--cs-accent)";
      label = `${name} · Ready`;
    } else {
      label = `${name} · Standby`;
      canWarm = Boolean(onWarm);
    }
  }

  const className =
    "cs-panel flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11px] text-white/65";
  const inner = (
    <>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: dot }} />
      {label}
    </>
  );

  return canWarm ? (
    <button type="button" onClick={onWarm} title="Warm up model" className={`cs-focus ${className} hover:text-white`}>
      {inner}
    </button>
  ) : (
    <span role="status" className={className}>{inner}</span>
  );
}

function ClearButton({ onClear, disabled }: { onClear: () => void; disabled: boolean }) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 3000);
    return () => window.clearTimeout(t);
  }, [armed]);

  if (disabled && armed) setArmed(false);

  return (
    <button
      type="button"
      disabled={disabled}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) onClear();
        setArmed(!armed);
      }}
      className="cs-ghost cs-focus flex h-7 min-w-[76px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs"
      style={armed ? { color: "#fda4af", background: "rgba(244,63,94,.12)" } : undefined}
    >
      {armed ? <Check size={13} /> : <Trash2 size={13} />}
      {armed ? "Confirm?" : "Clear"}
    </button>
  );
}

function Avatar({ active }: { active: boolean }) {
  return (
    <div
      aria-hidden
      className={`cs-panel mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center gap-[2px] rounded-full ${active ? "cs-breathing" : ""}`}
    >
      {[8, 13, 10].map((h, i) => (
        <span key={i} className="cs-bar" style={{ height: h, animationDelay: `${i * 0.18}s` }} />
      ))}
    </div>
  );
}

function statusText(stage: TurnStage, model: string): string {
  switch (stage) {
    case "loading_model":
      return `Warming up ${model}...`;
    case "planning":
      return "Planning recipe changes...";
    case "gpu_busy":
      return "Waiting for GPU audio job...";
    default:
      return "Writing reply...";
  }
}

function StatusLine({ stage, model }: { stage: TurnStage; model: string }) {
  return (
    <p key={stage} role="status" className="cs-rise py-1 text-[13px] text-white/50">
      {statusText(stage, model)}
    </p>
  );
}

function Prose({ text, streaming }: { text: string; streaming: boolean }) {
  // Only messages that actually streamed get a caret to fade out.
  const [hadCaret, setHadCaret] = useState(streaming);
  if (streaming && !hadCaret) setHadCaret(true);

  return (
    <p className="whitespace-pre-wrap break-words py-0.5 text-sm leading-6 text-white/85">
      {text}
      {hadCaret && <span aria-hidden className={`cs-caret ${streaming ? "" : "cs-caret-done"}`} />}
    </p>
  );
}

/* ────────────────────────────── Recipe card ──────────────────────────── */

interface RecipeCardProps {
  recipe: RecipeVersion;
  active: boolean;
  fresh: boolean;
  busy: boolean;
  onRevert?: (versionId: string) => void;
  onPreview: (versionId: string) => void;
  onRender: (versionId: string) => void;
  onTweak: (versionId: string, params: Params) => void;
}

const DIFF_LIMIT = 8;

function RecipeCard({ recipe, active, fresh, busy, onRevert, onPreview, onRender, onTweak }: RecipeCardProps) {
  const [showAll, setShowAll] = useState(false);
  const metrics = keyMetrics(recipe.params);
  const diff = (recipe.diff ?? []).filter(
    (c) => Boolean(c && typeof c.param === "string" && c.param.length > 0),
  );
  const shown = showAll ? diff : diff.slice(0, DIFF_LIMIT);
  const title =
    recipe.preset_label ?? (recipe.preset_id ? humanize(recipe.preset_id) : "Custom recipe");
  const button = "cs-focus flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium";

  return (
    <div className={fresh ? "cs-expand" : ""}>
      <div className="min-h-0 overflow-hidden">
        <section
          aria-label={`Recipe: ${title}`}
          className={`cs-panel relative mt-2 overflow-hidden rounded-xl p-3 ${fresh ? "cs-sheen" : ""}`}
          style={active ? { borderColor: "color-mix(in srgb, var(--cs-accent) 32%, transparent)" } : undefined}
        >
          {active && (
            <span
              className="absolute right-0 top-0 flex h-6 items-center gap-1 rounded-bl-xl px-2.5 text-[10.5px] font-semibold"
              style={{ backgroundColor: "var(--cs-accent)", color: "#050608" }}
            >
              <Check size={11} strokeWidth={2.5} /> Active
            </span>
          )}
          <header className={`flex items-center gap-2 ${active ? "pr-16" : ""}`}>
            <SlidersHorizontal size={14} style={{ color: "var(--cs-accent)" }} />
            <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white/90">{title}</h3>
            {!active && onRevert && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onRevert(recipe.version_id)}
                className="cs-ghost cs-focus flex h-6 items-center gap-1 rounded-md px-2 text-[11px]"
              >
                <RotateCcw size={11} /> Restore
              </button>
            )}
          </header>

          {metrics.length > 0 && (
            <dl className="mt-2.5 flex flex-wrap gap-1.5">
              {metrics.map(([key, value]) => (
                <div key={key} className="flex items-baseline gap-1.5 rounded-lg bg-white/[0.04] px-2.5 py-1">
                  <dt className="text-[10px] text-white/45">{specFor(key).label}</dt>
                  <dd className="text-xs font-medium tabular-nums text-white/90">{formatValue(key, value)}</dd>
                </div>
              ))}
            </dl>
          )}

          {diff.length > 0 && (
            <ul aria-label="Changes" className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {shown.map((c) => (
                <li
                  key={c.param}
                  title={c.reason === "taste" ? "From your taste" : undefined}
                  className={`flex h-6 items-center gap-1 rounded-full border border-white/[0.08] px-2 text-[11px] tabular-nums ${fresh ? "cs-pulse" : ""}`}
                >
                  {c.reason === "taste" && (
                    <Sparkles size={10} aria-label="From your taste" style={{ color: "var(--cs-accent)" }} />
                  )}
                  <span className="text-white/55">{specFor(c.param).label}</span>
                  <span className="text-white/40">{formatValue(c.param, c.from, false)}</span>
                  <ArrowRight size={9} aria-label="to" className="text-white/30" />
                  <span className="font-medium text-white/90">{formatValue(c.param, c.to)}</span>
                </li>
              ))}
              {diff.length > DIFF_LIMIT && (
                <li>
                  <button type="button" onClick={() => setShowAll(!showAll)} className="cs-ghost cs-focus h-6 rounded-full px-2 text-[11px]">
                    {showAll ? "Show less" : `+${diff.length - DIFF_LIMIT} more`}
                  </button>
                </li>
              )}
            </ul>
          )}

          <footer className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => onPreview(recipe.version_id)} className={`cs-ghost ${button} bg-white/[0.06]`}>
              <Play size={12} /> Preview 30s
            </button>
            <button
              type="button"
              onClick={() => onRender(recipe.version_id)}
              style={{ backgroundColor: "var(--cs-accent)", color: "#050608" }}
              className={`${button} font-semibold transition duration-150 hover:brightness-110 active:scale-[0.98]`}
            >
              <Download size={12} /> Render Full
            </button>
            <button type="button" onClick={() => onTweak(recipe.version_id, recipe.params)} className={`cs-ghost ${button} ml-auto border border-white/[0.08]`}>
              <SlidersHorizontal size={12} style={{ color: "var(--cs-accent)" }} /> Tweak in Knobs
            </button>
          </footer>
        </section>
      </div>
    </div>
  );
}

/* ────────────────────────────── Empty state ──────────────────────────── */

function SilkWave({ id }: { id: string }) {
  return (
    <svg aria-hidden viewBox="0 0 320 90" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
      <defs>
        <linearGradient id={id} x1="0" x2="1">
          <stop offset="0" stopColor="var(--cs-tint)" stopOpacity="0" />
          <stop offset=".65" stopColor="var(--cs-tint)" stopOpacity=".45" />
          <stop offset="1" stopColor="var(--cs-tint)" stopOpacity=".05" />
        </linearGradient>
      </defs>
      {[0, 7, 14].map((dy, i) => (
        <path
          key={dy}
          d={`M0 ${76 + dy} C 70 ${56 + dy}, 130 ${94 - dy}, 200 ${74 + dy / 2} S 290 ${44 + dy}, 320 ${52 + dy}`}
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth="1"
          opacity={1 - i * 0.3}
        />
      ))}
    </svg>
  );
}

function EmptyState({
  props,
  leaving,
}: {
  props: ChatStudioProps;
  leaving: boolean;
}) {
  const { trackTitle, trackArtist, trackBpm, trackKey, starters, mood, onSelectStarter, isStreaming } = props;
  const meta = [trackArtist, trackBpm ? `${Math.round(trackBpm)} BPM` : null, trackKey, "English or Hinglish"]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={`cs-scroll absolute inset-0 z-10 overflow-y-auto ${leaving ? "cs-leave" : ""}`} inert={leaving}>
      <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center px-5 py-6">
        <h2 className="cs-rise text-balance text-center text-xl font-semibold tracking-tight text-white/95">
          Ready to remix {trackTitle}
        </h2>
        <p className="cs-rise mt-1.5 text-center text-xs text-white/45">{meta}</p>
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {starters.slice(0, 4).map((s, i) => {
            const cardMood = s.mood ?? mood;
            const Icon = MOOD_ICON[cardMood];
            const tint = s.mood ? MOOD_PALETTE[s.mood].accent : "var(--cs-accent)";
            return (
              <div key={s.id} className="cs-rise" style={{ animationDelay: `${80 + i * 55}ms` }}>
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => onSelectStarter(s)}
                  className="cs-card cs-panel cs-focus relative flex h-full w-full items-center gap-3 overflow-hidden rounded-2xl p-4 text-left disabled:opacity-50"
                  style={{ "--cs-tint": tint } as CSSProperties}
                >
                  <SilkWave id={`cs-silk-${i}`} />
                  <Icon size={18} className="relative shrink-0" style={{ color: tint }} />
                  <span className="relative min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-white/90">{s.title}</span>
                    <span className="block truncate text-xs text-white/50">{s.subtitle}</span>
                  </span>
                  <ArrowRight size={14} className="cs-arrow relative shrink-0 text-white/70" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────── Composer ────────────────────────────── */

interface ComposerProps {
  isStreaming: boolean;
  lastPrompt: string;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  onSend: (text: string) => void;
  onCancel?: () => void;
  onImportRecipe?: (file: File) => void;
  importingRecipe?: boolean;
  importError?: string | null;
}

function Composer({
  isStreaming,
  lastPrompt,
  inputRef,
  onSend,
  onCancel,
  onImportRecipe,
  importingRecipe = false,
  importError = null,
}: ComposerProps) {
  const [draft, setDraft] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canSend = draft.trim().length > 0 && !isStreaming;
  const canImport = Boolean(onImportRecipe) && !isStreaming && !importingRecipe;

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const max = 3 * 20 + 16; // three 20px lines plus padding
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, [draft, inputRef]);

  const send = () => {
    if (!canSend) return;
    onSend(draft.trim());
    setDraft("");
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return; // IME (e.g. Hindi transliteration)
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    } else if (e.key === "ArrowUp" && !draft && lastPrompt) {
      e.preventDefault();
      setDraft(lastPrompt);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4">
      {importError && (
        <p role="alert" className="mb-1.5 px-1 text-[11px] text-rose-300">
          {importError}
        </p>
      )}
      <div className="cs-panel flex items-end gap-2 rounded-2xl p-1.5 transition-colors focus-within:![border-color:color-mix(in_srgb,var(--cs-accent)_45%,transparent)]">
        {onImportRecipe && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) onImportRecipe(file);
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!canImport}
              title="Import recipe JSON"
              aria-label="Import recipe JSON"
              style={
                canImport
                  ? { backgroundColor: "var(--cs-accent)", color: "#050607" }
                  : { backgroundColor: "#1a1d24", color: "rgba(255,255,255,0.35)" }
              }
              className="cs-focus flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-all hover:brightness-110 active:scale-95 disabled:cursor-default"
            >
              <Plus size={17} strokeWidth={2.75} />
            </button>
          </>
        )}
        <textarea
          ref={inputRef}
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="Message the remix assistant"
          placeholder="Describe a vibe or tweak (English / Hinglish)..."
          className={`cs-scroll min-w-0 flex-1 resize-none bg-transparent py-2 text-sm leading-5 text-white/90 outline-none placeholder:text-white/35 ${onImportRecipe ? "pl-1" : "pl-2"}`}
          style={{ caretColor: "var(--cs-accent)" }}
        />
        <button
          type="button"
          onClick={isStreaming ? onCancel : send}
          disabled={isStreaming ? !onCancel : !canSend}
          aria-label={isStreaming ? "Stop generating" : "Send message"}
          title={isStreaming ? "Stop (Esc)" : "Send (Enter)"}
          style={
            (isStreaming ? Boolean(onCancel) : canSend)
              ? { backgroundColor: "var(--cs-accent)", color: "#050607" }
              : { backgroundColor: "#1a1d24", color: "rgba(255,255,255,0.35)" }
          }
          className="cs-focus flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-all hover:brightness-110 active:scale-95 disabled:cursor-default"
        >
          <span key={isStreaming ? "stop" : "send"} className="cs-rise flex">
            {isStreaming ? (
              <Square size={13} strokeWidth={2.5} fill="currentColor" />
            ) : (
              <ArrowUp size={17} strokeWidth={2.75} />
            )}
          </span>
        </button>
      </div>
    </div>
  );
}

/* ────────────────────────────── ChatStudio ───────────────────────────── */

export function ChatStudio(props: ChatStudioProps) {
  const {
    mood, accentColor, health, messages, activeVersionId, turnStage, isStreaming,
    onSendMessage, onCancelStream, onRetryLast, onUndo, onClearChat,
    onRevertToVersion, onPreview30s, onRenderFull, onTweakInKnobs,
    onImportRecipe, importingRecipe, importError, onWarmModel,
    localModelName = "qwen3:4b",
    bottomInset = 24,
  } = props;

  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Messages present at mount don't replay their reveal effects (e.g. tab switches).
  const [initialIds] = useState(() => new Set(messages.map((m) => m.id)));

  // Keep the empty state mounted long enough to fade out.
  const isEmpty = messages.length === 0;
  const [wasEmpty, setWasEmpty] = useState(isEmpty);
  const [leaving, setLeaving] = useState(false);
  if (isEmpty !== wasEmpty) {
    setWasEmpty(isEmpty);
    setLeaving(!isEmpty && !reduced);
  }
  useEffect(() => {
    if (!leaving) return;
    const t = window.setTimeout(() => setLeaving(false), 330);
    return () => window.clearTimeout(t);
  }, [leaving]);

  const userTurns = messages.filter((m) => m.role === "user");
  const { scrollRef, contentRef, detached, jump, release, onScroll } =
    useStickToBottom(reduced, userTurns.length);

  // "/" focuses the composer from anywhere while this tab is visible.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!rootRef.current?.getClientRects().length) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const last = messages.at(-1);
  const stageActive = turnStage !== "idle";
  const activeRecipe = messages.find((m) => m.recipe?.version_id === activeVersionId)?.recipe;
  const canUndo = Boolean(onUndo && activeRecipe?.parent_id && !isStreaming);
  // The turn has started but the parent hasn't added the assistant message yet.
  const awaitingReply = stageActive && last?.role === "user";
  const palette = MOOD_PALETTE[mood];
  const activeAccent = accentColor ?? palette.accent;

  return (
    <div
      ref={rootRef}
      className="cs-root flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent text-white antialiased"
      style={{ "--cs-accent": activeAccent, "--cs-deep": palette.deep, paddingBottom: bottomInset } as CSSProperties}
      onKeyDown={(e) => {
        if (e.key === "Escape" && isStreaming) onCancelStream?.();
      }}
    >
      <style>{STYLES}</style>

      <header className="flex h-10 shrink-0 items-center gap-2.5 border-b border-white/[0.06] px-1">
        <span className="truncate text-[13px] font-semibold tracking-wide text-white/90">Sound Buddy</span>
        <HealthPill health={health} model={localModelName} onWarm={onWarmModel} />
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="cs-ghost cs-focus flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs"
          >
            <Undo2 size={13} /> Undo
          </button>
          {onClearChat && <ClearButton onClear={onClearChat} disabled={isEmpty || isStreaming} />}
        </div>
      </header>

      <div className="relative min-h-0 flex-1">
        {(isEmpty || leaving) && <EmptyState props={props} leaving={leaving} />}

        <div
          ref={scrollRef}
          onScroll={onScroll}
          onWheel={(e) => e.deltaY < 0 && release()}
          role="log"
          aria-label="Remix conversation"
          aria-busy={isStreaming}
          className="cs-scroll absolute inset-0 overflow-y-auto"
        >
          <div ref={contentRef} className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-5">
            {messages.map((m, i) => {
              const fresh = !initialIds.has(m.id);
              const delay = fresh ? 0 : Math.min(i, 6) * 40;

              if (m.role === "user") {
                return (
                  <div key={m.id} className="cs-rise flex justify-end" style={{ animationDelay: `${delay}ms` }}>
                    <p
                      className="max-w-[78%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border px-3.5 py-2 text-sm leading-6 text-white/95"
                      style={{
                        backgroundColor: "color-mix(in srgb, var(--cs-accent) 14%, #12151d)",
                        borderColor: "color-mix(in srgb, var(--cs-accent) 28%, #1e2330)",
                      }}
                    >
                      {m.content}
                    </p>
                  </div>
                );
              }

              const isLast = i === messages.length - 1;
              const streaming = m.status === "streaming";

              return (
                <div key={m.id} className="cs-rise flex gap-3" style={{ animationDelay: `${delay}ms` }}>
                  <Avatar active={isLast && stageActive} />
                  <div className="min-w-0 flex-1">
                    {m.content ? (
                      <Prose text={m.content} streaming={streaming} />
                    ) : (
                      streaming && <StatusLine stage={turnStage} model={localModelName} />
                    )}

                    {m.recipe && (
                      <RecipeCard
                        key={m.recipe.version_id}
                        recipe={m.recipe}
                        active={m.recipe.version_id === activeVersionId}
                        fresh={fresh && !reduced}
                        busy={isStreaming}
                        onRevert={onRevertToVersion}
                        onPreview={onPreview30s}
                        onRender={onRenderFull}
                        onTweak={onTweakInKnobs}
                      />
                    )}

                    {m.error && (
                      <div role="alert" className="mt-2 flex items-center gap-2 rounded-xl border border-rose-400/20 bg-rose-400/[0.06] px-3 py-2 text-xs text-rose-100/80">
                        <AlertCircle size={14} className="shrink-0 text-rose-300/80" />
                        <span className="min-w-0 flex-1">{m.error.message}</span>
                        {/* Only the last turn can be retried: onRetryLast takes no id. */}
                        {m.error.retryable && isLast && onRetryLast && (
                          <button type="button" onClick={onRetryLast} disabled={isStreaming} className="cs-ghost cs-focus flex h-6 shrink-0 items-center gap-1 rounded-md px-2 font-medium">
                            <RotateCcw size={11} /> Retry
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {awaitingReply && (
              <div className="cs-rise flex gap-3">
                <Avatar active />
                <StatusLine stage={turnStage} model={localModelName} />
              </div>
            )}
          </div>
        </div>

        {detached && !isEmpty && (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center">
            <button type="button" onClick={jump} className="cs-rise cs-surface cs-focus pointer-events-auto flex h-7 items-center gap-1.5 rounded-full px-3 text-[11px] text-white/80">
              <ArrowDown size={12} /> Jump to latest
            </button>
          </div>
        )}
      </div>

      <div className="shrink-0 pt-2">
        <Composer
          inputRef={inputRef}
          isStreaming={isStreaming}
          lastPrompt={userTurns.at(-1)?.content ?? ""}
          onSend={onSendMessage}
          onCancel={onCancelStream}
          onImportRecipe={onImportRecipe}
          importingRecipe={importingRecipe}
          importError={importError}
        />
      </div>
    </div>
  );
}

