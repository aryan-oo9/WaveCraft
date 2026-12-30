/**
 * meadowDirector.ts — pure simulation logic for Sunday Meadow.
 * No DOM, React or Three imports. All state is mutated in place so the
 * render loop allocates (almost) nothing per frame.
 */

export type MeadowSection = 'intro' | 'verse' | 'chorus' | 'bridge' | 'inst' | 'outro';
export type SpatialMode = 'off' | 'wide' | '4d' | '8d';
export type QualityTier = 'balanced' | 'high';
export type RecipeMood = 'original' | 'lofi_slowed' | 'nightcore_fast' | 'phonk_bass';

export interface AudioEnergyFrame {
  overall: number;
  bass: number;
  mid: number;
  high: number;
  bins?: Float32Array | number[];
  beat?: number;
  stereoPan?: number;
}

export interface TimedLyricLine {
  id?: number | string;
  text: string;
  startTime: number;
  endTime: number;
  section?: MeadowSection;
}

export interface LyricCue {
  currentLine?: string;
  nextLine?: string;
  progress?: number;
  currentTime?: number;
  upcomingLines?: TimedLyricLine[];
}

export interface MeadowTrackContext {
  /** Source-track BPM; multiplied by playbackRate internally. */
  bpm?: number;
  playbackRate?: number;
  reverbMix?: number;
  bassBoost?: number;
  recipeMood?: RecipeMood;
  progress?: number;
  reactivity?: number;
}

// ───────────────────────── palettes & sections ─────────────────────────

export type RGB = [number, number, number];

const hex = (h: number): RGB => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

export interface Palette {
  ground: RGB;
  grassBase: RGB;
  grassTip: RGB;
  hemiSky: RGB;
  hemiGround: RGB;
  hemiIntensity: number;
  sun: RGB;
  sunIntensity: number;
  sunDir: RGB;
  rim: RGB;
  rimIntensity: number;
  flowerTint: RGB;
  cloudShadow: number;
  windMul: number;
  flightMul: number;
  fireflies: number;
}

export const PALETTES: Record<RecipeMood, Palette> = {
  original: {
    ground: hex(0x3d6a2b), grassBase: hex(0x3b6a22), grassTip: hex(0x9ccc45),
    hemiSky: hex(0xcfe6ff), hemiGround: hex(0x66813a), hemiIntensity: 1.55,
    sun: hex(0xfff0d0), sunIntensity: 2.1, sunDir: [-0.45, 1, 0.35],
    rim: hex(0xffe2b0), rimIntensity: 0.35,
    flowerTint: [1, 1, 1], cloudShadow: 0.34, windMul: 1, flightMul: 1, fireflies: 0,
  },
  lofi_slowed: {
    ground: hex(0x57622a), grassBase: hex(0x4f5c22), grassTip: hex(0xb5ac48),
    hemiSky: hex(0xffe6c6), hemiGround: hex(0x6a5c2c), hemiIntensity: 1.25,
    sun: hex(0xffcf94), sunIntensity: 2.25, sunDir: [-1, 0.55, 0.3],
    rim: hex(0xffaa60), rimIntensity: 0.45,
    flowerTint: [1.0, 0.95, 0.86], cloudShadow: 0.36, windMul: 0.7, flightMul: 0.75, fireflies: 0,
  },
  nightcore_fast: {
    ground: hex(0x3f8230), grassBase: hex(0x3a8426), grassTip: hex(0xaee84a),
    hemiSky: hex(0xd8f0ff), hemiGround: hex(0x6f9a40), hemiIntensity: 1.75,
    sun: hex(0xfffbef), sunIntensity: 2.3, sunDir: [-0.3, 1, 0.25],
    rim: hex(0xffffff), rimIntensity: 0.3,
    flowerTint: [1.06, 1.04, 1.06], cloudShadow: 0.26, windMul: 1.45, flightMul: 1.4, fireflies: 0,
  },
  phonk_bass: {
    ground: hex(0x173b42), grassBase: hex(0x143640), grassTip: hex(0x39766c),
    hemiSky: hex(0x8d8cf0), hemiGround: hex(0x1d3040), hemiIntensity: 1.25,
    sun: hex(0x8fa4ff), sunIntensity: 1.15, sunDir: [0.55, 0.8, -0.2],
    rim: hex(0xffa45c), rimIntensity: 1.15,
    flowerTint: [0.66, 0.66, 0.9], cloudShadow: 0.24, windMul: 0.85, flightMul: 0.8, fireflies: 1,
  },
};

