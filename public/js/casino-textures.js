// Canvas textures for the casino floor: the blackjack and baccarat felts,
// playing cards, the room's walls and signs, slot machine faces. Drawn here so
// the floor ships no image files, like the roulette table.
import { makeCanvas, rng, SERIF, SANS } from './textures.js';

const TAU = Math.PI * 2;
const GOLD = 'rgba(240, 214, 140, .92)';
const GOLD_SOFT = 'rgba(240, 214, 140, .5)';
const GOLD_FAINT = 'rgba(240, 214, 140, .26)';

/** Cloth: a flat colour, lighter where the lamp sits, with a little fibre speckle. */
function cloth(g, w, h, base, { cx = 0.5, cy = 0.55, seed = 3 } = {}) {
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  const grd = g.createRadialGradient(w * cx, h * cy, 0, w * cx, h * cy, Math.max(w, h) * 0.62);
  grd.addColorStop(0, 'rgba(255, 255, 255, .07)');
  grd.addColorStop(1, 'rgba(0, 0, 0, .32)');
  g.fillStyle = grd;
  g.fillRect(0, 0, w, h);
  const r = rng(seed);
  for (let i = 0; i < (w * h) / 900; i++) {
    g.fillStyle = r() > 0.5 ? 'rgba(0,0,0,.08)' : 'rgba(255,255,255,.035)';
    g.fillRect(r() * w, r() * h, 2, 2);
  }
}

/**
 * Text along an arc around (cx, cy), centred on angle `mid` (canvas angles: 0 = +x, π/2 = down).
 * Letters stand with their tops toward the centre, reading left to right for someone below it.
 */
export function arcText(g, str, cx, cy, r, mid, font, color, spacing = 0) {
  g.save();
  g.font = font;
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const ch = [...str];
  const ws = ch.map((c) => g.measureText(c).width);
  const total = ws.reduce((a, b) => a + b, 0) + spacing * (ch.length - 1);
  let run = 0;
  const start = mid + total / r / 2;
  ch.forEach((c, i) => {
    const th = start - (run + ws[i] / 2) / r;
    run += ws[i] + spacing;
    g.save();
    g.translate(cx + r * Math.cos(th), cy + r * Math.sin(th));
    g.rotate(th - Math.PI / 2);
    g.fillText(c, 0, 0);
    g.restore();
  });
  g.restore();
}

function label(g, str, x, y, font, color, spacing = 0) {
  g.save();
  g.font = font;
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if ('letterSpacing' in g && spacing) g.letterSpacing = `${spacing}px`;
  g.fillText(str, x, y);
  g.restore();
}

// ------------------------------------------------------------------ blackjack

/**
 * The blackjack layout. The table is an arc of radius `R` round the dealer's spot (local 0, 0), cut
 * by the dealer's straight edge at z = -d. `box` = felt bounds in metres; `seats` = angles of the
 * betting circles in seat order, first base first (radians, 0 = +x, π/2 = toward the players).
 */
