import { AlertTriangle, Download, FileText, Globe, Languages, Loader2, Sparkles } from "lucide-react";
import { useState } from "react";
import { lyricsExportUrl } from "../api/client";
import type { TrackLyrics, WhisperLanguage, WhisperModel } from "../types/wavecraft";
import { SyncedLyricsBox } from "./SyncedLyricsBox";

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

interface LyricsPanelProps {
  trackId: string;
  trackReady: boolean;
  stemsCached: boolean;
  lyrics: TrackLyrics | undefined;
  currentTimeSec: number;
  activeTempoRatio: number;
  fetching: boolean;
  transcribing: boolean;
  separating?: boolean;
  importing: boolean;
  romanizing: boolean;
  hideLyricsBox?: boolean;
  fullHeight?: boolean;
  onFetchOfficial: () => void;
  onSeparate?: () => void;
  onTranscribe: (language: WhisperLanguage, model: WhisperModel) => void;
  onImportLrc: (lrcText: string) => Promise<void>;
  onRomanize: () => void;
  onUpdateOffset: (nextOffsetSec: number) => void;
  onSeekTo: (originalTimeSec: number) => void;
}

export function LyricsPanel({
  trackId,
  trackReady,
  stemsCached,
  lyrics,
  currentTimeSec,
  activeTempoRatio,
  fetching,
  transcribing,
  separating = false,
  importing,
  romanizing,
  hideLyricsBox = false,
  fullHeight = false,
  onFetchOfficial,
  onSeparate,
  onTranscribe,
  onImportLrc,
  onRomanize,
  onUpdateOffset,
  onSeekTo,
}: LyricsPanelProps) {
  const [language, setLanguage] = useState<WhisperLanguage>("auto");
  const [whisperModel, setWhisperModel] = useState<WhisperModel>("large-v3-turbo");
  const [displayMode, setDisplayMode] = useState<"original" | "romanized" | "english">("original");
  const [autoScroll, setAutoScroll] = useState(true);
  const [showImport, setShowImport] = useState(false);
  const [lrcInput, setLrcInput] = useState("");

  const cues = lyrics?.cues ?? [];
  const hasRomanized = cues.some((c) => Boolean(c.text_romanized));
  const hasEnglish = cues.some((c) => Boolean(c.text_english));
  const ratio = activeTempoRatio > 0 ? activeTempoRatio : 1.0;
  const syncOffset = lyrics?.sync_offset_sec ?? 0.0;
  const isLrclib = lyrics?.source === "lrclib";
  const isImportedLrc = lyrics?.source === "imported_lrc";

  // Map current playback time back to original stem timeline, accounting for syncOffset
  const effectiveOriginalTime = currentTimeSec * ratio - syncOffset;
  const activeCueId =
    cues.find((c) => effectiveOriginalTime >= c.start && effectiveOriginalTime <= c.end)?.id ??
    null;

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Languages className="h-4 w-4 text-zinc-400" />
          <h3 className="text-sm font-semibold text-zinc-200">Synced Lyrics / CC</h3>
          {lyrics && (
            <>
              <span
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase ${
                  isLrclib
                    ? "border-emerald-700/70 bg-emerald-950/50 text-emerald-300"
                    : isImportedLrc
                      ? "border-amber-700/70 bg-amber-950/50 text-amber-300"
                      : "border-sky-700/70 bg-sky-950/50 text-sky-300"
                }`}
              >
                {isLrclib ? "LRCLIB" : isImportedLrc ? "Imported .lrc" : "Whisper"}
              </span>
              {!isLrclib && !isImportedLrc && (
                <span className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] uppercase text-zinc-300">
                  {lyrics.detected_language} ({Math.round(lyrics.language_probability * 100)}%)
                </span>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!trackReady || fetching}
            onClick={onFetchOfficial}
            className="inline-flex items-center gap-1.5 rounded border border-emerald-700/70 bg-emerald-950/40 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-40"
          >
            {fetching ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Globe className="h-3 w-3" />
            )}
            Fetch Official Lyrics
          </button>

          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as WhisperLanguage)}
            aria-label="Whisper transcription language"
            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
          >
            <option value="auto">Auto-detect</option>
            <optgroup label="Indian & South Asian">
              {SOUTH_ASIAN_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Global">
              {GLOBAL_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </optgroup>
          </select>
          <select
            value={whisperModel}
            onChange={(e) => setWhisperModel(e.target.value as WhisperModel)}
            aria-label="Whisper model quality"
            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
          >
            <option value="large-v3-turbo">Fast (Turbo)</option>
            <option value="large-v3">Accurate (v3)</option>
          </select>
          {trackReady && !stemsCached && onSeparate && (
            <button
              type="button"
              disabled={separating}
              aria-busy={separating}
              onClick={onSeparate}
              className="inline-flex items-center gap-1.5 rounded border border-amber-600/60 bg-amber-950/40 px-2.5 py-1 text-xs font-medium text-amber-200 hover:bg-amber-900/50 disabled:opacity-40"
            >
              {separating && <Loader2 className="h-3 w-3 animate-spin" />}
              {separating ? "Separating…" : "Separate Stems"}
            </button>
          )}
          <button
            type="button"
            disabled={!trackReady || !stemsCached || transcribing}
            title={!stemsCached ? "Separate stems first" : ""}
            onClick={() => onTranscribe(language, whisperModel)}
            className="inline-flex items-center gap-1.5 rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-700 disabled:opacity-40"
          >
            {transcribing && <Loader2 className="h-3 w-3 animate-spin" />}
            Transcribe (Whisper)
          </button>
          <button
            type="button"
            disabled={!trackReady}
            onClick={() => setShowImport((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
          >
            <FileText className="h-3 w-3" />
            Import .lrc
          </button>
        </div>
      </div>

      {showImport && (
        <div className="rounded border border-zinc-800 bg-zinc-950/70 p-3 space-y-2">
          <textarea
            value={lrcInput}
            onChange={(e) => setLrcInput(e.target.value)}
            rows={4}
            placeholder={"[00:12.50] First lyric line\n[00:18.00] Second lyric line"}
            className="w-full rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!lrcInput.trim() || importing}
              onClick={async () => {
                try {
                  await onImportLrc(lrcInput);
                  setShowImport(false);
                  setLrcInput("");
                } catch {
                  // error banner handled by App
                }
              }}
              className="inline-flex items-center gap-1.5 rounded bg-emerald-500 px-3 py-1 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              {importing && <Loader2 className="h-3 w-3 animate-spin" />}
              Save .lrc
            </button>
          </div>
        </div>
      )}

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

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center rounded border border-zinc-700 bg-zinc-950 text-[11px]">
                <button
                  type="button"
                  onClick={() => onUpdateOffset(Number((syncOffset - 0.5).toFixed(2)))}
                  className="px-1.5 py-0.5 text-zinc-300 hover:bg-zinc-800 rounded-l"
                >
                  -0.5s
                </button>
                <button
                  type="button"
                  title="Reset sync offset"
                  onClick={() => onUpdateOffset(0.0)}
                  className="border-x border-zinc-800 px-2 py-0.5 font-mono text-zinc-400 hover:text-zinc-200"
                >
                  {syncOffset >= 0 ? `+${syncOffset.toFixed(1)}s` : `${syncOffset.toFixed(1)}s`}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateOffset(Number((syncOffset + 0.5).toFixed(2)))}
                  className="px-1.5 py-0.5 text-zinc-300 hover:bg-zinc-800 rounded-r"
                >
                  +0.5s
                </button>
              </div>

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

          {!hideLyricsBox && (
            <SyncedLyricsBox
              cues={cues}
              activeCueId={activeCueId}
              displayMode={displayMode}
              ratio={ratio}
              syncOffset={syncOffset}
              autoScroll={autoScroll}
              maxHeightClass={fullHeight ? "max-h-[calc(100vh-330px)] min-h-[280px]" : "max-h-[240px]"}
              onToggleAutoScroll={() => setAutoScroll((prev) => !prev)}
              onSeekTo={onSeekTo}
            />
          )}
        </>
      )}
    </div>
  );
}
