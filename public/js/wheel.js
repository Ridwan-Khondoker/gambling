import { WHEEL_ORDER, colorOf } from './bets.js';

const TAU = Math.PI * 2;
const N = WHEEL_ORDER.length;
const STEP = TAU / N;
const POCKET_INDEX = new Map(WHEEL_ORDER.map((n, i) => [n, i]));

// Radii as fractions of the wheel radius.
const R = {
  rim: 0.995,
  trackOuter: 0.905,
  trackInner: 0.775,
  apron: 0.715,
  numOuter: 0.705,
  numInner: 0.595,
  pocketInner: 0.475,
  cone: 0.475,
  turret: 0.16,
  ballTrack: 0.842,
  ballRest: 0.535,
  ball: 0.03,
};

const COLORS = {
  red: ['#c42a30', '#7c1217'],
  black: ['#1d1e22', '#0a0a0c'],
  green: ['#13894f', '#0a4f2d'],
};

export const LAND_FRAC = 0.9; // the ball drops into its pocket at this fraction of the spin
const MAX_CANVAS = 2048; // px, caps memory when zoomed on high-DPI screens
const IDLE_SPEED = 0.28; // rad/s
const SPIN_SPEED = 1.9;

// Small deterministic PRNG so every client draws the same ball path.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const norm = (a) => ((a % TAU) + TAU) % TAU;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export class Wheel {
  constructor(canvas, { onTick, onLand } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onTick = onTick ?? (() => {});
    this.onLand = onLand ?? (() => {});
    this.wheelAngle = Math.random() * TAU;
    this.ballRel = 0; // ball angle relative to the wheel head
    this.ballRadius = R.ballRest;
    this.ballVisible = true;
    this.spinState = null;
    this.highlight = null;
    this.highlightAt = 0;
    this.lastFrame = performance.now();
    this.lastTickPocket = null;
    this.size = 0;
    this.renderScale = 1;

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas);
    this.resize();
    this.rest(0, false);
    requestAnimationFrame((t) => this.frame(t));
  }

  /** Render at a higher resolution while the table is zoomed in on the wheel. */
  setRenderScale(k) {
    this.renderScale = Math.max(1, k || 1);
    this.resize();
  }

  resize() {
    // clientWidth ignores CSS transforms, so the zoom never feeds back into this.
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight || w;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const size = Math.round(Math.min(MAX_CANVAS, Math.min(w, h) * dpr * this.renderScale));
    if (!size || size === this.size) return;
    this.size = size;
    this.canvas.width = size;
    this.canvas.height = size;
    this.buildLayers();
  }

  /** Put the ball in a pocket with no animation. */
  rest(number, showHighlight = true) {
    this.spinState = null;
    this.ballRel = (POCKET_INDEX.get(number) ?? 0) * STEP;
    this.ballRadius = R.ballRest;
    this.highlight = showHighlight ? number : null;
    this.highlightAt = performance.now() - 2000;
  }

  /**
   * Animate a spin that started at `spin.startedAt` (server clock).
   * `clockOffset` = serverNow - Date.now().
   */
  spin(spin, clockOffset = 0) {
    const rand = mulberry32(spin.seed);
    const target = (POCKET_INDEX.get(spin.result) ?? 0) * STEP;
    const startRel = this.ballRel;
    const travel = norm(startRel - target) + TAU * spin.laps;
    const jitters = Array.from({ length: 4 }, () => ({
      amp: (rand() - 0.5) * 0.22,
      freq: 2 + rand() * 4,
      phase: rand() * TAU,
    }));
    this.highlight = null;
    this.lastTickPocket = null;
    this.spinState = {
      result: spin.result,
      // performance.now() timestamp equivalent of the server start time
      start: performance.now() - (Date.now() + clockOffset - spin.startedAt),
      duration: spin.duration,
      landAt: spin.duration * LAND_FRAC,
      startRel,
      target,
      travel,
      jitters,
      bounceSeed: rand(),
      landed: false,
    };
  }

  // ----------------------------------------------------------------- frame

  frame(now) {
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;

    let speed = IDLE_SPEED;
    const s = this.spinState;
    if (s) {
      const t = now - s.start;
      const k = clamp01(1 - t / s.duration);
      speed = IDLE_SPEED + (SPIN_SPEED - IDLE_SPEED) * k ** 1.6;
      this.updateBall(t, s);
    }
    this.wheelAngle = norm(this.wheelAngle + speed * dt);
    this.draw(now);
    requestAnimationFrame((t) => this.frame(t));
  }

  updateBall(t, s) {
    if (t >= s.landAt) {
      this.ballRel = s.target;
      this.ballRadius = R.ballRest;
      if (!s.landed) {
        s.landed = true;
        this.highlight = s.result;
        this.highlightAt = performance.now();
        this.onLand(s.result);
      }
      return;
    }
    const u = Math.max(0, t) / s.landAt;
    // Relative angle eases into the target pocket with zero relative velocity.
    const eased = 1 - (1 - u) ** 2.7;
    let rel = s.startRel - s.travel * eased;

    // Radius: launch up to the track, roll, spiral down, bounce, settle.
    let r;
    if (u < 0.05) {
      r = lerp(R.ballRest, R.ballTrack, easeInOut(u / 0.05));
    } else if (u < 0.6) {
      r = R.ballTrack + Math.sin(u * 60) * 0.002;
    } else if (u < 0.78) {
      const k = (u - 0.6) / 0.18;
      r = lerp(R.ballTrack, R.numInner + 0.01, k * k);
      // clip a deflector on the way down
      r += Math.max(0, Math.sin(k * Math.PI * 2.2)) * 0.03 * (1 - k);
    } else {
      const k = (u - 0.78) / 0.22;
      const bounce = Math.abs(Math.sin(k * Math.PI * (3 + s.bounceSeed * 2))) * (1 - k) ** 2;
      r = lerp(R.numInner - 0.01, R.ballRest, easeInOut(k)) + bounce * 0.07;
    }

    // Scatter as it hits the frets; fades to zero by the time it lands.
    if (u > 0.62) {
      const k = (u - 0.62) / 0.38;
      const fade = (1 - k) ** 2 * Math.sin(k * Math.PI);
      for (const j of s.jitters) rel += j.amp * fade * Math.sin(k * j.freq * TAU + j.phase);
    }

    this.ballRel = rel;
    this.ballRadius = r;

    if (r < R.numInner + 0.02) {
      const pocket = Math.floor(norm(rel + STEP / 2) / STEP);
      if (pocket !== this.lastTickPocket) {
        if (this.lastTickPocket !== null) this.onTick(1 - u);
        this.lastTickPocket = pocket;
      }
    }
  }

  // ----------------------------------------------------------------- drawing

  buildLayers() {
    const size = this.size;
    const rad = size / 2;
    this.base = this.makeLayer(size, (g) => this.drawBase(g, rad));
    const headSize = Math.ceil(size * R.numOuter + 4);
    this.headSize = headSize;
    this.head = this.makeLayer(headSize, (g) => this.drawHead(g, headSize / 2, rad));
    this.gloss = this.makeLayer(size, (g) => this.drawGloss(g, rad));
  }

  makeLayer(size, paint) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    paint(g);
    return c;
  }

  drawBase(g, rad) {
    g.translate(rad, rad);
    // Outer wooden bowl
    let grad = g.createRadialGradient(-rad * 0.3, -rad * 0.3, rad * 0.1, 0, 0, rad);
    grad.addColorStop(0, '#5a2e14');
    grad.addColorStop(0.7, '#3b1c0b');
    grad.addColorStop(1, '#1a0b04');
    g.fillStyle = grad;
    circle(g, rad * R.rim);
    g.fill();

    // Wood grain rings
    g.save();
    g.globalAlpha = 0.08;
    for (let i = 0; i < 26; i++) {
      g.strokeStyle = i % 2 ? '#000' : '#c98a52';
      g.lineWidth = rad * 0.004;
      circle(g, rad * (R.trackOuter + ((R.rim - R.trackOuter) * i) / 26));
      g.stroke();
    }
    g.restore();

    // Gold rims
    goldRing(g, rad * 0.985, rad * 0.012);
    goldRing(g, rad * R.trackOuter, rad * 0.01);

    // Ball track (polished, slightly concave)
    grad = g.createRadialGradient(0, 0, rad * R.trackInner, 0, 0, rad * R.trackOuter);
    grad.addColorStop(0, '#24120a');
    grad.addColorStop(0.45, '#4b2814');
    grad.addColorStop(0.8, '#33190c');
    grad.addColorStop(1, '#170a04');
    g.fillStyle = grad;
    ring(g, rad * R.trackInner, rad * (R.trackOuter - 0.005));
    g.fill();

    // Apron / stator slope
    grad = g.createRadialGradient(0, 0, rad * R.apron, 0, 0, rad * R.trackInner);
    grad.addColorStop(0, '#07090a');
    grad.addColorStop(1, '#1c1c1f');
    g.fillStyle = grad;
    ring(g, rad * R.apron, rad * R.trackInner);
    g.fill();
    goldRing(g, rad * R.trackInner, rad * 0.006);

    // Brass deflectors ("diamonds")
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + TAU / 16;
      const vertical = i % 2 === 0;
      g.save();
      g.rotate(a);
      g.translate(0, -rad * 0.745);
      const w = rad * (vertical ? 0.018 : 0.04);
      const h = rad * (vertical ? 0.04 : 0.018);
      const dg = g.createLinearGradient(-w, -h, w, h);
      dg.addColorStop(0, '#fff2c0');
      dg.addColorStop(0.5, '#c9a043');
      dg.addColorStop(1, '#6d4f14');
      g.fillStyle = dg;
      g.beginPath();
      g.moveTo(0, -h);
      g.lineTo(w, 0);
      g.lineTo(0, h);
      g.lineTo(-w, 0);
      g.closePath();
      g.fill();
      g.restore();
    }
  }

  drawHead(g, c, rad) {
    g.translate(c, c);
    const font = 'Inter, "Helvetica Neue", Arial, sans-serif';

    // Number ring + pockets
    for (let i = 0; i < N; i++) {
      const n = WHEEL_ORDER[i];
      const [light, dark] = COLORS[colorOf(n)];
      const a0 = i * STEP - STEP / 2 - Math.PI / 2;
      const a1 = a0 + STEP;

      // number band
      g.beginPath();
      g.arc(0, 0, rad * R.numOuter, a0, a1);
      g.arc(0, 0, rad * R.numInner, a1, a0, true);
      g.closePath();
      const ng = g.createRadialGradient(0, 0, rad * R.numInner, 0, 0, rad * R.numOuter);
      ng.addColorStop(0, dark);
      ng.addColorStop(0.35, light);
      ng.addColorStop(1, dark);
      g.fillStyle = ng;
      g.fill();

      // pocket floor
      g.beginPath();
      g.arc(0, 0, rad * R.numInner, a0, a1);
      g.arc(0, 0, rad * R.pocketInner, a1, a0, true);
      g.closePath();
      const pg = g.createRadialGradient(0, 0, rad * R.pocketInner, 0, 0, rad * R.numInner);
      pg.addColorStop(0, dark);
      pg.addColorStop(1, shade(light, -0.35));
      g.fillStyle = pg;
      g.fill();

      // number label
      g.save();
      g.rotate(i * STEP);
      g.fillStyle = '#f7f1e1';
      g.font = `700 ${Math.round(rad * 0.062)}px ${font}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(n), 0, -rad * ((R.numOuter + R.numInner) / 2));
      g.restore();
    }

    // Frets between pockets
    for (let i = 0; i < N; i++) {
      const a = i * STEP - STEP / 2 - Math.PI / 2;
      const x0 = Math.cos(a) * rad * R.pocketInner;
      const y0 = Math.sin(a) * rad * R.pocketInner;
      const x1 = Math.cos(a) * rad * R.numOuter;
      const y1 = Math.sin(a) * rad * R.numOuter;
      const fg = g.createLinearGradient(x0, y0, x1, y1);
      fg.addColorStop(0, '#7b5a1c');
      fg.addColorStop(0.5, '#f4dc8e');
      fg.addColorStop(1, '#a5812f');
      g.strokeStyle = fg;
      g.lineWidth = Math.max(1, rad * 0.007);
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    }
    goldRing(g, rad * R.numOuter, rad * 0.008);
    goldRing(g, rad * R.numInner, rad * 0.006);
    goldRing(g, rad * R.pocketInner, rad * 0.008);

    // Cone (polished wood)
    const cg = g.createRadialGradient(-rad * 0.12, -rad * 0.14, rad * 0.02, 0, 0, rad * R.cone);
    cg.addColorStop(0, '#9a5a2c');
    cg.addColorStop(0.55, '#5c2f13');
    cg.addColorStop(1, '#2b1407');
    g.fillStyle = cg;
    circle(g, rad * (R.cone - 0.004));
    g.fill();

    // Decorative inlay on the cone
    g.save();
    for (let i = 0; i < 8; i++) {
      g.rotate(TAU / 8);
      g.strokeStyle = i % 2 ? 'rgba(232,196,104,.55)' : 'rgba(232,196,104,.25)';
      g.lineWidth = rad * 0.006;
      g.beginPath();
      g.moveTo(0, -rad * R.turret * 1.25);
      g.lineTo(0, -rad * (R.cone - 0.03));
      g.stroke();
    }
    g.restore();
    goldRing(g, rad * 0.31, rad * 0.005);

    // Turret: four arms with knobs
    for (let i = 0; i < 4; i++) {
      g.save();
      g.rotate((i * TAU) / 4);
      const ag = g.createLinearGradient(-rad * 0.02, 0, rad * 0.02, 0);
      ag.addColorStop(0, '#7a5a1a');
      ag.addColorStop(0.5, '#fbe7a6');
      ag.addColorStop(1, '#7a5a1a');
      g.fillStyle = ag;
      g.beginPath();
      g.moveTo(-rad * 0.018, 0);
      g.lineTo(-rad * 0.008, -rad * 0.26);
      g.lineTo(rad * 0.008, -rad * 0.26);
      g.lineTo(rad * 0.018, 0);
      g.closePath();
      g.fill();
      const kg = g.createRadialGradient(-rad * 0.008, -rad * 0.272, 0, 0, -rad * 0.265, rad * 0.03);
      kg.addColorStop(0, '#fff6d4');
      kg.addColorStop(0.6, '#d4ad4f');
      kg.addColorStop(1, '#6b4c12');
      g.fillStyle = kg;
      circle(g, rad * 0.026, 0, -rad * 0.265);
      g.fill();
      g.restore();
    }
    const tg = g.createRadialGradient(-rad * 0.05, -rad * 0.05, rad * 0.01, 0, 0, rad * R.turret * 0.75);
    tg.addColorStop(0, '#fff8dc');
    tg.addColorStop(0.45, '#e2bd5e');
    tg.addColorStop(1, '#6b4c12');
    g.fillStyle = tg;
    circle(g, rad * R.turret * 0.72);
    g.fill();
  }

  drawGloss(g, rad) {
    g.translate(rad, rad);
    const hg = g.createRadialGradient(-rad * 0.45, -rad * 0.55, 0, -rad * 0.2, -rad * 0.3, rad * 1.1);
    hg.addColorStop(0, 'rgba(255,255,255,0.16)');
    hg.addColorStop(0.35, 'rgba(255,255,255,0.04)');
    hg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hg;
    circle(g, rad * R.rim);
    g.fill();
    // inner shadow at the rim
    const sg = g.createRadialGradient(0, 0, rad * 0.88, 0, 0, rad * R.rim);
    sg.addColorStop(0, 'rgba(0,0,0,0)');
    sg.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = sg;
    circle(g, rad * R.rim);
    g.fill();
  }

  draw(now) {
    const g = this.ctx;
    const size = this.size;
    if (!size || !this.base) return;
    const rad = size / 2;
    g.clearRect(0, 0, size, size);
    g.drawImage(this.base, 0, 0);

    // Rotating head
    g.save();
    g.translate(rad, rad);
    g.rotate(this.wheelAngle);
    g.drawImage(this.head, -this.headSize / 2, -this.headSize / 2);

    // Winning pocket glow
    if (this.highlight !== null && this.highlight !== undefined) {
      const i = POCKET_INDEX.get(this.highlight);
      const a0 = i * STEP - STEP / 2 - Math.PI / 2;
      const pulse = 0.55 + 0.45 * Math.sin((now - this.highlightAt) / 220);
      g.save();
      g.shadowColor = 'rgba(255, 220, 120, 0.9)';
      g.shadowBlur = rad * 0.06;
      g.strokeStyle = `rgba(255, 226, 140, ${0.5 + pulse * 0.5})`;
      g.lineWidth = rad * 0.012;
      g.beginPath();
      g.arc(0, 0, rad * R.numOuter, a0, a0 + STEP);
      g.arc(0, 0, rad * R.pocketInner, a0 + STEP, a0, true);
      g.closePath();
      g.stroke();
      g.restore();
    }
    g.restore();

    // Ball
    if (this.ballVisible) {
      const a = this.wheelAngle + this.ballRel - Math.PI / 2;
      const br = rad * this.ballRadius;
      const x = rad + Math.cos(a) * br;
      const y = rad + Math.sin(a) * br;
      const r = rad * R.ball;
      g.save();
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.beginPath();
      g.ellipse(x + r * 0.35, y + r * 0.45, r * 1.05, r * 0.9, 0, 0, TAU);
      g.fill();
      const bg = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
      bg.addColorStop(0, '#ffffff');
      bg.addColorStop(0.55, '#e9e6df');
      bg.addColorStop(1, '#8f8b82');
      g.fillStyle = bg;
      circle(g, r, x, y);
      g.fill();
      g.restore();
    }

    g.drawImage(this.gloss, 0, 0);
  }
}

// ------------------------------------------------------------------ helpers

function circle(g, r, x = 0, y = 0) {
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
}

function ring(g, r0, r1) {
  g.beginPath();
  g.arc(0, 0, r1, 0, TAU);
  g.arc(0, 0, r0, TAU, 0, true);
  g.closePath();
}

function goldRing(g, r, width) {
  const gg = g.createLinearGradient(-r, -r, r, r);
  gg.addColorStop(0, '#fbe9b0');
  gg.addColorStop(0.3, '#c99a3a');
  gg.addColorStop(0.55, '#fff0bd');
  gg.addColorStop(0.8, '#8c6620');
  gg.addColorStop(1, '#e8c46a');
  g.strokeStyle = gg;
  g.lineWidth = Math.max(1, width);
  circle(g, r);
  g.stroke();
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v + v * amt)));
  const r = f((n >> 16) & 255);
  const gg = f((n >> 8) & 255);
  const b = f(n & 255);
  return `rgb(${r},${gg},${b})`;
}
