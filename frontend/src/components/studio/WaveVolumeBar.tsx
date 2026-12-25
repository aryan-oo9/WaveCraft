import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";

export type VinylMood = "original" | "slowed" | "lofi" | "energy" | "spatial" | "custom";

export interface WaveVolumeBarProps {
  /** Normalized volume from 0 (silent) to 1 (max). */
  volume: number;
  /** Controlled mute state. */
  muted: boolean;
  /** Active remix mood, matching VinylDock, SectionProgressBar and FloatingTransportDock. */
  mood: VinylMood;
  accentColor?: string;
  /** True when audio is playing (the wave flows when true, flattens when false). */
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

const ACCENT = "var(--wc-wave-accent)";
const RAIL_HEIGHT = 20;
const MID = RAIL_HEIGHT / 2;
const INSET = 7; // px kept free at both ends so the knob never overhangs
const WAVELENGTH = 38;
const TAPER = 9; // px over which the wave eases into each anchor

// React 19 hoists this into <head> and de-duplicates it by `href`.
// The mood colour is a registered property: it fades in one place (600ms) and every
// stroke and shadow that reads it follows, while state changes keep their own 180ms.
const CSS = `
@property --wc-wave-accent { syntax: "<color>"; inherits: true; initial-value: #10b981; }
.wc-wave-root { transition: --wc-wave-accent 600ms; }
.wc-wave-state { transition: opacity 180ms ease-out, scale 180ms ease-out, translate 180ms ease-out, left 180ms ease-out; }
.wc-wave-button { transition: color 180ms ease-out, background-color 180ms ease-out, scale 180ms ease-out, box-shadow 180ms ease-out; }
.wc-wave-icon { transition: opacity 200ms ease-out, transform 200ms ease-out; transform-origin: 11px 12px; }
@media (prefers-reduced-motion: reduce) {
  .wc-wave-root, .wc-wave-state, .wc-wave-button, .wc-wave-icon { transition: none; }
}
`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const clamp01 = (value: number) => (Number.isFinite(value) ? clamp(value, 0, 1) : 0);
/** CSS position of a volume along the inset rail. */
const along = (value: number) => `calc(${INSET}px + (100% - ${INSET * 2}px) * ${value})`;

/* ------------------------------------------------------------------------- */
/* Wave engine: lives outside React, writes straight to the DOM.              */
/* ------------------------------------------------------------------------- */

interface EngineInput {
  target: number;
  playing: boolean;
  muted: boolean;
  reduced: boolean;
}

function createWaveEngine() {
  const nodes = {
    wave: null as SVGPathElement | null,
    glow: null as SVGPathElement | null,
    rest: null as SVGLineElement | null,
    knob: null as HTMLDivElement | null,
    tooltip: null as HTMLDivElement | null,
  };
  let input: EngineInput | null = null;
  let width = 0;

  let level = 0; // displayed volume
  let speed = 0;
  let amp = 0; // playback wave amplitude, px
  let ampSpeed = 0;
  let burst = 0; // energy from interaction, px
  let ripple = 0; // the part of that energy on screen, eased so it never pops
  let phase = 0;
  let frame = 0;
  let last = 0;

  const targetAmp = () =>
    input && input.playing && !input.reduced && input.target > 0
      ? clamp(0.7 + input.target * 1.6, 0, 2.3)
      : 0;

  function draw() {
    const { wave, glow, rest, knob, tooltip } = nodes;
    if (!wave || !glow || !rest || !knob || !tooltip || width <= INSET * 2) return;

    const end = width - INSET;
    const knobX = INSET + clamp01(level) * (end - INSET);
    const height = clamp(amp + ripple, 0, 3);
    const length = knobX - INSET;

    let d = "";
    if (length > 0.25) {
      if (height < 0.02) {
        d = `M ${INSET} ${MID} L ${knobX.toFixed(2)} ${MID}`;
      } else {
        const points = Math.ceil(length / 1.5);
        for (let i = 0; i <= points; i++) {
          const x = INSET + (length * i) / points;
          // Smoothstep window: zero at the left edge and at the knob.
          const edge = clamp(Math.min(x - INSET, knobX - x) / TAPER, 0, 1);
          const taper = edge * edge * (3 - 2 * edge);
          const y = MID + height * taper * Math.sin((x / WAVELENGTH) * Math.PI * 2 - phase);
          d += `${i ? " L" : "M"} ${x.toFixed(2)} ${y.toFixed(2)}`;
        }
      }
    }
    wave.setAttribute("d", d);
    glow.setAttribute("d", d);
    rest.setAttribute("x1", knobX.toFixed(2));
    rest.setAttribute("x2", String(end));
    knob.style.transform = `translateX(${knobX.toFixed(2)}px)`;
    // The tooltip glides with the knob; the matching shift keeps it inside the rail.
    tooltip.style.left = `${knobX.toFixed(2)}px`;
    tooltip.style.transform = `translateX(-${(clamp01(level) * 100).toFixed(2)}%)`;
  }

  function step(dt: number) {
    const target = input?.target ?? 0;
    speed += (320 * (target - level) - 30 * speed) * dt; // slightly under-damped
    level += speed * dt;
    // Critically damped: eases in and out, settling in about 500ms.
    ampSpeed += (169 * (targetAmp() - amp) - 26 * ampSpeed) * dt;
    amp += ampSpeed * dt;
    burst *= Math.exp(-7 * dt);
    ripple += (burst - ripple) * (1 - Math.exp(-10 * dt));
    phase = (phase + dt * 4.5) % (Math.PI * 2);
  }

  function tick(now: number) {
    let remaining = clamp((now - last) / 1000, 0, 0.064);
    last = now;
    while (remaining > 0) {
      const dt = Math.min(remaining, 1 / 120);
      step(dt);
      remaining -= dt;
    }

    const target = input?.target ?? 0;
    const sleep =
      targetAmp() === 0 &&
      Math.abs(amp) < 0.02 &&
      Math.abs(ampSpeed) < 0.2 &&
      burst < 0.02 &&
      ripple < 0.02 &&
      Math.abs(level - target) < 0.0005 &&
      Math.abs(speed) < 0.005;
    if (sleep) {
      level = target;
      speed = amp = ampSpeed = burst = ripple = 0;
    }
    draw();
    frame = sleep ? 0 : requestAnimationFrame(tick);
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function wake() {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  return {
    nodes,
    resize(nextWidth: number) {
      width = nextWidth;
      draw();
    },
    update(next: EngineInput) {
      const previous = input;
      input = next;

      if (!previous || next.reduced) {
        stop();
        level = next.target;
        speed = amp = ampSpeed = burst = ripple = 0;
        draw();
        if (targetAmp() > 0) wake();
        return;
      }
      // Volume changes add a small ripple, but muting and unmuting do not.
      if (!next.muted && !previous.muted) {
        burst = Math.min(burst + Math.abs(next.target - previous.target) * 8, 1.1);
      }
      wake();
    },
    destroy: stop,
  };
}

/* ------------------------------------------------------------------------- */
/* Component                                                                  */
/* ------------------------------------------------------------------------- */

const MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeToMotion(notify: () => void) {
  const query = window.matchMedia(MOTION_QUERY);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

export default function WaveVolumeBar({
  volume,
  muted,
  mood,
  accentColor,
  isPlaying,
  onChange,
  onToggleMute,
  className = "w-36",
}: WaveVolumeBarProps) {
  const accent = accentColor ?? MOODS[mood].accent;
  const level = clamp01(volume); // remembered level, kept while muted
  const effective = muted ? 0 : level;
  const percent = Math.round(effective * 100);
  const label = muted ? "Muted" : `${percent}%`;

  const reduced = useSyncExternalStore(
    subscribeToMotion,
    () => window.matchMedia(MOTION_QUERY).matches,
    () => false,
  );
  const [engine] = useState(createWaveEngine);

  const sliderRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [keyFocus, setKeyFocus] = useState(false);
  const [flash, setFlash] = useState(false);
  const showTooltip = hovered || dragging || keyFocus || flash;

  // The ghost tick keeps its place while it fades out after unmuting.
  const [ghostAt, setGhostAt] = useState(level);
  if (muted && level > 0 && ghostAt !== level) setGhostAt(level);

  // Latest values for handlers that can fire several times between renders.
  const volumeRef = useRef(level);
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    volumeRef.current = level;
    onChangeRef.current = onChange;
  });

  const emit = (next: number) => {
    volumeRef.current = clamp01(next);
    onChangeRef.current(volumeRef.current);
  };
  // Rounded to avoid drift such as 0.15000000000000002.
  const nudge = (delta: number) => emit(Math.round((volumeRef.current + delta) * 100) / 100);

  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    engine.resize(rail.clientWidth);
    const observer = new ResizeObserver(([entry]) => engine.resize(entry.contentRect.width));
    observer.observe(rail);
    return () => observer.disconnect();
  }, [engine]);

