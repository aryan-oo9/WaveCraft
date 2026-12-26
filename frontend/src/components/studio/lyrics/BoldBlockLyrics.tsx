import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';

/* ============================================================================
 * Shared contract (reused by Kinetic Lyrics Styles #2–#7)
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
  emphasisWords?: string[];
}

export interface BoldBlockLyricsProps {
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
 * Pure helpers: time
 * ========================================================================== */

const LOOKAHEAD = 0.08;
const INTERLUDE_MIN_GAP = 4;
const INTERLUDE_DELAY = 0.6;
const OUTRO_DELAY = 1.5;
const FALLBACK_CUE_LEN = 4.5;

export function resolveCueTime(
  rawPlayerSec: number,
  tempoRatio = 1,
  syncOffsetSec = 0,
  cuesAlreadyScaled = false,
): number {
  return (cuesAlreadyScaled ? rawPlayerSec : rawPlayerSec * tempoRatio) + syncOffsetSec;
}

export function cueTimeToPlayerTime(
  cueSec: number,
  tempoRatio = 1,
  syncOffsetSec = 0,
  cuesAlreadyScaled = false,
): number {
  const t = cueSec - syncOffsetSec;
  return cuesAlreadyScaled ? t : t / (tempoRatio || 1);
}

export function effectiveCueEnd(cues: LyricCue[], i: number, durationCueSec = Infinity): number {
  const cue = cues[i];
  if (cue.end > cue.start) return cue.end;
  const limit = cues[i + 1]?.start ?? (durationCueSec > cue.start ? durationCueSec : Infinity);
  return Math.min(limit, cue.start + FALLBACK_CUE_LEN);
}

/** Binary search: last cue that has started (with lookahead), or -1. */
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

/** Index of the cue being sung at cue-time t, or -1. `cues` must be sorted by start. */
export function resolveActiveCueIndex(cues: LyricCue[], t: number, durationCueSec = Infinity): number {
  const i = findLastStartedIndex(cues, t);
  return i >= 0 && t < effectiveCueEnd(cues, i, durationCueSec) ? i : -1;
}

export type StageMode = 'empty' | 'pre-intro' | 'active' | 'interlude' | 'outro';