export function blackjackFelt(c, { R, box, seats }) {
  const g = c.getContext('2d');
  const W = c.width;
  const H = c.height;
  const ppm = W / (box.x1 - box.x0);
  const cx = -box.x0 * ppm;
  const cy = -box.z0 * ppm;
  const m = (v) => v * ppm;
  cloth(g, W, H, '#0f3a57', { cx: 0.5, cy: 0.45, seed: 21 });

  // pinstripe inside the rail
  g.strokeStyle = GOLD_FAINT;
  g.lineWidth = m(0.004);
  g.beginPath();
  g.arc(cx, cy, m(R - 0.04), 0.02, Math.PI - 0.02);
  g.stroke();

  arcText(g, 'BLACKJACK PAYS 3 TO 2', cx, cy, m(0.34), Math.PI / 2, `700 ${m(0.062)}px ${SERIF}`, GOLD, m(0.006));
  arcText(g, 'Dealer must draw to 16 and stand on all 17s', cx, cy, m(0.43), Math.PI / 2, `500 ${m(0.03)}px ${SANS}`, GOLD_SOFT, m(0.002));

  // insurance band
  const half = 0.92;
  g.strokeStyle = GOLD_SOFT;
  g.lineWidth = m(0.004);
  for (const r of [0.5, 0.585]) {
    g.beginPath();
    g.arc(cx, cy, m(r), Math.PI / 2 - half, Math.PI / 2 + half);
    g.stroke();
  }
  arcText(g, 'INSURANCE PAYS 2 TO 1', cx, cy, m(0.5425), Math.PI / 2, `700 ${m(0.032)}px ${SANS}`, GOLD, m(0.01));

  // betting circles
  seats.forEach((th, i) => {
    const x = cx + m(0.76) * Math.cos(th);
    const y = cy + m(0.76) * Math.sin(th);
    g.strokeStyle = GOLD;
    g.lineWidth = m(0.005);
    g.beginPath();
    g.arc(x, y, m(0.07), 0, TAU);
    g.stroke();
    g.strokeStyle = GOLD_FAINT;
    g.lineWidth = m(0.0025);
    g.beginPath();
    g.arc(x, y, m(0.056), 0, TAU);
    g.stroke();
    // seat number just outside the circle, toward the player
    const nx = cx + m(0.875) * Math.cos(th);
    const ny = cy + m(0.875) * Math.sin(th);
    g.save();
    g.translate(nx, ny);
    g.rotate(th - Math.PI / 2);
    label(g, String(i + 1), 0, 0, `600 ${m(0.026)}px ${SANS}`, GOLD_SOFT);
    g.restore();
  });
}

// ------------------------------------------------------------------ baccarat

/** Point on the near half of a stadium (straight half-length `a`, end radius `r`), with its outward normal. */
export function stadiumNear(a, r, s) {
  const arc = (Math.PI / 2) * r;
  if (s < arc) {
    const th = Math.PI - s / r; // left end, from the side round to the front
    return { x: -a + r * Math.cos(th), z: r * Math.sin(th), nx: Math.cos(th), nz: Math.sin(th) };
  }
  s -= arc;
  if (s < 2 * a) return { x: -a + s, z: r, nx: 0, nz: 1 };
  s -= 2 * a;
  const th = Math.PI / 2 - s / r;
  return { x: a + r * Math.cos(th), z: r * Math.sin(th), nx: Math.cos(th), nz: Math.sin(th) };
}
export const stadiumNearLength = (a, r) => Math.PI * r + 2 * a;

function roundBox(g, x, y, w, h, rad, stroke, fill) {
  g.beginPath();
  g.roundRect(x - w / 2, y - h / 2, w, h, rad);
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  g.strokeStyle = stroke;
  g.stroke();
}

/**
 * The baccarat layout on a stadium-shaped felt: straight half-length `a`, end radius `r`, dealer at the
 * far side. Each of the seven places has Player, Banker and Tie boxes; the dealer has the two card boxes.
 */
