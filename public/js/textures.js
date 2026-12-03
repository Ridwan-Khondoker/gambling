// Procedural canvas textures for the 3D table: felt layout, wood, the wheel's
// number ring, chip faces, carpet and soft glows. Everything is drawn here so
// the game ships no image files.
import { WHEEL_ORDER, colorOf } from './bets.js';
import * as LY from './layout.js';

export const SERIF = '"Playfair Display", Georgia, "Times New Roman", serif';
export const SANS = 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const TAU = Math.PI * 2;

export function makeCanvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Grey value noise, for bump maps (felt fibre, leather grain). */
export function noiseCanvas(size = 256, { seed = 7, amount = 90, blur = 0 } = {}) {
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  const r = rng(seed);
  for (let i = 0; i < size * size; i++) {
    const v = 128 + (r() - 0.5) * amount;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (blur) {
    // Soften by drawing the tile over itself, offset, a few times.
    g.globalAlpha = 0.5;
    for (let k = 1; k <= blur; k++) {
      g.drawImage(c, k, 0);
      g.drawImage(c, 0, k);
      g.drawImage(c, k - size, 0);
      g.drawImage(c, 0, k - size);
    }
    g.globalAlpha = 1;
  }
  return c;
}

/** Lacquered wood with long grain running along x. */
export function woodCanvas(w = 1024, h = 256, { light = [96, 44, 22], dark = [38, 15, 7], seed = 3, rings = 26 } = {}) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const r = rng(seed);
  const p1 = r() * TAU;
  const p2 = r() * TAU;
  // fibre streaks: a smoothed random walk down the rows
  const streak = new Float32Array(h);
  let a = 0;
  for (let y = 0; y < h; y++) {
    a = a * 0.82 + (r() - 0.5) * 0.5;
    streak[y] = a;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const fx = x / w;
      const fy = y / h;
      // long, gently wandering grain (whole waves only, so the texture tiles along x)
      const warp = 0.45 * Math.sin(fx * TAU + p1 + fy * 2) + 0.16 * Math.sin(fx * TAU * 3 + p2);
      const v = 0.5 + 0.5 * Math.sin((fy * rings + warp) * TAU);
      const n = (r() - 0.5) * 0.05;
      const k = Math.min(1, Math.max(0, 0.3 + v ** 1.6 * 0.38 + streak[y] * 0.32 + n));
      const i = (y * w + x) * 4;
      img.data[i] = light[0] + (dark[0] - light[0]) * k;
      img.data[i + 1] = light[1] + (dark[1] - light[1]) * k;
      img.data[i + 2] = light[2] + (dark[2] - light[2]) * k;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Soft round glow, white centre fading out (for sparkles, dust and light pools). */
export function glowCanvas(size = 128, inner = 0) {
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, size * inner * 0.5, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,.55)');
  grd.addColorStop(0.6, 'rgba(255,255,255,.12)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return c;
}

/** Thin bright ring (win glow under a stack, landing bursts). */
export function ringCanvas(size = 256) {
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.62, 'rgba(255,255,255,0)');
  grd.addColorStop(0.8, 'rgba(255,255,255,1)');
  grd.addColorStop(0.88, 'rgba(255,255,255,.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return c;
}

/** Patterned casino carpet tile. */
export function carpetCanvas(size = 512) {
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  g.fillStyle = '#1b0b0a';
  g.fillRect(0, 0, size, size);
  const r = rng(11);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = r() > 0.5 ? 'rgba(0,0,0,.18)' : 'rgba(255,190,140,.05)';
    g.fillRect(r() * size, r() * size, 2, 2);
  }
  const q = size / 4;
  g.lineWidth = 3;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const cx = x * q + q / 2;
      const cy = y * q + q / 2;
      g.strokeStyle = 'rgba(150,96,40,.22)';
      g.beginPath();
      g.moveTo(cx, cy - q * 0.42);
      g.lineTo(cx + q * 0.42, cy);
      g.lineTo(cx, cy + q * 0.42);
      g.lineTo(cx - q * 0.42, cy);
      g.closePath();
      g.stroke();
      g.fillStyle = (x + y) % 2 ? 'rgba(70,16,20,.8)' : 'rgba(16,32,28,.8)';
      g.beginPath();
      g.arc(cx, cy, q * 0.13, 0, TAU);
      g.fill();
      g.strokeStyle = 'rgba(190,140,60,.22)';
      g.lineWidth = 2;
      g.stroke();
      g.lineWidth = 3;
    }
  }
  return c;
}

