/**
 * meadowModels.ts — procedural geometry for Sunday Meadow.
 * Static parts under one pivot are merged into a single vertex-coloured mesh
 * to hold the whole scene under 30 draw calls.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const C = {
  orange: 0xe47c32,
  orangeDeep: 0xd96f29,
  rust: 0x6b3216,
  cream: 0xf5e4c3,
  tan: 0xf0b27a,
  dark: 0x35180c,
  nose: 0x8a3b35,
  blush: 0xee8a6a,
  charcoal: 0x25272d,
  charcoalSoft: 0x3a3d46,
  warmRing: 0xb98a5a,
  navy: 0x1e2336,
  navySoft: 0x343d5c,
  glass: 0x8fa3b8,
  label: 0xf0e2c4,
  hub: 0xf7f3e8,
  tape: 0x3b2a22,
};

export const CAT_POSITION = new THREE.Vector3(1.35, 0, 0.05);
export const WALKMAN_POSITION = new THREE.Vector3(4.3, 0.2, 1.45);
/** Head pivot relative to catRoot. */
const HEAD_OFFSET = new THREE.Vector3(0, 0.74, -0.95);

// ───────────────────────── geometry helpers ─────────────────────────

/** Normalise a primitive so it can be merged: non-indexed, with a flat colour. */
export function paint(geo: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.clearGroups();
  const n = g.attributes.position.count;
  const c = new THREE.Color(color);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return out;
}

interface Xf {
  p?: [number, number, number];
  r?: [number, number, number];
  s?: [number, number, number];
}
function xf<T extends THREE.BufferGeometry>(g: T, { p, r, s }: Xf): T {
  if (s) g.scale(...s);
  if (r) {
    g.rotateX(r[0]);
    g.rotateY(r[1]);
    g.rotateZ(r[2]);
  }
  if (p) g.translate(...p);
  return g;
}

const ball = (radius: number, color: number, t: Xf, w = 20, h = 14) =>
  paint(xf(new THREE.SphereGeometry(radius, w, h), t), color);

const tube = (points: [number, number, number][], radius: number, color: number, segs = 24) =>
  paint(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), segs, radius, 7, false),
    color,
  );

/** Tube with rounded ends, for face lines. */
function stroke(points: [number, number, number][], radius: number, color: number): THREE.BufferGeometry[] {
  const first = points[0];
  const last = points[points.length - 1];
  return [
    tube(points, radius, color),
    ball(radius, color, { p: first }, 7, 6),
    ball(radius, color, { p: last }, 7, 6),
  ];
}

// ───────────────────────── textures ─────────────────────────

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  draw(el.getContext('2d')!);
  const tex = new THREE.CanvasTexture(el);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Near-white felt speckle, multiplied over vertex colours. */
