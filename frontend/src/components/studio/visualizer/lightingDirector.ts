/**
 * WaveCraft Concert Lighting Director
 * Pure TypeScript, zero React / zero Three.js dependencies.
 * Zero per-frame heap allocations: `step()` mutates and returns the same `LightingCueOutput`.
 */

export type SpatialMode = 'off' | 'wide' | '4d' | '8d';
export type SongSection = 'intro' | 'verse' | 'build' | 'chorus' | 'drop' | 'bridge' | 'outro';

export interface DirectorEnergyInput {
  subBass: number;
  bass: number;
  mid: number;
  high: number;
  overall: number;
  bins?: Float32Array | number[];
  beat?: number;
  stereoPan?: number;
}

export interface TrackLightingContext {
  /** Track BPM from WaveCraft analysis (default: 112). */
  bpm?: number;
  /** 0..1 playback position (currentTime / duration). */
  progress?: number;
  /** Playback tempo ratio, e.g. 0.85 Slowed, 1.0 normal, 1.15 Sped-Up. */
  playbackRate?: number;
  /** 0..1 active reverb wet mix. */
  reverbMix?: number;
  /** 0..2 user reactivity slider from VisualizerPanel (default: 1.0). */
  reactivity?: number;
  /** Seconds since last active lyric line (0 when actively singing). */
  timeSinceLyric?: number;
  /** 0..1 normalized words/sec of current lyric line. */
  vocalDensity?: number;
}

export interface LightingCueOutput {
  // Layer 3: Smoothed & AGC-normalized audio bands
  subBass: number;
  bass: number;
  mid: number;
  high: number;
  relativeEnergy: number; // E_rel (0.35..1.75)
  brightness: number; // Spectral centroid (0..1)

  // Musical clocks & triggers
  beatPhase: number; // 0..4 continuous bar phase
  downbeatAccent: number; // 1.0 or 1.25 on beat 1
  onsetImpulse: number; // 0..1 smoothed spectral-flux hit
  punch: number; // Anti-strobe gated kick punch
  transitionFlare: number; // 0..1 one-shot upward section flare
  shockTriggered: boolean; // True on single frame when shockwave fires

  // Final blended & modulated rig targets (Base × SongDNA × LiveModifiers)
  stageLevel: number;
  beamIntensity: number;
  beamCount: number;
  beamSpeed: number;
  beamWidthMod: number; // Widened on Wide mode & instrumental breaks
  beamElevationMod: number; // Lifted on high brightness / Bridge
  spectrumScale: number;
  coreLevel: number;
  orbRibbonSpeed: number;
  crowdActive: number;
  crowdBright: number;
  crowdWarmBoost: number; // Extra warm boost on Bridge / intimate vocals
  dustRiseSpeed: number;
  camDistScale: number;
  camSpeed: number;
  camAmp: number;
  bloomBoost: number; // Subtle additive boost on flares / climax

  /** Internal crossfaded mood weights: [CALM, VERSE, BRIDGE, BUILD, CHORUS, PAUSED] */
  moodWeights: Float32Array;
}

export const MOOD_CALM = 0;
export const MOOD_VERSE = 1;
export const MOOD_BRIDGE = 2;
export const MOOD_BUILD = 3;
export const MOOD_CHORUS = 4;
export const MOOD_PAUSED = 5;
export const MOOD_COUNT = 6;

/** Layer 1 Base Section Cues: [calm(intro/outro), verse, bridge, build, chorus/drop, paused] */
const M = {
  stage: [0.35, 0.65, 0.3, 0.75, 1.0, 0.25],
  beam: [0.2, 0.34, 0.26, 0.42, 0.44, 0.12],
  beamCount: [2, 4, 6, 8, 8, 2],
  crowdActive: [0.2, 0.36, 0.95, 0.62, 0.9, 0.1],
  crowdBright: [0.8, 0.9, 1.15, 1.0, 1.1, 0.6],
  spectrum: [0.55, 0.85, 0.42, 0.95, 1.15, 0.15],
  core: [0.55, 0.8, 0.5, 0.9, 1.1, 0.45],
  camDist: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
  camSpeed: [0.05, 0.08, 0.04, 0.07, 0.09, 0.02],
  camAmp: [0.085, 0.13, 0.08, 0.055, 0.07, 0.055],
  dustRise: [0.12, 0.18, 0.1, 0.6, 0.35, 0.07],
  beamSpeed: [0.14, 0.30, 0.16, 0.38, 0.52, 0.07],
};