  useLayoutEffect(() => {
    engine.update({ target: effective, playing: isPlaying, muted, reduced });
  }, [engine, effective, isPlaying, muted, reduced]);

  useEffect(() => () => engine.destroy(), [engine]);

  // Wheel needs a non-passive native listener so the page does not scroll.
  useEffect(() => {
    const slider = sliderRef.current;
    if (!slider) return;
    let travel = 0;
    let timer = 0;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.deltaY === 0) return; // leave pinch-zoom alone
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? WHEEL_THRESHOLD : 1);
      if (Math.sign(delta) !== Math.sign(travel)) travel = 0;
      travel += delta;
      if (Math.abs(travel) < WHEEL_THRESHOLD) return;

      const next = Math.round((volumeRef.current - Math.sign(travel) * STEP) * 100) / 100;
      volumeRef.current = clamp01(next);
      onChangeRef.current(volumeRef.current);
      travel = 0;

      setFlash(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setFlash(false), 900);
    };

    slider.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      slider.removeEventListener("wheel", onWheel);
      window.clearTimeout(timer);
    };
  }, []);

  const scrubTo = (clientX: number) => {
    const rail = railRef.current?.getBoundingClientRect();
    if (rail && rail.width > INSET * 2) {
      emit((clientX - rail.left - INSET) / (rail.width - INSET * 2));
    }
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
    const amount = event.shiftKey ? BIG_STEP : STEP;

    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        nudge(amount);
        break;
      case "ArrowLeft":
      case "ArrowDown":
        nudge(-amount);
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

  return (
    <div
      className={`wc-wave-root flex shrink-0 select-none items-center gap-1.5 ${className}`}
      style={{ "--wc-wave-accent": accent } as CSSProperties}
    >
      <style href="wavecraft-wave-volume" precedence="default">
        {CSS}
      </style>

      <button
        type="button"
        onClick={onToggleMute}
        aria-label={muted ? "Unmute" : "Mute"}
        className={`grid size-7 shrink-0 cursor-pointer place-items-center rounded-full outline-none wc-wave-button hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60 active:scale-95 motion-reduce:active:scale-100 ${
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
                className="wc-wave-icon"
                style={{ opacity: waves > i ? 1 : 0, transform: `scale(${waves > i ? 1 : 0.7})` }}
              />
            ),
          )}
          <path
            d="m15 9.5 5 5m0-5-5 5"
            className="wc-wave-icon"
            style={{ opacity: silent ? 1 : 0, transform: `scale(${silent ? 1 : 0.7})` }}
          />
        </svg>
      </button>

      {/* Generous hit area around the 20px rail; no box of its own */}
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
        className="group relative min-w-0 flex-1 cursor-pointer touch-none py-2.5 outline-none"
      >
        <div ref={railRef} className="relative h-5">
          <svg width="100%" height={RAIL_HEIGHT} className="block overflow-visible" fill="none" aria-hidden>
            <line
              ref={(node) => {
                engine.nodes.rest = node;
              }}
              y1={MID}
              y2={MID}
              stroke="#fff"
              strokeOpacity="0.18"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <path
              ref={(node) => {
                engine.nodes.glow = node;
              }}
              style={{ stroke: ACCENT }}
              strokeOpacity="0.25"
              strokeWidth="6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              ref={(node) => {
                engine.nodes.wave = node;
              }}
              style={{ stroke: ACCENT }}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          {/* Where the volume returns to after unmuting */}
          <span
            aria-hidden
            className={`wc-wave-state pointer-events-none absolute top-1.5 h-2 w-0.5 -translate-x-1/2 rounded-full bg-white/40 ${
              muted && level > 0 ? "opacity-100" : "opacity-0"
            }`}
            style={{ left: along(ghostAt) }}
          />

          {/* Knob: the engine moves the zero-size anchor, CSS eases between states */}
          <div
            ref={(node) => {
              engine.nodes.knob = node;
            }}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-0 size-0"
          >
            {/* Muted dims the whole knob */}
            <span className={`wc-wave-state absolute ${muted ? "opacity-55" : "opacity-100"}`}>
              {/* Outer mood halo */}
              <span
                className={`wc-wave-state absolute -top-[9px] -left-[9px] size-[18px] rounded-full ${
                  dragging
                    ? "scale-125 opacity-40"
                    : "scale-50 opacity-0 group-hover:scale-100 group-hover:opacity-30 group-focus-visible:scale-100 group-focus-visible:opacity-30"
                }`}
                style={{ backgroundColor: ACCENT }}
              />
              {/* Keyboard focus ring */}
              <span className="wc-wave-state absolute -top-[10px] -left-[10px] size-5 rounded-full border-2 border-white/90 opacity-0 group-focus-visible:opacity-100" />

              {/* Knob body: radius eases, rest and drag glows crossfade */}
              <span
                className={`wc-wave-state absolute -top-[5px] -left-[5px] size-2.5 ${
                  dragging ? "scale-125" : "group-hover:scale-[1.15]"
                }`}
              >
                <span
                  className={`wc-wave-state absolute inset-0 rounded-full ${dragging ? "opacity-0" : "opacity-50"}`}
                  style={{ boxShadow: `0 0 8px 2px ${ACCENT}` }}
                />
                <span
                  className={`wc-wave-state absolute inset-0 rounded-full ${dragging ? "opacity-100" : "opacity-0"}`}
                  style={{ boxShadow: `0 0 14px 5px ${ACCENT}` }}
                />
                <span
                  className={`wc-wave-state absolute -inset-0.5 rounded-full ${dragging ? "opacity-100" : "opacity-35"}`}
                  style={{ backgroundColor: ACCENT }}
                />
                <span className="absolute inset-0 rounded-full bg-white" />
              </span>
            </span>
          </div>
        </div>

        {/* Tooltip: the outer layer is positioned by the engine, the inner one fades and lifts */}
        <div
          ref={(node) => {
            engine.nodes.tooltip = node;
          }}
          aria-hidden
          className="pointer-events-none absolute bottom-full left-0 z-50"
        >
          <div
            className={`wc-wave-state rounded-md border border-white/10 bg-[#0e1118]/90 px-2 py-1 font-mono text-xs whitespace-nowrap text-white/90 tabular-nums shadow-lg backdrop-blur-md ${
              showTooltip ? "translate-y-0 opacity-100" : "translate-y-0.5 opacity-0"
            }`}
          >
            {label}
          </div>
        </div>
      </div>
    </div>
  );
}
