import { AlertTriangle, Download, Languages, Loader2, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { lyricsExportUrl } from "../api/client";
import type { TrackLyrics } from "../types/wavecraft";

interface LyricsPanelProps {
  trackId: string;
  trackReady: boolean;
  stemsCached: boolean;
  lyrics: TrackLyrics | undefined;
  currentTimeSec: number;
  activeTempoRatio: number;
  transcribing: boolean;
  romanizing: boolean;
  onTranscribe: (language: "auto" | "en" | "hi" | "ur" | "pa") => void;
  onRomanize: () => void;
  onSeekTo: (originalTimeSec: number) => void;
}

function formatTs(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function LyricsPanel({
  trackId,
  trackReady,
  stemsCached,
  lyrics,
  currentTimeSec,
  activeTempoRatio,
  transcribing,
  romanizing,
  onTranscribe,
  onRomanize,
  onSeekTo,
}: LyricsPanelProps) {
  const [language, setLanguage] = useState<"auto" | "en" | "hi" | "ur" | "pa">("auto");
  const [displayMode, setDisplayMode] = useState<"original" | "romanized" | "english">("original");
  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  const cues = lyrics?.cues ?? [];
  const hasRomanized = cues.some((c) => Boolean(c.text_romanized));
  const hasEnglish = cues.some((c) => Boolean(c.text_english));
  const ratio = activeTempoRatio > 0 ? activeTempoRatio : 1.0;

  // Map current playback time back to original stem timeline to find active cue
  const effectiveOriginalTime = currentTimeSec * ratio;
  const activeCueId =
    cues.find((c) => effectiveOriginalTime >= c.start && effectiveOriginalTime <= c.end)?.id ??
    null;

  useEffect(() => {
    if (activeCueId !== null && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [activeCueId]);

  if (!stemsCached) return null;

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Languages className="h-4 w-4 text-zinc-400" />
          <h3 className="text-sm font-semibold text-zinc-200">Synced Lyrics / CC</h3>
          {lyrics && (
            <span className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-300">
              {lyrics.detected_language} ({Math.round(lyrics.language_probability * 100)}%)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as "auto" | "en" | "hi" | "ur" | "pa")}
            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
          >
            <option value="auto">Auto</option>
            <option value="en">EN</option>
            <option value="hi">HI</option>
            <option value="ur">UR</option>
            <option value="pa">PA</option>
          </select>
          <button
            type="button"
            disabled={!trackReady || transcribing}
            onClick={() => onTranscribe(language)}
            className="inline-flex items-center gap-1.5 rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-700 disabled:opacity-40"
          >
            {transcribing && <Loader2 className="h-3 w-3 animate-spin" />}
            {lyrics ? "Re-transcribe" : "Transcribe Lyrics"}
          </button>
        </div>
      </div>

      {lyrics?.low_confidence && (
        <div className="flex items-center gap-2 rounded border border-amber-800/70 bg-amber-950/40 px-3 py-1.5 text-[11px] text-amber-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>Auto-detect confidence was low — try HI, PA, UR, or EN.</span>
        </div>
      )}

      {lyrics && cues.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded border border-zinc-700 bg-zinc-950 p-0.5">
                <button
                  type="button"
                  onClick={() => setDisplayMode("original")}
                  className={`rounded px-2 py-0.5 text-[11px] ${
                    displayMode === "original"
                      ? "bg-zinc-100 text-zinc-950 font-medium"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Original
                </button>
                {hasRomanized && (
                  <button
                    type="button"
                    onClick={() => setDisplayMode("romanized")}
                    className={`rounded px-2 py-0.5 text-[11px] ${
                      displayMode === "romanized"
                        ? "bg-zinc-100 text-zinc-950 font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Hinglish
                  </button>
                )}
                {hasEnglish && (
                  <button
                    type="button"
                    onClick={() => setDisplayMode("english")}
                    className={`rounded px-2 py-0.5 text-[11px] ${
                      displayMode === "english"
                        ? "bg-zinc-100 text-zinc-950 font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    English
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={romanizing}
                onClick={onRomanize}
                className="inline-flex items-center gap-1 rounded border border-violet-700/70 bg-violet-950/40 px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-900/50 disabled:opacity-40"
              >
                {romanizing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                Romanize / Translate (AI)
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <a
                href={lyricsExportUrl(trackId, "lrc", ratio, displayMode)}
                className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
              >
                <Download className="h-3 w-3" />
                .lrc
              </a>
              <a
                href={lyricsExportUrl(trackId, "srt", ratio, displayMode)}
                className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
              >
                <Download className="h-3 w-3" />
                .srt
              </a>
            </div>
          </div>

          <div className="max-h-[220px] overflow-y-auto rounded border border-zinc-800 bg-zinc-950/70 p-2 space-y-1">
            {cues.map((cue) => {
              const isActive = cue.id === activeCueId;
              const scaledStart = cue.start / ratio;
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
                  onClick={() => onSeekTo(cue.start)}
                  className={`flex w-full items-start gap-2.5 rounded px-2 py-1 text-left text-xs transition-colors ${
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
        </>
      )}
    </div>
  );
}