function clamp(v: number, lo: number, hi: number): number {
  if (!(v >= lo)) return lo;
  return v > hi ? hi : v;
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1));
  return t * t * (3 - 2 * t);
}

function damp(cur: number, to: number, dt: number, tau: number): number {
  return cur + (to - cur) * (1 - Math.exp(-dt / Math.max(tau, 0.001)));
}

function follow(cur: number, to: number, dt: number, attack: number, release: number): number {
  return damp(cur, to, dt, to > cur ? attack : release);
}

function sectionToMoodIndex(section: SongSection | undefined): number {
  switch (section) {
    case 'intro':
    case 'outro':
      return MOOD_CALM;
    case 'bridge':
      return MOOD_BRIDGE;
    case 'build':
      return MOOD_BUILD;
    case 'chorus':
    case 'drop':
      return MOOD_CHORUS;
    default:
      return MOOD_VERSE;
  }
}

function sectionRank(section: SongSection | undefined, isPlaying: boolean): number {
  if (!isPlaying) return 0;
  switch (section) {
    case 'intro':
    case 'outro':
      return 1;
    case 'bridge':
      return 2;
    case 'verse':
      return 3;
    case 'build':
      return 4;
    case 'chorus':
      return 5;
    case 'drop':
      return 6;
    default:
      return 3;
  }
}

const SPEC_BINS = 64;

export interface LightingDirector {
  step: (
    rawDt: number,
    energy: DirectorEnergyInput,
    section: SongSection | undefined,
    spatialMode: SpatialMode,
    isPlaying: boolean,
    trackCtx?: TrackLightingContext,
  ) => LightingCueOutput;
}

