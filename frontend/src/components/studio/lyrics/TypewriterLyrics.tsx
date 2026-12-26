import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';

/* ============================================================================
 * Shared contract (matches BoldBlockLyrics.tsx)
 * ========================================================================== */

export interface LyricWord {
  text: string;
  start: number; // seconds, same timeline as the cues
  end: number;
}

export interface LyricCue {
  id: string | number;
  start: number;
  end: number; // pass end <= start when unknown (plain .lrc)
  text: string;
  words?: LyricWord[];
  emphasisWords?: string[]; // contract parity; unused here
}

export interface TypewriterLyricsProps {
  cues: LyricCue[];
  /** Current playback time in seconds (fallback when getCurrentTime is omitted). */
  currentTimeSec: number;
  /** Optional 60fps audio-element clock getter. */
  getCurrentTime?: () => number;
  durationSec: number;
  isPlaying: boolean;
  tempoRatio?: number;
  syncOffsetSec?: number;
  /** true: cues are in playback time. false: raw original-track seconds. */
  cuesAlreadyScaled?: boolean;
  accentColor?: string;
  coverUrl?: string | null;
  showTimestamps?: boolean;
  /** Seek callback in player-timeline seconds. */
  onSeek?: (timeSec: number) => void;
  onCopyLine?: (text: string) => void;
  className?: string;
}

/* ============================================================================
 * Shared pure helpers (same semantics as BoldBlockLyrics.tsx)
 * ========================================================================== */

const LOOKAHEAD = 0.08;
const INTERLUDE_MIN_GAP = 4;
const INTERLUDE_DELAY = 0.6;
const OUTRO_DELAY = 1.5;
const FALLBACK_CUE_LEN = 4.5;
const HISTORY_DEPTH = 5;

export function resolveCueTime(rawPlayerSec: number, tempoRatio = 1, syncOffsetSec = 0, cuesAlreadyScaled = false): number {
  return (cuesAlreadyScaled ? rawPlayerSec : rawPlayerSec * tempoRatio) + syncOffsetSec;
}

export function cueTimeToPlayerTime(cueSec: number, tempoRatio = 1, syncOffsetSec = 0, cuesAlreadyScaled = false): number {
  const t = cueSec - syncOffsetSec;
  return cuesAlreadyScaled ? t : t / (tempoRatio || 1);
}

export function effectiveCueEnd(cues: LyricCue[], i: number, durationCueSec = Infinity): number {
  const cue = cues[i];
  if (cue.end > cue.start) return cue.end;
  const limit = cues[i + 1]?.start ?? (durationCueSec > cue.start ? durationCueSec : Infinity);
  return Math.min(limit, cue.start + FALLBACK_CUE_LEN);
}

export function findLastStartedIndex(cues: LyricCue[], t: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start - LOOKAHEAD <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

export type StageMode = 'empty' | 'pre-intro' | 'active' | 'interlude' | 'outro';

export function resolveStage(cues: LyricCue[], t: number, durationCueSec = Infinity): { mode: StageMode; index: number } {
  if (!cues.length) return { mode: 'empty', index: -1 };
  const index = findLastStartedIndex(cues, t);
  if (index < 0) return { mode: 'pre-intro', index };
  const end = effectiveCueEnd(cues, index, durationCueSec);
  const next = cues[index + 1];
  let mode: StageMode = 'active';
  if (!next) {
    if (t > end + OUTRO_DELAY) mode = 'outro';
  } else if (next.start - end >= INTERLUDE_MIN_GAP && t > end + INTERLUDE_DELAY) {
    mode = 'interlude';
  }
  return { mode, index };
}

export type Script = 'latin' | 'indic' | 'arabic';

export function detectScript(text: string): Script {
  if (/[\u0600-\u06FF]/.test(text)) return 'arabic';
  if (/[\u0900-\u0D7F]/.test(text)) return 'indic';
  return 'latin';
}

export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.trim().split(/\s+/)) {
    if (!raw) continue;
    if (out.length && !/[\p{L}\p{M}\p{N}]/u.test(raw)) out[out.length - 1] += ` ${raw}`;
    else out.push(raw);
  }
  return out;
}

