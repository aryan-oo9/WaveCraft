/**
 * Midnight Highway - procedural geometry, materials, shaders and the world
 * that applies director state to them. No external assets.
 * Targets three r160+.
 */
import * as THREE from 'three';
import {
  CameraRig, DirectorState, QualityTier, RGB, TRAFFIC_POOL, clamp, lerp, mod,
} from './midnightHighwayV2Director';

export interface EffectFlags { reflections: boolean; bloom: boolean; fog: boolean; }

type V3 = [number, number, number];
interface Part { g: THREE.BufferGeometry; p?: V3; r?: V3; s?: V3; }

const setColor = (c: THREE.Color, v: RGB) => c.setRGB(v[0], v[1], v[2], THREE.SRGBColorSpace);

// ------------------------------------------------------------ geometry utils

/** Merge transformed primitives into one non-indexed geometry. Consumes the inputs. */
function merge(parts: Part[]): THREE.BufferGeometry {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const pos = new THREE.Vector3(), scl = new THREE.Vector3();
  const positions: number[] = [], normals: number[] = [];
  const used = new Set<THREE.BufferGeometry>();
  for (const part of parts) {
    const g = part.g.index ? part.g.toNonIndexed() : part.g.clone();
    q.setFromEuler(e.set(...(part.r ?? [0, 0, 0])));
    m.compose(pos.set(...(part.p ?? [0, 0, 0])), q, scl.set(...(part.s ?? [1, 1, 1])));
    g.applyMatrix4(m);
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i++) { positions.push(p[i]); normals.push(n[i]); }
    g.dispose();
    used.add(part.g);
  }
  used.forEach((g) => g.dispose());
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return out;
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, n: number, open = false) => new THREE.CylinderGeometry(rt, rb, h, n, 1, open);