export function baccaratFelt(c, { a, r, places }) {
  const g = c.getContext('2d');
  const W = c.width;
  const H = c.height;
  const ppm = W / (2 * (a + r));
  const m = (v) => v * ppm;
  const cx = W / 2;
  const cy = H / 2;
  cloth(g, W, H, '#5a1520', { cx: 0.5, cy: 0.5, seed: 31 });

  g.strokeStyle = GOLD_FAINT;
  g.lineWidth = m(0.004);
  roundBox(g, cx, cy, m(2 * (a + r) - 0.08), m(2 * r - 0.08), m(r - 0.04), GOLD_FAINT);

  const PLAYER = '#dfe8ff';
  const BANKER = '#ffd28c';
  places.forEach((p, i) => {
    g.save();
    g.translate(cx + m(p.x), cy + m(p.z));
    g.rotate(Math.atan2(-p.nx, p.nz));
    g.lineWidth = m(0.004);
    // seat number nearest the rail, then Player, Banker and Tie toward the middle
    g.strokeStyle = GOLD_SOFT;
    g.beginPath();
    g.arc(0, m(0.095), m(0.03), 0, TAU);
    g.stroke();
    label(g, String(i + 1), 0, m(0.096), `700 ${m(0.03)}px ${SANS}`, GOLD);
    roundBox(g, 0, m(0.0), m(0.21), m(0.085), m(0.018), GOLD, 'rgba(20, 30, 60, .16)');
    label(g, 'PLAYER', 0, m(0.0), `700 ${m(0.034)}px ${SANS}`, PLAYER, m(0.004));
    roundBox(g, 0, m(-0.105), m(0.21), m(0.085), m(0.018), GOLD, 'rgba(90, 40, 0, .16)');
    label(g, 'BANKER', 0, m(-0.105), `700 ${m(0.034)}px ${SANS}`, BANKER, m(0.004));
    roundBox(g, 0, m(-0.2), m(0.13), m(0.06), m(0.014), GOLD_SOFT);
    label(g, 'TIE', 0, m(-0.2), `700 ${m(0.028)}px ${SANS}`, GOLD, m(0.004));
    g.restore();
  });

  // the dealer's card boxes and the payouts
  g.lineWidth = m(0.005);
  roundBox(g, cx - m(0.24), cy - m(0.33), m(0.38), m(0.19), m(0.03), GOLD, 'rgba(90, 40, 0, .14)');
  label(g, 'BANKER', cx - m(0.24), cy - m(0.33), `700 ${m(0.05)}px ${SERIF}`, BANKER, m(0.01));
  roundBox(g, cx + m(0.24), cy - m(0.33), m(0.38), m(0.19), m(0.03), GOLD, 'rgba(20, 30, 60, .14)');
  label(g, 'PLAYER', cx + m(0.24), cy - m(0.33), `700 ${m(0.05)}px ${SERIF}`, PLAYER, m(0.01));
  label(g, 'BACCARAT', cx, cy - m(0.06), `700 ${m(0.085)}px ${SERIF}`, GOLD, m(0.02));
  label(g, 'Tie pays 8 to 1  ·  Banker pays 19 to 20  ·  Player pays 1 to 1', cx, cy + m(0.035), `500 ${m(0.028)}px ${SANS}`, GOLD_SOFT);
}

// ------------------------------------------------------------------ cards

const RED_SUITS = new Set(['h', 'd']);

/** Suit symbol as a path, centred on (x, y), `s` tall. */
export function drawSuit(g, suit, x, y, s) {
  g.save();
  g.translate(x, y);
  g.scale(s / 100, s / 100);
  g.beginPath();
  if (suit === 'd') {
    g.moveTo(0, -50);
    g.quadraticCurveTo(18, -20, 38, 0);
    g.quadraticCurveTo(18, 20, 0, 50);
    g.quadraticCurveTo(-18, 20, -38, 0);
    g.quadraticCurveTo(-18, -20, 0, -50);
  } else if (suit === 'h') {
    g.moveTo(0, 46);
    g.bezierCurveTo(-30, 18, -48, 0, -48, -20);
    g.bezierCurveTo(-48, -42, -22, -54, 0, -30);
    g.bezierCurveTo(22, -54, 48, -42, 48, -20);
    g.bezierCurveTo(48, 0, 30, 18, 0, 46);
  } else if (suit === 's') {
    g.moveTo(0, -50);
    g.bezierCurveTo(30, -20, 48, -6, 48, 12);
    g.bezierCurveTo(48, 34, 22, 40, 6, 24);
    g.quadraticCurveTo(10, 42, 20, 50);
    g.lineTo(-20, 50);
    g.quadraticCurveTo(-10, 42, -6, 24);
    g.bezierCurveTo(-22, 40, -48, 34, -48, 12);
    g.bezierCurveTo(-48, -6, -30, -20, 0, -50);
  } else {
    for (const [cx, cy] of [[0, -24], [-24, 8], [24, 8]]) {
      g.moveTo(cx + 22, cy);
      g.arc(cx, cy, 22, 0, TAU);
    }
    g.moveTo(-6, 10);
    g.quadraticCurveTo(-8, 40, -20, 50);
    g.lineTo(20, 50);
    g.quadraticCurveTo(8, 40, 6, 10);
  }
  g.fill();
  g.restore();
}

