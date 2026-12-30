/**
 * Midnight Highway - director. Pure TypeScript: no React, DOM or Three.js.
 * All per-frame state is mutated in place.
 *
 * World convention: the hero car sits at the origin facing -Z. Scenery and road
 * travel towards +Z. Distances are in metres-like units.
 */

export type HighwaySection = 'intro' | 'verse' | 'chorus' | 'bridge' | 'inst' | 'outro';
export type SpatialMode = 'off' | 'wide' | '4d' | '8d';
export type QualityTier = 'balanced' | 'high';
export type RecipeMood = 'original' | 'lofi_slowed' | 'nightcore_fast' | 'phonk_bass';
export type CameraViewMode = 'auto' | 'rear_chase' | 'low_rear' | 'elevated_chase';
export type HighwayMoodMode = 'auto' | 'midnight' | 'golden_hour' | 'blue_hour' | 'noir';
export type TrafficDensity = 'sparse' | 'balanced' | 'dense';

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
  section?: HighwaySection;
}

export interface LyricCue {
  currentLine?: string;
  nextLine?: string;
  progress?: number;
  currentTime?: number;
  upcomingLines?: TimedLyricLine[];
}

export interface HighwayTrackContext {
  bpm?: number;
  playbackRate?: number;
  reverbMix?: number;
  bassBoost?: number;
  recipeMood?: RecipeMood;
  progress?: number;
  reactivity?: number;
}

export type CameraView = Exclude<CameraViewMode, 'auto'>;
export type MoodKey = Exclude<HighwayMoodMode, 'auto'>;
export type TunnelStage = 'none' | 'approach' | 'entry' | 'inside' | 'exit';
export type MajorEventKind = 'none' | 'gantry' | 'underpass' | 'tunnel' | 'long_tunnel' | 'flyover' | 'roadside';

/** Loop length for all recycled scenery. Every repeat spacing divides it. */
export const WORLD_LOOP = 960;
export const LANE_WIDTH = 3.6;
export const BASE_SPEED = 30;
export const EVENT_SPAWN_Z = -360;
export const TRAFFIC_POOL = 3;

// ---------------------------------------------------------------- math

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const mod = (v: number, m: number) => ((v % m) + m) % m;
const damp = (cur: number, target: number, tau: number, dt: number) =>
  cur + (target - cur) * (1 - Math.exp(-dt / tau));