export interface SectionLook {
  wind: number;
  petals: number;
  rhythm: number;
  flight: number;
  /** Probability-like preference for long butterfly rests. */
  rest: number;
  exposure: number;
  warmth: number;
  firefly: number;
}

export const SECTIONS: Record<MeadowSection, SectionLook> = {
  intro: { wind: 0.4, petals: 0.08, rhythm: 0.25, flight: 0.7, rest: 0.4, exposure: 0.94, warmth: 0.2, firefly: 0.8 },
  verse: { wind: 0.7, petals: 0.2, rhythm: 0.65, flight: 1.0, rest: 0.3, exposure: 1.0, warmth: 0, firefly: 0.9 },
  chorus: { wind: 1.15, petals: 1.0, rhythm: 1.0, flight: 1.3, rest: 0.1, exposure: 1.07, warmth: 0.25, firefly: 1.0 },
  bridge: { wind: 0.32, petals: 0.15, rhythm: 0.25, flight: 0.6, rest: 0.95, exposure: 0.95, warmth: 0.8, firefly: 0.9 },
  inst: { wind: 0.55, petals: 0.2, rhythm: 0.4, flight: 0.9, rest: 0.4, exposure: 0.98, warmth: 0.1, firefly: 1.25 },
  outro: { wind: 0.22, petals: 0.04, rhythm: 0.08, flight: 0.45, rest: 1.0, exposure: 0.84, warmth: 0.45, firefly: 0.8 },
};

// ───────────────────────── input / state ─────────────────────────

export interface DirectorInput {
  energy: AudioEnergyFrame;
  isPlaying: boolean;
  section: MeadowSection;
  spatialMode: SpatialMode;
  trackContext?: MeadowTrackContext;
  catAnimations: boolean;
  characterReactions: boolean;
  walkmanAnimation: boolean;
  showButterfly: boolean;
  floatingPetals: boolean;
  windAnimation: boolean;
  reducedMotion: boolean;
}

export interface Perch {
  x: number;
  y: number;
  z: number;
  kind: 'daisy' | 'headphone';
}

export interface Butterfly {
  x: number; y: number; z: number;
  heading: number;
  flap: number;
  flapPhase: number;
  landed: boolean;
  visible: boolean;
  from: Perch;
  to: Perch;
  t: number;
  duration: number;
  dwell: number;
  arc: number;
  /** Spring-driven bend of the daisy at bendX/bendZ. */
  bend: number;
  bendVel: number;
  bendX: number;
  bendZ: number;
}

interface Envelope { t: number; duration: number; }

export interface MeadowState {
  time: number;
  palette: Palette;
  look: SectionLook;
  audio: { overall: number; bass: number; mid: number; high: number; pan: number };
  wind: { time: number; strength: number; dirX: number; dirZ: number };
  cloudTime: number;
  reel: { angle: number; velocity: number };
  led: number;
  cat: {
    breath: number;
    headBob: number;
    headRoll: number;
    earL: number;
    earR: number;
    tail: number;
    paw: number;
    stretch: number;
    jitter: number;
  };
  walkmanShake: number;
  petals: number;
  petalTime: number;
  fireflies: number;
  fireflyTime: number;
  butterflies: Butterfly[];
}

export const REEL_BASE_SPEED = 3.4; // rad/s at playbackRate 1.0

const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const finite = (v: number | undefined, fallback: number) => (Number.isFinite(v) ? (v as number) : fallback);
/** Frame-rate independent smoothing factor. */
const ease = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

function clonePalette(p: Palette): Palette {
  const out = {} as Record<string, unknown>;
  for (const [k, v] of Object.entries(p)) out[k] = Array.isArray(v) ? [...v] : v;
  return out as unknown as Palette;
}