// ------------------------------------------------------------------ felt layout

const LINE = 'rgba(240, 214, 140, .9)';
const LINE_SOFT = 'rgba(240, 214, 140, .55)';

function text(g, str, x, y, font, color, turn = false) {
  g.save();
  g.translate(x, y);
  if (turn) g.rotate(-Math.PI / 2);
  g.font = font;
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(str, 0, 1);
  g.restore();
}

function diamond(g, cx, cy, w, h, fill, turn) {
  g.save();
  g.translate(cx, cy);
  if (turn) g.rotate(-Math.PI / 2);
  g.beginPath();
  g.moveTo(0, -h / 2);
  g.lineTo(w / 2, 0);
  g.lineTo(0, h / 2);
  g.lineTo(-w / 2, 0);
  g.closePath();
  const grd = g.createLinearGradient(0, -h / 2, 0, h / 2);
  grd.addColorStop(0, fill[0]);
  grd.addColorStop(1, fill[1]);
  g.fillStyle = grd;
  g.fill();
  g.strokeStyle = LINE;
  g.lineWidth = 1.4;
  g.stroke();
  g.restore();
}

/** The betting layout, in layout units. `turn` rotates the lettering for the portrait camera. */
function drawLayout(g, turn) {
  const { M, L, S, X0 } = LY;
  g.lineJoin = 'round';

  // Zero: a pointed cell at the head of the layout.
  const zy0 = M;
  const zy1 = M + 3 * S;
  g.beginPath();
  g.moveTo(X0, zy0);
  g.lineTo(M + 24, zy0);
  g.lineTo(M, (zy0 + zy1) / 2);
  g.lineTo(M + 24, zy1);
  g.lineTo(X0, zy1);
  g.closePath();
  g.fillStyle = 'rgba(22, 140, 82, .55)';
  g.fill();

  // Number ovals
  const rad = Math.min(L, S) * 0.37;
  for (const c of LY.cells) {
    const cx = c.x + c.w / 2;
    const cy = c.y + c.h / 2;
    const fill = { red: ['#d0333b', '#8d151b'], black: ['#33343a', '#0b0b0d'], green: ['#25b36d', '#0b6036'] }[c.color];
    const grd = g.createRadialGradient(cx - rad * 0.3, cy - rad * 0.35, rad * 0.1, cx, cy, rad);
    grd.addColorStop(0, fill[0]);
    grd.addColorStop(1, fill[1]);
    g.beginPath();
    if (c.n === 0) g.ellipse(cx + 4, cy, rad, rad * 1.18, 0, 0, TAU);
    else g.arc(cx, cy, rad, 0, TAU);
    g.fillStyle = grd;
    g.fill();
    g.strokeStyle = LINE_SOFT;
    g.lineWidth = 1.1;
    g.stroke();
    text(g, String(c.n), c.n === 0 ? cx + 4 : cx, cy, `700 ${turn ? 22 : 24}px ${SANS}`, '#fbf3df', turn);
  }

  // Grid lines
  g.strokeStyle = LINE;
  g.lineWidth = 1.8;
  g.beginPath();
  g.moveTo(X0, zy0);
  g.lineTo(M + 24, zy0);
  g.lineTo(M, (zy0 + zy1) / 2);
  g.lineTo(M + 24, zy1);
  g.lineTo(X0, zy1);
  g.stroke();
  for (const c of LY.cells) if (c.n !== 0) g.strokeRect(c.x, c.y, c.w, c.h);
  for (const b of LY.boxes) g.strokeRect(b.x, b.y, b.w, b.h);

  // Outside bets
  for (const b of LY.boxes) {
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    if (b.diamond) {
      const fill = b.diamond === 'red' ? ['#e0434b', '#93161d'] : ['#3d3e44', '#050506'];
      diamond(g, cx, cy, turn ? b.h * 0.7 : b.w * 0.5, turn ? b.w * 0.5 : b.h * 0.62, fill, turn);
    } else if (b.small) {
      text(g, b.label, cx, cy, `600 ${turn ? 15 : 15}px ${SANS}`, '#f3dd9b', turn);
    } else {
      // Long boxes keep their lettering along the box.
      text(g, b.label.toUpperCase(), cx, cy, `600 ${b.label.length > 6 ? 17 : 18}px ${SANS}`, '#f3dd9b', false);
    }
  }

  // Double border around the whole layout
  g.strokeStyle = LINE;
  g.lineWidth = 2.4;
  g.strokeRect(M - 4, M - 4, LY.W - 2 * M + 8, LY.H - 2 * M + 8);
  g.strokeStyle = LINE_SOFT;
  g.lineWidth = 1;
  g.strokeRect(M - 9, M - 9, LY.W - 2 * M + 18, LY.H - 2 * M + 18);
}