function cardBlank(w, h) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.beginPath();
  g.roundRect(2, 2, w - 4, h - 4, w * 0.08);
  return { c, g };
}

/** Face of a playing card: rank ('A', '2'…'10', 'J', 'Q', 'K') and suit ('s', 'h', 'd', 'c'). */
export function cardFace(rank, suit, w = 256, h = 358) {
  const { c, g } = cardBlank(w, h);
  g.fillStyle = '#f8f4ea';
  g.fill();
  g.strokeStyle = 'rgba(0,0,0,.18)';
  g.lineWidth = 3;
  g.stroke();
  const ink = RED_SUITS.has(suit) ? '#b3232b' : '#17181b';
  g.fillStyle = ink;
  const corner = (flip) => {
    g.save();
    if (flip) {
      g.translate(w, h);
      g.rotate(Math.PI);
    }
    g.font = `700 ${w * 0.2}px ${SERIF}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = ink;
    g.fillText(rank, w * 0.15, h * 0.1);
    drawSuit(g, suit, w * 0.15, h * 0.215, w * 0.13);
    g.restore();
  };
  corner(false);
  corner(true);
  g.fillStyle = ink;
  if ('JQK'.includes(rank)) {
    g.strokeStyle = ink;
    g.lineWidth = 3;
    g.strokeRect(w * 0.27, h * 0.2, w * 0.46, h * 0.6);
    g.font = `800 ${w * 0.34}px ${SERIF}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(rank, w / 2, h * 0.44);
    drawSuit(g, suit, w / 2, h * 0.66, w * 0.16);
  } else {
    drawSuit(g, suit, w / 2, h / 2, w * (rank === 'A' ? 0.46 : 0.36));
  }
  return c;
}

/** Back of the house deck: oxblood with a gold lattice and the room's monogram. */
export function cardBack(w = 256, h = 358) {
  const { c, g } = cardBlank(w, h);
  g.fillStyle = '#f3ede0';
  g.fill();
  const inset = w * 0.07;
  g.save();
  g.beginPath();
  g.roundRect(inset, inset, w - inset * 2, h - inset * 2, w * 0.04);
  g.fillStyle = '#7a1622';
  g.fill();
  g.clip();
  g.strokeStyle = 'rgba(240, 210, 140, .35)';
  g.lineWidth = 2;
  for (let k = -h; k < w + h; k += w * 0.09) {
    g.beginPath();
    g.moveTo(k, 0);
    g.lineTo(k + h, h);
    g.moveTo(k + h, 0);
    g.lineTo(k, h);
    g.stroke();
  }
  g.restore();
  g.strokeStyle = 'rgba(240, 210, 140, .8)';
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(inset * 1.6, inset * 1.6, w - inset * 3.2, h - inset * 3.2, w * 0.03);
  g.stroke();
  g.fillStyle = '#7a1622';
  g.beginPath();
  g.arc(w / 2, h / 2, w * 0.2, 0, TAU);
  g.fill();
  g.stroke();
  label(g, 'BR', w / 2, h / 2 + 2, `800 ${w * 0.17}px ${SERIF}`, '#f3dd9b');
  return c;
}

// ------------------------------------------------------------------ room

/**
 * One bay of wall, 2 m wide and 4.2 m high: dark damask above a gold chair rail, panelled wood below.
 */