function blendPalette(cur: Palette, target: Palette, k: number) {
  const c = cur as unknown as Record<string, number | number[]>;
  const t = target as unknown as Record<string, number | number[]>;
  for (const key in t) {
    const tv = t[key];
    if (typeof tv === 'number') c[key] = mix(c[key] as number, tv, k);
    else {
      const cv = c[key] as number[];
      for (let i = 0; i < tv.length; i++) cv[i] = mix(cv[i], tv[i], k);
    }
  }
}

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 0→1→0 envelope for a one-shot event; advances it. */
function runEnvelope(e: Envelope, dt: number): number {
  if (e.t < 0) return 0;
  e.t += dt;
  if (e.t >= e.duration) {
    e.t = -1;
    return 0;
  }
  const s = Math.sin((Math.PI * e.t) / e.duration);
  return s * s;
}

export interface DirectorOptions {
  daisyPerches: Perch[];
  headphonePerch: Perch;
  butterflyCount: number;
  mood?: RecipeMood;
  section?: MeadowSection;
  seed?: number;
}

export function createMeadowDirector(opts: DirectorOptions) {
  const rng = makeRng(opts.seed ?? 20261230);
  const range = (a: number, b: number) => a + rng() * (b - a);
  const perches = opts.daisyPerches;
  const pickPerch = (not?: Perch) => {
    let p = perches[Math.floor(rng() * perches.length)];
    for (let i = 0; i < 6 && p === not; i++) p = perches[Math.floor(rng() * perches.length)];
    return p;
  };

  const butterflies: Butterfly[] = Array.from({ length: opts.butterflyCount }, (_, i) => {
    const from: Perch = { x: i === 0 ? 8 : -2, y: 2, z: i === 0 ? -2.5 : -6, kind: 'daisy' };
    const to = perches[i % perches.length];
    return {
      x: from.x, y: from.y, z: from.z, heading: 0, flap: 0.5, flapPhase: i * 2,
      landed: false, visible: true, from, to, t: 0, duration: 6 + i * 2, dwell: 0, arc: 0.8,
      bend: 0, bendVel: 0, bendX: to.x, bendZ: to.z,
    };
  });

  const state: MeadowState = {
    time: 0,
    palette: clonePalette(PALETTES[opts.mood ?? 'original']),
    look: { ...SECTIONS[opts.section ?? 'verse'] },
    audio: { overall: 0, bass: 0, mid: 0, high: 0, pan: 0 },
    wind: { time: 0, strength: 0.4, dirX: 1, dirZ: 0.35 },
    cloudTime: 0,
    reel: { angle: 0, velocity: 0 },
    led: 0,
    cat: { breath: 0, headBob: 0, headRoll: 0, earL: 0, earR: 0, tail: 0, paw: 0, stretch: 0, jitter: 0 },
    walkmanShake: 0,
    petals: 0,
    petalTime: 0,
    fireflies: (opts.mood === 'phonk_bass') ? 1 : 0,
    fireflyTime: 0,
    butterflies,
  };

  const env = {
    twitchL: { t: -1, duration: 0.42 },
    twitchR: { t: -1, duration: 0.42 },
    perk: { t: -1, duration: 0.9 },
    adjust: { t: -1, duration: 3.2 },
    stretch: { t: -1, duration: 4.6 },
    wiggle: { t: -1, duration: 2.0 },
  };
  const next = { twitch: range(4, 10), adjust: range(18, 40), stretch: range(35, 80), wiggle: range(15, 35), perk: 8 };

  let beatPhase = 0;
  let tailPhase = 0;
  let prevBeat = 0;
  let prevBass = 0;
  let kick = 0;
  let kickVel = 0;
  let playMix = 0;

  const start = (e: Envelope) => {
    if (e.t < 0) e.t = 0;
  };

  function launch(b: Butterfly, to: Perch) {
    b.from = { x: b.x, y: b.y, z: b.z, kind: b.to.kind };
    b.to = to;
    b.t = 0;
    const dist = Math.hypot(to.x - b.x, to.z - b.z);
    b.duration = clamp(dist * 0.85, 2.2, 7);
    b.arc = range(0.5, 1.2);
    b.landed = false;
    b.bendVel -= 0.6; // the flower springs back as weight leaves
  }

  function updateButterfly(b: Butterfly, i: number, input: DirectorInput, dt: number, flight: number) {
    b.visible = input.showButterfly;
    const calm = input.reducedMotion;
    if (calm) {
      // Rest quietly on the current target.
      b.landed = true;
      b.x = b.to.x; b.y = b.to.y; b.z = b.to.z;
      b.dwell = Math.max(b.dwell, 1);
    }

    if (b.landed) {
      if (input.isPlaying && !calm) b.dwell -= dt * flight;
      if (b.dwell <= 0) {
        const nearCat = rng() < 0.09;
        launch(b, nearCat && i === 0 ? opts.headphonePerch : pickPerch(b.to));
      }
    } else {
      // A paused meadow lets the butterfly finish its hop and settle.
      b.t += (dt * (input.isPlaying ? flight : 0.7)) / b.duration;
      const t = clamp(b.t);
      const u = t * t * (3 - 2 * t);
      const air = Math.sin(Math.PI * t);
      const px = b.x;
      const pz = b.z;
      // Figure-eight wobble layered on the hop; zero at both ends.
      b.x = mix(b.from.x, b.to.x, u) + Math.sin(t * Math.PI * 4) * 0.45 * air;
      b.z = mix(b.from.z, b.to.z, u) + Math.sin(t * Math.PI * 2) * 0.55 * air;
      b.y = mix(b.from.y, b.to.y, u) + air * b.arc + Math.sin(state.time * 7 + i) * 0.05 * air;
      const dx = b.x - px;
      const dz = b.z - pz;
      if (dx * dx + dz * dz > 1e-7) {
        const want = Math.atan2(-dx, -dz);
        const diff = Math.atan2(Math.sin(want - b.heading), Math.cos(want - b.heading));
        b.heading += diff * ease(dt, 0.18);
      }
      if (b.t >= 1) {
        b.landed = true;
        const long = rng() < state.look.rest;
        b.dwell = long ? range(9, 16) : range(2.5, 5.5);
        b.bendVel += 1.1;
        if (b.to.kind === 'daisy') {
          b.bendX = b.to.x;
          b.bendZ = b.to.z;
        }
      }
    }

    b.flapPhase += dt * (b.landed ? 2.2 : 15);
    b.flap = b.landed ? 0.55 + 0.45 * Math.sin(b.flapPhase) : Math.sin(b.flapPhase);
    if (calm) b.flap = 0.45;

    // Under-damped spring for the daisy under the butterfly.
    const loaded = b.landed && b.to.kind === 'daisy' && b.visible ? 1 : 0;
    b.bendVel += ((loaded - b.bend) * 38 - b.bendVel * 5.5) * dt;
    b.bend += b.bendVel * dt;
  }

  function update(input: DirectorInput, rawDt: number): MeadowState {
    const dt = clamp(rawDt, 0, 0.05);
    const tc = input.trackContext;
    const mood: RecipeMood = tc?.recipeMood && PALETTES[tc.recipeMood] ? tc.recipeMood : 'original';
    const section: MeadowSection = SECTIONS[input.section] ? input.section : 'verse';
    const rate = clamp(finite(tc?.playbackRate, 1), 0.25, 3);
    const bpm = clamp(finite(tc?.bpm, 90), 40, 220) * rate;
    const reactivity = clamp(finite(tc?.reactivity, 1), 0, 2);
    const playing = input.isPlaying;
    const calm = input.reducedMotion;
    state.time += dt;

    // ~1.8 s palette lerp, ~2 s section blend (95 % settled).
    blendPalette(state.palette, PALETTES[mood], ease(dt, 0.6));
    const look = state.look as unknown as Record<string, number>;
    const target = SECTIONS[section] as unknown as Record<string, number>;
    const sk = ease(dt, 0.66);
    for (const k in target) look[k] = mix(look[k], target[k], sk);

    playMix = mix(playMix, playing ? 1 : 0, ease(dt, 0.45));

    // Audio smoothing: quick attack, slow release.
    const e = input.energy;
    const a = state.audio;
    for (const k of ['overall', 'bass', 'mid', 'high'] as const) {
      const v = playing ? clamp(finite(e[k], 0) * reactivity) : 0;
      a[k] = mix(a[k], v, ease(dt, v > a[k] ? 0.06 : 0.32));
    }
    const spatial = input.spatialMode === '4d' || input.spatialMode === '8d';
    const pan = spatial && playing ? clamp(finite(e.stereoPan, 0), -1, 1) : 0;
    a.pan = mix(a.pan, pan, ease(dt, 0.7));

    // Kick transient → critically damped impulse, so heads settle, never snap.
    const beat = finite(e.beat, 0);
    const bass = finite(e.bass, 0);
    const hit = playing && (e.beat !== undefined ? beat > 0.55 && prevBeat <= 0.55 : bass - prevBass > 0.16);
    prevBeat = beat;
    prevBass = bass;
    if (hit) kickVel += 6 * clamp(bass * reactivity + 0.2);
    kickVel += (-kick * 90 - kickVel * 19) * dt;
    kick += kickVel * dt;

    // Wind
    const w = state.wind;
    const animateWind = input.windAnimation && !calm;
    const musical = state.look.wind * state.palette.windMul * (0.85 + a.bass * 0.4 + kick * 0.3);
    const windTarget = animateWind ? mix(0.18, musical, playMix) : 0;
    w.strength = mix(w.strength, windTarget, ease(dt, 0.8));
    const speed = mix(0.45, clamp(bpm / 90, 0.6, 1.8) * state.palette.windMul * 1.25, playMix);
    if (animateWind) w.time += dt * speed;
    const dx = spatial ? 0.35 + a.pan * 1.1 : 1;
    w.dirX = mix(w.dirX, dx, ease(dt, 1.2));
    w.dirZ = mix(w.dirZ, spatial ? 0.6 : 0.35, ease(dt, 1.2));
    state.cloudTime += dt * (calm ? 0.25 : 1);

    // Walkman: angle integrates velocity; velocity is linear in playbackRate.
    const outro = section === 'outro';
    const reelTarget = playing && !outro && input.walkmanAnimation ? REEL_BASE_SPEED * rate : 0;
    const reelTau = reelTarget > 0 ? 0.35 : outro && playing ? 1.4 : 0.3;
    state.reel.velocity = mix(state.reel.velocity, reelTarget, ease(dt, reelTau));
    if (reelTarget === 0 && state.reel.velocity < 0.04) state.reel.velocity = 0;
    state.reel.angle = (state.reel.angle + dt * state.reel.velocity) % (Math.PI * 2);
    state.led = playing ? 0.75 + 0.25 * a.overall : 0;
    state.walkmanShake = input.walkmanAnimation && !calm ? Math.max(0, a.bass - 0.45) * playMix : 0;

    // Cat
    const c = state.cat;
    const moves = input.catAnimations;
    const reacts = moves && input.characterReactions && !calm;
    const events = moves && !calm;
    c.breath = Math.sin((state.time * Math.PI * 2) / 4.4);

    if (playing) beatPhase += (dt * bpm) / 60;
    // Half-time nod keeps it sleepy.
    const nod = Math.pow(Math.sin(beatPhase * Math.PI * 0.5), 2);
    const rhythm = state.look.rhythm * playMix;
    c.headBob = reacts ? nod * rhythm * 0.6 + clamp(kick, 0, 1) * rhythm * 0.7 : 0;
    c.paw = reacts ? clamp(kick, 0, 1) * rhythm : 0;
    c.jitter = reacts ? Math.max(0, a.bass - 0.5) * playMix : 0;

    if (events) {
      next.twitch -= dt;
      if (next.twitch <= 0) {
        start(rng() < 0.5 ? env.twitchL : env.twitchR);
        next.twitch = range(6, 16);
      }
      if (playing) {
        next.adjust -= dt;
        next.wiggle -= dt;
        next.perk -= dt;
        if (next.adjust <= 0) {
          start(env.adjust);
          next.adjust = range(25, 55);
        }
        if (next.wiggle <= 0) {
          start(env.wiggle);
          next.wiggle = range(20, 45);
        }
        if (next.perk <= 0 && hit && bass > 0.7 && input.characterReactions) {
          start(env.perk);
          next.perk = range(12, 24);
        }
        if (section === 'inst' || section === 'bridge') next.stretch -= dt;
        if (next.stretch <= 0) {
          start(env.stretch);
          next.stretch = range(45, 100);
        }
      }
    }
    const tl = runEnvelope(env.twitchL, dt);
    const tr = runEnvelope(env.twitchR, dt);
    const perk = runEnvelope(env.perk, dt);
    const adjust = runEnvelope(env.adjust, dt);
    const stretch = runEnvelope(env.stretch, dt);
    const wiggle = runEnvelope(env.wiggle, dt);
    c.earL = events ? tl + perk * 0.7 : 0;
    c.earR = events ? tr : 0;
    c.headRoll = events ? adjust : 0;
    c.stretch = events ? stretch : 0;

    const tailDrive = section === 'outro' ? 0 : playMix * clamp(state.look.rhythm + 0.25);
    tailPhase += dt * (bpm / 60) * Math.PI * 0.45;
    c.tail = events ? Math.sin(tailPhase) * tailDrive + Math.sin(state.time * 11) * wiggle * 0.5 : 0;

    // Petals & fireflies
    const petalTarget = input.floatingPetals && !calm ? state.look.petals * mix(0.1, 0.85 + a.high * 0.5, playMix) : 0;
    state.petals = mix(state.petals, petalTarget, ease(dt, 1.0));
    state.petalTime += dt * (0.5 + w.strength * 0.5);
    state.fireflies = state.palette.fireflies * state.look.firefly;
    if (!calm) state.fireflyTime += dt;

    const flight = state.look.flight * state.palette.flightMul;
    for (let i = 0; i < butterflies.length; i++) updateButterfly(butterflies[i], i, input, dt, flight);

    return state;
  }

  return {
    state,
    update,
    triggerStretch() {
      start(env.stretch);
    },
    triggerButterfly() {
      const b = butterflies[0];
      if (b) launch(b, opts.headphonePerch);
    },
  };
}