/**
 * The whole felt top: cloth, the printed layout and the house lettering.
 * `table` = world bounds of the felt, `layout` = where layout (0, 0) sits and its scale (m/unit).
 */
export function drawFelt(c, { table, layout, turn = false }) {
  const g = c.getContext('2d');
  const tw = table.x1 - table.x0;
  const ppm = c.width / tw;
  g.setTransform(1, 0, 0, 1, 0, 0);

  // Cloth, a touch lighter where the lamp sits.
  g.fillStyle = '#0b4a30';
  g.fillRect(0, 0, c.width, c.height);
  const grd = g.createRadialGradient(c.width * 0.55, c.height * 0.5, 0, c.width * 0.55, c.height * 0.5, c.width * 0.6);
  grd.addColorStop(0, 'rgba(30, 110, 70, .12)');
  grd.addColorStop(1, 'rgba(0, 16, 8, .3)');
  g.fillStyle = grd;
  g.fillRect(0, 0, c.width, c.height);

  // Gold pinstripe inset from the rail
  const inset = 0.035 * ppm;
  const rr = (table.r - 0.035) * ppm;
  g.strokeStyle = 'rgba(240, 214, 140, .32)';
  g.lineWidth = Math.max(2, 0.003 * ppm);
  g.beginPath();
  g.roundRect(inset, inset, c.width - inset * 2, c.height - inset * 2, rr);
  g.stroke();

  const s = layout.k * ppm;
  g.save();
  g.translate((layout.x0 - table.x0) * ppm, (layout.z0 - table.z0) * ppm);
  g.scale(s, s);
  drawLayout(g, turn);
  // House name along the player's edge, under the layout
  g.globalAlpha = 0.5;
  text(g, 'T H E   B A C K   R O O M', LY.W / 2, LY.H + 34, `700 17px ${SERIF}`, 'rgba(243, 221, 155, .5)', false);
  g.globalAlpha = 1;
  g.restore();
}

// ------------------------------------------------------------------ wheel

const WHEEL_FILL = {
  red: ['#c4232b', '#8c1218'],
  black: ['#26262a', '#0c0c0e'],
  green: ['#13a058', '#0a6a38'],
};
const POCKET_FILL = { red: '#a5161d', black: '#18181b', green: '#0c7e43' };

/**
 * The rotor's top face as one square texture covering radius `RT`:
 * the number ring between `ring[0]` and `ring[1]`, the pocket floors between `pocket[0]` and `pocket[1]`.
 * Angles run clockwise from "north" (-z), matching the 3D wheel.
 */