export function furTexture(): THREE.CanvasTexture {
  const tex = canvas(256, 256, (g) => {
    g.fillStyle = '#f7f7f7';
    g.fillRect(0, 0, 256, 256);
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 5200; i++) {
      const v = rnd() < 0.5 ? 205 : 255;
      g.strokeStyle = `rgba(${v},${v},${v},0.55)`;
      const x = rnd() * 256;
      const y = rnd() * 256;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + rnd() * 3 - 1.5, y + 2 + rnd() * 3);
      g.stroke();
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function tailTexture(): THREE.CanvasTexture {
  return canvas(256, 16, (g) => {
    g.fillStyle = '#e47c32';
    g.fillRect(0, 0, 256, 16);
    g.fillStyle = '#9a4a1e';
    for (const x of [62, 122, 182]) g.fillRect(x, 0, 24, 16);
    g.fillRect(234, 0, 22, 16);
  });
}

/** Soft radial shadows for cat + Walkman baked into one texture (world XZ). */
function shadowTexture(area: { x: number; z: number; w: number; d: number }): THREE.CanvasTexture {
  const W = 512;
  const H = Math.round((W * area.d) / area.w);
  return canvas(W, H, (g) => {
    const blob = (x: number, z: number, rx: number, rz: number, alpha: number, rot = 0) => {
      const px = ((x - area.x) / area.w + 0.5) * W;
      const pz = ((z - area.z) / area.d + 0.5) * H;
      g.save();
      g.translate(px, pz);
      g.rotate(rot);
      g.scale((rx / area.w) * W, (rz / area.d) * H);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      grad.addColorStop(0, `rgba(8,20,4,${alpha})`);
      grad.addColorStop(0.55, `rgba(8,20,4,${alpha * 0.7})`);
      grad.addColorStop(1, 'rgba(8,20,4,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, 1, 0, Math.PI * 2);
      g.fill();
      g.restore();
    };
    const { x, z } = CAT_POSITION;
    blob(x + 0.1, z - 0.85, 1.95, 1.55, 0.62); // head
    blob(x + 0.1, z + 0.85, 1.35, 1.5, 0.6); // body
    blob(x - 1.15, z + 0.55, 0.8, 0.5, 0.45, 0.45);
    blob(x + 1.15, z + 0.55, 0.8, 0.5, 0.45, -0.45);
    blob(x - 0.45, z + 1.9, 0.55, 0.75, 0.45);
    blob(x + 0.55, z + 1.9, 0.55, 0.75, 0.45);
    blob(x + 1.2, z + 1.85, 1.1, 0.65, 0.42);
    blob(WALKMAN_POSITION.x + 0.08, WALKMAN_POSITION.z + 0.08, 1.0, 1.15, 0.65, 0.3);
  });
}

export function buildContactShadow(): THREE.Mesh {
  const area = { x: 2.2, z: 0.3, w: 8, d: 7 };
  const geo = new THREE.PlaneGeometry(area.w, area.d).rotateX(-Math.PI / 2).translate(area.x, 0.045, area.z);
  const mat = new THREE.MeshBasicMaterial({ map: shadowTexture(area), transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1;
  return mesh;
}

// ───────────────────────── cat ─────────────────────────

const HEAD = { w: 2.45, h: 1.08, d: 1.98, r: 0.5 };

/** Height of the rounded-box head's top surface at (x,z), for draping decals. */
function headTop(x: number, z: number): number {
  const dx = Math.max(0, Math.abs(x) - (HEAD.w / 2 - HEAD.r));
  const dz = Math.max(0, Math.abs(z) - (HEAD.d / 2 - HEAD.r));
  return HEAD.h / 2 - HEAD.r + Math.sqrt(Math.max(0, HEAD.r * HEAD.r - dx * dx - dz * dz));
}

/** Flat rounded decal laid onto the head surface. */
function headDecal(cx: number, cz: number, rx: number, rz: number, angle: number, color: number, lift = 0.012) {
  const g = new THREE.RingGeometry(0.001, 1, 24, 8).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  for (let i = 0; i < p.count; i++) {
    const lx = p.getX(i) * rx;
    const lz = p.getZ(i) * rz;
    const x = cx + lx * cos - lz * sin;
    const z = cz + lx * sin + lz * cos;
    p.setXYZ(i, x, headTop(x, z) + lift, z);
  }
  g.computeVertexNormals();
  return paint(g, color);
}

/** Face line that follows the head surface. */
function headLine(points: [number, number][], radius: number, color: number) {
  return stroke(
    points.map(([x, z]) => [x, headTop(x, z) + radius * 0.6, z] as [number, number, number]),
    radius,
    color,
  );
}

function headGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    paint(new RoundedBoxGeometry(HEAD.w, HEAD.h, HEAD.d, 6, HEAD.r), C.orange),
    // forehead stripes
    headDecal(0, -0.6, 0.1, 0.32, 0, C.rust),
    headDecal(-0.34, -0.57, 0.085, 0.26, -0.22, C.rust),
    headDecal(0.34, -0.57, 0.085, 0.26, 0.22, C.rust),
    // blush
    headDecal(-0.84, 0.4, 0.2, 0.12, 0.1, C.blush),
    headDecal(0.84, 0.4, 0.2, 0.12, -0.1, C.blush),
    // muzzle puffs
    ball(0.25, C.cream, { p: [-0.17, 0.46, 0.55], s: [1.1, 0.55, 0.85] }),
    ball(0.25, C.cream, { p: [0.17, 0.46, 0.55], s: [1.1, 0.55, 0.85] }),
    // nose
    ball(0.085, C.nose, { p: [0, 0.61, 0.43], s: [1.25, 0.75, 0.9] }),
    // ":3" mouth sitting on the muzzle
    ...stroke([[-0.2, 0.595, 0.58], [-0.1, 0.6, 0.66], [0, 0.6, 0.57]], 0.022, C.dark),
    ...stroke([[0, 0.6, 0.57], [0.1, 0.6, 0.66], [0.2, 0.595, 0.58]], 0.022, C.dark),
  ];
  for (const side of [-1, 1]) {
    // closed, contented eyes
    parts.push(...headLine([[side * 0.76, 0.02], [side * 0.55, 0.15], [side * 0.34, 0.03]], 0.04, C.dark));
    // whiskers
    for (const [z0, z1] of [[0.38, 0.33], [0.54, 0.6]]) {
      parts.push(...headLine([[side * 0.74, z0 + 0.1], [side * 1.08, z1 + 0.1]], 0.016, C.cream));
    }
  }
  return merge(parts);
}

function earGeometry(side: number): THREE.BufferGeometry {
  const triangle = (w: number, h: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w, 0);
    s.quadraticCurveTo(-w * 0.55, h * 0.7, -w * 0.12, h);
    s.quadraticCurveTo(0, h * 1.08, w * 0.12, h);
    s.quadraticCurveTo(w * 0.55, h * 0.7, w, 0);
    s.closePath();
    return s;
  };
  const extrude = (shape: THREE.Shape, depth: number, bevel: number) =>
    new THREE.ExtrudeGeometry(shape, {
      depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 10,
    }).rotateX(-Math.PI / 2);
  const outer = paint(extrude(triangle(0.46, 0.76), 0.22, 0.09), C.orangeDeep);
  const inner = paint(extrude(triangle(0.25, 0.46), 0.04, 0.03), C.tan);
  inner.translate(0, 0.3, -0.07);
  const g = merge([outer, inner]);
  g.rotateY(-side * 0.3);
  return g;
}

function bodyGeometry(): THREE.BufferGeometry {
  return merge([
    ball(1, C.orange, { s: [0.88, 0.52, 1.05] }, 32, 22),
    ball(1, C.cream, { p: [0, 0.17, 0.13], s: [0.6, 0.4, 0.72] }, 28, 20),
    // side tabby marks
    ball(0.2, C.rust, { p: [-0.73, 0.25, -0.05], r: [0, -0.3, 0.75], s: [1.05, 0.22, 0.42] }),
    ball(0.2, C.rust, { p: [0.73, 0.25, -0.05], r: [0, 0.3, -0.75], s: [1.05, 0.22, 0.42] }),
  ]);
}

/** Plump stub running along +Z from its pivot, with a cream paw cap. */
function limbGeometry(length: number, radius: number): THREE.BufferGeometry {
  const fur = paint(new THREE.CapsuleGeometry(radius, length, 6, 18).rotateX(Math.PI / 2).translate(0, 0, length / 2), C.orange);
  const paw = ball(radius * 1.08, C.cream, { p: [0, 0.01, length + 0.03], s: [1, 0.98, 1.05] });
  const toes: THREE.BufferGeometry[] = [];
  for (const x of [-0.08, 0.08]) {
    toes.push(
      ...stroke(
        [[x, radius * 0.93, length + 0.11], [x, radius * 0.66, length + 0.26], [x, radius * 0.34, length + 0.33]],
        0.012,
        C.tan,
      ),
    );
  }
  return merge([fur, paw, ...toes]);
}

const TAIL_POINTS: [number, number, number][] = [
  [0, 0, -0.15], [0.3, 0, 0.45], [0.85, 0, 0.6], [1.35, 0.02, 0.4], [1.5, 0.04, -0.02],
];

function tailGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(TAIL_POINTS.map((p) => new THREE.Vector3(...p)));
  const radius = 0.22;
  const body = new THREE.TubeGeometry(curve, 48, radius, 14, false).toNonIndexed();
  const end = curve.getPoint(1);
  const cap = new THREE.SphereGeometry(radius, 14, 10).translate(end.x, end.y, end.z).toNonIndexed();
  const uv = cap.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.97, 0.5);
  body.clearGroups();
  cap.clearGroups();
  return merge([body, cap]);
}

function headphonesGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    paint(new THREE.TorusGeometry(1.42, 0.115, 12, 48, Math.PI).rotateX(-Math.PI / 2).scale(1, 1, 1.02), C.charcoal),
  ];
  for (const side of [-1, 1]) {
    const cup = (r: number, len: number, x: number, color: number) =>
      paint(new THREE.CylinderGeometry(r, r, len, 28).rotateZ(Math.PI / 2).translate(side * x, 0, 0.06), color);
    const ring = (r: number, t: number, x: number, color: number) =>
      paint(new THREE.TorusGeometry(r, t, 10, 32).rotateY(Math.PI / 2).translate(side * x, 0, 0.06), color);
    parts.push(
      cup(0.5, 0.2, 1.3, C.charcoalSoft), // cushion
      ring(0.42, 0.09, 1.23, C.charcoalSoft),
      cup(0.46, 0.3, 1.5, C.charcoal),
      ring(0.4, 0.06, 1.64, C.charcoal),
      ring(0.27, 0.035, 1.66, C.warmRing),
      cup(0.16, 0.06, 1.66, C.charcoalSoft),
    );
  }
  return merge(parts);
}

export interface CatRig {
  catRoot: THREE.Group;
  headPivot: THREE.Group;
  earLPivot: THREE.Group;
  earRPivot: THREE.Group;
  bodyPivot: THREE.Group;
  armLPivot: THREE.Group;
  armRPivot: THREE.Group;
  legLPivot: THREE.Group;
  legRPivot: THREE.Group;
  tailPivot: THREE.Group;
  headphonesGroup: THREE.Group;
}