// ───────────────────────── lyrics ─────────────────────────

export interface LyricFrame {
  text: string;
  next: string;
  /** 0..1 */
  opacity: number;
  /** pixels still to travel upward */
  lift: number;
}

/**
 * Stateful lyric resolver. `currentTime` / line times are source-track seconds;
 * dividing by playbackRate yields wall-clock fade durations. Between sparse
 * currentTime updates the clock is extrapolated (max 0.5 s) so fades stay smooth.
 */
export function createLyricTimer() {
  let reported = NaN;
  let clock = 0;
  let lastText = '';
  let age = 0;
  const out: LyricFrame = { text: '', next: '', opacity: 0, lift: 0 };

  return function resolve(cue: LyricCue | null | undefined, rate: number, playing: boolean, dt: number): LyricFrame {
    out.text = '';
    out.next = '';
    out.opacity = 0;
    out.lift = 0;
    if (!cue) {
      lastText = '';
      return out;
    }
    const r = rate > 0 ? rate : 1;
    const t = cue.currentTime;
    if (t !== undefined && Number.isFinite(t)) {
      if (t !== reported) {
        // Keep our extrapolated clock if the report is only slightly behind it.
        clock = t < clock && clock - t < 0.25 ? clock : t;
        reported = t;
      } else if (playing) {
        clock = Math.min(clock + dt * r, reported + 0.5);
      }
    }

    const lines = cue.upcomingLines;
    let timed: TimedLyricLine | undefined;
    let following: TimedLyricLine | undefined;
    let listed = false;
    if (lines && t !== undefined) {
      for (const line of lines) {
        if (line.text === cue.currentLine) listed = true;
        if (clock >= line.startTime && clock < line.endTime) timed = line;
        else if (line.startTime > clock && (!following || line.startTime < following.startTime)) following = line;
      }
    }

    if (timed) {
      const since = (clock - timed.startTime) / r;
      const length = (timed.endTime - timed.startTime) / r;
      const fadeIn = Math.min(0.45, length * 0.3);
      const fadeOut = Math.min(0.35, length * 0.25);
      const inK = clamp(since / fadeIn);
      out.text = timed.text;
      out.next = following?.text ?? '';
      out.opacity = Math.min(inK, clamp((length - since) / fadeOut));
      out.lift = 8 * (1 - inK) * (1 - inK);
      lastText = out.text;
      return out;
    }

    // Untimed fallback: only when the timed list does not already govern this line.
    const text = listed ? '' : cue.currentLine ?? '';
    if (text !== lastText) {
      lastText = text;
      age = 0;
    }
    age += dt;
    if (!text) return out;
    const inK = clamp(age / 0.45);
    const p = cue.progress;
    out.text = text;
    out.next = cue.nextLine ?? '';
    out.opacity = Math.min(inK, p !== undefined && p > 0.92 ? clamp((1 - p) / 0.08) : 1);
    out.lift = 8 * (1 - inK) * (1 - inK);
    return out;
  };
}
