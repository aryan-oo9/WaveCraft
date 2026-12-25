import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";

export type VinylMood = "original" | "slowed" | "lofi" | "energy" | "spatial" | "custom";

export interface SongSegment {
  start: number;
  end: number;
  label: string;
}

export interface SectionProgressBarProps {
  currentTime: number;
  duration: number;
  segments?: SongSegment[];
  mood: VinylMood;
  accentColor?: string;
  isPlaying: boolean;
  onSeek: (timeSec: number) => void;
}

const MOODS: Record<VinylMood, { accent: string; deep: string }> = {
  original: { accent: "#10b981", deep: "#064e3b" }, // emerald
  slowed: { accent: "#6366f1", deep: "#312e81" }, // indigo
  lofi: { accent: "#f59e0b", deep: "#78350f" }, // amber
  energy: { accent: "#f43f5e", deep: "#881337" }, // rose
  spatial: { accent: "#06b6d4", deep: "#164e63" }, // cyan
  custom: { accent: "#8b5cf6", deep: "#4c1d95" }, // violet
};

const FALLBACK_COUNT = 12;
const MAX_BLOCKS = 16;
const KEY_STEP_SECONDS = 5;

// React 19 hoists this into <head> and de-duplicates it by `href`.
const CSS = `
@keyframes wc-breathe { 0%, 100% { opacity: .45; } 50% { opacity: 1; } }
.wc-breathe { animation: wc-breathe 1.8s ease-in-out infinite; }
.wc-segment { transition: transform 150ms ease-out, height 300ms ease-out; }
.wc-color { transition: background-color 600ms, box-shadow 600ms; }
@media (prefers-reduced-motion: reduce) {
  .wc-breathe { animation: none; }
  .wc-segment, .wc-color { transition: none; }
  .wc-segment { transform: none !important; }
}
`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Joins neighbouring blocks that share a label. */
function joinSameLabel(blocks: SongSegment[]): SongSegment[] {
  const joined: SongSegment[] = [];
  for (const block of blocks) {
    const previous = joined[joined.length - 1];
    if (previous && previous.label === block.label) previous.end = block.end;
    else joined.push({ ...block });
  }
  return joined;
}

/** Absorbs the shortest non-chorus blocks until at most MAX_BLOCKS remain. */
function capBlocks(blocks: SongSegment[]): SongSegment[] {
  let result = blocks;
  const length = (block: SongSegment) => block.end - block.start;

  while (result.length > MAX_BLOCKS) {
    let best: { from: number; into: number; size: number; touchesChorus: boolean } | null = null;

    for (let from = 0; from < result.length; from++) {
      if (result[from].label === "chorus") continue;
      for (const into of [from - 1, from + 1]) {
        if (into < 0 || into >= result.length) continue;
        const touchesChorus = result[into].label === "chorus";
        const size = length(result[from]);
        // Prefer non-chorus neighbours, then the shortest block, then the shortest neighbour.
        const better =
          !best ||
          (best.touchesChorus && !touchesChorus) ||
          (best.touchesChorus === touchesChorus &&
            (size < best.size ||
              (size === best.size && length(result[into]) < length(result[best.into]))));
        if (better) best = { from, into, size, touchesChorus };
      }
    }
    if (!best) break;

    const { from, into } = best;
    const source = result[from];
    const target = result[into];
    // The longer side names the merged block, but a chorus always stays a chorus.
    const label =
      target.label === "chorus" || length(target) >= length(source) ? target.label : source.label;
    const merged = {
      start: Math.min(source.start, target.start),
      end: Math.max(source.end, target.end),
      label,
    };
    result = joinSameLabel([
      ...result.slice(0, Math.min(from, into)),
      merged,
      ...result.slice(Math.max(from, into) + 1),
    ]);
  }
  return result;
}

/**
 * Cleans raw model output into contiguous blocks spanning 0 → duration.
 * Returns 12 equal, unlabelled blocks when there is no usable analysis.
 */
