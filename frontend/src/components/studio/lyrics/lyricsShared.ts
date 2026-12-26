/* ============================================================================
 * Shared contract & pure helpers for Kinetic Lyrics Styles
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

export const LOOKAHEAD = 0.08;
export const INTERLUDE_MIN_GAP = 4;
export const INTERLUDE_DELAY = 0.6;
export const OUTRO_DELAY = 1.5;
export const FALLBACK_CUE_LEN = 4.5;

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

export type StageMode = 'empty' | 'pre-intro' | 'active' | 'interlude' | 'outro';

export function resolveStage(
  cues: LyricCue[],
  t: number,
  durationCueSec = Infinity,
): { mode: StageMode; index: number } {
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

/** Whitespace split; standalone punctuation sticks to the previous word. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.trim().split(/\s+/)) {
    if (!raw) continue;
    if (out.length && !/[\p{L}\p{M}\p{N}]/u.test(raw)) out[out.length - 1] += ` ${raw}`;
    else out.push(raw);
  }
  return out;
}
