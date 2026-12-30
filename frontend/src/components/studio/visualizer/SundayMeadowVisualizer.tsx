import { useEffect, useRef, type CSSProperties, type MutableRefObject } from 'react';
import * as THREE from 'three';
import {
  createLyricTimer,
  createMeadowDirector,
  type AudioEnergyFrame,
  type LyricCue,
  type MeadowSection,
  type MeadowTrackContext,
  type Perch,
  type QualityTier,
  type RGB,
  type SpatialMode,
} from './meadowDirector';
import {
  CAT_POSITION,
  DAISY_HEIGHT,
  WALKMAN_POSITION,
  buildButterfly,
  buildCable,
  buildCat,
  buildContactShadow,
  buildLadybug,
  buildWalkman,
  daisyGeometry,
  disposeTree,
  earcupPosition,
  furTexture,
  grassTuftGeometry,
} from './meadowModels';

export type {
  AudioEnergyFrame,
  LyricCue,
  MeadowSection,
  MeadowTrackContext,
  QualityTier,
  RecipeMood,
  SpatialMode,
  TimedLyricLine,
} from './meadowDirector';

export interface SundayMeadowProps {
  energyRef: MutableRefObject<AudioEnergyFrame>;
  isPlaying: boolean;
  /** Accepted for shared interface parity; deliberately unused. */
  accentColor?: string;
  spatialMode: SpatialMode;
  section?: MeadowSection;
  quality?: QualityTier;
  showLyrics?: boolean;
  catAnimations?: boolean;
  characterReactions?: boolean;
  walkmanAnimation?: boolean;
  showButterfly?: boolean;
  floatingPetals?: boolean;
  windAnimation?: boolean;
  reducedMotion?: boolean;
  lyricCue?: LyricCue | null;
  trackContext?: MeadowTrackContext;
  className?: string;
}

const QUALITY = {
  balanced: { grass: 7000, daisies: 240, petals: 20, fireflies: 18, butterflies: 1, dpr: 1.35 },
  high: { grass: 16000, daisies: 520, petals: 45, fireflies: 40, butterflies: 2, dpr: 1.6 },
} as const;

const FIELD = { x0: -12, x1: 13, z0: -11, z1: 8 };
const FOV = 32;
const ELEVATION = (62 * Math.PI) / 180;

// ───────────────────────── shared shader chunks ─────────────────────────

const NOISE = /* glsl */ `
float mHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float mNoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mHash(i), mHash(i + vec2(1,0)), f.x), mix(mHash(i + vec2(0,1)), mHash(i + vec2(1,1)), f.x), f.y);
}
float mFbm(vec2 p){ return mNoise(p) * 0.6 + mNoise(p * 2.1) * 0.28 + mNoise(p * 4.3) * 0.12; }
uniform float uCloudTime;
uniform float uCloudStrength;
float cloudShade(vec2 w){
  float n = mFbm(w * 0.17 + vec2(-uCloudTime * 0.045, -uCloudTime * 0.016));
  return 1.0 - smoothstep(0.46, 0.72, n) * uCloudStrength;
}`;

const WIND = /* glsl */ `
uniform float uWindTime;
uniform float uWindStrength;
uniform vec2 uWindDir;
float windWave(vec2 w){
  vec2 d = normalize(uWindDir);
  float along = dot(w, d);
  float across = w.x * -d.y + w.y * d.x;
  float a = sin(along * 0.85 - uWindTime * 1.9 + sin(across * 0.4) * 1.3);
  float b = sin(along * 2.1 - uWindTime * 3.1 + across * 0.9);
  return a * 0.75 + b * 0.25 + 0.35;
}`;

type Uniforms = Record<string, THREE.IUniform>;

function patch(
  material: THREE.Material,
  uniforms: Uniforms,
  edit: (vs: string, fs: string) => [string, string],
  key: string,
) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    [shader.vertexShader, shader.fragmentShader] = edit(shader.vertexShader, shader.fragmentShader);
  };
  material.customProgramCacheKey = () => key;
}

// ───────────────────────── vegetation builders ─────────────────────────

