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
import {
  cueTimeToPlayerTime,
  detectScript,
  effectiveCueEnd,
  resolveCueTime,
  resolveStage,
  type LyricCue,
  type StageMode,
} from './lyricsShared';

export {
  FALLBACK_CUE_LEN,
  INTERLUDE_DELAY,
  INTERLUDE_MIN_GAP,
  LOOKAHEAD,
  OUTRO_DELAY,
  cueTimeToPlayerTime,
  detectScript,
  effectiveCueEnd,
  findLastStartedIndex,
  resolveCueTime,
  resolveStage,
  type LyricCue,
  type LyricWord,
  type Script,
  type StageMode,
} from './lyricsShared';

/* ============================================================================
 * Dual-language contract + pairing
 * ========================================================================== */

export type LyricLang = 'original' | 'hinglish' | 'english';
export type DualLangPair = 'original+hinglish' | 'hinglish+english' | 'original+english';

export interface DualScriptLyricsProps {
  /** Cached cue arrays by language. Missing or empty means not cached yet. */
  tracks: Partial<Record<LyricLang, LyricCue[]>>;
  pair?: DualLangPair;
  onPairChange?: (pair: DualLangPair) => void;
  swapped?: boolean;
  onSwapChange?: (swapped: boolean) => void;
  showPairControls?: boolean;
  currentTimeSec: number;
  getCurrentTime?: () => number;
  durationSec: number;
  isPlaying: boolean;
  tempoRatio?: number;
  syncOffsetSec?: number;
  cuesAlreadyScaled?: boolean;
  accentColor?: string;
  coverUrl?: string | null;
  showTimestamps?: boolean;
  onSeek?: (timeSec: number) => void;
  onCopyLine?: (text: string) => void;
  className?: string;
}

const PAIRS: { id: DualLangPair; label: string }[] = [
  { id: 'original+hinglish', label: 'Orig · Hing' },
  { id: 'hinglish+english', label: 'Hing · Eng' },
  { id: 'original+english', label: 'Orig · Eng' },
];
const LANG_NAME: Record<LyricLang, string> = { original: 'Original', hinglish: 'Hinglish', english: 'English' };

export const pairLanguages = (pair: DualLangPair) => pair.split('+') as [LyricLang, LyricLang];

export function defaultPair(tracks: DualScriptLyricsProps['tracks']): DualLangPair {
  const has = (l: LyricLang) => !!tracks[l]?.length;
  const full = PAIRS.map((p) => p.id);
  const both = (['original+hinglish', 'original+english', 'hinglish+english'] as const).find((p) => pairLanguages(p).every(has));
  return both ?? full.find((p) => pairLanguages(p).some(has)) ?? 'original+hinglish';
}

/** An id match whose start is further off than this is treated as a different line. */
const ID_MATCH_TOLERANCE = 2;

/**
 * For each anchor cue, the companion cue on the same row (or undefined).
 * Passes run strongest first, and a companion cue is never used twice.
 * Both arrays must be sorted by start.
 */
export function pairCues(anchor: LyricCue[], companion: LyricCue[]): (LyricCue | undefined)[] {
  const out: (LyricCue | undefined)[] = Array.from({ length: anchor.length });
  const used = new Set<LyricCue>();
  const take = (i: number, c: LyricCue | undefined, tolerance: number) => {
    if (out[i] || !c || used.has(c) || Math.abs(c.start - anchor[i].start) > tolerance + 1e-6) return;
    out[i] = c;
    used.add(c);
  };

  const byId = new Map(companion.map((c) => [String(c.id), c]));
  anchor.forEach((a, i) => take(i, byId.get(String(a.id)), ID_MATCH_TOLERANCE));
  if (anchor.length === companion.length) anchor.forEach((_, i) => take(i, companion[i], 0.8));
  anchor.forEach((a, i) => {
    if (out[i]) return;
    let lo = 0;
    let hi = companion.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (companion[mid].start < a.start - 0.6) lo = mid + 1;
      else hi = mid;
    }
    let best: LyricCue | undefined;
    for (let k = lo; k < companion.length && companion[k].start <= a.start + 0.6 + 1e-6; k++) {
      const c = companion[k];
      if (!used.has(c) && (!best || Math.abs(c.start - a.start) < Math.abs(best.start - a.start))) best = c;
    }
    take(i, best, 0.6);
  });
  return out;
}