export function drawRotor(c, { RT, ring, pocket }) {
  const g = c.getContext('2d');
  const S = c.width;
  const cx = S / 2;
  const sc = S / 2 / RT;
  const step = TAU / WHEEL_ORDER.length;
  g.clearRect(0, 0, S, S);
  g.fillStyle = '#1a0d06';
  g.fillRect(0, 0, S, S);

  const wedge = (r0, r1, a0, a1) => {
    g.beginPath();
    g.arc(cx, cx, r1 * sc, a0 - Math.PI / 2, a1 - Math.PI / 2);
    g.arc(cx, cx, r0 * sc, a1 - Math.PI / 2, a0 - Math.PI / 2, true);
    g.closePath();
  };

  WHEEL_ORDER.forEach((n, i) => {
    const col = colorOf(n);
    const a0 = i * step - step / 2;
    const a1 = i * step + step / 2;
    // number ring
    wedge(ring[0], ring[1], a0, a1);
    const grd = g.createRadialGradient(cx, cx, ring[0] * sc, cx, cx, ring[1] * sc);
    grd.addColorStop(0, WHEEL_FILL[col][1]);
    grd.addColorStop(0.5, WHEEL_FILL[col][0]);
    grd.addColorStop(1, WHEEL_FILL[col][1]);
    g.fillStyle = grd;
    g.fill();
    // pocket floor
    wedge(pocket[0], pocket[1], a0, a1);
    g.fillStyle = POCKET_FILL[col];
    g.fill();
    // number
    g.save();
    g.translate(cx, cx);
    g.rotate(i * step);
    g.font = `700 ${Math.round((ring[1] - ring[0]) * sc * 0.46)}px ${SANS}`;
    g.fillStyle = '#fff8e6';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(n), 0, -((ring[0] + ring[1]) / 2) * sc + 2);
    g.restore();
  });

  // Gold separators and edges
  g.strokeStyle = '#e7c66d';
  g.lineWidth = S / 700;
  for (let i = 0; i < WHEEL_ORDER.length; i++) {
    const a = i * step - step / 2 - Math.PI / 2;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * ring[0] * sc, cx + Math.sin(a) * ring[0] * sc);
    g.lineTo(cx + Math.cos(a) * ring[1] * sc, cx + Math.sin(a) * ring[1] * sc);
    g.stroke();
  }
  g.lineWidth = S / 400;
  for (const r of [ring[0], ring[1] - 0.001]) {
    g.beginPath();
    g.arc(cx, cx, r * sc, 0, TAU);
    g.stroke();
  }
}

// ------------------------------------------------------------------ chips

/** Face of a chip: edge inserts, inner ring and its label. */
export function chipTopCanvas(d, label, size = 256) {
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const m = size / 2;
  const R = m - 1;
  g.fillStyle = d.base;
  g.beginPath();
  g.arc(m, m, R, 0, TAU);
  g.fill();
  // Edge inserts
  g.fillStyle = d.spot;
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU;
    const w = TAU / 22;
    g.beginPath();
    g.arc(m, m, R, a - w / 2, a + w / 2);
    g.arc(m, m, R * 0.76, a + w / 2 * 0.85, a - w / 2 * 0.85, true);
    g.closePath();
    g.fill();
  }
  // Dashed inner ring
  g.strokeStyle = d.spot;
  g.lineWidth = R * 0.045;
  g.setLineDash([R * 0.09, R * 0.07]);
  g.beginPath();
  g.arc(m, m, R * 0.69, 0, TAU);
  g.stroke();
  g.setLineDash([]);
  // Inlay
  const grd = g.createRadialGradient(m - R * 0.2, m - R * 0.25, R * 0.05, m, m, R * 0.62);
  grd.addColorStop(0, d.inner);
  grd.addColorStop(1, d.base);
  g.fillStyle = grd;
  g.beginPath();
  g.arc(m, m, R * 0.6, 0, TAU);
  g.fill();
  g.strokeStyle = d.spot;
  g.globalAlpha = 0.75;
  g.lineWidth = R * 0.025;
  g.stroke();
  g.globalAlpha = 1;
  // Label
  const fs = R * (label.length >= 5 ? 0.3 : label.length === 4 ? 0.36 : label.length === 3 ? 0.44 : 0.52);
  g.font = `800 ${fs}px ${SANS}`;
  g.fillStyle = d.text;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, m, m + fs * 0.04);
  // Rim shadow
  g.strokeStyle = 'rgba(0,0,0,.35)';
  g.lineWidth = R * 0.03;
  g.beginPath();
  g.arc(m, m, R - R * 0.015, 0, TAU);
  g.stroke();
  return c;
}

/** Edge of a chip: base colour with the inserts showing as stripes. */
export function chipSideCanvas(d, w = 256, h = 32) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = d.base;
  g.fillRect(0, 0, w, h);
  g.fillStyle = d.spot;
  for (let k = 0; k < 6; k++) {
    const x = ((k + 0.5) / 6) * w;
    g.fillRect(x - w / 44, 0, w / 22, h);
  }
  g.fillStyle = 'rgba(0,0,0,.28)';
  g.fillRect(0, 0, w, h * 0.12);
  g.fillRect(0, h * 0.88, w, h * 0.12);
  return c;
}
