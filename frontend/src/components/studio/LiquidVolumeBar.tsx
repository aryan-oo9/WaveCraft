import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";

export type VinylMood = "original" | "slowed" | "lofi" | "energy" | "spatial" | "custom";

export interface LiquidVolumeBarProps {
  /** Normalized volume from 0 (silent) to 1 (max). */
  volume: number;
  /** Controlled mute state. */
  muted: boolean;
  /** Active remix mood, matching VinylDock.tsx and SectionProgressBar.tsx. */
  mood: VinylMood;
  /** True when audio is playing (activates the ambient surface ripple). */
  isPlaying: boolean;
  /** Called on click, drag, scroll wheel or keyboard changes (0..1). */
  onChange: (volume: number) => void;
  /** Called by the speaker button, or `M` while the slider is focused. */
  onToggleMute: () => void;
  /** Wrapper width class. */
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

const STEP = 0.05;
const BIG_STEP = 0.1;
const WHEEL_THRESHOLD = 30; // px of wheel travel per step

// React 19 hoists this into <head> and de-duplicates it by `href`.
const CSS = `
.wc-liquid-color { transition: stop-color 600ms, box-shadow 600ms; }
.wc-liquid-icon { transition: opacity 180ms, transform 180ms; transform-origin: 11px 12px; }
@media (prefers-reduced-motion: reduce) {
  .wc-liquid-color, .wc-liquid-icon { transition: none; }
}
`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const clamp01 = (value: number) => (Number.isFinite(value) ? clamp(value, 0, 1) : 0);

/* ------------------------------------------------------------------------- */
/* Liquid physics: lives outside React, writes straight to the DOM.           */
/* ------------------------------------------------------------------------- */

interface LiquidNodes {
  body: SVGPathElement | null;
  meniscus: SVGPathElement | null;
  crest: SVGPathElement | null;
  gradient: SVGLinearGradientElement | null;
  glow: HTMLDivElement | null;
}

function createLiquidEngine() {
  const nodes: LiquidNodes = {
    body: null,
    meniscus: null,
    crest: null,
    gradient: null,
    glow: null,
  };
  let width = 0;
  let height = 0;
  let target: number | null = null;
  let playing = false;
  let reduced = false;

  let level = 0; // displayed volume
  let speed = 0;
  let slosh = 0; // meniscus tilt in px
  let sloshSpeed = 0;
  let ambient = 0; // eases the ripple in and out, 0..1
  let phase = 0;

  let frame = 0;
  let last = 0;

  const ambientGoal = () => (playing && !reduced && (target ?? 0) > 0 ? 1 : 0);

  function draw() {
    const { body, meniscus, crest, gradient, glow } = nodes;
    const shown = clamp01(level);
    const x = shown * width;

    if (glow) {
      glow.style.transform = `scaleX(${shown})`;
      glow.style.opacity = String(shown === 0 ? 0 : 0.25 + shown * 0.75);
    }
    if (!body || !meniscus || !crest || !width || !height) return;

    if (x < 0.25) {
      body.setAttribute("d", "");
      meniscus.setAttribute("d", "");
      crest.setAttribute("d", "");
      return;
    }

    // Waves fade out near both ends, so 0% reads as empty and 100% as full.
    const room = clamp(Math.min(x, width - x) / 6, 0, 1);
    const edge: string[] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const offset =
        slosh * (0.5 - t) + // tilt
        (sloshSpeed / 45) * Math.sin(Math.PI * t) + // bulge
        ambient * 0.7 * Math.sin(phase * 2.4 + t * Math.PI * 2); // breathing
      edge.push(`${clamp(x + offset * room, 0, width).toFixed(2)} ${(t * height).toFixed(2)}`);
    }
    const edgePath = edge.join(" L ");
    body.setAttribute("d", `M 0 0 L ${edgePath} L 0 ${height} Z`);
    meniscus.setAttribute("d", room > 0 ? `M ${edgePath}` : "");

    // Highlight line travelling along the top of the liquid.
    const ripple = ambient * 0.65 + Math.min(Math.abs(slosh) * 0.25, 1);
    const end = Math.max(0, x - 3);
    let top = "";
    for (let px = 3; px <= end; px += 4) {
      const y = 2.5 + ripple * Math.sin(px * 0.16 - phase * 2);
      top += `${top ? " L" : "M"} ${px} ${y.toFixed(2)}`;
    }
    crest.setAttribute("d", top);
    gradient?.setAttribute("x2", String(Math.max(x, 1)));
  }