export function buildCat(fur: THREE.Texture): CatRig {
  const plush = new THREE.MeshStandardMaterial({ vertexColors: true, map: fur, roughness: 0.9, metalness: 0 });
  const tailMat = new THREE.MeshStandardMaterial({ map: tailTexture(), roughness: 0.9, metalness: 0 });
  const gear = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });

  const pivot = (parent: THREE.Object3D, name: string, pos: [number, number, number]) => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(...pos);
    parent.add(g);
    return g;
  };
  const mesh = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material = plush) => {
    const m = new THREE.Mesh(geo, mat);
    parent.add(m);
    return m;
  };

  const catRoot = new THREE.Group();
  catRoot.name = 'catRoot';
  catRoot.position.copy(CAT_POSITION);

  const bodyPivot = pivot(catRoot, 'bodyPivot', [0, 0.45, 0.65]);
  mesh(bodyPivot, bodyGeometry());

  const headPivot = pivot(catRoot, 'headPivot', HEAD_OFFSET.toArray());
  mesh(headPivot, headGeometry());

  const earLPivot = pivot(headPivot, 'earLPivot', [-0.74, 0.1, -0.72]);
  const earRPivot = pivot(headPivot, 'earRPivot', [0.74, 0.1, -0.72]);
  mesh(earLPivot, earGeometry(-1));
  mesh(earRPivot, earGeometry(1));

  const headphonesGroup = pivot(headPivot, 'headphonesGroup', [0, 0.02, 0]);
  mesh(headphonesGroup, headphonesGeometry(), gear);

  const armLPivot = pivot(catRoot, 'armLPivot', [-0.6, 0.45, 0.28]);
  const armRPivot = pivot(catRoot, 'armRPivot', [0.6, 0.45, 0.28]);
  mesh(armLPivot, limbGeometry(0.78, 0.25));
  mesh(armRPivot, limbGeometry(0.78, 0.25));

  const legLPivot = pivot(catRoot, 'legLPivot', [-0.4, 0.36, 1.28]);
  const legRPivot = pivot(catRoot, 'legRPivot', [0.4, 0.36, 1.28]);
  mesh(legLPivot, limbGeometry(0.62, 0.3));
  mesh(legRPivot, limbGeometry(0.62, 0.3));

  const tailPivot = pivot(catRoot, 'tailPivot', [0.45, 0.22, 1.35]);
  mesh(tailPivot, tailGeometry(), tailMat);

  return {
    catRoot, headPivot, earLPivot, earRPivot, bodyPivot,
    armLPivot, armRPivot, legLPivot, legRPivot, tailPivot, headphonesGroup,
  };
}

