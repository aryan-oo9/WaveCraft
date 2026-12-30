/**
 * Illustrated 2D cockpit: three stacked canvases (static dash · live instruments · wheel).
 * The dash and wheel are painted only on resize; per frame only the mirrors, gauges
 * and LED EQ rectangles are repainted, and the wheel moves by CSS transform.
 */
import type { DirectorState } from './highwayDirector';

export interface Cockpit {
  root: HTMLDivElement;
  resize(width: number, height: number, dpr: number): void;
  draw(
    state: DirectorState,
    eq: Float32Array,
    peaks: Float32Array,
    tach: number,
    sway: number,
    bob: number,
    showRearMirror?: boolean,
    showSideMirror?: boolean,
  ): void;
  /** Screen y (CSS px) of the dashboard's top edge. */
  dashTop(): number;
  dispose(): void;
}

export const EQ_COLUMNS = 18;
const TAU = Math.PI * 2;
const NUM = Array.from({ length: 261 }, (_, i) => String(i));

type G = CanvasRenderingContext2D;

function path(g: G, pts: number[]) {
  g.beginPath();
  g.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.closePath();
}
function rounded(g: G, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}
/** Cheap layered glow: no shadowBlur, so it is safe to call every frame. */
function glowStroke(g: G, color: string, width: number) {
  g.strokeStyle = color;
  g.globalAlpha = 0.14;
  g.lineWidth = width * 4;
  g.stroke();
  g.globalAlpha = 0.3;
  g.lineWidth = width * 2;
  g.stroke();
  g.globalAlpha = 1;
  g.lineWidth = width;
  g.stroke();
}

