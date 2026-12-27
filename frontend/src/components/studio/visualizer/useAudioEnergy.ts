import { useCallback, useRef } from "react";
import type { AudioEnergySnapshot } from "./visualizerShared";

interface UseAudioEnergyOptions {
  getAnalyser: () => AnalyserNode | null;
  isPlaying: boolean;
  audioReactive: boolean;
  reactivity: number;
}

const EMPTY_BINS = new Uint8Array(new ArrayBuffer(64));

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function avgRange(bins: Uint8Array, start: number, end: number): number {
  const lo = Math.max(0, start);
  const hi = Math.min(bins.length, end);
  if (hi <= lo) return 0;
  let sum = 0;
  for (let i = lo; i < hi; i++) sum += bins[i];
  return sum / ((hi - lo) * 255);
}

/**
 * Zero-rerender Web Audio frequency analyzer hook with smooth attack/release envelope.
 * Reuses WaveformPlayer's existing AnalyserNode without creating duplicate MediaElementAudioSourceNodes.
 */
export function useAudioEnergy({
  getAnalyser,
  isPlaying,
  audioReactive,
  reactivity,
}: UseAudioEnergyOptions): () => AudioEnergySnapshot {
  const rawBinsRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(new ArrayBuffer(1024)));
  const lastSampleMsRef = useRef(0);
  const envRef = useRef({ bass: 0, mid: 0, treble: 0, overall: 0 });
  const snapshotRef = useRef<AudioEnergySnapshot>({
    bass: 0,
    mid: 0,
    treble: 0,
    overall: 0,
    bins: EMPTY_BINS,
  });

  const optsRef = useRef({ getAnalyser, isPlaying, audioReactive, reactivity });
  optsRef.current = { getAnalyser, isPlaying, audioReactive, reactivity };

  return useCallback((): AudioEnergySnapshot => {
    const now = performance.now();
    if (now - lastSampleMsRef.current < 12) {
      return snapshotRef.current;
    }
    lastSampleMsRef.current = now;

    const { getAnalyser: readAnalyser, isPlaying: playing, audioReactive: reactive, reactivity: gain } =
      optsRef.current;
    const env = envRef.current;

    if (!playing || !reactive) {
      env.bass *= 0.84;
      env.mid *= 0.84;
      env.treble *= 0.84;
      env.overall *= 0.84;
      if (env.overall < 0.002) {
        env.bass = 0;
        env.mid = 0;
        env.treble = 0;
        env.overall = 0;
      }
      snapshotRef.current = {
        bass: env.bass,
        mid: env.mid,
        treble: env.treble,
        overall: env.overall,
        bins: EMPTY_BINS,
      };
      return snapshotRef.current;
    }

    const analyser = readAnalyser();
    if (!analyser || analyser.frequencyBinCount <= 0) {
      snapshotRef.current = {
        bass: 0,
        mid: 0,
        treble: 0,
        overall: 0,
        bins: EMPTY_BINS,
      };
      return snapshotRef.current;
    }

    const count = analyser.frequencyBinCount;
    if (rawBinsRef.current.length !== count) {
      rawBinsRef.current = new Uint8Array(new ArrayBuffer(count));
    }
    const bins = rawBinsRef.current;
    analyser.getByteFrequencyData(bins);

    // Approximate bands for 44.1/48kHz FFT (1024 bins -> ~23Hz/bin)
    const bassEnd = Math.max(2, Math.floor(count * 0.04));
    const midEnd = Math.max(bassEnd + 4, Math.floor(count * 0.22));
    const trebleEnd = Math.max(midEnd + 8, Math.floor(count * 0.65));

    const scale = Math.max(0.5, Math.min(1.5, gain));
    const rawBass = clamp01(avgRange(bins, 0, bassEnd) * 1.25 * scale);
    const rawMid = clamp01(avgRange(bins, bassEnd, midEnd) * 1.3 * scale);
    const rawTreble = clamp01(avgRange(bins, midEnd, trebleEnd) * 1.45 * scale);
    const rawOverall = clamp01(rawBass * 0.45 + rawMid * 0.35 + rawTreble * 0.2);

    const smooth = (cur: number, target: number) =>
      cur + (target - cur) * (target > cur ? 0.38 : 0.14);

    env.bass = smooth(env.bass, rawBass);
    env.mid = smooth(env.mid, rawMid);
    env.treble = smooth(env.treble, rawTreble);
    env.overall = smooth(env.overall, rawOverall);

    snapshotRef.current = {
      bass: env.bass,
      mid: env.mid,
      treble: env.treble,
      overall: env.overall,
      bins,
    };
    return snapshotRef.current;
  }, []);
}