function mergeSegments(segments: SongSegment[] | undefined, duration: number): SongSegment[] {
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const fallback = () =>
    Array.from({ length: FALLBACK_COUNT }, (_, i) => ({
      start: (total * i) / FALLBACK_COUNT,
      end: (total * (i + 1)) / FALLBACK_COUNT,
      label: "",
    }));

  if (!segments?.length || total === 0) return fallback();

  const valid = segments
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .map((s) => ({
      start: clamp(s.start, 0, total),
      end: clamp(s.end, 0, total),
      label: s.label.trim().toLowerCase() || "section",
    }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const musical = valid.filter((s) => s.label !== "start" && s.label !== "end");
  const source = musical.length ? musical : valid;
  if (!source.length) return fallback();

  // Make the timeline contiguous: gaps and overlaps resolve at the previous block's end.
  const contiguous: SongSegment[] = [];
  let cursor = 0;
  for (const segment of source) {
    if (segment.end <= cursor) continue;
    contiguous.push({ start: cursor, end: segment.end, label: segment.label });
    cursor = segment.end;
  }
  contiguous[contiguous.length - 1].end = total;

  return capBlocks(joinSameLabel(contiguous));
}

function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const capitalize = (label: string) => label.charAt(0).toUpperCase() + label.slice(1);

function heightClass(label: string): string {
  if (label === "chorus" || label === "drop" || label === "solo") return "h-[9px]";
  if (label === "intro" || label === "outro") return "h-[5px]";
  return "h-[6px]";
}

interface Pointer {
  x: number; // px from the bar's left edge
  barWidth: number;
  time: number;
  index: number;
}

export default function SectionProgressBar({
  currentTime,
  duration,
  segments,
  mood,
  accentColor,
  isPlaying,
  onSeek,
}: SectionProgressBarProps) {
  const accent = accentColor ?? MOODS[mood].accent;
  const { deep } = MOODS[mood];
  const blocks = useMemo(() => mergeSegments(segments, duration), [segments, duration]);
  const isFallback = blocks[0].label === "";
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const time = Number.isFinite(currentTime) ? clamp(currentTime, 0, total) : 0;

  const barRef = useRef<HTMLDivElement>(null);
  const blockRefs = useRef<(HTMLDivElement | null)[]>([]);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [pointer, setPointer] = useState<Pointer | null>(null);

  /**
   * Maps a pointer position to a time using the rendered pill positions, so the
   * result matches what is on screen despite gaps and minimum widths.
   */
  const locate = (clientX: number): Pointer | null => {
    const bar = barRef.current?.getBoundingClientRect();
    if (!bar || !bar.width || !total) return null;
    const x = clamp(clientX - bar.left, 0, bar.width);
    const at = bar.left + x;

    for (let index = 0; index < blocks.length; index++) {
      const rect = blockRefs.current[index]?.getBoundingClientRect();
      if (!rect || at > rect.right) continue;
      const fraction = rect.width ? clamp((at - rect.left) / rect.width, 0, 1) : 0;
      const { start, end } = blocks[index];
      return { x, barWidth: bar.width, index, time: start + fraction * (end - start) };
    }
    return { x, barWidth: bar.width, index: blocks.length - 1, time: total };
  };

  // Centre the tooltip on the pointer, clamped inside the bar.
  useLayoutEffect(() => {
    const tooltip = tooltipRef.current;
    if (!tooltip || !pointer) return;
    const width = tooltip.offsetWidth;
    const left = clamp(pointer.x - width / 2, 0, Math.max(0, pointer.barWidth - width));
    tooltip.style.transform = `translateX(${left}px)`;
  }, [pointer]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const next = locate(event.clientX);
    if (!next) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    setPointer(next);
    onSeek(next.time);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const next = locate(event.clientX);
    setPointer(next);
    if (next && draggingRef.current) onSeek(next.time);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    const rect = event.currentTarget.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    // Touch has no hover, so the tooltip leaves with the finger.
    if (!inside || event.pointerType === "touch") setPointer(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const targets: Record<string, number> = {
      ArrowLeft: time - KEY_STEP_SECONDS,
      ArrowDown: time - KEY_STEP_SECONDS,
      ArrowRight: time + KEY_STEP_SECONDS,
      ArrowUp: time + KEY_STEP_SECONDS,
      Home: 0,
      End: total,
    };
    if (!(event.key in targets) || !total) return;
    event.preventDefault();
    onSeek(clamp(targets[event.key], 0, total));
  };

  const activeLabel = blocks.find((b) => time < b.end)?.label ?? blocks[blocks.length - 1].label;
  const hoveredLabel = pointer ? blocks[pointer.index]?.label : "";

  return (
    <div className="relative w-full select-none">
      <style href="wavecraft-section-progress" precedence="default">
        {CSS}
      </style>

      <div
        role="slider"
        tabIndex={0}
        aria-label="Playback progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={time}
        aria-valuetext={`${formatTime(time)} of ${formatTime(total)}${
          activeLabel ? `, ${capitalize(activeLabel)}` : ""
        }`}
        aria-disabled={!total}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={() => {
          draggingRef.current = false;
        }}
        onPointerLeave={() => {
          if (!draggingRef.current) setPointer(null);
        }}
        className={`group touch-none rounded-md py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
          total ? "cursor-pointer" : "cursor-default"
        }`}
      >
        <div ref={barRef} className="relative flex h-[9px] w-full items-center gap-[3px]">
          {blocks.map((block, index) => {
            const length = block.end - block.start;
            const progress = length > 0 ? clamp((time - block.start) / length, 0, 1) : 0;
            const isActive = progress > 0 && progress < 1;
            const isHovered = pointer?.index === index;

            return (
              <div
                key={index}
                ref={(node) => {
                  blockRefs.current[index] = node;
                }}
                className={`wc-segment relative min-w-1.5 basis-0 ${
                  isFallback ? "h-[6px]" : heightClass(block.label)
                }`}
                style={{
                  flexGrow: isFallback ? 1 : length,
                  transform: isHovered ? "scaleY(1.35)" : "scaleY(1)",
                }}
              >
                {/* Ambient glow: scaled to the played part; breathes on the active pill */}
                <div
                  className="absolute inset-0 origin-left"
                  style={{ transform: `scaleX(${progress})` }}
                >
                  <div
                    className={`wc-color size-full rounded-full ${isActive ? "wc-breathe" : ""}`}
                    style={{
                      boxShadow: isActive
                        ? `0 0 12px 1px ${accent}b3`
                        : `0 0 8px 0 ${accent}59`,
                      animationPlayState: isPlaying ? "running" : "paused",
                    }}
                  />
                </div>

                {/* Glass track with the played fill sliding in from the left */}
                <div
                  className={`wc-color absolute inset-0 overflow-hidden rounded-full ${
                    isHovered ? "bg-white/[0.22]" : "bg-white/[0.11]"
                  }`}
                >
                  <div
                    className="absolute inset-0 overflow-hidden rounded-full"
                    style={{ transform: `translateX(${(progress - 1) * 100}%)` }}
                  >
                    {/* Two solid layers, so both mood colours can crossfade */}
                    <div className="wc-color absolute inset-0" style={{ backgroundColor: accent }} />
                    <div
                      className="wc-color absolute inset-0 [mask-image:linear-gradient(to_right,black,transparent)]"
                      style={{ backgroundColor: deep }}
                    />
                    {isActive && (
                      <div className="absolute inset-y-0 right-0 w-[2px] rounded-full bg-white/90" />
                    )}
                  </div>
                </div>

                {/* Soft bloom on the playhead */}
                {isActive && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{ transform: `translateX(${progress * 100}%)` }}
                  >
                    <div
                      className="wc-breathe absolute top-1/2 left-0 size-3 -translate-1/2 rounded-full"
                      style={{
                        background: `radial-gradient(circle, #ffffffcc, ${accent}80 35%, transparent 70%)`,
                        animationPlayState: isPlaying ? "running" : "paused",
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })}

          {/* Cursor preview line */}
          {pointer && (
            <div
              aria-hidden
              className="pointer-events-none absolute -inset-y-1 left-0 w-px bg-white/50"
              style={{ transform: `translateX(${Math.min(pointer.x, pointer.barWidth - 1)}px)` }}
            />
          )}
        </div>
      </div>

      {pointer && (
        <div
          ref={tooltipRef}
          aria-hidden
          className="pointer-events-none absolute bottom-full left-0 z-50 mb-0.5 rounded-md border border-white/10 bg-[#0e1118]/90 px-2 py-1 text-xs whitespace-nowrap text-white/90 shadow-lg backdrop-blur-md"
        >
          {hoveredLabel && <span className="font-medium">{capitalize(hoveredLabel)} · </span>}
          <span className="font-mono tabular-nums">{formatTime(pointer.time)}</span>
        </div>
      )}
    </div>
  );
}