/* ============================================================================
 * Presentation
 * ========================================================================== */

const NARROW_PX = 700;
/** Rows kept visible on each side of the focused one. */
const REACH = 2;

const formatTime = (s: number) => {
  const v = Math.max(0, Math.floor(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
};

const EASE = 'cubic-bezier(.22,1,.36,1)';
const SANS = "'Inter','Plus Jakarta Sans','Noto Sans Devanagari','Noto Sans Gurmukhi','Noto Sans Tamil'";

const CSS = `
.wc-ds-root{background:#050607;color:#fff;outline:none;font-family:${SANS},'Noto Nastaliq Urdu',system-ui,sans-serif}
.wc-ds-root:focus-visible{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 60%,transparent)}
.wc-ds-glow{position:absolute;left:0;right:0;top:50%;height:44%;transform:translateY(-50%);background:radial-gradient(closest-side,var(--accent),transparent);opacity:.08;transition:opacity 700ms ease}
.wc-ds-root[data-mode=outro] .wc-ds-glow{opacity:.03}
.wc-ds-cover{opacity:.05;filter:blur(64px);-webkit-mask-image:radial-gradient(closest-side,#000 20%,transparent);mask-image:radial-gradient(closest-side,#000 20%,transparent)}
.wc-ds-col{position:relative;margin:0 auto;width:100%;max-width:1160px;height:100%;padding:0 1.5rem}
.wc-ds-grid{display:grid;grid-template-columns:minmax(0,1fr) 1px minmax(0,1fr);column-gap:clamp(1.6rem,2.6vw,2.4rem);align-items:stretch}
.wc-ds-narrow .wc-ds-grid{display:flex;flex-direction:column;gap:.15em;padding-left:1.1rem}
.wc-ds-viewport{position:absolute;left:1.5rem;right:1.5rem;top:4.5rem;bottom:0;overflow:hidden;-webkit-mask-image:linear-gradient(transparent,#000 14%,#000 82%,transparent);mask-image:linear-gradient(transparent,#000 14%,#000 82%,transparent)}
.wc-ds-axis{position:absolute;top:0;bottom:0;left:50%;width:1px;margin-left:-.5px;background:rgba(255,255,255,.1);transition:opacity 240ms ease}
.wc-ds-root[data-mode=pre-intro] .wc-ds-axis,.wc-ds-root[data-mode=interlude] .wc-ds-axis{opacity:.25}
.wc-ds-narrow .wc-ds-axis{display:none}
.wc-ds-row{position:absolute;left:0;right:0;top:0;padding:.55em 0;transition:transform 440ms ${EASE},opacity 320ms ease;font-weight:500;font-size:calc(clamp(.95rem,1.45vw,1.25rem)*var(--ds-fit,1)*var(--wc-lyric-scale,1));user-select:none}
.wc-ds-row[data-d="1"]{opacity:.3}.wc-ds-row[data-d="2"]{opacity:.14}.wc-ds-row[data-d="3"]{opacity:0;visibility:hidden}
.wc-ds-row[data-seek=true]{cursor:pointer}
.wc-ds-row[data-seek=true]:hover,.wc-ds-row:focus-visible{opacity:.68;outline:none}
.wc-ds-row[data-d="0"]{opacity:1;font-size:calc(clamp(1.35rem,2.5vw,2.25rem)*var(--ds-fit,1)*var(--wc-lyric-scale,1))}
.wc-ds-root[data-mode=outro] .wc-ds-row[data-d="0"]{opacity:.45}
.wc-ds-snap .wc-ds-row{transition:none}
.wc-ds-text{margin:0;min-width:0;overflow-wrap:break-word;line-height:1.32;align-self:center}
.wc-ds-indic{line-height:1.45}.wc-ds-arabic{line-height:1.68;font-family:'Noto Nastaliq Urdu',${SANS},system-ui,sans-serif}
.wc-ds-left{transform-origin:right center}.wc-ds-right{transform-origin:left center}
.wc-ds-narrow .wc-ds-text{transform-origin:left center}
.wc-ds-row[data-d="0"] .wc-ds-text{font-weight:600;color:rgba(255,255,255,.88)}
.wc-ds-row[data-d="0"] .wc-ds-primary{font-weight:700;color:#fff;text-shadow:0 0 28px color-mix(in srgb,var(--accent) 34%,transparent)}
.wc-ds-dash{color:rgba(255,255,255,.3)}
.wc-ds-spine{position:relative;width:1px}
.wc-ds-narrow .wc-ds-spine{position:absolute;left:0;top:.55em;bottom:.55em;width:2px}
.wc-ds-fill{position:absolute;inset:0;background:var(--accent);box-shadow:0 0 12px 1px color-mix(in srgb,var(--accent) 60%,transparent);transform-origin:top;transform:scaleY(0)}
.wc-ds-root[data-mode=outro] .wc-ds-fill{opacity:.35}
.wc-ds-time{position:absolute;left:50%;top:0;transform:translate(-50%,-30%);font:500 .68rem/1 ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.55);background:transparent;text-shadow:0 0 10px rgba(0,0,0,.95);padding:2px 4px;opacity:0;transition:opacity 160ms ease;pointer-events:none;z-index:1}
.wc-ds-narrow .wc-ds-time{left:auto;right:0;transform:translateY(-20%)}
.wc-ds-row:hover .wc-ds-time,.wc-ds-row:focus-visible .wc-ds-time,.wc-ds-times .wc-ds-time{opacity:1}
.wc-ds-pill{display:inline-block;vertical-align:middle;margin:0 .5rem;border-radius:99px;background:rgba(255,255,255,.14);padding:.3rem .6rem;font:600 .7rem/1 system-ui,sans-serif;color:#fff;text-shadow:none;animation:wc-ds-in 110ms linear}
.wc-ds-label{margin:0;font:500 .68rem/1.5 ui-monospace,Menlo,monospace;text-transform:uppercase;letter-spacing:.18em;color:rgba(255,255,255,.38);align-self:center}
.wc-ds-note{display:block;text-transform:none;letter-spacing:0;font-family:system-ui,sans-serif}
.wc-ds-swap{position:relative;z-index:1;justify-self:center;width:1.8rem;height:1.8rem;margin:0 -.9rem;border-radius:99px;border:1px solid rgba(255,255,255,.14);background:#050607;color:rgba(255,255,255,.6);cursor:pointer;line-height:1}
.wc-ds-swap:hover,.wc-ds-swap:focus-visible{color:var(--accent);border-color:var(--accent)}
.wc-ds-swap>span{display:inline-block;transition:transform 320ms ${EASE}}
.wc-ds-pairs{display:flex;justify-content:center;gap:.35rem;margin-bottom:.4rem;opacity:.45;transition:opacity 200ms ease}
.wc-ds-pairs:hover,.wc-ds-pairs:focus-within{opacity:1}
.wc-ds-pairs>button{cursor:pointer;border-radius:99px;border:1px solid transparent;background:none;color:#fff;padding:.15rem .65rem;font:600 .7rem/1.4 system-ui,sans-serif}
.wc-ds-pairs>button[aria-pressed=true]{border-color:color-mix(in srgb,var(--accent) 60%,transparent);color:var(--accent)}
.wc-ds-pulse{display:flex;height:28px;align-items:center;justify-content:center;gap:6px}
.wc-ds-pulse>span{width:5px;height:100%;border-radius:5px;background:var(--accent);animation:wc-ds-bar 1.1s ease-in-out infinite}
.wc-ds-pulse>span:nth-child(2){animation-delay:.18s}.wc-ds-pulse>span:nth-child(3){animation-delay:.36s}
.wc-ds-root[data-playing=false] .wc-ds-pulse>span{animation-play-state:paused}
.wc-ds-row.wc-ds-gap{opacity:1;cursor:default}
.wc-ds-gapbox{position:relative;display:flex;flex-direction:column;align-items:center;gap:.4rem;background:transparent;width:max-content;min-width:9rem;margin:0 auto;padding:.2rem 0}
@keyframes wc-ds-bar{0%,100%{transform:scaleY(.3);opacity:.5}50%{transform:scaleY(1);opacity:1}}
@keyframes wc-ds-in{from{opacity:0}}
@media (prefers-reduced-motion:reduce){
.wc-ds-row{transition:opacity 120ms linear}
.wc-ds-swap>span{transition:none}
.wc-ds-pulse>span{animation:none;transform:scaleY(.65)}
}`;

interface View {
  mode: StageMode;
  index: number;
}

export function DualScriptLyrics({
  tracks,
  pair: pairProp,
  onPairChange,
  swapped: swappedProp,
  onSwapChange,
  showPairControls = true,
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
}: DualScriptLyricsProps) {
  const [ownPair, setOwnPair] = useState<DualLangPair | null>(null);
  const [ownSwapped, setOwnSwapped] = useState(false);
  const pair = pairProp ?? ownPair ?? defaultPair(tracks);
  const swapped = swappedProp ?? ownSwapped;
  const [turns, setTurns] = useState(0);

  const [langA, langB] = pairLanguages(pair);
  const rawA = tracks[langA];
  const rawB = tracks[langB];
  // Anchor = first cached language of the pair (original sorts first in every pair that has it)
  const anchorLang = rawA?.length || !rawB?.length ? langA : langB;
  const companionLang = anchorLang === langA ? langB : langA;
  const rawAnchor = tracks[anchorLang];
  const rawCompanion = tracks[companionLang];
  const cues = useMemo(() => [...(rawAnchor ?? [])].sort((a, b) => a.start - b.start), [rawAnchor]);
  const companion = useMemo(
    () => pairCues(cues, [...(rawCompanion ?? [])].sort((a, b) => a.start - b.start)),
    [cues, rawCompanion],
  );
  const cached = (l: LyricLang) => !!tracks[l]?.length;
  const left = swapped ? langB : langA;
  const right = swapped ? langA : langB;
  const textFor = (lang: LyricLang, i: number) => (lang === anchorLang ? cues[i] : companion[i])?.text;

  const durationCue = durationSec > 0 ? resolveCueTime(durationSec, tempoRatio, syncOffsetSec, cuesAlreadyScaled) : Infinity;

  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const countdownRef = useRef<HTMLSpanElement>(null);
  const [view, setView] = useState<View>({ mode: 'empty', index: -1 });
  const viewRef = useRef(view);
  const anchorClock = useRef({ sec: currentTimeSec, at: 0 });

  /* ---- per-frame: spine + countdown via refs; setState only on mode/index ---- */
  const frame = () => {
    let raw = getCurrentTime?.();
    if (raw === undefined || !Number.isFinite(raw)) {
      raw = isPlaying
        ? anchorClock.current.sec + Math.min(0.35, Math.max(0, (performance.now() - anchorClock.current.at) / 1000))
        : currentTimeSec;
    }
    const t = resolveCueTime(raw, tempoRatio, syncOffsetSec, cuesAlreadyScaled);
    const next = resolveStage(cues, t, durationCue);
    const prev = viewRef.current;
    if (next.mode !== prev.mode || next.index !== prev.index) {
      viewRef.current = next;
      setView(next);
      return; // the post-commit pass paints the new DOM
    }
    const { mode, index } = next;
    const cue = cues[index];
    if (cue && fillRef.current) {
      const end = Math.min(effectiveCueEnd(cues, index, durationCue), cues[index + 1]?.start ?? Infinity);
      const p = Math.min(1, Math.max(0, (t - cue.start) / Math.max(0.001, end - cue.start)));
      fillRef.current.style.transform = `scaleY(${p.toFixed(4)})`;
    }
    const upcoming = cues[index + 1];
    if (upcoming && countdownRef.current) {
      const wait = cueTimeToPlayerTime(upcoming.start - t, tempoRatio, 0, cuesAlreadyScaled);
      const label = wait > 0 ? `Vocals in ${Math.ceil(wait)}s` : '';
      if (mode !== 'active' && countdownRef.current.textContent !== label) countdownRef.current.textContent = label;
    }
  };
  const frameRef = useRef(frame);
  useLayoutEffect(() => {
    frameRef.current = frame;
  });
  useLayoutEffect(() => {
    anchorClock.current = { sec: currentTimeSec, at: performance.now() };
  }, [currentTimeSec, isPlaying]);
  useEffect(() => {
    if (!isPlaying) return;
    let id = requestAnimationFrame(function loop() {
      frameRef.current();
      id = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(id);
  }, [isPlaying]);

  /* ---- stage size ---- */
  const [size, setSize] = useState({ w: 1000, h: 560, fonts: false });
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const apply = () => setSize((s) => ({ ...s, w: el.clientWidth, h: el.clientHeight }));
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    void document.fonts?.ready.then(() => setSize((s) => ({ ...s, fonts: true })));
    return () => observer.disconnect();
  }, []);
  const narrow = size.w < NARROW_PX;
  const fit = Math.min(1, Math.max(0.72, size.h / 520));

  /* ---- which rows exist, and which is focused ---- */
  const index = Math.min(view.index, cues.length - 1);
  const mode: StageMode = cues.length ? view.mode : 'empty';
  const gap = mode === 'pre-intro' || mode === 'interlude';
  // in a gap the focus sits half-way between two lines
  const focus = gap ? index + 0.5 : index;
  const distance = (i: number) => Math.min(3, Math.ceil(Math.abs(i - focus)));
  const from = Math.max(0, Math.floor(focus) - REACH - 1);
  const to = Math.min(cues.length, Math.ceil(focus) + REACH + 2);
  const items: (number | 'gap')[] = [];
  if (mode !== 'empty') {
    if (mode === 'pre-intro') items.push('gap');
    for (let i = from; i < to; i++) {
      items.push(i);
      if (mode === 'interlude' && i === index) items.push('gap');
    }
  }

  /* ---- stack rows around the centre; move smoothly only for one-step changes ---- */
  const last = useRef({ focus: 0, key: '', sizes: new Map<string, number>() });
  const contentKey = `${pair}|${swapped}|${size.w}x${size.h}|${size.fonts}`;
  useLayoutEffect(() => {
    const box = viewportRef.current;
    const root = rootRef.current;
    if (!box || !root) return;
    const rows = Array.from(box.querySelectorAll<HTMLElement>('[data-row]'));
    const jumped = Math.abs(focus - last.current.focus) > 1;
    const changed = contentKey !== last.current.key;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.classList.toggle('wc-ds-snap', jumped || changed);

    const focused = Math.max(0, rows.findIndex((r) => r.dataset.focus === 'true'));
    const heights = rows.map((r) => r.offsetHeight);
    const centre = root.getBoundingClientRect().top + root.clientHeight / 2 - box.getBoundingClientRect().top;
    const tops = Array.from<number>({ length: rows.length });
    if (rows.length) {
      tops[focused] = centre - heights[focused] / 2;
      for (let i = focused - 1; i >= 0; i--) tops[i] = tops[i + 1] - heights[i];
      for (let i = focused + 1; i < rows.length; i++) tops[i] = tops[i - 1] + heights[i - 1];
    }

    const sizes = new Map<string, number>();
    rows.forEach((row, i) => {
      const key = row.dataset.row!;
      const fontSize = parseFloat(getComputedStyle(row).fontSize);
      sizes.set(key, fontSize);
      const fresh = !row.style.transform;
      if (fresh) row.style.transition = 'none';
      row.style.transform = `translateY(${tops[i].toFixed(1)}px)`;
      if (fresh) {
        void row.offsetHeight; // commit the start position before transitions resume
        row.style.transition = '';
      }
      const before = last.current.sizes.get(key);
      if (jumped || changed) row.animate([{ opacity: 0 }, {}], { duration: calm ? 100 : 180 });
      else if (!calm && before && before !== fontSize) {
        row.querySelectorAll<HTMLElement>('.wc-ds-text').forEach((el) =>
          el.animate([{ transform: `scale(${before / fontSize})` }, { transform: 'none' }], { duration: 440, easing: EASE }),
        );
      }
    });
    if (jumped || changed) {
      void box.offsetHeight;
      box.classList.remove('wc-ds-snap');
    }
    last.current = { focus, key: contentKey, sizes };
  });
  // declared last: paints after the rows for this view exist
  useLayoutEffect(() => {
    frameRef.current();
  });

  /* ---- interactions ---- */
  const playerStart = (i: number) =>
    Math.max(
      0,
      Math.min(durationSec > 0 ? durationSec : Infinity, cueTimeToPlayerTime(cues[i].start, tempoRatio, syncOffsetSec, cuesAlreadyScaled)),
    );
  const seekTo = (i: number) => {
    if (cues[i]) onSeek?.(playerStart(i));
  };

  const swap = () => {
    setTurns((n) => n + 1);
    setOwnSwapped(!swapped);
    onSwapChange?.(!swapped);
  };
  const choosePair = (next: DualLangPair) => {
    setOwnPair(next);
    onPairChange?.(next);
  };

  const clickTimer = useRef(0);
  const flashTimer = useRef(0);
  useEffect(
    () => () => {
      window.clearTimeout(clickTimer.current);
      window.clearTimeout(flashTimer.current);
    },
    [],
  );
  const [copied, setCopied] = useState('');
  const copy = (lang: LyricLang, i: number) => {
    window.clearTimeout(clickTimer.current);
    const text = textFor(lang, i);
    if (!text) return;
    void navigator.clipboard?.writeText(text).catch(() => {});
    onCopyLine?.(text);
    setCopied(`${lang}:${i}`);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setCopied(''), 1100);
  };
  // a click waits briefly so that a double-click can copy without also seeking
  const onRowClick = (e: MouseEvent, i: number) => {
    if (!onSeek || e.detail > 1 || (i === index && !gap)) return;
    window.clearTimeout(clickTimer.current);
    clickTimer.current = window.setTimeout(() => seekTo(i), 220);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.toLowerCase() === 's') {
      e.preventDefault();
      swap();
      return;
    }
    if (!onSeek || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const v = viewRef.current;
    const inGap = v.mode === 'interlude';
    seekTo(e.key === 'ArrowUp' ? Math.max(0, inGap ? v.index : v.index - 1) : Math.min(cues.length - 1, v.index + 1));
  };

  const side = (lang: LyricLang, i: number, which: 'left' | 'right') => {
    const align = narrow ? 'left' : which === 'left' ? 'right' : 'left';
    // a language that was never cached leaves its column empty; a single missing line shows a dash
    if (!cached(lang)) return <span aria-hidden />;
    const text = textFor(lang, i);
    const script = detectScript(text ?? '');
    return (
      <p
        lang={lang === 'english' || lang === 'hinglish' ? 'en' : undefined}
        dir={script === 'arabic' ? 'rtl' : 'ltr'}
        onDoubleClick={() => copy(lang, i)}
        className={`wc-ds-text wc-ds-${which} wc-ds-${script} ${lang === anchorLang ? 'wc-ds-primary' : ''} ${text ? '' : 'wc-ds-dash'}`}
        style={{ textAlign: align }}
      >
        {text ?? <span aria-label={`No ${LANG_NAME[lang]} line`}>—</span>}
        {copied === `${lang}:${i}` && (
          <span role="status" dir="ltr" className="wc-ds-pill">
            Copied
          </span>
        )}
      </p>
    );
  };

  const header = (lang: LyricLang, align: 'left' | 'right') => (
    <p className="wc-ds-label" style={{ textAlign: narrow ? 'left' : align }}>
      {LANG_NAME[lang]}
      {!cached(lang) && <span className="wc-ds-note">{LANG_NAME[lang]} not cached yet — generate in Lyrics / CC</span>}
    </p>
  );
  const swapButton = showPairControls ? (
    <button type="button" className="wc-ds-swap" onClick={swap} aria-label={`Swap columns (now ${LANG_NAME[left]} left, ${LANG_NAME[right]} right)`}>
      <span style={{ transform: `rotate(${turns * 180}deg)` }}>⇄</span>
    </button>
  ) : (
    <span />
  );

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      role="region"
      aria-label={`Lyrics in two languages: ${LANG_NAME[left]} left, ${LANG_NAME[right]} right`}
      data-mode={mode}
      data-playing={isPlaying}
      className={`wc-ds-root relative h-full min-h-[360px] w-full flex-1 overflow-hidden ${narrow ? 'wc-ds-narrow' : ''} ${showTimestamps ? 'wc-ds-times' : ''} ${className}`}
      style={{ '--accent': accentColor, '--ds-fit': fit } as CSSProperties}
    >
      <style>{CSS}</style>
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        {coverUrl && <img src={coverUrl} alt="" className="wc-ds-cover absolute inset-0 h-full w-full object-cover" />}
        <div className="wc-ds-glow" />
      </div>

      <div className="wc-ds-col">
        <div className="relative pt-3">
          {showPairControls && (
            <div className="wc-ds-pairs" role="group" aria-label="Language pair">
              {PAIRS.map((p) => (
                <button key={p.id} type="button" aria-pressed={p.id === pair} onClick={() => choosePair(p.id)}>
                  {p.label}
                </button>
              ))}
            </div>
          )}
          {narrow ? (
            <div className="flex items-start gap-3">
              {header(left, 'left')}
              {swapButton}
              <span className="w-2" />
              {header(right, 'left')}
            </div>
          ) : (
            <div className="wc-ds-grid">
              {header(left, 'right')}
              {swapButton}
              {header(right, 'left')}
            </div>
          )}
        </div>

        <div ref={viewportRef} className="wc-ds-viewport">
          {mode !== 'empty' && <div className="wc-ds-axis" aria-hidden />}
          {items.map((item) => {
            if (item === 'gap') {
              return (
                <div key={`gap:${index}`} data-row={`gap:${index}`} data-focus="true" data-d="0" className="wc-ds-row wc-ds-gap">
                  <div className="wc-ds-gapbox">
                    <div className="wc-ds-pulse" aria-hidden>
                      <span />
                      <span />
                      <span />
                    </div>
                    <span ref={countdownRef} className="min-h-4 font-mono text-xs text-white/55" />
                  </div>
                </div>
              );
            }
            const i = item;
            const active = !gap && i === index;
            const seekable = !!onSeek && !active;
            return (
              <div
                key={`${cues[i].id}:${i}`}
                data-row={`${cues[i].id}:${i}`}
                data-focus={active}
                data-d={distance(i)}
                data-seek={seekable}
                role={seekable ? 'button' : undefined}
                tabIndex={seekable && distance(i) <= REACH ? 0 : undefined}
                aria-current={active || undefined}
                onClick={(e) => onRowClick(e, i)}
                onKeyDown={(e) => {
                  if (seekable && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    seekTo(i);
                  }
                }}
                className="wc-ds-row"
              >
                <span className="wc-ds-time" aria-hidden>
                  {formatTime(playerStart(i))}
                </span>
                <div className="wc-ds-grid">
                  {side(left, i, 'left')}
                  <div className="wc-ds-spine" aria-hidden>
                    {active && <div ref={fillRef} className="wc-ds-fill" />}
                  </div>
                  {side(right, i, 'right')}
                </div>
              </div>
            );
          })}
          {mode === 'empty' && (
            <p className="absolute inset-x-0 top-1/2 m-0 -translate-y-1/2 text-center text-base text-white/45">No synced lyrics loaded</p>
          )}
        </div>
      </div>
    </div>
  );
}

