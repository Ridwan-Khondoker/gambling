// Slot machine artwork, drawn on canvases: the ten reel symbols, the reel atlas the 3D reels
// sample (and a motion-blurred copy for when they are spinning fast), each machine's sign, and
// the credit meter under the reels. No image files, like the rest of the room.
import { makeCanvas, SERIF, SANS } from './textures.js';
import { SYMBOL_KEYS } from './slots-rules.js';

const TAU = Math.PI * 2;
export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 3;
export const REEL_PAPER = '#f4eddc';

function shine(g, x, y, r, a = 0.55) {
  const s = g.createRadialGradient(x, y, 0, x, y, r);
  s.addColorStop(0, `rgba(255,255,255,${a})`);
  s.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = s;
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fill();
}

function outline(g, w, color = 'rgba(40, 14, 6, .85)') {
  g.lineJoin = 'round';
  g.lineWidth = w;
  g.strokeStyle = color;
  g.stroke();
}

function leaf(g, x, y, len, ang, s) {
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  g.beginPath();
  g.moveTo(0, 0);
  g.quadraticCurveTo(len * 0.5, -len * 0.42, len, 0);
  g.quadraticCurveTo(len * 0.5, len * 0.42, 0, 0);
  const lg = g.createLinearGradient(0, -len * 0.3, 0, len * 0.3);
  lg.addColorStop(0, '#7fd35a');
  lg.addColorStop(1, '#2d7a26');
  g.fillStyle = lg;
  g.fill();
  outline(g, s * 0.012, 'rgba(18, 50, 12, .9)');
  g.beginPath();
  g.moveTo(len * 0.08, 0);
  g.lineTo(len * 0.86, 0);
  g.strokeStyle = 'rgba(220, 255, 190, .55)';
  g.lineWidth = s * 0.008;
  g.stroke();
  g.restore();
}

function fruitBall(g, x, y, r, light, mid, dark, s) {
  const grd = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.05);
  grd.addColorStop(0, light);
  grd.addColorStop(0.45, mid);
  grd.addColorStop(1, dark);
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = grd;
  g.fill();
  outline(g, s * 0.016);
  shine(g, x - r * 0.38, y - r * 0.42, r * 0.42, 0.7);
}

function goldFill(g, y0, y1) {
  const grd = g.createLinearGradient(0, y0, 0, y1);
  grd.addColorStop(0, '#fff3b8');
  grd.addColorStop(0.35, '#f2c94c');
  grd.addColorStop(0.7, '#c08a1e');
  grd.addColorStop(1, '#8a5a10');
  return grd;
}

/** Five-pointed star path centred at (x, y). */
function starPath(g, x, y, r, inner = 0.45, points = 5) {
  g.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const rr = i % 2 ? r * inner : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
}