  function step(dt: number) {
    const goal = target ?? 0;
    // Level spring, slightly under-damped for a small overshoot.
    speed += (170 * (goal - level) - 19 * speed) * dt;
    level += speed * dt;
    // Slosh oscillator, about 3 Hz, calm again in roughly a second.
    sloshSpeed += (-360 * slosh - 7.5 * sloshSpeed) * dt;
    slosh = clamp(slosh + sloshSpeed * dt, -5, 5);
    ambient += (ambientGoal() - ambient) * Math.min(1, dt * 6);
    phase += dt;
  }

  function settled() {
    return (
      Math.abs((target ?? 0) - level) < 0.0005 &&
      Math.abs(speed) < 0.005 &&
      Math.abs(slosh) < 0.06 &&
      Math.abs(sloshSpeed) < 1
    );
  }

  function tick(now: number) {
    let remaining = clamp((now - last) / 1000, 0, 0.064);
    last = now;
    while (remaining > 0) {
      const dt = Math.min(remaining, 1 / 120);
      step(dt);
      remaining -= dt;
    }

    // Sleep once everything is still and there is no ripple to show.
    const sleep = settled() && ambientGoal() === 0 && ambient < 0.01;
    if (sleep) {
      level = target ?? 0;
      speed = slosh = sloshSpeed = ambient = 0;
    }
    draw();
    frame = sleep ? 0 : requestAnimationFrame(tick);
  }

