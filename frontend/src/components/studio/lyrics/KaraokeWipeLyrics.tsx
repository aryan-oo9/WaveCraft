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
  INTERLUDE_MIN_GAP,
  cueTimeToPlayerTime,
  detectScript,
  effectiveCueEnd,
  resolveCueTime,
  resolveStage,
  tokenize,
  type LyricCue,
  type Script,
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
  tokenize,
  type LyricCue,
  type LyricWord,
  type Script,
  type StageMode,
} from './lyricsShared';

export interface KaraokeWipeLyricsProps {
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
 * Wipe schedule
 * ========================================================================== */

export interface WipeWordSpan {
  text: string;
  start: number;
  end: number;
  isHeld: boolean;
  /** Character-weighted share of the whole line, 0..1. */
  lineFrom: number;
  lineTo: number;
}

export interface CueWipeSchedule {
  cueId: string | number;
  start: number;
  end: number;
  words: WipeWordSpan[];
  script: Script;
  wordSynced: boolean;
}

const HELD_SEC = 0.6;
const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const graphemeCount = (s: string) => (segmenter ? Array.from(segmenter.segment(s)).length : Array.from(s).length);

export function buildWipeSchedule(cues: LyricCue[], i: number, durationCueSec = Infinity): CueWipeSchedule {
  const cue = cues[i];
  const tokens = tokenize(cue.text);
  const start = cue.start;
  const end = Math.max(start, Math.min(effectiveCueEnd(cues, i, durationCueSec), cues[i + 1]?.start ?? Infinity));
  const chars = tokens.map((w) => Math.max(1, graphemeCount(w)));
  const charTotal = chars.reduce((a, b) => a + b, 0) || 1;
  const wordSynced = !!cue.words?.length && cue.words.length === tokens.length;

  // fallback pacing: characters sing, punctuation rests, and a short tail stays fully lit
  const pauses = tokens.map((w, k) =>
    k === tokens.length - 1 ? 0 : /[.?!—…।۔؟]["')\]]*$/.test(w) ? 2.5 : /[,;:،]["')\]]*$/.test(w) ? 1.5 : 0,
  );
  const weightTotal = charTotal + pauses.reduce<number>((a, b) => a + b, 0);
  const sungSpan = (end - start) - Math.min(0.3, (end - start) * 0.1);

  const clamp = (t: number) => Math.min(end, Math.max(start, t));
  let cursor = start;
  let weightAcc = 0;
  let charAcc = 0;
  const words = tokens.map((text, k): WipeWordSpan => {
    let from: number;
    let to: number;
    if (wordSynced) {
      from = Math.max(cursor, clamp(cue.words![k].start));
      to = Math.max(from, clamp(cue.words![k].end));
    } else {
      from = start + (weightAcc / weightTotal) * sungSpan;
      to = start + ((weightAcc + chars[k]) / weightTotal) * sungSpan;
      weightAcc += chars[k] + pauses[k];
    }
    cursor = to;
    const lineFrom = charAcc / charTotal;
    charAcc += chars[k];
    // only real timings can tell us a note is held
    return { text, start: from, end: to, isHeld: wordSynced && to - from >= HELD_SEC, lineFrom, lineTo: charAcc / charTotal };
  });
  return { cueId: cue.id, start, end, words, script: detectScript(cue.text), wordSynced };
}

/* ============================================================================
 * Presentation
 * ========================================================================== */

/** How long a finished line stays before the next one takes its place (gaps < 4s). */
const SETTLE = 0.25;
const EASE = 'cubic-bezier(.22,1,.36,1)';

const formatTime = (s: number) => {
  const v = Math.max(0, Math.floor(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
};

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

const SANS = "'Inter','Plus Jakarta Sans','Noto Sans Devanagari','Noto Sans Gurmukhi','Noto Sans Tamil'";

const CSS = `
.wc-kw-root{background:#050607;color:#fff;outline:none;font-family:${SANS},'Noto Nastaliq Urdu',system-ui,sans-serif}
.wc-kw-root:focus-visible{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 60%,transparent)}
.wc-kw-orb{position:absolute;left:0;top:0;width:520px;height:280px;border-radius:50%;background:radial-gradient(closest-side,var(--accent),color-mix(in srgb,var(--accent) 45%,transparent) 40%,color-mix(in srgb,var(--accent) 12%,transparent) 72%,transparent);opacity:0;transition:transform 160ms linear,opacity 700ms ease;will-change:transform}
.wc-kw-root[data-mode=active] .wc-kw-orb{opacity:.14}
.wc-kw-root[data-mode=outro] .wc-kw-orb{opacity:.05}
.wc-kw-cover{opacity:.05;filter:blur(64px);-webkit-mask-image:radial-gradient(closest-side,#000 20%,transparent);mask-image:radial-gradient(closest-side,#000 20%,transparent)}
.wc-kw-stack{display:grid}.wc-kw-stack>*{grid-area:1/1;align-self:center;min-width:0}
.wc-kw-line{position:relative;margin:0;text-align:center;text-wrap:balance;overflow-wrap:break-word;font-size:calc(clamp(2.25rem,4.6vw,4.25rem)*var(--kw-fit,1)*var(--kw-long,1)*var(--wc-lyric-scale,1));font-weight:700;user-select:none;transition:opacity 500ms ease}
.wc-kw-latin{line-height:1.18}.wc-kw-indic{line-height:1.42}.wc-kw-arabic{line-height:1.68;font-family:'Noto Nastaliq Urdu',${SANS},system-ui,sans-serif}
.wc-kw-w{--w-wipe:-14%;display:inline-block;padding:.14em .02em;margin:-.14em -.02em;transform-origin:50% 75%;transition:transform 220ms ${EASE};
color:transparent;-webkit-text-fill-color:transparent;-webkit-background-clip:text;background-clip:text;
background-image:linear-gradient(var(--dir,90deg),
color-mix(in srgb,var(--accent) 88%,#fff 12%) calc(var(--w-wipe) - 26%),
var(--accent) calc(var(--w-wipe) - 13%),
color-mix(in srgb,#fff 82%,var(--accent) 18%) calc(var(--w-wipe) - 4%),
color-mix(in srgb,#fff 82%,var(--accent) 18%) calc(var(--w-wipe) + 1%),
rgba(255,255,255,.28) calc(var(--w-wipe) + 10%))}
.wc-kw-indic .wc-kw-w{padding:.22em .04em;margin:-.22em -.04em}
.wc-kw-arabic .wc-kw-w{padding:.42em .14em;margin:-.42em -.14em}
.wc-kw-w[data-on=true]{transform:translateY(-4px) scale(1.03)}
.wc-kw-root[data-mode=outro] .wc-kw-current{opacity:.38}
.wc-kw-leaving{animation:wc-kw-out 280ms ease-in forwards;pointer-events:none}
.wc-kw-fade{animation:wc-kw-in 110ms linear both}
.wc-kw-next{position:relative;border:0;background:none;padding:.3em .5em;font-family:inherit;color:#fff;text-align:center;text-wrap:balance;font-size:calc(clamp(1.1rem,1.9vw,1.55rem)*max(var(--kw-fit,1),.8)*var(--wc-lyric-scale,1));font-weight:500;line-height:1.5;opacity:.24;user-select:none;transition:opacity 200ms ease;animation:wc-kw-next 320ms ease both}
.wc-kw-next[data-seek=true]{cursor:pointer}
.wc-kw-next[data-seek=true]:hover,.wc-kw-next:focus-visible{opacity:.55}
.wc-kw-next[dir=rtl]{line-height:2}
.wc-kw-time{position:absolute;left:50%;transform:translateX(-50%);font:500 .72rem/1 ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.55);opacity:0;transition:opacity 160ms ease;white-space:nowrap;pointer-events:none}
.wc-kw-line>.wc-kw-time{bottom:calc(100% + .7rem)}
.wc-kw-next>.wc-kw-time{top:100%}
.wc-kw-line:hover>.wc-kw-time,.wc-kw-next:hover>.wc-kw-time,.wc-kw-times .wc-kw-time{opacity:1}
.wc-kw-flash{filter:drop-shadow(0 0 14px var(--accent))}
.wc-kw-pill{position:absolute;left:50%;top:calc(100% + .9rem);transform:translateX(-50%);border-radius:99px;background:rgba(255,255,255,.12);padding:.35rem .7rem;font:600 .75rem/1 system-ui,sans-serif;color:#fff;animation:wc-kw-in 110ms linear both;z-index:2;white-space:nowrap}
.wc-kw-bars{display:flex;height:34px;align-items:center;justify-content:center;gap:7px}
.wc-kw-bars>span{width:6px;height:100%;border-radius:6px;background:var(--accent);box-shadow:0 0 16px color-mix(in srgb,var(--accent) 55%,transparent);animation:wc-kw-bar 1.1s ease-in-out infinite}
.wc-kw-bars>span:nth-child(2){animation-delay:.18s}.wc-kw-bars>span:nth-child(3){animation-delay:.36s}
.wc-kw-root[data-playing=false] .wc-kw-bars>span{animation-play-state:paused}
@keyframes wc-kw-bar{0%,100%{transform:scaleY(.3);opacity:.55}50%{transform:scaleY(1);opacity:1}}
@keyframes wc-kw-out{to{opacity:0;transform:translateY(-34px)}}
@keyframes wc-kw-in{from{opacity:0}}
@keyframes wc-kw-next{from{opacity:0;translate:0 10px}}
@keyframes wc-kw-fadeout{to{opacity:0}}
@media (prefers-reduced-motion:reduce){
.wc-kw-w,.wc-kw-w[data-on=true]{transform:none;transition:none}
.wc-kw-orb{transition:opacity 120ms linear}
.wc-kw-leaving{animation:wc-kw-fadeout 120ms linear forwards}
.wc-kw-next{animation:wc-kw-in 120ms linear both}
.wc-kw-bars>span{animation:none;transform:scaleY(.65)}
}`;

interface View {
  mode: StageMode;
  /** Line in the active slot, or -1. */
  shown: number;
  /** Line in the next slot, or -1. */
  upcoming: number;
}

export function KaraokeWipeLyrics({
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
}: KaraokeWipeLyricsProps) {
  const cues = useMemo(() => [...rawCues].sort((a, b) => a.start - b.start), [rawCues]);
  const durationCue = durationSec > 0 ? resolveCueTime(durationSec, tempoRatio, syncOffsetSec, cuesAlreadyScaled) : Infinity;
  const schedules = useMemo(() => cues.map((_, i) => buildWipeSchedule(cues, i, durationCue)), [cues, durationCue]);

  const rootRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLParagraphElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const orbRef = useRef<HTMLDivElement>(null);
  const countdownRef = useRef<HTMLSpanElement>(null);

  const [view, setView] = useState<View>({ mode: 'empty', shown: -1, upcoming: -1 });
  const [leaving, setLeaving] = useState(-1);
  const viewRef = useRef(view);
  const anchor = useRef({ sec: currentTimeSec, at: 0 });

  /* ---- per-frame: DOM writes only; setState when a slot or stage changes ---- */
  const frame = () => {
    let raw = getCurrentTime?.();
    if (raw === undefined || !Number.isFinite(raw)) {
      raw = isPlaying
        ? anchor.current.sec + Math.min(0.35, Math.max(0, (performance.now() - anchor.current.at) / 1000))
        : currentTimeSec;
    }
    const t = resolveCueTime(raw, tempoRatio, syncOffsetSec, cuesAlreadyScaled);
    const { mode, index } = resolveStage(cues, t, durationCue);

    let shown = mode === 'active' || mode === 'outro' ? index : -1;
    const s = schedules[index];
    const after = cues[index + 1];
    if (mode === 'active' && s && after && t >= s.end + SETTLE && after.start - s.end < INTERLUDE_MIN_GAP) shown = index + 1;
    const candidate = shown >= 0 ? shown + 1 : mode === 'pre-intro' ? 0 : index + 1;
    const upcoming = mode !== 'outro' && candidate < cues.length ? candidate : -1;

    const prev = viewRef.current;
    if (mode !== prev.mode || shown !== prev.shown || upcoming !== prev.upcoming) {
      const next = { mode, shown, upcoming };
      viewRef.current = next;
      setView(next);
      // lift the old line away only on a natural advance, never on a seek
      if (shown !== prev.shown) {
        const advanced = prev.shown >= 0 && (shown === prev.shown + 1 || (mode === 'interlude' && index === prev.shown));
        setLeaving(advanced ? prev.shown : -1);
      }
      return; // the post-commit pass paints the new DOM
    }

    if (mode === 'pre-intro' || mode === 'interlude') {
      const target = cues[upcoming];
      if (target && countdownRef.current) {
        const wait = cueTimeToPlayerTime(target.start - t, tempoRatio, 0, cuesAlreadyScaled);
        const label = wait > 0 ? `Vocals in ${Math.ceil(wait)}s` : '';
        if (countdownRef.current.textContent !== label) countdownRef.current.textContent = label;
      }
    }

    const line = activeRef.current;
    const root = rootRef.current;
    const schedule = schedules[shown];
    if (!line || !root || !schedule) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let focus: { el: HTMLElement; p: number } | null = null;
    line.querySelectorAll<HTMLElement>('[data-w]').forEach((el) => {
      const k = Number(el.dataset.w);
      const w = schedule.words[k];
      if (!w) return;
      const p = clamp01((t - w.start) / Math.max(0.001, w.end - w.start));
      // after the word ends, run the white tip off its edge over 180ms
      const wipe = t < w.start ? -14 : t < w.end ? p * 100 - 4 : 96 + clamp01((t - w.end) / 0.18) * 36;
      el.style.setProperty('--w-wipe', `${wipe.toFixed(2)}%`);
      const on = String(t >= w.start && t < w.end);
      if (el.dataset.on !== on) el.dataset.on = on;
      if (t >= w.start || !focus) focus = { el, p };

      // held note: glow is a pure function of t, so pause and scrub stay exact
      let glow = 0;
      if (w.isHeld && !calm && t >= w.start) {
        const release = Math.min(schedule.words[k + 1]?.start ?? w.end, w.end + 0.4);
        const envelope = clamp01((t - w.start) / 0.25) * (1 - clamp01((t - release) / 0.3));
        glow = envelope * (0.75 + 0.25 * Math.sin((t - w.start) * Math.PI * 2 * 0.9));
      }
      const filter = glow > 0.01
        ? `drop-shadow(0 0 ${(6 + 16 * glow).toFixed(1)}px color-mix(in srgb,var(--accent) ${Math.round(75 * glow)}%,transparent))`
        : '';
      if (el.style.filter !== filter) el.style.filter = filter;
    });

    const target = focus as { el: HTMLElement; p: number } | null;
    if (target && orbRef.current) {
      const box = target.el.getBoundingClientRect();
      const stage = root.getBoundingClientRect();
      const along = target.el.dataset.rtl ? 1 - target.p : target.p;
      const x = box.left - stage.left + box.width * along;
      const y = box.top - stage.top + box.height / 2;
      orbRef.current.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%)`;
    }
  };
  const frameRef = useRef(frame);
  useLayoutEffect(() => {
    frameRef.current = frame;
  });
  useLayoutEffect(() => {
    anchor.current = { sec: currentTimeSec, at: performance.now() };
  }, [currentTimeSec, isPlaying]);
  useEffect(() => {
    if (!isPlaying) return;
    let id = requestAnimationFrame(function loop() {
      frameRef.current();
      id = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(id);
  }, [isPlaying]);

  /* ---- fit to stage; shrink further only if a line would take 3+ rows ---- */
  const [size, setSize] = useState('');
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const apply = () => {
      const fit = Math.min(1, Math.max(0.62, Math.min(el.clientWidth / 900, el.clientHeight / 520)));
      el.style.setProperty('--kw-fit', fit.toFixed(3));
      setSize((s) => `${el.clientWidth}x${el.clientHeight}${s.endsWith('f') ? 'f' : ''}`);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    void document.fonts?.ready.then(() => setSize((s) => `${s}f`));
    return () => observer.disconnect();
  }, []);

  const index = Math.min(view.shown, cues.length - 1);
  const mode: StageMode = cues.length ? view.mode : 'empty';
  const upcoming = view.upcoming < cues.length ? view.upcoming : -1;

  useLayoutEffect(() => {
    const el = activeRef.current;
    if (!el) return;
    for (const scale of [1, 0.84, 0.7]) {
      el.style.setProperty('--kw-long', String(scale));
      if (el.scrollHeight <= parseFloat(getComputedStyle(el).lineHeight) * 2.5) break;
    }
  }, [index, cues, size]);

  /* ---- glide the next line up into the active slot ---- */
  const nextBox = useRef<{ i: number; y: number; size: number } | null>(null);
  const lastShown = useRef(-1);
  useLayoutEffect(() => {
    const el = activeRef.current;
    if (el && index !== lastShown.current) {
      const from = nextBox.current;
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.getAnimations().forEach((a) => a.cancel());
      if (from?.i === index && !calm) {
        const box = el.getBoundingClientRect();
        const dy = from.y - (box.top + box.height / 2);
        const scale = from.size / parseFloat(getComputedStyle(el).fontSize);
        el.animate(
          [{ opacity: 0.24, transform: `translateY(${dy}px) scale(${scale})` }, { opacity: 1, transform: 'none' }],
          { duration: 420, easing: EASE },
        );
      } else el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 110 });
    }
    lastShown.current = index;
    const n = nextRef.current;
    if (n) {
      const box = n.getBoundingClientRect();
      nextBox.current = { i: upcoming, y: box.top + box.height / 2, size: parseFloat(getComputedStyle(n).fontSize) };
    } else nextBox.current = null;
  });
  // declared last so it paints after sizing and after the DOM for this view exists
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
  const clickTimer = useRef(0);
  const flashTimer = useRef(0);
  useEffect(
    () => () => {
      window.clearTimeout(clickTimer.current);
      window.clearTimeout(flashTimer.current);
    },
    [],
  );
  const [copied, setCopied] = useState(-1);
  const copy = (i: number) => {
    window.clearTimeout(clickTimer.current);
    const text = cues[i].text;
    void navigator.clipboard?.writeText(text).catch(() => {});
    onCopyLine?.(text);
    setCopied(i);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setCopied(-1), 1100);
  };
  const onNextClick = (e: MouseEvent, i: number) => {
    if (!onSeek || e.detail > 1) return;
    window.clearTimeout(clickTimer.current);
    // keyboard activation (detail 0) seeks at once
    if (e.detail === 0) seekTo(i);
    else clickTimer.current = window.setTimeout(() => seekTo(i), 220);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!onSeek || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const v = viewRef.current;
    const here = v.shown >= 0 ? v.shown : v.upcoming - 1;
    seekTo(e.key === 'ArrowUp' ? Math.max(0, v.shown >= 0 ? here - 1 : here) : Math.min(cues.length - 1, here + 1));
  };

  const renderLine = (i: number, isLeaving: boolean) => {
    const schedule = schedules[i];
    const rtl = schedule.script === 'arabic';
    return (
      <p
        key={`${schedule.cueId}:${i}`}
        ref={isLeaving ? undefined : activeRef}
        dir={rtl ? 'rtl' : 'ltr'}
        aria-live="off"
        aria-hidden={isLeaving || undefined}
        onDoubleClick={() => copy(i)}
        onAnimationEnd={(e) => {
          if (isLeaving && e.target === e.currentTarget) setLeaving(-1);
        }}
        className={`wc-kw-line wc-kw-${schedule.script} ${isLeaving ? 'wc-kw-leaving' : 'wc-kw-current'} ${copied === i && !isLeaving ? 'wc-kw-flash' : ''}`}
      >
        {!isLeaving && (
          <span dir="ltr" className="wc-kw-time" aria-hidden>
            {formatTime(playerStart(i))}
          </span>
        )}
        {schedule.words.map((w, k) => {
          // direction is per word, so English inside an Urdu line still wipes left to right
          const wordRtl = detectScript(w.text) === 'arabic';
          return (
            <span key={k}>
              {k > 0 && ' '}
              <span
                data-w={k}
                data-rtl={wordRtl || undefined}
                className="wc-kw-w"
                style={wordRtl ? ({ '--dir': '270deg' } as CSSProperties) : undefined}
              >
                {w.text}
              </span>
            </span>
          );
        })}
      </p>
    );
  };

  const gapStage = mode === 'pre-intro' || mode === 'interlude';
  const nextCue = upcoming >= 0 ? cues[upcoming] : undefined;

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      role="region"
      aria-label="Synced lyrics"
      data-mode={mode}
      data-playing={isPlaying}
      className={`wc-kw-root relative flex h-full min-h-[360px] w-full flex-1 flex-col overflow-hidden ${showTimestamps ? 'wc-kw-times' : ''} ${className}`}
      style={{ '--accent': accentColor } as CSSProperties}
    >
      <style>{CSS}</style>
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        {coverUrl && <img src={coverUrl} alt="" className="wc-kw-cover absolute inset-0 h-full w-full object-cover" />}
        <div ref={orbRef} className="wc-kw-orb" />
      </div>

      <div className="relative mx-auto flex min-h-0 w-full max-w-[1040px] flex-1 flex-col px-6 sm:px-10 md:px-12">
        <div className="min-h-0 flex-1 basis-0" />
        <div className="wc-kw-stack">
          {leaving >= 0 && leaving < cues.length && leaving !== index && renderLine(leaving, true)}
          {index >= 0 && mode !== 'empty' && renderLine(index, false)}
          {gapStage && (
            <div key="gap" className="wc-kw-fade flex flex-col items-center gap-4">
              <div className="wc-kw-bars" aria-hidden>
                <span />
                <span />
                <span />
              </div>
              <span ref={countdownRef} className="min-h-5 font-mono text-sm text-white/55" />
            </div>
          )}
          {mode === 'empty' && <p className="m-0 text-center text-base text-white/45">No synced lyrics loaded</p>}
        </div>
        <div className="flex min-h-0 flex-1 basis-0 flex-col items-center pt-6 sm:pt-8">
          {nextCue && (
            <button
              key={`${nextCue.id}:${upcoming}`}
              ref={nextRef}
              type="button"
              dir={detectScript(nextCue.text) === 'arabic' ? 'rtl' : 'ltr'}
              data-seek={!!onSeek}
              onClick={(e) => onNextClick(e, upcoming)}
              onDoubleClick={() => copy(upcoming)}
              className={`wc-kw-next ${copied === upcoming ? 'wc-kw-flash' : ''}`}
            >
              <span dir="ltr" className="wc-kw-time" aria-hidden>
                {formatTime(playerStart(upcoming))}
              </span>
              {mode === 'interlude' && <span dir="ltr">Up next · </span>}
              <span dir="auto">{nextCue.text}</span>
            </button>
          )}
        </div>
        {copied >= 0 && (
          <span role="status" className="wc-kw-pill !top-[30%]">
            Copied
          </span>
        )}
      </div>
    </div>
  );
}

