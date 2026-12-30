/**
 * highwayDirector — pure TypeScript "driving director" for the Midnight Highway scene.
 * No DOM, no three.js. `step(dt, input)` mutates one long-lived state object and
 * allocates nothing.
 */

export type HighwaySectionName = 'intro' | 'verse' | 'chorus' | 'bridge' | 'inst' | 'outro';
export type RecipeMood = 'original' | 'lofi_slowed' | 'nightcore_fast' | 'phonk_bass';

export interface DirectorInput {
  isPlaying: boolean;
  section: HighwaySectionName;
  recipe: RecipeMood;
  playbackRate: number;
  reverbMix: number;
  bassBoost: number;
  reactivity: number;
  subBass: number;
  bass: number;
  mid: number;
  high: number;
  /** Maximum simultaneous same-direction cars for the quality tier. */
  maxTraffic: number;
}

export const TRAFFIC_SLOTS = 6;
export const ONCOMING_SLOTS = 3;
export const LANES = { farLeft: -5.25, left: -1.75, hero: 1.75, right: 5.25 } as const;

export interface TrafficCar {
  active: boolean;
  lane: number;
  /** Metres relative to the hero car; negative is ahead. */
  z: number;
  /** Closing speed as a fraction of our own speed. */
  closing: number;
  tint: number;
}

export interface TunnelState {
  active: boolean;
  /** Entrance position (z). The exit is at startZ - length. */
  startZ: number;
  length: number;
  /** 0 sodium overhead bars · 1 soft-white linear · 2 amber side-wall strips */
  style: number;
  lengthClass: number;
}

export interface DirectorState {
  time: number;
  speedKmh: number;
  distance: number;
  lampGlow: number;
  cityGlow: number;
  eqFill: number;
  bridgeWarmth: number;
  pausedMix: number;
  trafficTarget: number;
  /** sRGB 0..1 triples */
  zenith: Float32Array;
  horizon: Float32Array;
  lamp: Float32Array;
  tailBoost: number;
  bassSwell: number;
  subBass: number;
  bass: number;
  mid: number;
  high: number;
  traffic: TrafficCar[];
  oncoming: TrafficCar[];
  overtake: { active: boolean; lane: number; z: number };
  tunnel: TunnelState;
  /** Seconds (director time) when the next tunnel may be scheduled. */
  nextTunnelEligibleAt: number;
}

export interface HighwayDirector {
  readonly state: DirectorState;
  step(dt: number, input: DirectorInput): DirectorState;
  triggerTunnel(): void;
  triggerOvertake(): void;
}

interface Recipe {
  zenith: number[];
  horizon: number[];
  lamp: number[];
  speed: number;
  swell: number;
  tail: number;
  attack: number;
  release: number;
}

const rgb = (hex: number) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

const RECIPES: Record<RecipeMood, Recipe> = {
  original: { zenith: rgb(0x050816), horizon: rgb(0x1e173b), lamp: rgb(0xffa245), speed: 98, swell: 1, tail: 1, attack: 0.1, release: 0.5 },
  lofi_slowed: { zenith: rgb(0x120d28), horizon: rgb(0x6b3448), lamp: rgb(0xffb86b), speed: 78, swell: 0.75, tail: 0.95, attack: 0.16, release: 0.8 },
  nightcore_fast: { zenith: rgb(0x060a24), horizon: rgb(0x2c1f5e), lamp: rgb(0xffc980), speed: 126, swell: 1.15, tail: 1, attack: 0.07, release: 0.36 },
  phonk_bass: { zenith: rgb(0x040509), horizon: rgb(0x170e22), lamp: rgb(0xff8833), speed: 112, swell: 1.35, tail: 1.3, attack: 0.09, release: 0.45 },
};
/* the warm end of the Lo-Fi horizon (#C46D43) and the bridge dusk target */
const DUSK = rgb(0xc46d43);

/* speed bias, lamp glow, traffic count, city glow, EQ fill */
const SECTIONS: Record<HighwaySectionName, number[]> = {
  intro: [0.85, 0.65, 1.5, 0.7, 0.75],
  verse: [1.0, 0.82, 2.5, 0.85, 0.9],
  chorus: [1.18, 1.05, 4.6, 1.2, 1.12],
  bridge: [0.82, 0.78, 1.5, 0.8, 0.75],
  inst: [1.04, 0.9, 3.0, 0.95, 0.95],
  outro: [0.72, 0.55, 0.6, 0.6, 0.6],
};
const TUNNEL_SECONDS = [6, 13, 20];