/** Loft closed cross-sections along Z (stations ordered front to rear, ring counter-clockwise seen from +Z). */
function loft(stations: number[], ring: (z: number) => number[][]): THREE.BufferGeometry {
  const positions: number[] = [], index: number[] = [];
  const rings = stations.map(ring);
  const n = rings[0].length;
  rings.forEach((r, i) => r.forEach(([x, y]) => positions.push(x, y, stations[i])));
  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < n; j++) {
      const a = i * n + j, b = i * n + ((j + 1) % n), c = a + n, d = b + n;
      index.push(a, b, d, a, d, c);
    }
  }
  // end caps with their own vertices so the edges stay crisp
  for (const end of [0, stations.length - 1]) {
    const base = positions.length / 3;
    let cx = 0, cy = 0;
    for (const [x, y] of rings[end]) { cx += x / n; cy += y / n; positions.push(x, y, stations[end]); }
    positions.push(cx, cy, stations[end]);
    for (let j = 0; j < n; j++) {
      const a = base + j, b = base + ((j + 1) % n);
      if (end === 0) index.push(base + n, b, a);
      else index.push(base + n, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Piecewise-linear profile from [z, value] keys. */
function profile(keys: number[][]) {
  return (z: number) => {
    if (z <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      if (z <= keys[i][0]) {
        const t = (z - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]);
        return lerp(keys[i - 1][1], keys[i][1], t);
      }
    }
    return keys[keys.length - 1][1];
  };
}

interface Shell {
  half: number; // half length
  width: number[][]; belt: number[][]; deck: number[][]; low: number[][];
  wheels: number[]; arch: number; wheelR: number;
  /** [z, bottom half width, top half width, bottom y, top y] */
  canopy: number[][];
  roof: [number, number];
}

function bodyShell(s: Shell, segments: number) {
  const w = profile(s.width), belt = profile(s.belt), deck = profile(s.deck), low = profile(s.low);
  const stations: number[] = [];
  for (let i = 0; i <= segments; i++) stations.push(-s.half + (2 * s.half * i) / segments);
  const body = loft(stations, (z) => {
    let bottom = low(z);
    for (const wz of s.wheels) {
      const d = z - wz;
      if (Math.abs(d) < s.arch) bottom = Math.max(bottom, s.wheelR + Math.sqrt(s.arch * s.arch - d * d));
    }
    const hw = w(z), b = belt(z), top = deck(z);
    bottom = Math.min(bottom, b - 0.07);
    const right = [
      [hw * 0.82, bottom], [hw * 0.97, Math.min(bottom + 0.07, b - 0.05)], [hw, lerp(bottom, b, 0.55)],
      [hw * 0.985, b - 0.04], [hw * 0.9, b], [hw * 0.62, lerp(b, top, 0.8)],
    ];
    const left = right.slice().reverse().map(([x, y]) => [-x, y]);
    return [[0, bottom], ...right, [0, top], ...left];
  });
  const c = (col: number) => profile(s.canopy.map((k) => [k[0], k[col]]));
  const wb = c(1), wt = c(2), yb = c(3), yt = c(4);
  const zs = s.canopy.map((k) => k[0]);
  const glass = loft(zs, (z) => [[-wb(z), yb(z)], [wb(z), yb(z)], [wt(z), yt(z)], [0, yt(z) + 0.035], [-wt(z), yt(z)]]);
  const roofZ = [s.roof[0], (s.roof[0] + s.roof[1]) / 2, s.roof[1]];
  const roof = loft(roofZ, (z) => [
    [-wt(z) - 0.012, yt(z) - 0.008], [0, yt(z) + 0.012], [wt(z) + 0.012, yt(z) - 0.008], [0, yt(z) + 0.052],
  ].sort((p, q) => Math.atan2(p[1] - yt(z) - 0.02, p[0]) - Math.atan2(q[1] - yt(z) - 0.02, q[0])));
  // rear pillars running down the fastback edges
  const rearZ = [s.roof[1], ...zs.filter((z) => z > s.roof[1])];
  const pillars = [-1, 1].map((side) =>
    loft(rearZ, (z) => {
      const x = side * wt(z), y = yt(z);
      return [[x - 0.05, y - 0.03], [x + 0.05, y - 0.03], [x + 0.04, y + 0.03], [x - 0.04, y + 0.03]];
    }),
  );
  return { body, glass, roof, pillars };
}

const HERO: Shell = {
  half: 2.3,
  width: [[-2.3, 0.72], [-2.0, 0.93], [-1.45, 1.01], [-0.6, 0.94], [0.4, 0.95], [1.35, 1.08], [1.9, 1.04], [2.3, 0.93]],
  belt: [[-2.3, 0.54], [-2.0, 0.68], [-1.45, 0.85], [-0.7, 0.83], [0.5, 0.84], [1.4, 0.94], [2.0, 0.93], [2.3, 0.86]],
  deck: [[-2.3, 0.57], [-1.45, 0.86], [-0.75, 0.88], [0.5, 0.86], [1.6, 0.98], [2.1, 0.96], [2.3, 0.9]],
  low: [[-2.3, 0.34], [-2.0, 0.23], [1.9, 0.25], [2.3, 0.42]],
  wheels: [-1.45, 1.4], arch: 0.43, wheelR: 0.36,
  canopy: [[-0.85, 0.79, 0.6, 0.84, 0.87], [-0.15, 0.82, 0.62, 0.82, 1.29], [0.45, 0.82, 0.61, 0.83, 1.32], [0.95, 0.8, 0.55, 0.89, 1.22], [1.65, 0.68, 0.46, 0.94, 0.99]],
  roof: [-0.17, 0.55],
};

// ------------------------------------------------------------ textures

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function radialTexture(inner: string, mid: string) {
  const [c, ctx] = canvas(64, 64);
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, inner);
  g.addColorStop(0.4, mid);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function grainTexture() {
  const [c, ctx] = canvas(256, 256);
  const img = ctx.createImageData(256, 256);
  let seed = 7;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const v = 90 + (seed % 120) + (seed % 97 === 0 ? 45 : 0);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function signTexture(route: string, place: string, detail: string) {
  const [c, ctx] = canvas(512, 192);
  ctx.fillStyle = '#0f4a3c'; ctx.fillRect(0, 0, 512, 192);
  ctx.strokeStyle = '#dfe8e2'; ctx.lineWidth = 6; ctx.strokeRect(10, 10, 492, 172);
  ctx.fillStyle = '#e9eee9';
  ctx.font = 'bold 34px sans-serif'; ctx.fillText(route, 32, 62);
  ctx.font = 'bold 50px sans-serif'; ctx.fillText(place, 32, 120, 448);
  ctx.font = '30px sans-serif'; ctx.fillText(detail, 32, 164, 448);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 24, 12), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 vP; void main(){ float h=normalize(vP).y;
      vec3 c=mix(vec3(0.02,0.02,0.03), vec3(0.28,0.30,0.45), smoothstep(-0.1,0.05,h));
      c=mix(c, vec3(0.04,0.06,0.14), smoothstep(0.05,0.8,h));
      gl_FragColor=vec4(c,1.0); }`,
  })));
  const strip = box(1.2, 0.1, 7);
  const mat = new THREE.MeshBasicMaterial();
  mat.color.setRGB(4, 3.1, 2.1);
  for (const [x, y, z] of [[-6, 9, -2], [6, 9, 4], [0, 11, -9]]) {
    const m = new THREE.Mesh(strip, mat);
    m.position.set(x, y, z);
    scene.add(m);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0.03);
  pmrem.dispose();
  disposeTree(scene);
  return target;
}

export function disposeTree(root: THREE.Object3D) {
  const done = new Set<{ dispose(): void }>();
  const drop = (d: { dispose(): void } | null | undefined) => {
    if (d && !done.has(d)) { done.add(d); d.dispose(); }
  };
  root.traverse((o: any) => {
    drop(o.geometry);
    for (const m of ([] as any[]).concat(o.material ?? [])) {
      drop(m.map);
      for (const u of Object.values<any>(m.uniforms ?? {})) if (u?.value?.isTexture) drop(u.value);
      drop(m);
    }
    if (o.isInstancedMesh) o.dispose();
  });
}

// ------------------------------------------------------------ shaders

const ROAD_VERT = `
varying vec3 vW;
#include <fog_pars_vertex>
void main(){
  vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz;
  vec4 mvPosition = viewMatrix * w;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const ROAD_FRAG = `
varying vec3 vW;
uniform float uDist,uBass,uBeat,uSheen,uLampI,uAlt,uReflect,uDetail,uSide,uTailI;
uniform vec3 uRoad,uLane,uLamp,uTail,uAmbient;
uniform vec2 uTunnel;
uniform vec3 uTraffic[3];
uniform sampler2D uGrain;
#include <fog_pars_fragment>
float g2(float v){ return exp(-v*v); }
void main(){
  float x = vW.x, z = vW.z, s = z - uDist, ax = abs(x);
  float grain = texture2D(uGrain, vec2(x, s)/6.0).r;
  float patchy = texture2D(uGrain, vec2(x/48.0, s/96.0)).r;
  float road = 1.0 - smoothstep(7.4, 7.6, ax);
  float track = g2((abs(mod(x+1.8,3.6)-1.8)-0.85)*3.2) * step(ax,5.4);
  vec3 col = uRoad * (0.7 + 0.6*grain) * (1.0 - 0.18*track) * (ax > 5.4 ? 1.25 : 1.0);
  col *= 1.6 + uAmbient*2.2;
  vec3 ground = (uRoad*0.6 + uAmbient*0.006) * (0.7 + 0.6*patchy);

  float fw = fwidth(x) + 0.001;
  float dash = 1.0 - step(0.4, fract(s/12.0));
  float line = (1.0 - smoothstep(0.07, 0.07+fw, abs(ax-1.8))) * dash
             + (1.0 - smoothstep(0.08, 0.08+fw, abs(ax-5.35)));
  col = mix(col, uLane*(0.12 + uAmbient*0.35 + 0.1*uLampI), clamp(line,0.0,1.0)*0.9);

  float inTunnel = step(uTunnel.y, z) * step(z, uTunnel.x);
  // street lamps: every 40 units, alternating sides (matches the instanced poles)
  float k = (z + 400.0 - uDist)/40.0, i = floor(k+0.5), d = (k-i)*40.0;
  float side = mod(i,2.0) < 0.5 ? -1.0 : 1.0;
  float dim = mod(floor(i/2.0),2.0) < 0.5 ? 1.0 : uAlt;
  float lampOn = uLampI*dim*(1.0-inTunnel);
  float pool = exp(-((x-side*5.0)*(x-side*5.0))/22.0 - d*d/70.0);
  float bias = 1.0 + uSide*side*0.3;
  col += uLamp * pool * lampOn * 0.11 * (0.6+0.6*grain) * bias;

  float breakup = mix(1.0, smoothstep(0.25,0.75,grain)*1.6, uDetail);
  float damp = uReflect * uSheen * (0.55 + 0.9*patchy) * breakup;
  col += uLamp * g2((x-side*4.0)*1.5) * exp(-d*d/150.0) * lampOn * damp * 0.22 * bias;

  // hero tail light spill and streaks
  float behind = smoothstep(2.0,3.0,z) * exp(-max(z-2.3,0.0)/3.2);
  float tail = uTailI*(1.0 + 0.35*uBass + 0.25*uBeat);
  col += uTail * g2((ax-0.62)*3.0) * behind * tail * damp * 0.3;
  col += uTail * exp(-x*x/1.4 - (z-2.9)*(z-2.9)/1.6) * tail * 0.045;
  // headlight pool ahead
  col += vec3(1.0,0.82,0.6) * exp(-x*x/6.0 - (z+10.0)*(z+10.0)/45.0) * 0.045 * (1.0 + inTunnel*0.4);
  // traffic tail streaks
  for (int t=0;t<3;t++){
    vec3 v = uTraffic[t];
    if (v.z < 0.5) continue;
    float dz = z - (v.y + 2.2);
    col += uTail * g2((abs(x-v.x)-0.55)*2.6) * smoothstep(-0.3,0.3,dz) * exp(-max(dz,0.0)/4.0) * damp * 0.22;
  }
  // tunnel ceiling lights every 8 units
  float td = (fract(s/8.0 + 0.5) - 0.5)*8.0;
  col += vec3(1.0,0.78,0.52) * exp(-td*td/5.0) * (0.035 + 0.05*damp*g2((ax-3.0)*1.2)) * inTunnel;

  col = mix(ground, col, road);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const SKY_VERT = 'varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';
// No tone mapping: the horizon must equal the fog colour exactly.
const SKY_FRAG = `
varying vec3 vD;
uniform vec3 uTop,uFog,uGlow;
uniform float uMoon,uTime,uDetail,uMid;
float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec3 d = normalize(vD);
  float h = max(d.y, 0.0);
  vec3 col = mix(uFog, uTop, pow(smoothstep(0.0,0.42,h), 0.65));
  float ahead = 1.0 - smoothstep(-0.8,0.1,d.z);
  float hg = (h-0.055)*13.0;
  col = mix(col, uGlow, exp(-hg*hg) * (0.3 + 0.55*ahead*exp(-d.x*d.x*3.0)) * (1.0+0.15*uMid));
  vec2 p = d.xz/(d.y+0.12);
  float cloud = noise(p*vec2(1.3,3.0)+vec2(uTime*0.004,0.0))*0.65 + noise(p*vec2(3.5,8.0))*0.35*uDetail;
  col = mix(col, mix(uTop,uGlow,0.45), smoothstep(0.55,0.9,cloud)*smoothstep(0.02,0.12,h)*(1.0-smoothstep(0.2,0.45,h))*0.5);
  float m = distance(d, normalize(vec3(0.34,0.25,-0.9)));
  col += uMoon * (vec3(0.75,0.78,0.85)*(1.0-smoothstep(0.017,0.019,m)) + vec3(0.06,0.07,0.11)*exp(-m*18.0));
  col += (hash(gl_FragCoord.xy)-0.5)/255.0;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

const CITY_VERT = `
varying vec2 vF; varying float vSeed; varying float vSide;
#include <fog_pars_vertex>
void main(){
  vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  vec3 lp = position*sc;
  vF = vec2(abs(normal.x) > 0.5 ? lp.z : lp.x, lp.y + sc.y*0.5);
  vSide = 1.0 - step(0.5, abs(normal.y));
  vSeed = instanceMatrix[3].x*0.37 + instanceMatrix[3].z*0.11;
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position,1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const CITY_FRAG = `
varying vec2 vF; varying float vSeed; varying float vSide;
uniform vec3 uFacade,uWindow; uniform float uWindowI,uMid;
#include <fog_pars_fragment>
void main(){
  vec2 g = vF/vec2(1.8,2.4), c = floor(g), f = fract(g);
  float h = fract(sin(dot(c+vSeed, vec2(12.9898,78.233)))*43758.5453);
  float pane = step(0.2,f.x)*step(f.x,0.75)*step(0.3,f.y)*step(f.y,0.72);
  float lit = step(0.78,h)*pane*vSide;
  vec3 col = uFacade + uWindow*lit*uWindowI*(0.35 + 0.4*fract(h*7.0) + 0.15*uMid);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const fogUniforms = () => THREE.UniformsUtils.clone(THREE.UniformsLib.fog);

// ------------------------------------------------------------ world

export interface HighwayWorld {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  setQuality(quality: QualityTier): void;
  update(state: DirectorState, flags: EffectFlags): number; // returns exposure
  dispose(): void;
}

export function placeCamera(camera: THREE.PerspectiveCamera, rig: CameraRig, sway: number) {
  const pitch = (rig.pitch * Math.PI) / 180;
  camera.position.set(sway, rig.height, rig.distance);
  camera.rotation.set(-pitch, 0, 0);
  if (camera.fov !== rig.fov) { camera.fov = rig.fov; camera.updateProjectionMatrix(); }
}

export function createWorld(env: THREE.Texture, initialQuality: QualityTier): HighwayWorld {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.3, 1200);
  const fog = new THREE.FogExp2(0x1b2247, 0.006);
  scene.fog = fog;
  const dummy = new THREE.Object3D();
  const tmp = new THREE.Color(), tmp2 = new THREE.Color();

  const grain = grainTexture();
  const glowMap = radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0.28)');

  const std = (color: number, roughness: number, metalness: number, envI = 1) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, envMap: env, envMapIntensity: envI });
  const glowMat = () => new THREE.MeshBasicMaterial({ toneMapped: false });

  // ---- lights (count never changes, so no shader recompiles)
  const hemi = new THREE.HemisphereLight(0xffffff, 0x111111, 1);
  const key = new THREE.DirectionalLight(0xffffff, 1);
  const lampA = new THREE.PointLight(0xffaa44, 0, 34, 2);
  const lampB = new THREE.PointLight(0xffaa44, 0, 34, 2);
  const tailLight = new THREE.PointLight(0xff1430, 3, 6, 2);
  tailLight.position.set(0, 0.7, 3);
  scene.add(hemi, key, lampA, lampB, tailLight);

  // ---- sky
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
    uniforms: {
      uTop: { value: new THREE.Color() }, uFog: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() },
      uMoon: { value: 0 }, uTime: { value: 0 }, uDetail: { value: 1 }, uMid: { value: 0 },
    },
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), skyMat);
  sky.renderOrder = -10;
  scene.add(sky);

  // ---- road and ground (one plane)
  const roadU: any = {
    ...fogUniforms(),
    uDist: { value: 0 }, uBass: { value: 0 }, uBeat: { value: 0 }, uSheen: { value: 0.5 },
    uLampI: { value: 1 }, uAlt: { value: 1 }, uReflect: { value: 1 }, uDetail: { value: 1 }, uSide: { value: 0 },
    uTailI: { value: 1 },
    uRoad: { value: new THREE.Color() }, uLane: { value: new THREE.Color() }, uLamp: { value: new THREE.Color() },
    uTail: { value: new THREE.Color() }, uAmbient: { value: new THREE.Color() },
    uTunnel: { value: new THREE.Vector2(-9999, -9999) },
    uTraffic: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
    uGrain: { value: grain },
  };
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(900, 660),
    new THREE.ShaderMaterial({ uniforms: roadU, vertexShader: ROAD_VERT, fragmentShader: ROAD_FRAG, fog: true }),
  );
  road.rotation.x = -Math.PI / 2;
  road.position.z = -280;
  scene.add(road);

  // ---- guardrails, posts, studs
  const metal = std(0x3a3f4a, 0.5, 0.8, 0.7);
  scene.add(new THREE.Mesh(merge([-7.7, 7.7].map((x) => ({ g: box(0.09, 0.26, 420), p: [x, 0.68, -170] as V3 }))), metal));

  const instanced = (g: THREE.BufferGeometry, m: THREE.Material, count: number) => {
    const mesh = new THREE.InstancedMesh(g, m, count);
    mesh.frustumCulled = false;
    return mesh;
  };
  const put = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, ry, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  };

  const posts = instanced(box(0.1, 0.72, 0.12), metal, 200);
  for (let i = 0; i < 100; i++) {
    put(posts, i * 2, -7.75, 0.36, 40 - i * 4);
    put(posts, i * 2 + 1, 7.75, 0.36, 40 - i * 4);
  }
  scene.add(posts);

  const studMat = glowMat();
  const studs = instanced(box(0.09, 0.035, 0.16), studMat, 128);
  [-5.55, -1.8, 1.8, 5.55].forEach((x, lane) => {
    for (let i = 0; i < 32; i++) put(studs, lane * 32 + i, x, 0.025, 36 - i * 12 - 6);
  });
  scene.add(studs);

  // ---- street lamps
  const LAMPS = 12;
  const poles = instanced(merge([
    { g: cyl(0.09, 0.13, 8.6, 6), p: [0, 4.3, 0] },
    { g: box(2.6, 0.1, 0.12), p: [1.25, 8.55, 0] },
  ]), metal, LAMPS);
  const heads = instanced(box(0.8, 0.14, 0.34), glowMat(), LAMPS);
  scene.add(poles, heads);

  const makeGlows = (count: number, size: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const points = new THREE.Points(g, new THREE.PointsMaterial({
      size, map: glowMap, vertexColors: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    }));
    points.frustumCulled = false;
    scene.add(points);
    return {
      points,
      set(i: number, x: number, y: number, z: number, c: THREE.Color, k: number) {
        const p = g.attributes.position.array as Float32Array, col = g.attributes.color.array as Float32Array;
        p[i * 3] = x; p[i * 3 + 1] = y; p[i * 3 + 2] = z;
        col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k;
      },
      flush() { g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true; },
    };
  };
  const lampGlows = makeGlows(LAMPS + 1, 3.2); // last one is the tunnel exit
  const carGlows = makeGlows(2 + TRAFFIC_POOL * 2, 0.9);

  // ---- trees, buildings (static layout over a 960 loop, two copies, group scroll)
  let seed = 41;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const scenery = new THREE.Group();
  scene.add(scenery);
  const treeMat = new THREE.MeshLambertMaterial({ color: 0x14241f });
  const pine = merge([
    { g: cyl(0.14, 0.2, 1.4, 5), p: [0, 0.7, 0] },
    { g: new THREE.ConeGeometry(1.5, 2.6, 7), p: [0, 2.3, 0] },
    { g: new THREE.ConeGeometry(1.15, 2.3, 7), p: [0, 3.7, 0] },
    { g: new THREE.ConeGeometry(0.75, 1.9, 7), p: [0, 5.0, 0] },
  ]);
  const broad = merge([
    { g: cyl(0.16, 0.24, 2.2, 5), p: [0, 1.1, 0] },
    { g: new THREE.IcosahedronGeometry(1.5, 0), p: [0, 3.1, 0] },
    { g: new THREE.IcosahedronGeometry(1.0, 0), p: [0.8, 2.6, 0.3] },
  ]);
  const forest = () => {
    const r = rnd();
    return r < 0.4 ? rnd() * 250 : r < 0.75 ? 660 + rnd() * 160 : rnd() * 960;
  };
  const fill = (mesh: THREE.InstancedMesh, base: number, place: (i: number, copy: number, a: number[]) => void, gen: () => number[]) => {
    for (let i = 0; i < base; i++) {
      const a = gen();
      place(i * 2, 0, a);
      place(i * 2 + 1, 1, a);
    }
    scenery.add(mesh);
  };
  const TREES = 130, BROAD = 50, TOWERS = 44;
  const pines = instanced(pine, treeMat, TREES * 2);
  const broads = instanced(broad, treeMat, BROAD * 2);
  const treeGen = () => [(rnd() < 0.5 ? -1 : 1) * (11 + rnd() * rnd() * 30), forest(), 0.7 + rnd() * 0.8, rnd() * 6];
  for (const [mesh, n] of [[pines, TREES], [broads, BROAD]] as const) {
    fill(mesh, n, (i, copy, [x, s, k, ry]) => put(mesh, i, x, 0, -s - copy * 960, k, k, k, ry), treeGen);
  }

  const cityMat = new THREE.ShaderMaterial({
    fog: true, vertexShader: CITY_VERT, fragmentShader: CITY_FRAG,
    uniforms: {
      ...fogUniforms(),
      uFacade: { value: new THREE.Color() }, uWindow: { value: new THREE.Color() },
      uWindowI: { value: 1 }, uMid: { value: 0 },
    },
  });
  const unit = box(1, 1, 1);
  const towers = instanced(unit, cityMat, TOWERS * 2);
  fill(towers, TOWERS,
    (i, copy, [x, s, w, h]) => put(towers, i, x, h / 2, -s - copy * 960, w, h, w),
    () => [(rnd() < 0.5 ? -1 : 1) * (22 + rnd() * 30), 430 + rnd() * 220, 5 + rnd() * 6, 8 + rnd() * rnd() * 30]);

  // distant skyline: never scrolls, so it reads as parallax
  const skylineMat = cityMat.clone();
  skylineMat.fog = true;
  const skyline = instanced(unit.clone(), skylineMat, 70);
  for (let i = 0; i < 70; i++) {
    const x = (i < 35 ? -1 : 1) * (14 + rnd() * rnd() * 190), h = 8 + rnd() * 34 * (1 - Math.abs(x) / 260);
    put(skyline, i, x, h / 2, -300 - rnd() * 60, 6 + rnd() * 8, h, 6);
  }
  scene.add(skyline);

  // ---- hills: two silhouette strips
  const hillStrip = (z: number, base: number, amp: number, phase: number) => {
    const positions: number[] = [];
    const height = (x: number) =>
      (base + amp * (0.6 * Math.sin(x * 0.011 + phase) + 0.4 * Math.sin(x * 0.029 + phase * 3))) *
      (0.45 + 0.55 * Math.min(1, Math.abs(x) / 260));
    for (let x = -900; x < 900; x += 30) {
      const x1 = x + 30;
      positions.push(x, -2, z, x1, -2, z, x1, height(x1), z, x, -2, z, x1, height(x1), z, x, height(x), z);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ fog: false, toneMapped: false }));
    scene.add(mesh);
    return mesh;
  };
  const farHills = hillStrip(-640, 52, 24, 1.3);
  const nearHills = hillStrip(-560, 28, 15, 4.1);

  // ---- events
  const concrete = std(0x4a4a50, 0.9, 0.05, 0.4);

  const gantry = new THREE.Group();
  gantry.add(new THREE.Mesh(merge([
    { g: box(0.35, 7.6, 0.35), p: [-8.3, 3.8, 0] },
    { g: box(0.35, 7.6, 0.35), p: [8.3, 3.8, 0] },
    { g: box(17, 0.3, 0.3), p: [0, 7.4, 0] },
    { g: box(17, 0.15, 0.15), p: [0, 6.7, 0] },
  ]), metal));
  const signs = [
    signTexture('C7 NORTH', 'Lantern Quay', 'Exit 27  -  2 km'),
    signTexture('C7', 'Saltmarsh Coast', 'Keep left  -  14 km'),
  ];
  signs.forEach((map, i) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 2.02), new THREE.MeshBasicMaterial({ map, color: 0x9a9a9a }));
    m.position.set(i ? 3.6 : -3.6, 7.2, 0.25);
    gantry.add(m);
  });

  const flyover = new THREE.Mesh(merge([
    { g: box(70, 1.3, 11), p: [0, 8.9, 0] },
    { g: box(70, 0.9, 0.3), p: [0, 10, 5.4] },
    { g: box(1.2, 8.3, 1.6), p: [-9.6, 4.15, 0] },
    { g: box(1.2, 8.3, 1.6), p: [9.6, 4.15, 0] },
  ]), concrete);

  const roadside = new THREE.Group();
  const block: Part[] = [];
  for (let i = 0; i < 10; i++) block.push({ g: box(0.45, 0.8, 2.4), p: [-8.4, 0.4, -i * 4] });
  block.push(
    { g: box(9, 0.4, 14), p: [17, 4.6, -18] },
    { g: box(0.3, 4.6, 0.3), p: [13.5, 2.3, -13] },
    { g: box(0.3, 4.6, 0.3), p: [13.5, 2.3, -23] },
    { g: box(6, 3.6, 12), p: [23, 1.8, -18] },
  );
  roadside.add(new THREE.Mesh(merge(block), concrete));
  const serviceLightMat = glowMat();
  const serviceLights: Part[] = [{ g: box(8, 0.08, 0.3), p: [17, 4.36, -14] }, { g: box(8, 0.08, 0.3), p: [17, 4.36, -22] }];
  for (let i = 0; i < 6; i++) serviceLights.push({ g: box(0.16, 0.16, 0.16), p: [-8.4, 0.9, -i * 7] });
  roadside.add(new THREE.Mesh(merge(serviceLights), serviceLightMat));

  // tunnel: unit-length shell scaled to the visible span
  const tunnel = new THREE.Group();
  const shellMat = std(0x35302c, 0.85, 0.1, 0.25);
  const shell = new THREE.Mesh(merge([
    { g: box(0.6, 8.4, 1), p: [-8.7, 4.2, 0] },
    { g: box(0.6, 8.4, 1), p: [8.7, 4.2, 0] },
    { g: box(18, 0.5, 1), p: [0, 8.3, 0] },
  ]), shellMat);
  const portalGeo = merge([
    { g: box(26, 15, 1.2), p: [-21.7, 7.5, 0] },
    { g: box(26, 15, 1.2), p: [21.7, 7.5, 0] },
    { g: box(17.4, 7, 1.2), p: [0, 11.5, 0] },
  ]);
  const portalIn = new THREE.Mesh(portalGeo, concrete);
  const portalOut = new THREE.Mesh(portalGeo, concrete);
  const TL = 48;
  const tunnelLamps = instanced(box(1, 1, 1), glowMat(), TL * 4);
  const endCapMat = new THREE.MeshBasicMaterial({ fog: false, toneMapped: false });
  const endCap = new THREE.Mesh(new THREE.PlaneGeometry(17, 8.2), endCapMat);
  tunnel.add(shell, portalIn, portalOut, tunnelLamps, endCap);
  scene.add(gantry, flyover, roadside, tunnel);

  // ---- hero car
  const tailMat = glowMat(), headMat = glowMat();
  const trimMat = std(0x07080a, 0.7, 0.2, 0.5);
  const glassMat = std(0x070b14, 0.07, 0.9, 1.5);
  const tyreMat = std(0x0a0a0c, 0.92, 0, 0.3);
  const rimMat = std(0xaeb4c0, 0.28, 0.95, 1.2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: radialTexture('rgba(0,0,0,0.92)', 'rgba(0,0,0,0.7)'), transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2,
  });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 6.4), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.012;
  scene.add(shadow);

  let paintMat: THREE.MeshStandardMaterial;
  let car: THREE.Group, carBody: THREE.Group, wheels: THREE.Group[] = [];

  function buildHero(q: QualityTier) {
    const high = q === 'high';
    const paint = { color: 0x223255, metalness: 0.72, roughness: 0.3, envMap: env, envMapIntensity: 1.2 };
    paintMat = high
      ? new THREE.MeshPhysicalMaterial({ ...paint, clearcoat: 0.8, clearcoatRoughness: 0.12 })
      : new THREE.MeshStandardMaterial(paint);
    car = new THREE.Group();
    carBody = new THREE.Group();
    const sh = bodyShell(HERO, high ? 92 : 56);
    const painted: Part[] = [
      { g: sh.body }, { g: sh.roof }, ...sh.pillars.map((g) => ({ g })),
      { g: box(1.76, 0.035, 0.2), p: [0, 0.975, 2.17], r: [-0.12, 0, 0] }, // lip spoiler
      { g: box(0.24, 0.11, 0.14), p: [-1.02, 0.95, -0.5] },
      { g: box(0.24, 0.11, 0.14), p: [1.02, 0.95, -0.5] },
    ];
    carBody.add(new THREE.Mesh(merge(painted), paintMat));
    carBody.add(new THREE.Mesh(sh.glass, glassMat));
    const trim: Part[] = [
      { g: box(1.56, 0.19, 0.12), p: [0, 0.47, 2.3] }, // diffuser
      { g: box(0.56, 0.15, 0.03), p: [0, 0.63, 2.305] }, // plate recess
      { g: box(1.8, 0.14, 0.02), p: [0, 0.77, 2.305] }, // light bar surround
      { g: box(0.1, 0.11, 1.95), p: [-0.93, 0.28, -0.02] },
      { g: box(0.1, 0.11, 1.95), p: [0.93, 0.28, -0.02] },
      { g: box(1.5, 0.012, 0.014), p: [0, 0.985, 1.74] }, // trunk shut line
      { g: box(1.3, 0.46, 0.8), p: [0, 0.5, -1.45] }, // wheel wells
      { g: box(1.3, 0.46, 0.8), p: [0, 0.5, 1.4] },
    ];
    for (const x of [-0.3, -0.1, 0.1, 0.3]) trim.push({ g: box(0.025, 0.13, 0.22), p: [x, 0.38, 2.28] });
    carBody.add(new THREE.Mesh(merge(trim), trimMat));
    const n = high ? 20 : 12;
    const tips: Part[] = [];
    for (const x of [-0.55, 0.55]) tips.push({ g: new THREE.TorusGeometry(0.075, 0.022, 6, n), p: [x, 0.44, 2.37] });
    carBody.add(new THREE.Mesh(merge(tips), rimMat));
    carBody.add(new THREE.Mesh(merge([
      { g: box(1.72, 0.045, 0.04), p: [0, 0.78, 2.325] },
      { g: box(0.2, 0.085, 0.045), p: [-0.76, 0.775, 2.322] },
      { g: box(0.2, 0.085, 0.045), p: [0.76, 0.775, 2.322] },
      { g: box(0.035, 0.05, 0.26), p: [-0.935, 0.78, 2.19], r: [0, -0.3, 0] },
      { g: box(0.035, 0.05, 0.26), p: [0.935, 0.78, 2.19], r: [0, 0.3, 0] },
    ]), tailMat));
    carBody.add(new THREE.Mesh(merge([
      { g: box(0.36, 0.07, 0.05), p: [-0.46, 0.5, -2.32] },
      { g: box(0.36, 0.07, 0.05), p: [0.46, 0.5, -2.32] },
    ]), headMat));
    car.add(carBody);

    wheels = [];
    const flat: V3 = [0, 0, Math.PI / 2], faceX: V3 = [0, Math.PI / 2, 0];
    for (const side of [-1, 1]) {
      // one geometry pair per side, shared front and rear
      const rubber = merge([
        { g: cyl(0.36, 0.36, 0.22, n * 2, true), r: flat },
        { g: new THREE.TorusGeometry(0.292, 0.07, 6, n * 2), p: [-0.075, 0, 0], r: faceX },
        { g: new THREE.TorusGeometry(0.292, 0.07, 6, n * 2), p: [0.075, 0, 0], r: faceX },
        { g: cyl(0.2, 0.2, 0.05, n), p: [side * 0.02, 0, 0], r: flat },
      ]);
      const spokes: Part[] = [
        { g: new THREE.TorusGeometry(0.245, 0.022, 6, n * 2), p: [side * 0.125, 0, 0], r: faceX },
        { g: cyl(0.065, 0.065, 0.06, n), p: [side * 0.13, 0, 0], r: flat },
      ];
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        spokes.push({ g: box(0.035, 0.2, 0.06), p: [side * 0.12, Math.cos(a) * 0.14, Math.sin(a) * 0.14], r: [a, 0, 0] });
      }
      const alloy = merge(spokes);
      for (const z of HERO.wheels) {
        const w = new THREE.Group();
        w.add(new THREE.Mesh(rubber, tyreMat), new THREE.Mesh(alloy, rimMat));
        w.position.set(side * 0.9, 0.36, z);
        car.add(w);
        wheels.push(w);
      }
    }
    scene.add(car);
  }

  // ---- traffic: 4 silhouettes, shared geometry, pooled slots
  function trafficShape(type: number) {
    // sedan, hatchback, coupe, suv
    const half = [2.25, 1.9, 2.1, 2.3][type], hw = [0.9, 0.86, 0.92, 0.98][type];
    const beltY = [0.84, 0.85, 0.76, 1.08][type], roofY = [1.42, 1.5, 1.22, 1.85][type];
    const rearTop = [0.9, half - 0.15, 1.3, half - 0.12][type];
    const roofEnd = [0.55, half - 0.55, 0.35, half - 0.4][type];
    const shellDef: Shell = {
      half,
      width: [[-half, hw * 0.78], [-half + 0.45, hw], [half - 0.35, hw], [half, hw * 0.9]],
      belt: [[-half, beltY * 0.72], [-half + 0.8, beltY], [half, beltY]],
      deck: [[-half, beltY * 0.74], [-half + 0.8, beltY + 0.03], [half, beltY + 0.02]],
      low: [[-half, 0.36], [-half + 0.3, 0.28], [half - 0.3, 0.28], [half, 0.42]],
      wheels: [-half + 0.8, half - 0.75], arch: 0.4, wheelR: 0.33,
      canopy: [
        [-0.95, hw * 0.86, hw * 0.7, beltY - 0.01, beltY + 0.02],
        [-0.25, hw * 0.9, hw * 0.72, beltY - 0.01, roofY - 0.03],
        [roofEnd, hw * 0.9, hw * 0.72, beltY - 0.01, roofY],
        [rearTop, hw * 0.82, hw * 0.64, beltY - 0.01, type === 1 || type === 3 ? beltY + 0.12 : beltY + 0.05],
      ],
      roof: [-0.27, roofEnd],
    };
    const sh = bodyShell(shellDef, 18);
    const paint = merge([{ g: sh.body }, { g: sh.roof }, ...sh.pillars.map((g) => ({ g }))]);
    const dark: Part[] = [{ g: sh.glass }, { g: box(hw * 1.6, 0.16, 0.08), p: [0, 0.46, half] }];
    for (const x of [-hw + 0.12, hw - 0.12]) for (const z of shellDef.wheels) dark.push({ g: cyl(0.33, 0.33, 0.24, 12), p: [x, 0.33, z], r: [0, 0, Math.PI / 2] });
    const lw = [0.42, 0.16, 0.6, 0.18][type], lh = [0.11, 0.3, 0.06, 0.38][type];
    const tailY = [0.7, 0.72, 0.66, 0.95][type], tx = hw * 0.9 - lw / 2 - 0.05;
    const tail = merge([-tx, tx].map((x) => ({ g: box(lw, lh, 0.06), p: [x, tailY, half + 0.01] as V3 })));
    const head = merge([-0.5, 0.5].map((x) => ({ g: box(0.3, 0.09, 0.06), p: [x, beltY * 0.62, -half - 0.01] as V3 })));
    return { paint, dark: merge(dark), tail, head, half, tailY, tx };
  }
  const shapes = [0, 1, 2, 3].map(trafficShape);
  const trafficPaints = [0x6b7280, 0x5a1f27, 0xb8bcc4, 0x1d3b3a];
  const slots = Array.from({ length: TRAFFIC_POOL }, () => {
    const paint = std(trafficPaints[0], 0.38, 0.65, 1);
    const root = new THREE.Group();
    const variants = shapes.map((sh) => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(sh.paint, paint), new THREE.Mesh(sh.dark, glassMat), new THREE.Mesh(sh.tail, tailMat), new THREE.Mesh(sh.head, headMat));
      root.add(g);
      return g;
    });
    root.visible = false;
    scene.add(root);
    return { root, variants, paint };
  });

  // ---- quality
  let quality: QualityTier = initialQuality;
  buildHero(quality);
  function applyCounts(q: QualityTier) {
    const k = q === 'high' ? 1 : 0.55;
    // instances come in (copy 0, copy 1) pairs, so keep counts even
    pines.count = Math.round(TREES * k) * 2;
    broads.count = Math.round(BROAD * k) * 2;
    towers.count = Math.round(TOWERS * k) * 2;
    roadU.uDetail.value = q === 'high' ? 1 : 0;
    skyMat.uniforms.uDetail.value = q === 'high' ? 1 : 0;
  }
  applyCounts(quality);

  const lit = [metal, concrete, trimMat, glassMat, rimMat, tyreMat];
  const litBase = lit.map((m) => m.envMapIntensity);

  return {
    scene,
    camera,
    setQuality(q) {
      if (q === quality) return;
      quality = q;
      scene.remove(car);
      // shared materials are kept; only hero geometry and paint are rebuilt
      car.traverse((o: any) => o.geometry?.dispose());
      paintMat.dispose();
      buildHero(q);
      applyCounts(q);
    },
    update(s, flags) {
      const m = s.mood, t = s.tunnelAmount, light = s.sectionLight;
      const outside = 1 - t * 0.85;
      const scroll = s.distance;

      // fog, sky, lights
      setColor(tmp, m.fog);
      fog.color.copy(tmp).lerp(tmp2.setRGB(0.012, 0.008, 0.006), t);
      fog.density = flags.fog ? lerp(m.fogDensity, 0.011, t) : 0;
      const sky_ = skyMat.uniforms;
      setColor(sky_.uTop.value, m.skyTop); sky_.uFog.value.copy(tmp); setColor(sky_.uGlow.value, m.glow);
      sky_.uMoon.value = m.moon; sky_.uTime.value = s.time; sky_.uMid.value = s.mid;

      setColor(hemi.color, m.hemiSky); setColor(hemi.groundColor, m.hemiGround);
      hemi.intensity = m.hemiI * light * lerp(1, 0.45, t);
      setColor(key.color, m.key);
      key.intensity = m.keyI * light * outside;
      key.position.set(m.keyX, m.keyY, m.keyZ);

      // two point lights ride the nearest lamps (or tunnel strips) for the paint sweep
      const beatLift = 1 + s.beat * 0.12;
      if (t < 0.5) {
        setColor(lampA.color, m.lamp); lampB.color.copy(lampA.color);
        const base = Math.floor((400 - scroll) / 40 + 0.5);
        for (let j = 0; j < 2; j++) {
          const i = base - j, z = i * 40 - 400 + scroll;
          const side = mod(i, 2) === 0 ? -1 : 1;
          const dim = mod(Math.floor(i / 2), 2) === 0 ? 1 : m.altLamp;
          // zero at z = +20 and -60, where a lamp is handed over, so it never pops
          const edge = clamp(1 - Math.abs(z + 20) / 40, 0, 1);
          const l = j ? lampB : lampA;
          l.position.set(side * 4.6, 7.4, z);
          l.intensity = 260 * m.lampI * dim * edge * light * beatLift * (1 + side * s.lateral * 0.3) * (1 - t * 2);
        }
      } else {
        lampA.color.setRGB(1, 0.72, 0.44); lampB.color.copy(lampA.color);
        for (let j = 0; j < 2; j++) {
          const z = mod(scroll + j * 16, 32) - 16;
          const l = j ? lampB : lampA;
          l.position.set(j ? 2.5 : -2.5, 6.8, z);
          l.intensity = 75 * clamp(1 - Math.abs(z) / 16, 0, 1) * (t * 2 - 1);
        }
      }
      const tailBoost = m.tailI * (1 + s.bass * 0.3 + s.beat * 0.2);
      setColor(tailLight.color, m.tail);
      tailLight.intensity = 2.6 * tailBoost;
      setColor(tailMat.color, m.tail).multiplyScalar(0.85 + 0.25 * tailBoost);
      headMat.color.setRGB(1, 0.88, 0.66);

      const envScale = m.envI * lerp(1, 0.45, t);
      paintMat.envMapIntensity = 1.2 * envScale * (1 + s.high * 0.12 + s.beat * 0.08);
      for (let i = 0; i < lit.length; i++) lit[i].envMapIntensity = litBase[i] * envScale;
      rimMat.envMapIntensity *= 1 + s.high * 0.25;

      // road
      roadU.uDist.value = scroll;
      roadU.uBass.value = s.bass; roadU.uBeat.value = s.beat;
      roadU.uSheen.value = m.sheen;
      roadU.uReflect.value = flags.reflections ? 1 : 0;
      roadU.uLampI.value = m.lampI * light * beatLift;
      roadU.uAlt.value = m.altLamp;
      roadU.uTailI.value = m.tailI;
      roadU.uSide.value = s.lateral;
      setColor(roadU.uRoad.value, m.road); setColor(roadU.uLane.value, m.lane);
      setColor(roadU.uLamp.value, m.lamp); setColor(roadU.uTail.value, m.tail);
      roadU.uAmbient.value.copy(hemi.color).multiplyScalar(hemi.intensity * 0.28)
        .add(tmp2.copy(key.color).multiplyScalar(key.intensity * 0.12));

      // repeating furniture: scroll whole groups
      posts.position.z = mod(scroll, 4);
      studs.position.z = mod(scroll, 12);
      setColor(studMat.color, m.lane).multiplyScalar(0.25 + s.high * 0.55 + s.beat * 0.15);
      scenery.position.z = scroll;
      scenery.scale.x = skyline.scale.x = 1 + s.spread * 0.12;

      // tunnel span
      const ev = s.event;
      const isTunnel = ev.kind === 'underpass' || ev.kind === 'tunnel' || ev.kind === 'long_tunnel';
      const zIn = ev.z, zOut = ev.z - ev.length;
      roadU.uTunnel.value.set(isTunnel ? zIn : -9999, isTunnel ? zOut : -9999);
      tunnel.visible = isTunnel;

      // lamps
      setColor(tmp, m.lamp);
      for (let i = 0; i < LAMPS; i++) {
        const z = mod(scroll + i * 40, 480) - 400;
        const side = i % 2 === 0 ? -1 : 1;
        const hidden = (isTunnel && z < zIn + 3 && z > zOut - 3) ||
          ((ev.kind === 'flyover' || ev.kind === 'gantry') && Math.abs(z - ev.z) < 8);
        const dim = (Math.floor(i / 2) % 2 === 0 ? 1 : m.altLamp) * clamp((z + 400) / 80, 0, 1);
        const k = hidden ? 0 : 1;
        put(poles, i, side * 8.6, 0, z, k, k, k, side > 0 ? Math.PI : 0);
        put(heads, i, side * 6.2, 8.48, z, k, k, k);
        heads.setColorAt(i, tmp2.copy(tmp).multiplyScalar(0.3 + m.lampI * dim));
        const near = clamp((14 - z) / 18, 0, 1); // no giant sprites beside the camera
        lampGlows.set(i, side * 6.2, 8.35, z, tmp, k * dim * near * m.lampI * (flags.bloom ? (quality === 'high' ? 0.75 : 0.45) : 0) * beatLift);
      }
      poles.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
      if (heads.instanceColor) heads.instanceColor.needsUpdate = true;

      let exitGlow = 0;
      if (isTunnel) {
        const a = Math.min(zIn, 40), b = Math.max(zOut, -340);
        const len = Math.max(0.01, a - b);
        shell.visible = a > b;
        shell.scale.z = len;
        shell.position.z = (a + b) / 2;
        portalIn.position.z = zIn;
        portalOut.position.z = zOut;
        portalOut.visible = zOut > -360;
        endCap.visible = zOut < -340 && zIn > -330;
        endCap.position.set(0, 4.1, -339);
        endCapMat.color.copy(fog.color);
        const first = mod(scroll, 8);
        for (let i = 0; i < TL; i++) {
          const z = 32 - i * 8 + first;
          const on = z < zIn - 1 && z > zOut + 1 ? 1 : 0;
          for (let j = 0; j < 2; j++) {
            const x = j ? 3 : -3;
            put(tunnelLamps, i * 4 + j, x, 7.98, z, 0.35 * on, 0.08 * on, 2.4 * on);
            tunnelLamps.setColorAt(i * 4 + j, tmp2.setRGB(1, 0.8, 0.55));
            put(tunnelLamps, i * 4 + 2 + j, j ? 8.36 : -8.36, 1.2, z + 4, 0.06 * on, 0.14 * on, 0.5 * on);
            tunnelLamps.setColorAt(i * 4 + 2 + j, tmp2.setRGB(0.8, 0.35, 0.05));
          }
        }
        tunnelLamps.instanceMatrix.needsUpdate = true;
        if (tunnelLamps.instanceColor) tunnelLamps.instanceColor.needsUpdate = true;
        exitGlow = flags.bloom && zOut > -340 && zOut < 0 ? t * 0.35 * clamp(-zOut / 60, 0, 1) : 0;
      }
      lampGlows.set(LAMPS, 0, 3.5, zOut + 0.5, sky_.uGlow.value, exitGlow);
      lampGlows.flush();

      // other events
      gantry.visible = ev.kind === 'gantry';
      flyover.visible = ev.kind === 'flyover';
      roadside.visible = ev.kind === 'roadside';
      gantry.position.z = flyover.position.z = roadside.position.z = ev.z;
      serviceLightMat.color.setRGB(1, 0.55, 0.15);

      // distant layers
      setColor(tmp, m.hills);
      setColor(tmp2, m.fog);
      (farHills.material as THREE.MeshBasicMaterial).color.copy(tmp).lerp(tmp2, 0.55).lerp(fog.color, t);
      (nearHills.material as THREE.MeshBasicMaterial).color.copy(tmp).lerp(tmp2, 0.2).lerp(fog.color, t);
      for (const cm of [cityMat, skylineMat]) {
        const u = cm.uniforms;
        u.uFacade.value.copy(tmp).multiplyScalar(0.8);
        setColor(u.uWindow.value, m.windows);
        u.uWindowI.value = m.windowI * light;
        u.uMid.value = s.mid;
      }
      setColor(treeMat.color, m.hills).multiplyScalar(1.6);

      // hero
      carBody.position.y = s.susY;
      carBody.rotation.set(s.pitch, 0, s.roll);
      for (let i = 0; i < wheels.length; i++) wheels[i].rotation.x = -s.wheelAngle;
      const halo = flags.bloom ? (quality === 'high' ? 0.5 : 0.3) : 0;
      setColor(tmp, m.tail);
      carGlows.set(0, -0.72, 0.78 + s.susY, 2.42, tmp, halo * tailBoost);
      carGlows.set(1, 0.72, 0.78 + s.susY, 2.42, tmp, halo * tailBoost);

      // traffic
      for (let i = 0; i < TRAFFIC_POOL; i++) {
        const v = s.traffic[i], slot = slots[i];
        slot.root.visible = v.active;
        roadU.uTraffic.value[i].set(v.x, v.z, v.active ? 1 : 0);
        const sh = shapes[v.type];
        if (v.active) {
          slot.root.position.set(v.x, 0, v.z);
          for (let k = 0; k < slot.variants.length; k++) slot.variants[k].visible = k === v.type;
          slot.paint.color.setHex(trafficPaints[v.color]);
          slot.paint.envMapIntensity = envScale;
        }
        for (let j = 0; j < 2; j++) {
          carGlows.set(2 + i * 2 + j, v.x + (j ? sh.tx : -sh.tx), sh.tailY, v.z + sh.half + 0.1, tmp, v.active ? halo * 0.8 : 0);
        }
      }
      carGlows.flush();

      return m.exposure * lerp(1, 0.92, t);
    },
    dispose() {
      disposeTree(scene);
      scene.clear();
    },
  };
}