const finite = (v: number | undefined, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

// ---------------------------------------------------------------- moods

export type RGB = [number, number, number];
const rgb = (h: number): RGB => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

export interface MoodPalette {
  skyTop: RGB; fog: RGB; glow: RGB; hemiSky: RGB; hemiGround: RGB; key: RGB;
  road: RGB; lane: RGB; lamp: RGB; tail: RGB; windows: RGB; hills: RGB;
  fogDensity: number; exposure: number; hemiI: number; keyI: number;
  keyX: number; keyY: number; keyZ: number;
  lampI: number; altLamp: number; tailI: number; windowI: number; envI: number;
  sheen: number; moon: number;
}

export const MOODS: Record<MoodKey, MoodPalette> = {
  midnight: {
    skyTop: rgb(0x070b1f), fog: rgb(0x1b2247), glow: rgb(0x4a3a63), hemiSky: rgb(0x5a6fb0),
    hemiGround: rgb(0x14141c), key: rgb(0x8ea2e0), road: rgb(0x15171d), lane: rgb(0xc9ccd4),
    lamp: rgb(0xffa944), tail: rgb(0xff1430), windows: rgb(0xffc982), hills: rgb(0x0c1027),
    fogDensity: 0.0062, exposure: 1.05, hemiI: 0.9, keyI: 0.7, keyX: -5, keyY: 9, keyZ: 4,
    lampI: 1.0, altLamp: 1.0, tailI: 1.0, windowI: 0.8, envI: 0.9, sheen: 0.55, moon: 0.8,
  },
  golden_hour: {
    skyTop: rgb(0x3d3566), fog: rgb(0xc9745a), glow: rgb(0xffb15c), hemiSky: rgb(0xffc7a0),
    hemiGround: rgb(0x3a2620), key: rgb(0xffa45a), road: rgb(0x2a2426), lane: rgb(0xe6d6bd),
    lamp: rgb(0xffc36b), tail: rgb(0xff2030), windows: rgb(0xffd9a0), hills: rgb(0x4a2c42),
    fogDensity: 0.0048, exposure: 1.08, hemiI: 1.15, keyI: 2.3, keyX: 7, keyY: 2.6, keyZ: -6,
    lampI: 0.35, altLamp: 1.0, tailI: 0.85, windowI: 0.35, envI: 1.25, sheen: 0.85, moon: 0,
  },
  blue_hour: {
    skyTop: rgb(0x1c3461), fog: rgb(0x55749c), glow: rgb(0x8fb0d0), hemiSky: rgb(0xa8c6ee),
    hemiGround: rgb(0x1c222e), key: rgb(0xbcd4ff), road: rgb(0x1f252f), lane: rgb(0xe3ecf5),
    lamp: rgb(0xffd39a), tail: rgb(0xff1a34), windows: rgb(0xdfe9ff), hills: rgb(0x233652),
    fogDensity: 0.0055, exposure: 1.05, hemiI: 1.2, keyI: 1.1, keyX: -6, keyY: 7, keyZ: -3,
    lampI: 0.6, altLamp: 1.0, tailI: 0.9, windowI: 0.55, envI: 1.1, sheen: 0.45, moon: 0.35,
  },
  noir: {
    skyTop: rgb(0x020308), fog: rgb(0x090b18), glow: rgb(0x3a0f1c), hemiSky: rgb(0x2c3458),
    hemiGround: rgb(0x08080b), key: rgb(0x5a678f), road: rgb(0x0c0d11), lane: rgb(0x9a9ca6),
    lamp: rgb(0xff9a38), tail: rgb(0xff0624), windows: rgb(0xd9a070), hills: rgb(0x040510),
    fogDensity: 0.0078, exposure: 1.0, hemiI: 0.55, keyI: 0.45, keyX: -4, keyY: 8, keyZ: 5,
    lampI: 0.95, altLamp: 0.12, tailI: 1.35, windowI: 0.45, envI: 0.65, sheen: 0.7, moon: 0.5,
  },
};

const COLOR_KEYS = ['skyTop', 'fog', 'glow', 'hemiSky', 'hemiGround', 'key', 'road', 'lane', 'lamp', 'tail', 'windows', 'hills'] as const;
const NUMBER_KEYS = ['fogDensity', 'exposure', 'hemiI', 'keyI', 'keyX', 'keyY', 'keyZ', 'lampI', 'altLamp', 'tailI', 'windowI', 'envI', 'sheen', 'moon'] as const;

export const RECIPE_TO_MOOD: Record<RecipeMood, MoodKey> = {
  original: 'midnight',
  lofi_slowed: 'golden_hour',
  nightcore_fast: 'blue_hour',
  phonk_bass: 'noir',
};

export function resolveMood(mode: HighwayMoodMode, recipe?: RecipeMood): MoodKey {
  if (mode !== 'auto') return mode;
  return (recipe && RECIPE_TO_MOOD[recipe]) || 'midnight';
}

function clonePalette(p: MoodPalette): MoodPalette {
  const out = { ...p };
  for (const k of COLOR_KEYS) out[k] = [p[k][0], p[k][1], p[k][2]];
  return out;
}

function copyPalette(dst: MoodPalette, a: MoodPalette, b: MoodPalette, t: number) {
  for (const k of COLOR_KEYS) for (let i = 0; i < 3; i++) dst[k][i] = lerp(a[k][i], b[k][i], t);
  for (const k of NUMBER_KEYS) dst[k] = lerp(a[k], b[k], t);
}

// ---------------------------------------------------------------- cameras

/** distance/height are relative to the car centre; pitch is downward in degrees. */
export interface CameraRig { distance: number; height: number; pitch: number; fov: number; }

export const CAMERA_RIGS: Record<CameraView, CameraRig> = {
  rear_chase: { distance: 9, height: 3.4, pitch: 11, fov: 58 },
  low_rear: { distance: 6.4, height: 1.9, pitch: 8.5, fov: 64 },
  elevated_chase: { distance: 12.5, height: 6, pitch: 16.5, fov: 54 },
};

const SECTION_SPEED: Record<HighwaySection, number> = { intro: 0.88, verse: 1, chorus: 1.12, bridge: 0.90, inst: 1.05, outro: 0.82 };
const SECTION_LIGHT: Record<HighwaySection, number> = { intro: 0.85, verse: 1, chorus: 1.1, bridge: 0.82, inst: 1, outro: 0.85 };

// ---------------------------------------------------------------- state

export interface DirectorInput {
  energy: AudioEnergyFrame | null;
  isPlaying: boolean;
  section?: HighwaySection;
  spatialMode: SpatialMode;
  quality: QualityTier;
  cameraMode: CameraViewMode;
  moodMode: HighwayMoodMode;
  trafficDensity: TrafficDensity;
  reducedMotion: boolean;
  bpm?: number;
  playbackRate?: number;
  recipeMood?: RecipeMood;
  reactivity?: number;
}

export interface TrafficVehicle {
  active: boolean;
  type: number; // 0 sedan, 1 hatchback, 2 coupe, 3 suv
  color: number;
  lane: number; // -1 or +1: never the hero lane
  x: number;
  z: number;
  /** Positive: falls behind the hero. Negative: pulls ahead. */
  relSpeed: number;
}

export interface DirectorState {
  time: number;
  speed: number;
  targetSpeed: number;
  distance: number; // wrapped to WORLD_LOOP
  wheelAngle: number;
  bass: number; mid: number; high: number; overall: number;
  beat: number; beatCooldown: number; prevBeat: number;
  sectionLight: number;
  sectionSeen?: HighwaySection;
  chorusCount: number;
  susY: number; susV: number; pitch: number; roll: number;
  view: CameraView;
  camera: CameraRig;
  camFrom: CameraRig;
  camT: number;
  camDuration: number;
  moodKey: MoodKey;
  mood: MoodPalette;
  moodFrom: MoodPalette;
  moodT: number;
  lateral: number; // -1..1, spatial emphasis
  spread: number; // 0..1, scenery/light width
  traffic: TrafficVehicle[];
  trafficTimer: number;
  event: { kind: MajorEventKind; z: number; length: number; age: number; variant: number };
  eventTimers: { gantry: number; underpass: number; tunnel: number; long_tunnel: number; flyover: number; roadside: number };
  eventGap: number;
  tunnelStage: TunnelStage;
  tunnelAmount: number;
  rng: number;
}

function random(s: DirectorState): number {
  // mulberry32, state kept on the director so runs are reproducible
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(s.rng ^ (s.rng >>> 15), 1 | s.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (s: DirectorState, a: number, b: number) => a + random(s) * (b - a);

const EVENT_PERIOD: Record<Exclude<MajorEventKind, 'none'>, [number, number]> = {
  gantry: [30, 60], underpass: [45, 90], tunnel: [120, 240], long_tunnel: [420, 720], flyover: [70, 140], roadside: [80, 160],
};
const EVENT_LENGTH: Record<Exclude<MajorEventKind, 'none'>, number> = {
  gantry: 1, underpass: 30, tunnel: 260, long_tunnel: 700, flyover: 12, roadside: 40,
};
// Rarest first, so frequent events cannot starve them.
const EVENT_ORDER = ['long_tunnel', 'tunnel', 'roadside', 'flyover', 'underpass', 'gantry'] as const;

export function createDirector(seed = 20261231, initialMood: MoodKey = 'midnight'): DirectorState {
  const s: DirectorState = {
    time: 0, speed: 0, targetSpeed: 0, distance: 0, wheelAngle: 0,
    bass: 0, mid: 0, high: 0, overall: 0, beat: 0, beatCooldown: 0, prevBeat: 0,
    sectionLight: 1, chorusCount: 0, susY: 0, susV: 0, pitch: 0, roll: 0,
    view: 'rear_chase',
    camera: { ...CAMERA_RIGS.rear_chase },
    camFrom: { ...CAMERA_RIGS.rear_chase },
    camT: 1, camDuration: 1.3,
    moodKey: initialMood,
    mood: clonePalette(MOODS[initialMood]),
    moodFrom: clonePalette(MOODS[initialMood]),
    moodT: 1,
    lateral: 0, spread: 0,
    traffic: [],
    trafficTimer: 6,
    event: { kind: 'none', z: EVENT_SPAWN_Z, length: 0, age: 0, variant: 0 },
    eventTimers: { gantry: 0, underpass: 0, tunnel: 0, long_tunnel: 0, flyover: 0, roadside: 0 },
    eventGap: 8,
    tunnelStage: 'none',
    tunnelAmount: 0,
    rng: seed | 0,
  };
  for (let i = 0; i < TRAFFIC_POOL; i++) s.traffic.push({ active: false, type: 0, color: 0, lane: 1, x: LANE_WIDTH, z: 0, relSpeed: 0 });
  for (const k of EVENT_ORDER) s.eventTimers[k] = between(s, EVENT_PERIOD[k][0], EVENT_PERIOD[k][1]);
  return s;
}

// ---------------------------------------------------------------- step

export function stepDirector(s: DirectorState, input: DirectorInput, rawDt: number): DirectorState {
  const dt = clamp(finite(rawDt, 0), 0, 0.05);
  s.time += dt;
  stepSpeed(s, input, dt);
  stepAudio(s, input, dt);
  stepMood(s, input, dt);
  stepCamera(s, input, dt);
  stepSpatial(s, input, dt);
  stepBody(s, input, dt);
  stepEvents(s, input, dt);
  stepTraffic(s, input, dt);
  return s;
}

export function targetSpeedFor(input: DirectorInput): number {
  if (!input.isPlaying) return 0;
  const rawRate = finite(input.playbackRate, 1);
  const rate = rawRate > 0 ? rawRate : 1;
  const rawBpm = finite(input.bpm, 120);
  const bpmFactor = clamp(Math.pow((rawBpm > 0 ? rawBpm : 120) / 120, 0.75), 0.72, 1.35);
  const energyLift = 0.88 + clamp(finite(input.energy?.overall, 0), 0, 1) * 0.30;
  const section = input.section ? SECTION_SPEED[input.section] : 1;
  return clamp(BASE_SPEED * rate * bpmFactor * energyLift * section, BASE_SPEED * 0.52, BASE_SPEED * 1.9);
}

function stepSpeed(s: DirectorState, input: DirectorInput, dt: number) {
  s.targetSpeed = targetSpeedFor(input);
  s.speed = damp(s.speed, s.targetSpeed, input.isPlaying ? 0.9 : 1.2, dt);
  if (s.targetSpeed === 0 && s.speed < 0.05) s.speed = 0;
  s.distance = mod(s.distance + s.speed * dt, WORLD_LOOP);
  s.wheelAngle = mod(s.wheelAngle + (s.speed * dt) / 0.36, Math.PI * 2);
}

function envelope(cur: number, target: number, attack: number, release: number, dt: number) {
  return damp(cur, target, target > cur ? attack : release, dt);
}

function stepAudio(s: DirectorState, input: DirectorInput, dt: number) {
  const e = input.isPlaying ? input.energy : null;
  const gain = clamp(finite(input.reactivity, 1), 0, 2);
  s.bass = envelope(s.bass, clamp(finite(e?.bass, 0) * gain, 0, 1), 0.05, 0.3, dt);
  s.mid = envelope(s.mid, clamp(finite(e?.mid, 0) * gain, 0, 1), 0.12, 0.45, dt);
  s.high = envelope(s.high, clamp(finite(e?.high, 0) * gain, 0, 1), 0.03, 0.18, dt);
  s.overall = envelope(s.overall, clamp(finite(e?.overall, 0) * gain, 0, 1), 0.2, 0.6, dt);

  const raw = clamp(finite(e?.beat, 0), 0, 1);
  s.beatCooldown = Math.max(0, s.beatCooldown - dt);
  s.beat *= Math.exp(-dt / 0.16);
  if (input.isPlaying && raw > 0.5 && s.prevBeat <= 0.5 && s.beatCooldown === 0) {
    s.beat = clamp(raw * gain, 0, 1);
    s.beatCooldown = 0.28;
  }
  s.prevBeat = raw;
  s.sectionLight = damp(s.sectionLight, input.section ? SECTION_LIGHT[input.section] : 1, 1.2, dt);
}

function stepMood(s: DirectorState, input: DirectorInput, dt: number) {
  const key = resolveMood(input.moodMode, input.recipeMood);
  if (key !== s.moodKey) {
    copyPalette(s.moodFrom, s.mood, s.mood, 0);
    s.moodKey = key;
    s.moodT = 0;
  }
  if (s.moodT < 1) {
    s.moodT = Math.min(1, s.moodT + dt / 2);
    copyPalette(s.mood, s.moodFrom, MOODS[s.moodKey], smoothstep(0, 1, s.moodT));
  }
}

export function resolveCameraView(s: DirectorState, input: DirectorInput): CameraView {
  if (input.cameraMode !== 'auto') return input.cameraMode;
  if (input.reducedMotion) return 'rear_chase';
  const section = input.section;
  if (!section) return s.view; // never invent a section change
  if (section === 'chorus') return s.chorusCount % 2 === 1 ? 'low_rear' : 'elevated_chase';
  if (section === 'inst') return s.moodKey === 'midnight' || s.moodKey === 'noir' ? 'low_rear' : 'elevated_chase';
  return 'rear_chase';
}

function stepCamera(s: DirectorState, input: DirectorInput, dt: number) {
  if (input.section !== s.sectionSeen) {
    if (input.section === 'chorus') s.chorusCount++;
    s.sectionSeen = input.section;
  }
  const view = resolveCameraView(s, input);
  if (view !== s.view) {
    const c = s.camera, f = s.camFrom;
    f.distance = c.distance; f.height = c.height; f.pitch = c.pitch; f.fov = c.fov;
    s.view = view;
    s.camT = 0;
    s.camDuration = input.reducedMotion ? 2.4 : 1.3;
  }
  if (s.camT < 1) {
    s.camT = Math.min(1, s.camT + dt / s.camDuration);
    const t = smoothstep(0, 1, s.camT), a = s.camFrom, b = CAMERA_RIGS[s.view], c = s.camera;
    c.distance = lerp(a.distance, b.distance, t);
    c.height = lerp(a.height, b.height, t);
    c.pitch = lerp(a.pitch, b.pitch, t);
    c.fov = lerp(a.fov, b.fov, t);
  }
}

function stepSpatial(s: DirectorState, input: DirectorInput, dt: number) {
  const pan = clamp(finite(input.energy?.stereoPan, 0), -1, 1);
  let lateral = 0, spread = 0;
  if (input.isPlaying && !input.reducedMotion) {
    if (input.spatialMode === 'wide') { lateral = pan * 0.25; spread = 1; }
    else if (input.spatialMode === '4d') { lateral = pan * 0.5 + Math.sin(s.time * 0.35) * 0.3; spread = 0.6; }
    else if (input.spatialMode === '8d') { lateral = Math.sin((s.time * Math.PI * 2) / 10); spread = 0.8; }
  }
  s.lateral = damp(s.lateral, lateral, 0.6, dt);
  s.spread = damp(s.spread, spread, 1, dt);
}

function stepBody(s: DirectorState, input: DirectorInput, dt: number) {
  const motion = input.reducedMotion ? 0.25 : 1;
  const moving = clamp(s.speed / BASE_SPEED, 0, 1);
  const road = (Math.sin(s.time * 7.3) * 0.004 + Math.sin(s.time * 3.1) * 0.003) * moving;
  const target = (road - s.bass * 0.012) * motion;
  const acceleration = 90 * (target - s.susY) - 14 * s.susV;
  s.susV += acceleration * dt;
  s.susY = clamp(s.susY + s.susV * dt, -0.03, 0.03);
  s.pitch = damp(s.pitch, clamp((s.targetSpeed - s.speed) * 0.0006, -0.008, 0.008) * motion, 0.3, dt);
  s.roll = damp(s.roll, s.lateral * 0.006 * motion, 0.5, dt);
}

const isTunnel = (k: MajorEventKind) => k === 'underpass' || k === 'tunnel' || k === 'long_tunnel';

export function tunnelStageFor(zStart: number, length: number): TunnelStage {
  const zEnd = zStart - length;
  if (zStart < -8) return 'approach';
  if (zEnd > 14) return 'none';
  if (zEnd >= -8) return 'exit';
  if (zStart < 14) return 'entry';
  return 'inside';
}

function stepEvents(s: DirectorState, input: DirectorInput, dt: number) {
  const ev = s.event;
  const moving = input.isPlaying && s.speed > 1;
  if (moving) {
    for (const k of EVENT_ORDER) s.eventTimers[k] -= dt;
  }
  if (ev.kind === 'none') {
    if (moving) s.eventGap = Math.max(0, s.eventGap - dt);
    if (moving && s.eventGap === 0) {
      for (const k of EVENT_ORDER) {
        if (s.eventTimers[k] > 0) continue;
        ev.kind = k;
        ev.z = EVENT_SPAWN_Z;
        ev.length = EVENT_LENGTH[k];
        ev.age = 0;
        ev.variant = Math.floor(random(s) * 4);
        s.eventTimers[k] = between(s, EVENT_PERIOD[k][0], EVENT_PERIOD[k][1]);
        break;
      }
    }
  } else {
    ev.z += s.speed * dt;
    if (moving) ev.age += dt;
    // age limit is a safety net so an interrupted event can never stick
    if (ev.z - ev.length > 40 || ev.age > 120) {
      ev.kind = 'none';
      s.eventGap = between(s, 6, 12);
    }
  }

  let amount = 0;
  if (isTunnel(ev.kind)) {
    s.tunnelStage = tunnelStageFor(ev.z, ev.length);
    amount = smoothstep(-18, 14, ev.z) * (1 - smoothstep(-30, 8, ev.z - ev.length));
  } else {
    s.tunnelStage = 'none';
  }
  s.tunnelAmount = damp(s.tunnelAmount, amount, 0.3, dt);
}

export function trafficCap(density: TrafficDensity, quality: QualityTier): number {
  const wanted = density === 'sparse' ? 1 : density === 'balanced' ? 2 : 3;
  return Math.min(wanted, quality === 'high' ? 3 : 2);
}

function spawnVehicle(s: DirectorState, lane: number, overtaking: boolean): boolean {
  // overtakers start behind every camera, slower cars start inside the fog
  const z = overtaking ? 34 : -310;
  let relSpeed = overtaking ? -between(s, 4.5, 8) : between(s, 6, 10);
  for (const other of s.traffic) {
    if (!other.active || other.lane !== lane) continue;
    // Share a lane only going the same way, well apart, at the same pace, so they never meet.
    if (other.relSpeed < 0 !== overtaking || Math.abs(other.z - z) < 90) return false;
    relSpeed = other.relSpeed;
  }
  for (const v of s.traffic) {
    if (v.active) continue;
    v.active = true;
    v.type = Math.floor(random(s) * 4);
    v.color = Math.floor(random(s) * 4);
    v.lane = lane;
    v.x = lane * LANE_WIDTH;
    v.z = z;
    v.relSpeed = relSpeed;
    return true;
  }
  return false;
}

function stepTraffic(s: DirectorState, input: DirectorInput, dt: number) {
  const motion = clamp(s.speed / BASE_SPEED, 0, 1.5);
  let active = 0;
  for (const v of s.traffic) {
    if (!v.active) continue;
    v.z += v.relSpeed * motion * dt;
    if ((v.relSpeed < 0 && v.z < -330) || (v.relSpeed > 0 && v.z > 36)) v.active = false;
    else active++;
  }
  if (!input.isPlaying || s.speed <= 1) return;
  s.trafficTimer -= dt;
  const cap = trafficCap(input.trafficDensity, input.quality);
  if (s.trafficTimer > 0 || active >= cap) return;

  const lane = random(s) < 0.5 ? -1 : 1;
  const roll = random(s);
  const spawned = spawnVehicle(s, lane, roll < 0.45);
  if (spawned && roll > 0.82 && active + 1 < cap) spawnVehicle(s, -lane, true);
  const d = input.trafficDensity;
  s.trafficTimer = !spawned ? 3 : d === 'sparse' ? between(s, 35, 50) : d === 'balanced' ? between(s, 24, 38) : between(s, 18, 26);
}