/* ============================================================================
 * Typing engine
 * ========================================================================== */

const graphemeSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** Virama (Devanagari…Malayalam, except Tamil whose pulli stands alone) or ZWJ. */
const JOINS_NEXT = /[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0C4D\u0CCD\u0D4D\u200D]$/;
const graphemeCache = new Map<string, string[]>();

/** Grapheme clusters, with Indic conjuncts kept whole on every browser. */
export function toGraphemes(text: string): string[] {
  if (!text) return [];
  const hit = graphemeCache.get(text);
  if (hit) return hit;
  const parts = graphemeSegmenter ? Array.from(graphemeSegmenter.segment(text), (s) => s.segment) : Array.from(text);
  const out: string[] = [];
  for (const g of parts) {
    const prev = out[out.length - 1];
    if (prev && (JOINS_NEXT.test(prev) || /^\p{M}/u.test(g)) && !/^\s/.test(g)) out[out.length - 1] += g;
    else out.push(g);
  }
  graphemeCache.set(text, out);
  if (graphemeCache.size > 600) graphemeCache.delete(graphemeCache.keys().next().value!);
  return out;
}

export interface CueTypeSchedule {
  cueId: string | number;
  start: number;
  end: number;
  typingEnd: number;
  graphemes: string[];
  revealTimes: number[];
  script: Script;
  wordSynced: boolean;
}

function graphemeWeight(g: string): number {
  if (/^\s/.test(g)) return 0.7;
  if (/^[,;:،؛]/.test(g)) return 2.4;
  if (/^[.?!—…।॥۔؟]/.test(g)) return 3;
  return 1;
}

export function buildTypeSchedule(cues: LyricCue[], i: number, durationCueSec = Infinity): CueTypeSchedule {
  const cue = cues[i];
  const tokens = tokenize(cue.text);
  const text = tokens.join(' ');
  const start = cue.start;
  // an overlapping next cue cuts this one short, so finish typing before it arrives
  const end = Math.max(start, Math.min(effectiveCueEnd(cues, i, durationCueSec), cues[i + 1]?.start ?? Infinity));
  const words = cue.words;
  const wordSynced = !!words && words.length > 0 && words.length === tokens.length;
  let graphemes: string[] = [];
  const revealTimes: number[] = [];
  let typingEnd: number;

  if (wordSynced) {
    const clamp = (t: number) => Math.min(end, Math.max(start, t));
    let last = start;
    const push = (g: string, t: number) => {
      last = Math.max(last, clamp(t));
      graphemes.push(g);
      revealTimes.push(last);
    };
    tokens.forEach((token, w) => {
      const parts = toGraphemes(token);
      const from = clamp(words[w].start);
      const to = Math.max(from, clamp(words[w].end));
      parts.forEach((g, k) => push(g, from + (k / parts.length) * (to - from)));
      if (w < tokens.length - 1) push(' ', to + Math.max(0, clamp(words[w + 1].start) - to) / 2);
    });
    typingEnd = last;
  } else {
    graphemes = toGraphemes(text);
    const span = Math.max(0.4, end - start);
    typingEnd = start + span - Math.min(0.45, span * 0.14);
    // a punctuation weight is the pause *after* that mark
    const weights = graphemes.map(graphemeWeight);
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    for (const w of weights) {
      revealTimes.push(start + (acc / total) * (typingEnd - start));
      acc += w;
    }
  }
  return { cueId: cue.id, start, end, typingEnd, graphemes, revealTimes, script: detectScript(text), wordSynced };
}