function seeded(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** <1 inside the flattened resting area around the cat and Walkman. */
function restDistance(x: number, z: number): number {
  const cat = Math.hypot((x - CAT_POSITION.x) / 2.05, (z - CAT_POSITION.z - 0.1) / 2.75);
  const man = Math.hypot((x - WALKMAN_POSITION.x) / 0.95, (z - WALKMAN_POSITION.z) / 1.15);
  const tail = Math.hypot((x - CAT_POSITION.x - 1.2) / 1.0, (z - CAT_POSITION.z - 1.65) / 0.8);
  return Math.min(cat, man, tail);
}

function buildGrass(count: number, uniforms: Uniforms) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
  patch(
    material,
    uniforms,
    (vs, fs) => [
      `varying float vH; varying vec2 vW;\n${WIND}\n` +
        vs.replace(
          '#include <project_vertex>',
          `vec4 wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
           vec2 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
           vH = clamp(position.y / 0.36, 0.0, 1.0);
           float bend = windWave(root) * uWindStrength * vH * vH;
           wp.xz += normalize(uWindDir) * bend * 0.17;
           wp.y -= abs(bend) * 0.04;
           vW = root;
           vec4 mvPosition = viewMatrix * wp;
           gl_Position = projectionMatrix * mvPosition;`,
        ),
      `varying float vH; varying vec2 vW; uniform vec3 uGrassBase; uniform vec3 uGrassTip;\n${NOISE}\n` +
        fs
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
             float patchTone = mFbm(vW * 0.55);
             vec3 tip = uGrassTip * (0.72 + 0.56 * patchTone) * (0.85 + 0.3 * mHash(floor(vW * 9.0)));
             diffuseColor.rgb = mix(uGrassBase * 0.8, tip, vH) * cloudShade(vW);`,
          )
          // double-sided blades must not darken on back faces
          .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'),
    ],
    'meadow-grass',
  );
  const mesh = new THREE.InstancedMesh(grassTuftGeometry(), material, count);
  const rnd = seeded(11);
  const w = FIELD.x1 - FIELD.x0;
  const d = FIELD.z1 - FIELD.z0;
  const cols = Math.ceil(Math.sqrt((count * w) / d));
  const rows = Math.ceil(count / cols);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    // jittered grid: even coverage without visible rows
    const x = FIELD.x0 + (((i % cols) + rnd() * 1.4 - 0.2) / cols) * w;
    const z = FIELD.z0 + ((Math.floor(i / cols) + rnd() * 1.4 - 0.2) / rows) * d;
    const rest = restDistance(x, z);
    const press = THREE.MathUtils.smoothstep(rest, 0.72, 1.15);
    const s = 0.8 + rnd() * 0.55;
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
    dummy.scale.set(s, s * (0.16 + 0.84 * press), s);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.frustumCulled = false;
  return mesh;
}

function buildDaisies(count: number, uniforms: Uniforms) {
  const material = new THREE.MeshStandardMaterial({
    roughness: 0.9, metalness: 0, side: THREE.DoubleSide, vertexColors: true,
  });
  patch(
    material,
    uniforms,
    (vs, fs) => [
      `attribute float aTint; attribute vec3 aPetal; uniform vec3 uBend[2]; uniform vec3 uFlowerTint; varying vec2 vW; varying vec3 vPetal;\n${WIND}\n` +
        vs.replace(
          '#include <project_vertex>',
          `vec4 wp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
           vec2 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
           float sway = windWave(root) * uWindStrength * (0.8 + 0.4 * fract(root.x * 7.13));
           wp.xz += normalize(uWindDir) * sway * 0.085;
           for (int i = 0; i < 2; i++) {
             if (distance(root, uBend[i].xy) < 0.02) {
               float tilt = uBend[i].z;
               wp.y -= tilt * (0.09 + max(0.0, wp.z - root.y) * 0.45);
               wp.z += tilt * 0.05;
             }
           }
           vW = root;
           vPetal = mix(vec3(1.0), aPetal, aTint) * uFlowerTint;
           vec4 mvPosition = viewMatrix * wp;
           gl_Position = projectionMatrix * mvPosition;`,
        ),
      `varying vec2 vW; varying vec3 vPetal;\n${NOISE}\n` +
        fs
          .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= vPetal * cloudShade(vW);')
          .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'),
    ],
    'meadow-daisy',
  );

  const geo = daisyGeometry();
  const mesh = new THREE.InstancedMesh(geo, material, count);
  const rnd = seeded(97);
  const tints = new Float32Array(count * 3);
  const cream = new THREE.Color(0xfff6e6);
  const blush = new THREE.Color(0xf4b6c6);
  const dummy = new THREE.Object3D();
  const placed: { x: number; z: number; s: number }[] = [];
  for (let attempt = 0; placed.length < count && attempt < count * 60; attempt++) {
    // Two thirds cluster in the part of the field most panels can see.
    const near = rnd() < 0.66;
    const x = near ? -7 + rnd() * 15 : FIELD.x0 + rnd() * (FIELD.x1 - FIELD.x0);
    const z = near ? -4.8 + rnd() * 9.4 : FIELD.z0 + rnd() * (FIELD.z1 - FIELD.z0);
    if (restDistance(x, z) < 1.08) continue;
    // keep the lyric area calmer
    if (x > -7 && x < -0.8 && z > -1.8 && z < 1.6 && rnd() < 0.88) continue;
    if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < 0.5)) continue;
    const i = placed.length;
    const s = 0.62 + rnd() * rnd() * 0.75;
    dummy.position.set(x, 0, z);
    dummy.rotation.set((rnd() - 0.5) * 0.2, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.2);
    dummy.scale.set(s, 0.9 + rnd() * 0.25, s);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    (rnd() < 0.34 ? blush : cream).toArray(tints, i * 3);
    placed.push({ x, z, s });
  }
  mesh.count = placed.length;
  geo.setAttribute('aPetal', new THREE.InstancedBufferAttribute(tints, 3));
  mesh.frustumCulled = false;
  return { mesh, placed };
}

// ───────────────────────── particles ─────────────────────────

function buildPoints(count: number, kind: 'petal' | 'firefly', uniforms: Uniforms) {
  const rnd = seeded(kind === 'petal' ? 5 : 23);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));

  const petal = kind === 'petal';
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: petal ? THREE.NormalBlending : THREE.AdditiveBlending,
    vertexShader: petal
      ? /* glsl */ `
        attribute vec4 aSeed; uniform float uTime, uAmount, uScale; varying float vA, vRot, vPink;
        void main(){
          float t = fract(aSeed.x + uTime * (0.018 + aSeed.y * 0.02));
          vec3 p = vec3(-9.0 + t * 19.0, 0.8 + aSeed.z * 1.6 + sin(uTime * 0.7 + aSeed.w * 6.28) * 0.25,
                        -5.0 + aSeed.w * 10.0 + sin(t * 9.0 + aSeed.y * 6.28) * 0.6);
          vA = smoothstep(aSeed.y - 0.15, aSeed.y + 0.05, uAmount) * min(1.0, uAmount * 4.0) * sin(t * 3.14159);
          vRot = uTime * (0.4 + aSeed.z) + aSeed.x * 6.28;
          vPink = step(0.6, aSeed.z);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = uScale * (0.2 + aSeed.y * 0.09) / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`
      : /* glsl */ `
        attribute vec4 aSeed; uniform float uTime, uAmount, uScale; varying float vA, vRot, vPink;
        void main(){
          // bias toward the left and right edges
          float side = aSeed.x < 0.5 ? -1.0 : 1.0;
          float x = side * (1.6 + pow(aSeed.y, 0.6) * 5.6) + 0.4;
          vec3 p = vec3(x + sin(uTime * 0.33 + aSeed.z * 6.28) * 0.5,
                        0.7 + aSeed.w * 1.1 + sin(uTime * 0.8 + aSeed.x * 40.0) * 0.18,
                        -4.0 + aSeed.z * 8.0 + cos(uTime * 0.27 + aSeed.w * 6.28) * 0.5);
          vA = uAmount * (0.55 + 0.45 * sin(uTime * (0.9 + aSeed.w) + aSeed.y * 30.0));
          vRot = 0.0; vPink = 0.0;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = uScale * (0.34 + aSeed.w * 0.2) / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
    fragmentShader: petal
      ? /* glsl */ `
        uniform vec3 uFlowerTint; varying float vA, vRot, vPink;
        void main(){
          vec2 q = gl_PointCoord - 0.5;
          float c = cos(vRot), s = sin(vRot);
          q = mat2(c, -s, s, c) * q;
          float d = length(q * vec2(1.0, 1.9));
          float a = smoothstep(0.46, 0.38, d) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(mix(vec3(1.0, 0.95, 0.86), vec3(0.98, 0.72, 0.79), vPink) * uFlowerTint, a);
        }`
      : /* glsl */ `
        varying float vA;
        void main(){
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = (smoothstep(0.28, 0.08, d) + pow(max(0.0, 1.0 - d), 2.4) * 0.6) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vec3(0.9, 1.0, 0.38), a);
        }`,
  });
  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  return points;
}

// ───────────────────────── styles ─────────────────────────

const rootStyle: CSSProperties = {
  position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: '#2f5522',
};
const vignetteStyle: CSSProperties = {
  position: 'absolute', inset: 0, pointerEvents: 'none',
  background: 'radial-gradient(ellipse at 52% 48%, transparent 55%, rgba(8,18,10,0.38) 100%)',
};
const lyricBoxStyle: CSSProperties = {
  position: 'absolute', pointerEvents: 'none', color: '#fff7e8', opacity: 0, display: 'none',
  fontFamily: 'ui-rounded, "SF Pro Rounded", "Nunito", "Quicksand", "Varela Round", system-ui, sans-serif',
  textShadow: '0 1px 3px rgba(25,35,5,0.75), 0 3px 18px rgba(25,35,5,0.55)',
  overflowWrap: 'break-word', textWrap: 'balance',
};

// ───────────────────────── component ─────────────────────────

export default function SundayMeadowVisualizer(props: SundayMeadowProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const quality: QualityTier = props.quality ?? 'balanced';

  useEffect(() => {
    const root = rootRef.current!;
    const host = hostRef.current!;
    const box = boxRef.current!;
    const lineEl = lineRef.current!;
    const nextEl = nextRef.current!;
    const q = QUALITY[quality];

    // A fresh canvas per mount so losing the context on unmount is always safe.
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%';
    host.appendChild(canvas);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    } catch {
      canvas.remove();
      return; // WebGL unavailable: the plain meadow-green background remains
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.dpr));

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x2f5522);
    const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 90);
    const hemi = new THREE.HemisphereLight();
    const sun = new THREE.DirectionalLight();
    const rim = new THREE.DirectionalLight();
    rim.position.set(0.9, 0.45, -0.8);
    scene.add(hemi, sun, rim);

    const veg: Uniforms = {
      uWindTime: { value: 0 },
      uWindStrength: { value: 0 },
      uWindDir: { value: new THREE.Vector2(1, 0.35) },
      uCloudTime: { value: 0 },
      uCloudStrength: { value: 0.3 },
      uGrassBase: { value: new THREE.Color() },
      uGrassTip: { value: new THREE.Color() },
      uBend: { value: [new THREE.Vector3(999, 999, 0), new THREE.Vector3(999, 999, 0)] },
      uFlowerTint: { value: new THREE.Vector3(1, 1, 1) },
    };

    // ground
    const groundMat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
    patch(
      groundMat,
      veg,
      (vs, fs) => [
        'varying vec2 vW;\n' +
          vs.replace('#include <begin_vertex>', '#include <begin_vertex>\n vW = (modelMatrix * vec4(position, 1.0)).xz;'),
        `varying vec2 vW;\n${NOISE}\n` +
          fs.replace(
            '#include <color_fragment>',
            `#include <color_fragment>
             float broad = mFbm(vW * 0.55);
             float fine = mNoise(vW * vec2(9.0, 7.0));
             diffuseColor.rgb *= (0.62 + 0.62 * broad + 0.28 * (fine - 0.5)) * cloudShade(vW);`,
          ),
      ],
      'meadow-ground',
    );
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 70).rotateX(-Math.PI / 2), groundMat);

    const grass = buildGrass(q.grass, veg);
    const { mesh: daisies, placed } = buildDaisies(q.daisies, veg);
    const fur = furTexture();
    const cat = buildCat(fur);
    const walkman = buildWalkman();
    const sway = { value: 0 };
    const cable = buildCable(sway);
    const shadow = buildContactShadow();
    scene.add(ground, grass, daisies, shadow, cat.catRoot, walkman.walkmanGroup, cable);

    // Butterfly perches: visible daisies around (not under) the cat.
    const perches: Perch[] = placed
      .filter((p) => p.x > -1.6 && p.x < 5.6 && p.z > -3.2 && p.z < 3 && restDistance(p.x, p.z) > 1.12)
      .map((p) => ({ x: p.x, y: DAISY_HEIGHT + 0.14, z: p.z, kind: 'daisy' as const }))
      .slice(0, 24);
    if (!perches.length) perches.push({ x: 4, y: 0.5, z: -1, kind: 'daisy' });
    // first perch: up and to the right of the cat
    perches.sort((a, b) => Math.hypot(a.x - 4.2, a.z + 1) - Math.hypot(b.x - 4.2, b.z + 1));
    const cup = earcupPosition(1);

    const bug = buildLadybug();
    const bugPerch =
      placed.find((p) => p.x > -0.9 && p.x < 0.1 && p.z > 1.6 && p.z < 3) ??
      placed.find((p) => p.x > -2 && p.x < 0.5 && p.z > 1) ?? { x: -0.6, z: 2.6 };
    bug.position.set(bugPerch.x + 0.14, DAISY_HEIGHT + 0.07, bugPerch.z + 0.06);
    bug.rotation.y = 0.8;
    scene.add(bug);

    const first = propsRef.current;
    const director = createMeadowDirector({
      daisyPerches: perches,
      headphonePerch: { x: cup.x, y: cup.y + 0.1, z: cup.z, kind: 'headphone' },
      butterflyCount: q.butterflies,
      mood: first.trackContext?.recipeMood,
      section: first.section,
    });
    const butterflies = director.state.butterflies.map(() => {
      const rig = buildButterfly();
      scene.add(rig.butterflyGroup);
      return rig;
    });

    const petalU: Uniforms = { uFlowerTint: veg.uFlowerTint, uTime: { value: 0 }, uAmount: { value: 0 }, uScale: { value: 1000 } };
    const flyU: Uniforms = { uTime: { value: 0 }, uAmount: { value: 0 }, uScale: { value: 1000 } };
    const petals = buildPoints(q.petals, 'petal', petalU);
    const fireflies = buildPoints(q.fireflies, 'firefly', flyU);
    scene.add(petals, fireflies);

    // ── responsive framing: the camera only translates / dollies, never rotates per frame ──
    const layout = () => {
      const w = Math.max(1, root.clientWidth);
      const h = Math.max(1, root.clientHeight);
      renderer.setSize(w, h, false);
      const aspect = w / h;
      const tan = Math.tan((FOV * Math.PI) / 360);
      const side = w >= 720 && aspect >= 1.15; // lyrics beside the cat, else above it
      let dist: number;
      let tx: number;
      let tz: number;
      if (side) {
        dist = Math.max(14.5, 5.7 / (tan * aspect));
        tx = 0;
        tz = -0.25;
      } else {
        dist = Math.max(14.5, 3.3 / (tan * aspect), 4.6 / tan);
        tx = 2.2;
        tz = -Math.min(2.6, Math.max(0.2, dist * tan - 3.2));
      }
      camera.aspect = aspect;
      camera.position.set(tx, Math.sin(ELEVATION) * dist, tz + Math.cos(ELEVATION) * dist);
      camera.lookAt(tx, 0, tz);
      camera.updateProjectionMatrix();
      const scale = (h * renderer.getPixelRatio()) / (2 * tan);
      petalU.uScale.value = scale;
      flyU.uScale.value = scale;

      const s = box.style;
      s.left = side ? '5%' : '6%';
      s.width = side ? '35%' : '88%';
      s.top = side ? '50%' : '5%';
      s.transform = side ? 'translateY(-50%)' : 'none';
      s.textAlign = side ? 'left' : 'center';
      const size = side ? Math.min(46, Math.max(22, w * 0.03)) : Math.min(28, Math.max(17, w * 0.052));
      lineEl.style.fontSize = `${size}px`;
      nextEl.style.fontSize = `${Math.max(13, size * 0.58)}px`;
    };
    const observer = new ResizeObserver(layout);
    observer.observe(root);
    layout();

    const onStretch = () => director.triggerStretch();
    const onButterfly = () => director.triggerButterfly();
    window.addEventListener('meadow:stretch', onStretch);
    window.addEventListener('meadow:butterfly', onButterfly);

    const lyric = createLyricTimer();
    const setRGB = (c: THREE.Color, v: RGB, k = 1) => c.setRGB(v[0] * k, v[1] * k, v[2] * k, THREE.SRGBColorSpace);
    const restArm = (side: number) => side * 1.22;
    let lastText = '';
    let lastNext = '';
    let shown = false;
    let raf = 0;
    let last = performance.now();
    let statsAt = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const p = propsRef.current;
      const section = p.section ?? 'verse';
      const st = director.update(
        {
          energy: p.energyRef.current,
          isPlaying: p.isPlaying,
          section,
          spatialMode: p.spatialMode,
          trackContext: p.trackContext,
          catAnimations: p.catAnimations ?? true,
          characterReactions: p.characterReactions ?? true,
          walkmanAnimation: p.walkmanAnimation ?? true,
          showButterfly: p.showButterfly ?? true,
          floatingPetals: p.floatingPetals ?? true,
          windAnimation: p.windAnimation ?? true,
          reducedMotion: p.reducedMotion ?? false,
        },
        dt,
      );

      // light & colour
      const pal = st.palette;
      const exp = st.look.exposure * (1 + st.audio.overall * 0.03);
      const warm = st.look.warmth;
      setRGB(hemi.color, pal.hemiSky);
      setRGB(hemi.groundColor, pal.hemiGround);
      hemi.intensity = pal.hemiIntensity * exp;
      setRGB(sun.color, pal.sun);
      sun.color.g *= 1 - warm * 0.08;
      sun.color.b *= 1 - warm * 0.2;
      sun.intensity = pal.sunIntensity * exp;
      sun.position.set(pal.sunDir[0], pal.sunDir[1], pal.sunDir[2]);
      setRGB(rim.color, pal.rim);
      rim.intensity = pal.rimIntensity;
      setRGB(groundMat.color, pal.ground);
      setRGB(veg.uGrassBase.value as THREE.Color, pal.grassBase);
      setRGB(veg.uGrassTip.value as THREE.Color, pal.grassTip);
      (veg.uFlowerTint.value as THREE.Vector3).fromArray(pal.flowerTint);
      veg.uCloudStrength.value = pal.cloudShadow;
      veg.uCloudTime.value = st.cloudTime;
      veg.uWindTime.value = st.wind.time;
      veg.uWindStrength.value = st.wind.strength;
      (veg.uWindDir.value as THREE.Vector2).set(st.wind.dirX, st.wind.dirZ);
      sway.value = Math.sin(st.wind.time * 1.7) * st.wind.strength * 0.07;

      // cat
      const c = st.cat;
      cat.bodyPivot.scale.set(1 + c.breath * 0.008, 1 + c.breath * 0.035, 1 + c.breath * 0.012 + c.stretch * 0.04);
      cat.headPivot.position.z = -0.95 + c.headBob * 0.05 - c.stretch * 0.08 + c.breath * 0.008;
      cat.headPivot.rotation.set(c.headBob * 0.045, 0.06 + c.headRoll * 0.09, -c.headBob * 0.025 - c.headRoll * 0.08);
      cat.earLPivot.rotation.set(c.earL * 0.12, c.earL * 0.3, 0);
      cat.earRPivot.rotation.set(c.earR * 0.12, -c.earR * 0.3, 0);
      cat.headphonesGroup.position.x = c.jitter * Math.sin(st.time * 58) * 0.025;
      // Happy stretch: front paws reach outward and up past the cheeks.
      const armAngle = (side: number) => restArm(side) + side * (c.stretch * 1.05 + c.paw * 0.07);
      cat.armLPivot.rotation.y = armAngle(-1);
      cat.armRPivot.rotation.y = armAngle(1);
      cat.armLPivot.scale.z = cat.armRPivot.scale.z = 1 + c.stretch * 0.32;
      cat.legLPivot.rotation.y = -0.16 - c.stretch * 0.08;
      cat.legRPivot.rotation.y = 0.16 + c.stretch * 0.08;
      cat.legLPivot.scale.z = cat.legRPivot.scale.z = 1 + c.stretch * 0.14;
      cat.tailPivot.rotation.y = c.tail * 0.13;

      // Walkman
      walkman.reelL.rotation.y = -st.reel.angle;
      walkman.reelR.rotation.y = -st.reel.angle;
      walkman.walkmanGroup.position.x = WALKMAN_POSITION.x + Math.sin(st.time * 71) * st.walkmanShake * 0.022;
      if (st.led > 0) walkman.led.color.setRGB(st.led, st.led * 0.55, st.led * 0.08, THREE.SRGBColorSpace);
      else walkman.led.color.setHex(0x3a2414);

      // wildlife & particles
      const bend = veg.uBend.value as THREE.Vector3[];
      st.butterflies.forEach((b, i) => {
        const rig = butterflies[i];
        rig.butterflyGroup.visible = b.visible;
        rig.butterflyGroup.position.set(b.x, b.y, b.z);
        rig.butterflyGroup.rotation.y = b.heading;
        const angle = b.landed ? 0.15 + b.flap * 0.8 : b.flap * 0.95 + 0.15;
        rig.wingL.rotation.z = -angle;
        rig.wingR.rotation.z = angle;
        bend[i].set(b.bendX, b.bendZ, b.bend);
      });
      petalU.uTime.value = st.petalTime;
      petalU.uAmount.value = st.petals;
      petals.visible = st.petals > 0.01;
      flyU.uTime.value = st.fireflyTime;
      flyU.uAmount.value = st.fireflies;
      fireflies.visible = st.fireflies > 0.01;

      // lyrics (DOM only, no React renders)
      const show = (p.showLyrics ?? true) && section !== 'inst';
      const rate = p.trackContext?.playbackRate ?? 1;
      const l = lyric(p.lyricCue, rate, p.isPlaying, dt);
      const visible = show && l.text !== '';
      if (visible !== shown) {
        shown = visible;
        box.style.display = visible ? 'block' : 'none';
      }
      if (visible) {
        if (l.text !== lastText) lineEl.textContent = lastText = l.text;
        if (l.next !== lastNext) nextEl.textContent = lastNext = l.next;
        box.style.opacity = '1';
        lineEl.style.opacity = l.opacity.toFixed(3);
        lineEl.style.transform = `translateY(${p.reducedMotion ? 0 : l.lift.toFixed(2)}px)`;
        nextEl.style.opacity = (0.7 * l.opacity).toFixed(3);
      }

      renderer.render(scene, camera);

      // Lightweight diagnostics for the demo harness and tests.
      if (now - statsAt > 250) {
        statsAt = now;
        root.dataset.drawCalls = String(renderer.info.render.calls);
        root.dataset.triangles = String(renderer.info.render.triangles);
        root.dataset.reelVelocity = st.reel.velocity.toFixed(3);
      }
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener('meadow:stretch', onStretch);
      window.removeEventListener('meadow:butterfly', onButterfly);
      disposeTree(scene);
      fur.dispose();
      root.dataset.disposed = `geometries=${renderer.info.memory.geometries} textures=${renderer.info.memory.textures}`;
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [quality]);

  return (
    <div ref={rootRef} className={props.className} style={rootStyle}>
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      <div style={vignetteStyle} />
      <div ref={boxRef} style={lyricBoxStyle}>
        <div ref={lineRef} style={{ fontWeight: 800, lineHeight: 1.22 }} />
        <div ref={nextRef} style={{ fontWeight: 600, lineHeight: 1.3, marginTop: '0.7em' }} />
      </div>
    </div>
  );
}