export function wallCanvas(w = 512, h = 1076) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  const rail = h * 0.6;
  // damask
  g.fillStyle = '#10201b';
  g.fillRect(0, 0, w, rail);
  const r = rng(5);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = r() > 0.5 ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.02)';
    g.fillRect(r() * w, r() * rail, 2, 2);
  }
  const step = w / 2;
  g.strokeStyle = 'rgba(214, 176, 96, .12)';
  g.fillStyle = 'rgba(214, 176, 96, .07)';
  g.lineWidth = 3;
  for (let y = -step / 2; y < rail; y += step * 0.75) {
    for (let x = 0; x <= w; x += step) {
      const ox = (Math.round(y / (step * 0.75)) % 2) * (step / 2);
      const px = x + ox;
      g.beginPath();
      g.ellipse(px, y + step * 0.37, step * 0.16, step * 0.3, 0, 0, TAU);
      g.stroke();
      g.beginPath();
      g.ellipse(px, y + step * 0.37, step * 0.05, step * 0.12, 0, 0, TAU);
      g.fill();
    }
  }
  const shade = g.createLinearGradient(0, 0, 0, rail);
  shade.addColorStop(0, 'rgba(0,0,0,.55)');
  shade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = shade;
  g.fillRect(0, 0, w, rail);
  // chair rail
  g.fillStyle = '#b89448';
  g.fillRect(0, rail, w, h * 0.012);
  g.fillStyle = '#4a2a12';
  g.fillRect(0, rail + h * 0.012, w, h * 0.016);
  // panelled wainscot
  const top = rail + h * 0.028;
  g.fillStyle = '#2c150b';
  g.fillRect(0, top, w, h - top);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = r() > 0.5 ? 'rgba(0,0,0,.12)' : 'rgba(255,200,150,.03)';
    g.fillRect(r() * w, top + r() * (h - top), 1 + r() * 30, 1);
  }
  const pad = w * 0.08;
  const ph = h - top - h * 0.12;
  g.lineWidth = 4;
  g.strokeStyle = 'rgba(0,0,0,.45)';
  g.strokeRect(pad, top + pad * 0.7, w - pad * 2, ph - pad * 0.7);
  g.strokeStyle = 'rgba(220, 170, 110, .14)';
  g.strokeRect(pad + 4, top + pad * 0.7 + 4, w - pad * 2 - 8, ph - pad * 0.7 - 8);
  g.strokeStyle = 'rgba(214, 176, 96, .3)';
  g.lineWidth = 2;
  g.strokeRect(pad + 16, top + pad * 0.7 + 16, w - pad * 2 - 32, ph - pad * 0.7 - 32);
  // skirting
  g.fillStyle = '#120905';
  g.fillRect(0, h - h * 0.06, w, h * 0.06);
  g.fillStyle = '#9c7a3a';
  g.fillRect(0, h - h * 0.062, w, h * 0.004);
  return c;
}

/** The room's name in lit gold letters, for the back wall. */
export function signCanvas(text, sub, w = 2048, h = 360) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `800 ${h * 0.46}px ${SERIF}`;
  if ('letterSpacing' in g) g.letterSpacing = `${h * 0.04}px`;
  g.shadowColor = 'rgba(255, 196, 90, .85)';
  g.shadowBlur = h * 0.12;
  const grd = g.createLinearGradient(0, h * 0.15, 0, h * 0.62);
  grd.addColorStop(0, '#fff4cf');
  grd.addColorStop(0.6, '#f0c868');
  grd.addColorStop(1, '#b8842e');
  g.fillStyle = grd;
  g.fillText(text, w / 2, h * 0.4);
  g.shadowBlur = h * 0.05;
  if ('letterSpacing' in g) g.letterSpacing = `${h * 0.05}px`;
  g.font = `600 ${h * 0.1}px ${SANS}`;
  g.fillStyle = 'rgba(243, 221, 155, .85)';
  g.fillText(sub, w / 2, h * 0.82);
  g.fillRect(w * 0.18, h * 0.82, w * 0.12, 2);
  g.fillRect(w * 0.7, h * 0.82, w * 0.12, 2);
  return c;
}