export function createHighwayDirector(seed = (Math.random() * 1e9) | 0): HighwayDirector {
  let s = seed | 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (a: number, b: number) => a + (b - a) * rand();
  const damp = (cur: number, to: number, dt: number, tau: number) => cur + (to - cur) * (1 - Math.exp(-dt / tau));
  const clamp01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0);

  const car = (): TrafficCar => ({ active: false, lane: LANES.farLeft, z: 0, closing: 0.25, tint: 0 });
  const state: DirectorState = {
    time: 0,
    speedKmh: 90,
    distance: 0,
    lampGlow: 0.8,
    cityGlow: 0.85,
    eqFill: 0.9,
    bridgeWarmth: 0,
    pausedMix: 0,
    trafficTarget: 3,
    zenith: new Float32Array(RECIPES.original.zenith),
    horizon: new Float32Array(RECIPES.original.horizon),
    lamp: new Float32Array(RECIPES.original.lamp),
    tailBoost: 1,
    bassSwell: 0,
    subBass: 0,
    bass: 0,
    mid: 0,
    high: 0,
    traffic: Array.from({ length: TRAFFIC_SLOTS }, car),
    oncoming: Array.from({ length: ONCOMING_SLOTS }, car),
    overtake: { active: false, lane: LANES.left, z: 60 },
    tunnel: { active: false, startZ: -300, length: 300, style: 0, lengthClass: 1 },
    nextTunnelEligibleAt: between(35, 75),
  };

  /* opening traffic, already on the road */
  const openers: [number, number][] = [[LANES.right, -24], [LANES.farLeft, -52], [LANES.right, -105]];
  openers.forEach(([lane, z], i) => Object.assign(state.traffic[i], { active: true, lane, z, closing: 0.06 + i * 0.03, tint: i }));
  state.oncoming.forEach((c, i) => Object.assign(c, { active: true, lane: i % 2 ? -14.6 : -11, z: -150 - i * 140 }));

  let lastSection: HighwaySectionName = 'intro';
  let waitedSinceEligible = 0;
  let forceTunnel = false;
  let forceOvertake = false;
  let nextOvertakeIn = between(8, 20);
  let spawnDelay = 0;
  let lastStyle = -1;
  let lastLength = -1;

  const laneClear = (lane: number, from: number, to: number, ignore: TrafficCar | null) => {
    for (let i = 0; i < TRAFFIC_SLOTS; i++) {
      const c = state.traffic[i];
      if (c !== ignore && c.active && c.lane === lane && c.z > from && c.z < to) return false;
    }
    const o = state.overtake;
    return !(o.active && o.lane === lane);
  };

  function startTunnel(speedMs: number) {
    let style = Math.floor(rand() * 3);
    let len = Math.floor(rand() * 3);
    if (style === lastStyle && len === lastLength) {
      style = (style + 1 + Math.floor(rand() * 2)) % 3;
    }
    lastStyle = style;
    lastLength = len;
    const t = state.tunnel;
    t.active = true;
    t.startZ = -320;
    t.length = TUNNEL_SECONDS[len] * Math.max(speedMs, 18);
    t.style = style;
    t.lengthClass = len;
    waitedSinceEligible = 0;
  }

  function step(dt: number, input: DirectorInput): DirectorState {
    state.time += dt;
    const playing = input.isPlaying;
    const recipe = RECIPES[input.recipe] ?? RECIPES.original;
    const section = SECTIONS[input.section] ?? SECTIONS.verse;
    state.pausedMix = damp(state.pausedMix, playing ? 0 : 1, dt, 0.8);

    /* ---- audio: soft swells only ---- */
    const react = Math.max(0, Math.min(2, input.reactivity));
    const attack = recipe.attack * (1 + input.reverbMix * 0.4);
    const release = recipe.release * (1 + input.reverbMix * 0.8);
    const sub = playing ? clamp01(input.subBass * react) : 0;
    const bass = playing ? clamp01(input.bass * react) : 0;
    const mid = playing ? clamp01(input.mid * react) : 0;
    const high = playing ? clamp01(input.high * react) : 0;
    state.subBass = damp(state.subBass, sub, dt, sub > state.subBass ? attack : release);
    state.bass = damp(state.bass, bass, dt, bass > state.bass ? attack : release);
    state.mid = damp(state.mid, mid, dt, mid > state.mid ? attack : release);
    state.high = damp(state.high, high, dt, high > state.high ? attack : release);
    state.bassSwell = clamp01(Math.max(state.bass, state.subBass) * recipe.swell * (1 + input.bassBoost * 0.35));

    /* ---- section + recipe crossfades ---- */
    const rate = 1 + (Math.max(0.7, Math.min(1.3, input.playbackRate)) - 1) * 0.5;
    const speedTarget = playing ? recipe.speed * section[0] * rate : 18;
    state.speedKmh = damp(state.speedKmh, speedTarget, dt, 1.8);
    state.lampGlow = damp(state.lampGlow, playing ? section[1] : 0.45, dt, 1.1);
    state.cityGlow = damp(state.cityGlow, playing ? section[3] : 0.55, dt, 1.4);
    state.eqFill = damp(state.eqFill, playing ? section[4] : 0.3, dt, 0.8);
    state.trafficTarget = Math.min(input.maxTraffic, playing ? section[2] : 1);
    state.bridgeWarmth = damp(state.bridgeWarmth, playing && input.section === 'bridge' ? 1 : 0, dt, 1.6);
    state.tailBoost = damp(state.tailBoost, recipe.tail, dt, 0.8);
    const warm = state.bridgeWarmth * 0.45;
    for (let i = 0; i < 3; i++) {
      state.zenith[i] = damp(state.zenith[i], recipe.zenith[i], dt, 0.9);
      const h = recipe.horizon[i] + (DUSK[i] - recipe.horizon[i]) * warm;
      state.horizon[i] = damp(state.horizon[i], h, dt, 0.9);
      state.lamp[i] = damp(state.lamp[i], recipe.lamp[i], dt, 0.9);
    }

    const speedMs = state.speedKmh / 3.6;
    state.distance += speedMs * dt;

    /* ---- traffic we pass ---- */
    let active = 0;
    for (let i = 0; i < TRAFFIC_SLOTS; i++) {
      const c = state.traffic[i];
      if (!c.active) continue;
      c.z += speedMs * c.closing * dt;
      if (c.z > 25) c.active = false;
      else active++;
    }
    spawnDelay -= dt;
    if (spawnDelay <= 0 && active < Math.round(state.trafficTarget)) {
      for (let i = 0; i < Math.min(TRAFFIC_SLOTS, input.maxTraffic); i++) {
        const c = state.traffic[i];
        if (c.active) continue;
        const r = rand();
        /* LANES.left is kept free as the passing lane */
        const lane = r < 0.45 ? LANES.farLeft : LANES.right;
        const z = -between(150, 320);
        if (laneClear(lane, z - 30, z + 30, c)) {
          c.active = true;
          c.lane = lane;
          c.z = z;
          c.closing = between(0.12, 0.3);
          c.tint = Math.floor(rand() * 4);
        }
        break;
      }
      spawnDelay = between(0.8, 2.4);
    }
    /* never drive through a slower car in the same lane */
    for (let i = 0; i < TRAFFIC_SLOTS; i++) {
      const a = state.traffic[i];
      for (let j = 0; a.active && j < TRAFFIC_SLOTS; j++) {
        const b = state.traffic[j];
        if (i !== j && b.active && a.lane === b.lane && b.z >= a.z && b.z - a.z < 14) a.closing = Math.min(a.closing, b.closing);
      }
    }
    for (let i = 0; i < ONCOMING_SLOTS; i++) {
      const c = state.oncoming[i];
      c.z += speedMs * 1.9 * dt;
      if (c.z > 20) {
        c.z = -between(300, 900);
        c.lane = rand() < 0.5 ? -11 : -14.6;
      }
    }

    /* ---- side overtake ---- */
    const o = state.overtake;
    if (playing) nextOvertakeIn -= dt;
    if (!o.active && (forceOvertake || (playing && nextOvertakeIn <= 0))) {
      /* manual triggers use the passing lane so the side mirror shows the approach */
      const lane = forceOvertake || rand() < 0.7 || !laneClear(LANES.right, -400, 30, null) ? LANES.left : LANES.right;
      o.active = true;
      o.lane = lane;
      o.z = 62;
      forceOvertake = false;
      nextOvertakeIn = between(18, 40);
    }
    if (o.active) {
      o.z -= (13 + speedMs * 0.08) * dt;
      /* slower traffic it would catch is left far enough ahead to avoid overlap */
      for (let i = 0; i < TRAFFIC_SLOTS; i++) {
        const c = state.traffic[i];
        if (c.active && c.lane === o.lane && c.z < o.z && o.z - c.z < 12) o.z = c.z + 12;
      }
      if (o.z < -240) o.active = false;
    }

    /* ---- tunnel pass ---- */
    const t = state.tunnel;
    const changed = input.section !== lastSection;
    lastSection = input.section;
    if (t.active) {
      t.startZ += speedMs * dt;
      if (t.startZ - t.length > 30) {
        t.active = false;
        state.nextTunnelEligibleAt = state.time + between(35, 75);
      }
    } else if (forceTunnel) {
      startTunnel(speedMs);
      t.startZ = -140;
      forceTunnel = false;
    } else if (playing && state.time >= state.nextTunnelEligibleAt) {
      waitedSinceEligible += dt;
      const musical = changed && (input.section === 'inst' || input.section === 'bridge' || input.section === 'chorus');
      if (musical || waitedSinceEligible >= 15) startTunnel(speedMs);
    }
    return state;
  }

  return {
    state,
    step,
    triggerTunnel: () => { forceTunnel = true; },
    triggerOvertake: () => { forceOvertake = true; },
  };
}