const DRAW = {
  cherry(g, s) {
    // stems from a shared joint to two cherries, and a leaf
    g.lineCap = 'round';
    g.strokeStyle = '#3d6b1f';
    g.lineWidth = s * 0.035;
    g.beginPath();
    g.moveTo(-s * 0.2, s * 0.12);
    g.quadraticCurveTo(-s * 0.12, -s * 0.18, s * 0.06, -s * 0.3);
    g.moveTo(s * 0.2, s * 0.16);
    g.quadraticCurveTo(s * 0.16, -s * 0.12, s * 0.06, -s * 0.3);
    g.stroke();
    leaf(g, s * 0.06, -s * 0.3, s * 0.26, -0.35, s);
    fruitBall(g, -s * 0.2, s * 0.18, s * 0.16, '#ff8a8a', '#e01b2c', '#6e0711', s);
    fruitBall(g, s * 0.2, s * 0.22, s * 0.16, '#ff8a8a', '#d81427', '#640610', s);
  },
  lemon(g, s) {
    g.save();
    g.rotate(-0.32);
    g.beginPath();
    g.moveTo(-s * 0.36, 0);
    g.bezierCurveTo(-s * 0.3, -s * 0.3, s * 0.3, -s * 0.3, s * 0.36, 0);
    g.bezierCurveTo(s * 0.3, s * 0.3, -s * 0.3, s * 0.3, -s * 0.36, 0);
    g.closePath();
    const grd = g.createRadialGradient(-s * 0.1, -s * 0.1, s * 0.04, 0, 0, s * 0.4);
    grd.addColorStop(0, '#fff8a8');
    grd.addColorStop(0.5, '#ffd51c');
    grd.addColorStop(1, '#b58300');
    g.fillStyle = grd;
    g.fill();
    outline(g, s * 0.016);
    // the little nub at each end
    for (const d of [-1, 1]) {
      g.beginPath();
      g.ellipse(d * s * 0.37, 0, s * 0.035, s * 0.028, 0, 0, TAU);
      g.fillStyle = '#e3b100';
      g.fill();
      outline(g, s * 0.01);
    }
    g.fillStyle = 'rgba(150, 100, 0, .25)';
    for (let i = 0; i < 26; i++) {
      const a = i * 2.39;
      const rr = Math.sqrt(i / 26) * 0.24;
      g.fillRect(Math.cos(a) * rr * s * 1.2, Math.sin(a) * rr * s * 0.75, s * 0.008, s * 0.008);
    }
    shine(g, -s * 0.12, -s * 0.1, s * 0.13, 0.65);
    g.restore();
    leaf(g, s * 0.24, -s * 0.2, s * 0.2, -0.9, s);
  },
  plum(g, s) {
    g.save();
    g.beginPath();
    g.ellipse(0, s * 0.04, s * 0.3, s * 0.32, 0, 0, TAU);
    const grd = g.createRadialGradient(-s * 0.12, -s * 0.1, s * 0.03, 0, s * 0.04, s * 0.36);
    grd.addColorStop(0, '#d9a2ff');
    grd.addColorStop(0.45, '#7b2fbf');
    grd.addColorStop(1, '#2c0a4d');
    g.fillStyle = grd;
    g.fill();
    outline(g, s * 0.016);
    // the seam
    g.beginPath();
    g.moveTo(s * 0.02, -s * 0.27);
    g.quadraticCurveTo(s * 0.14, s * 0.04, s * 0.04, s * 0.35);
    g.strokeStyle = 'rgba(40, 6, 70, .55)';
    g.lineWidth = s * 0.014;
    g.stroke();
    shine(g, -s * 0.12, -s * 0.1, s * 0.14, 0.6);
    g.restore();
    g.strokeStyle = '#5a3a1a';
    g.lineCap = 'round';
    g.lineWidth = s * 0.03;
    g.beginPath();
    g.moveTo(s * 0.02, -s * 0.26);
    g.quadraticCurveTo(s * 0.0, -s * 0.36, s * 0.06, -s * 0.4);
    g.stroke();
    leaf(g, s * 0.03, -s * 0.33, s * 0.22, -0.25, s);
  },
  bell(g, s) {
    const top = -s * 0.36;
    const rim = s * 0.24;
    g.beginPath();
    g.moveTo(0, top);
    g.bezierCurveTo(s * 0.19, top, s * 0.2, -s * 0.12, s * 0.22, s * 0.04);
    g.bezierCurveTo(s * 0.24, s * 0.16, s * 0.34, rim - s * 0.04, s * 0.34, rim);
    g.lineTo(-s * 0.34, rim);
    g.bezierCurveTo(-s * 0.34, rim - s * 0.04, -s * 0.24, s * 0.16, -s * 0.22, s * 0.04);
    g.bezierCurveTo(-s * 0.2, -s * 0.12, -s * 0.19, top, 0, top);
    g.closePath();
    const grd = g.createLinearGradient(-s * 0.34, 0, s * 0.34, 0);
    grd.addColorStop(0, '#8a5a10');
    grd.addColorStop(0.3, '#ffe27a');
    grd.addColorStop(0.55, '#f2c94c');
    grd.addColorStop(1, '#7a4c0a');
    g.fillStyle = grd;
    g.fill();
    outline(g, s * 0.016);
    // rim band and clapper
    g.beginPath();
    g.roundRect(-s * 0.36, rim - s * 0.03, s * 0.72, s * 0.07, s * 0.03);
    g.fillStyle = goldFill(g, rim - s * 0.03, rim + s * 0.04);
    g.fill();
    outline(g, s * 0.014);
    g.beginPath();
    g.arc(0, rim + s * 0.08, s * 0.055, 0, TAU);
    g.fillStyle = goldFill(g, rim + s * 0.03, rim + s * 0.13);
    g.fill();
    outline(g, s * 0.012);
    g.beginPath();
    g.arc(0, top - s * 0.02, s * 0.045, 0, TAU);
    g.fillStyle = '#c08a1e';
    g.fill();
    outline(g, s * 0.012);
    shine(g, -s * 0.08, -s * 0.16, s * 0.1, 0.6);
  },
  horseshoe(g, s) {
    g.save();
    g.translate(0, -s * 0.02);
    const R = s * 0.3;
    const w = s * 0.12;
    const a0 = Math.PI * 0.78;
    const a1 = Math.PI * 2.22;
    g.beginPath();
    g.arc(0, 0, R + w / 2, a0, a1);
    g.arc(0, 0, R - w / 2, a1, a0, true);
    g.closePath();
    const grd = g.createLinearGradient(0, -R, 0, R);
    grd.addColorStop(0, '#f6f6f6');
    grd.addColorStop(0.5, '#a9adb3');
    grd.addColorStop(1, '#5d6168');
    g.fillStyle = grd;
    g.fill();
    outline(g, s * 0.016);
    // calkins (the feet) and nail holes
    for (const a of [a0, a1]) {
      g.beginPath();
      g.arc(Math.cos(a) * R, Math.sin(a) * R, w * 0.62, 0, TAU);
      g.fillStyle = '#8d9198';
      g.fill();
      outline(g, s * 0.012);
    }
    g.fillStyle = 'rgba(30, 30, 36, .85)';
    for (let i = 0; i < 6; i++) {
      const a = a0 + 0.35 + (i * (a1 - a0 - 0.7)) / 5;
      g.beginPath();
      g.ellipse(Math.cos(a) * R, Math.sin(a) * R, s * 0.016, s * 0.026, a, 0, TAU);
      g.fill();
    }
    g.restore();
    shine(g, -s * 0.18, -s * 0.22, s * 0.08, 0.6);
  },
  bar(g, s) {
    const w = s * 0.78;
    const h = s * 0.34;
    g.beginPath();
    g.roundRect(-w / 2, -h / 2, w, h, s * 0.05);
    const grd = g.createLinearGradient(0, -h / 2, 0, h / 2);
    grd.addColorStop(0, '#3a3a3a');
    grd.addColorStop(0.5, '#111');
    grd.addColorStop(1, '#000');
    g.fillStyle = grd;
    g.fill();
    g.lineWidth = s * 0.03;
    g.strokeStyle = goldFill(g, -h / 2, h / 2);
    g.stroke();
    g.font = `900 ${s * 0.24}px ${SERIF}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = goldFill(g, -s * 0.1, s * 0.1);
    g.fillText('BAR', 0, s * 0.015);
    g.beginPath();
    g.roundRect(-w / 2 + s * 0.04, -h / 2 + s * 0.03, w - s * 0.08, h * 0.28, s * 0.03);
    g.fillStyle = 'rgba(255, 255, 255, .12)';
    g.fill();
  },
  diamond(g, s) {
    const top = -s * 0.2;
    const girdle = -s * 0.06;
    const tip = s * 0.36;
    const W = s * 0.36;
    const T = s * 0.18;
    // crown facets
    const crown = [
      [[-W, girdle], [-T, top], [-T * 0.3, girdle], '#bdf3ff'],
      [[-T, top], [T, top], [0, girdle], '#e9fcff'],
      [[T, top], [W, girdle], [T * 0.3, girdle], '#8fe3ff'],
      [[-T, top], [-T * 0.3, girdle], [0, girdle], '#d4f8ff'],
      [[T, top], [0, girdle], [T * 0.3, girdle], '#a8ecff'],
    ];
    const pav = [
      [[-W, girdle], [-T * 0.3, girdle], [0, tip], '#3fb4ef'],
      [[-T * 0.3, girdle], [T * 0.3, girdle], [0, tip], '#7fd7ff'],
      [[T * 0.3, girdle], [W, girdle], [0, tip], '#1e86cf'],
    ];
    for (const [a, b, c, col] of [...crown, ...pav]) {
      g.beginPath();
      g.moveTo(...a);
      g.lineTo(...b);
      g.lineTo(...c);
      g.closePath();
      g.fillStyle = col;
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,.5)';
      g.lineWidth = s * 0.006;
      g.stroke();
    }
    g.beginPath();
    g.moveTo(-W, girdle);
    g.lineTo(-T, top);
    g.lineTo(T, top);
    g.lineTo(W, girdle);
    g.lineTo(0, tip);
    g.closePath();
    outline(g, s * 0.02, 'rgba(8, 40, 80, .9)');
    // glints
    g.fillStyle = '#fff';
    starPath(g, -s * 0.1, -s * 0.12, s * 0.06, 0.18, 4);
    g.fill();
    starPath(g, s * 0.2, s * 0.06, s * 0.04, 0.18, 4);
    g.fill();
  },
  seven(g, s) {
    g.save();
    g.font = `900 ${s * 0.78}px ${SERIF}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.transform(1, 0, -0.12, 1, 0, 0);
    g.lineJoin = 'round';
    g.lineWidth = s * 0.09;
    g.strokeStyle = '#3a0508';
    g.strokeText('7', 0, s * 0.05);
    g.lineWidth = s * 0.045;
    g.strokeStyle = goldFill(g, -s * 0.3, s * 0.35);
    g.strokeText('7', 0, s * 0.05);
    const grd = g.createLinearGradient(0, -s * 0.3, 0, s * 0.35);
    grd.addColorStop(0, '#ff7a6a');
    grd.addColorStop(0.45, '#e3141f');
    grd.addColorStop(1, '#7a0309');
    g.fillStyle = grd;
    g.fillText('7', 0, s * 0.05);
    g.restore();
    shine(g, -s * 0.06, -s * 0.2, s * 0.12, 0.45);
  },
  key(g, s) {
    // a golden skeleton key across the cell, with WILD under it
    g.save();
    g.translate(0, -s * 0.06);
    g.rotate(-0.55);
    const gold = goldFill(g, -s * 0.2, s * 0.2);
    // bow: a ring with a four-leaf cut-out
    g.beginPath();
    g.arc(-s * 0.24, 0, s * 0.13, 0, TAU);
    g.arc(-s * 0.24, 0, s * 0.06, 0, TAU, true);
    g.fillStyle = gold;
    g.fill('evenodd');
    outline(g, s * 0.014, 'rgba(70, 40, 4, .95)');
    // shaft and collar
    g.beginPath();
    g.roundRect(-s * 0.12, -s * 0.035, s * 0.44, s * 0.07, s * 0.02);
    g.fillStyle = gold;
    g.fill();
    outline(g, s * 0.014, 'rgba(70, 40, 4, .95)');
    g.beginPath();
    g.roundRect(-s * 0.115, -s * 0.06, s * 0.04, s * 0.12, s * 0.01);
    g.fill();
    outline(g, s * 0.012, 'rgba(70, 40, 4, .95)');
    // the bit
    g.beginPath();
    g.moveTo(s * 0.2, s * 0.03);
    g.lineTo(s * 0.2, s * 0.15);
    g.lineTo(s * 0.25, s * 0.15);
    g.lineTo(s * 0.25, s * 0.1);
    g.lineTo(s * 0.29, s * 0.1);
    g.lineTo(s * 0.29, s * 0.16);
    g.lineTo(s * 0.33, s * 0.16);
    g.lineTo(s * 0.33, s * 0.03);
    g.closePath();
    g.fillStyle = gold;
    g.fill();
    outline(g, s * 0.012, 'rgba(70, 40, 4, .95)');
    shine(g, -s * 0.28, -s * 0.06, s * 0.06, 0.8);
    g.restore();
    // WILD on a ribbon
    const y = s * 0.27;
    g.beginPath();
    g.roundRect(-s * 0.3, y - s * 0.075, s * 0.6, s * 0.15, s * 0.04);
    g.fillStyle = '#6a1020';
    g.fill();
    g.lineWidth = s * 0.016;
    g.strokeStyle = goldFill(g, y - s * 0.075, y + s * 0.075);
    g.stroke();
    g.font = `900 ${s * 0.12}px ${SANS}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#fff1c2';
    g.fillText('WILD', 0, y + s * 0.006);
  },
  star(g, s) {
    // a gold star on a midnight medallion: it pays anywhere
    const R = s * 0.4;
    const bg = g.createRadialGradient(0, -s * 0.06, s * 0.04, 0, 0, R);
    bg.addColorStop(0, '#3d5bd9');
    bg.addColorStop(0.7, '#14205e');
    bg.addColorStop(1, '#0a0f30');
    g.beginPath();
    g.arc(0, 0, R, 0, TAU);
    g.fillStyle = bg;
    g.fill();
    g.lineWidth = s * 0.03;
    g.strokeStyle = goldFill(g, -R, R);
    g.stroke();
    g.fillStyle = 'rgba(255, 255, 255, .7)';
    for (const [x, y, r] of [[-0.24, -0.16, 0.012], [0.22, -0.22, 0.01], [0.26, 0.14, 0.012], [-0.2, 0.22, 0.009], [0.05, 0.3, 0.008]]) {
      g.beginPath();
      g.arc(x * s, y * s, r * s, 0, TAU);
      g.fill();
    }
    starPath(g, 0, s * 0.01, s * 0.28, 0.44);
    g.fillStyle = goldFill(g, -s * 0.28, s * 0.28);
    g.fill();
    outline(g, s * 0.016, 'rgba(70, 40, 4, .95)');
    shine(g, -s * 0.06, -s * 0.08, s * 0.1, 0.7);
  },
};

/** One symbol centred at (x, y) in a cell `s` pixels square (no background). */
export function drawSymbol(g, key, x, y, s) {
  g.save();
  g.translate(x, y);
  DRAW[key](g, s);
  g.restore();
}

/** Cell (column, row) of a symbol in the atlas. */
export function atlasCell(key) {
  const i = SYMBOL_KEYS.indexOf(key);
  return { col: i % ATLAS_COLS, row: Math.floor(i / ATLAS_COLS) };
}

/** Every symbol on reel paper, in a 4 x 3 grid of `cell`-pixel squares. */
export function symbolAtlas(cell = 256) {
  const c = makeCanvas(cell * ATLAS_COLS, cell * ATLAS_ROWS);
  const g = c.getContext('2d');
  g.fillStyle = REEL_PAPER;
  g.fillRect(0, 0, c.width, c.height);
  for (const key of SYMBOL_KEYS) {
    const { col, row } = atlasCell(key);
    g.save();
    g.beginPath();
    g.rect(col * cell, row * cell, cell, cell);
    g.clip();
    drawSymbol(g, key, col * cell + cell / 2, row * cell + cell / 2, cell * 0.92);
    g.restore();
  }
  return c;
}

/** The atlas smeared up and down, for reels going by too fast to read. */
export function blurAtlas(sharp, cell = sharp.width / ATLAS_COLS) {
  const c = makeCanvas(sharp.width, sharp.height);
  const g = c.getContext('2d');
  g.fillStyle = REEL_PAPER;
  g.fillRect(0, 0, c.width, c.height);
  const n = 9;
  for (let col = 0; col < ATLAS_COLS; col++) {
    for (let row = 0; row < ATLAS_ROWS; row++) {
      g.save();
      g.beginPath();
      g.rect(col * cell, row * cell, cell, cell);
      g.clip();
      for (let i = 0; i < n; i++) {
        g.globalAlpha = 1 / (i + 1);
        const dy = ((i / (n - 1)) * 2 - 1) * cell * 0.22;
        g.drawImage(sharp, col * cell, row * cell, cell, cell, col * cell, row * cell + dy, cell, cell);
      }
      g.restore();
    }
  }
  // pale it a little, as a blur does
  g.globalAlpha = 0.25;
  g.fillStyle = REEL_PAPER;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

/** The lit sign across the top of a machine: its name in deco lettering, in its colour. */
export function marqueeCanvas(name, color, w = 1024, h = 300) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#1a0c14');
  bg.addColorStop(1, '#07040a');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  const glow = g.createRadialGradient(w / 2, h * 0.5, 10, w / 2, h * 0.5, w * 0.55);
  glow.addColorStop(0, color + '55');
  glow.addColorStop(1, color + '00');
  g.fillStyle = glow;
  g.fillRect(0, 0, w, h);
  // sunburst rays behind the name
  g.save();
  g.translate(w / 2, h * 1.05);
  for (let i = 0; i < 22; i++) {
    const a = -Math.PI + (i + 0.5) * (Math.PI / 22);
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, w * 0.8, a - 0.025, a + 0.025);
    g.closePath();
    g.fillStyle = 'rgba(240, 214, 140, .07)';
    g.fill();
  }
  g.restore();
  g.strokeStyle = 'rgba(240, 214, 140, .8)';
  g.lineWidth = 6;
  g.strokeRect(10, 10, w - 20, h - 20);
  g.lineWidth = 2;
  g.strokeRect(24, 24, w - 48, h - 48);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = h * 0.42;
  g.font = `italic 700 ${size}px ${SERIF}`;
  while (g.measureText(name).width > w * 0.84 && size > 20) {
    size -= 4;
    g.font = `italic 700 ${size}px ${SERIF}`;
  }
  g.shadowColor = color;
  g.shadowBlur = 28;
  g.fillStyle = '#fff6e0';
  g.fillText(name, w / 2, h * 0.46);
  g.shadowBlur = 10;
  g.fillText(name, w / 2, h * 0.46);
  g.shadowBlur = 0;
  g.font = `700 ${h * 0.085}px ${SANS}`;
  g.fillStyle = 'rgba(240, 214, 140, .85)';
  const sub = 'T H E   B A C K   R O O M';
  g.fillText(sub, w / 2, h * 0.8);
  return c;
}

/**
 * The credit meter under the reels: BET and WIN in lit digits, and a message line.
 * Redrawn on the same canvas whenever something changes.
 */
export function drawMeter(c, { bet = '', win = '', note = '', color = '#ffc94a', hot = false } = {}) {
  const g = c.getContext('2d');
  const { width: w, height: h } = c;
  g.fillStyle = '#050403';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(240, 214, 140, .55)';
  g.lineWidth = 3;
  g.strokeRect(4, 4, w - 8, h - 8);
  const cell = (x, label, value, on) => {
    g.font = `700 ${h * 0.17}px ${SANS}`;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.fillStyle = 'rgba(240, 214, 140, .7)';
    g.fillText(label, x, h * 0.32);
    g.font = `800 ${h * 0.42}px ${SANS}`;
    g.shadowColor = on;
    g.shadowBlur = 14;
    g.fillStyle = on;
    g.fillText(value, x, h * 0.78);
    g.shadowBlur = 0;
  };
  cell(w * 0.04, 'BET', bet, '#ff9a3c');
  cell(w * 0.3, 'WIN', win, hot ? '#fff3a8' : '#ffd23f');
  g.textAlign = 'right';
  g.font = `700 ${h * 0.2}px ${SANS}`;
  g.fillStyle = color;
  g.shadowColor = color;
  g.shadowBlur = 10;
  g.fillText(note, w * 0.96, h * 0.62);
  g.shadowBlur = 0;
}