/** World position of the top of an earcup (side −1 left, +1 right). */
export function earcupPosition(side: number): THREE.Vector3 {
  return new THREE.Vector3(side * 1.52, 0.48, 0.06).add(HEAD_OFFSET).add(CAT_POSITION);
}

// ───────────────────────── Walkman & cable ─────────────────────────

export interface WalkmanRig {
  walkmanGroup: THREE.Group;
  reelL: THREE.Group;
  reelR: THREE.Group;
  led: THREE.MeshBasicMaterial;
}

const WALKMAN_YAW = 0.3;

export function buildWalkman(): WalkmanRig {
  const walkmanGroup = new THREE.Group();
  walkmanGroup.name = 'walkmanGroup';
  walkmanGroup.position.copy(WALKMAN_POSITION);
  walkmanGroup.rotation.y = WALKMAN_YAW;

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  const box = (w: number, h: number, d: number, r: number, color: number, p: [number, number, number]) =>
    paint(new RoundedBoxGeometry(w, h, d, 3, r).translate(...p), color);

  const parts: THREE.BufferGeometry[] = [
    box(1.2, 0.34, 1.6, 0.11, C.navy, [0, 0, 0]),
    // cassette door, shell and window
    box(1.06, 0.06, 0.76, 0.028, C.navySoft, [0, 0.17, -0.34]),
    box(0.94, 0.04, 0.62, 0.018, C.label, [0, 0.2, -0.34]),
    box(0.82, 0.03, 0.4, 0.014, C.glass, [0, 0.222, -0.33]),
    box(0.3, 0.015, 0.14, 0.006, C.tape, [0, 0.238, -0.33]),
  ];
  // three tactile buttons
  for (let i = -1; i <= 1; i++) parts.push(box(0.24, 0.1, 0.15, 0.045, C.glass, [i * 0.3, 0.18, 0.19]));
  // speaker grille
  for (let ix = -3; ix <= 3; ix++) {
    for (let iz = 0; iz < 3; iz++) parts.push(ball(0.033, C.charcoalSoft, { p: [ix * 0.13, 0.17, 0.42 + iz * 0.12] }, 7, 5));
  }
  walkmanGroup.add(new THREE.Mesh(merge(parts), mat));

  const reel = (name: string, x: number) => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, 0.262, -0.33);
    const bits = [
      paint(new THREE.CylinderGeometry(0.172, 0.172, 0.022, 24), C.tape),
      paint(new THREE.TorusGeometry(0.115, 0.035, 6, 24).rotateX(Math.PI / 2).translate(0, 0.018, 0), C.hub),
    ];
    // three spokes make rotation readable
    for (let i = 0; i < 3; i++) {
      bits.push(
        paint(new THREE.BoxGeometry(0.038, 0.022, 0.12).translate(0, 0.02, 0.055).rotateY((i * Math.PI * 2) / 3), C.hub),
      );
    }
    g.add(new THREE.Mesh(merge(bits), mat));
    walkmanGroup.add(g);
    return g;
  };
  const reelL = reel('reelL', -0.215);
  const reelR = reel('reelR', 0.215);

  const led = new THREE.MeshBasicMaterial({ color: 0x4a2a10 });
  const ledMesh = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 8), led);
  ledMesh.position.set(0.45, 0.2, 0.06);
  walkmanGroup.add(ledMesh);

  return { walkmanGroup, reelL, reelR, led };
}

