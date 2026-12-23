import { useEffect, useRef } from "react";
import type { LyricCue } from "../types/wavecraft";

interface SyncedLyricsBoxProps {
  cues: LyricCue[];
  activeCueId: number | null;
  displayMode: "original" | "romanized" | "english";
  ratio: number;
  syncOffset: number;
  autoScroll: boolean;
  maxHeightClass?: string;
  onToggleAutoScroll: () => void;
  onSeekTo: (originalTimeSec: number) => void;
}

function formatTs(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function SyncedLyricsBox({
  cues,
  activeCueId,
  displayMode,
  ratio,
  syncOffset,
  autoScroll,
  maxHeightClass = "max-h-[240px]",
  onToggleAutoScroll,
  onSeekTo,
}: SyncedLyricsBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!autoScroll || activeCueId === null) return;
    const container = containerRef.current;
    const lineEl = activeLineRef.current;
    if (!container || !lineEl) return;

    // Use getBoundingClientRect relative to the scrollable container so offsetParent
    // positioning never breaks and outer window scroll is never triggered.
    const containerRect = container.getBoundingClientRect();
    const lineRect = lineEl.getBoundingClientRect();
    const relativeTop = lineRect.top - containerRect.top + container.scrollTop;
    const targetTop = relativeTop - container.clientHeight / 2 + lineEl.clientHeight / 2;

    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: "smooth",
    });
  }, [activeCueId, autoScroll]);

  return (
    <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/80 overflow-hidden">
      <div className="flex items-center justify-between border-b border-zinc-800/80 bg-zinc-900/50 px-3 py-1.5">
        <span className="text-[11px] font-medium text-zinc-400">
          Synced Lines ({cues.length})
        </span>
        <button
          type="button"
          onClick={onToggleAutoScroll}
          aria-pressed={autoScroll}
          title={autoScroll ? "Pause lyrics auto-scroll" : "Resume lyrics auto-scroll"}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
            autoScroll
              ? "border-emerald-700/70 bg-emerald-950/50 text-emerald-300 hover:bg-emerald-900/50"
              : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              autoScroll ? "bg-emerald-400" : "bg-zinc-500"
            }`}
          />
          Auto-scroll {autoScroll ? "On" : "Off"}
        </button>
      </div>

      <div
        ref={containerRef}
        className={`${maxHeightClass} overflow-y-auto overscroll-contain p-2 space-y-1`}
      >
        {cues.map((cue) => {
          const isActive = cue.id === activeCueId;
          const scaledStart = Math.max(0, (cue.start + syncOffset) / ratio);
          const lineText =
            displayMode === "romanized"
              ? (cue.text_romanized ?? cue.text)
              : displayMode === "english"
                ? (cue.text_english ?? cue.text)
                : cue.text;
          return (
            <button
              key={cue.id}
              ref={isActive ? activeLineRef : undefined}
              type="button"
              onClick={() => onSeekTo(Math.max(0, cue.start + syncOffset))}
              className={`flex w-full items-start gap-2.5 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                isActive
                  ? "bg-emerald-950/60 text-emerald-200 border border-emerald-700/60"
                  : "text-zinc-300 hover:bg-zinc-900"
              }`}
            >
              <span className="shrink-0 font-mono text-[10px] text-zinc-500 pt-0.5">
                {formatTs(scaledStart)}
              </span>
              <span className="leading-relaxed">{lineText}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
