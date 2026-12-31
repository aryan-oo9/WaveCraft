import {
  AlertTriangle,
  ArrowDown,
  Download,
  FileUp,
  Globe,
  Languages,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  RotateCw,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { lyricsExportUrl } from "../../api/client";
import type {
  LyricCue,
  LyricsSourceKey,
  TrackLyrics,
  WhisperLanguage,
  WhisperModel,
} from "../../types/wavecraft";
import { FrostedGlassLayer } from "./FrostedGlassSurface";
import {
  BoldBlockLyrics,
  tokenize,
  type LyricCue as BoldBlockCue,
} from "./lyrics/BoldBlockLyrics";
import { DualScriptLyrics, type LyricLang } from "./lyrics/DualScriptLyrics";
import { KaraokeWipeLyrics } from "./lyrics/KaraokeWipeLyrics";
import { TypewriterLyrics } from "./lyrics/TypewriterLyrics";

export type LyricsDisplayLanguage = "original" | "hinglish" | "english";
export type LyricsStyleId =
  | "list"
  | "focus"
  | "bold-block"
  | "typewriter"
  | "karaoke-wipe"
  | "dual-script";
export type LyricsDisplayLayout = LyricsStyleId;

export const LYRICS_STYLE_OPTIONS: ReadonlyArray<{ id: LyricsStyleId; label: string }> = [
  { id: "list", label: "List" },
  { id: "focus", label: "Focus" },
  { id: "bold-block", label: "Bold Block" },
  { id: "typewriter", label: "Typewriter" },
  { id: "karaoke-wipe", label: "Karaoke Wipe" },
  { id: "dual-script", label: "Dual Script" },
];

const SOUTH_ASIAN_LANGUAGES: Array<{ code: WhisperLanguage; label: string }> = [
  { code: "hi", label: "Hindi" },
  { code: "pa", label: "Punjabi" },
  { code: "ur", label: "Urdu" },
  { code: "mr", label: "Marathi" },
  { code: "bn", label: "Bengali" },
  { code: "ta", label: "Tamil" },
  { code: "te", label: "Telugu" },
  { code: "gu", label: "Gujarati" },
  { code: "kn", label: "Kannada" },
  { code: "ml", label: "Malayalam" },
  { code: "as", label: "Assamese" },
  { code: "ne", label: "Nepali" },
  { code: "sd", label: "Sindhi" },
];

const GLOBAL_LANGUAGES: Array<{ code: WhisperLanguage; label: string }> = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "zh", label: "Chinese" },
  { code: "ar", label: "Arabic" },
  { code: "ru", label: "Russian" },
  { code: "pt", label: "Portuguese" },
  { code: "it", label: "Italian" },
  { code: "tr", label: "Turkish" },
  { code: "id", label: "Indonesian" },
  { code: "fa", label: "Persian" },
];

