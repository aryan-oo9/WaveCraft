import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

/* ────────────────────────────────────────────────────────────────────────────
 * Types
 * ──────────────────────────────────────────────────────────────────────────── */

export type TapeReelStage = "idle" | "starting" | "processing" | "finalizing" | "completed" | "error";

export interface TapeReelToastProps {
  open: boolean;
  stage: TapeReelStage;
  /** 0..100 */
  progress: number;
  title: string;
  /** In the error stage this is the error message. */
  subtitle?: string;
  accentColor?: string;
  autoDismissMs?: number;
  queuedCount?: number;
  onDismiss?: () => void;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Geometry (SVG units equal CSS pixels: the drawing is 392 × 72)
 * ──────────────────────────────────────────────────────────────────────────── */

interface Point {
  x: number;
  y: number;
}

const REEL_LEFT: Point = { x: 36, y: 33 };
const REEL_RIGHT: Point = { x: 356, y: 33 };
const ROLLER_LEFT: Point = { x: 74, y: 61 };
const ROLLER_RIGHT: Point = { x: 318, y: 61 };
const ROLLER_R = 4;
const FLANGE_R = 22.5;
const R_MIN = 9.5;
const R_MAX = 26;
const SCREWS: ReadonlyArray<Point> = [
  { x: 8, y: 8 },
  { x: 384, y: 8 },
  { x: 8, y: 64 },
  { x: 384, y: 64 },
];

const fmt = (n: number): string => n.toFixed(3);

const polar = (c: Point, r: number, deg: number): Point => {
  const a = (deg * Math.PI) / 180;
  return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
};

/** Angle (radians) of the outward normal of the lower tangent shared by a spool and a roller. */
function tangentAngle(spool: Point, spoolR: number, roller: Point, side: 1 | -1): number {
  const dx = roller.x - spool.x;
  const dy = roller.y - spool.y;
  return Math.atan2(dy, dx) + side * Math.acos((spoolR - ROLLER_R) / Math.hypot(dx, dy));
}

/** Left spool → under left roller → across capstan → under right roller → right spool. */
function tapePath(leftR: number, rightR: number): string {
  const a = tangentAngle(REEL_LEFT, leftR, ROLLER_LEFT, 1);
  const b = tangentAngle(REEL_RIGHT, rightR, ROLLER_RIGHT, -1);
  const on = (c: Point, r: number, angle: number) => `${fmt(c.x + r * Math.cos(angle))} ${fmt(c.y + r * Math.sin(angle))}`;
  const bottom = ROLLER_LEFT.y + ROLLER_R;

  return [
    `M ${on(REEL_LEFT, leftR, a)}`,
    `L ${on(ROLLER_LEFT, ROLLER_R, a)}`,
    `A ${ROLLER_R} ${ROLLER_R} 0 0 0 ${ROLLER_LEFT.x} ${bottom}`,
    `L ${ROLLER_RIGHT.x} ${bottom}`,
    `A ${ROLLER_R} ${ROLLER_R} 0 0 0 ${on(ROLLER_RIGHT, ROLLER_R, b)}`,
    `L ${on(REEL_RIGHT, rightR, b)}`,
  ].join(" ");
}

/** Flange disc with three annular cutouts (use with fill-rule evenodd). */
function cutoutPath(c: Point, start: number): string {
  const inner = 9.2;
  const outer = 18.8;
  const span = 82;
  const p = (r: number, deg: number) => {
    const q = polar(c, r, deg);
    return `${fmt(q.x)} ${fmt(q.y)}`;
  };
  return `M ${p(outer, start)} A ${outer} ${outer} 0 0 1 ${p(outer, start + span)} L ${p(inner, start + span)} A ${inner} ${inner} 0 0 0 ${p(inner, start)} Z`;
}

/* Spokes point at -90°, 30° and 150°. */
const CUTOUT_STARTS = [-71, 49, 169] as const;

/* ────────────────────────────────────────────────────────────────────────────
 * Styles
 * ──────────────────────────────────────────────────────────────────────────── */

const STYLES = `
@keyframes trt-spin { to { transform: rotate(-360deg); } }
@keyframes trt-sheen { from { stroke-dashoffset: 0.14; } to { stroke-dashoffset: -1; } }
@keyframes trt-led { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
@keyframes trt-pop { 0% { transform: scale(0.75); opacity: 0; } 65% { transform: scale(1.05); opacity: 1; } 100% { transform: scale(1); opacity: 1; } }

.trt-shell {
  transition: transform 260ms cubic-bezier(0.22,1,0.36,1), opacity 260ms cubic-bezier(0.22,1,0.36,1),
    visibility 260ms, border-color 300ms ease, box-shadow 300ms ease;
}
.trt-reel { animation: trt-spin 1.4s linear infinite; }
.trt-pack { transition: r 220ms ease-out; }
.trt-tape { transition: d 220ms ease-out, stroke-dashoffset 650ms ease-in-out, opacity 300ms ease; }
.trt-sheen { transition: d 220ms ease-out; animation: trt-sheen 2.2s linear infinite; }
.trt-led { animation: trt-led 1.2s ease-in-out infinite; }
.trt-pop { animation: trt-pop 320ms cubic-bezier(0.22,1,0.36,1) both; }

@media (prefers-reduced-motion: reduce) {
  .trt-shell, .trt-pack, .trt-tape, .trt-sheen { transition: none !important; }
  .trt-reel, .trt-led, .trt-pop { animation: none !important; }
  .trt-sheen { display: none; }
}
`;

/* ────────────────────────────────────────────────────────────────────────────
 * Reel drawing
 * ──────────────────────────────────────────────────────────────────────────── */

/* `d` and `r` are set as attributes (all engines) and as CSS (so Chromium and Firefox can tween them). */
const radiusStyle = (r: number): CSSProperties => ({ r: `${fmt(r)}px` });
const pathStyle = (d: string): CSSProperties => ({ d: `path("${d}")` });

function TapePack({ c, r, fill }: { c: Point; r: number; fill: string }) {
  return (
    <circle className="trt-pack" cx={c.x} cy={c.y} r={r} style={radiusStyle(r)} fill={fill} stroke="#4d311b" strokeWidth="0.8" />
  );
}

interface FlangeProps {
  c: Point;
  uid: string;
  spinRef: (node: SVGGElement | null) => void;
}

function Flange({ c, uid, spinRef }: FlangeProps) {
  const holes = CUTOUT_STARTS.map((start) => cutoutPath(c, start));
  const disc = `M ${c.x - FLANGE_R} ${c.y} a ${FLANGE_R} ${FLANGE_R} 0 1 0 ${FLANGE_R * 2} 0 a ${FLANGE_R} ${FLANGE_R} 0 1 0 ${-FLANGE_R * 2} 0 Z`;
  const arc = (r: number, from: number, to: number) => {
    const a = polar(c, r, from);
    const b = polar(c, r, to);
    return `M ${fmt(a.x)} ${fmt(a.y)} A ${r} ${r} 0 0 1 ${fmt(b.x)} ${fmt(b.y)}`;
  };

  return (
    <g>
      <g ref={spinRef} className="trt-reel" style={{ transformOrigin: `${c.x}px ${c.y}px` }}>
        <path d={`${disc} ${holes.join(" ")}`} fillRule="evenodd" fill={`url(#${uid}-metal)`} />
        {holes.map((d) => (
          <path key={d} d={d} fill="none" stroke="#2a2f38" strokeWidth="1" strokeLinejoin="round" />
        ))}
        <circle cx={c.x} cy={c.y} r={FLANGE_R - 0.4} fill="none" stroke="#d4d8df" strokeOpacity="0.55" strokeWidth="0.6" />
        <circle cx={c.x} cy={c.y} r="20.6" fill="none" stroke="#2a2f38" strokeOpacity="0.35" strokeWidth="0.5" />
        {/* brushed spindle hub */}
        <circle cx={c.x} cy={c.y} r="7.6" fill={`url(#${uid}-hub)`} stroke="#2a2f38" strokeWidth="0.8" />
        <circle cx={c.x} cy={c.y} r="5.4" fill="none" stroke="#d4d8df" strokeOpacity="0.3" strokeWidth="0.5" />
        <circle cx={c.x} cy={c.y} r="3.1" fill="#12151c" stroke="#7b828e" strokeWidth="0.7" />
        {[-90, 30, 150].map((deg) => {
          const q = polar(c, 5.2, deg);
          return <circle key={deg} cx={q.x} cy={q.y} r="0.9" fill="#2a2f38" />;
        })}
      </g>
      {/* Light stays put while the metal turns underneath it. */}
      <path d={arc(21, 195, 255)} fill="none" stroke="#fff" strokeOpacity="0.45" strokeWidth="1.6" strokeLinecap="round" />
      <path d={arc(21, 20, 65)} fill="none" stroke="#fff" strokeOpacity="0.18" strokeWidth="1.6" strokeLinecap="round" />
      <path d={arc(6.4, 200, 280)} fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="0.9" strokeLinecap="round" />
    </g>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * Motion hooks
 * ──────────────────────────────────────────────────────────────────────────── */

function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setReduced(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced;
}

/**
 * Eases the CSS spin animation's playbackRate toward a target, so speed changes
 * never make the spokes jump. Rate 1 = 1.4s per turn, 0.5 = 2.8s.
 */
function useReelMotor(target: number, tauMs: number, reduced: boolean) {
  const reels = useRef<Array<SVGGElement | null>>([]);
  const rate = useRef(0);

  useLayoutEffect(() => {
    const animations = reels.current.flatMap((node) => node?.getAnimations() ?? []);
    const apply = (value: number) => {
      rate.current = value;
      animations.forEach((animation) => {
        animation.playbackRate = value;
      });
    };

    if (tauMs === 0 || reduced) {
      apply(reduced ? 0 : target);
      return;
    }

    apply(rate.current);
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.max(0, now - last);
      last = now;
      const next = rate.current + (target - rate.current) * (1 - Math.exp(-dt / tauMs));
      if (Math.abs(target - next) < 0.01) {
        apply(target);
        return;
      }
      apply(next);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, tauMs, reduced]);

  return reels;
}

function useTweenedPercent(target: number, durationMs: number, reduced: boolean): number {
  const [display, setDisplay] = useState(target);
  const currentRef = useRef(target);

  useEffect(() => {
    if (reduced || target <= currentRef.current) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const from = currentRef.current;
    const start = performance.now();
    let frame = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.min(target, Math.round(from + (target - from) * eased));
      currentRef.current = next;
      setDisplay(next);
      if (t < 1 && next < target) {
        frame = requestAnimationFrame(tick);
      } else {
        currentRef.current = target;
        setDisplay(target);
      }
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs, reduced]);

  return display;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Component
 * ──────────────────────────────────────────────────────────────────────────── */

export function TapeReelToast({
  open,
  stage: stageProp,
  progress: progressProp,
  title: titleProp,
  subtitle: subtitleProp,
  accentColor = "#10b981",
  autoDismissMs = 1800,
  queuedCount = 0,
  onDismiss,
}: TapeReelToastProps) {
  const uid = `trt${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const reduced = useReducedMotion();

  // Hold the last open content, so the exit animation doesn't change if the parent resets its state.
  const [held, setHeld] = useState({ stage: stageProp, progress: progressProp, title: titleProp, subtitle: subtitleProp });
  if (
    open &&
    (held.stage !== stageProp ||
      !Object.is(held.progress, progressProp) ||
      held.title !== titleProp ||
      held.subtitle !== subtitleProp)
  ) {
    setHeld({ stage: stageProp, progress: progressProp, title: titleProp, subtitle: subtitleProp });
  }
  const { stage, progress, title, subtitle } = open
    ? { stage: stageProp, progress: progressProp, title: titleProp, subtitle: subtitleProp }
    : held;

  const completed = stage === "completed";
  const failed = stage === "error";
  const winding = stage === "processing" || stage === "finalizing";
  const active = winding || stage === "starting";
  const threaded = active || failed;

  /* Area-conserving spool radii. */
  const safe = completed ? 100 : Number.isFinite(progress) ? progress : 0;
  const p = Math.min(100, Math.max(0, safe)) / 100;
  const leftR = Math.sqrt(R_MIN * R_MIN + (1 - p) * (R_MAX * R_MAX - R_MIN * R_MIN));
  const rightR = Math.sqrt(R_MIN * R_MIN + p * (R_MAX * R_MAX - R_MIN * R_MIN));
  const d = tapePath(leftR, rightR);

  /* Reel motor: error stops dead, completion coasts, everything else eases. */
  const speed = !open ? 0 : stage === "finalizing" ? 0.5 : active ? 1 : 0;
  const tau = failed ? 0 : completed ? 420 : 260;
  const reels = useReelMotor(speed, tau, reduced);

  /* Enter transition also on first mount. */
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const visible = open && mounted;

  /* Auto-dismiss, paused while hovered. */
  const [hovered, setHovered] = useState(false);
  if (!open && hovered) setHovered(false);
  const remaining = useRef<number | null>(autoDismissMs);
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  });
  useEffect(() => {
    remaining.current = autoDismissMs;
  }, [open, stage, autoDismissMs]);
  useEffect(() => {
    if (!open || !completed || hovered || remaining.current === null) return;
    const startedAt = performance.now();
    const timer = window.setTimeout(() => {
      remaining.current = null;
      dismissRef.current?.();
    }, remaining.current);
    return () => {
      window.clearTimeout(timer);
      if (remaining.current !== null) {
        remaining.current = Math.max(0, remaining.current - (performance.now() - startedAt));
      }
    };
  }, [open, completed, hovered, autoDismissMs]);

  const cleanTitle = title.replace(/[✓✔✅]\uFE0F?/g, "").trim();
  const percent = Math.round(p * 100);
  const displayPercent = useTweenedPercent(percent, 250, reduced);
  const led = failed ? "#f43f5e" : completed ? accentColor : active ? "#f59e0b" : "#3a3f49";

  const shellStyle: CSSProperties = {
    background: "linear-gradient(180deg, #12151c 0%, #0a0c10 45%, #08090c 100%)",
    borderColor: completed ? accentColor : failed ? "rgba(244,63,94,0.5)" : "rgba(255,255,255,0.1)",
    boxShadow: [
      "0 18px 40px -12px rgba(0,0,0,0.85)",
      "0 4px 12px rgba(0,0,0,0.5)",
      "inset 0 1px 0 rgba(255,255,255,0.05)",
      completed
        ? `0 0 16px color-mix(in srgb, ${accentColor} 50%, transparent)`
        : "0 0 16px transparent",
    ].join(", "),
  };

  return (
    <div className="pointer-events-none fixed left-1/2 top-[68px] z-50 -translate-x-1/2">
      <style href="wavecraft-tape-reel-toast" precedence="default">{STYLES}</style>

      <div
        inert={!open}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        style={{
          ...shellStyle,
          transform: visible || reduced ? "translateY(0) scale(1)" : "translateY(-14px) scale(0.96)",
          opacity: visible ? 1 : 0,
          visibility: visible ? "visible" : "hidden",
        }}
        className={`trt-shell relative h-[72px] w-[392px] rounded-2xl border ${open ? "pointer-events-auto" : ""}`}
      >
        <svg
          viewBox="0 0 392 72"
          width="392"
          height="72"
          aria-hidden="true"
          className="pointer-events-none absolute -left-px -top-px"
        >
          <defs>
            <radialGradient id={`${uid}-metal`}>
              <stop offset="0.3" stopColor="#7b828e" />
              <stop offset="0.55" stopColor="#d4d8df" />
              <stop offset="0.78" stopColor="#8d949f" />
              <stop offset="0.9" stopColor="#c3c8d0" />
              <stop offset="1" stopColor="#5c636f" />
            </radialGradient>
            <linearGradient id={`${uid}-hub`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#d4d8df" />
              <stop offset="0.5" stopColor="#7b828e" />
              <stop offset="1" stopColor="#2a2f38" />
            </linearGradient>
            <linearGradient id={`${uid}-steel`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#8b919c" />
              <stop offset="0.45" stopColor="#4a505b" />
              <stop offset="1" stopColor="#2a2f38" />
            </linearGradient>
            {[REEL_LEFT, REEL_RIGHT].map((c, i) => (
              <radialGradient
                key={c.x}
                id={`${uid}-bronze${i}`}
                gradientUnits="userSpaceOnUse"
                cx={c.x}
                cy={c.y}
                r="3.2"
                spreadMethod="repeat"
              >
                <stop offset="0" stopColor="#6e482b" />
                <stop offset="0.45" stopColor="#9b6940" />
                <stop offset="0.75" stopColor="#6e482b" />
                <stop offset="1" stopColor="#4d311b" />
              </radialGradient>
            ))}
          </defs>

          {/* chassis screws */}
          {SCREWS.map((s) => (
            <g key={`${s.x}-${s.y}`}>
              <circle cx={s.x} cy={s.y} r="2.4" fill={`url(#${uid}-hub)`} />
              <path d={`M ${s.x - 1.3} ${s.y + 0.8} L ${s.x + 1.3} ${s.y - 0.8}`} stroke="#12151c" strokeWidth="0.8" />
            </g>
          ))}

          {/* recessed reel wells, then tape packs */}
          {[REEL_LEFT, REEL_RIGHT].map((c) => (
            <circle key={c.x} cx={c.x} cy={c.y} r={R_MAX + 0.8} fill="#050609" stroke="#fff" strokeOpacity="0.05" />
          ))}
          <TapePack c={REEL_LEFT} r={leftR} fill={`url(#${uid}-bronze0)`} />
          <TapePack c={REEL_RIGHT} r={rightR} fill={`url(#${uid}-bronze1)`} />

          {/* capstan plate */}
          <rect x="138" y="60.5" width="116" height="8.5" rx="2.5" fill={`url(#${uid}-steel)`} />
          {[144, 248].map((x) => (
            <circle key={x} cx={x} cy="64.7" r="2" fill="#2a2f38" stroke="#b4bac4" strokeWidth="0.7" />
          ))}

          {/* guide rollers */}
          {[ROLLER_LEFT, ROLLER_RIGHT].map((c) => (
            <g key={c.x}>
              <circle cx={c.x} cy={c.y} r={ROLLER_R} fill={`url(#${uid}-hub)`} />
              <circle cx={c.x} cy={c.y} r="1.3" fill="#12151c" />
            </g>
          ))}

          {/* bronze tape: under the front flanges, over rollers and capstan */}
          <path
            className="trt-tape"
            d={d}
            style={{ ...pathStyle(d), opacity: failed ? 0.25 : threaded ? 1 : 0 }}
            fill="none"
            stroke="#9b6940"
            strokeWidth="2"
            strokeLinejoin="round"
            pathLength={1}
            strokeDasharray="1 1"
            strokeDashoffset={threaded || completed ? 0 : 1}
          />
          {winding && (
            <path
              className="trt-sheen"
              d={d}
              style={pathStyle(d)}
              fill="none"
              stroke="#f2c89a"
              strokeOpacity="0.55"
              strokeWidth="1.2"
              strokeLinecap="round"
              pathLength={1}
              strokeDasharray="0.14 2"
            />
          )}

          <Flange
            c={REEL_LEFT}
            uid={uid}
            spinRef={(node) => {
              reels.current[0] = node;
            }}
          />
          <Flange
            c={REEL_RIGHT}
            uid={uid}
            spinRef={(node) => {
              reels.current[1] = node;
            }}
          />

          {/* pinhole status LED */}
          <circle cx="374" cy="65" r="2.8" fill="#050609" />
          <circle
            className={active ? "trt-led" : undefined}
            cx="374"
            cy="65"
            r="2"
            fill={led}
            style={{ filter: stage === "idle" ? undefined : `drop-shadow(0 0 2.5px ${led})` }}
          />
        </svg>

        {/* centre readout */}
        <div className="absolute bottom-[13px] left-[66px] right-[66px] top-[5px] flex flex-col justify-center text-center">
          <div role={failed ? "alert" : "status"} className="min-w-0">
            <div className="flex h-[18px] items-center gap-2">
              <span aria-hidden="true" className="h-px min-w-3 flex-1 bg-white/[0.12]" />
              {completed && (
                <svg viewBox="0 0 16 16" className="trt-pop size-3.5 shrink-0" aria-hidden="true">
                  <circle cx="8" cy="8" r="8" fill={accentColor} />
                  <path d="m4.4 8.3 2.4 2.4 4.8-5" fill="none" stroke="#06120d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              {failed && (
                <svg viewBox="0 0 16 16" className="size-3.5 shrink-0" aria-hidden="true">
                  <circle cx="8" cy="8" r="7" fill="none" stroke="#f43f5e" strokeWidth="1.6" />
                  <path d="M8 4.5v4.2M8 11.2v.3" stroke="#f43f5e" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              )}
              <p className="min-w-0 truncate text-[11px] font-semibold uppercase leading-none tracking-[0.14em] text-zinc-100">
                {cleanTitle}
              </p>
              <span aria-hidden="true" className="h-px min-w-3 flex-1 bg-white/[0.12]" />
              {failed && (
                <button
                  type="button"
                  aria-label="Dismiss"
                  onClick={onDismiss}
                  className="-ml-1 grid size-[18px] shrink-0 place-items-center rounded-md text-sm leading-none text-zinc-400 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-rose-500"
                >
                  ×
                </button>
              )}
            </div>
            <div className="mt-0.5 flex items-baseline justify-center gap-2 text-[11px] leading-4">
              {subtitle && (
                <p title={subtitle} className={`min-w-0 truncate ${failed ? "text-rose-300" : "text-zinc-400"}`}>
                  {subtitle}
                </p>
              )}
              {active && (
                <span aria-hidden="true" className="shrink-0 text-[10.5px] tabular-nums text-zinc-200">
                  {displayPercent}%
                </span>
              )}
              {queuedCount > 0 && !completed && !failed && (
                <span
                  className="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-medium tabular-nums"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${accentColor} 18%, transparent)`,
                    color: accentColor,
                  }}
                >
                  +{queuedCount} queued
                </span>
              )}
            </div>
          </div>
          {active && (
            <span
              role="progressbar"
              aria-label={cleanTitle}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="sr-only"
            />
          )}
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════════════════════════════════════
 * SAMPLE HARNESS (commented out, so no mock data reaches the bundle)
 * Copy into TapeReelToast.demo.tsx and remove the comment markers.
 * ════════════════════════════════════════════════════════════════════════════

import { useEffect, useState } from "react";
import { TapeReelToast } from "./TapeReelToast";
import type { TapeReelStage } from "./TapeReelToast";

const stageFor = (value: number): TapeReelStage =>
  value <= 0 ? "idle" : value <= 10 ? "starting" : value <= 90 ? "processing" : value < 100 ? "finalizing" : "completed";

export default function TapeReelToastDemo() {
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setProgress((v) => Math.min(100, v + 1)), 80);
    return () => window.clearInterval(timer);
  }, [running]);

  const stage: TapeReelStage = failed ? "error" : stageFor(progress);
  const start = () => {
    setProgress(0);
    setFailed(false);
    setOpen(true);
    setRunning(true);
  };

  return (
    <div className="min-h-screen bg-black p-4 text-sm text-white">
      <button type="button" onClick={start} className="mr-3 rounded border border-white/20 px-3 py-1">
        Run job
      </button>
      <button
        type="button"
        onClick={() => {
          setFailed(true);
          setRunning(false);
          setOpen(true);
        }}
        className="rounded border border-white/20 px-3 py-1"
      >
        Fail job
      </button>
      <TapeReelToast
        open={open}
        stage={stage}
        progress={progress}
        title={stage === "completed" ? "Stems Extracted" : stage === "error" ? "Extraction Failed" : "Extracting Stems"}
        subtitle={
          stage === "completed"
            ? "4 tracks ready · Vocals, Drums, Bass, Other"
            : stage === "error"
              ? "Audio engine stopped responding"
              : "Separating vocals, drums, bass…"
        }
        onDismiss={() => {
          setOpen(false);
          setRunning(false);
        }}
      />
    </div>
  );
}

 * ════════════════════════════════════════════════════════════════════════════ */