/** Coiled lead from the Walkman jack to the right earcup; mid-span sways in the breeze. */
export function buildCable(sway: { value: number }): THREE.Mesh {
  const jack = new THREE.Vector3(0.28, 0.08, -0.82)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), WALKMAN_YAW)
    .add(WALKMAN_POSITION);
  const cup = earcupPosition(1).add(new THREE.Vector3(0.12, -0.45, 0.35));
  const spine = new THREE.CatmullRomCurve3([
    cup,
    new THREE.Vector3(cup.x + 0.4, 0.16, cup.z + 0.65),
    new THREE.Vector3((cup.x + jack.x) / 2 + 0.45, 0.14, (cup.z + jack.z) / 2 + 0.2),
    new THREE.Vector3(jack.x + 0.15, 0.2, jack.z - 0.45),
    jack,
  ]);
  const N = 420;
  const coils = 30;
  const pts: THREE.Vector3[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const p = spine.getPointAt(t);
    const side = new THREE.Vector3().crossVectors(spine.getTangentAt(t), up).normalize();
    const coil = THREE.MathUtils.smoothstep(t, 0.18, 0.28) * (1 - THREE.MathUtils.smoothstep(t, 0.72, 0.82));
    const a = t * coils * Math.PI * 2;
    p.addScaledVector(side, Math.cos(a) * 0.085 * coil).addScaledVector(up, Math.sin(a) * 0.085 * coil);
    pts.push(p);
  }
  const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 620, 0.033, 5, false);
  const mat = new THREE.MeshStandardMaterial({ color: 0xbdb7aa, roughness: 0.9, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSway = sway;
    shader.vertexShader = 'uniform float uSway;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n float belly = sin(3.14159265 * uv.x); transformed.x += uSway * belly * belly; transformed.z += uSway * 0.5 * belly * belly;',
    );
  };
  return new THREE.Mesh(geo, mat);
}

// ───────────────────────── wildlife ─────────────────────────

export interface ButterflyRig {
  butterflyGroup: THREE.Group;
  wingL: THREE.Group;
  wingR: THREE.Group;
}

export function buildButterfly(): ButterflyRig {
  const butterflyGroup = new THREE.Group();
  butterflyGroup.name = 'butterflyGroup';
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.88, metalness: 0, side: THREE.DoubleSide,
    emissive: 0x0a2560, emissiveIntensity: 0.6,
  });
  const wing = (side: number) => {
    const tri = (pts: [number, number][], color: number, y = 0) => {
      const g = new THREE.BufferGeometry();
      const v: number[] = [];
      for (let i = 1; i < pts.length - 1; i++) {
        // keep both wings wound to face upward
        const order = side === 1 ? [pts[0], pts[i + 1], pts[i]] : [pts[0], pts[i], pts[i + 1]];
        for (const [x, z] of order) v.push(x * side, y, z);
      }
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((v.length / 3) * 2), 2));
      const normals = new Float32Array(v.length);
      for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
      g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      return paint(g, color);
    };
    const parts = [
      tri([[0.02, -0.05], [0.44, -0.34], [0.48, -0.08], [0.05, 0.03]], 0x2f7bff),
      tri([[0.02, 0.02], [0.33, 0.06], [0.28, 0.3], [0.08, 0.22]], 0x55a2ff),
      tri([[0.14, -0.08], [0.36, -0.22], [0.38, -0.09]], 0x9fd0ff, 0.006),
    ];
    if (side === 1) parts.push(ball(0.05, 0x1b1d2c, { s: [0.8, 0.8, 4] }, 8, 6));
    const g = new THREE.Group();
    g.add(new THREE.Mesh(merge(parts), mat));
    butterflyGroup.add(g);
    return g;
  };
  return { butterflyGroup, wingL: wing(-1), wingR: wing(1) };
}