/** Binary search: number of graphemes whose reveal time is <= t. */
export function findRevealedGraphemeCount(revealTimes: number[], t: number): number {
  let lo = 0;
  let hi = revealTimes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (revealTimes[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/* ============================================================================
 * Presentation
 * ========================================================================== */

const formatTime = (s: number) => {
  const v = Math.max(0, Math.floor(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
};

const LADDER = [0.58, 0.42, 0.28, 0.17, 0.09];
const EASE = 'cubic-bezier(.22,1,.36,1)';

const MONO = "'JetBrains Mono','Fira Code',ui-monospace,SFMono-Regular,Menlo";
const NOTO = "'Noto Sans Devanagari','Noto Sans Gurmukhi','Noto Sans Tamil'";

const CSS = `
.wc-tw-root{background:#050607;color:#fff;outline:none}
.wc-tw-root:focus-visible{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 60%,transparent)}
.wc-tw-glow{position:absolute;left:0;right:0;top:61%;height:46%;transform:translateY(-50%);background:radial-gradient(ellipse 45% 50% at 50% 50%,var(--accent),transparent 100%);opacity:.06;transition:opacity 700ms ease}
.wc-tw-root[data-typing=true] .wc-tw-glow{animation:wc-tw-breathe 2.4s ease-in-out infinite}
.wc-tw-cover{opacity:.05;filter:blur(64px);-webkit-mask-image:radial-gradient(closest-side,#000 20%,transparent);mask-image:radial-gradient(closest-side,#000 20%,transparent)}
/* full height so a line travelling up from the active slot is never clipped */
.wc-tw-history{position:absolute;inset:0;overflow:hidden;-webkit-mask-image:linear-gradient(to bottom,transparent 0,#000 28%);mask-image:linear-gradient(to bottom,transparent 0,#000 28%)}
.wc-tw-col{position:relative;width:100%;max-width:960px;margin:0 auto;padding:0 3.5rem}
.wc-tw-line{position:relative;margin:0;white-space:pre-wrap;overflow-wrap:break-word;text-align:start;transform-origin:left top;font-variant-ligatures:none}
.wc-tw-line[dir=rtl]{transform-origin:right top}
.wc-tw-latin{font-family:${MONO},${NOTO},monospace;line-height:1.32}
.wc-tw-indic{font-family:${MONO},${NOTO},system-ui,sans-serif;line-height:1.45}
.wc-tw-arabic{font-family:'Noto Nastaliq Urdu','Noto Naskh Arabic',${MONO},system-ui,sans-serif;line-height:1.68}
.wc-tw-past{font-size:calc(clamp(1.2rem,2.15vw,1.9rem)*var(--tw-fit,1));font-weight:500;opacity:var(--o);padding:.18em 0;transition:opacity 420ms ${EASE},color 160ms ease,text-shadow 200ms ease;user-select:none}
.wc-tw-past[role=button]{cursor:pointer}
.wc-tw-past:hover,.wc-tw-past:focus-visible{opacity:.82;outline:none}
.wc-tw-active{font-size:calc(clamp(1.65rem,3.1vw,2.75rem)*var(--tw-fit,1)*var(--tw-long,1));font-weight:600;user-select:none}
.wc-tw-active[data-full=true]{text-shadow:0 0 24px color-mix(in srgb,var(--accent) 32%,transparent)}
.wc-tw-rest{visibility:hidden}
/* zero-width anchor: the cursor never takes layout space, so wrapping and letter shaping are unaffected */
.wc-tw-anchor{position:relative}
.wc-tw-cursor{position:absolute;inset-inline-start:1px;bottom:.08em;width:.52em;height:1.05em;border-radius:1px;background:var(--accent);box-shadow:0 0 12px color-mix(in srgb,var(--accent) 55%,transparent);pointer-events:none}
.wc-tw-arabic .wc-tw-cursor{width:.16em}
.wc-tw-blink{animation:wc-tw-blink 1.06s steps(1,end) infinite}
.wc-tw-rest-blink{animation:wc-tw-slow 2.4s ease-in-out infinite}
.wc-tw-flash{color:var(--accent)!important;text-shadow:0 0 18px color-mix(in srgb,var(--accent) 45%,transparent)}
.wc-tw-gutter{position:absolute;inset-inline-end:calc(100% + .6rem);top:50%;transform:translateY(-50%);font:500 .72rem/1 ${MONO},monospace;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.5);white-space:nowrap;text-shadow:none}
[dir=rtl]>.wc-tw-gutter{inset-inline-end:auto;inset-inline-start:calc(100% + .6rem)}
.wc-tw-past>.wc-tw-time{opacity:0;transition:opacity 160ms ease}
.wc-tw-past:hover>.wc-tw-time,.wc-tw-past:focus-visible>.wc-tw-time,.wc-tw-times .wc-tw-past>.wc-tw-time{opacity:1}
.wc-tw-active>.wc-tw-gutter{top:0;transform:none;height:1lh;display:flex;align-items:center;font-size:inherit;line-height:inherit}
.wc-tw-active>.wc-tw-gutter>span{font-size:.8rem}
.wc-tw-bar{position:relative;height:2px;width:min(300px,70%);margin-top:.6rem;background:rgba(255,255,255,.08);overflow:hidden}
.wc-tw-fill{position:absolute;inset:0;background:var(--accent);transform-origin:left;transform:scaleX(0)}
.wc-tw-shine{position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.35),transparent);animation:wc-tw-shine 2.2s linear infinite}
.wc-tw-root[data-playing=false] .wc-tw-shine{animation-play-state:paused}
@keyframes wc-tw-blink{0%{opacity:1}50%{opacity:0}}
@keyframes wc-tw-slow{0%,100%{opacity:.55}50%{opacity:.12}}
@keyframes wc-tw-breathe{0%,100%{opacity:.07}50%{opacity:.1}}
@keyframes wc-tw-shine{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
@media (prefers-reduced-motion:reduce){
.wc-tw-blink,.wc-tw-rest-blink{animation:none;opacity:.55}
.wc-tw-root[data-typing=true] .wc-tw-glow,.wc-tw-shine{animation:none}
.wc-tw-past{transition:opacity 120ms linear}
}`;

interface View {
  mode: StageMode;
  index: number;
  visible: number;
  /** The current cue is over and has moved into history. */
  done: boolean;
}

export function TypewriterLyrics({
  cues: rawCues,
  currentTimeSec,
  getCurrentTime,
  durationSec,
  isPlaying,
  tempoRatio = 1,
  syncOffsetSec = 0,
  cuesAlreadyScaled = false,
  accentColor = '#10B981',
  coverUrl,
  showTimestamps = false,
  onSeek,
  onCopyLine,
  className = '',
}: TypewriterLyricsProps) {
  const cues = useMemo(() => [...rawCues].sort((a, b) => a.start - b.start), [rawCues]);
  const durationCue = durationSec > 0 ? resolveCueTime(durationSec, tempoRatio, syncOffsetSec, cuesAlreadyScaled) : Infinity;
  const schedules = useMemo(() => cues.map((_, i) => buildTypeSchedule(cues, i, durationCue)), [cues, durationCue]);

  const rootRef = useRef<HTMLDivElement>(null);
  const colRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLParagraphElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const countdownRef = useRef<HTMLSpanElement>(null);

  const [view, setView] = useState<View>({ mode: 'empty', index: -1, visible: 0, done: false });
  const viewRef = useRef(view);
  const anchor = useRef({ sec: currentTimeSec, at: 0 });

  /* ---- clock: setState only when a discrete value changes ---- */
  const frame = () => {
    let raw = getCurrentTime?.();
    if (raw === undefined || !Number.isFinite(raw)) {
      raw = isPlaying
        ? anchor.current.sec + Math.min(0.35, Math.max(0, (performance.now() - anchor.current.at) / 1000))
        : currentTimeSec;
    }
    const t = resolveCueTime(raw, tempoRatio, syncOffsetSec, cuesAlreadyScaled);
    const { mode, index } = resolveStage(cues, t, durationCue);
    const s = schedules[index];
    const done = !!s && t > s.end;
    const visible = s ? findRevealedGraphemeCount(s.revealTimes, t) : 0;
    const prev = viewRef.current;
    if (mode !== prev.mode || index !== prev.index || visible !== prev.visible || done !== prev.done) {
      const next = { mode, index, visible, done };
      viewRef.current = next;
      setView(next);
    }

    const upcoming = cues[index + 1];
    if (upcoming && (mode === 'pre-intro' || mode === 'interlude')) {
      const from = s ? s.end : 0;
      const gap = cueTimeToPlayerTime(upcoming.start - from, tempoRatio, 0, cuesAlreadyScaled);
      const wait = cueTimeToPlayerTime(upcoming.start - t, tempoRatio, 0, cuesAlreadyScaled);
      const show = gap >= 2 && wait > 0;
      const label = show ? `Vocals in ${Math.ceil(wait)}s` : '';
      if (countdownRef.current && countdownRef.current.textContent !== label) countdownRef.current.textContent = label;
      if (fillRef.current) {
        const p = Math.min(1, Math.max(0, (t - from) / Math.max(0.001, upcoming.start - from)));
        fillRef.current.style.transform = `scaleX(${p.toFixed(4)})`;
        fillRef.current.parentElement!.style.visibility = show ? 'visible' : 'hidden';
      }
    }
  };
  const frameRef = useRef(frame);
  useLayoutEffect(() => {
    frameRef.current = frame;
  });
  useLayoutEffect(() => {
    anchor.current = { sec: currentTimeSec, at: performance.now() };
  }, [currentTimeSec, isPlaying]);
  useLayoutEffect(() => {
    frameRef.current();
  });
  useEffect(() => {
    if (!isPlaying) return;
    let id = requestAnimationFrame(function loop() {
      frameRef.current();
      id = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(id);
  }, [isPlaying]);

  /* ---- derived view (may lag one render behind a new cues array) ---- */
  const index = Math.min(view.index, cues.length - 1);
  const mode: StageMode = cues.length ? view.mode : 'empty';
  const completed = index < 0 ? 0 : view.done ? index + 1 : index;
  const first = Math.max(0, completed - HISTORY_DEPTH);
  const active = index >= 0 && !view.done ? schedules[index] : null;
  const visible = active ? Math.min(view.visible, active.graphemes.length) : 0;
  const typing = !!active && isPlaying && visible < active.graphemes.length;
  const gapStage = mode === 'pre-intro' || mode === 'interlude';

  /* ---- --tw-fit from stage size ---- */
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const apply = () => {
      const fit = Math.min(1, Math.max(0.68, Math.min(el.clientWidth / 820, el.clientHeight / 560)));
      el.style.setProperty('--tw-fit', fit.toFixed(3));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /* ---- shrink an active line only if it would wrap to 3+ rows ---- */
  const [size, setSize] = useState('');
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize(`${el.clientWidth}x${el.clientHeight}`));
    observer.observe(el);
    void document.fonts?.ready.then(() => setSize((s) => `${s}+fonts`));
    return () => observer.disconnect();
  }, []);
  const activeText = active ? active.graphemes.join('') : '';
  useLayoutEffect(() => {
    const el = activeRef.current;
    if (!el) return;
    for (const scale of [1, 0.86, 0.74]) {
      el.style.setProperty('--tw-long', String(scale));
      if (el.offsetHeight <= parseFloat(getComputedStyle(el).lineHeight) * 2.5) break;
    }
  }, [activeText, size]);

  /* ---- history motion: FLIP for a one-line advance, cross-fade for jumps ---- */
  const positions = useRef(new Map<string, { top: number; size: number }>());
  const lastLayout = useRef({ completed: 0, cues });
  useLayoutEffect(() => {
    const col = colRef.current;
    const root = rootRef.current;
    if (!col || !root) return;
    const step = completed - lastLayout.current.completed;
    const swapped = cues !== lastLayout.current.cues;
    lastLayout.current = { completed, cues };
    if (step === 0 && !swapped && positions.current.size > 0) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const origin = root.getBoundingClientRect().top;
    const next = new Map<string, { top: number; size: number }>();
    root.querySelectorAll<HTMLElement>('[data-k]').forEach((el) => {
      if (step !== 0 || swapped) el.getAnimations().forEach((a) => a.cancel());
      const now = { top: el.getBoundingClientRect().top - origin, size: parseFloat(getComputedStyle(el).fontSize) };
      const before = positions.current.get(el.dataset.k!);
      next.set(el.dataset.k!, now);
      if (swapped || (step !== 0 && step !== 1)) {
        el.animate([{ opacity: 0 }, {}], { duration: reduced ? 100 : 180, easing: 'ease-out' });
      } else if (step === 1 && before && !reduced && el.dataset.role === 'past') {
        const scale = before.size / now.size;
        el.animate(
          [{ transform: `translateY(${before.top - now.top}px) scale(${scale})`, ...(scale > 1.05 && { opacity: 1 }) }, { transform: 'none' }],
          { duration: 420, easing: EASE },
        );
      }
    });
    // while an animation runs, rects include its transform; keep the settled values
    if (step !== 0 || swapped || !positions.current.size) positions.current = next;
    else next.forEach((v, k) => !positions.current.has(k) && positions.current.set(k, v));
  });
  useEffect(() => {
    positions.current.clear();
  }, [size]);

  /* ---- interactions ---- */
  const playerStart = (i: number) =>
    Math.max(
      0,
      Math.min(durationSec > 0 ? durationSec : Infinity, cueTimeToPlayerTime(cues[i].start, tempoRatio, syncOffsetSec, cuesAlreadyScaled)),
    );
  const seekTo = (i: number) => {
    if (cues[i]) onSeek?.(playerStart(i));
  };

  // a click waits briefly so that a double-click can copy without also seeking
  const clickTimer = useRef(0);
  const flashTimer = useRef(0);
  useEffect(
    () => () => {
      window.clearTimeout(clickTimer.current);
      window.clearTimeout(flashTimer.current);
    },
    [],
  );
  const [copied, setCopied] = useState<number | null>(null);
  const copy = (i: number) => {
    window.clearTimeout(clickTimer.current);
    const text = cues[i].text;
    void navigator.clipboard?.writeText(text).catch(() => {});
    onCopyLine?.(text);
    setCopied(i);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setCopied(null), 900);
  };
  const onLineClick = (e: MouseEvent, i: number) => {
    if (!onSeek || e.detail > 1) return;
    window.clearTimeout(clickTimer.current);
    clickTimer.current = window.setTimeout(() => seekTo(i), 220);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!onSeek || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const i = viewRef.current.index;
    // in a gap the finished line is the "previous" one
    const up = viewRef.current.done ? i : i - 1;
    seekTo(e.key === 'ArrowUp' ? Math.max(0, up) : Math.min(cues.length - 1, i + 1));
  };

  const pill = (
    <span dir="ltr" role="status" className="wc-tw-gutter !top-[-.4rem] !transform-none rounded-full bg-white/10 px-2 py-1 !text-white">
      Copied
    </span>
  );

  const cursorClass =
    mode === 'outro' ? 'wc-tw-rest-blink' : typing ? '' : 'wc-tw-blink';
  const activeScript = active?.script ?? 'latin';
  const activeDir = activeScript === 'arabic' ? 'rtl' : 'ltr';

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      role="region"
      aria-label="Synced lyrics"
      data-mode={mode}
      data-playing={isPlaying}
      data-typing={typing}
      className={`wc-tw-root relative h-full min-h-[360px] w-full flex-1 overflow-hidden ${showTimestamps ? 'wc-tw-times' : ''} ${className}`}
      style={{ '--accent': accentColor } as CSSProperties}
    >
      <style>{CSS}</style>
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        {coverUrl && <img src={coverUrl} alt="" className="wc-tw-cover absolute inset-0 h-full w-full object-cover" />}
        <div className="wc-tw-glow" />
      </div>

      <div ref={colRef}>
        <div className="wc-tw-history">
          <div className="wc-tw-col flex h-[57%] flex-col justify-end">
            {cues.slice(first, completed).map((cue, k) => {
              const i = first + k;
              const schedule = schedules[i];
              const rtl = schedule.script === 'arabic';
              return (
                <p
                  key={`${cue.id}:${i}`}
                  data-k={`${cue.id}:${i}`}
                  data-role="past"
                  dir={rtl ? 'rtl' : 'ltr'}
                  role={onSeek ? 'button' : undefined}
                  tabIndex={onSeek ? 0 : undefined}
                  onClick={(e) => onLineClick(e, i)}
                  onDoubleClick={() => copy(i)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      seekTo(i);
                    }
                  }}
                  className={`wc-tw-line wc-tw-past wc-tw-${schedule.script} ${copied === i ? 'wc-tw-flash' : ''}`}
                  style={{ '--o': LADDER[completed - 1 - i] } as CSSProperties}
                >
                  <span dir="ltr" className="wc-tw-gutter wc-tw-time" aria-hidden>
                    {formatTime(playerStart(i))}
                  </span>
                  {copied === i && pill}
                  {schedule.graphemes.join('')}
                </p>
              );
            })}
          </div>
        </div>

        <div className="absolute inset-x-0 top-[57%]">
          <div className="wc-tw-col">
            {mode === 'empty' ? (
              <p className="m-0 font-mono text-sm text-white/45">
                No synced lyrics loaded
                <span className="wc-tw-anchor">
                  <span className="wc-tw-cursor wc-tw-blink" />
                </span>
              </p>
            ) : (
              <>
                <p
                  ref={activeRef}
                  key={active ? `${cues[index].id}:${index}` : 'blank'}
                  data-k={active ? `${cues[index].id}:${index}` : undefined}
                  dir={activeDir}
                  aria-live="off"
                  data-full={!!active && visible === active.graphemes.length}
                  onDoubleClick={active ? () => copy(index) : undefined}
                  className={`wc-tw-line wc-tw-active wc-tw-${activeScript} ${copied === index && active ? 'wc-tw-flash' : ''}`}
                >
                  {showTimestamps && active ? (
                    <span dir="ltr" className="wc-tw-gutter" aria-hidden>
                      <span>{formatTime(playerStart(index))}</span>
                    </span>
                  ) : (
                    <span className="wc-tw-gutter" style={{ color: accentColor, opacity: 0.45 }} aria-hidden>
                      <span>{activeDir === 'rtl' ? '<' : '>'}</span>
                    </span>
                  )}
                  {active && copied === index && pill}
                  <span>{active?.graphemes.slice(0, visible).join('')}</span>
                  <span className="wc-tw-anchor" aria-hidden>
                    {/* re-keyed on every keystroke so the blink phase restarts */}
                    <span key={visible} className={`wc-tw-cursor ${cursorClass}`} />
                  </span>
                  <span className="wc-tw-rest" aria-hidden>
                    {active ? active.graphemes.slice(visible).join('') : '\u200B'}
                  </span>
                </p>
                {gapStage && (
                  <div key={index} className="pt-3">
                    <span ref={countdownRef} className="block min-h-5 font-mono text-sm text-white/50" />
                    <div className="wc-tw-bar" aria-hidden>
                      <div ref={fillRef} className="wc-tw-fill" />
                      <div className="wc-tw-shine" />
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