export function createCockpit(): Cockpit {
  const root = document.createElement('div');
  root.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden';
  const layers = [0, 1, 2].map(() => {
    const c = document.createElement('canvas');
    c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%';
    root.appendChild(c);
    return c;
  });
  const [baseC, liveC, wheelC] = layers;
  const base = baseC.getContext('2d')!;
  const live = liveC.getContext('2d')!;
  const wheel = wheelC.getContext('2d')!;

  /* layout, in design units (reference frame 941 units tall) */
  let k = 1; /* device px per unit */
  let cssK = 1;
  let VW = 1672;
  let VH = 941;
  let off = 0; /* extra headroom above the 941-unit frame */
  let cx = 836;
  let eqX = 0, eqW = 0;
  let sideX = 14, sideY = 540, rearX = 1280, rearY = 92;
  let lastSway = NaN, lastBob = NaN;
  let showRearMirror = true;
  let showSideMirror = true;

  function sideShape(g: G) {
    g.beginPath();
    g.moveTo(sideX + 6, sideY + 92);
    g.bezierCurveTo(sideX + 8, sideY + 8, sideX + 70, sideY, sideX + 150, sideY + 4);
    g.bezierCurveTo(sideX + 248, sideY + 8, sideX + 262, sideY + 46, sideX + 258, sideY + 108);
    g.bezierCurveTo(sideX + 252, sideY + 168, sideX + 220, sideY + 180, sideX + 120, sideY + 174);
    g.bezierCurveTo(sideX + 36, sideY + 168, sideX + 4, sideY + 150, sideX + 6, sideY + 92);
    g.closePath();
  }
  const rearShape = (g: G) => rounded(g, rearX, rearY, 368, 122, 36);

  function paintBase() {
    const g = base;
    const oy = off;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, baseC.width, baseC.height);
    g.setTransform(k, 0, 0, k, 0, 0);

    /* red & white muscle-car hood just past the glass */
    g.save();
    g.beginPath();
    g.moveTo(cx - 420, oy + 668);
    g.quadraticCurveTo(cx + 40, oy + 598, VW, oy + 622);
    g.lineTo(VW, oy + 680);
    g.lineTo(cx - 420, oy + 680);
    g.closePath();
    g.fillStyle = '#4a0d14';
    g.fill();
    g.clip();
    g.fillStyle = '#c9c2bd';
    g.globalAlpha = 0.55;
    path(g, [cx - 30, oy + 690, cx + 30, oy + 590, cx + 62, oy + 590, cx + 8, oy + 690]);
    g.fill();
    path(g, [cx + 40, oy + 690, cx + 86, oy + 590, cx + 104, oy + 590, cx + 62, oy + 690]);
    g.fill();
    g.globalAlpha = 1;
    g.restore();
    g.beginPath();
    g.moveTo(cx - 420, oy + 668);
    g.quadraticCurveTo(cx + 40, oy + 598, VW, oy + 622);
    glowStroke(g, '#ff7a3a', 2);

    /* roof header */
    g.fillStyle = '#0b0708';
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(VW, 0);
    g.lineTo(VW, 16);
    g.quadraticCurveTo(cx, 6, 400, 34);
    g.quadraticCurveTo(290, 52, 262, 122);
    g.lineTo(0, 140);
    g.closePath();
    g.fill();

    /* left A-pillar */
    g.fillStyle = '#100a0c';
    path(g, [0, 0, 120, 0, 440, oy + 668, 350, oy + 690, 0, 120]);
    g.fill();
    g.beginPath();
    g.moveTo(112, 0);
    g.lineTo(428, oy + 660);
    glowStroke(g, '#a8481c', 3);
    g.beginPath();
    g.moveTo(262, 122);
    g.quadraticCurveTo(290, 52, 400, 34);
    glowStroke(g, '#a8481c', 2);
    /* quarter window frame */
    g.fillStyle = '#0d0809';
    path(g, [0, oy + 700, 350, oy + 660, 440, oy + 668, 440, oy + 720, 0, oy + 800]);
    g.fill();

    /* dashboard */
    const dash = g.createLinearGradient(0, oy + 640, 0, oy + 941);
    dash.addColorStop(0, '#1b1014');
    dash.addColorStop(0.2, '#100a0e');
    dash.addColorStop(1, '#070508');
    g.fillStyle = dash;
    g.beginPath();
    g.moveTo(0, oy + 752);
    g.quadraticCurveTo(230, oy + 690, 440, oy + 668);
    g.quadraticCurveTo(cx, oy + 628, cx + 420, oy + 650);
    g.lineTo(VW, oy + 666);
    g.lineTo(VW, VH);
    g.lineTo(0, VH);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(255,138,61,0.28)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(440, oy + 668);
    g.quadraticCurveTo(cx, oy + 628, cx + 420, oy + 650);
    g.lineTo(VW, oy + 666);
    g.stroke();

    /* instrument binnacle */
    g.fillStyle = '#0a070a';
    g.beginPath();
    g.ellipse(cx - 6, oy + 830, 250, 135, 0, 0, TAU);
    g.fill();
    g.strokeStyle = 'rgba(255,138,61,0.18)';
    g.stroke();

    /* EQ display recess */
    rounded(g, eqX - 16, oy + 712, eqW + 32, 128, 20);
    g.fillStyle = '#050305';
    g.fill();
    g.strokeStyle = 'rgba(255,162,69,0.25)';
    g.lineWidth = 2.5;
    g.stroke();
    /* vents */
    g.strokeStyle = 'rgba(255,255,255,0.07)';
    g.lineWidth = 5;
    for (let i = 0; i < 4; i++) {
      g.beginPath();
      g.moveTo(eqX, oy + 872 + i * 16);
      g.lineTo(eqX + eqW, oy + 872 + i * 16);
      g.moveTo(cx - 420, oy + 772 + i * 17);
      g.lineTo(cx - 318, oy + 764 + i * 17);
      g.stroke();
    }

    /* door + amber trim */
    g.fillStyle = '#0c0709';
    path(g, [0, oy + 790, 330, oy + 742, 430, VH, 0, VH]);
    g.fill();
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(122, VH + 6);
    g.lineTo(348, oy + 778);
    glowStroke(g, '#ff9a2e', 9);
    g.beginPath();
    g.moveTo(0, oy + 872);
    g.lineTo(96, oy + 832);
    glowStroke(g, '#c2571c', 4);

    /* mirror housings */
    if (showRearMirror) {
      g.fillStyle = '#150b0c';
      path(g, [rearX + 190, 0, rearX + 250, 0, rearX + 236, rearY, rearX + 178, rearY]);
      g.fill();
      rounded(g, rearX - 11, rearY - 11, 390, 144, 44);
      g.fill();
      glowStroke(g, '#8c3d1b', 3);
    }
    if (showSideMirror) {
      g.fillStyle = '#150b0c';
      g.save();
      g.translate(sideX + 130, sideY + 90);
      g.scale(1.12, 1.17);
      g.translate(-(sideX + 130), -(sideY + 90));
      sideShape(g);
      g.fill();
      glowStroke(g, '#a8481c', 3);
      g.restore();
    }

    /* gauge faces */
    for (let i = 0; i < 2; i++) {
      const x = cx + (i ? 108 : -112), y = oy + 815;
      g.beginPath();
      g.arc(x, y, 86, 0, TAU);
      g.fillStyle = '#080406';
      g.fill();
      glowStroke(g, '#ff9a2e', 4);
    }
  }

  function paintWheel() {
    const g = wheel;
    const oy = off;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, wheelC.width, wheelC.height);
    g.setTransform(k, 0, 0, k, 0, 0);
    const wx = cx - 10, wy = oy + 972, R = 330;

    g.lineCap = 'round';
    g.beginPath();
    g.arc(wx, wy, R, 0, TAU);
    g.strokeStyle = '#171013';
    g.lineWidth = 52;
    g.stroke();
    g.beginPath();
    g.arc(wx, wy, R + 24, Math.PI * 1.06, Math.PI * 1.94);
    glowStroke(g, '#b85420', 3);
    g.beginPath();
    g.arc(wx, wy, R - 25, Math.PI * 1.15, Math.PI * 1.85);
    g.strokeStyle = 'rgba(255,154,46,0.22)';
    g.lineWidth = 2;
    g.stroke();
    /* lower spoke + hub */
    g.fillStyle = '#130d10';
    g.beginPath();
    g.moveTo(wx - 290, VH + 40);
    g.quadraticCurveTo(wx - 200, oy + 872, wx - 90, oy + 868);
    g.lineTo(wx + 90, oy + 868);
    g.quadraticCurveTo(wx + 200, oy + 872, wx + 290, VH + 40);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(255,138,61,0.35)';
    g.lineWidth = 2;
    g.stroke();

    /* hands at 9 and 3 */
    for (let side = -1; side <= 1; side += 2) {
      g.save();
      g.translate(wx + side * 318, oy + 868);
      g.scale(-side, 1); /* drawn as the left hand, mirrored for the right */
      /* sleeve */
      g.fillStyle = '#151019';
      path(g, [-78, 40, 12, 52, -18, 150, -170, 150]);
      g.fill();
      g.fillStyle = '#2a1f2e';
      path(g, [-80, 34, 14, 46, 10, 64, -92, 50]);
      g.fill();
      /* palm */
      g.fillStyle = '#e3a878';
      g.beginPath();
      g.moveTo(-70, 40);
      g.bezierCurveTo(-92, -4, -56, -62, -4, -78);
      g.bezierCurveTo(30, -88, 58, -70, 52, -46);
      g.bezierCurveTo(48, -30, 30, -28, 24, -14);
      g.bezierCurveTo(48, -20, 68, -2, 56, 14);
      g.bezierCurveTo(44, 30, 24, 30, 10, 46);
      g.closePath();
      g.fill();
      /* cel shade */
      g.fillStyle = '#b8744f';
      g.beginPath();
      g.moveTo(-70, 40);
      g.bezierCurveTo(-52, 14, -18, 36, 10, 46);
      g.closePath();
      g.fill();
      /* finger creases */
      g.strokeStyle = '#a9653f';
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(-28, -56);
      g.quadraticCurveTo(2, -44, 26, -46);
      g.moveTo(-48, -30);
      g.quadraticCurveTo(-16, -16, 24, -14);
      g.stroke();
      g.beginPath();
      g.moveTo(-60, -28);
      g.quadraticCurveTo(-34, -74, 10, -80);
      glowStroke(g, '#ffc48a', 2);
      g.restore();
    }
  }

  function mirror(g: G, shape: (g: G) => void, x: number, y: number, w: number, h: number, s: DirectorState, isSide: boolean) {
    g.save();
    shape(g);
    g.clip();
    const vx = x + w * (isSide ? 0.62 : 0.5);
    const vy = y + h * 0.46;
    g.fillStyle = '#0b0a1c';
    g.fillRect(x, y, w, h);
    const inTunnel = s.tunnel.active && s.tunnel.startZ > 0 && s.tunnel.startZ - s.tunnel.length < 0;
    g.fillStyle = inTunnel ? '#1a0f0a' : '#1a1232';
    g.fillRect(x, vy - h * 0.2, w, h * 0.2);
    g.fillStyle = '#07070d';
    g.fillRect(x, vy, w, h);
    g.strokeStyle = 'rgba(220,215,230,0.45)';
    g.lineWidth = 2;
    g.beginPath();
    for (let i = -1; i <= 1; i += 2) {
      g.moveTo(vx, vy);
      g.lineTo(vx + i * w * 0.34, y + h);
    }
    g.stroke();

    /* lamps receding toward the vanishing point */
    g.fillStyle = '#ffa245';
    const phase = (s.distance / 28) % 1;
    for (let i = 0; i < 9; i++) {
      const depth = 1 + (i + phase) * 0.7;
      const p = 1.45 / depth;
      for (let side = -1; side <= 1; side += 2) {
        const lx = vx + side * w * 0.46 * p;
        g.globalAlpha = Math.min(1, 0.35 + p * 1.6) * Math.min(1, s.lampGlow + 0.15);
        g.beginPath();
        g.arc(lx, vy - h * 0.34 * p, 2 + p * 4, 0, TAU);
        g.fill();
        g.fillRect(lx - 2, vy + h * 0.1 * p, 4, h * 0.4 * p);
        g.fillRect(vx + side * w * 0.36 * p - 3, vy + h * 0.08 * p, 6 * p + 2, 3);
      }
    }
    g.globalAlpha = 1;

    /* headlights of the car about to overtake us */
    const o = s.overtake;
    if (o.active && o.z > 4) {
      const near = Math.max(0, Math.min(1, 1 - (o.z - 4) / 58));
      const laneSide = o.lane < 1 ? (isSide ? 0.04 : -1) : 1;
      if (!(isSide && o.lane > 1)) {
        const e = near * near;
        const hx = vx + laneSide * w * (0.04 + e * 0.2) * (isSide ? -3 : 1);
        const hy = vy + h * (0.06 + e * 0.2);
        const spread = 5 + e * w * 0.09;
        const r = 2 + e * 9;
        g.fillStyle = '#ffe6bd';
        for (let side = -1; side <= 1; side += 2) {
          g.globalAlpha = 0.18 + 0.25 * near;
          g.beginPath();
          g.arc(hx + side * spread, hy, r * 2.6, 0, TAU);
          g.fill();
          g.globalAlpha = 1;
          g.beginPath();
          g.arc(hx + side * spread, hy, r, 0, TAU);
          g.fill();
          g.globalAlpha = 0.35;
          g.fillRect(hx + side * spread - r / 2, hy + r, r, h * 0.3 * near);
          g.globalAlpha = 1;
        }
      }
    }
    g.restore();
  }

  function gauge(g: G, x: number, y: number, frac: number, label: string, unit: string) {
    g.strokeStyle = '#ffb04a';
    g.lineWidth = 2.5;
    g.beginPath();
    for (let i = 0; i <= 20; i++) {
      const a = Math.PI * 0.75 + (i / 20) * Math.PI * 1.5;
      const r0 = i % 5 === 0 ? 62 : 69;
      g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
      g.lineTo(x + Math.cos(a) * 76, y + Math.sin(a) * 76);
    }
    g.stroke();
    const a = Math.PI * 0.75 + Math.max(0, Math.min(1, frac)) * Math.PI * 1.5;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * 64, y + Math.sin(a) * 64);
    glowStroke(g, '#ff6a2a', 4);
    g.beginPath();
    g.arc(x, y, 9, 0, TAU);
    g.fillStyle = '#2a140c';
    g.fill();
    g.fillStyle = '#ffcf8a';
    g.textAlign = 'center';
    g.font = '600 24px ui-monospace, SFMono-Regular, Menlo, monospace';
    g.fillText(label, x, y + 36);
    g.font = '500 13px system-ui, sans-serif';
    g.fillText(unit, x, y + 52);
  }

  function draw(
    s: DirectorState,
    eq: Float32Array,
    peaks: Float32Array,
    tach: number,
    sway: number,
    bob: number,
    nextRearMirror = true,
    nextSideMirror = true,
  ) {
    if (nextRearMirror !== showRearMirror || nextSideMirror !== showSideMirror) {
      showRearMirror = nextRearMirror;
      showSideMirror = nextSideMirror;
      paintBase();
    }
    const g = live;
    const oy = off;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(rearX - 2, rearY - 2, 372, 126);
    g.clearRect(sideX - 2, sideY - 2, 268, 184);
    g.clearRect(cx - 205, oy + 725, 410, 180);
    g.clearRect(eqX - 12, oy + 716, eqW + 24, 120);

    if (showRearMirror) mirror(g, rearShape, rearX, rearY, 368, 122, s, false);
    if (showSideMirror) mirror(g, sideShape, sideX, sideY, 262, 180, s, true);

    const kmh = Math.round(Math.max(0, Math.min(260, s.speedKmh)));
    gauge(g, cx - 112, oy + 815, s.speedKmh / 200, NUM[kmh], 'km/h');
    gauge(g, cx + 108, oy + 815, tach, NUM[Math.round(tach * 8)], '×1000 rpm');

    const colW = eqW / EQ_COLUMNS;
    const segs = 9;
    const dim = 1 - s.pausedMix * 0.55;
    for (let i = 0; i < EQ_COLUMNS; i++) {
      const lit = Math.round(Math.min(1, eq[i]) * segs);
      const x = eqX + i * colW + colW * 0.14;
      for (let j = 0; j < segs; j++) {
        g.globalAlpha = j < lit || j === 0 ? dim : 0.07;
        g.fillStyle = j > 6 ? '#ffd27a' : '#ffa531';
        g.fillRect(x, oy + 822 - j * 11.5, colW * 0.72, 7.5);
      }
      const pk = Math.round(Math.min(1, peaks[i]) * segs);
      if (pk > 0) {
        g.globalAlpha = 0.75 * dim;
        g.fillStyle = '#ffe9bd';
        g.fillRect(x, oy + 822 - (pk - 1) * 11.5 - 2, colW * 0.72, 2.5);
      }
    }
    g.globalAlpha = 1;

    const sx = Math.round(sway * cssK * 20) / 20;
    const sy = Math.round(bob * cssK * 20) / 20;
    if (sx !== lastSway || sy !== lastBob) {
      lastSway = sx;
      lastBob = sy;
      wheelC.style.transform = `translate(${sx}px,${sy}px) rotate(${sway * 0.045}deg)`;
    }
  }

  function resize(width: number, height: number, dpr: number) {
    const unit = Math.min(height / 941, width / 1250);
    cssK = unit;
    k = unit * dpr;
    VW = width / unit;
    VH = height / unit;
    off = VH - 941;
    cx = VW / 2;
    eqX = cx + 372;
    eqW = Math.max(180, Math.min(420, VW - eqX - 40));
    sideX = 22;
    sideY = off + 528;
    rearX = VW - 390;
    rearY = 92;
    lastSway = lastBob = NaN;
    for (const c of layers) {
      c.width = Math.max(1, Math.round(width * dpr));
      c.height = Math.max(1, Math.round(height * dpr));
    }
    wheelC.style.transformOrigin = `50% ${(VH + 40) * unit}px`;
    paintBase();
    paintWheel();
  }

  return {
    root,
    resize,
    draw,
    dashTop: () => (off + 640) * cssK,
    dispose: () => {
      for (const c of layers) c.width = c.height = 0;
      root.remove();
    },
  };
}
