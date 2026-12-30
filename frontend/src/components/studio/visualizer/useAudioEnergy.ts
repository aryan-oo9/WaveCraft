import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import type { SpatialMode } from "../../../types/wavecraft";
import type { AudioEnergyFrame } from "./StadiumVisualizer";
import type { AudioEnergySnapshot } from "./visualizerShared";

interface UseAudioEnergyOptions {
  getAnalyser: () => AnalyserNode | null;
  isPlaying: boolean;
  audioReactive: boolean;
  reactivity: number;
  spatialMode?: SpatialMode;
  active?: boolean;
}

const EMPTY_BINS = new Uint8Array(new ArrayBuffer(64));
const EMPTY_FLOAT_BINS = new Float32Array(64);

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
 * Mutates `energyRef.current` IN PLACE every rAF frame (never allocates a new object per frame)
 * and reuses WaveformPlayer's existing AnalyserNode without duplicate MediaElementAudioSourceNodes.
 */
export function useAudioEnergy({
  getAnalyser,
  isPlaying,
  audioReactive,
  reactivity,
  spatialMode = "off",
  active = true,
}: UseAudioEnergyOptions): {
  getAudioEnergy: () => AudioEnergySnapshot;
  energyRef: MutableRefObject<AudioEnergyFrame>;
} {
  const rawBinsRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(new ArrayBuffer(1024)));
  const floatBinsRef = useRef<Float32Array>(new Float32Array(1024));
  const lastSampleMsRef = useRef(0);
  const prevRawBassRef = useRef(0);
  const beatRef = useRef(0);

  const energyRef = useRef<AudioEnergyFrame>({
    subBass: 0,
    bass: 0,
    mid: 0,
    high: 0,
    overall: 0,
    bins: EMPTY_FLOAT_BINS,
    beat: 0,
    stereoPan: 0,
  });

  const snapshotRef = useRef<AudioEnergySnapshot>({
    bass: 0,
    mid: 0,
    treble: 0,
    overall: 0,
    bins: EMPTY_BINS,
  });

  const optsRef = useRef({ getAnalyser, isPlaying, audioReactive, reactivity, spatialMode });
  optsRef.current = { getAnalyser, isPlaying, audioReactive, reactivity, spatialMode };

  const sample = useCallback((): AudioEnergySnapshot => {
    const now = performance.now();
    if (now - lastSampleMsRef.current < 12) {
      return snapshotRef.current;
    }
    lastSampleMsRef.current = now;

    const {
      getAnalyser: readAnalyser,
      isPlaying: playing,
      audioReactive: reactive,
      reactivity: gain,
      spatialMode: spMode,
    } = optsRef.current;
    const frame = energyRef.current;

    if (!playing || !reactive) {
      frame.subBass *= 0.84;
      frame.bass *= 0.84;
      frame.mid *= 0.84;
      frame.high *= 0.84;
      frame.overall *= 0.84;
      frame.stereoPan = (frame.stereoPan ?? 0) * 0.84;
      beatRef.current *= 0.78;
      frame.beat = beatRef.current;
      if (frame.overall < 0.002) {
        frame.subBass = 0;
        frame.bass = 0;
        frame.mid = 0;
        frame.high = 0;
        frame.overall = 0;
        frame.beat = 0;
        frame.stereoPan = 0;
      }
      frame.bins = EMPTY_FLOAT_BINS;
      snapshotRef.current.bass = frame.bass;
      snapshotRef.current.mid = frame.mid;
      snapshotRef.current.treble = frame.high;
      snapshotRef.current.overall = frame.overall;
      snapshotRef.current.bins = EMPTY_BINS;
      return snapshotRef.current;
    }

    const analyser = readAnalyser();
    if (!analyser || analyser.frequencyBinCount <= 0) {
      frame.subBass = 0;
      frame.bass = 0;
      frame.mid = 0;
      frame.high = 0;
      frame.overall = 0;
      frame.beat = 0;
      frame.bins = EMPTY_FLOAT_BINS;
      snapshotRef.current.bass = 0;
      snapshotRef.current.mid = 0;
      snapshotRef.current.treble = 0;
      snapshotRef.current.overall = 0;
      snapshotRef.current.bins = EMPTY_BINS;
      return snapshotRef.current;
    }

    const count = analyser.frequencyBinCount;
    if (rawBinsRef.current.length !== count) {
      rawBinsRef.current = new Uint8Array(new ArrayBuffer(count));
      floatBinsRef.current = new Float32Array(count);
    }
    const bins = rawBinsRef.current;
    const floatBins = floatBinsRef.current;
    analyser.getByteFrequencyData(bins);
    for (let i = 0; i < count; i++) {
      floatBins[i] = bins[i] / 255;
    }

    const subBassEnd = Math.max(1, Math.floor(count * 0.015));
    const bassEnd = Math.max(2, Math.floor(count * 0.04));
    const midEnd = Math.max(bassEnd + 4, Math.floor(count * 0.22));
    const trebleEnd = Math.max(midEnd + 8, Math.floor(count * 0.65));

    const scale = Math.max(0.5, Math.min(1.5, gain));
    const rawSubBass = clamp01(avgRange(bins, 0, subBassEnd) * 1.3 * scale);
    const rawBass = clamp01(avgRange(bins, 0, bassEnd) * 1.25 * scale);
    const rawMid = clamp01(avgRange(bins, bassEnd, midEnd) * 1.3 * scale);
    const rawHigh = clamp01(avgRange(bins, midEnd, trebleEnd) * 1.45 * scale);
    const rawOverall = clamp01(rawBass * 0.45 + rawMid * 0.35 + rawHigh * 0.2);

    const smooth = (cur: number, target: number) =>
      cur + (target - cur) * (target > cur ? 0.38 : 0.14);

    frame.subBass = smooth(frame.subBass, rawSubBass);
    frame.bass = smooth(frame.bass, rawBass);
    frame.mid = smooth(frame.mid, rawMid);
    frame.high = smooth(frame.high, rawHigh);
    frame.overall = smooth(frame.overall, rawOverall);

    const onset = clamp01((rawBass - prevRawBassRef.current) * 3.4);
    prevRawBassRef.current = rawBass;
    beatRef.current = onset > beatRef.current ? onset : beatRef.current * 0.82;
    frame.beat = beatRef.current;
    frame.stereoPan =
      spMode === "8d"
        ? Math.sin(now * 0.00105)
        : spMode === "4d"
          ? Math.sin(now * 0.00075) * 0.45
          : 0;
    frame.bins = floatBins;

    snapshotRef.current.bass = frame.bass;
    snapshotRef.current.mid = frame.mid;
    snapshotRef.current.treble = frame.high;
    snapshotRef.current.overall = frame.overall;
    snapshotRef.current.bins = bins;
    return snapshotRef.current;
  }, []);

  useEffect(() => {
    if (!active) return;
    let rafId = 0;
    const loop = () => {
      sample();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [active, sample]);

  return { getAudioEnergy: sample, energyRef };
}