export function createLightingDirector(): LightingDirector {
  const mood = new Float32Array(MOOD_COUNT);
  mood[MOOD_VERSE] = 1;

  const prevLogBins = new Float32Array(SPEC_BINS);
  const curBins = new Float32Array(SPEC_BINS);

  let clockTime = 0;
  let beatPhase = 0;
  let rmsAvg = 0.25;
  let rmsPeak = 0.4;
  let fluxMean = 0.1;
  let lastOnsetTime = -10;
  let lastFlashTime = -10;
  let lastShockTime = -10;
  let prevExternalBeat = 0;
  let flash = 0;
  let onsetEnv = 0;
  let flareEnv = 0;
  let flareTarget = 0;
  let prevRank = 0;
  let centroidSmooth = 0.35;
  let subSmooth = 0;
  let bassSmooth = 0;
  let midSmooth = 0;
  let highSmooth = 0;

  const out: LightingCueOutput = {
    subBass: 0,
    bass: 0,
    mid: 0,
    high: 0,
    relativeEnergy: 1,
    brightness: 0.35,
    beatPhase: 0,
    downbeatAccent: 1,
    onsetImpulse: 0,
    punch: 0,
    transitionFlare: 0,
    shockTriggered: false,
    stageLevel: 0.5,
    beamIntensity: 0.3,
    beamCount: 4,
    beamSpeed: 0.5,
    beamWidthMod: 1,
    beamElevationMod: 0,
    spectrumScale: 0.85,
    coreLevel: 0.8,
    orbRibbonSpeed: 1,
    crowdActive: 0.36,
    crowdBright: 0.9,
    crowdWarmBoost: 0,
    dustRiseSpeed: 0.18,
    camDistScale: 1,
    camSpeed: 0.11,
    camAmp: 0.22,
    bloomBoost: 0,
    moodWeights: mood,
  };

  function blend(row: number[]): number {
    let s = 0;
    for (let i = 0; i < MOOD_COUNT; i++) s += row[i] * mood[i];
    return s;
  }

  return {
    step(rawDt, energy, section, spatialMode, isPlaying, trackCtx) {
      const dt = clamp(rawDt > 0 ? rawDt : 1 / 60, 0.001, 0.05);
      clockTime += dt;

      /* ----- Layer 2: Song DNA & Remix parameters ----- */
      const bpm = clamp(trackCtx?.bpm ?? 112, 55, 220);
      const progress = clamp01(trackCtx?.progress ?? 0.35);
      const playbackRate = clamp(trackCtx?.playbackRate ?? 1.0, 0.4, 2.0);
      const reverbMix = clamp01(trackCtx?.reverbMix ?? 0.18);
      const reactivity = clamp(trackCtx?.reactivity ?? 1.0, 0, 2.0);
      const timeSinceLyric = trackCtx?.timeSinceLyric ?? 0;
      const vocalDensity = clamp01(trackCtx?.vocalDensity ?? 0.4);

      const tauAtkScale = playbackRate > 1.08 ? 0.82 : 1.0;
      const tauRelScale = playbackRate < 0.92 ? 1.35 : playbackRate > 1.08 ? 0.82 : 1.0;
      const reverbPunchScale = reverbMix > 0.4 ? 0.85 : 1.0;
      const arcMult =
        0.9 + 0.22 * smoothstep(0.15, 0.8, progress) - 0.18 * smoothstep(0.9, 1.0, progress);

      /* ----- Layer 1: Section Base Cues ----- */
      const wantMood = isPlaying ? sectionToMoodIndex(section) : MOOD_PAUSED;
      for (let i = 0; i < MOOD_COUNT; i++) {
        mood[i] = damp(mood[i], i === wantMood ? 1 : 0, dt, 0.55);
      }

      /* ----- Layer 3: Asymmetric Audio Envelopes & AGC ----- */
      const rawSub = isPlaying ? clamp01(energy.subBass) : 0;
      const rawBass = isPlaying ? clamp01(energy.bass) : 0;
      const rawMid = isPlaying ? clamp01(energy.mid) : 0;
      const rawHigh = isPlaying ? clamp01(energy.high) : 0;
      const rawOverall = isPlaying ? clamp01(energy.overall) : 0;

      subSmooth = follow(subSmooth, rawSub, dt, 0.085 * tauAtkScale, 0.55 * tauRelScale);
      bassSmooth = follow(bassSmooth, rawBass, dt, 0.095 * tauAtkScale, 0.62 * tauRelScale);
      midSmooth = follow(midSmooth, rawMid, dt, 0.105 * tauAtkScale, 0.68 * tauRelScale);
      highSmooth = follow(highSmooth, rawHigh, dt, 0.08 * tauAtkScale, 0.48 * tauRelScale);

      if (isPlaying) {
        rmsAvg = damp(rmsAvg, Math.max(rawOverall, 0.04), dt, 4.0);
        rmsPeak = follow(rmsPeak, rawOverall, dt, 0.15, 8.0);
      }
      const rawRel = rawOverall / Math.max(rmsAvg, rmsPeak * 0.25, 0.08);
      const relativeEnergy = isPlaying ? clamp(rawRel, 0.35, 1.75) : 0.7;

      /* ----- Spectral Flux Onsets & Spectral Centroid ----- */
      const bins = isPlaying ? energy.bins : undefined;
      const nBins = bins ? bins.length : 0;
      let lowFlux = 0;
      let weightedSum = 0;
      let magSum = 0;

      if (isPlaying && nBins > 1) {
        for (let k = 0; k < SPEC_BINS; k++) {
          let v = 0;
          if (nBins > 96) {
            const lo = Math.pow(nBins * 0.85, k / SPEC_BINS);
            const hi = Math.pow(nBins * 0.85, (k + 1) / SPEC_BINS);
            const end = Math.min(nBins - 1, Math.max(Math.floor(lo), Math.floor(hi) - 1));
            for (let j = Math.min(nBins - 1, Math.floor(lo)); j <= end; j++) {
              const sample = bins![j];
              if (sample > v) v = sample;
            }
          } else {
            const x = (k / (SPEC_BINS - 1)) * (nBins - 1);
            const j = Math.floor(x);
            v = bins![j] + (bins![Math.min(nBins - 1, j + 1)] - bins![j]) * (x - j);
          }
          v = clamp01(v);
          curBins[k] = v;
          const xLog = Math.log(1 + 10 * v);
          const diff = xLog - prevLogBins[k];
          prevLogBins[k] = xLog;
          if (diff > 0 && k < 14) lowFlux += diff;
          weightedSum += (k / (SPEC_BINS - 1)) * v;
          magSum += v;
        }
      } else {
        for (let k = 0; k < SPEC_BINS; k++) {
          prevLogBins[k] *= 0.85;
        }
      }

      const rawCentroid = magSum > 0.001 ? clamp01(weightedSum / magSum) : 0.35;
      centroidSmooth = damp(centroidSmooth, isPlaying ? rawCentroid : 0.3, dt, 0.25);

      /* Online causal peak-picking on low-band Spectral Flux (fallback to external beat) */
      fluxMean = damp(fluxMean, lowFlux, dt, 0.8);
      const extBeat = isPlaying ? clamp01(energy.beat ?? 0) : 0;
      const extOnset = extBeat > 0.55 && prevExternalBeat <= 0.55;
      prevExternalBeat = extBeat;

      const fluxOnset = nBins > 1 && lowFlux > 1.45 * fluxMean + 0.18;
      const refractoryOk = clockTime - lastOnsetTime >= 0.18;
      let firedOnset = false;
      if (isPlaying && refractoryOk && (fluxOnset || extOnset)) {
        lastOnsetTime = clockTime;
        firedOnset = true;
      }
      onsetEnv = follow(onsetEnv, firedOnset ? 1 : 0, dt, 0.02, 0.22);

      /* ----- BPM Phase & 4-Beat Musical Phrasing ----- */
      const fBeat = bpm / 60;
      if (isPlaying) {
        beatPhase = (beatPhase + dt * fBeat * playbackRate) % 4.0;
      }
      const beatIndex = Math.floor(beatPhase);
      const downbeatAccent = isPlaying && beatIndex === 0 ? 1.25 : 1.0;

      /* ----- Layer 4: Transition Flare & Anti-Strobe Visual Gate ----- */
      const curRank = sectionRank(section, isPlaying);
      let shockTriggered = false;
      const flashGateOk = clockTime - lastFlashTime >= 0.35;

      if (isPlaying && curRank - prevRank >= 2 && flashGateOk) {
        lastFlashTime = clockTime;
        flareTarget = 1.0;
        if (clockTime - lastShockTime >= 1.5) {
          lastShockTime = clockTime;
          shockTriggered = true;
        }
      } else if (isPlaying && firedOnset && flashGateOk) {
        lastFlashTime = clockTime;
        if (
          (mood[MOOD_CHORUS] > 0.5 || section === 'drop') &&
          clockTime - lastShockTime >= 4.5
        ) {
          lastShockTime = clockTime;
          shockTriggered = true;
        }
      }
      prevRank = curRank;

      if (flareTarget > 0) {
        flareEnv += (1 - flareEnv) * (1 - Math.exp(-dt / 0.1));
        if (flareEnv > 0.92) flareTarget = 0;
      } else {
        flareEnv *= Math.exp(-dt / 0.65);
      }

      const flashTarget = Math.exp(-(clockTime - lastFlashTime) / 0.45);
      flash += clamp(flashTarget - flash, -dt / 0.35, dt / 0.14);

      /* ----- Synced Lyrics Modifiers ----- */
      const instrGap = isPlaying ? smoothstep(2.5, 5.0, timeSinceLyric) : 0;
      const intimateVocal =
        isPlaying &&
        timeSinceLyric > 0 &&
        timeSinceLyric < 0.8 &&
        relativeEnergy < 0.75 &&
        (section === 'verse' || section === 'bridge')
          ? 1
          : 0;

      /* ----- Scale Layer 3 Modifiers by user reactivity fader (0..2) ----- */
      const liveScale = reactivity;
      const effSub = subSmooth * liveScale;
      const effBass = bassSmooth * liveScale;
      const effMid = midSmooth * liveScale;
      const effHigh = highSmooth * liveScale;
      const agcBoost = 1 + (relativeEnergy - 1) * 0.24 * liveScale;
      const rawPunch =
        flash * 0.4 * (0.35 + 0.65 * mood[MOOD_CHORUS]) * (1 - mood[MOOD_BRIDGE] * 0.8);
      const punch = clamp01(rawPunch * reverbPunchScale * (0.4 + 0.6 * liveScale));

      /* ----- Final Combined Rig Targets ----- */
      const baseStage = blend(M.stage);
      const baseBeam = blend(M.beam);
      const wideFlag = spatialMode === 'wide' ? 1 : 0;

      const stageLevel = clamp(
        baseStage * arcMult * agcBoost * (downbeatAccent > 1 ? 1.04 : 1.0) + flareEnv * 0.08,
        0.15,
        1.35,
      );
      const beamIntensity = clamp(
        baseBeam *
          arcMult *
          (0.84 + effMid * 0.2 + punch * 0.16 + mood[MOOD_BUILD] * 0.18) *
          (1 - intimateVocal * 0.14) +
          flareEnv * 0.09,
        0.08,
        1.15,
      );
      const beamSpeed =
        blend(M.beamSpeed) *
        (bpm / 112) *
        playbackRate *
        (1 + effMid * 0.28 * liveScale);

      const camSlowScale = playbackRate < 0.92 ? 0.78 : 1.0;
      const dustSlowBoost = playbackRate < 0.92 ? 0.18 : 0;

      out.subBass = clamp01(effSub);
      out.bass = clamp01(effBass);
      out.mid = clamp01(effMid);
      out.high = clamp01(effHigh);
      out.relativeEnergy = relativeEnergy;
      out.brightness = centroidSmooth;

      out.beatPhase = beatPhase;
      out.downbeatAccent = downbeatAccent;
      out.onsetImpulse = onsetEnv;
      out.punch = punch;
      out.transitionFlare = flareEnv;
      out.shockTriggered = shockTriggered;

      out.stageLevel = stageLevel;
      out.beamIntensity = beamIntensity;
      out.beamCount = blend(M.beamCount);
      out.beamSpeed = beamSpeed;
      out.beamWidthMod = (1 + wideFlag * 0.55) * (1 + instrGap * 0.22) * (0.95 + arcMult * 0.08);
      out.beamElevationMod = (centroidSmooth - 0.5) * 0.24 + mood[MOOD_BRIDGE] * 0.35;
      out.spectrumScale = blend(M.spectrum) * arcMult * (1 + instrGap * 0.15) * agcBoost;
      out.coreLevel = clamp(
        blend(M.core) * arcMult * (0.85 + effBass * 0.24 + punch * 0.18),
        0.2,
        1.5,
      );
      out.orbRibbonSpeed = 0.85 + vocalDensity * 0.6 + effMid * 0.25;
      out.crowdActive = clamp01(blend(M.crowdActive) * (0.95 + arcMult * 0.06));
      out.crowdBright = blend(M.crowdBright) * (1 + intimateVocal * 0.15) * (0.95 + arcMult * 0.08);
      out.crowdWarmBoost = clamp01(mood[MOOD_BRIDGE] * 0.35 + intimateVocal * 0.15);
      out.dustRiseSpeed = (blend(M.dustRise) + dustSlowBoost) * playbackRate;
      out.camDistScale = 1.0;
      out.camSpeed = blend(M.camSpeed) * (bpm / 112) * camSlowScale * playbackRate;
      out.camAmp = blend(M.camAmp);
      out.bloomBoost =
        (arcMult > 1.05 ? 0.04 : 0) + (reverbMix > 0.4 ? 0.06 : 0) + flareEnv * 0.05;

      return out;
    },
  };
}
