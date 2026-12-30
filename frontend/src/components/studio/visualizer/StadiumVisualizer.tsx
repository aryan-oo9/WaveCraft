/**
 * WaveCraft — Visualizer Scene 1: 3D Concert Stadium
 *
 * Vanilla three.js inside one React effect. The WebGL context is created once per
 * mount; every changing prop is read from `propsRef` inside the rAF loop.
 *
 * Dependencies: react, three (>= 0.160, for three/addons). Tailwind only for the
 * default `w-full h-full` sizing class.
 */
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* ------------------------------------------------------------------ */
/* Public contract                                                     */
/* ------------------------------------------------------------------ */

export type SpatialMode = 'off' | 'wide' | '4d' | '8d';
export type SongSection = 'intro' | 'verse' | 'build' | 'chorus' | 'drop' | 'bridge' | 'outro';
export type QualityTier = 'balanced' | 'high';

export interface AudioEnergyFrame {
  subBass: number;
  bass: number;
  mid: number;
  high: number;
  overall: number;
  /** 48–64 log-spaced bins, or a longer linear FFT (log-mapped here). 0..1 */
  bins?: Float32Array | number[];
  beat?: number;
  stereoPan?: number;
}

export interface LyricCue {
  currentLine?: string;
  nextLine?: string;
  progress?: number;
}

export interface StadiumVisualizerProps {
  energyRef: MutableRefObject<AudioEnergyFrame>;
  isPlaying: boolean;
  accentColor: string;
  secondaryColor?: string;
  spatialMode: SpatialMode;
  section?: SongSection;
  quality?: QualityTier;
  coverUrl?: string | null;
  showLyrics?: boolean;
  lyricCue?: LyricCue | null;
  className?: string;
}

/* ------------------------------------------------------------------ */
/* Tuning tables                                                       */
/* ------------------------------------------------------------------ */

const TIER = {
  balanced: { dpr: 1.5, crowd: 1800, cones: 6, dust: 260, bloom: 0.48, radius: 0.35, samples: 0 },
  high: { dpr: 1.5, crowd: 4200, cones: 8, dust: 600, bloom: 0.65, radius: 0.5, samples: 0 },
} as const;

const BARS = 64;
const HALF = BARS / 2;
const HEADS = 8;
const TAU = Math.PI * 2;
const CORE_Y = 4.45;

/** Mood columns: intro/outro, verse, bridge, build, chorus/drop, paused */
const CALM = 0, VERSE = 1, BRIDGE = 2, BUILD = 3, CHORUS = 4, PAUSED = 5, MOODS = 6;
const M = {
  stage: [0.35, 0.65, 0.3, 0.75, 1.0, 0.25],
  beam: [0.2, 0.34, 0.26, 0.42, 0.44, 0.12],
  beamCount: [2, 4, 6, 8, 8, 2],
  crowdActive: [0.2, 0.36, 0.95, 0.62, 0.9, 0.1],
  crowdBright: [0.8, 0.9, 1.15, 1.0, 1.1, 0.6],
  spectrum: [0.55, 0.85, 0.42, 0.95, 1.15, 0.15],
  core: [0.55, 0.8, 0.5, 0.9, 1.1, 0.45],
  camDist: [1.08, 1.0, 0.98, 0.98, 0.96, 1.04],
  camSpeed: [0.06, 0.11, 0.05, 0.09, 0.13, 0.025],
  camAmp: [0.14, 0.22, 0.13, 0.09, 0.12, 0.09],
  dustRise: [0.12, 0.18, 0.1, 0.6, 0.35, 0.07],
  beamSpeed: [0.25, 0.55, 0.3, 0.7, 0.95, 0.12],
};

function moodIndex(section: SongSection | undefined): number {
  switch (section) {
    case 'intro':
    case 'outro': return CALM;
    case 'bridge': return BRIDGE;
    case 'build': return BUILD;
    case 'chorus':
    case 'drop': return CHORUS;
    default: return VERSE;
  }
}

/* ------------------------------------------------------------------ */
/* Shaders                                                             */
/* ------------------------------------------------------------------ */