export function buildLadybug(): THREE.Mesh {
  const parts = [
    ball(0.11, 0xd5261c, { s: [0.9, 0.65, 1.05] }),
    ball(0.055, 0x151515, { p: [0, 0.01, -0.11] }),
    tube([[0, 0.072, -0.09], [0, 0.078, 0], [0, 0.066, 0.1]], 0.008, 0x151515, 8),
  ];
  for (const [x, z] of [[-0.05, -0.02], [0.05, -0.02], [-0.04, 0.055], [0.04, 0.055]]) {
    parts.push(ball(0.022, 0x151515, { p: [x, 0.06, z], s: [1, 0.5, 1] }, 8, 6));
  }
  return new THREE.Mesh(merge(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
}

// ───────────────────────── vegetation ─────────────────────────

/** One instance = a three-blade tuft. `position.y / height` drives bending. */
export function grassTuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const blade = (yaw: number, ox: number, oz: number, h: number, w: number, lean: number) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const v = (x: number, y: number, z: number) => [ox + x * c - z * s, y, oz + x * s + z * c];
    const a = v(-w, 0, 0);
    const b = v(w, 0, 0);
    const m = v(-w * 0.65, h * 0.6, lean * 0.4);
    const n = v(w * 0.65, h * 0.6, lean * 0.4);
    const t = v(0, h, lean);
    pos.push(...a, ...b, ...n, ...a, ...n, ...m, ...m, ...n, ...t);
  };
  blade(0.3, 0, 0, 0.36, 0.05, 0.2);
  blade(2.4, 0.09, 0.05, 0.28, 0.046, 0.2);
  blade(4.5, -0.07, 0.08, 0.31, 0.046, 0.22);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // Upward normals: blades light like the lawn beneath them.
  const normals = new Float32Array(pos.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return g;
}

export const DAISY_HEIGHT = 0.36;

/** Daisy head; `aTint` = 1 on petals so instance colour leaves the centre golden. */
export function daisyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tag = (g: THREE.BufferGeometry, v: number) => {
    g.deleteAttribute('uv');
    g.setAttribute('aTint', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1));
    return g;
  };
  const petals = 9;
  for (let i = 0; i < petals; i++) {
    const petal = new THREE.CircleGeometry(1, 10)
      .scale(0.068, 0.135, 1)
      .rotateX(-Math.PI / 2)
      .translate(0, 0, 0.16)
      .rotateX(-0.12)
      .rotateY((i / petals) * Math.PI * 2)
      .translate(0, DAISY_HEIGHT + (i % 2) * 0.006, 0);
    parts.push(tag(paint(petal, 0xffffff), 1));
  }
  parts.push(tag(ball(0.082, 0xf2b01e, { p: [0, DAISY_HEIGHT + 0.012, 0], s: [1, 0.6, 1] }, 10, 6), 0));
  return merge(parts);
}

/** Dispose every geometry, material and texture reachable from a scene. */
export function disposeTree(root: THREE.Object3D) {
  const materials = new Set<THREE.Material>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    if (Array.isArray(m.material)) m.material.forEach((x) => materials.add(x));
    else if (m.material) materials.add(m.material);
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
  });
  materials.forEach((mat) => {
    for (const v of Object.values(mat)) if (v && (v as THREE.Texture).isTexture) (v as THREE.Texture).dispose();
    mat.dispose();
  });
}