export function resolveStage(cues: LyricCue[], t: number, durationCueSec = Infinity) {
  if (!cues.length) return { mode: 'empty' as StageMode, index: -1 };
  const index = findLastStartedIndex(cues, t);
  if (index < 0) return { mode: 'pre-intro' as StageMode, index };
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

/* ============================================================================
 * Pure helpers: text, word timing
 * ========================================================================== */

export type Script = 'latin' | 'indic' | 'arabic';
export type ContainerBucket = 'sm' | 'md' | 'lg';

export function detectScript(text: string): Script {
  if (/[\u0600-\u06FF]/.test(text)) return 'arabic';
  if (/[\u0900-\u0D7F]/.test(text)) return 'indic';
  return 'latin';
}

const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

const graphemeLength = (s: string) => (segmenter ? Array.from(segmenter.segment(s)).length : Array.from(s).length);

/** Lower-case, letters + combining marks + digits only (keeps Indic matras). */
const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');

/** Whitespace split; standalone punctuation sticks to the previous word. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.trim().split(/\s+/)) {
    if (!raw) continue;
    if (out.length && !normalize(raw)) out[out.length - 1] += ` ${raw}`;
    else out.push(raw);
  }
  return out;
}

/**
 * One timing per display token. Uses cue.words when the count matches the tokens;
 * otherwise (translated / transliterated text, or no words) distributes by weight.
 */
export function synthesizeWordTimings(cue: LyricCue, end = effectiveCueEnd([cue], 0)): LyricWord[] {
  const tokens = tokenize(cue.text);
  const words = cue.words;
  if (words?.length === tokens.length) {
    return tokens.map((text, i) => ({ text, start: words[i].start, end: words[i].end }));
  }
  const from = words?.length ? words[0].start : cue.start;
  const to = words?.length ? words[words.length - 1].end : end;
  const weights = tokens.map((w) => {
    let weight = Math.max(2, graphemeLength(normalize(w)));
    if (/[,،]/.test(w)) weight += 1.5;
    if (/[—?!؟।]/.test(w)) weight += 2.5;
    return weight;
  });
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const span = Math.max(0, to - from);
  let acc = 0;
  return tokens.map((text, i) => {
    const start = from + (acc / total) * span;
    acc += weights[i];
    return { text, start, end: from + (acc / total) * span };
  });
}

/* ============================================================================
 * Pure helpers: deterministic 3-tier layout + LRU cache
 * ========================================================================== */

export interface LayoutWord {
  i: number; // token index within the cue
  text: string;
  hero: boolean;
}
export interface LayoutTier {
  role: 'setup' | 'hero' | 'tail' | 'solo';
  words: LayoutWord[];
  /** Shrink factor for long rows, 0.64–1. */
  fit: number;
}
export interface BlockLayout {
  pages: { first: number; tiers: LayoutTier[] }[];
  wordCount: number;
}

const STOP_WORDS = new Set(
  (
    'the a an is are to in of on and or my me you i it so no we ' +
    'hai hain ho na ne ki ke ka ko tu mai main te da de di ni ve ya se toh ' +
    'है हैं हो ना ने की के का को तू मैं से तो भी में पे पर ये वो ' +
    'ਹੈ ਨੇ ਦੀ ਦੇ ਦਾ ਨੂੰ ਤੂੰ ਮੈਂ ਤੇ ਨਾ ' +
    'ہے ہیں کی کے کا کو تو میں سے نہ'
  ).split(' '),
);
const PUNCH_WORDS = new Set(
  'love heart fire night dream soul crazy alive forever dil pyaar pyar ishq jaan yaad raat दिल प्यार इश्क़ जान रात ख़्वाब ਦਿਲ ਪਿਆਰ دل عشق محبت'.split(
    ' ',
  ),
);

const charWeight = (words: string[]) => words.reduce((n, w) => n + graphemeLength(w), 0) + Math.max(0, words.length - 1);

const isOrphan = (words: string[]) =>
  words.length === 1 && (STOP_WORDS.has(normalize(words[0])) || graphemeLength(normalize(words[0])) <= 2);

/** Best split of tokens into `targets.length` contiguous non-empty rows. */
function balance(tokens: string[], targets: number[]): number[] {
  const total = charWeight(tokens) || 1;
  let best: number[] = [];
  let bestCost = Infinity;
  const walk = (row: number, from: number, cuts: number[], cost: number) => {
    const last = row === targets.length - 1;
    for (let to = last ? tokens.length : from + 1; to <= tokens.length - (targets.length - 1 - row); to++) {
      const part = tokens.slice(from, to);
      const c = cost + (charWeight(part) / total - targets[row]) ** 2 + (isOrphan(part) ? 0.2 : 0);
      if (last) {
        if (c < bestCost) {
          bestCost = c;
          best = cuts;
        }
      } else walk(row + 1, to, [...cuts, to], c);
    }
  };
  walk(0, 0, [], 0);
  return best;
}

function scoreWords(tokens: string[], emphasis: Set<string>): number[] {
  return tokens.map((raw) => {
    const n = normalize(raw);
    let s = 0;
    if (emphasis.has(n)) s += 3;
    if (PUNCH_WORDS.has(n) || (!STOP_WORDS.has(n) && /[!()]/.test(raw))) s += 1.5;
    // tiny length tie-breaker so a content word always beats a function word
    if (!STOP_WORDS.has(n)) s += 0.1 + Math.min(graphemeLength(n), 20) / 100;
    return s;
  });
}

const FIT_CHARS: Record<ContainerBucket, Record<LayoutTier['role'], number>> = {
  sm: { solo: 8, hero: 12, setup: 22, tail: 24 },
  md: { solo: 10, hero: 15, setup: 28, tail: 32 },
  lg: { solo: 11, hero: 18, setup: 32, tail: 36 },
};

function buildLayout(cue: LyricCue, bucket: ContainerBucket): BlockLayout {
  const tokens = tokenize(cue.text);
  const emphasis = new Set((cue.emphasisWords ?? []).map(normalize));
  const base = scoreWords(tokens, emphasis);

  // 12+ words: balanced sub-pages of at most 9 words
  const pageCount = tokens.length >= 12 ? Math.ceil(tokens.length / 9) : 1;
  const bounds = [0];
  for (let p = 1; p < pageCount; p++) bounds.push(Math.round((p * tokens.length) / pageCount));
  bounds.push(tokens.length);

  const pages = bounds.slice(0, -1).map((first, p) => {
    const slice = tokens.slice(first, bounds[p + 1]);
    const n = slice.length;
    const targets = n <= 2 ? [1] : n <= 5 ? [0.5, 0.5] : [0.3, 0.35, 0.35];
    const edges = [0, ...balance(slice, targets), n];
    const rows = targets.map((_, r) => ({ from: first + edges[r], to: first + edges[r + 1] }));

    let heroRow = 0;
    if (rows.length === 3) heroRow = 1;
    else if (rows.length === 2) {
      const best = (r: { from: number; to: number }) => Math.max(...base.slice(r.from, r.to));
      heroRow = best(rows[1]) >= best(rows[0]) ? 1 : 0;
    }

    // +2 for the longest content word in the hero tier, then pick 1–2 hero words
    const scores = base.slice();
    const content = tokens
      .map((_, i) => i)
      .filter((i) => i >= rows[heroRow].from && i < rows[heroRow].to && !STOP_WORDS.has(normalize(tokens[i])));
    if (content.length) {
      const longest = Math.max(...content.map((i) => graphemeLength(normalize(tokens[i]))));
      scores[content.find((i) => graphemeLength(normalize(tokens[i])) === longest)!] += 2;
    }
    const ranked = slice.map((_, k) => first + k).sort((a, b) => scores[b] - scores[a]);
    const heroes = new Set(ranked.slice(0, 2).filter((i, rank) => scores[i] >= (rank ? 1.5 : 0.1)));

    const tiers = rows.map((r, idx): LayoutTier => {
      const role = rows.length === 1 ? 'solo' : idx === heroRow ? 'hero' : idx < heroRow ? 'setup' : 'tail';
      const words = tokens.slice(r.from, r.to).map((text, k) => ({ i: r.from + k, text, hero: heroes.has(r.from + k) }));
      const chars = charWeight(words.map((w) => w.text));
      return { role, words, fit: Math.max(0.64, Math.min(1, FIT_CHARS[bucket][role] / Math.max(chars, 1))) };
    });
    return { first, tiers };
  });

  // hero words are capped at 2 per visible page
  return { pages, wordCount: tokens.length };
}

const layoutCache = new Map<string, BlockLayout>();
const LAYOUT_CACHE_MAX = 300;

export function computeBlockLayout(
  cue: LyricCue,
  script: Script = detectScript(cue.text),
  containerBucket: ContainerBucket = 'lg',
): BlockLayout {
  const key = `${cue.id}|${cue.text}|${script}|${containerBucket}|${cue.emphasisWords?.join(',') ?? ''}`;
  const hit = layoutCache.get(key);
  if (hit) {
    layoutCache.delete(key);
    layoutCache.set(key, hit);
    return hit;
  }
  const layout = buildLayout(cue, containerBucket);
  layoutCache.set(key, layout);
  if (layoutCache.size > LAYOUT_CACHE_MAX) layoutCache.delete(layoutCache.keys().next().value!);
  return layout;
}

/* ============================================================================
 * Hook: 60fps clock. Calls onFrame(cueTime, snap) without touching React state.
 * ========================================================================== */

interface ClockOptions {
  cues: LyricCue[];
  currentTimeSec: number;
  getCurrentTime?: () => number;
  isPlaying: boolean;
  tempoRatio: number;
  syncOffsetSec: number;
  cuesAlreadyScaled: boolean;
  onFrame: (cueTime: number, snap: boolean) => void;
}

export function useKineticClock(options: ClockOptions) {
  const latest = useRef(options);
  const anchor = useRef({ sec: options.currentTimeSec, at: 0 });
  const prevT = useRef<number | null>(null);
  const forceSnap = useRef(false);

  const tick = useCallback(() => {
    const o = latest.current;
    let raw = o.getCurrentTime?.();
    if (raw === undefined || !Number.isFinite(raw)) {
      // extrapolate between ~4Hz updates, never more than 0.35s ahead
      raw = o.isPlaying
        ? anchor.current.sec + Math.min(0.35, Math.max(0, (performance.now() - anchor.current.at) / 1000))
        : o.currentTimeSec;
    }
    const t = resolveCueTime(raw, o.tempoRatio, o.syncOffsetSec, o.cuesAlreadyScaled);
    const dt = prevT.current === null ? 0 : t - prevT.current;
    const snap = prevT.current === null || forceSnap.current || dt > 1.2 || dt < -0.25;
    prevT.current = t;
    forceSnap.current = false;
    o.onFrame(t, snap);
  }, []);

  useLayoutEffect(() => {
    latest.current = options;
  });
  useLayoutEffect(() => {
    anchor.current = { sec: options.currentTimeSec, at: performance.now() };
  }, [options.currentTimeSec, options.isPlaying]);
  useLayoutEffect(() => {
    forceSnap.current = true;
  }, [options.cues, options.tempoRatio, options.syncOffsetSec, options.cuesAlreadyScaled]);
  // repaint after every commit so freshly mounted words are correct before paint
  useLayoutEffect(() => {
    tick();
  });
  useEffect(() => {
    if (!options.isPlaying) return;
    let id = requestAnimationFrame(function loop() {
      tick();
      id = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(id);
  }, [options.isPlaying, tick]);
}

function useContainerBucket(ref: RefObject<HTMLElement | null>): ContainerBucket {
  const [bucket, setBucket] = useState<ContainerBucket>('lg');
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = (w: number) => {
      if (w > 0) setBucket(w < 560 ? 'sm' : w < 860 ? 'md' : 'lg');
    };
    measure(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return bucket;
}

/* ============================================================================
 * Presentation
 * ========================================================================== */

const formatTime = (s: number) => {
  const v = Math.max(0, Math.floor(s));
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
};

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

const CSS = `
.wc-bb-root{container-type:size;background:#050607;color:#fff;outline:none}
.wc-bb-root:focus-visible{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--wc-accent) 55%,transparent)}
.wc-bb-aura{background:radial-gradient(ellipse 58% 46% at 42% 52%,color-mix(in srgb,var(--wc-accent) 11%,transparent),transparent 100%)}
.wc-bb-cover{opacity:.07;filter:blur(64px) saturate(1.3);-webkit-mask-image:radial-gradient(closest-side,#000 20%,transparent);mask-image:radial-gradient(closest-side,#000 20%,transparent)}
.wc-bb-stack{display:grid}.wc-bb-stack>*{grid-area:1/1;align-self:center;min-width:0}
.wc-bb-spring{animation:wc-bb-in 260ms cubic-bezier(.22,1,.36,1) both}
.wc-bb-fade{animation:wc-bb-fade 110ms linear both}
.wc-bb-leaving{animation:wc-bb-out 220ms ease-in forwards;pointer-events:none}
.wc-bb-block{transform-origin:left center;transition:opacity 420ms ease;cursor:default;user-select:none}
.wc-bb-block[dir=auto]:dir(rtl){transform-origin:right center}
.wc-bb-block[data-held=true]{opacity:.45}
.wc-bb-block[data-outro=true]{opacity:.22}
.wc-bb-page{grid-area:1/1;visibility:hidden;opacity:0;transition:opacity 180ms ease,visibility 0s 180ms}
.wc-bb-page[data-on=true]{visibility:visible;opacity:1;transition:opacity 180ms ease}
.wc-bb-tier{text-wrap:balance;margin:0;text-align:start;overflow-wrap:anywhere}
.wc-bb-setup{font-size:calc(clamp(1.6rem,min(3.3vw,5.2cqi,7.2cqh),2.75rem)*var(--fit));font-weight:700;color:rgba(255,255,255,.88)}
.wc-bb-hero{font-size:calc(clamp(2.8rem,min(6.8vw,9.8cqi,13.5cqh),5.8rem)*var(--fit));font-weight:900;text-shadow:0 8px 32px rgba(0,0,0,.65)}
.wc-bb-solo{font-size:calc(clamp(2.8rem,min(6.8vw,9.8cqi,13.5cqh),5.8rem)*1.15*var(--fit));font-weight:900;text-shadow:0 8px 32px rgba(0,0,0,.65),0 0 48px color-mix(in srgb,var(--wc-accent) 28%,transparent)}
.wc-bb-tail{font-size:calc(clamp(1.45rem,min(2.9vw,4.6cqi,6.4cqh),2.35rem)*var(--fit));font-weight:700;color:rgba(255,255,255,.82)}
.wc-bb-latin .wc-bb-tier{letter-spacing:-.02em}
.wc-bb-word{display:inline-block;opacity:.28;transform:translateY(6px);transition:opacity 160ms ease,transform 260ms cubic-bezier(.22,1,.36,1),color 200ms ease,text-shadow 260ms ease}
.wc-bb-word[data-s=now],.wc-bb-word[data-s=past],.wc-bb-leaving .wc-bb-word{opacity:1;transform:none}
.wc-bb-accent[data-s=now],.wc-bb-accent[data-s=past]{color:var(--wc-accent);text-shadow:0 0 28px color-mix(in srgb,var(--wc-accent) 45%,transparent),0 8px 32px rgba(0,0,0,.65)}
.wc-bb-root[data-snap=true] .wc-bb-word,.wc-bb-root[data-snap=true] .wc-bb-page{transition:none}
.wc-bb-line{height:2px;width:72px;border-radius:2px;background:var(--wc-accent);opacity:.55;transform-origin:left;transform:scaleX(var(--cue-p,0))}
.wc-bb-ghost{opacity:var(--o);transition:opacity 180ms ease,transform 120ms ease;cursor:pointer}
.wc-bb-ghost:hover,.wc-bb-ghost:focus-visible{opacity:.72}
.wc-bb-ghost:active{transform:scale(.985)}
.wc-bb-ghost .wc-bb-play{opacity:0;transition:opacity 180ms ease;color:var(--wc-accent)}
.wc-bb-ghost:hover .wc-bb-play,.wc-bb-ghost:focus-visible .wc-bb-play{opacity:1}
.wc-bb-dot{width:12px;height:12px;border-radius:99px;background:var(--wc-accent);box-shadow:0 0 18px var(--wc-accent);animation:wc-bb-breathe 1.8s ease-in-out infinite}
.wc-bb-dot:nth-child(2){animation-delay:.22s}.wc-bb-dot:nth-child(3){animation-delay:.44s}
.wc-bb-root[data-playing=false] .wc-bb-dot,.wc-bb-root[data-playing=false] .wc-bb-shine{animation-play-state:paused}
.wc-bb-bar{position:relative;height:3.5px;width:min(440px,72%);border-radius:3px;background:rgba(255,255,255,.08);overflow:hidden}
.wc-bb-fill{position:absolute;inset:0;background:var(--wc-accent);transform-origin:left;transform:scaleX(var(--gap-p,0))}
.wc-bb-shine{position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.3),transparent);animation:wc-bb-shine 2.2s linear infinite}
@keyframes wc-bb-in{from{opacity:0;transform:translateY(18px) scale(.96)}to{opacity:1;transform:none}}
@keyframes wc-bb-fade{from{opacity:0}to{opacity:1}}
@keyframes wc-bb-out{to{opacity:0;transform:translateY(-22px)}}
@keyframes wc-bb-fadeout{to{opacity:0}}
@keyframes wc-bb-breathe{0%,100%{opacity:.3;transform:scale(.8)}50%{opacity:1;transform:scale(1.15)}}
@keyframes wc-bb-shine{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
@media (prefers-reduced-motion:reduce){
.wc-bb-spring,.wc-bb-fade{animation:wc-bb-fade 150ms linear both}
.wc-bb-leaving{animation:wc-bb-fadeout 150ms linear forwards}
.wc-bb-word{transform:none;transition:opacity 150ms ease}
.wc-bb-dot,.wc-bb-shine{animation:none}
.wc-bb-ghost:active{transform:none}
}`;

interface View {
  mode: StageMode;
  index: number;
  enter: 'spring' | 'fade';
  leaving: number | null;
}

export function BoldBlockLyrics({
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
}: BoldBlockLyricsProps) {
  const cues = useMemo(() => [...rawCues].sort((a, b) => a.start - b.start), [rawCues]);
  const durationCue = durationSec > 0 ? resolveCueTime(durationSec, tempoRatio, syncOffsetSec, cuesAlreadyScaled) : Infinity;

  const rootRef = useRef<HTMLDivElement>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  const countdownRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const bucket = useContainerBucket(rootRef);

  const [view, setView] = useState<View>({ mode: 'empty', index: -1, enter: 'fade', leaving: null });
  const viewRef = useRef(view);
  const commit = (next: View) => {
    viewRef.current = next;
    setView(next);
  };

  const timings = useMemo(() => new Map<number, LyricWord[]>(), [cues, durationCue]);
  const timingsFor = (i: number) => {
    let w = timings.get(i);
    if (!w) timings.set(i, (w = synthesizeWordTimings(cues[i], effectiveCueEnd(cues, i, durationCue))));
    return w;
  };

  const snapFrame = useRef(0);
  const holdSnap = () => {
    const root = rootRef.current;
    if (!root) return;
    root.dataset.snap = 'true';
    cancelAnimationFrame(snapFrame.current);
    snapFrame.current = requestAnimationFrame(() => {
      snapFrame.current = requestAnimationFrame(() => delete root.dataset.snap);
    });
  };
  useEffect(() => () => cancelAnimationFrame(snapFrame.current), []);

  const onFrame = (t: number, snap: boolean) => {
    const { mode, index } = resolveStage(cues, t, durationCue);
    const prev = viewRef.current;
    if (snap) holdSnap();
    if (mode !== prev.mode || index !== prev.index) {
      const sameBlock = index === prev.index && mode !== 'interlude' && prev.mode !== 'interlude';
      const wasShowing = prev.mode === 'active' && index !== prev.index;
      const toGap = prev.mode === 'active' && mode === 'interlude';
      commit({
        mode,
        index,
        // never swap the animation class of a block that stays mounted (it would replay)
        enter: sameBlock ? prev.enter : snap ? 'fade' : 'spring',
        leaving: !snap && (wasShowing || toGap) ? prev.index : null,
      });
      return; // the post-commit tick paints the new DOM
    }
    if (snap && prev.leaving !== null) commit({ ...prev, leaving: null });

    const block = blockRef.current;
    if (block && index >= 0 && index < cues.length) {
      const words = timingsFor(index);
      const end = effectiveCueEnd(cues, index, durationCue);
      const next = cues[index + 1];
      block.style.setProperty('--cue-p', clamp01((t - cues[index].start) / Math.max(0.001, end - cues[index].start)).toFixed(3));
      block.dataset.held = String(mode === 'active' && !!next && t >= end + 0.15);
      block.dataset.outro = String(mode === 'outro');

      block.querySelectorAll<HTMLElement>('[data-w]').forEach((el) => {
        const w = words[Number(el.dataset.w)];
        if (!w) return;
        const state = t < w.start - LOOKAHEAD ? 'future' : t < w.end ? 'now' : 'past';
        if (el.dataset.s !== state) el.dataset.s = state;
        if (state === 'now') el.style.setProperty('--word-p', clamp01((t - w.start) / Math.max(0.001, w.end - w.start)).toFixed(3));
        else el.style.setProperty('--word-p', state === 'past' ? '1' : '0');
      });

      const pages = block.querySelectorAll<HTMLElement>('[data-first]');
      let on = 0;
      pages.forEach((el, p) => {
        if (p && words[Number(el.dataset.first)].start - LOOKAHEAD <= t) on = p;
      });
      pages.forEach((el, p) => {
        const value = String(p === on);
        if (el.dataset.on !== value) el.dataset.on = value;
      });
    }

    const upcoming = cues[mode === 'pre-intro' ? 0 : index + 1];
    if (upcoming && (mode === 'pre-intro' || mode === 'interlude')) {
      // countdown is shown in real listening seconds
      const wait = cueTimeToPlayerTime(upcoming.start, tempoRatio, syncOffsetSec, cuesAlreadyScaled) -
        cueTimeToPlayerTime(t, tempoRatio, syncOffsetSec, cuesAlreadyScaled);
      const from = mode === 'interlude' ? effectiveCueEnd(cues, index, durationCue) : 0;
      const gap = cueTimeToPlayerTime(upcoming.start - from, tempoRatio, 0, cuesAlreadyScaled);
      const label = gap > 3 && wait > 0 ? `Vocals in ${Math.ceil(wait)}s` : '';
      if (countdownRef.current && countdownRef.current.textContent !== label) countdownRef.current.textContent = label;
      barRef.current?.style.setProperty('--gap-p', clamp01((t - from) / Math.max(0.001, upcoming.start - from)).toFixed(3));
    }
  };

  useKineticClock({
    cues,
    currentTimeSec,
    getCurrentTime,
    isPlaying,
    tempoRatio,
    syncOffsetSec,
    cuesAlreadyScaled,
    onFrame,
  });

  const playerStart = (cue: LyricCue) =>
    Math.max(
      0,
      Math.min(
        durationSec > 0 ? durationSec : Infinity,
        cueTimeToPlayerTime(cue.start, tempoRatio, syncOffsetSec, cuesAlreadyScaled),
      ),
    );
  const seekTo = (i: number) => {
    if (cues[i]) onSeek?.(playerStart(cues[i]));
  };

  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(null), 1200);
    return () => window.clearTimeout(id);
  }, [copied]);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied');
    } catch {
      setCopied('Copy blocked');
    }
    onCopyLine?.(text);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const i = viewRef.current.index;
    seekTo(e.key === 'ArrowUp' ? Math.max(0, i - 1) : Math.min(cues.length - 1, i + 1));
  };

  // `view` can lag one render behind a new cues array
  const index = Math.min(view.index, cues.length - 1);
  const mode: StageMode = cues.length ? view.mode : 'empty';
  const showBlock = (mode === 'active' || mode === 'outro') && index >= 0;
  const gapStage = mode === 'pre-intro' || mode === 'interlude';
  const prevIndex = mode === 'interlude' ? index : index - 1;
  const nextIndex = mode === 'pre-intro' ? 0 : index + 1;

  const renderBlock = (i: number, leaving: boolean) => {
    const cue = cues[i];
    const script = detectScript(cue.text);
    const layout = computeBlockLayout(cue, script, bucket);
    const leading = script === 'latin' ? 'leading-[1.02]' : script === 'indic' ? 'leading-[1.24]' : 'leading-[1.6]';
    return (
      <div
        key={`${cue.id}:${i}`}
        ref={leaving ? undefined : blockRef}
        dir="auto"
        className={`wc-bb-block wc-bb-${script} ${leaving ? 'wc-bb-leaving' : `wc-bb-${view.enter}`}`}
        aria-hidden={leaving || undefined}
        onDoubleClick={() => void copy(cue.text)}
        onAnimationEnd={(e) => {
          if (leaving && e.target === e.currentTarget) commit({ ...viewRef.current, leaving: null });
        }}
      >
        {showTimestamps && !leaving && (
          <span dir="ltr" className="mb-3 inline-block rounded-full bg-white/[0.06] px-2.5 py-0.5 font-mono text-xs text-white/60">
            {formatTime(playerStart(cue))}
          </span>
        )}
        <div className="grid">
          {layout.pages.map((page, p) => (
            <div
              key={p}
              data-first={page.first}
              data-on={leaving ? undefined : p === 0}
              className={layout.pages.length > 1 ? 'wc-bb-page' : undefined}
            >
              {page.tiers.map((tier, r) => (
                <p key={r} className={`wc-bb-tier wc-bb-${tier.role} ${leading}`} style={{ '--fit': tier.fit } as CSSProperties}>
                  {tier.words.map((w, k) => (
                    <span key={w.i}>
                      {k > 0 && ' '}
                      <span data-w={w.i} className={`wc-bb-word ${w.hero ? 'wc-bb-accent' : ''}`}>
                        {w.text}
                      </span>
                    </span>
                  ))}
                </p>
              ))}
            </div>
          ))}
        </div>
        <div className="mt-4 flex h-5 items-center gap-3">
          <div className="wc-bb-line" aria-hidden />
          <span aria-live="polite" dir="ltr" className="text-xs font-semibold">
            {copied && !leaving && <span className="wc-bb-fade inline-block rounded-full bg-white/10 px-2.5 py-0.5">{copied}</span>}
          </span>
        </div>
      </div>
    );
  };

  const ghost = (i: number, kind: 'prev' | 'next') => {
    const cue = cues[i];
    // fixed-height slot so the active block never jumps when a ghost is absent
    return (
      <div className="flex h-9 shrink-0 items-center">
        {cue && (
          <button
            type="button"
            onClick={() => seekTo(i)}
            className="wc-bb-ghost relative flex w-full min-w-0 items-center gap-2 border-0 bg-transparent p-0 text-left text-base font-semibold text-white sm:text-lg"
            style={{ '--o': kind === 'prev' ? 0.16 : 0.24 } as CSSProperties}
            aria-label={`Jump to ${kind === 'prev' ? 'previous' : 'next'} line: ${cue.text}`}
          >
            <span className="wc-bb-play absolute -left-4 text-[10px]" aria-hidden>▶</span>
            {showTimestamps && <span className="font-mono text-xs">{formatTime(playerStart(cue))}</span>}
            {kind === 'next' && mode === 'interlude' && <span className="shrink-0">Up next ·</span>}
            <span dir="auto" className="min-w-0 flex-1 truncate py-1 leading-relaxed">{cue.text}</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      data-playing={isPlaying}
      data-mode={mode}
      role="region"
      aria-label="Synced lyrics"
      className={`wc-bb-root relative flex h-full min-h-[360px] w-full flex-1 flex-col ${className}`}
      style={{ '--wc-accent': accentColor } as CSSProperties}
    >
      <style>{CSS}</style>
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        {coverUrl && <img src={coverUrl} alt="" className="wc-bb-cover absolute inset-0 h-full w-full object-cover" />}
        <div className="wc-bb-aura absolute inset-0" />
      </div>

      <div className="relative mx-auto flex min-h-0 w-full max-w-[1040px] flex-1 flex-col justify-center px-8 sm:px-14">
        {mode === 'empty' ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="flex h-10 items-center gap-1" aria-hidden>
              {[12, 24, 38, 20, 30, 14].map((h, i) => (
                <span key={i} className="w-1 rounded-full" style={{ height: h, background: 'var(--wc-accent)', opacity: 0.65 }} />
              ))}
            </div>
            <p className="m-0 text-lg font-bold text-white/85">No synced lyrics loaded</p>
            <p className="m-0 text-sm text-white/45">Fetch Official Lyrics or run Transcribe on the right</p>
          </div>
        ) : (
          <>
            {ghost(prevIndex, 'prev')}
            <div className="wc-bb-stack my-4 min-h-[190px]">
              {view.leaving !== null && view.leaving >= 0 && view.leaving < cues.length &&
                !(showBlock && view.leaving === index) && renderBlock(view.leaving, true)}
              {showBlock && renderBlock(index, false)}
              {gapStage && (
                <div key={`gap:${index}`} className="wc-bb-fade flex flex-col gap-5">
                  <div className="flex gap-3" aria-hidden>
                    <span className="wc-bb-dot" />
                    <span className="wc-bb-dot" />
                    <span className="wc-bb-dot" />
                  </div>
                  <span ref={countdownRef} className="min-h-5 font-mono text-sm text-white/55" />
                  <div ref={barRef} className="wc-bb-bar" aria-hidden>
                    <div className="wc-bb-fill" />
                    <div className="wc-bb-shine" />
                  </div>
                </div>
              )}
            </div>
            {mode === 'outro' ? (
              <div className="flex h-9 items-center">
                <button
                  type="button"
                  onClick={() => seekTo(0)}
                  className="wc-bb-ghost border-0 bg-transparent p-0 text-sm font-semibold text-white"
                  style={{ '--o': 0.45 } as CSSProperties}
                >
                  ↺ Replay from first line
                </button>
              </div>
            ) : (
              ghost(nextIndex, 'next')
            )}
          </>
        )}
      </div>
    </div>
  );
}