const BEAM_VERT = /* glsl */ `
  varying float vT; varying vec3 vN; varying vec3 vV;
  void main() {
    vT = 1.0 - uv.y; /* 0 at apex, 1 at mouth; survives geometry merging */
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;
const BEAM_FRAG = /* glsl */ `
  uniform vec3 uColor; uniform float uIntensity;
  varying float vT; varying vec3 vN; varying vec3 vV;
  void main() {
    float facing = abs(dot(normalize(vN), normalize(vV)));
    float a = pow(facing, 2.2) * pow(clamp(1.0 - vT, 0.0, 1.0), 1.25) * smoothstep(0.0, 0.05, vT);
    gl_FragColor = vec4(uColor * (1.0 + 1.2 * pow(1.0 - vT, 6.0)), a * uIntensity);
  }`;

const BAR_VERT = /* glsl */ `
  attribute float aBoost;
  varying float vY; varying float vBoost;
  void main() {
    vY = position.y; vBoost = aBoost;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }`;
const BAR_FRAG = /* glsl */ `
  uniform vec3 uAccent; uniform vec3 uSecondary; uniform float uGain; uniform float uLevel;
  varying float vY; varying float vBoost;
  void main() {
    vec3 c = mix(uAccent * 0.1, uSecondary * uGain * 0.85, pow(vY, 2.5));
    c *= uLevel * (1.0 + vBoost * 1.4);
    c += vec3(vBoost * 0.3);
    gl_FragColor = vec4(c, 1.0);
  }`;

const SPHERE_DISPLACE = /* glsl */ `
  uniform float uTime; uniform float uAmp;
  uniform float uSubBass; uniform float uBass; uniform float uMid; uniform float uHigh; uniform float uPunch;
  uniform float uShock; uniform float uStereoPan; uniform float uWide; uniform float u4D; uniform float u8D;
  uniform float uBridge; uniform float uBuild; uniform float uChorus; uniform float uStage;
  uniform vec3 uBeaconDir;

  vec3 displaceCore(vec3 p, out float outHeight) {
    float r0 = length(p);
    vec3 n = p / max(r0, 0.0001);
    float calm = mix(1.0, 0.36, uBridge);
    float moodDrive = (0.72 + uChorus * 0.55 + uBuild * 0.25 + uStage * 0.18) * calm;

    /* Large low-frequency liquid swells (bass) */
    float swell1 = sin(n.x * 2.8 + uTime * 1.15) * cos(n.y * 3.1 - uTime * 0.95) * sin(n.z * 2.6 + uTime * 0.85);
    float swell2 = sin((n.x * 1.9 - n.y * 2.3 + n.z * 2.0) * 1.9 + uTime * 1.45) * 0.65;
    float bassSwell = (swell1 + swell2) * (0.14 + uBass * 0.18) * moodDrive;

    /* Faster multi-directional travelling ripples (mid) */
    float rip1 = sin((n.x * 5.2 + n.y * 4.4) - uTime * 2.6);
    float rip2 = cos((n.y * 5.6 - n.z * 4.8) + uTime * 2.3);
    float midRipple = (rip1 * rip2) * (0.04 + uMid * 0.09) * moodDrive;

    /* Vertical bottom-to-top traveling shock ring on beat onset (uShock: 0..1) */
    float shockY = -1.25 + uShock * 2.5;
    float shockEnv = (1.0 - smoothstep(0.72, 1.0, uShock)) * step(0.001, uShock);
    float shockWave = exp(-pow((n.y - shockY) * 5.2, 2.0)) * shockEnv * (0.07 + uPunch * 0.13) * calm;

    /* 4D twisted diagonal traveling wave */
    float twist4D = sin((n.x + n.y) * 5.4 - uTime * 2.4 + n.z * 2.2) * cos((n.y - n.z) * 4.8 + uTime * 2.0) * 0.075 * u4D;

    /* 8D local surface crest swell attracted toward uBeaconDir */
    float bAlign = pow(max(dot(n, normalize(uBeaconDir)), 0.0), 3.0);
    float swell8D = bAlign * (0.07 + uBass * 0.07) * u8D;

    /* Sub-bass + punch full-body radial breathing */
    float bodyPulse = (uSubBass * 0.055 + uPunch * 0.045) * calm;
    float disp = bassSwell + midRipple + shockWave + twist4D + swell8D + uAmp * 0.25 * swell1;

    vec3 outP = n * (r0 * (1.0 + bodyPulse + disp));
    /* Wide mode: subtle left/right hemisphere width modulation synced to uStereoPan */
    outP.x *= 1.0 + uWide * (0.08 + 0.055 * uStereoPan * sign(n.x + 0.0001));

    outHeight = clamp(0.42 + (bassSwell + midRipple + twist4D) * 2.1 + shockWave * 2.8 + swell8D * 2.2, 0.0, 1.0);
    return outP;
  }`;
const SPHERE_VERT = SPHERE_DISPLACE + /* glsl */ `
  varying vec3 vNormal; varying vec3 vV; varying vec3 vLocalPos; varying float vHeight;
  void main() {
    float r0 = length(position);
    vec3 n = normalize(position);
    vLocalPos = n;

    vec3 up = abs(n.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t1 = normalize(cross(up, n));
    vec3 t2 = normalize(cross(n, t1));
    float eps = 0.018;

    float h0 = 0.0; float h1 = 0.0; float h2 = 0.0;
    vec3 d0 = displaceCore(n * r0, h0);
    vec3 d1 = displaceCore(normalize(n + t1 * eps) * r0, h1);
    vec3 d2 = displaceCore(normalize(n + t2 * eps) * r0, h2);

    vec3 localN = normalize(cross(d1 - d0, d2 - d0));
    if (dot(localN, n) < 0.0) localN = -localN;

    vec4 mv = modelViewMatrix * vec4(d0, 1.0);
    vNormal = normalize(normalMatrix * localN);
    vV = -mv.xyz;
    vHeight = h0;
    gl_Position = projectionMatrix * mv;
  }`;
const SPHERE_FRAG = /* glsl */ `
  uniform vec3 uAccent; uniform vec3 uSecondary; uniform float uGain; uniform float uTime; uniform float uLevel;
  uniform float uSubBass; uniform float uBass; uniform float uMid; uniform float uHigh; uniform float uPunch;
  uniform float uShock; uniform float uWide; uniform float u4D; uniform float u8D;
  uniform float uBridge; uniform float uChorus;
  uniform vec3 uBeaconDir;
  varying vec3 vNormal; varying vec3 vV; varying vec3 vLocalPos; varying float vHeight;
  void main() {
    vec3 p = normalize(vLocalPos);
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vV);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, 2.35);

    /* Glossy ferrofluid specular relief from sculpted displaced normal */
    vec3 L1 = normalize(vec3(0.45, 0.82, 0.55));
    vec3 L2 = normalize(vec3(-0.6, 0.35, 0.65));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);
    float spec = pow(max(dot(N, H1), 0.0), 42.0) * 0.65 + pow(max(dot(N, H2), 0.0), 28.0) * 0.35;

    /* Deep glossy matte-obsidian (#05060A) base in valleys */
    vec3 obsidian = vec3(0.0196, 0.0235, 0.0392);
    float crest = smoothstep(0.46, 0.90, vHeight);
    vec3 crestCol = mix(uAccent, uSecondary, crest * 0.65 + fresnel * 0.35);

    /* Crisp glowing contour veins */
    float veinLat = abs(sin((p.y + 0.16 * sin(p.x * 3.4 + uTime * 0.85) + 0.12 * cos(p.z * 3.8 - uTime * 0.7)) * 9.0));
    float veinLine = pow(max(0.0, 1.0 - veinLat), 14.0);
    float spiralA = pow(max(0.0, 1.0 - abs(sin((p.x + p.y) * 7.5 - uTime * 2.2 + sin(p.z * 3.0)))), 14.0);
    float spiralB = pow(max(0.0, 1.0 - abs(sin((p.y - p.z) * 7.5 + uTime * 2.0 + cos(p.x * 3.0)))), 14.0);
    float vein4D = (spiralA + spiralB) * 0.75 * u4D;
    float veinChorus = pow(max(0.0, 1.0 - abs(sin(p.x * 7.0 + sin(p.y * 5.0 - uTime * 1.6)))), 14.0) * uChorus * 0.75;
    float veins = veinLine * mix(0.65, 0.45, uBridge) + vein4D + veinChorus;

    /* Traveling bottom-to-top kick shockwave band */
    float shockY = -1.25 + uShock * 2.5;
    float shockEnv = (1.0 - smoothstep(0.75, 1.0, uShock)) * step(0.001, uShock);
    float shockBand = exp(-pow((p.y - shockY) * 18.0, 2.0)) * shockEnv;

    /* 8D directional flare tracking uBeaconDir */
    float beaconRim = pow(max(dot(p, normalize(uBeaconDir)), 0.0), 3.2) * (0.35 + 0.65 * fresnel) * u8D;

    float calmScale = mix(1.0, 0.68, uBridge);
    float energyGlow = (0.55 + uBass * 0.35 + uMid * 0.25 + uPunch * 0.22 + uChorus * 0.25) * calmScale;

    vec3 col = obsidian;
    col += mix(uAccent, uSecondary, 0.35) * spec * (0.28 + uHigh * 0.32 + uGain * 0.14);
    col += crestCol * fresnel * uGain * (0.42 + uSubBass * 0.22 + uPunch * 0.18) * calmScale;
    col += crestCol * crest * uGain * 0.58 * energyGlow;
    col += mix(uAccent, uSecondary, 0.5) * veins * uGain * (0.55 + uMid * 0.35) * uLevel;
    col += mix(uAccent, vec3(1.0), 0.3) * shockBand * uGain * (0.75 + uPunch * 0.5);
    col += mix(uAccent, vec3(1.0), 0.35) * beaconRim * uGain * 0.9;

    /* Safe ACES-friendly compression on glowing highlights only */
    vec3 glowOnly = max(col - obsidian, vec3(0.0));
    glowOnly = glowOnly / (1.0 + glowOnly * 0.38);
    gl_FragColor = vec4(obsidian + glowOnly, 1.0);
  }`;
const SPHERE_PTS_VERT = SPHERE_DISPLACE + /* glsl */ `
  uniform float uScale; uniform vec3 uBeaconDir;
  varying float vSpark;
  void main() {
    float h = 0.0;
    vec3 n = normalize(position);
    vec3 dp = displaceCore(position, h) + n * 0.05;
    vec4 mv = modelViewMatrix * vec4(dp, 1.0);
    vec3 vn = normalize(normalMatrix * n);
    float edge = pow(1.0 - abs(dot(vn, normalize(-mv.xyz))), 1.4);
    float crestMask = smoothstep(0.52, 0.88, h);
    float bGlow = pow(max(dot(n, normalize(uBeaconDir)), 0.0), 2.8) * u8D;
    float sparkle = crestMask * (0.35 + uHigh * 0.95) + uHigh * 0.55 * edge + bGlow * 0.5;
    vSpark = clamp(sparkle, 0.0, 1.35);
    gl_PointSize = (0.032 + 0.048 * crestMask + 0.032 * uHigh * edge) * uScale / -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const SPHERE_PTS_FRAG = /* glsl */ `
  uniform vec3 uAccent; uniform vec3 uSecondary; uniform float uGain; uniform float uLevel; uniform float uHigh;
  varying float vSpark;
  void main() {
    if (vSpark < 0.06) discard;
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.45, 0.04, d) * vSpark;
    vec3 col = mix(uAccent, uSecondary, 0.35 + uHigh * 0.45) * uGain * max(uLevel, 0.45);
    gl_FragColor = vec4(col, a);
  }`;

const CROWD_VERT = /* glsl */ `
  attribute float aSection; attribute float aPhase; attribute float aBase;
  attribute float aWarmth; attribute float aRank; attribute float aZone; attribute float aArc;
  uniform float uTime, uScale, uActive, uBright, uSwayPhase, uSway, uWave, uWavePhase;
  uniform float uBuild, uRipple, uChorus, uKick;
  uniform vec3 uAccent;
  varying vec3 vCore; varying vec3 vHalo;
  void main() {
    vec3 p = position;
    float on = smoothstep(uActive + 0.04, uActive - 0.04, aRank);
    p.x += sin(uSwayPhase + aPhase * 0.25 + aSection * 0.6) * 0.17 * uSway;
    p.y += abs(cos(uSwayPhase + aPhase * 0.25)) * 0.05 * uSway;

    /* six-section stadium wave (bridge) */
    float wave = pow(0.5 + 0.5 * cos(aArc * 6.2831853 - uWavePhase), 4.0);
    p.y += uWave * (0.22 + wave * 0.55) * on;

    /* ascending section ripple (build) */
    float ripple = pow(0.5 + 0.5 * cos(uRipple - aSection * 1.0472), 5.0);

    /* beat bounce (chorus) */
    p.y += uChorus * uKick * (0.18 + 0.16 * fract(aPhase * 3.17));

    float twinkle = 0.82 + 0.18 * sin(uTime * (1.1 + fract(aPhase * 1.7) * 2.0) + aPhase * 7.0);
    float level = aBase * twinkle * uBright;
    level *= 1.0 + uWave * wave * 0.9 + uBuild * (ripple * 1.1 - 0.25) + uChorus * uKick * 0.35;
    if (aZone > 1.5) level *= 1.0 + uChorus * 0.25;
    level *= mix(0.06, 1.0, on);

    vec3 warm = vec3(1.0, 0.921, 0.791);   /* #FFF6E5 linear */
    vec3 cool = vec3(0.807, 0.880, 1.0);   /* #E8F1FF linear */
    vec3 c = mix(warm, cool, aWarmth);
    c = mix(c, vec3(1.0, 0.76, 0.46), uWave * 0.35 * (1.0 - aWarmth));
    vCore = c * level * 1.65;
    float rim = uChorus * (aZone < 1.5 ? 0.85 : 0.0);
    vHalo = mix(c, uAccent * 2.2, rim) * level;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float fog = exp(-pow(max(-mv.z - 24.0, 0.0) * 0.026, 2.0));
    vCore *= fog; vHalo *= fog;
    gl_PointSize = clamp((0.27 + 0.05 * fract(aPhase * 5.3)) * uScale / -mv.z, 2.0, 64.0);
    gl_Position = projectionMatrix * mv;
  }`;
const CROWD_FRAG = /* glsl */ `
  varying vec3 vCore; varying vec3 vHalo;
  void main() {
    vec2 q = (gl_PointCoord - 0.5) * 2.0;
    float d = dot(q, q);
    if (d > 1.0) discard;
    vec3 c = vCore * exp(-d * 24.0) + vHalo * exp(-d * 4.5) * 0.2 * (1.0 - d);
    gl_FragColor = vec4(c, 1.0);
  }`;

const DUST_VERT = /* glsl */ `
  attribute float aSeed;
  uniform float uTime, uRise, uScale;
  varying float vA;
  void main() {
    vec3 p = position;
    p.y = mod(p.y + uRise * (0.6 + aSeed * 0.8), 11.0);
    p.x += sin(uTime * 0.17 + aSeed * 40.0) * 0.6;
    p.z += cos(uTime * 0.13 + aSeed * 23.0) * 0.6;
    float haze = step(0.94, aSeed);
    vA = smoothstep(0.0, 1.5, p.y) * smoothstep(11.0, 7.0, p.y)
       * exp(-dot(p.xz, p.xz) / 140.0) * mix(0.55, 0.035, haze);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = min(mix(0.05 + aSeed * 0.05, 3.2, haze) * uScale / -mv.z, 220.0);
    gl_Position = projectionMatrix * mv;
  }`;
const DUST_FRAG = /* glsl */ `
  uniform vec3 uAccent;
  varying float vA;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = max(0.0, 1.0 - d);
    gl_FragColor = vec4(mix(uAccent, vec3(1.0), 0.25), a * a * vA);
  }`;

const TRAIL_VERT = /* glsl */ `
  attribute float aLag;
  uniform float uTheta, uScale, uTime;
  varying float vA; varying float vHead;
  void main() {
    float th = uTheta - aLag * 1.5;
    vec3 p = vec3(sin(th) * 7.2, 2.3 + sin(th * 2.0) * 0.7, cos(th) * 6.0);
    vA = pow(1.0 - aLag, 1.8);
    vHead = step(aLag, 0.001);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = mix(0.08 + 0.34 * vA, 1.25, vHead) * uScale / -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const TRAIL_FRAG = /* glsl */ `
  uniform vec3 uAccent; uniform float uGain, uWeight;
  varying float vA; varying float vHead;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float a = pow(1.0 - d, 2.0);
    vec3 c = uAccent * uGain * 1.3 + vec3(vHead * exp(-d * d * 18.0) * 1.6);
    gl_FragColor = vec4(c, a * vA * uWeight);
  }`;

const UV_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const SHOCK_FRAG = /* glsl */ `
  uniform vec3 uAccent; uniform float uGain, uRadius, uAlpha;
  varying vec2 vUv;
  void main() {
    float r = length(vUv - 0.5) * 40.0;
    float d = r - uRadius;
    float ring = exp(-d * d * 6.0) + (d < 0.0 ? exp(d * 1.6) * 0.18 : 0.0);
    gl_FragColor = vec4(uAccent * uGain, ring * uAlpha);
  }`;
const POOL_VERT = /* glsl */ `
  varying vec2 vUv; varying vec3 vC;
  void main() {
    vUv = uv; vC = instanceColor;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }`;
const POOL_FRAG = /* glsl */ `
  varying vec2 vUv; varying vec3 vC;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float a = max(0.0, 1.0 - d);
    gl_FragColor = vec4(vC * a * a, 1.0);
  }`;
const SCREEN_FRAG = /* glsl */ `
  uniform vec3 uAccent; uniform float uTime, uBass, uLevel;
  varying vec2 vUv;
  void main() {
    float y = vUv.y - 0.5;
    float c = 0.03;
    for (int i = 0; i < 3; i++) {
      float f = float(i);
      float w = sin(vUv.x * (7.0 + f * 3.0) + uTime * (0.7 + f * 0.3)) * (0.1 + uBass * 0.16) * sin(vUv.x * 3.14159);
      c += 0.007 / (abs(y - w) + 0.012) * 0.45;
    }
    float edge = smoothstep(0.0, 0.04, vUv.x) * smoothstep(1.0, 0.96, vUv.x) * smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
    float scan = 0.85 + 0.15 * sin(vUv.y * 160.0);
    gl_FragColor = vec4(uAccent * c * edge * scan * uLevel, 1.0);
  }`;

/* ------------------------------------------------------------------ */
/* Init-time helpers (never called per frame)                          */
/* ------------------------------------------------------------------ */

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  if (g) draw(g, size);
  return new THREE.CanvasTexture(c);
}

function merge(parts: THREE.BufferGeometry[]) {
  const out = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return out;
}

function strut(a: THREE.Vector3, b: THREE.Vector3, w: number) {
  const dir = b.clone().sub(a);
  const g = new THREE.BoxGeometry(w, w, dir.length());
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
  g.applyQuaternion(q);
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

/** Azimuth convention everywhere: x = r·sin(φ), z = r·cos(φ); φ = 0 faces the camera. */
const polar = (r: number, phi: number, y: number) => new THREE.Vector3(r * Math.sin(phi), y, r * Math.cos(phi));

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

function createStadium(container: HTMLDivElement, propsRef: MutableRefObject<StadiumVisualizerProps>) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.info.autoReset = false;
  const canvas = renderer.domElement;
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#06070A');
  scene.fog = new THREE.FogExp2('#06070A', 0.016);
  const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.5, 120);
  const rand = mulberry32(1337);

  /* ---------------- shared uniforms ---------------- */
  const U = {
    uAccent: { value: new THREE.Color(propsRef.current.accentColor) },
    uSecondary: { value: new THREE.Color(propsRef.current.accentColor) },
    uGain: { value: 2 },
    uTime: { value: 0 },
    uScale: { value: 900 },
  };

  const additive = (params: THREE.ShaderMaterialParameters) =>
    new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...params });
  const basicAdd = (opacity = 1) =>
    new THREE.MeshBasicMaterial({ transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });

  /* ---------------- floor + platform ---------------- */
  const roughTex = canvasTexture(256, (g, s) => {
    const img = g.createImageData(s, s);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 95 + rand() * 90;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    for (let i = 0; i < 70; i++) {
      g.fillStyle = `rgba(40,40,40,${0.08 + rand() * 0.14})`;
      g.beginPath();
      g.ellipse(rand() * s, rand() * s, 6 + rand() * 26, 3 + rand() * 12, rand() * 3, 0, TAU);
      g.fill();
    }
  });
  roughTex.wrapS = roughTex.wrapT = THREE.RepeatWrapping;
  roughTex.repeat.set(7, 7);
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(30, 72),
    new THREE.MeshStandardMaterial({ color: '#0a0c11', roughness: 0.75, metalness: 0.6, roughnessMap: roughTex }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const platform = new THREE.Mesh(
    new THREE.CylinderGeometry(3.9, 4.15, 0.3, 72),
    new THREE.MeshStandardMaterial({ color: '#0b0d13', roughness: 0.35, metalness: 0.7 }),
  );
  platform.position.y = 0.15;
  scene.add(platform);

  const floorRings = new THREE.Mesh(
    merge([
      new THREE.RingGeometry(3.86, 3.95, 128).translate(0, 0, 0.305),
      new THREE.RingGeometry(4.55, 4.59, 128).translate(0, 0, 0.012),
      new THREE.RingGeometry(6.1, 6.16, 128).translate(0, 0, 0.012),
      new THREE.RingGeometry(8.4, 8.43, 128).translate(0, 0, 0.012),
    ]),
    basicAdd(),
  );
  floorRings.rotation.x = -Math.PI / 2;
  scene.add(floorRings);

  /* ---------------- cover disc ---------------- */
  const vinylTex = canvasTexture(512, (g, s) => {
    const c = s / 2;
    g.fillStyle = '#0a0b10';
    g.fillRect(0, 0, s, s);
    for (let r = 70; r < c; r += 5) {
      g.strokeStyle = `rgba(160,175,200,${r % 25 === 0 ? 0.2 : 0.07})`;
      g.beginPath();
      g.arc(c, c, r, 0, TAU);
      g.stroke();
    }
    g.fillStyle = '#171a23';
    g.beginPath();
    g.arc(c, c, 66, 0, TAU);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(c - 3, c - 44, 6, 22);
  });
  vinylTex.colorSpace = THREE.SRGBColorSpace;
  const discMat = new THREE.MeshBasicMaterial({ map: vinylTex, color: new THREE.Color(0.8, 0.8, 0.8), fog: false });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(2.85, 72), discMat);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.315;
  scene.add(disc);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(2.92, 0.055, 8, 128), new THREE.MeshBasicMaterial());
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 0.33;
  scene.add(rim);

  /* ---------------- hero core ---------------- */
  const sphereU = {
    ...U,
    uAmp: { value: 0.05 },
    uLevel: { value: 1 },
    uSubBass: { value: 0 },
    uBass: { value: 0 },
    uMid: { value: 0 },
    uHigh: { value: 0 },
    uPunch: { value: 0 },
    uShock: { value: 1 },
    uStereoPan: { value: 0 },
    uWide: { value: 0 },
    u4D: { value: 0 },
    u8D: { value: 0 },
    uBridge: { value: 0 },
    uBuild: { value: 0 },
    uChorus: { value: 0 },
    uStage: { value: 0 },
    uBeaconDir: { value: new THREE.Vector3(0, 0, 1) },
  };
  const sphere = new THREE.Mesh(
    new THREE.IcosahedronGeometry(2.4, 24),
    new THREE.ShaderMaterial({
      uniforms: sphereU,
      vertexShader: SPHERE_VERT,
      fragmentShader: SPHERE_FRAG,
      transparent: false,
      depthWrite: true,
      blending: THREE.NormalBlending,
    }),
  );
  sphere.position.y = CORE_Y;
  scene.add(sphere);

  const nPts = 2200;
  const sp = new Float32Array(nPts * 3);
  for (let i = 0; i < nPts; i++) {
    const y = 1 - (2 * (i + 0.5)) / nPts;
    const r = Math.sqrt(1 - y * y);
    const a = i * 2.399963;
    sp[i * 3] = Math.cos(a) * r * 2.44;
    sp[i * 3 + 1] = y * 2.44;
    sp[i * 3 + 2] = Math.sin(a) * r * 2.44;
  }
  const spGeo = new THREE.BufferGeometry();
  spGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  const spherePts = new THREE.Points(
    spGeo,
    additive({ uniforms: sphereU, vertexShader: SPHERE_PTS_VERT, fragmentShader: SPHERE_PTS_FRAG }),
  );
  spherePts.position.y = CORE_Y;
  scene.add(spherePts);

  const glowTex = canvasTexture(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,0.75)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.22)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, s, s);
  });
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  halo.position.y = CORE_Y;
  halo.scale.setScalar(9.5);
  scene.add(halo);

  /* A beam cone: apex at origin, opening along +Z so Object3D.lookAt() aims it. */
  const coneGeo = new THREE.ConeGeometry(1, 1, 36, 1, true);
  coneGeo.translate(0, -0.5, 0);
  coneGeo.rotateX(-Math.PI / 2);
  const makeBeamMat = () =>
    additive({
      uniforms: { uColor: { value: new THREE.Color() }, uIntensity: { value: 0 } },
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });

  const columnMat = makeBeamMat();
  const column = new THREE.Mesh(coneGeo, columnMat);
  column.position.y = 0.33;
  column.rotation.x = -Math.PI / 2;
  column.scale.set(0.9, 0.9, 3.4);
  scene.add(column);

  /* ---------------- spectrum ---------------- */
  const barBoost = new THREE.InstancedBufferAttribute(new Float32Array(BARS), 1).setUsage(THREE.DynamicDrawUsage);
  const barGeo = new THREE.BoxGeometry(0.24, 1, 0.16).translate(0, 0.5, 0);
  barGeo.setAttribute('aBoost', barBoost);
  const barU = { ...U, uLevel: { value: 1 } };
  const bars = new THREE.InstancedMesh(
    barGeo,
    new THREE.ShaderMaterial({ uniforms: barU, vertexShader: BAR_VERT, fragmentShader: BAR_FRAG }),
    BARS,
  );
  const peakMat = new THREE.MeshBasicMaterial();
  const peaks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.24, 0.05, 0.16), peakMat, BARS);
  for (const m of [bars, peaks]) {
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    scene.add(m);
  }

  /* ---------------- 8D beacon ---------------- */
  const TRAIL = 44;
  const trailGeo = new THREE.BufferGeometry();
  const lag = new Float32Array(TRAIL);
  for (let i = 0; i < TRAIL; i++) lag[i] = i / TRAIL;
  trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 3), 3));
  trailGeo.setAttribute('aLag', new THREE.BufferAttribute(lag, 1));
  const trailU = { ...U, uTheta: { value: 0 }, uWeight: { value: 0 } };
  const beacon = new THREE.Points(trailGeo, additive({ uniforms: trailU, vertexShader: TRAIL_VERT, fragmentShader: TRAIL_FRAG }));
  beacon.frustumCulled = false;
  scene.add(beacon);

  /* ---------------- shockwave + light pools ---------------- */
  const shockU = { ...U, uRadius: { value: 4 }, uAlpha: { value: 0 } };
  const shock = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    additive({ uniforms: shockU, vertexShader: UV_VERT, fragmentShader: SHOCK_FRAG }),
  );
  shock.rotation.x = -Math.PI / 2;
  shock.position.y = 0.035;
  scene.add(shock);

  /* HEADS beam pools + 1 soft "reflection" pool under the core */
  const pools = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    additive({ vertexShader: POOL_VERT, fragmentShader: POOL_FRAG }),
    HEADS + 1,
  );
  pools.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i <= HEADS; i++) pools.setColorAt(i, new THREE.Color(0, 0, 0));
  pools.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  pools.frustumCulled = false;
  scene.add(pools);

  /* ---------------- stadium tiers + LED strips ---------------- */
  const ARC_START = Math.PI / 3;
  const ARC_LEN = (Math.PI * 4) / 3;
  const tiers = [
    { r: 12.6, y: 0.7, rows: 5, dr: 0.78, dh: 0.42 },
    { r: 17.2, y: 3.9, rows: 5, dr: 0.78, dh: 0.48 },
    { r: 21.8, y: 7.3, rows: 5, dr: 0.82, dh: 0.55 },
  ];
  const tierParts: THREE.BufferGeometry[] = [];
  const ledParts: THREE.BufferGeometry[] = [];
  for (const t of tiers) {
    const profile = [new THREE.Vector2(t.r, t.y - 0.9)];
    for (let i = 0; i < t.rows; i++) {
      profile.push(new THREE.Vector2(t.r + i * t.dr, t.y + i * t.dh), new THREE.Vector2(t.r + (i + 1) * t.dr, t.y + i * t.dh));
    }
    tierParts.push(new THREE.LatheGeometry(profile, 56, ARC_START, ARC_LEN));
    ledParts.push(
      new THREE.LatheGeometry(
        [new THREE.Vector2(t.r - 0.03, t.y - 0.22), new THREE.Vector2(t.r - 0.03, t.y - 0.14)],
        96, ARC_START, ARC_LEN,
      ),
    );
  }
  scene.add(new THREE.Mesh(
    merge(tierParts),
    new THREE.MeshStandardMaterial({ color: '#0C0E14', roughness: 0.8, metalness: 0.25, flatShading: true, side: THREE.DoubleSide }),
  ));
  const ledMat = basicAdd();
  ledMat.side = THREE.DoubleSide;
  ledMat.forceSinglePass = true;
  scene.add(new THREE.Mesh(merge(ledParts), ledMat));

  /* ---------------- arena screens ---------------- */
  const screenParts = [-1, 1].map((s) => {
    const phi = Math.PI + s * 0.74;
    const pos = polar(21, phi, 11.9);
    return new THREE.PlaneGeometry(7, 2.8).rotateY(phi + Math.PI).translate(pos.x, pos.y, pos.z);
  });
  const screenU = { ...U, uBass: { value: 0 }, uLevel: { value: 0.7 } };
  scene.add(new THREE.Mesh(merge(screenParts), additive({ uniforms: screenU, vertexShader: UV_VERT, fragmentShader: SCREEN_FRAG })));

  /* ---------------- roof truss + moving heads ---------------- */
  const trussParts: THREE.BufferGeometry[] = [];
  const SEG = 30;
  for (let i = 0; i < SEG; i++) {
    const a = Math.PI - 2.05 + (4.1 * i) / SEG;
    const b = Math.PI - 2.05 + (4.1 * (i + 1)) / SEG;
    trussParts.push(
      strut(polar(10.5, a, 11.05), polar(10.5, b, 11.05), 0.09),
      strut(polar(10.5, a, 11.6), polar(10.5, b, 11.6), 0.09),
      strut(polar(10.5, a, 11.05), polar(10.5, b, 11.6), 0.045),
      strut(polar(10.5, b, 11.05), polar(10.5, b, 11.6), 0.045),
    );
  }
  trussParts.push(new THREE.TorusGeometry(5.2, 0.09, 6, 72).rotateX(Math.PI / 2).translate(0, 11.4, -4));
  scene.add(new THREE.Mesh(merge(trussParts), new THREE.MeshStandardMaterial({ color: '#1b1f29', roughness: 0.5, metalness: 0.85 })));

  /* Heads ordered in mirrored pairs so the first 6 stay symmetric on Balanced. */
  const PAIR_OFFSETS = [0.32, 1.3, 0.82, 1.78];
  const headPos: THREE.Vector3[] = [];
  const headSide = new Float32Array(HEADS);
  const headPair = new Float32Array(HEADS);
  for (let i = 0; i < HEADS; i++) {
    const side = i % 2 === 0 ? -1 : 1; /* -1 = left (-x) */
    const pair = i >> 1;
    headSide[i] = side;
    headPair[i] = pair;
    headPos.push(polar(10.5, Math.PI - side * PAIR_OFFSETS[pair], 10.7));
  }
  const heads = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.22, 0.34, 0.62, 12).rotateX(Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: '#232834', roughness: 0.4, metalness: 0.8 }),
    HEADS,
  );
  const lenses = new THREE.InstancedMesh(
    new THREE.CircleGeometry(0.21, 16).translate(0, 0, 0.32),
    new THREE.MeshBasicMaterial({ fog: false }),
    HEADS,
  );
  for (let i = 0; i < HEADS; i++) lenses.setColorAt(i, new THREE.Color(0, 0, 0));
  lenses.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  const cones: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  for (let i = 0; i < HEADS; i++) {
    const cone = new THREE.Mesh(coneGeo, makeBeamMat());
    cone.position.copy(headPos[i]);
    cone.frustumCulled = false;
    scene.add(cone);
    cones.push(cone);
  }
  heads.frustumCulled = lenses.frustumCulled = false;
  scene.add(heads, lenses);

  /* ---------------- floor uplights ---------------- */
  const UP_OFFSETS = [0.75, 1.3, 2.2] as const;
  const upCones: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  const upPos: THREE.Vector3[] = [];
  const upSide: number[] = [];
  const upPair: number[] = [];
  const padParts: THREE.BufferGeometry[] = [];
  UP_OFFSETS.forEach((off, pair) => {
    for (const s of [-1, 1]) {
      const pos = polar(7.4, off * s, 0.08);
      const cone = new THREE.Mesh(coneGeo, makeBeamMat());
      cone.position.copy(pos);
      cone.scale.set(0.65, 0.65, 10);
      cone.frustumCulled = false;
      scene.add(cone);
      upCones.push(cone);
      upPos.push(pos);
      upSide.push(s);
      upPair.push(pair);
      padParts.push(new THREE.CylinderGeometry(0.32, 0.4, 0.1, 20).translate(pos.x, 0.05, pos.z));
    }
  });
  const padMat = new THREE.MeshBasicMaterial();
  scene.add(new THREE.Mesh(merge(padParts), padMat));

  /* ---------------- crowd phone lights (GPU animated) ---------------- */
  const maxCrowd = TIER.high.crowd;
  const cPos = new Float32Array(maxCrowd * 3);
  const cSection = new Float32Array(maxCrowd);
  const cArc = new Float32Array(maxCrowd);
  const cPhase = new Float32Array(maxCrowd);
  const cBase = new Float32Array(maxCrowd);
  const cWarm = new Float32Array(maxCrowd);
  const cRank = new Float32Array(maxCrowd);
  const cZone = new Float32Array(maxCrowd);
  /* Random order, so drawing only the first N still covers every section. */
  for (let i = 0; i < maxCrowd; i++) {
    const pick = rand();
    let x: number, y: number, z: number, arc: number, zone: number;
    if (pick < 0.13) {
      /* floor audience, leaving the front-centre sightline open */
      let phi: number;
      do phi = rand() * TAU; while (Math.cos(phi) > 0.9);
      const r = 9.3 + rand() * 2.6;
      x = r * Math.sin(phi); z = r * Math.cos(phi); y = 0.9 + rand() * 0.55;
      arc = Math.min(0.999, Math.max(0, (phi - ARC_START) / ARC_LEN));
      zone = 0;
    } else {
      const ti = pick < 0.4 ? 0 : pick < 0.69 ? 1 : 2;
      const t = tiers[ti];
      const row = Math.floor(rand() * t.rows);
      arc = rand();
      const phi = ARC_START + arc * ARC_LEN;
      const r = t.r + (row + 0.25 + rand() * 0.55) * t.dr;
      x = r * Math.sin(phi); z = r * Math.cos(phi); y = t.y + row * t.dh + 0.32 + rand() * 0.14;
      zone = ti + 1;
    }
    cPos[i * 3] = x; cPos[i * 3 + 1] = y; cPos[i * 3 + 2] = z;
    cArc[i] = arc;
    cSection[i] = Math.min(5, Math.floor(arc * 6));
    cPhase[i] = rand() * TAU;
    cBase[i] = 0.5 + rand() * 0.5;
    cWarm[i] = rand();
    cRank[i] = rand();
    cZone[i] = zone;
  }
  const crowdGeo = new THREE.BufferGeometry();
  crowdGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3));
  crowdGeo.setAttribute('aSection', new THREE.BufferAttribute(cSection, 1));
  crowdGeo.setAttribute('aArc', new THREE.BufferAttribute(cArc, 1));
  crowdGeo.setAttribute('aPhase', new THREE.BufferAttribute(cPhase, 1));
  crowdGeo.setAttribute('aBase', new THREE.BufferAttribute(cBase, 1));
  crowdGeo.setAttribute('aWarmth', new THREE.BufferAttribute(cWarm, 1));
  crowdGeo.setAttribute('aRank', new THREE.BufferAttribute(cRank, 1));
  crowdGeo.setAttribute('aZone', new THREE.BufferAttribute(cZone, 1));
  const crowdU = {
    ...U,
    uActive: { value: 0.1 }, uBright: { value: 0.6 }, uSwayPhase: { value: 0 }, uSway: { value: 0.5 },
    uWave: { value: 0 }, uWavePhase: { value: 0 }, uBuild: { value: 0 }, uRipple: { value: 0 },
    uChorus: { value: 0 }, uKick: { value: 0 },
  };
  const crowd = new THREE.Points(crowdGeo, additive({ uniforms: crowdU, vertexShader: CROWD_VERT, fragmentShader: CROWD_FRAG }));
  crowd.frustumCulled = false;
  scene.add(crowd);

  /* foreground silhouettes for depth */
  const personGeo = merge([
    new THREE.CapsuleGeometry(0.27, 0.55, 3, 8).translate(0, 0.55, 0),
    new THREE.SphereGeometry(0.19, 10, 8).translate(0, 1.33, 0),
  ]);
  const PEOPLE = 90;
  const people = new THREE.InstancedMesh(personGeo, new THREE.MeshBasicMaterial({ color: '#030406' }), PEOPLE);
  const tmp = new THREE.Object3D();
  for (let i = 0; i < PEOPLE; i++) {
    const phi = (i % 2 ? 1 : -1) * (0.3 + rand() * 0.95);
    tmp.position.copy(polar(10 + rand() * 2.8, phi, -0.15 + rand() * 0.25));
    tmp.scale.setScalar(0.8 + rand() * 0.35);
    tmp.updateMatrix();
    people.setMatrixAt(i, tmp.matrix);
  }
  scene.add(people);

  /* ---------------- dust + haze ---------------- */
  const maxDust = TIER.high.dust;
  const dPos = new Float32Array(maxDust * 3);
  const dSeed = new Float32Array(maxDust);
  for (let i = 0; i < maxDust; i++) {
    const a = rand() * TAU;
    const r = Math.sqrt(rand()) * 13;
    dPos[i * 3] = Math.cos(a) * r;
    dPos[i * 3 + 1] = rand() * 11;
    dPos[i * 3 + 2] = Math.sin(a) * r * 0.8;
    dSeed[i] = rand();
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(dSeed, 1));
  const dustU = { ...U, uRise: { value: 0 } };
  const dust = new THREE.Points(dustGeo, additive({ uniforms: dustU, vertexShader: DUST_VERT, fragmentShader: DUST_FRAG }));
  dust.frustumCulled = false;
  scene.add(dust);

  /* ---------------- real lights (no shadow maps) ---------------- */
  scene.add(new THREE.HemisphereLight('#28324a', '#050508', 1.1));
  const coreLight = new THREE.PointLight('#ffffff', 60, 40, 1.8);
  coreLight.position.set(0, CORE_Y, 0);
  const leftLight = new THREE.PointLight('#ffffff', 60, 30, 1.8);
  leftLight.position.set(-11, 6, -6);
  const rightLight = new THREE.PointLight('#ffffff', 60, 30, 1.8);
  rightLight.position.set(11, 6, -6);
  scene.add(coreLight, leftLight, rightLight);

  /* ---------------- post ---------------- */
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.48, 0.35, 0.94);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  /* ---------------- pre-allocated frame state ---------------- */
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const accentTarget = new THREE.Color();
  const secondaryTarget = new THREE.Color();
  const target = new THREE.Vector3();
  const beaconPos = new THREE.Vector3();
  const lookAt = new THREE.Vector3(0, 3.0, 0);
  const hsl = { h: 0, s: 0, l: 0 };
  const mood = new Float32Array(MOODS);
  mood[PAUSED] = 1;
  const binTarget = new Float32Array(HALF);
  const level = new Float32Array(BARS);
  const peak = new Float32Array(BARS);
  const peakHold = new Float32Array(BARS);
  const peakVel = new Float32Array(BARS);

  let subBass = 0, bass = 0, mid = 0, high = 0, pan = 0;
  let slowSub = 0, prevBeat = 0, lastFlash = -10, flash = 0, shockAge = 10;
  let wOff = 1, wWide = 0, w4d = 0, w8d = 0;
  let time = 0, camPhase = 0, beamPhase = 0, swayPhase = 0, wavePhase = 0, ripplePhase = 0, dustRise = 0;
  let orbit = 0, discSpin = 0, buildProgress = 0, prevPan = 0, panRange = 0;
  let baseFov = 46, width = 0, height = 0, needsResize = true;
  let quality: QualityTier | null = null;
  let accentKey = '', secondaryKey: string | undefined, firstColor = true;

  const damp = (cur: number, to: number, dt: number, tau: number) => cur + (to - cur) * (1 - Math.exp(-dt / tau));
  /** Fast attack, slow release. */
  const follow = (cur: number, to: number, dt: number, attack: number, release: number) =>
    damp(cur, to, dt, to > cur ? attack : release);
  const clamp01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0); /* also maps NaN to 0 */
  const blend = (row: number[]) => {
    let s = 0;
    for (let i = 0; i < MOODS; i++) s += row[i] * mood[i];
    return s;
  };

  /* ---------------- cover art ---------------- */
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin('anonymous');
  let coverKey: string | null | undefined;
  let coverTex: THREE.Texture | null = null;
  let coverToken = 0;
  let disposed = false;

  function setCover(url: string | null | undefined) {
    coverKey = url;
    const token = ++coverToken;
    const useFallback = () => {
      discMat.map = vinylTex;
      coverTex?.dispose();
      coverTex = null;
    };
    if (!url) return useFallback();
    loader.load(
      url,
      (tex) => {
        if (disposed || token !== coverToken) return tex.dispose();
        tex.colorSpace = THREE.SRGBColorSpace;
        const img = tex.image as HTMLImageElement;
        const aspect = img.width / img.height || 1; /* centre-crop to square */
        tex.repeat.set(Math.min(1, 1 / aspect), Math.min(1, aspect));
        tex.offset.set((1 - tex.repeat.x) / 2, (1 - tex.repeat.y) / 2);
        coverTex?.dispose();
        coverTex = tex;
        discMat.map = tex;
      },
      undefined,
      () => { if (!disposed && token === coverToken) useFallback(); },
    );
  }

  /* ---------------- quality + resize ---------------- */
  function applyQuality(q: QualityTier) {
    quality = q;
    const t = TIER[q];
    crowdGeo.setDrawRange(0, t.crowd);
    dustGeo.setDrawRange(0, t.dust);
    for (let i = 0; i < HEADS; i++) cones[i].visible = i < t.cones;
    heads.count = lenses.count = t.cones;
    bloom.strength = t.bloom;
    bloom.radius = t.radius;
    for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
      if (rt.samples !== t.samples) {
        rt.samples = t.samples;
        rt.dispose(); /* re-allocated on next render */
      }
    }
    needsResize = true;
  }

  function applyResize() {
    needsResize = false;
    width = container.clientWidth;
    height = container.clientHeight;
    if (!width || !height) return;
    const pr = Math.min(window.devicePixelRatio || 1, TIER[quality ?? 'balanced'].dpr);
    renderer.setPixelRatio(pr);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(pr);
    composer.setSize(width, height);
    const aspect = width / height;
    camera.aspect = aspect;
    /* hold the horizontal framing on narrow / portrait panels */
    baseFov = aspect >= 1.6 ? 46 : Math.min(78, THREE.MathUtils.radToDeg(2 * Math.atan((Math.tan(THREE.MathUtils.degToRad(23)) * 1.6) / aspect)));
    camera.fov = baseFov;
    camera.updateProjectionMatrix();
    U.uScale.value = (height * pr) / (2 * Math.tan(THREE.MathUtils.degToRad(baseFov) / 2));
  }

  /* ---------------- per-frame update (no allocations) ---------------- */
  function update(dt: number) {
    const props = propsRef.current;
    const q = props.quality ?? 'balanced';
    if (q !== quality) applyQuality(q);
    if (props.coverUrl !== coverKey) setCover(props.coverUrl);
    if (needsResize) applyResize();

    time += dt;
    const playing = props.isPlaying;
    const e = props.energyRef.current;

    /* ----- colour ----- */
    if (props.accentColor !== accentKey || props.secondaryColor !== secondaryKey) {
      accentKey = props.accentColor;
      secondaryKey = props.secondaryColor;
      accentTarget.set(accentKey);
      if (secondaryKey) secondaryTarget.set(secondaryKey);
      else {
        accentTarget.getHSL(hsl);
        secondaryTarget.setHSL((hsl.h + 0.035) % 1, hsl.s, Math.min(0.72, hsl.l + 0.08));
      }
    }
    const colorA = firstColor ? 1 : 1 - Math.exp(-dt / 0.35);
    firstColor = false;
    const accent = U.uAccent.value.lerp(accentTarget, colorA);
    U.uSecondary.value.lerp(secondaryTarget, colorA);
    /* darker hues (violet, crimson) need more gain to reach the bloom threshold */
    const lum = accent.r * 0.2126 + accent.g * 0.7152 + accent.b * 0.0722;
    const gain = Math.min(2.4, Math.max(1.1, 0.75 / Math.max(lum, 0.05)));
    U.uGain.value = gain;
    U.uTime.value = time;

    /* ----- mood + spatial weights ----- */
    const want = playing ? moodIndex(props.section) : PAUSED;
    for (let i = 0; i < MOODS; i++) mood[i] = damp(mood[i], i === want ? 1 : 0, dt, 0.55);
    const sm = props.spatialMode;
    wOff = damp(wOff, sm === 'off' ? 1 : 0, dt, 0.45);
    wWide = damp(wWide, sm === 'wide' ? 1 : 0, dt, 0.45);
    w4d = damp(w4d, sm === '4d' ? 1 : 0, dt, 0.45);
    w8d = damp(w8d, sm === '8d' ? 1 : 0, dt, 0.45);

    /* ----- audio envelopes ----- */
    const rawSub = playing ? clamp01(e.subBass) : 0;
    subBass = follow(subBass, rawSub, dt, 0.04, 0.26);
    bass = follow(bass, playing ? clamp01(e.bass) : 0, dt, 0.045, 0.3);
    mid = follow(mid, playing ? clamp01(e.mid) : 0, dt, 0.05, 0.32);
    high = follow(high, playing ? clamp01(e.high) : 0, dt, 0.035, 0.22);
    pan = damp(pan, playing ? Math.max(-1, Math.min(1, e.stereoPan || 0)) : 0, dt, 0.12);

    /* anti-strobe flash: >= 350 ms apart, rises over ~100 ms */
    slowSub = damp(slowSub, rawSub, dt, 0.35);
    const beat = playing ? clamp01(e.beat ?? 0) : 0;
    const onset = e.beat !== undefined ? beat > 0.55 && prevBeat <= 0.55 : rawSub - slowSub > 0.2;
    prevBeat = beat;
    if (playing && onset && time - lastFlash >= 0.35) {
      lastFlash = time;
      if (mood[CHORUS] > 0.5) shockAge = 0;
    }
    const flashTarget = Math.exp(-(time - lastFlash) / 0.24);
    flash += Math.max(-dt / 0.2, Math.min(dt / 0.1, flashTarget - flash));

    const stage = blend(M.stage);
    const chorus = mood[CHORUS];
    const punch = flash * (0.35 + 0.65 * chorus) * (1 - mood[BRIDGE] * 0.8);
    buildProgress = damp(buildProgress, want === BUILD ? 1 : 0, dt, want === BUILD ? 3.5 : 0.8);

    /* ----- phases (integrated so speed changes never jump) ----- */
    camPhase += dt * blend(M.camSpeed);
    beamPhase += dt * blend(M.beamSpeed) * (1 + mid * 0.35);
    swayPhase = (swayPhase + dt * (1.5 + chorus * 2.2)) % TAU;
    wavePhase = (wavePhase + dt * 1.9) % TAU;
    ripplePhase = (ripplePhase + dt * (3.5 + buildProgress * 5)) % TAU;
    dustRise = (dustRise + dt * blend(M.dustRise)) % 1100;
    if (playing) discSpin = (discSpin + dt * 0.35) % TAU;

    /* 8D orbit: free-running, gently pulled toward stereoPan when it is moving */
    orbit += dt * 1.05;
    const dPan = pan - prevPan;
    prevPan = pan;
    panRange = Math.max(panRange * Math.exp(-dt / 3), Math.abs(pan));
    if (playing && e.stereoPan !== undefined && panRange > 0.25) {
      const a = Math.asin(Math.max(-1, Math.min(1, pan / Math.max(panRange, 0.5))));
      const est = dPan >= 0 ? a : Math.PI - a;
      orbit += Math.atan2(Math.sin(est - orbit), Math.cos(est - orbit)) * (1 - Math.exp(-dt / 0.3));
    }
    orbit %= TAU;
    beaconPos.set(Math.sin(orbit) * 7.2, 2.3 + Math.sin(orbit * 2) * 0.7, Math.cos(orbit) * 6);
    trailU.uTheta.value = orbit;
    trailU.uWeight.value = w8d * (playing ? 1 : 0.4);

    /* ----- spectrum ----- */
    const bins = playing ? e.bins : undefined;
    const n = bins ? bins.length : 0;
    for (let k = 0; k < HALF; k++) {
      let v = 0;
      if (n > 96) {
        /* linear FFT → log-spaced, peak within each band */
        const lo = Math.pow(n * 0.85, k / HALF);
        const hi = Math.pow(n * 0.85, (k + 1) / HALF);
        const end = Math.min(n - 1, Math.max(Math.floor(lo), Math.floor(hi) - 1));
        for (let j = Math.min(n - 1, Math.floor(lo)); j <= end; j++) v = Math.max(v, bins![j]);
      } else if (n > 1) {
        const x = (k / (HALF - 1)) * (n - 1);
        const j = Math.floor(x);
        v = bins![j] + (bins![Math.min(n - 1, j + 1)] - bins![j]) * (x - j);
      } else {
        const f = k / (HALF - 1);
        const low = Math.max(0, 1 - f * 3);
        const m = Math.max(0, 1 - Math.abs(f - 0.45) * 2.6);
        const top = Math.max(0, (f - 0.55) * 2.2);
        v = (subBass * low * 0.5 + bass * low * 0.6 + mid * m + high * top) *
          (0.72 + 0.28 * Math.sin(time * 4.3 + k * 1.9) * Math.sin(time * 2.1 + k * 0.7));
      }
      binTarget[k] = clamp01(v);
    }
    const specScale = blend(M.spectrum);
    for (let i = 0; i < BARS; i++) {
      const k = i < HALF ? i : BARS - 1 - i; /* mirrored: no seam */
      const sideSign = i < HALF ? 1 : -1;
      const phi = ((i + 0.5) / BARS) * TAU;
      const width8 = 1 + wWide * (0.45 * pan * sideSign + 0.22 * sideSign * Math.sin(time * 1.7 + k * 0.25));
      const d = Math.atan2(Math.sin(phi - orbit), Math.cos(phi - orbit));
      const hi8 = w8d * Math.exp(-d * d * 5);
      const idle = mood[PAUSED] * (0.04 + 0.03 * Math.sin(time * 1.1 + k * 0.4));
      level[i] = follow(level[i], clamp01(binTarget[k] * width8) + idle, dt, 0.045, 0.24);
      const h = 0.08 + level[i] * specScale * 1.9 + hi8 * 0.45;
      const r = 5.2;
      const x = Math.sin(phi) * r * (1 + wWide * 0.14);
      const z = Math.cos(phi) * r;
      dummy.position.set(x, 0.02, z);
      dummy.rotation.set(0, phi, 0);
      dummy.scale.set(1, h, 1);
      dummy.updateMatrix();
      bars.setMatrixAt(i, dummy.matrix);
      barBoost.array[i] = hi8;

      if (h >= peak[i]) {
        peak[i] = h;
        peakHold[i] = 0.22;
        peakVel[i] = 0;
      } else if (peakHold[i] > 0) peakHold[i] -= dt;
      else {
        peakVel[i] += dt * 3.2;
        peak[i] = Math.max(h, peak[i] - peakVel[i] * dt);
      }
      dummy.position.set(x, peak[i] + 0.1, z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      peaks.setMatrixAt(i, dummy.matrix);
    }
    bars.instanceMatrix.needsUpdate = true;
    peaks.instanceMatrix.needsUpdate = true;
    barBoost.needsUpdate = true;
    barU.uLevel.value = 0.4 + stage * 0.6;
    peakMat.color.copy(U.uSecondary.value).multiplyScalar(gain * (0.25 + stage * 0.45));

    /* ----- core ----- */
    const breathe = 0.5 + 0.5 * Math.sin(time * 1.15);
    const coreLevel = blend(M.core) * (0.85 + bass * 0.25 + punch * 0.18 + breathe * 0.06);
    sphereU.uLevel.value = coreLevel;
    sphereU.uAmp.value = 0.025 + bass * 0.085 + mid * 0.04;
    sphereU.uSubBass.value = subBass;
    sphereU.uBass.value = bass;
    sphereU.uMid.value = mid;
    sphereU.uHigh.value = high;
    sphereU.uPunch.value = punch;
    sphereU.uShock.value = playing ? Math.max(0, Math.min(1, (time - lastFlash) / 0.55)) : 1;
    sphereU.uStereoPan.value = pan;
    sphereU.uWide.value = wWide;
    sphereU.u4D.value = w4d;
    sphereU.u8D.value = w8d;
    sphereU.uBridge.value = mood[BRIDGE];
    sphereU.uBuild.value = mood[BUILD];
    sphereU.uChorus.value = chorus;
    sphereU.uStage.value = stage;
    const pulse = 1 + subBass * 0.07 + punch * 0.04 + breathe * 0.012;
    const bob = CORE_Y + Math.sin(time * 0.7) * 0.1;
    sphereU.uBeaconDir.value
      .set(beaconPos.x, beaconPos.y - bob, beaconPos.z)
      .normalize();
    sphere.scale.setScalar(pulse);
    spherePts.scale.setScalar(pulse);
    sphere.position.y = spherePts.position.y = halo.position.y = bob;
    spherePts.rotation.y += dt * (0.12 + high * 0.3);
    halo.material.color.copy(accent).multiplyScalar(coreLevel * 0.65);
    columnMat.uniforms.uColor.value.copy(accent).multiplyScalar(gain * 0.8);
    columnMat.uniforms.uIntensity.value = 0.12 + coreLevel * 0.2 + punch * 0.1;
    disc.rotation.z = discSpin;
    disc.scale.setScalar(1 + subBass * 0.012);
    rim.material.color.copy(accent).multiplyScalar(gain * (0.45 + stage * 0.55 + punch * 0.3));
    (floorRings.material as THREE.MeshBasicMaterial).color.copy(accent).multiplyScalar(0.25 + stage * 0.55 + punch * 0.5);
    ledMat.color.copy(accent).multiplyScalar(0.15 + stage * 0.45 + punch * 0.35);
    padMat.color.copy(accent).multiplyScalar(gain * (0.25 + stage * 0.45));
    for (let i = 0; i < upCones.length; i++) {
      const s = upSide[i], pair = upPair[i], pos = upPos[i];
      const vp = beamPhase + pair * 1.15;
      const conv = 1 - buildProgress;
      let tx =
        (mood[CALM] + mood[PAUSED]) * (pos.x * 0.42 + Math.sin(beamPhase * 0.4 + pair) * 0.9) +
        mood[VERSE] * (-s * (1.8 + pair * 0.6) + Math.sin(vp) * 2.2) +
        mood[BRIDGE] * (pos.x * 1.18 + Math.sin(beamPhase * 0.5 + pair) * 1.1) +
        mood[BUILD] * (s * conv * 2.6) +
        mood[CHORUS] * (s * (2.8 + pair * 1.6) + Math.sin(beamPhase * 1.7 + pair * 0.9) * (3.2 + punch * 1.8));
      const ty =
        (mood[CALM] + mood[PAUSED]) * 11.5 +
        mood[VERSE] * (9.5 + Math.cos(vp * 0.8) * 1.5) +
        mood[BRIDGE] * 13.0 +
        mood[BUILD] * (CORE_Y + conv * 5.0) +
        mood[CHORUS] * (8.5 + Math.sin(beamPhase * 1.7 + pair) * 2.8);
      let tz =
        (mood[CALM] + mood[PAUSED]) * (pos.z * 0.42 + Math.cos(beamPhase * 0.35 + pair) * 0.8) +
        mood[VERSE] * (pos.z * 0.25 + Math.sin(vp * 1.3) * 2.0) +
        mood[BRIDGE] * (pos.z * 0.9 + Math.cos(beamPhase * 0.5 + pair) * 1.1) +
        mood[BUILD] * (pos.z * conv * 0.45) +
        mood[CHORUS] * (pos.z * 0.35 + Math.cos(beamPhase * 1.7 + pair) * 2.8);
      tx *= 1 + wWide * 0.45;
      const alt = (pair & 1 ? Math.PI : 0) + (s > 0 ? Math.PI / 2 : 0);
      tx += w4d * Math.sin(beamPhase * 1.3 + alt) * 2.4;
      tz += w4d * Math.cos(beamPhase * 1.3 + alt) * 2.0;
      target.set(tx, ty, tz);
      const near = Math.max(0, 1 - pos.distanceTo(beaconPos) / 18);
      target.lerp(beaconPos, w8d * (0.15 + near * 0.55));

      const cone = upCones[i];
      cone.lookAt(target);
      const upLen = 9.5 + stage * 1.8 + punch * 1.2;
      const upRad = 0.6 + 0.1 * wWide + 0.08 * mood[BRIDGE];
      cone.scale.set(upRad, upRad, upLen);
      const upEnergy =
        pair === 0 ? subBass * 0.55 + bass * 0.45 : pair === 1 ? mid : high * 0.8 + punch * 0.45;
      cone.material.uniforms.uColor.value
        .copy(pair === 1 ? U.uSecondary.value : accent)
        .multiplyScalar(gain * 0.72);
      cone.material.uniforms.uIntensity.value =
        blend(M.beam) * 0.42 * (0.65 + upEnergy * 0.75 + punch * 0.2) + mood[BRIDGE] * 0.2;
    }
    coreLight.color.copy(accent);
    coreLight.intensity = 20 + coreLevel * 35 + punch * 15;
    leftLight.color.copy(accent);
    rightLight.color.copy(U.uSecondary.value);
    leftLight.intensity = rightLight.intensity = 15 + stage * 45 + punch * 15;
    screenU.uBass.value = bass;
    screenU.uLevel.value = 0.25 + stage * 0.6;

    /* ----- moving heads ----- */
    const beamCount = blend(M.beamCount);
    const beamBase = blend(M.beam) * (0.82 + mid * 0.25 + punch * 0.3 + buildProgress * mood[BUILD] * 0.45);
    const nCones = TIER[q].cones;
    const p = beamPhase;
    for (let i = 0; i < HEADS; i++) {
      const s = headSide[i], k = headPair[i], h = headPos[i];
      const vp = p + k * 1.3;
      const conv = (1 - buildProgress) * 3.5;
      /* targets are blended by mood weight */
      let tx =
        mood[CALM] * (s * (3 + k * 1.4) + Math.sin(p * 0.8 + k) * 3) +
        mood[VERSE] * (s * (1.5 + k) + Math.sin(vp) * 4) +
        mood[BRIDGE] * (h.x * 0.55 + Math.sin(p * 0.8 + k) * 2.5) +
        mood[BUILD] * (s * conv + Math.sin(vp * 2) * 0.3) +
        mood[CHORUS] * (s * (5 + k * 2.4 + Math.sin(p * 1.7) * 5)) +
        mood[PAUSED] * s * (2 + k * 1.5);
      const ty =
        mood[VERSE] * 0.3 + mood[BRIDGE] * 22 + mood[BUILD] * CORE_Y +
        mood[CHORUS] * (4 + Math.sin(p * 1.7 + k * 0.9) * 4.5);
      let tz =
        mood[CALM] * (-1 + Math.cos(p * 0.6 + k * 2) * 3) +
        mood[VERSE] * Math.sin(vp * 2) * 3 +
        mood[BRIDGE] * (h.z * 0.4 + Math.cos(p * 0.8 + k) * 2.5) +
        mood[CHORUS] * (3 + Math.cos(p * 1.7 + k) * 4);
      tx *= 1 + wWide * 0.65;
      const alt = (i & 2 ? Math.PI : 0) + (s > 0 ? Math.PI / 2 : 0);
      tx += w4d * Math.sin(p * 1.4 + alt) * 4.5;
      tz += w4d * Math.sin(p * 1.4 + alt) * 3.5;
      target.set(tx, ty, tz);
      const near = Math.max(0, 1 - h.distanceTo(beaconPos) / 20);
      target.lerp(beaconPos, w8d * (0.2 + near * 0.7));

      const on = clamp01(beamCount - i);
      const intensity = on * beamBase;
      const cone = cones[i];
      const dx = target.x - h.x, dy = target.y - h.y, dz = target.z - h.z;
      const dist = Math.max(0.001, Math.sqrt(dx * dx + dy * dy + dz * dz));
      const toFloor = dy < -0.5 ? h.y / -dy : 99;
      const len = Math.min(19, toFloor * dist);
      const radius = len * (0.082 + 0.018 * wWide + 0.015 * mood[BRIDGE]);
      cone.lookAt(target);
      cone.scale.set(radius, radius, len * 1.04);
      cone.material.uniforms.uColor.value.copy(i & 2 ? U.uSecondary.value : accent).multiplyScalar(gain * 0.85);
      cone.material.uniforms.uIntensity.value = intensity * 0.78;

      dummy.position.copy(h);
      dummy.scale.set(1, 1, 1);
      dummy.lookAt(target);
      dummy.updateMatrix();
      heads.setMatrixAt(i, dummy.matrix);
      lenses.setMatrixAt(i, dummy.matrix);
      color.copy(accent).multiplyScalar(gain * (0.25 + intensity * 2.2));
      lenses.setColorAt(i, color);

      /* floor pool where the beam lands */
      const hit = i < nCones && toFloor < 4;
      const px = h.x + dx * (hit ? toFloor : 0), pz = h.z + dz * (hit ? toFloor : 0);
      const fade = hit ? clamp01((13 - Math.sqrt(px * px + pz * pz)) / 4) * clamp01((-dy - 2) / 4) : 0;
      dummy.position.set(px, 0.02 + i * 0.001, pz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(radius * 2.6, 1, radius * 2.6);
      dummy.updateMatrix();
      pools.setMatrixAt(i, dummy.matrix);
      color.copy(accent).multiplyScalar(intensity * fade * 0.45);
      pools.setColorAt(i, color);
    }
    dummy.position.set(0, 0.015, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(17, 1, 17);
    dummy.updateMatrix();
    pools.setMatrixAt(HEADS, dummy.matrix);
    color.copy(accent).multiplyScalar(0.06 + coreLevel * 0.1 + punch * 0.06);
    pools.setColorAt(HEADS, color);
    heads.instanceMatrix.needsUpdate = true;
    lenses.instanceMatrix.needsUpdate = true;
    lenses.instanceColor!.needsUpdate = true;
    pools.instanceMatrix.needsUpdate = true;
    pools.instanceColor!.needsUpdate = true;

    /* ----- shockwave ----- */
    shockAge += dt;
    shockU.uRadius.value = 4.2 + shockAge * 13;
    shockU.uAlpha.value = shockAge < 0.9 ? Math.min(1, shockAge / 0.09) * (1 - shockAge / 0.9) ** 2 * 0.6 * chorus : 0;

    /* ----- crowd + dust ----- */
    crowdU.uActive.value = blend(M.crowdActive);
    crowdU.uBright.value = blend(M.crowdBright);
    crowdU.uSwayPhase.value = swayPhase;
    crowdU.uSway.value = 0.55 + mood[BRIDGE] * 0.8 + mood[VERSE] * 0.3 - mood[PAUSED] * 0.3;
    crowdU.uWave.value = mood[BRIDGE];
    crowdU.uWavePhase.value = wavePhase;
    crowdU.uBuild.value = mood[BUILD];
    crowdU.uRipple.value = ripplePhase;
    crowdU.uChorus.value = chorus;
    crowdU.uKick.value = flash * (0.5 + bass * 0.5);
    dustU.uRise.value = dustRise;

    /* ----- camera ----- */
    const yaw = Math.sin(camPhase) * blend(M.camAmp);
    const dist = 20 * blend(M.camDist) - buildProgress * mood[BUILD] * 2.2 - punch * chorus * 0.35;
    camera.position.set(
      Math.sin(yaw) * dist,
      8 + Math.sin(camPhase * 0.7) * 0.35 - mood[BRIDGE] * 0.5 + Math.sin(time * 0.5) * 0.06,
      Math.cos(yaw) * dist,
    );
    camera.lookAt(lookAt);
  }

  /* ---------------- loop + lifecycle ---------------- */
  let raf = 0;
  let last = 0;
  let lost = false;
  let statsAt = 0, frames = 0;

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min((now - last) / 1000, 0.05) : 1 / 60;
    last = now;
    update(dt);
    if (!width || !height) return;
    renderer.info.reset();
    composer.render(dt);

    /* 2 Hz diagnostics for test harnesses: canvas.dataset.fps / .calls */
    frames++;
    if (now - statsAt >= 500) {
      canvas.dataset.fps = String(Math.round((frames * 1000) / (now - statsAt)));
      canvas.dataset.calls = String(renderer.info.render.calls);
      statsAt = now;
      frames = 0;
    }
  }
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  const start = () => {
    if (raf || lost || document.hidden) return;
    last = 0;
    statsAt = performance.now();
    frames = 0;
    raf = requestAnimationFrame(frame);
  };

  const onVisibility = () => (document.hidden ? stop() : start());
  const onLost = (ev: Event) => { ev.preventDefault(); lost = true; stop(); };
  const onRestored = () => { lost = false; needsResize = true; start(); };
  document.addEventListener('visibilitychange', onVisibility);
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  const observer = new ResizeObserver(() => { needsResize = true; });
  observer.observe(container);

  /* Warm up every shader before the first visible frame to avoid hitches. */
  update(1 / 60);
  renderer.compile(scene, camera);
  start();

  return function dispose() {
    disposed = true;
    stop();
    observer.disconnect();
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);

    const geometries = new Set<THREE.BufferGeometry>([coneGeo]);
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>([roughTex, vinylTex, glowTex]);
    if (coverTex) textures.add(coverTex);
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      /* Sprite geometry is a three.js module-level singleton; leave it to renderer.dispose() */
      if (mesh.geometry && !(o as THREE.Sprite).isSprite) geometries.add(mesh.geometry);
      if (mesh.material) for (const m of ([] as THREE.Material[]).concat(mesh.material)) materials.add(m);
      if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
    scene.clear();
    for (const pass of composer.passes) pass.dispose();
    composer.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
}

/* ------------------------------------------------------------------ */
/* React shell                                                         */
/* ------------------------------------------------------------------ */

const LYRIC_CSS = `
@keyframes wc-lyric-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .wc-lyric { animation: none !important; } }
`;

function Lyrics({ cue }: { cue: LyricCue }) {
  return (
    <div
      aria-live="polite"
      style={{
        position: 'absolute', left: 0, right: 0, bottom: 0, minHeight: '14%',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        padding: '16px 6% 3%', pointerEvents: 'none', textAlign: 'center',
        background: 'linear-gradient(to top, rgba(4,5,8,0.72), rgba(4,5,8,0))',
      }}
    >
      <style>{LYRIC_CSS}</style>
      <div
        key={cue.currentLine}
        className="wc-lyric"
        style={{
          color: 'rgba(255,255,255,0.95)', fontWeight: 600, fontSize: 'clamp(15px, 2.4vw, 28px)', lineHeight: 1.3,
          textShadow: '0 1px 3px rgba(0,0,0,0.9), 0 0 18px rgba(0,0,0,0.7)', animation: 'wc-lyric-in 320ms ease-out both',
        }}
      >
        {cue.currentLine}
      </div>
      {/* fixed-height slot so a missing next line never shifts the layout */}
      <div
        key={`next-${cue.nextLine ?? ''}`}
        className="wc-lyric"
        style={{
          color: 'rgba(255,255,255,0.48)', fontSize: 'clamp(12px, 1.5vw, 17px)', minHeight: '1.5em', marginTop: 4,
          textShadow: '0 1px 3px rgba(0,0,0,0.9)', animation: 'wc-lyric-in 420ms ease-out both',
        }}
      >
        {cue.nextLine}
      </div>
    </div>
  );
}

export function StadiumVisualizer(props: StadiumVisualizerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    propsRef.current = props;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    try {
      return createStadium(host, propsRef);
    } catch (err) {
      console.warn('StadiumVisualizer: WebGL unavailable', err);
      host.replaceChildren();
      setFailed(true);
    }
  }, []);

  const { className = 'w-full h-full', showLyrics, lyricCue } = props;
  return (
    <div className={className} style={{ position: 'relative', overflow: 'hidden', background: '#06070A' }}>
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      {failed && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#8b93a7', fontSize: 14 }}>
          3D visualizer needs WebGL, which is unavailable here.
        </div>
      )}
      {showLyrics && lyricCue?.currentLine ? <Lyrics cue={lyricCue} /> : null}
    </div>
  );
}

export default StadiumVisualizer;