/** A small hanging plaque: one line of gold text on dark lacquer. */
export function plaqueCanvas(text, w = 1024, h = 200) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#120c08';
  g.beginPath();
  g.roundRect(4, 4, w - 8, h - 8, h * 0.18);
  g.fill();
  g.strokeStyle = 'rgba(216, 180, 90, .7)';
  g.lineWidth = 5;
  g.stroke();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${h * 0.4}px ${SERIF}`;
  if ('letterSpacing' in g) g.letterSpacing = `${h * 0.03}px`;
  g.shadowColor = 'rgba(255, 196, 90, .6)';
  g.shadowBlur = 14;
  g.fillStyle = '#f3dd9b';
  g.fillText(text, w / 2, h * 0.53);
  return c;
}

/** Slot machine glass: three reels behind a window, a pay line, credits along the bottom. */
export function slotScreen(seed, w = 256, h = 300) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  const r = rng(seed);
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#2a0c3a');
  bg.addColorStop(1, '#0c0618');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  const syms = [
    ['7', '#ff3b46'],
    ['BAR', '#f3dd9b'],
    ['★', '#ffd23f'],
    ['♦', '#47c7ff'],
    ['◆', '#6dff9e'],
  ];
  const rw = w * 0.27;
  const top = h * 0.16;
  const rh = h * 0.62;
  for (let i = 0; i < 3; i++) {
    const x = w * 0.07 + i * (rw + w * 0.025);
    const reel = g.createLinearGradient(0, top, 0, top + rh);
    reel.addColorStop(0, '#9a948a');
    reel.addColorStop(0.5, '#fbf8f1');
    reel.addColorStop(1, '#9a948a');
    g.fillStyle = reel;
    g.fillRect(x, top, rw, rh);
    for (let k = 0; k < 3; k++) {
      const [s, col] = syms[Math.floor(r() * syms.length)];
      g.font = `900 ${s.length > 1 ? rw * 0.3 : rw * 0.52}px ${SANS}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = col;
      g.strokeStyle = 'rgba(0,0,0,.6)';
      g.lineWidth = 3;
      const y = top + rh * (k + 0.5) / 3;
      g.strokeText(s, x + rw / 2, y);
      g.fillText(s, x + rw / 2, y);
    }
  }
  g.fillStyle = 'rgba(255, 60, 70, .9)';
  g.fillRect(w * 0.04, top + rh / 2 - 2, w * 0.92, 4);
  g.font = `700 ${h * 0.07}px ${SANS}`;
  g.fillStyle = '#ffd23f';
  g.textAlign = 'center';
  g.fillText('CREDIT  1000', w / 2, h * 0.9);
  g.fillText('★ ★ ★', w / 2, h * 0.08);
  return c;
}

/** A soft vertical fade, bright at the top, for the beams of lamp light. */
export function beamCanvas() {
  const c = makeCanvas(4, 128);
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 128);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.5, 'rgba(255,255,255,.35)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 4, 128);
  return c;
}

/** The carpet runner up the middle of the room: oxblood with a gold border and a repeating medallion. */
export function runnerCanvas(w = 256, h = 512) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#4a0c12';
  g.fillRect(0, 0, w, h);
  const r = rng(9);
  for (let i = 0; i < 4000; i++) {
    g.fillStyle = r() > 0.5 ? 'rgba(0,0,0,.16)' : 'rgba(255,170,150,.05)';
    g.fillRect(r() * w, r() * h, 2, 2);
  }
  g.fillStyle = '#2a0609';
  g.fillRect(0, 0, w * 0.1, h);
  g.fillRect(w * 0.9, 0, w * 0.1, h);
  g.fillStyle = 'rgba(214, 170, 90, .75)';
  g.fillRect(w * 0.11, 0, w * 0.018, h);
  g.fillRect(w * 0.872, 0, w * 0.018, h);
  g.strokeStyle = 'rgba(214, 170, 90, .45)';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(w / 2, h * 0.08);
  g.lineTo(w * 0.78, h * 0.5);
  g.lineTo(w / 2, h * 0.92);
  g.lineTo(w * 0.22, h * 0.5);
  g.closePath();
  g.stroke();
  g.fillStyle = 'rgba(214, 170, 90, .35)';
  g.beginPath();
  g.arc(w / 2, h / 2, w * 0.1, 0, TAU);
  g.fill();
  return c;
}
