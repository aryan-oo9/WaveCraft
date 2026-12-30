/**
 * WaveCraft — Visualizer Scene 2: Midnight Highway.
 *
 * Stylised cel-shaded night drive with an analytic wet-road shader. Vanilla three.js
 * inside one React effect; all props are read from a ref inside the rAF loop.
 * Siblings: highwayDirector.ts (pure logic) and highwayCockpit.ts (2D overlay).
 *
 * The canvas element's parent accepts two optional test events:
 * `highway:tunnel` and `highway:overtake`.
 */
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  createHighwayDirector, LANES, ONCOMING_SLOTS, TRAFFIC_SLOTS,
  type DirectorInput, type DirectorState,
} from './highwayDirector';
import { createCockpit, EQ_COLUMNS } from './highwayCockpit';

export type SpatialMode = 'off' | 'wide' | '4d' | '8d';
export type HighwaySection = 'intro' | 'verse' | 'chorus' | 'bridge' | 'inst' | 'outro';
export type QualityTier = 'balanced' | 'high';
export type HighwayCameraMode = 'cockpit' | 'chase';

export interface AudioEnergyFrame {
  subBass: number;
  bass: number;
  mid: number;
  high: number;
  overall: number;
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
  recipeMood?: 'original' | 'lofi_slowed' | 'nightcore_fast' | 'phonk_bass';
  progress?: number;
  reactivity?: number;
}
export interface MidnightHighwayProps {
  energyRef: MutableRefObject<AudioEnergyFrame>;
  isPlaying: boolean;
  /** Accepted for the shared interface; deliberately unused. */
  accentColor?: string;
  spatialMode: SpatialMode;
  section?: HighwaySection;
  quality?: QualityTier;
  cameraMode?: HighwayCameraMode;
  showLyrics?: boolean;
  showRearMirror?: boolean;
  showSideMirror?: boolean;
  getCueTime?: () => number;
  lyricCue?: LyricCue | null;
  trackContext?: HighwayTrackContext;
  className?: string;
}

const TIER = {
  balanced: { dpr: 1.5, traffic: 4, lamps: 16, bloom: 0.42 },
  high: { dpr: 1.75, traffic: 6, lamps: 22, bloom: 0.58 },
} as const;

const TAU = Math.PI * 2;
const LAMP_SPACING = 28;
const MAX_LAMPS = 22;
const GANTRIES = 3;
const GANTRY_SPACING = 48;
/** All scrolling shader patterns repeat within this many metres. */
const WRAP = 168;
const CARS = TRAFFIC_SLOTS + 1; /* traffic + overtaking car */

/* ------------------------------------------------------------------ */
/* Shaders                                                             */
/* ------------------------------------------------------------------ */

const NOISE = /* glsl */ `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p, float wrapY) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float y0 = mod(i.y, wrapY), y1 = mod(i.y + 1.0, wrapY);
    return mix(mix(hash(vec2(i.x, y0)), hash(vec2(i.x + 1.0, y0)), f.x),
               mix(hash(vec2(i.x, y1)), hash(vec2(i.x + 1.0, y1)), f.x), f.y);
  }`;
const FOG = /* glsl */ `
  uniform vec3 uFog; uniform float uFogDensity;
  vec3 applyFog(vec3 c, float d) { float f = d * uFogDensity; return mix(uFog, c, exp(-f * f)); }`;
const WORLD_VERT = /* glsl */ `
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const ROAD_FRAG = NOISE + FOG + /* glsl */ `
  uniform vec3 uLamp, uHorizon, uTunnelColor;
  uniform float uDist, uGlow, uSwell, uShimmer;
  uniform vec2 uTunnel; /* entrance z, exit z */
  varying vec3 vW;

  float lineAt(float x, float c, float w) {
    float aa = fwidth(x) * 1.2;
    return 1.0 - smoothstep(w - aa, w + aa, abs(x - c));
  }
  void main() {
    vec3 toCam = cameraPosition - vW;
    float dist = length(toCam);
    float fres = pow(1.0 - clamp(toCam.y / dist, 0.0, 1.0), 6.0);
    float wz = vW.z - uDist;
    float inTunnel = step(vW.z, uTunnel.x) * step(uTunnel.y, vW.z);

    float grain = vnoise(vec2(vW.x * 2.6, wz * 0.25), 42.0);
    float streakN = vnoise(vec2(vW.x * 7.0, wz * 0.125), 21.0);
    vec3 col = vec3(0.0035, 0.0042, 0.0095) * (0.75 + grain * 0.5);
    col += uHorizon * fres * 0.3 * (1.0 - inTunnel);

    /* long stretched reflections of the lamp rows and guard-rail markers */
    float wobble = (grain - 0.5) * 0.22;
    float x = vW.x + wobble;
    float w = 0.2 + dist * 0.0035;
    float ahead = cameraPosition.z - vW.z;
    float pulse = pow(0.5 + 0.5 * cos((ahead * 3.0 + uDist) * ${(TAU / 28).toFixed(8)}), 2.0);
    float rows = 0.0;
    float d;
    d = (x + 4.4) / w; rows += exp(-d * d) * (0.35 + 0.65 * pulse);
    d = (x - 4.4) / w; rows += exp(-d * d) * (0.35 + 0.65 * pulse);
    d = (x + 2.0) / (w * 0.6); rows += exp(-d * d) * 0.35 * pulse;
    d = (x - 2.6) / (w * 0.6); rows += exp(-d * d) * 0.35 * pulse;
    d = (x + 6.7) / (w * 0.8); rows += exp(-d * d) * 0.55;
    d = (x - 6.7) / (w * 0.8); rows += exp(-d * d) * 0.55;
    d = (x + 12.6) / (w * 2.0); rows += exp(-d * d) * 0.3;
    float breakup = 0.35 + 1.1 * streakN * streakN;
    vec3 lampC = mix(uLamp, uTunnelColor, inTunnel);
    col += lampC * rows * breakup * (0.3 + fres * 0.5) * mix(uGlow, 0.9, inTunnel) * (1.0 + uSwell * 0.35);
    col += lampC * uShimmer * smoothstep(0.72, 1.0, grain) * 0.02;

    /* lane paint */
    float dash = 1.0 - smoothstep(3.6, 4.2, abs(mod(wz, 12.0) - 4.5));
    float paint = (lineAt(vW.x, -3.5, 0.09) + lineAt(vW.x, 0.0, 0.09) + lineAt(vW.x, 3.5, 0.09)
                 + lineAt(vW.x, -12.8, 0.08)) * dash
                 + lineAt(vW.x, -6.9, 0.09) + lineAt(vW.x, 6.9, 0.09);
    vec3 paintC = vec3(0.34, 0.31, 0.36) + lampC * 0.12 * uGlow;
    col = mix(col, paintC, clamp(paint, 0.0, 1.0));

    /* median strip */
    col = mix(col, vec3(0.006, 0.005, 0.01), lineAt(vW.x, -8.4, 0.7) * (1.0 - inTunnel));
    if (vW.x > 8.3 || vW.x < -17.5) col = vec3(0.0022, 0.0024, 0.006);
    gl_FragColor = vec4(applyFog(col, dist), 1.0);
  }`;

const SKY_FRAG = NOISE + /* glsl */ `
  uniform vec3 uZenith, uHorizon; uniform float uTime, uProgress;
  varying vec3 vW;
  void main() {
    vec3 d = normalize(vW - cameraPosition);
    float h = max(d.y, 0.0);
    vec3 col = mix(uHorizon, uZenith, smoothstep(0.0, 0.34, h));
    col += uHorizon * 0.55 * exp(-h * 16.0); /* horizon haze */

    vec2 sc = vec2(atan(d.x, -d.z) * 90.0, d.y * 90.0);
    float star = step(0.988, hash(floor(sc))) * smoothstep(0.22, 0.05, length(fract(sc) - 0.5));
    col += vec3(0.5, 0.55, 0.75) * star * smoothstep(0.12, 0.35, h) * (0.7 + 0.3 * sin(uTime * 1.3 + hash(floor(sc)) * 40.0));

    /* flat, hard-edged cloud ribbons */
    float az = atan(d.x, -d.z);
    vec2 cp = vec2(az * 3.2 + uTime * 0.006, d.y * 24.0 - az * 2.2);
    float n = vnoise(cp, 64.0) * 0.65 + vnoise(cp * 2.7, 64.0) * 0.35;
    float cloud = smoothstep(0.62, 0.66, n) * smoothstep(0.05, 0.12, h) * smoothstep(0.55, 0.3, h);
    col = mix(col, col * 1.5 + uHorizon * 0.16 + vec3(0.004, 0.003, 0.01), cloud);

    /* crescent moon */
    vec3 m = normalize(vec3(0.34 - uProgress * 0.05, 0.27 + uProgress * 0.03, -0.9));
    vec3 right = normalize(cross(m, vec3(0.0, 1.0, 0.0)));
    vec2 q = vec2(dot(d - m, right), dot(d - m, cross(right, m)));
    float front = step(0.0, dot(d, m));
    float disc = smoothstep(0.026, 0.0245, length(q));
    float cut = smoothstep(0.0225, 0.0245, length(q - vec2(-0.012, 0.008)));
    col += vec3(1.25, 1.3, 1.5) * disc * cut * front;
    col += vec3(0.1, 0.11, 0.2) * exp(-length(q) * 38.0) * front;
    gl_FragColor = vec4(col, 1.0);
  }`;

const UV_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
/* texture: R = silhouette mask, G = window mask */
const CITY_FRAG = NOISE + /* glsl */ `
  uniform sampler2D uMap; uniform vec3 uHorizon, uLamp; uniform float uTime, uGlow, uMid;
  varying vec2 vUv;
  void main() {
    vec4 t = texture2D(uMap, vUv);
    if (t.a < 0.4) discard;
    vec3 col = uHorizon * 0.22 + vec3(0.002, 0.002, 0.008);
    float cell = hash(floor(vUv * vec2(700.0, 90.0)));
    float tw = 0.72 + 0.28 * sin(uTime * (0.25 + cell * 0.6) + cell * 30.0);
    col += uLamp * vec3(1.0, 0.95, 0.75) * t.g * tw * uGlow * (0.8 + uMid * 0.5);
    gl_FragColor = vec4(col, 1.0);
  }`;

const TREE_VERT = /* glsl */ `
  varying vec2 vUv; varying float vD;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vD = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const TREE_FRAG = FOG + /* glsl */ `
  uniform sampler2D uMap;
  varying vec2 vUv; varying float vD;
  void main() {
    if (texture2D(uMap, vUv).a < 0.5) discard;
    gl_FragColor = vec4(applyFog(vec3(0.0016, 0.0016, 0.004), vD * 0.7), 1.0);
  }`;