function formatTs(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function resolveCueText(cue: LyricCue, lang: LyricsDisplayLanguage): string {
  if (lang === "hinglish") return cue.text_romanized || cue.text;
  if (lang === "english") return cue.text_english || cue.text;
  return cue.text;
}

function sourceBadgeLabel(lyrics: TrackLyrics | undefined): string {
  if (!lyrics) return "EMPTY";
  if (lyrics.source === "lrclib") return "LRCLIB";
  if (lyrics.source === "imported_lrc") return "LRC";
  if (lyrics.source === "imported_srt") return "SRT";
  return "WHISPER";
}

export interface LyricsCanvasProps {
  lyrics: TrackLyrics | undefined;
  activeSource: LyricsSourceKey;
  displayLang: LyricsDisplayLanguage;
  displayLayout: LyricsStyleId;
  autoScroll: boolean;
  showTimestamps: boolean;
  currentTimeSec: number;
  getCurrentTime?: () => number;
  durationSec: number;
  isPlaying: boolean;
  activeTempoRatio: number;
  accentColor: string;
  coverUrl?: string | null;
  onSeekTo: (timeSec: number) => void;
}

export function LyricsCanvas({
  lyrics,
  activeSource,
  displayLang,
  displayLayout,
  autoScroll,
  showTimestamps,
  currentTimeSec,
  getCurrentTime,
  durationSec,
  isPlaying,
  activeTempoRatio,
  accentColor,
  coverUrl,
  onSeekTo,
}: LyricsCanvasProps) {
  const cues = lyrics?.cues ?? [];
  const ratio = activeTempoRatio > 0 ? activeTempoRatio : 1.0;
  const syncOffset = lyrics?.sync_offset_sec ?? 0.0;
  const effectiveOriginalTime = currentTimeSec * ratio - syncOffset;

  const boldBlockCues = useMemo<BoldBlockCue[]>(() => {
    const isPlainLrc = lyrics?.source === "lrclib" || lyrics?.source === "imported_lrc";
    return cues.map((cue) => {
      const text = resolveCueText(cue, displayLang);
      const end = isPlainLrc || cue.end <= cue.start ? cue.start : cue.end;
      const rawWords = cue.words ?? [];
      const canUseWords =
        rawWords.length > 0 &&
        (displayLang === "original" || rawWords.length === tokenize(text).length);
      return {
        id: cue.id,
        start: cue.start,
        end,
        text,
        words: canUseWords
          ? rawWords.map((w) => ({ text: w.word, start: w.start, end: w.end }))
          : undefined,
      };
    });
  }, [cues, displayLang, lyrics?.source]);

  const dualScriptTracks = useMemo<Partial<Record<LyricLang, BoldBlockCue[]>>>(() => {
    if (!cues.length) return {};
    const isPlainLrc = lyrics?.source === "lrclib" || lyrics?.source === "imported_lrc";
    const adapt = (lang: LyricsDisplayLanguage): BoldBlockCue[] =>
      cues.map((cue) => {
        const text = resolveCueText(cue, lang);
        const end = isPlainLrc || cue.end <= cue.start ? cue.start : cue.end;
        const rawWords = cue.words ?? [];
        const canUseWords =
          rawWords.length > 0 &&
          (lang === "original" || rawWords.length === tokenize(text).length);
        return {
          id: cue.id,
          start: cue.start,
          end,
          text,
          words: canUseWords
            ? rawWords.map((w) => ({ text: w.word, start: w.start, end: w.end }))
            : undefined,
        };
      });

    const out: Partial<Record<LyricLang, BoldBlockCue[]>> = {
      original: adapt("original"),
    };
    if (cues.some((c) => Boolean(c.text_romanized))) {
      out.hinglish = adapt("hinglish");
    }
    if (cues.some((c) => Boolean(c.text_english))) {
      out.english = adapt("english");
    }
    return out;
  }, [cues, lyrics?.source]);

  const activeCueId =
    cues.find((c) => effectiveOriginalTime >= c.start && effectiveOriginalTime <= c.end)?.id ??
    null;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const programmaticScrollRef = useRef(false);
  const [scrollPaused, setScrollPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === stageRef.current);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejection if user/browser disallows
    }
  }, []);

  // Reset manual scroll pause when autoScroll is re-enabled or source changes
  useEffect(() => {
    if (!autoScroll) {
      setScrollPaused(false);
    }
  }, [autoScroll, activeSource]);

  useEffect(() => {
    if (!autoScroll || scrollPaused || activeCueId === null || !activeRowRef.current) return;
    programmaticScrollRef.current = true;
    activeRowRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    const t = window.setTimeout(() => {
      programmaticScrollRef.current = false;
    }, 450);
    return () => window.clearTimeout(t);
  }, [activeCueId, autoScroll, scrollPaused, displayLayout]);

  const handleManualScroll = () => {
    if (!autoScroll || programmaticScrollRef.current) return;
    setScrollPaused(true);
  };

  const handleSyncToCurrent = () => {
    setScrollPaused(false);
    if (activeRowRef.current) {
      programmaticScrollRef.current = true;
      activeRowRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(() => {
        programmaticScrollRef.current = false;
      }, 450);
    }
  };

  return (
    <div
      ref={stageRef}
      className={`relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[#08090c] ${
        isFullscreen ? "rounded-none border-0" : "rounded-2xl border border-white/[0.06]"
      }`}
    >
      {/* Floating top-right Fullscreen toggle */}
      <button
        type="button"
        onClick={() => void toggleFullscreen()}
        aria-label={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
        title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
        className="absolute right-4 top-4 z-30 grid h-9 w-9 cursor-pointer place-items-center rounded-xl border border-white/[0.1] bg-[#0a0b0f]/80 text-zinc-300 backdrop-blur-md transition-all hover:border-white/[0.22] hover:text-white"
      >
        {isFullscreen ? (
          <Minimize2 className="h-4 w-4" />
        ) : (
          <Maximize2 className="h-4 w-4" />
        )}
      </button>

      {/* Subtle album-art + activeAccent ambient radial wash behind matte obsidian */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {coverUrl && (
          <img
            src={coverUrl}
            alt=""
            aria-hidden="true"
            className="h-full w-full scale-110 object-cover opacity-[0.07] blur-3xl saturate-150"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background: `radial-gradient(ellipse 70% 55% at 50% 25%, color-mix(in srgb, ${accentColor} 12%, transparent), transparent 72%), linear-gradient(180deg, rgba(8,9,12,0.72) 0%, rgba(5,6,7,0.92) 100%)`,
          }}
        />
      </div>

      {displayLayout === "bold-block" ||
      displayLayout === "typewriter" ||
      displayLayout === "karaoke-wipe" ||
      displayLayout === "dual-script" ? (
        <div
          style={{ "--wc-lyric-scale": isFullscreen ? 1.28 : 1 } as CSSProperties}
          className={`relative z-10 flex-1 min-h-0 h-full min-h-[360px] ${
            isFullscreen ? "pb-6" : "pb-20"
          }`}
        >
          {displayLayout === "bold-block" ? (
            <BoldBlockLyrics
              cues={boldBlockCues}
              currentTimeSec={currentTimeSec}
              getCurrentTime={getCurrentTime}
              durationSec={durationSec}
              isPlaying={isPlaying}
              tempoRatio={ratio}
              syncOffsetSec={syncOffset}
              cuesAlreadyScaled={false}
              accentColor={accentColor}
              coverUrl={coverUrl}
              showTimestamps={showTimestamps}
              onSeek={onSeekTo}
              className="h-full"
            />
          ) : displayLayout === "typewriter" ? (
            <TypewriterLyrics
              cues={boldBlockCues}
              currentTimeSec={currentTimeSec}
              getCurrentTime={getCurrentTime}
              durationSec={durationSec}
              isPlaying={isPlaying}
              tempoRatio={ratio}
              syncOffsetSec={syncOffset}
              cuesAlreadyScaled={false}
              accentColor={accentColor}
              coverUrl={coverUrl}
              showTimestamps={showTimestamps}
              onSeek={onSeekTo}
              className="h-full"
            />
          ) : displayLayout === "karaoke-wipe" ? (
            <KaraokeWipeLyrics
              cues={boldBlockCues}
              currentTimeSec={currentTimeSec}
              getCurrentTime={getCurrentTime}
              durationSec={durationSec}
              isPlaying={isPlaying}
              tempoRatio={ratio}
              syncOffsetSec={syncOffset}
              cuesAlreadyScaled={false}
              accentColor={accentColor}
              coverUrl={coverUrl}
              showTimestamps={showTimestamps}
              onSeek={onSeekTo}
              className="h-full"
            />
          ) : (
            <DualScriptLyrics
              tracks={dualScriptTracks}
              currentTimeSec={currentTimeSec}
              getCurrentTime={getCurrentTime}
              durationSec={durationSec}
              isPlaying={isPlaying}
              tempoRatio={ratio}
              syncOffsetSec={syncOffset}
              cuesAlreadyScaled={false}
              accentColor={accentColor}
              coverUrl={coverUrl}
              showTimestamps={showTimestamps}
              onSeek={onSeekTo}
              className="h-full"
            />
          )}
        </div>
      ) : (
        <>
          {/* Pure scrollable lyrics viewport */}
          <div
            ref={containerRef}
            onWheel={handleManualScroll}
            onTouchMove={handleManualScroll}
            className="relative z-10 flex-1 min-h-0 overflow-y-auto px-6 py-8 pb-36 sm:px-10"
          >
            {cues.length === 0 ? (
              <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center">
                <Languages className="mb-3 h-7 w-7 text-zinc-600" />
                <p className="text-sm font-medium text-zinc-300">
                  {activeSource === "official"
                    ? "No Official lyrics loaded yet"
                    : "No WC Lyrics transcribed yet"}
                </p>
                <p className="mt-1 max-w-xs text-xs text-zinc-500">
                  {activeSource === "official"
                    ? "Use Fetch Official Lyrics or Import .lrc / .srt from the right panel."
                    : "Run Transcribe on the right panel to generate synced cues from vocals."}
                </p>
              </div>
            ) : displayLayout === "focus" ? (
              <div
                className={`mx-auto flex flex-col items-center space-y-5 py-10 text-center ${
                  isFullscreen ? "max-w-5xl space-y-7" : "max-w-2xl"
                }`}
              >
                {cues.map((cue) => {
                  const isActive = cue.id === activeCueId;
                  const text = resolveCueText(cue, displayLang);
                  const playbackTarget = Math.max(0, (cue.start + syncOffset) / ratio);
                  return (
                    <button
                      key={cue.id}
                      ref={isActive ? activeRowRef : null}
                      type="button"
                      onClick={() => onSeekTo(playbackTarget)}
                      style={
                        isActive
                          ? {
                              color: "#ffffff",
                              textShadow: `0 0 28px color-mix(in srgb, ${accentColor} 45%, transparent)`,
                            }
                          : undefined
                      }
                      className={`group flex max-w-full flex-col items-center rounded-xl px-4 py-2 transition-all duration-200 ${
                        isActive
                          ? isFullscreen
                            ? "scale-[1.03] text-4xl font-semibold leading-snug tracking-[-0.015em] sm:text-6xl"
                            : "scale-[1.03] text-2xl font-semibold leading-snug tracking-[-0.015em] sm:text-3xl"
                          : isFullscreen
                            ? "text-xl font-medium leading-relaxed text-zinc-500/75 hover:text-zinc-300 sm:text-2xl"
                            : "text-base font-medium leading-relaxed text-zinc-500/75 hover:text-zinc-300 sm:text-lg"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        {isActive && (
                          <Play
                            className="h-4 w-4 shrink-0 fill-current"
                            style={{ color: accentColor }}
                          />
                        )}
                        <span>{text}</span>
                      </span>
                      {showTimestamps && (
                        <span className="mt-1 font-mono text-[10px] tabular-nums text-zinc-500">
                          {formatTs(playbackTarget)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div
                className={`mx-auto space-y-1.5 ${
                  isFullscreen ? "max-w-4xl space-y-2.5" : "max-w-2xl"
                }`}
              >
                {cues.map((cue) => {
                  const isActive = cue.id === activeCueId;
                  const text = resolveCueText(cue, displayLang);
                  const playbackTarget = Math.max(0, (cue.start + syncOffset) / ratio);
                  return (
                    <button
                      key={cue.id}
                      ref={isActive ? activeRowRef : null}
                      type="button"
                      onClick={() => onSeekTo(playbackTarget)}
                      style={
                        isActive
                          ? {
                              backgroundColor: `color-mix(in srgb, ${accentColor} 12%, #0a0b0f)`,
                              borderColor: `color-mix(in srgb, ${accentColor} 42%, transparent)`,
                            }
                          : undefined
                      }
                      className={`flex w-full items-start gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                        isActive
                          ? "text-white font-semibold"
                          : "border-transparent text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-200"
                      }`}
                    >
                      {showTimestamps && (
                        <span
                          className={`mt-0.5 shrink-0 font-mono tabular-nums ${
                            isFullscreen ? "w-14 text-[14px]" : "w-11 text-[11px]"
                          }`}
                          style={{ color: isActive ? accentColor : "rgb(113 113 122)" }}
                        >
                          {formatTs(playbackTarget)}
                        </span>
                      )}
                      <span className="mt-1 flex w-3.5 shrink-0 items-center justify-center">
                        {isActive && (
                          <Play
                            className="h-3 w-3 fill-current"
                            style={{ color: accentColor }}
                          />
                        )}
                      </span>
                      <span
                        className={`flex-1 leading-relaxed ${
                          isFullscreen ? "text-[22px] sm:text-[26px]" : "text-[15px]"
                        }`}
                      >
                        {text}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Floating Sync-to-current pill when manually scrolled */}
          {autoScroll && scrollPaused && activeCueId !== null && (
            <button
              type="button"
              onClick={handleSyncToCurrent}
              style={{
                borderColor: `color-mix(in srgb, ${accentColor} 45%, transparent)`,
                backgroundColor: `color-mix(in srgb, ${accentColor} 16%, #0a0b0f)`,
              }}
              className="absolute bottom-28 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[11px] font-medium text-white shadow-2xl backdrop-blur-md transition-transform hover:scale-105"
            >
              <ArrowDown className="h-3 w-3" style={{ color: accentColor }} />
              Sync to current
            </button>
          )}
        </>
      )}
    </div>
  );
}

export interface LyricsControlRailProps {
  trackId: string;
  trackReady: boolean;
  stemsCached: boolean;
  officialLyrics: TrackLyrics | undefined;
  wcLyrics: TrackLyrics | undefined;
  activeSource: LyricsSourceKey;
  displayLang: LyricsDisplayLanguage;
  displayLayout: LyricsDisplayLayout;
  autoScroll: boolean;
  showTimestamps: boolean;
  activeTempoRatio: number;
  accentColor: string;
  fetching: boolean;
  transcribing: boolean;
  separating?: boolean;
  importing: boolean;
  romanizing: boolean;
  onSelectSource: (source: LyricsSourceKey) => void;
  onChangeDisplayLang: (lang: LyricsDisplayLanguage) => void;
  onChangeDisplayLayout: (layout: LyricsDisplayLayout) => void;
  onToggleAutoScroll: (next: boolean) => void;
  onToggleTimestamps: (next: boolean) => void;
  onFetchOfficial: () => void;
  onSeparate?: () => void;
  onTranscribe: (language: WhisperLanguage, model: WhisperModel) => void;
  onImportLrc: (lrcText: string) => Promise<void>;
  onRomanize: (opts: { force: boolean; target: "all" | "hinglish" | "english" }) => void;
  onUpdateOffset: (nextOffsetSec: number) => void;
}

export function LyricsControlRail({
  trackId,
  trackReady,
  stemsCached,
  officialLyrics,
  wcLyrics,
  activeSource,
  displayLang,
  displayLayout,
  autoScroll,
  showTimestamps,
  activeTempoRatio,
  accentColor,
  fetching,
  transcribing,
  separating = false,
  importing,
  romanizing,
  onSelectSource,
  onChangeDisplayLang,
  onChangeDisplayLayout,
  onToggleAutoScroll,
  onToggleTimestamps,
  onFetchOfficial,
  onSeparate,
  onTranscribe,
  onImportLrc,
  onRomanize,
  onUpdateOffset,
}: LyricsControlRailProps) {
  const [whisperLang, setWhisperLang] = useState<WhisperLanguage>("auto");
  const [whisperModel, setWhisperModel] = useState<WhisperModel>("large-v3-turbo");
  const [ioTab, setIoTab] = useState<"import" | "export">("import");
  const [lrcInput, setLrcInput] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeLyrics = activeSource === "official" ? officialLyrics : wcLyrics;
  const cues = activeLyrics?.cues ?? [];
  const hasCues = cues.length > 0;
  const syncOffset = activeLyrics?.sync_offset_sec ?? 0.0;
  const ratio = activeTempoRatio > 0 ? activeTempoRatio : 1.0;

  const hasHinglish = cues.some((c) => Boolean(c.text_romanized));
  const hasEnglish = cues.some((c) => Boolean(c.text_english));
  const isTargetCached =
    displayLang === "hinglish"
      ? hasHinglish
      : displayLang === "english"
        ? hasEnglish
        : hasHinglish && hasEnglish;

  const translateTarget: "all" | "hinglish" | "english" =
    displayLang === "hinglish" ? "hinglish" : displayLang === "english" ? "english" : "all";

  const exportMode: "original" | "romanized" | "english" =
    displayLang === "hinglish"
      ? "romanized"
      : displayLang === "english"
        ? "english"
        : "original";

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    if (!text.trim()) return;
    await onImportLrc(text);
    setLrcInput("");
  };

  const frostedBtn =
    "relative inline-flex w-full cursor-pointer items-center justify-center gap-1.5 overflow-hidden rounded-lg px-3 py-2 text-[13px] font-medium text-zinc-100 transition duration-150 hover:brightness-115 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40";
  const selectStyle = {
    color: accentColor,
    borderColor: accentColor,
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-[#08090c]">
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
        {/* 1. Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Languages className="h-4 w-4" style={{ color: accentColor }} />
            <h2 className="text-[14px] font-semibold tracking-tight text-white">Lyrics / CC</h2>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="font-mono text-[12.5px] font-semibold italic uppercase tracking-wide"
              style={{ color: accentColor }}
            >
              {sourceBadgeLabel(activeLyrics)}
            </span>
            {activeLyrics?.detected_language && activeLyrics.detected_language !== "auto" && (
              <span className="rounded-md border border-white/[0.08] bg-[#0a0b0f] px-1.5 py-0.5 font-mono text-[11px] uppercase text-zinc-300">
                {activeLyrics.detected_language}
              </span>
            )}
          </div>
        </div>

        {/* Low confidence warning */}
        {activeLyrics?.low_confidence && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-950/20 px-2.5 py-2 text-[12px] text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>Low auto-detect confidence. Pick language below & re-transcribe.</span>
          </div>
        )}

        {/* 2. Source Tabs (2-up pill): Official | WC Lyrics */}
        <div className="grid grid-cols-2 rounded-xl border border-white/[0.06] bg-[#050607] p-1">
          {(
            [
              { key: "official", label: "Official" },
              { key: "wc", label: "WC Lyrics" },
            ] as const
          ).map((item) => {
            const active = activeSource === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectSource(item.key)}
                style={active ? { backgroundColor: accentColor } : undefined}
                className={`flex items-center justify-center rounded-lg px-2 py-1.5 text-[13px] transition-colors ${
                  active
                    ? "font-semibold text-[#050608]"
                    : "font-medium text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* 3. Language Tabs (3-up pill) + Translate / Re-translate */}
        <div className="space-y-2 border-t border-white/[0.06] pt-3">
          <div className="grid grid-cols-3 rounded-xl border border-white/[0.06] bg-[#050607] p-1">
            {(
              [
                { key: "original", label: "Original" },
                { key: "hinglish", label: "Hinglish" },
                { key: "english", label: "English" },
              ] as const
            ).map((tab) => {
              const active = displayLang === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => onChangeDisplayLang(tab.key)}
                  style={active ? { backgroundColor: accentColor } : undefined}
                  className={`rounded-lg px-2 py-1 text-[13px] transition-colors ${
                    active
                      ? "font-semibold text-[#050608]"
                      : "font-medium text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={!hasCues || romanizing}
            onClick={() =>
              onRomanize({
                force: isTargetCached,
                target: translateTarget,
              })
            }
            className={frostedBtn}
          >
            <FrostedGlassLayer accentColor={accentColor} radiusClass="rounded-lg" />
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {romanizing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: accentColor }} />
              ) : isTargetCached ? (
                <RotateCw className="h-3.5 w-3.5" style={{ color: accentColor }} />
              ) : (
                <Sparkles className="h-3.5 w-3.5" style={{ color: accentColor }} />
              )}
              {romanizing
                ? "Translating…"
                : isTargetCached
                  ? "Re-translate"
                  : "Translate"}
            </span>
          </button>
        </div>

        {/* 4. Official Fetch Action */}
        <div className="border-t border-white/[0.06] pt-3">
          <button
            type="button"
            disabled={!trackReady || fetching}
            onClick={onFetchOfficial}
            className={frostedBtn}
          >
            <FrostedGlassLayer accentColor={accentColor} radiusClass="rounded-lg" />
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {fetching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Globe className="h-3.5 w-3.5 text-zinc-300" />
              )}
              {fetching ? "Fetching LRCLIB…" : "Fetch Official Lyrics"}
            </span>
          </button>
        </div>

        {/* 5. WC Lyrics Settings */}
        <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
          <div
            className="text-[13.5px] font-semibold uppercase tracking-wider"
            style={{ color: accentColor }}
          >
            WC Lyrics (Whisper)
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Lyrics language"
              value={whisperLang}
              onChange={(e) => setWhisperLang(e.target.value as WhisperLanguage)}
              style={selectStyle}
              className="rounded-lg border bg-[#0a0b0f] px-2 py-1.5 text-[13px] font-medium outline-none"
            >
              <option value="auto">Auto-detect</option>
              <optgroup label="South Asian">
                {SOUTH_ASIAN_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Global">
                {GLOBAL_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </optgroup>
            </select>

            <select
              aria-label="Whisper model"
              value={whisperModel}
              onChange={(e) => setWhisperModel(e.target.value as WhisperModel)}
              style={selectStyle}
              className="rounded-lg border bg-[#0a0b0f] px-2 py-1.5 text-[13px] font-medium outline-none"
            >
              <option value="large-v3-turbo">Fast (Turbo)</option>
              <option value="large-v3">Accurate (v3)</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            {!stemsCached && onSeparate && (
              <button
                type="button"
                disabled={!trackReady || separating}
                onClick={onSeparate}
                className={frostedBtn}
              >
                <FrostedGlassLayer accentColor={accentColor} radiusClass="rounded-lg" />
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  {separating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {separating ? "Separating…" : "Separate Stems"}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={!trackReady || !stemsCached || transcribing}
              onClick={() => onTranscribe(whisperLang, whisperModel)}
              title={!stemsCached ? "Separate stems first" : "Transcribe vocals with Whisper"}
              className={frostedBtn}
            >
              <FrostedGlassLayer accentColor={accentColor} radiusClass="rounded-lg" />
              <span className="relative z-10 inline-flex items-center gap-1.5">
                {transcribing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {transcribing ? "Transcribing…" : "Transcribe"}
              </span>
            </button>
          </div>
        </div>

        {/* 6. Timing Adjustments */}
        <div className="space-y-2 border-t border-white/[0.06] pt-3">
          <div className="flex items-center justify-between">
            <span
              className="text-[13.5px] font-semibold uppercase tracking-wider"
              style={{ color: accentColor }}
            >
              Timing
            </span>
            <span className="font-mono text-[13px] font-medium tabular-nums text-zinc-200">
              {syncOffset >= 0 ? `+${syncOffset.toFixed(1)}s` : `${syncOffset.toFixed(1)}s`}
            </span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {[
              { label: "-0.5s", next: Number((syncOffset - 0.5).toFixed(2)) },
              { label: "-0.1s", next: Number((syncOffset - 0.1).toFixed(2)) },
              { label: "±0.0s", next: 0 },
              { label: "+0.1s", next: Number((syncOffset + 0.1).toFixed(2)) },
              { label: "+0.5s", next: Number((syncOffset + 0.5).toFixed(2)) },
            ].map((btn) => (
              <button
                key={btn.label}
                type="button"
                disabled={!hasCues}
                onClick={() => onUpdateOffset(btn.next)}
                className="rounded-lg border border-white/[0.08] bg-[#0a0b0f] py-1.5 font-mono text-[12px] tabular-nums text-zinc-200 hover:border-white/[0.2] hover:text-white disabled:opacity-40"
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* 7. Import / Export (2-up pill tabs) */}
        <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
          <div className="grid grid-cols-2 rounded-xl border border-white/[0.06] bg-[#050607] p-1">
            {(["import", "export"] as const).map((tab) => {
              const active = ioTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setIoTab(tab)}
                  style={active ? { backgroundColor: accentColor } : undefined}
                  className={`rounded-lg py-1.5 text-[13px] capitalize transition-colors ${
                    active
                      ? "font-semibold text-[#050608]"
                      : "font-medium text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {tab}
                </button>
              );
            })}
          </div>

          {ioTab === "import" ? (
            <div className="space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".lrc,.srt,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  void handleFileUpload(file);
                }}
              />
              <button
                type="button"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className={frostedBtn}
              >
                <FrostedGlassLayer accentColor={accentColor} radiusClass="rounded-lg" />
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <FileUp className="h-3.5 w-3.5 text-zinc-300" />
                  Upload .lrc / .srt file
                </span>
              </button>
              <textarea
                rows={3}
                value={lrcInput}
                onChange={(e) => setLrcInput(e.target.value)}
                placeholder="Or paste .lrc / .srt timestamps…"
                className="w-full rounded-xl border border-white/[0.08] bg-[#050607] p-2.5 font-mono text-[12px] text-zinc-200 placeholder-zinc-600 outline-none focus:border-white/[0.2]"
              />
              {lrcInput.trim() && (
                <button
                  type="button"
                  disabled={importing}
                  onClick={async () => {
                    await onImportLrc(lrcInput);
                    setLrcInput("");
                  }}
                  style={{ backgroundColor: accentColor }}
                  className="w-full rounded-lg py-2 text-[13px] font-semibold text-[#050608] transition hover:brightness-110 disabled:opacity-40"
                >
                  {importing ? "Importing…" : "Import Pasted Lyrics"}
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {(["lrc", "srt"] as const).map((fmt) =>
                hasCues ? (
                  <a
                    key={fmt}
                    href={lyricsExportUrl(trackId, fmt, ratio, exportMode, activeSource)}
                    download
                    className={frostedBtn}
                  >
                    <FrostedGlassLayer accentColor={accentColor} radiusClass="rounded-lg" />
                    <span className="relative z-10 inline-flex items-center gap-1.5">
                      <Download className="h-3.5 w-3.5 text-zinc-300" />
                      Download .{fmt}
                    </span>
                  </a>
                ) : (
                  <span
                    key={fmt}
                    className="inline-flex cursor-not-allowed items-center justify-center gap-1.5 rounded-lg border border-white/[0.05] bg-[#0a0b0f]/50 py-2 text-[13px] font-medium text-zinc-600"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download .{fmt}
                  </span>
                ),
              )}
            </div>
          )}
        </div>

        {/* 8. Options (bottom) */}
        <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
          <div
            className="text-[13.5px] font-semibold uppercase tracking-wider"
            style={{ color: accentColor }}
          >
            Options
          </div>
          <label className="flex cursor-pointer items-center justify-between text-[13px] text-zinc-200">
            <span>Auto-scroll</span>
            <button
              type="button"
              role="switch"
              aria-checked={autoScroll}
              aria-label="Toggle Auto-scroll"
              onClick={() => onToggleAutoScroll(!autoScroll)}
              style={{
                backgroundColor: autoScroll ? accentColor : "rgba(255,255,255,0.14)",
              }}
              className="relative inline-flex h-5 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors"
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#050607] shadow transition-transform ${
                  autoScroll ? "translate-x-[31px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </label>
          <label className="flex cursor-pointer items-center justify-between text-[13px] text-zinc-200">
            <span>Timestamps</span>
            <button
              type="button"
              role="switch"
              aria-checked={showTimestamps}
              aria-label="Toggle Timestamps"
              onClick={() => onToggleTimestamps(!showTimestamps)}
              style={{
                backgroundColor: showTimestamps ? accentColor : "rgba(255,255,255,0.14)",
              }}
              className="relative inline-flex h-5 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors"
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[#050607] shadow transition-transform ${
                  showTimestamps ? "translate-x-[31px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </label>
          <div className="flex items-center justify-between text-[13px] text-zinc-200">
            <label htmlFor="lyrics-style-select">Style</label>
            <select
              id="lyrics-style-select"
              value={displayLayout}
              onChange={(e) => onChangeDisplayLayout(e.target.value as LyricsStyleId)}
              style={selectStyle}
              className="rounded-lg border bg-[#0a0b0f] px-2.5 py-1 text-[13px] font-medium outline-none"
            >
              {LYRICS_STYLE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </div>
  );
}