  function wake() {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  return {
    nodes,
    resize(nextWidth: number, nextHeight: number) {
      width = nextWidth;
      height = nextHeight;
      draw();
    },
    update(next: { target: number; playing: boolean; reduced: boolean }) {
      const previous = target;
      ({ target, playing, reduced } = next);

      if (previous === null || reduced) {
        // First paint or reduced motion: show the exact level immediately.
        cancelAnimationFrame(frame);
        frame = 0;
        level = target;
        speed = slosh = sloshSpeed = ambient = 0;
        draw();
        if (ambientGoal()) wake();
        return;
      }
      // A change of level kicks the surface; a drag adds many small kicks.
      sloshSpeed = clamp(sloshSpeed + (next.target - previous) * 160, -100, 100);
      wake();
    },
    destroy() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}

/* ------------------------------------------------------------------------- */
/* Component                                                                  */
/* ------------------------------------------------------------------------- */

const MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function useReducedMotion() {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(MOTION_QUERY);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(MOTION_QUERY).matches,
    () => false,
  );
}

export default function LiquidVolumeBar({
  volume,
  muted,
  mood,
  isPlaying,
  onChange,
  onToggleMute,
  className = "w-36",
}: LiquidVolumeBarProps) {
  const { accent, deep } = MOODS[mood];
  const level = clamp01(volume); // remembered level, kept while muted
  const effective = muted ? 0 : level;
  const percent = Math.round(effective * 100);
  const label = muted ? "Muted" : `${percent}%`;

  const reduced = useReducedMotion();
  const gradientId = useId();
  const [engine] = useState(createLiquidEngine);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const sliderRef = useRef<HTMLDivElement>(null);
  const tubeRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const flashTimer = useRef(0);

  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [keyFocus, setKeyFocus] = useState(false);
  const [flash, setFlash] = useState(false);
  const showTooltip = hovered || dragging || keyFocus || flash;

  // Latest values for event handlers that can fire several times between renders.
  const volumeRef = useRef(level);
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    volumeRef.current = level;
    onChangeRef.current = onChange;
  });

  const emit = (next: number) => {
    const value = clamp01(next);
    volumeRef.current = value;
    onChangeRef.current(value);
  };
  // Rounded to avoid drift such as 0.15000000000000002.
  const nudge = (delta: number) => emit(Math.round((volumeRef.current + delta) * 100) / 100);

  useLayoutEffect(() => {
    const tube = tubeRef.current;
    if (!tube) return;
    const measure = () => {
      const next = { width: tube.clientWidth, height: tube.clientHeight };
      setSize(next);
      engine.resize(next.width, next.height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tube);
    return () => observer.disconnect();
  }, [engine]);

  useLayoutEffect(() => {
    engine.update({ target: effective, playing: isPlaying, reduced });
  }, [engine, effective, isPlaying, reduced]);

  useEffect(() => () => engine.destroy(), [engine]);

  // Wheel needs a non-passive native listener so the page does not scroll.
  useEffect(() => {
    const slider = sliderRef.current;
    if (!slider) return;
    let travel = 0;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.deltaY === 0) return; // leave pinch-zoom alone
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? WHEEL_THRESHOLD : 1);
      if (Math.sign(delta) !== Math.sign(travel)) travel = 0;
      travel += delta;
      if (Math.abs(travel) < WHEEL_THRESHOLD) return;

      const value = Math.round((volumeRef.current - Math.sign(travel) * STEP) * 100) / 100;
      volumeRef.current = clamp01(value);
      onChangeRef.current(volumeRef.current);
      travel = 0;

      setFlash(true);
      window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setFlash(false), 900);
    };

    slider.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      slider.removeEventListener("wheel", onWheel);
      window.clearTimeout(flashTimer.current);
    };
  }, []);

  const scrubTo = (clientX: number) => {
    const tube = tubeRef.current?.getBoundingClientRect();
    if (tube?.width) emit((clientX - tube.left) / tube.width);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    setDragging(true);
    setKeyFocus(false);
    scrubTo(event.clientX);
  };

  const endDrag = () => {
    draggingRef.current = false;
    setDragging(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const size = event.shiftKey ? BIG_STEP : STEP;

    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        nudge(size);
        break;
      case "ArrowLeft":
      case "ArrowDown":
        nudge(-size);
        break;
      case "Home":
        emit(0);
        break;
      case "End":
        emit(1);
        break;
      case "m":
      case "M":
        if (!event.repeat) onToggleMute();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation(); // keep global player shortcuts from also firing
    setKeyFocus(true);
  };

  const silent = effective === 0;
  const waves = silent ? 0 : effective < 0.35 ? 1 : effective < 0.7 ? 2 : 3;
  const stop = (color: string): CSSProperties => ({ stopColor: color });

  return (
    <div className={`flex shrink-0 select-none items-center gap-2 ${className}`}>
      <style href="wavecraft-liquid-volume" precedence="default">
        {CSS}
      </style>

      <button
        type="button"
        onClick={onToggleMute}
        aria-label={muted ? "Unmute" : "Mute"}
        className={`grid size-7 shrink-0 cursor-pointer place-items-center rounded-full outline-none transition hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60 active:scale-95 ${
          silent ? "text-white/50 hover:text-rose-300" : "text-white/80 hover:text-white"
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-[18px]"
          aria-hidden
        >
          <path d="M11 5 6.5 9H3v6h3.5L11 19z" fill="currentColor" fillOpacity="0.2" />
          {["M14.5 9.5a3.6 3.6 0 0 1 0 5", "M17 7a7 7 0 0 1 0 10", "M19.5 4.5a10.6 10.6 0 0 1 0 15"].map(
            (d, i) => (
              <path
                key={d}
                d={d}
                className="wc-liquid-icon"
                style={{ opacity: waves > i ? 1 : 0, transform: `scale(${waves > i ? 1 : 0.7})` }}
              />
            ),
          )}
          <path
            d="m15 9.5 5 5m0-5-5 5"
            className="wc-liquid-icon"
            style={{ opacity: silent ? 1 : 0, transform: `scale(${silent ? 1 : 0.7})` }}
          />
        </svg>
      </button>

      {/* Generous hit area around the 14px tube */}
      <div
        ref={sliderRef}
        role="slider"
        tabIndex={0}
        aria-label="Volume"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={label}
        onPointerDown={handlePointerDown}
        onPointerMove={(event) => draggingRef.current && scrubTo(event.clientX)}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onPointerEnter={(event) => event.pointerType !== "touch" && setHovered(true)}
        onPointerLeave={() => setHovered(false)}
        onKeyDown={handleKeyDown}
        onFocus={(event) => setKeyFocus(event.currentTarget.matches(":focus-visible"))}
        onBlur={() => setKeyFocus(false)}
        className="group relative min-w-0 flex-1 cursor-pointer touch-none py-2 outline-none"
      >
        <div className="relative h-[14px] rounded-full">
          {/* Outer bloom, scaled with the level by the engine */}
          <div
            ref={(node) => {
              engine.nodes.glow = node;
            }}
            className="wc-liquid-color absolute inset-0 origin-left rounded-full"
            style={{ boxShadow: `0 0 12px 0 ${accent}80` }}
          />

          {/* Glass vessel */}
          <div className="absolute inset-0 overflow-hidden rounded-full border border-white/[0.12] bg-white/[0.06] group-focus-visible:ring-2 group-focus-visible:ring-white/60">
            <div ref={tubeRef} className="absolute inset-0 overflow-hidden rounded-full">
              <svg
                viewBox={`0 0 ${size.width || 1} ${size.height || 1}`}
                preserveAspectRatio="none"
                className="block size-full"
                aria-hidden
              >
                <defs>
                  <linearGradient
                    id={gradientId}
                    ref={(node) => {
                      engine.nodes.gradient = node;
                    }}
                    gradientUnits="userSpaceOnUse"
                    x1="0"
                    y1="0"
                    y2="0"
                  >
                    <stop offset="0" className="wc-liquid-color" style={stop(deep)} />
                    <stop offset="1" className="wc-liquid-color" style={stop(accent)} />
                  </linearGradient>
                </defs>
                <path
                  ref={(node) => {
                    engine.nodes.body = node;
                  }}
                  fill={`url(#${gradientId})`}
                />
                <path
                  ref={(node) => {
                    engine.nodes.crest = node;
                  }}
                  fill="none"
                  stroke="#fff"
                  strokeOpacity="0.35"
                  strokeWidth="1"
                  strokeLinecap="round"
                />
                <path
                  ref={(node) => {
                    engine.nodes.meniscus = node;
                  }}
                  fill="none"
                  stroke="#fff"
                  strokeOpacity="0.7"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>

              {/* Where the volume returns to after unmuting */}
              {muted && level > 0 && (
                <div
                  className="absolute inset-y-0.5 border-l border-dashed border-white/50"
                  style={{ left: `calc(${level * 100}% - ${level}px)` }}
                />
              )}
            </div>

            {/* Glass highlight streak */}
            <div className="pointer-events-none absolute inset-x-2 top-px h-px bg-gradient-to-r from-transparent via-white/30 to-transparent" />
          </div>
        </div>

        {/* Tooltip: the matching translate keeps it within the track at both ends */}
        <div
          aria-hidden
          className={`pointer-events-none absolute bottom-full z-50 rounded-md border border-white/10 bg-[#0e1118]/90 px-2 py-1 font-mono text-xs whitespace-nowrap text-white/90 tabular-nums shadow-lg backdrop-blur-md transition-opacity duration-200 motion-reduce:transition-none ${
            showTooltip ? "opacity-100" : "opacity-0"
          }`}
          style={{ left: `${effective * 100}%`, transform: `translateX(-${effective * 100}%)` }}
        >
          {label}
        </div>
      </div>
    </div>
  );
}