/* cel-shaded car paint; vColor = base, aTint multiplies the body parts */
const CAR_VERT = /* glsl */ `
  attribute vec3 color; attribute float aPaint;
  #ifdef USE_INSTANCING
    attribute vec3 aTint;
  #endif
  varying vec3 vC; varying vec3 vN; varying vec3 vW;
  void main() {
    mat4 m = modelMatrix;
    vC = color;
    #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
      vC = mix(color, aTint, aPaint);
    #endif
    vec4 w = m * vec4(position, 1.0);
    vW = w.xyz;
    vN = normalize(mat3(m) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const CAR_FRAG = FOG + /* glsl */ `
  uniform vec3 uLamp, uHorizon, uTunnelColor; uniform float uDist, uGlow;
  uniform vec2 uTunnel;
  varying vec3 vC; varying vec3 vN; varying vec3 vW;
  void main() {
    vec3 n = normalize(vN);
    vec3 v = normalize(cameraPosition - vW);
    float inTunnel = step(vW.z, uTunnel.x) * step(uTunnel.y, vW.z);
    vec3 lamp = mix(uLamp, uTunnelColor, inTunnel);
    float sweep = pow(0.5 + 0.5 * cos((vW.z - uDist) * ${(TAU / 28).toFixed(8)}), 6.0);
    float top = smoothstep(0.55, 0.75, n.y);
    float rim = smoothstep(0.55, 0.72, 1.0 - abs(dot(n, v)));
    float side = smoothstep(0.5, 0.8, abs(n.x));
    vec3 col = vC * (0.55 + 0.45 * step(0.2, n.y)) + vC * lamp * sweep * 0.6;
    col += lamp * uGlow * (top * (0.004 + sweep * 0.045) + rim * 0.14 + side * sweep * 0.025);
    col += uHorizon * top * 0.1;
    gl_FragColor = vec4(applyFog(col, length(cameraPosition - vW)), 1.0);
  }`;

const GLOW_VERT = /* glsl */ `
  attribute vec3 aColor; attribute float aSize;
  uniform float uScale, uFogDensity;
  varying vec3 vC;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float f = -mv.z * uFogDensity * 0.75;
    vC = aColor * exp(-f * f);
    gl_PointSize = min(aSize * uScale / max(-mv.z, 0.1), 180.0);
    gl_Position = projectionMatrix * mv;
  }`;
const GLOW_FRAG = /* glsl */ `
  varying vec3 vC;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = max(0.0, 1.0 - d);
    gl_FragColor = vec4(vC * a * a * a, 1.0);
  }`;

/* stretched light reflections on the wet road */
const DECAL_VERT = /* glsl */ `
  attribute vec3 aColor;
  varying vec2 vUv; varying vec3 vC; varying vec3 vW;
  void main() {
    vUv = uv; vC = aColor;
    vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const DECAL_FRAG = NOISE + /* glsl */ `
  uniform float uDist;
  varying vec2 vUv; varying vec3 vC; varying vec3 vW;
  void main() {
    float u = (vUv.x - 0.5) * 2.0;
    float lat = exp(-u * u * 4.0) * (1.0 - u * u);
    float len = smoothstep(0.0, 0.55, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
    float n = vnoise(vec2(vW.x * 9.0, (vW.z - uDist) * 0.5), 84.0);
    gl_FragColor = vec4(vC * lat * len * (0.45 + n * 0.9), 1.0);
  }`;
const SHADOW_FRAG = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vec2 q = abs(vUv - 0.5) * 2.0;
    float a = smoothstep(1.0, 0.55, q.x) * smoothstep(1.0, 0.7, q.y);
    gl_FragColor = vec4(0.0, 0.0, 0.0, a * 0.8);
  }`;
const SHADOW_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`;

const TUNNEL_FRAG = FOG + /* glsl */ `
  uniform vec3 uTunnelColor; uniform float uDist, uStyle;
  varying vec3 vW;
  void main() {
    float wz = vW.z - uDist;
    float seam = smoothstep(0.93, 0.99, abs(fract(wz / 8.0) - 0.5) * 2.0);
    float wall = step(vW.y, 4.5);
    float pool = 0.55 + 0.45 * pow(0.5 + 0.5 * cos(wz * ${(TAU / 8).toFixed(8)}), 2.0);
    float glowY = uStyle > 1.5 ? exp(-abs(vW.y - 3.2) * 0.9) : smoothstep(1.5, 7.3, vW.y);
    vec3 col = vec3(0.004, 0.0038, 0.007) + uTunnelColor * glowY * pool * (uStyle > 0.5 && uStyle < 1.5 ? 0.035 : 0.085);
    col += vec3(0.008, 0.007, 0.012) * wall * step(vW.y, 1.4);
    col += uTunnelColor * 0.12 * wall * (1.0 - smoothstep(0.02, 0.07, abs(vW.y - 1.45)));
    col *= 1.0 - seam * 0.55;
    gl_FragColor = vec4(applyFog(col, length(cameraPosition - vW) * 0.7), 1.0);
  }`;

/* ------------------------------------------------------------------ */
/* Init-time geometry helpers                                          */
/* ------------------------------------------------------------------ */

type RGB = [number, number, number];

/** Non-indexed, position/normal/color/aPaint only, so any parts can be merged. */
function part(src: THREE.BufferGeometry, c: RGB, paint = 0) {
  const g = src.index ? src.toNonIndexed() : src;
  if (g !== src) src.dispose();
  g.deleteAttribute('uv');
  g.clearGroups();
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set(c, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aPaint', new THREE.BufferAttribute(new Float32Array(n).fill(paint), 1));
  return g;
}
function merge(parts: THREE.BufferGeometry[]) {
  const out = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return out;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: RGB, paint = 0) =>
  part(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c, paint);

function quad(a: number[], b: number[], c: number[], d: number[], color: RGB) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
  g.computeVertexNormals();
  return part(g, color);
}

/** Extrude a side profile (forward, height) into a car shell with a tapered cabin. */
function shell(profile: number[][], width: number, belt: number, taper: number, color: RGB) {
  const s = new THREE.Shape();
  profile.forEach(([f, y], i) => (i ? s.lineTo(f, y) : s.moveTo(f, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: width - 0.2, bevelThickness: 0.1, bevelSize: 0.07, bevelSegments: 2 });
  g.translate(0, 0, -(width - 0.2) / 2);
  g.rotateY(Math.PI / 2); /* profile "forward" now points down -z */
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const over = p.getY(i) - belt;
    if (over > 0) p.setX(i, p.getX(i) * (1 - over * taper));
  }
  g.computeVertexNormals();
  return part(g, color, 1);
}

function wheelGeo(x: number, z: number, r: number) {
  return part(new THREE.CylinderGeometry(r, r, 0.3, 16).rotateZ(Math.PI / 2).translate(x, r, z), [0.002, 0.002, 0.003]);
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  return new THREE.CanvasTexture(c);
}

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- gantry sign painting (on text change only) ---------------- */
function paintSign(c: HTMLCanvasElement, headline: string, badge: string, sub: boolean) {
  const g = c.getContext('2d')!;
  const W = c.width, H = c.height;
  g.clearRect(0, 0, W, H);
  g.fillStyle = '#0F3D2E';
  g.beginPath();
  g.roundRect(4, 4, W - 8, H - 8, 30);
  g.fill();
  g.strokeStyle = '#e9f5ee';
  g.lineWidth = 7;
  g.beginPath();
  g.roundRect(14, 14, W - 28, H - 28, 22);
  g.stroke();
  g.fillStyle = '#e9f5ee';
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(36, 32, 62, 50, 12);
  g.stroke();
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.font = '800 27px system-ui, sans-serif';
  g.fillText('WC', 67, 58);
  g.textAlign = 'left';
  g.font = '700 25px system-ui, sans-serif';
  g.fillText(sub ? 'NEXT' : 'WAVECRAFT EXPRESS', 116, 58);
  g.textAlign = 'right';
  g.font = '800 27px system-ui, sans-serif';
  g.fillText(badge, W - 40, 58);
  g.fillRect(34, 92, W - 68, 3);

  /* largest size that fits in at most two lines */
  const words = headline.split(/\s+/).filter(Boolean);
  const maxW = W - 90;
  let size = 104;
  let lines: string[] = [];
  for (; size >= 38; size -= 6) {
    g.font = `italic 800 ${size}px system-ui, sans-serif`;
    lines = [''];
    for (const w of words) {
      const next = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${w}` : w;
      if (g.measureText(next).width <= maxW || !lines[lines.length - 1]) lines[lines.length - 1] = next;
      else lines.push(w);
    }
    if (lines.length === 1 || (lines.length === 2 && size <= 80)) break;
  }
  if (lines.length > 2) lines = [lines[0], `${lines[1]}…`];
  g.textAlign = 'center';
  g.shadowColor = 'rgba(220,255,235,0.55)';
  g.shadowBlur = 16;
  g.fillStyle = sub ? '#cfe3d8' : '#ffffff';
  const mid = (92 + H - 14) / 2;
  lines.forEach((l, i) => g.fillText(l, W / 2, mid + (i - (lines.length - 1) / 2) * size * 1.02, maxW));
  g.shadowBlur = 0;
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

function createHighway(container: HTMLDivElement, propsRef: MutableRefObject<MidnightHighwayProps>) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.info.autoReset = false;
  const canvas = renderer.domElement;
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  container.appendChild(canvas);
  const cockpit = createCockpit();
  container.appendChild(cockpit.root);
  /* soft dip used when the camera mode changes */
  const veil = document.createElement('div');
  veil.style.cssText = 'position:absolute;inset:0;background:#04040a;opacity:0;pointer-events:none';
  container.appendChild(veil);

  const director = createHighwayDirector();
  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0x1e173b, 0.0042);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.3, 1600);
  const rand = mulberry32(2049);
  const textures: THREE.Texture[] = [];

  const U = {
    uFog: { value: fog.color },
    uFogDensity: { value: fog.density },
    uDist: { value: 0 },
    uTime: { value: 0 },
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uLamp: { value: new THREE.Color(1, 0.36, 0.06) },
    uTunnelColor: { value: new THREE.Color() },
    uTunnel: { value: new THREE.Vector2(-9999, -9999) },
    uGlow: { value: 0.8 },
    uScale: { value: 900 },
  };
  const shader = (vertexShader: string, fragmentShader: string, extra: THREE.ShaderMaterialParameters = {}) =>
    new THREE.ShaderMaterial({ uniforms: U, vertexShader, fragmentShader, ...extra });
  const addMat = (vertexShader: string, fragmentShader: string) =>
    shader(vertexShader, fragmentShader, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });

  const add = <T extends THREE.Object3D>(o: T) => {
    o.frustumCulled = false;
    scene.add(o);
    return o;
  };
  const instanced = (g: THREE.BufferGeometry, m: THREE.Material, n: number) => {
    const mesh = new THREE.InstancedMesh(g, m, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return add(mesh);
  };

  /* ---------------- sky + horizon ---------------- */
  const sky = add(new THREE.Mesh(
    new THREE.SphereGeometry(1100, 32, 20),
    shader(WORLD_VERT, SKY_FRAG, {
      uniforms: { ...U, uProgress: { value: 0 } }, side: THREE.BackSide, depthWrite: false,
    }),
  ));
  sky.renderOrder = -10;
  const skyU = (sky.material as THREE.ShaderMaterial).uniforms;

  const cityTex = canvasTexture(2048, 256, (g) => {
    g.clearRect(0, 0, 2048, 256);
    /* rolling hills and distant canopy */
    g.fillStyle = '#f00';
    g.beginPath();
    g.moveTo(0, 256);
    for (let x = 0; x <= 2048; x += 16) {
      const centreDip = Math.min(1, Math.abs(x - 1024) / 240);
      g.lineTo(x, 252 - (22 + 16 * Math.sin(x * 0.011) + 9 * Math.sin(x * 0.037)) * centreDip);
    }
    g.lineTo(2048, 256);
    g.fill();
    for (let i = 0; i < 240; i++) {
      const x = rand() * 2048;
      if (Math.abs(x - 1024) < 90) continue;
      g.beginPath();
      g.ellipse(x, 232 - rand() * 14, 8 + rand() * 18, 5 + rand() * 10, 0, 0, TAU);
      g.fill();
    }
    /* skyline, right of the vanishing point */
    for (let i = 0; i < 46; i++) {
      const x = 1130 + rand() * 360;
      const tall = 30 + rand() * rand() * 165 * Math.max(0.25, 1 - Math.abs(x - 1330) / 220);
      const w = 9 + rand() * 17;
      g.fillStyle = '#f00';
      g.fillRect(x, 240 - tall, w, tall);
      if (tall > 120) g.fillRect(x + w / 2 - 1, 228 - tall, 2, 14);
      g.fillStyle = '#ff0';
      for (let wy = 240 - tall + 5; wy < 224; wy += 6) {
        for (let wx = x + 2; wx < x + w - 2; wx += 5) if (rand() < 0.42) g.fillRect(wx, wy, 2, 2.5);
      }
    }
  });
  textures.push(cityTex);
  const city = add(new THREE.Mesh(
    new THREE.PlaneGeometry(1800, 200).translate(0, 90, -700),
    shader(UV_VERT, CITY_FRAG, {
      uniforms: { ...U, uMap: { value: cityTex }, uGlow: { value: 1 }, uMid: { value: 0 } },
      transparent: true,
    }),
  ));
  city.renderOrder = -9;
  const cityU = (city.material as THREE.ShaderMaterial).uniforms;

  const treeTex = canvasTexture(256, 256, (g) => {
    g.fillStyle = g.strokeStyle = '#fff';
    g.lineWidth = 13;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(128, 256);
    g.quadraticCurveTo(122, 200, 130, 130);
    g.moveTo(127, 180);
    g.quadraticCurveTo(100, 160, 84, 128);
    g.moveTo(128, 168);
    g.quadraticCurveTo(160, 150, 178, 126);
    g.stroke();
    const crown: number[][] = [[70, 108, 52, 34], [128, 74, 64, 46], [188, 104, 54, 36], [120, 112, 70, 32], [96, 72, 40, 30], [166, 72, 38, 28]];
    for (const [x, y, rx, ry] of crown) {
      g.beginPath();
      g.ellipse(x, y, rx, ry, 0, 0, TAU);
      g.fill();
    }
  });
  textures.push(treeTex);
  const TREES = 46;
  const TREE_SPAN = 644; /* 23 per side × 28 m */
  const trees = instanced(
    new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0),
    shader(TREE_VERT, TREE_FRAG, { uniforms: { ...U, uMap: { value: treeTex } } }),
    TREES,
  );
  const treeX = new Float32Array(TREES), treeS = new Float32Array(TREES), treeZ = new Float32Array(TREES);
  for (let i = 0; i < TREES; i++) {
    const left = i % 2 === 0;
    treeX[i] = left ? -(21 + rand() * 20) : 18 + rand() * 34;
    treeS[i] = (left ? 10 : 8) + rand() * 6;
    treeZ[i] = (i >> 1) * 28 + rand() * 14;
  }

  /* ---------------- road, rails, markers ---------------- */
  const road = add(new THREE.Mesh(
    new THREE.PlaneGeometry(90, 900).rotateX(-Math.PI / 2).translate(0, 0, -420),
    shader(WORLD_VERT, ROAD_FRAG, {
      uniforms: { ...U, uSwell: { value: 0 }, uShimmer: { value: 0 } },
    }),
  ));
  const roadU = (road.material as THREE.ShaderMaterial).uniforms;

  const railParts: THREE.BufferGeometry[] = [];
  for (const x of [-17.4, -7.75, 7.75]) {
    railParts.push(
      box(0.1, 0.2, 900, x, 0.82, -420, [0.012, 0.011, 0.022]),
      box(0.08, 0.14, 900, x, 0.45, -420, [0.008, 0.007, 0.016]),
      box(0.04, 0.025, 900, x, 0.93, -420, [0.11, 0.05, 0.024]),
    );
  }
  add(new THREE.Mesh(merge(railParts), new THREE.MeshBasicMaterial({ vertexColors: true })));

  const MARKERS = 120; /* 40 per rail × 7 m */
  const posts = instanced(
    merge([box(0.14, 0.95, 0.14, 0, 0.47, 0, [0.009, 0.008, 0.018])]),
    new THREE.MeshBasicMaterial({ vertexColors: true }),
    MARKERS,
  );
  const markers = instanced(new THREE.BoxGeometry(0.07, 0.19, 0.55), new THREE.MeshBasicMaterial(), MARKERS);
  const markerMat = markers.material as THREE.MeshBasicMaterial;

  /* ---------------- streetlights ---------------- */
  const armCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0, 6.4, 0), new THREE.Vector3(0.05, 7.75, 0), new THREE.Vector3(1.6, 7.7, 0),
  );
  const poles = instanced(
    merge([
      part(new THREE.CylinderGeometry(0.075, 0.12, 6.4, 8).translate(0, 3.2, 0), [0.022, 0.016, 0.03]),
      part(new THREE.TubeGeometry(armCurve, 12, 0.065, 6), [0.04, 0.022, 0.028]),
      box(0.035, 6.2, 0.04, 0.11, 3.3, 0, [0.2, 0.08, 0.025]),
    ]),
    new THREE.MeshBasicMaterial({ vertexColors: true }),
    MAX_LAMPS * 2,
  );
  const heads = instanced(new THREE.BoxGeometry(0.95, 0.17, 0.42), new THREE.MeshBasicMaterial(), MAX_LAMPS * 2);
  const headMat = heads.material as THREE.MeshBasicMaterial;

  /* ---------------- gantries ---------------- */
  const steel: RGB = [0.018, 0.02, 0.032];
  const trussParts: THREE.BufferGeometry[] = [
    box(0.28, 10, 0.28, -7.95, 5, 0, steel),
    box(0.28, 10, 0.28, 8.1, 5, 0, steel),
    box(16.3, 0.14, 0.14, 0.07, 9.3, -0.3, steel),
    box(16.3, 0.14, 0.14, 0.07, 10, -0.3, steel),
    box(0.1, 0.7, 0.1, -2.6, 8.95, 0, steel),
    box(0.1, 0.7, 0.1, 6.1, 8.95, 0, steel),
  ];
  for (let i = 0; i < 14; i++) {
    const x = -7.4 + i * 1.14;
    trussParts.push(part(new THREE.BoxGeometry(1.33, 0.07, 0.07).rotateZ(i % 2 ? 0.55 : -0.55).translate(x, 9.65, -0.3), steel));
  }
  const trusses = instanced(merge(trussParts), new THREE.MeshBasicMaterial({ vertexColors: true }), GANTRIES);
  const signLampGeo = merge([
    box(1.1, 0.09, 0.3, -0.7, 9.02, 0.55, [2.2, 1.9, 1.4]),
    box(1.1, 0.09, 0.3, 4.2, 9.02, 0.55, [2.2, 1.9, 1.4]),
  ]);
  const signLamps = instanced(signLampGeo, new THREE.MeshBasicMaterial({ vertexColors: true }), GANTRIES);
  const signGeo = new THREE.PlaneGeometry(13.2, 4.2);
  const signs: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  const signCanvas: HTMLCanvasElement[] = [];
  const signTex: THREE.CanvasTexture[] = [];
  const signHead = ['', '', ''];
  const signBadge = ['', '', ''];
  const signSub = [false, false, false];
  const signPainted = [false, false, false];
  const slotKey = ['', '', ''];
  const slotZ = [-150, -150, -150];
  const slotStartTime = [0, 0, 0];
  const slotActive = [false, false, false];
  const READ_Z = -24;
  const MIN_GANTRY_GAP = 28;
  const RELEASE_Z = 10;
  const activeIndices: number[] = [];
  for (let i = 0; i < GANTRIES; i++) {
    const tex = canvasTexture(1024, 326, () => {});
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    signCanvas.push(tex.image as HTMLCanvasElement);
    signTex.push(tex);
    textures.push(tex);
    signs.push(add(new THREE.Mesh(signGeo, new THREE.MeshBasicMaterial({ map: tex, transparent: true }))));
  }

  /* ---------------- vehicles ---------------- */
  const carMat = shader(CAR_VERT, CAR_FRAG, { side: THREE.DoubleSide });
  const lightMat = () => new THREE.MeshBasicMaterial({ vertexColors: true });

  /* sleek GT coupe */
  const HERO_PAINT: RGB = [0.0065, 0.0045, 0.009];
  const GLASS: RGB = [0.003, 0.004, 0.011];
  const CHROME: RGB = [0.09, 0.075, 0.08];
  const exhaust = [-0.68, -0.48, 0.48, 0.68].map((x) => part(new THREE.TorusGeometry(0.075, 0.018, 6, 14).translate(x, 0.42, 2.37), CHROME));
  const heroBody = merge([
    shell(
      [[-2.2, 0.34], [-2.27, 0.74], [-2.16, 0.98], [-1.6, 1.0], [-0.75, 1.31], [0.1, 1.33], [1.0, 0.97], [1.95, 0.8], [2.28, 0.55], [2.2, 0.32]],
      1.96, 0.96, 0.62, HERO_PAINT,
    ),
    quad([-0.73, 1.05, 1.66], [0.73, 1.05, 1.66], [0.6, 1.345, 0.82], [-0.6, 1.345, 0.82], GLASS),
    quad([-0.7, 1.04, -1.02], [0.7, 1.04, -1.02], [0.58, 1.37, -0.18], [-0.58, 1.37, -0.18], GLASS),
    box(1.3, 0.24, 0.05, 0, 0.68, 2.35, [0.002, 0.002, 0.004]),
    box(1.75, 0.2, 0.08, 0, 0.42, 2.31, [0.0025, 0.002, 0.004]),
    box(0.26, 0.14, 0.2, -1.1, 1.03, -0.75, HERO_PAINT),
    box(0.26, 0.14, 0.2, 1.1, 1.03, -0.75, HERO_PAINT),
    ...exhaust,
  ]);
  const hero = add(new THREE.Mesh(heroBody, carMat));
  const RUBY: RGB = [1, 0.018, 0.055]; /* #FF2442 */
  const tail: RGB = [RUBY[0] * 2.3, RUBY[1] * 2.3, RUBY[2] * 2.3];
  const heroLightParts = [box(1.62, 0.045, 0.05, 0, 0.86, 2.37, tail), box(0.3, 0.03, 0.05, 0, 0.99, 2.3, tail)];
  for (const s of [-1, 1]) {
    heroLightParts.push(
      box(0.42, 0.045, 0.05, s * 0.64, 0.735, 2.375, tail),
      box(0.05, 0.17, 0.05, s * 0.85, 0.8, 2.375, tail),
    );
  }
  const heroLights = add(new THREE.Mesh(merge(heroLightParts), lightMat()));
  const heroLightMat = heroLights.material as THREE.MeshBasicMaterial;
  const heroWheels = instanced(
    merge([
      wheelGeo(0, 0, 0.36).translate(0, -0.36, 0),
      box(0.32, 0.5, 0.06, 0, 0, 0, CHROME),
      box(0.32, 0.06, 0.5, 0, 0, 0, CHROME),
    ]),
    shader(CAR_VERT, CAR_FRAG),
    4,
  );
  /* the instanced car shader needs a tint attribute even when unused */
  heroWheels.geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(12), 3));

  /* traffic sedan */
  const trafficBody = merge([
    shell(
      [[-2.1, 0.32], [-2.15, 0.88], [-1.95, 1.05], [-1.35, 1.08], [-0.85, 1.47], [0.45, 1.48], [1.2, 1.05], [1.95, 0.9], [2.15, 0.65], [2.1, 0.32]],
      1.86, 1.04, 0.42, [0.05, 0.02, 0.02],
    ),
    quad([-0.68, 1.12, 1.45], [0.68, 1.12, 1.45], [0.6, 1.46, 1.02], [-0.6, 1.46, 1.02], GLASS),
    quad([-0.7, 1.12, -1.22], [0.7, 1.12, -1.22], [0.6, 1.47, -0.62], [-0.6, 1.47, -0.62], GLASS),
    box(1.55, 0.22, 0.06, 0, 0.45, 2.21, [0.003, 0.003, 0.005]),
    wheelGeo(-0.82, 1.35, 0.34), wheelGeo(0.82, 1.35, 0.34), wheelGeo(-0.82, -1.35, 0.34), wheelGeo(0.82, -1.35, 0.34),
  ]);
  const tintAttr = new THREE.InstancedBufferAttribute(new Float32Array(CARS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  trafficBody.setAttribute('aTint', tintAttr);
  const traffic = instanced(trafficBody, carMat.clone(), CARS);
  (traffic.material as THREE.ShaderMaterial).uniforms = U;
  const TINTS = [[0.22, 0.19, 0.2], [0.05, 0.006, 0.012], [0.008, 0.01, 0.024], [0.045, 0.045, 0.06]];
  const trafficLightGeo = merge([
    box(0.5, 0.11, 0.05, -0.55, 0.84, 2.24, tail),
    box(0.5, 0.11, 0.05, 0.55, 0.84, 2.24, tail),
    box(0.4, 0.11, 0.05, -0.55, 0.7, -2.23, [2.6, 2.1, 1.4]),
    box(0.4, 0.11, 0.05, 0.55, 0.7, -2.23, [2.6, 2.1, 1.4]),
  ]);
  const trafficLights = instanced(trafficLightGeo, lightMat(), CARS);

  const groundPlane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shadows = instanced(
    groundPlane,
    shader(SHADOW_VERT, SHADOW_FRAG, { transparent: true, depthWrite: false }),
    CARS + 1,
  );

  /* wet-road reflection streaks: 2 per car + 2 for the hero + 1 per oncoming */
  const DECALS = CARS * 2 + 3 + ONCOMING_SLOTS;
  const decalGeo = groundPlane.clone();
  const decalColor = new THREE.InstancedBufferAttribute(new Float32Array(DECALS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  decalGeo.setAttribute('aColor', decalColor);
  const decals = instanced(decalGeo, addMat(DECAL_VERT, DECAL_FRAG), DECALS);

  /* soft halos around every light source */
  const GLOWS = MAX_LAMPS * 2 + CARS * 2 + ONCOMING_SLOTS * 2 + 3;
  const glowPos = new THREE.BufferAttribute(new Float32Array(GLOWS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const glowCol = new THREE.BufferAttribute(new Float32Array(GLOWS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const glowSize = new THREE.BufferAttribute(new Float32Array(GLOWS), 1).setUsage(THREE.DynamicDrawUsage);
  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', glowPos);
  glowGeo.setAttribute('aColor', glowCol);
  glowGeo.setAttribute('aSize', glowSize);
  add(new THREE.Points(glowGeo, addMat(GLOW_VERT, GLOW_FRAG)));

  /* ---------------- tunnel ---------------- */
  const arch: number[][] = [[-8.2, 0], [-8.2, 4.5]];
  for (let i = 1; i < 16; i++) {
    const a = Math.PI - (i / 16) * Math.PI;
    arch.push([Math.cos(a) * 8.2, 4.5 + Math.sin(a) * 2.8]);
  }
  arch.push([8.2, 4.5], [8.2, 0]);
  const shellVerts: number[] = [];
  for (let i = 0; i < arch.length - 1; i++) {
    const [ax, ay] = arch[i], [bx, by] = arch[i + 1];
    shellVerts.push(ax, ay, 0, bx, by, 0, bx, by, -1, ax, ay, 0, bx, by, -1, ax, ay, -1);
  }
  const shellGeo = new THREE.BufferGeometry();
  shellGeo.setAttribute('position', new THREE.Float32BufferAttribute(shellVerts, 3));
  const tunnelMat = shader(WORLD_VERT, TUNNEL_FRAG, {
    uniforms: { ...U, uStyle: { value: 0 } }, side: THREE.DoubleSide,
  });
  const tunnel = add(new THREE.Mesh(shellGeo, tunnelMat));

  const face = new THREE.Shape([
    new THREE.Vector2(-60, 0), new THREE.Vector2(-60, 12), new THREE.Vector2(-30, 19), new THREE.Vector2(-8, 13),
    new THREE.Vector2(14, 17), new THREE.Vector2(40, 11), new THREE.Vector2(60, 14), new THREE.Vector2(60, 0),
    new THREE.Vector2(8.2, 0),
    ...arch.slice().reverse().slice(1, -1).map(([x, y]) => new THREE.Vector2(x, y)),
    new THREE.Vector2(-8.2, 0),
  ]);
  const portalGeo = new THREE.ShapeGeometry(face);
  const portalMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.0045, 0.004, 0.009), side: THREE.DoubleSide });
  const rimGeo = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(arch.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, 'catmullrom', 0.05), 64, 0.13, 5,
  );
  const rimMat = new THREE.MeshBasicMaterial();
  const portals = [0, 1].map(() => {
    const p = add(new THREE.Mesh(portalGeo, portalMat));
    const r = new THREE.Mesh(rimGeo, rimMat);
    r.position.z = 0.1;
    p.add(r);
    return p;
  });
  const LIGHT_PAIRS = 30;
  const tunnelLights = instanced(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), LIGHT_PAIRS * 2);
  const tunnelLightMat = tunnelLights.material as THREE.MeshBasicMaterial;
  const TUNNEL_COLORS = [
    new THREE.Color('#FFA84D'), new THREE.Color('#F2F5FF'), new THREE.Color('#FF9436'),
  ];

  /* ---------------- post ---------------- */
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), TIER.balanced.bloom, 0.42, 0.9);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  /* ---------------- frame state (pre-allocated) ---------------- */
  const dummy = new THREE.Object3D();
  const lampColor = new THREE.Color();
  const input: DirectorInput = {
    isPlaying: false, section: 'verse', recipe: 'original', playbackRate: 1, reverbMix: 0, bassBoost: 0,
    reactivity: 1, subBass: 0, bass: 0, mid: 0, high: 0, maxTraffic: 4,
  };
  const eqTarget = new Float32Array(EQ_COLUMNS);
  const eq = new Float32Array(EQ_COLUMNS);
  const eqPeak = new Float32Array(EQ_COLUMNS);
  const eqHold = new Float32Array(EQ_COLUMNS);

  let quality: QualityTier | null = null;
  let width = 0, height = 0, pixelRatio = 1, needsResize = true;
  let mode: HighwayCameraMode = propsRef.current.cameraMode ?? 'cockpit';
  let fade = 1; /* 0 → 1 progress of the camera dip */
  let pendingMode = mode;
  let drift = 0, wheelSway = 0, wheelRoll = 0, tach = 0.1, overlayClock = 1;

  const place = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0, rx = 0) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(rx, ry, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  };
  const setGlow = (i: number, x: number, y: number, z: number, size: number, r: number, g: number, b: number) => {
    const p = glowPos.array as Float32Array, c = glowCol.array as Float32Array;
    p[i * 3] = x; p[i * 3 + 1] = y; p[i * 3 + 2] = z;
    c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b;
    glowSize.array[i] = size;
  };
  const setDecal = (i: number, x: number, zNear: number, w: number, len: number, r: number, g: number, b: number) => {
    place(decals, i, x, 0.012 + i * 0.0002, zNear + len * 0.5 - len * 0.12, w, 1, len);
    const c = decalColor.array as Float32Array;
    c[i * 3] = r; c[i * 3 + 1] = g; c[i * 3 + 2] = b;
  };
  /** True when a world z sits inside the tunnel (with margin). */
  const hidden = (s: DirectorState, z: number, m: number) =>
    s.tunnel.active && z < s.tunnel.startZ + m && z > s.tunnel.startZ - s.tunnel.length - m;

  /* ---------------- quality + resize + camera framing ---------------- */
  function frameCamera() {
    if (!width || !height) return;
    const aspect = width / height;
    camera.aspect = aspect;
    const base = mode === 'chase' ? 48 : 56;
    /* keep the lanes in view on narrow panels */
    camera.fov = aspect >= 1.5
      ? base
      : Math.min(80, THREE.MathUtils.radToDeg(2 * Math.atan((Math.tan(THREE.MathUtils.degToRad(base / 2)) * 1.5) / aspect)));
    const horizon = mode === 'chase' ? height * 0.52 : Math.min(height * 0.52, cockpit.dashTop() - height * 0.17);
    camera.setViewOffset(width, height, 0, height / 2 - horizon, width, height);
    camera.updateProjectionMatrix();
    U.uScale.value = (height * pixelRatio) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    cockpit.root.style.display = mode === 'cockpit' ? 'block' : 'none';
    hero.visible = heroLights.visible = heroWheels.visible = mode === 'chase';
  }
  function applyResize() {
    needsResize = false;
    width = container.clientWidth;
    height = container.clientHeight;
    if (!width || !height) return;
    const tier = TIER[quality ?? 'balanced'];
    pixelRatio = Math.min(window.devicePixelRatio || 1, tier.dpr);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(width, height);
    cockpit.resize(width, height, pixelRatio);
    overlayClock = 1;
    frameCamera();
  }

  /* ---------------- LED EQ ---------------- */
  function updateEq(dt: number, s: DirectorState) {
    const props = propsRef.current;
    const e = props.energyRef.current;
    const bins = props.isPlaying ? e.bins : undefined;
    const n = bins ? bins.length : 0;
    for (let k = 0; k < EQ_COLUMNS; k++) {
      let v = 0;
      if (n > 96) {
        const lo = Math.floor(Math.pow(n * 0.8, k / EQ_COLUMNS));
        const hi = Math.max(lo, Math.floor(Math.pow(n * 0.8, (k + 1) / EQ_COLUMNS)) - 1);
        for (let j = Math.min(n - 1, lo); j <= Math.min(n - 1, hi); j++) v = Math.max(v, bins![j]);
      } else if (n > 1) {
        const a = Math.floor((k / EQ_COLUMNS) * n);
        const b = Math.max(a + 1, Math.floor(((k + 1) / EQ_COLUMNS) * n));
        for (let j = a; j < b && j < n; j++) v = Math.max(v, bins![j]);
      } else if (props.isPlaying) {
        const f = k / (EQ_COLUMNS - 1);
        v = (s.bass * Math.max(0, 1 - f * 2.4) + s.mid * Math.max(0, 1 - Math.abs(f - 0.45) * 2.4) + s.high * Math.max(0, f * 1.6 - 0.6))
          * (0.75 + 0.25 * Math.sin(s.time * 5 + k * 1.7));
      }
      eqTarget[k] = v > 0 ? Math.min(1, Math.pow(v, 0.8) * 1.3 * s.eqFill * (props.trackContext?.reactivity ?? 1)) : 0;
      const to = eqTarget[k];
      eq[k] += (to - eq[k]) * (1 - Math.exp(-dt / (to > eq[k] ? 0.035 : 0.28)));
      if (eq[k] >= eqPeak[k]) {
        eqPeak[k] = eq[k];
        eqHold[k] = 0.35;
      } else if (eqHold[k] > 0) eqHold[k] -= dt;
      else eqPeak[k] = Math.max(eq[k], eqPeak[k] - dt * 0.55);
    }
  }

  /* ---------------- gantry text ---------------- */
  function updateSign(i: number, headline: string, badge: string, sub: boolean) {
    if (signPainted[i] && signHead[i] === headline && signBadge[i] === badge && signSub[i] === sub) return;
    signHead[i] = headline;
    signBadge[i] = badge;
    signSub[i] = sub;
    signPainted[i] = true;
    paintSign(signCanvas[i], headline, badge, sub);
    signTex[i].needsUpdate = true;
  }
  const BADGES: Record<HighwaySection, string> = {
    intro: 'INTRO ↗', verse: 'VERSE ↗', chorus: 'CHORUS ↗', bridge: 'BRIDGE ↗', inst: 'INST ↗', outro: 'EXIT · OUTRO ↗',
  };

  /* ---------------- per-frame ---------------- */
  function update(dt: number) {
    const props = propsRef.current;
    const q = props.quality ?? 'balanced';
    if (q !== quality) {
      quality = q;
      bloom.strength = TIER[q].bloom;
      needsResize = true;
    }
    if (needsResize) applyResize();
    const tier = TIER[q];

    /* camera mode: dip, swap at the darkest point, lift */
    const wantMode = props.cameraMode ?? 'cockpit';
    if (wantMode !== pendingMode) {
      pendingMode = wantMode;
      if (fade >= 1) fade = 0;
    }
    if (fade < 1) {
      fade = Math.min(1, fade + dt / 0.45);
      if (fade >= 0.5 && mode !== pendingMode) {
        mode = pendingMode;
        frameCamera();
      }
      veil.style.opacity = String(Math.sin(Math.PI * fade));
    } else if (mode !== pendingMode) fade = 0;

    const ctx = props.trackContext;
    const e = props.energyRef.current;
    const section = props.section ?? 'verse';
    input.isPlaying = props.isPlaying;
    input.section = section;
    input.recipe = ctx?.recipeMood ?? 'original';
    input.playbackRate = ctx?.playbackRate ?? 1;
    input.reverbMix = ctx?.reverbMix ?? 0;
    input.bassBoost = ctx?.bassBoost ?? 0;
    input.reactivity = ctx?.reactivity ?? 1;
    input.subBass = e.subBass;
    input.bass = e.bass;
    input.mid = e.mid;
    input.high = e.high;
    input.maxTraffic = tier.traffic;
    const s = director.step(dt, input);

    const dist = s.distance % WRAP;
    U.uDist.value = dist;
    U.uTime.value = s.time % 3600;
    U.uZenith.value.setRGB(s.zenith[0], s.zenith[1], s.zenith[2], THREE.SRGBColorSpace);
    U.uHorizon.value.setRGB(s.horizon[0], s.horizon[1], s.horizon[2], THREE.SRGBColorSpace);
    lampColor.setRGB(s.lamp[0], s.lamp[1], s.lamp[2], THREE.SRGBColorSpace);
    U.uLamp.value.copy(lampColor);
    U.uGlow.value = s.lampGlow;
    fog.color.copy(U.uHorizon.value).multiplyScalar(0.8);
    skyU.uProgress.value = Math.max(0, Math.min(1, ctx?.progress ?? 0));
    cityU.uGlow.value = s.cityGlow;
    cityU.uMid.value = s.mid;
    roadU.uSwell.value = s.bassSwell;
    roadU.uShimmer.value = s.mid;

    /* ----- tunnel ----- */
    const t = s.tunnel;
    const exitZ = t.startZ - t.length;
    const tunnelColor = TUNNEL_COLORS[t.style];
    U.uTunnelColor.value.copy(tunnelColor);
    U.uTunnel.value.set(t.active ? t.startZ : -9999, t.active ? exitZ : -9999);
    tunnel.visible = portals[0].visible = portals[1].visible = tunnelLights.visible = t.active;
    if (t.active) {
      tunnel.position.z = t.startZ;
      tunnel.scale.z = t.length;
      tunnelMat.uniforms.uStyle.value = t.style;
      portals[0].position.z = t.startZ;
      portals[1].position.z = exitZ;
      rimMat.color.copy(tunnelColor).multiplyScalar(0.55);
      tunnelLightMat.color.copy(tunnelColor).multiplyScalar(t.style === 1 ? 1.5 : 2.1);
      const spacing = 10;
      const first = Math.max(0, Math.floor((t.startZ - 20) / spacing));
      for (let i = 0; i < LIGHT_PAIRS; i++) {
        const z = t.startZ - 5 - (first + i) * spacing;
        const on = z > exitZ + 3 ? 1 : 0;
        for (let side = 0; side < 2; side++) {
          const sign = side ? 1 : -1;
          if (t.style === 0) place(tunnelLights, i * 2 + side, sign * 2.6, 7.02, z, 3.2 * on, 0.1 * on, 0.55 * on);
          else if (t.style === 1) place(tunnelLights, i * 2 + side, sign * 3.6, 6.85, z, 0.16 * on, 0.1 * on, 6.5 * on);
          else place(tunnelLights, i * 2 + side, sign * 8.1, 3.2, z, 0.1 * on, 0.2 * on, 6 * on);
        }
      }
      tunnelLights.instanceMatrix.needsUpdate = true;
    }

    /* ----- spatial drift ----- */
    const sm = props.spatialMode;
    const amp = sm === 'wide' ? 0.75 : sm === '8d' ? 1.0 : sm === '4d' ? 0.45 : 0;
    const rate = sm === '8d' ? 0.42 : 0.23;
    const pan = Math.max(-1, Math.min(1, e.stereoPan || 0));
    const want = props.isPlaying ? amp * (Math.sin(s.time * rate) * 0.85 + pan * 0.15) : 0;
    const prevDrift = drift;
    drift += (want - drift) * (1 - Math.exp(-dt / 1.2));
    const lateral = (drift - prevDrift) / Math.max(dt, 1e-4);

    /* ----- streetlights ----- */
    const loop = tier.lamps * LAMP_SPACING;
    let glow = 0;
    headMat.color.copy(lampColor).multiplyScalar(1.6 + s.lampGlow * 1.5 + s.high * 0.3);
    for (let i = 0; i < MAX_LAMPS; i++) {
      const z = ((i * LAMP_SPACING + s.distance) % loop) - loop + 18;
      const on = i < tier.lamps && !hidden(s, z, 2) ? 1 : 0;
      for (let side = 0; side < 2; side++) {
        const sign = side ? 1 : -1; /* -1 = left */
        const n = i * 2 + side;
        place(poles, n, sign * 8.5, 0, z, on, on, on, sign > 0 ? Math.PI : 0);
        place(heads, n, sign * 6.75, 7.7, z, on, on, on);
        const a = on * s.lampGlow * 0.55;
        setGlow(glow++, sign * 6.75, 7.62, z + 0.3, 4.2, lampColor.r * a, lampColor.g * a, lampColor.b * a);
      }
    }
    poles.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;

    markerMat.color.copy(lampColor).multiplyScalar(0.9 + s.lampGlow * 1.3 + s.high * 0.25);
    const markOff = s.distance % 7;
    for (let i = 0; i < MARKERS; i++) {
      const rail = i % 3;
      const x = rail === 0 ? -7.66 : rail === 1 ? 7.66 : -17.3;
      const z = Math.floor(i / 3) * -7 + 14 + markOff;
      place(posts, i, x + (x > 0 ? 0.12 : -0.12), 0, z);
      place(markers, i, x, 0.68, z);
    }
    posts.instanceMatrix.needsUpdate = markers.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < TREES; i++) {
      const z = ((treeZ[i] + s.distance) % TREE_SPAN) - TREE_SPAN + 20;
      place(trees, i, treeX[i], -0.3, z, treeS[i] * 1.15, treeS[i], 1);
    }
    trees.instanceMatrix.needsUpdate = true;

    /* ----- gantries: spawn-locked SRT lyric gantries or branding ----- */
    const gLoop = GANTRIES * GANTRY_SPACING;
    const showLyricsMode = Boolean(props.showLyrics && section !== 'inst');
    const timedLines = showLyricsMode ? props.lyricCue?.upcomingLines : undefined;
    const liveCueTime = props.getCueTime ? props.getCueTime() : props.lyricCue?.currentTime;
    const useTimedMode = showLyricsMode && Array.isArray(timedLines) && typeof liveCueTime === 'number';

    if (useTimedMode) {
      const effSpeed = Math.max(8, s.speedKmh / 3.6);
      const playbackRate = Math.max(0.25, props.trackContext?.playbackRate ?? 1);
      for (let i = 0; i < GANTRIES; i++) {
        if (slotActive[i]) {
          if (!slotKey[i].startsWith('cue:')) {
            slotActive[i] = false;
            slotKey[i] = '';
          } else {
            slotZ[i] = READ_Z - effSpeed * ((slotStartTime[i] - liveCueTime) / playbackRate);
            if (slotZ[i] > RELEASE_Z) {
              slotActive[i] = false;
              slotKey[i] = '';
            }
          }
        }
      }

      for (let k = 0; k < timedLines.length; k++) {
        const cue = timedLines[k];
        if (!cue || !cue.text) continue;
        const key = `cue:${cue.id !== undefined ? String(cue.id) : `${cue.startTime.toFixed(3)}:${cue.text}`}`;
        let alreadyBound = false;
        for (let i = 0; i < GANTRIES; i++) {
          if (slotActive[i] && slotKey[i] === key) {
            alreadyBound = true;
            break;
          }
        }
        if (alreadyBound) continue;

        const candZ = READ_Z - effSpeed * ((cue.startTime - liveCueTime) / playbackRate);
        if (candZ > RELEASE_Z || candZ < -150) continue;

        let freeSlot = -1;
        for (let i = 0; i < GANTRIES; i++) {
          if (!slotActive[i]) {
            freeSlot = i;
            break;
          }
        }
        if (freeSlot === -1) break;

        slotActive[freeSlot] = true;
        slotKey[freeSlot] = key;
        slotStartTime[freeSlot] = cue.startTime;
        slotZ[freeSlot] = candZ;
        updateSign(freeSlot, cue.text, BADGES[cue.section ?? section], false);
      }

      activeIndices.length = 0;
      for (let i = 0; i < GANTRIES; i++) {
        if (slotActive[i]) activeIndices.push(i);
      }
      activeIndices.sort((a, b) => slotZ[b] - slotZ[a]);
      for (let k = 1; k < activeIndices.length; k++) {
        const nearIdx = activeIndices[k - 1];
        const farIdx = activeIndices[k];
        if (slotZ[farIdx] > slotZ[nearIdx] - MIN_GANTRY_GAP) {
          slotZ[farIdx] = slotZ[nearIdx] - MIN_GANTRY_GAP;
        }
      }

      for (let i = 0; i < GANTRIES; i++) {
        const z = slotZ[i];
        const visibleInRange = slotActive[i] && z >= -145 && z <= RELEASE_Z;
        const show = visibleInRange && !hidden(s, z, 6);
        if (!show) {
          place(trusses, i, 0, 0, -200, 0, 0, 0);
          place(signLamps, i, 0, 0, -200, 0, 0, 0);
          signs[i].visible = false;
          signs[i].scale.setScalar(0);
          continue;
        }
        place(trusses, i, 0, 0, z, 1, 1, 1);
        place(signLamps, i, 0, 0, z, 1, 1, 1);
        signs[i].position.set(1.75, 7.35, z + 0.2);
        signs[i].visible = true;
        signs[i].scale.setScalar(Math.max(0.66, Math.min(1, camera.aspect / 1.2)));
        signs[i].material.opacity = Math.min(1, Math.max(0, (140 + z) / 32));
        signs[i].material.color.setScalar(0.82 + s.lampGlow * 0.08);
      }
    } else {
      const lyrics = showLyricsMode ? props.lyricCue : null;
      for (let i = 0; i < GANTRIES; i++) {
        const z = ((i * GANTRY_SPACING + s.distance) % gLoop) - gLoop + 4;
        slotZ[i] = z;
        const show = !hidden(s, z, 6);
        if (!showLyricsMode) {
          slotActive[i] = false;
          slotKey[i] = 'brand';
          if (!signPainted[i] || signHead[i] !== 'WAVECRAFT EXPRESS') {
            updateSign(i, 'WAVECRAFT EXPRESS', BADGES[section], false);
          }
        } else {
          const ahead = -z < 17 ? 0 : -z < 17 + GANTRY_SPACING ? 1 : -z < 17 + GANTRY_SPACING * 2 ? 2 : 3;
          const isSpawnEdge = z < -gLoop + 26 || !signPainted[i] || slotKey[i] === 'brand';
          if (isSpawnEdge) {
            if (ahead === 1) {
              slotKey[i] = 'fb-1';
              updateSign(i, lyrics?.currentLine || 'WAVECRAFT EXPRESS', BADGES[section], false);
            } else if (ahead === 2) {
              slotKey[i] = 'fb-2';
              updateSign(i, lyrics?.nextLine || 'WAVECRAFT EXPRESS', BADGES[section], Boolean(lyrics?.nextLine));
            } else if (!signPainted[i] || slotKey[i] === 'brand') {
              slotKey[i] = 'fb-0';
              updateSign(i, lyrics?.currentLine || 'WAVECRAFT EXPRESS', BADGES[section], false);
            }
          }
        }
        const on = show ? 1 : 0;
        place(trusses, i, 0, 0, z, on, on, on);
        place(signLamps, i, 0, 0, z, on, on, on);
        signs[i].position.set(1.75, 7.35, z + 0.2);
        signs[i].visible = show;
        signs[i].scale.setScalar(Math.max(0.66, Math.min(1, camera.aspect / 1.2)));
        signs[i].material.opacity = Math.min(1, Math.max(0, (gLoop - 8 + z) / 30));
        signs[i].material.color.setScalar(0.82 + s.lampGlow * 0.08);
      }
    }
    trusses.instanceMatrix.needsUpdate = signLamps.instanceMatrix.needsUpdate = true;

    /* ----- traffic ----- */
    const tailK = s.tailBoost * (0.8 + s.bassSwell * 0.3);
    let decal = 0;
    for (let i = 0; i < CARS; i++) {
      const passing = i === TRAFFIC_SLOTS;
      const car = passing ? null : s.traffic[i];
      const active = passing ? s.overtake.active : car!.active;
      const x = passing ? s.overtake.lane : car!.lane;
      const z = passing ? s.overtake.z : car!.z;
      const on = active && z < 30 ? 1 : 0;
      place(traffic, i, x, 0, z, on, on, on);
      place(trafficLights, i, x, 0, z, on, on, on);
      place(shadows, i, x, 0.008, z, 2.4 * on, 1, 5.4 * on);
      const tint = TINTS[passing ? 3 : car!.tint];
      (tintAttr.array as Float32Array).set(tint, i * 3);
      const refl = on * 0.55 * tailK;
      for (let side = -1; side <= 1; side += 2) {
        setDecal(decal++, x + side * 0.55, z + 2.2, 0.75, 7.5, refl, refl * 0.018, refl * 0.05);
        setGlow(glow++, x + side * 0.55, 0.84, z + 2.35, 1.5, refl * 0.5, refl * 0.009, refl * 0.028);
      }
    }
    for (let i = 0; i < ONCOMING_SLOTS; i++) {
      const c = s.oncoming[i];
      const on = hidden(s, c.z, 0) ? 0 : 1;
      setGlow(glow++, c.lane - 0.6, 0.75, c.z, 2.4, on * 1.6, on * 1.3, on * 0.85);
      setGlow(glow++, c.lane + 0.6, 0.75, c.z, 2.4, on * 1.6, on * 1.3, on * 0.85);
      setDecal(decal++, c.lane, c.z + 1, 2.0, 12, on * 0.22, on * 0.17, on * 0.1);
    }

    /* ----- hero ----- */
    const heroX = LANES.hero + drift;
    const chase = mode === 'chase';
    const bob = Math.sin(s.time * 11.3) * 0.0025 * (s.speedKmh / 100);
    hero.position.set(heroX, bob, 0);
    heroLights.position.copy(hero.position);
    hero.rotation.y = heroLights.rotation.y = -lateral * 0.03;
    const bright = 0.75 + s.bassSwell * 0.4 - s.pausedMix * 0.2;
    heroLightMat.color.setScalar(bright * s.tailBoost);
    for (let i = 0; i < 4; i++) {
      const wx = heroX + (i % 2 ? 0.88 : -0.88);
      place(heroWheels, i, wx, 0.36, i < 2 ? 1.42 : -1.45, 1, 1, 1, 0, wheelRoll);
    }
    wheelRoll = (wheelRoll - (s.speedKmh / 3.6) * dt / 0.36) % TAU;
    heroWheels.instanceMatrix.needsUpdate = true;
    const show = chase ? 1 : 0;
    place(shadows, CARS, heroX, 0.008, 0, 2.6 * show, 1, 5.6 * show);
    const heroRefl = show * 0.8 * bright * s.tailBoost;
    setDecal(decal++, heroX - 0.6, 2.3, 0.85, 6.5, heroRefl, heroRefl * 0.015, heroRefl * 0.045);
    setDecal(decal++, heroX + 0.6, 2.3, 0.85, 6.5, heroRefl, heroRefl * 0.015, heroRefl * 0.045);
    setDecal(decal++, heroX, 1.2, 3.4, 3.4, heroRefl * 0.25, heroRefl * 0.004, heroRefl * 0.012);
    for (let i = -1; i <= 1; i++) {
      const a = show * (i ? 0.16 : 0.07) * bright * s.tailBoost;
      setGlow(glow++, heroX + i * 0.7, 0.83, 2.5, i ? 0.85 : 1.2, a, a * 0.016, a * 0.05);
    }

    traffic.instanceMatrix.needsUpdate = trafficLights.instanceMatrix.needsUpdate = true;
    shadows.instanceMatrix.needsUpdate = decals.instanceMatrix.needsUpdate = true;
    tintAttr.needsUpdate = decalColor.needsUpdate = true;
    glowPos.needsUpdate = glowCol.needsUpdate = glowSize.needsUpdate = true;

    /* ----- camera: fixed distance and FOV, no pumping ----- */
    const vib = Math.sin(s.time * 17) * 0.0035 * (s.speedKmh / 110);
    if (chase) camera.position.set(LANES.hero + drift * 0.55, 2.2, 8.4);
    else camera.position.set(heroX, 1.38 + vib, 0.2);
    sky.position.copy(camera.position);
    city.position.x = camera.position.x;

    /* ----- cockpit ----- */
    updateEq(dt, s);
    const bpm = ctx?.bpm ?? 105;
    const tachTo = props.isPlaying
      ? 0.28 + s.bass * 0.3 + s.subBass * 0.2 + Math.sin((s.time * bpm * TAU) / 240) * 0.012
      : 0.11;
    tach += (tachTo - tach) * (1 - Math.exp(-dt / 0.22));
    wheelSway += (Math.max(-30, Math.min(30, lateral * 60)) - wheelSway) * (1 - Math.exp(-dt / 0.5));
    overlayClock += dt;
    if (!chase && overlayClock >= 1 / 62) {
      overlayClock = 0;
      cockpit.draw(
        s,
        eq,
        eqPeak,
        tach,
        wheelSway,
        vib * 260,
        props.showRearMirror !== false,
        props.showSideMirror !== false,
      );
    }
  }

  /* ---------------- loop + lifecycle ---------------- */
  let raf = 0, last = 0, lost = false, statsAt = 0, frames = 0;
  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min((now - last) / 1000, 0.05) : 1 / 60;
    last = now;
    update(dt);
    if (!width || !height) return;
    renderer.info.reset();
    composer.render(dt);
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
  const onTunnel = () => director.triggerTunnel();
  const onOvertake = () => director.triggerOvertake();
  document.addEventListener('visibilitychange', onVisibility);
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  container.addEventListener('highway:tunnel', onTunnel);
  container.addEventListener('highway:overtake', onOvertake);
  const observer = new ResizeObserver(() => { needsResize = true; });
  observer.observe(container);

  update(1 / 60);
  renderer.compile(scene, camera);
  start();

  return function dispose() {
    stop();
    observer.disconnect();
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    container.removeEventListener('highway:tunnel', onTunnel);
    container.removeEventListener('highway:overtake', onOvertake);

    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>([carMat]);
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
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
    cockpit.dispose();
    veil.remove();
  };
}

/* ------------------------------------------------------------------ */
/* React shell                                                         */
/* ------------------------------------------------------------------ */

export function MidnightHighwayVisualizer(props: MidnightHighwayProps) {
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
      return createHighway(host, propsRef);
    } catch (err) {
      console.warn('MidnightHighwayVisualizer: WebGL unavailable', err);
      host.replaceChildren();
      setFailed(true);
    }
  }, []);

  const { className = 'w-full h-full' } = props;
  return (
    <div className={className} style={{ position: 'relative', overflow: 'hidden', background: '#050816' }}>
      <div ref={hostRef} data-highway-host style={{ position: 'absolute', inset: 0 }} />
      {failed && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#8b93a7', fontSize: 14 }}>
          3D visualizer needs WebGL, which is unavailable here.
        </div>
      )}
      {/* screen-reader copy of what the gantry signs show */}
      <span aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>
        {props.showLyrics ? props.lyricCue?.currentLine : ''}
      </span>
    </div>
  );
}

export default MidnightHighwayVisualizer;
