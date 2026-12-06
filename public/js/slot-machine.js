// A bank of slot machines in 3D, shared by the casino floor and the slots screen: lacquered
// cabinets with a lit sign, five reels you can watch spin, a credit meter, a lever, and a
// glass overlay for drawing winning lines. Positions are in metres with y up from the carpet
// and each machine facing +z.
//
// The reels are drums of twelve faces. A drum only ever shows a few faces at once, so the
// faces round the back are given new symbols as they come round: the drum can show a strip
// of any length, and while a reel is spinning too fast to read, it can be moved along its
// strip to wherever it has to stop.
import * as THREE from 'three';
import { STRIPS, REELS, ROWS, MACHINES, MACHINE_NAMES, MACHINE_COLORS, LINES, SCATTER } from './slots-rules.js';
import { symbolAtlas, blurAtlas, atlasCell, ATLAS_COLS, ATLAS_ROWS, marqueeCanvas, drawMeter } from './slot-art.js';
import { makeCanvas } from './textures.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mod = (a, n) => ((a % n) + n) % n;
const easeOut = (t) => 1 - (1 - t) ** 3;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export const SLOT = {
  W: 0.64, // cabinet width
  PITCH: 0.72, // machine to machine
  FRONT: 0.2, // front face of the reel box
  WIN_Y: 1.13, // centre of the reel window
  WIN_W: 0.5,
  WIN_H: 0.25,
  R: 0.16, // drum radius
  FACES: 12,
  STOOL_Z: 0.78,
};
const STEP = TAU / SLOT.FACES; // one symbol, in drum angle
const REEL_W = SLOT.WIN_W / REELS;
const SEG = 4; // curve segments per face

// spin timing (seconds)
export const SPIN = {
  speed: 17, // symbols a second at full speed
  minRun: 0.75, // before the first reel may stop
  stagger: 0.26, // between reels stopping
  decel: 0.4, // a reel slowing to a stop
  bounce: 0.16, // and settling back
  over: 0.14, // how far past it goes, in symbols
  tease: 0.85, // extra spin for a reel that could bring the third star
};

/** Where row `row` of reel `reel` is in the window, as fractions (0..1, top-left origin) for the glass overlay. */
export function cellBox(reel, row) {
  const R = SLOT.R;
  const half = SLOT.WIN_H / 2;
  const ys = [
    [R * Math.sin(STEP * 1.5), R * Math.sin(STEP * 0.5)],
    [R * Math.sin(STEP * 0.5), -R * Math.sin(STEP * 0.5)],
    [-R * Math.sin(STEP * 0.5), -R * Math.sin(STEP * 1.5)],
  ][row];
  return {
    x0: reel / REELS,
    x1: (reel + 1) / REELS,
    y0: (half - ys[0]) / SLOT.WIN_H,
    y1: (half - ys[1]) / SLOT.WIN_H,
    cx: (reel + 0.5) / REELS,
    cy: (half - (ys[0] + ys[1]) / 2) / SLOT.WIN_H,
  };
}

/** Shared textures and materials for one renderer. */
export class SlotKit {
  constructor(kit, { cell = 256 } = {}) {
    this.kit = kit;
    const sharp = symbolAtlas(cell);
    this.atlas = kit.tex(sharp);
    this.atlasBlur = kit.tex(blurAtlas(sharp));
    this.reelMat = new THREE.MeshBasicMaterial({ map: this.atlas, color: 0xf2efe8 });
    this.reelBlurMat = new THREE.MeshBasicMaterial({ map: this.atlasBlur, color: 0xf2efe8 });
    this.hidden = new THREE.MeshBasicMaterial({ visible: false });
    this.black = new THREE.MeshBasicMaterial({ color: 0x050302 });
    this.chrome = new THREE.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 1, roughness: 0.18 });
    this.glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.04, transmission: 0, transparent: true, opacity: 0.07, clearcoat: 1, depthWrite: false });
    const shade = makeCanvas(8, 256);
    const g = shade.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, 'rgba(0,0,0,.92)');
    grd.addColorStop(0.16, 'rgba(0,0,0,.25)');
    grd.addColorStop(0.3, 'rgba(0,0,0,0)');
    grd.addColorStop(0.7, 'rgba(0,0,0,0)');
    grd.addColorStop(0.84, 'rgba(0,0,0,.25)');
    grd.addColorStop(1, 'rgba(0,0,0,.92)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 8, 256);
    this.shadeMat = new THREE.MeshBasicMaterial({ map: kit.tex(shade), transparent: true, depthWrite: false });
  }
}

/** One reel: a drum of faces, and where it is along its strip. */
class Reel {
  constructor(skit, index) {
    this.index = index;
    this.strip = STRIPS[index];
    this.skit = skit;
    const n = SLOT.FACES * (SEG + 1) * 2;
    const pos = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const idx = [];
    const hw = REEL_W / 2 - 0.004;
    for (let f = 0; f < SLOT.FACES; f++) {
      for (let k = 0; k <= SEG; k++) {
        const a = f * STEP - STEP / 2 + (k / SEG) * STEP;
        const y = SLOT.R * Math.sin(a);
        const z = SLOT.R * Math.cos(a);
        const base = (f * (SEG + 1) + k) * 2;
        pos.set([-hw, y, z, hw, y, z], base * 3);
        if (k < SEG) {
          const v = base;
          idx.push(v, v + 1, v + 3, v, v + 3, v + 2);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.geo = geo;
    this.mesh = new THREE.Mesh(geo, skit.reelMat);
    this.faceSym = new Array(SLOT.FACES).fill(null);
    this.s = 1; // drum index at the middle row (fractional while moving)
    this.off = 0; // strip index = drum index + off
    this.v = 0;
    this.mode = 'idle'; // idle | run | land
    this.plan = null;
    this.refresh(true);
  }

  symbolAt(i) {
    return this.strip[mod(Math.round(i) + this.off, this.strip.length)];
  }

  /** Point each face at the symbol now coming round on it, and turn the drum. */
  refresh(all = false) {
    const uv = this.geo.attributes.uv;
    let dirty = false;
    for (let f = 0; f < SLOT.FACES; f++) {
      const i = -f + SLOT.FACES * Math.round((this.s + f) / SLOT.FACES);
      const sym = this.symbolAt(i);
      if (!all && sym === this.faceSym[f]) continue;
      this.faceSym[f] = sym;
      const { col, row } = atlasCell(sym);
      const u0 = col / ATLAS_COLS + 0.002;
      const u1 = (col + 1) / ATLAS_COLS - 0.002;
      const vTop = 1 - row / ATLAS_ROWS - 0.002;
      const vBot = 1 - (row + 1) / ATLAS_ROWS + 0.002;
      for (let k = 0; k <= SEG; k++) {
        const v = vBot + (k / SEG) * (vTop - vBot);
        const base = (f * (SEG + 1) + k) * 2;
        uv.setXY(base, u0, v);
        uv.setXY(base + 1, u1, v);
      }
      dirty = true;
    }
    if (dirty) uv.needsUpdate = true;
    this.mesh.rotation.x = -this.s * STEP;
  }

  /** Stand still showing `stop` in the top row. */
  snap(stop) {
    this.mode = 'idle';
    this.plan = null;
    this.v = 0;
    this.s = Math.round(this.s);
    this.off = mod(stop + 1 - this.s, this.strip.length);
    this.refresh(true);
    this.mesh.material = this.skit.reelMat;
  }

  /** Let go: a little kick up, then running down the window until told where to stop. */
  start(t) {
    this.mode = 'run';
    this.plan = null;
    this.t0 = t;
  }

  /** Stop with `stop` in the top row, beginning to slow at time `t`. */
  land(stop, t) {
    this.plan = { stop, t };
  }

  /** Advance to time t (seconds). Returns 'stopped' on the frame the reel lands. */
  update(t, dt) {
    if (this.mode === 'idle') return null;
    let out = null;
    if (this.mode === 'run') {
      const age = t - this.t0;
      const want = age < 0.1 ? 3 : -SPIN.speed;
      this.v += (want - this.v) * Math.min(1, dt * (age < 0.1 ? 30 : 7));
      this.s += this.v * dt;
      const p = this.plan;
      if (p && t >= p.t && Math.abs(this.v) > 10) {
        // full speed and blurred: slip along the strip so that slowing down from here ends on the stop
        const L = (SPIN.speed * SPIN.decel) / 3 - 0.5 - SPIN.over; // so it slows from the speed it is going
        const end = Math.floor(this.s - L);
        this.off = mod(p.stop + 1 - end, this.strip.length);
        this.land0 = { s: this.s, end, t };
        this.mode = 'land';
      }
    }
    if (this.mode === 'land') {
      const { s: s0, end, t: t0 } = this.land0;
      const k = (t - t0) / SPIN.decel;
      const prev = this.s;
      if (k < 1) this.s = s0 - (s0 - end + SPIN.over) * easeOut(k);
      else {
        const b = clamp((t - t0 - SPIN.decel) / SPIN.bounce, 0, 1);
        this.s = end - SPIN.over * (1 - easeInOut(b));
        if (b >= 1) {
          this.s = end;
          this.mode = 'idle';
          this.plan = null;
          out = 'stopped';
        }
      }
      this.v = (this.s - prev) / Math.max(dt, 1e-3);
    }
    this.mesh.material = Math.abs(this.v) > 7 ? this.skit.reelBlurMat : this.skit.reelMat;
    this.refresh();
    return out;
  }
}

/** One machine in the bank. */
export class SlotMachine {
  constructor(skit, seat, { detail = true } = {}) {
    const { kit } = skit;
    this.skit = skit;
    this.seat = seat;
    this.name = MACHINE_NAMES[seat];
    this.color = new THREE.Color(MACHINE_COLORS[seat]);
    const g = new THREE.Group();
    this.group = g;
    const lacquer = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x120608).lerp(this.color, 0.075),
      metalness: 0.35,
      roughness: 0.32,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
    });
    this.lacquer = lacquer;
    const { W, FRONT, WIN_Y, WIN_W, WIN_H, R } = SLOT;
    const add = (mesh, x, y, z) => {
      mesh.position.set(x, y, z);
      g.add(mesh);
      return mesh;
    };

    // base, with deco trim and a coin tray
    add(new THREE.Mesh(new THREE.BoxGeometry(W, 0.78, 0.5), lacquer), 0, 0.39, 0);
    for (const x of [-0.24, 0.24]) add(new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.6, 0.006), kit.gold), x, 0.42, 0.252);
    add(new THREE.Mesh(new THREE.BoxGeometry(W - 0.04, 0.012, 0.006), kit.gold), 0, 0.73, 0.252);
    const tray = add(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 0.08), kit.darkMetal), 0, 0.2, 0.25);
    tray.scale.z = 0.8;
    add(new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.012, 0.1), kit.gold), 0, 0.245, 0.26);

    // the button deck, sloping toward the player
    const deck = add(new THREE.Mesh(new THREE.BoxGeometry(W, 0.05, 0.26), kit.darkMetal), 0, 0.81, 0.3);
    deck.rotation.x = 0.22;
    add(new THREE.Mesh(new THREE.BoxGeometry(W, 0.02, 0.012), kit.gold), 0, 0.79, 0.43);
    this.buttons = [];
    const btn = (x, r, color, key) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.022, 28), new THREE.MeshBasicMaterial({ color }));
      m.position.set(x, 0.842, 0.33);
      m.rotation.x = 0.22;
      m.userData.key = key;
      m.material.userData.base = m.material.color.clone();
      g.add(m);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.005, 8, 28), kit.gold);
      rim.position.copy(m.position);
      rim.position.y += 0.012;
      rim.rotation.x = -Math.PI / 2 + 0.22;
      g.add(rim);
      this.buttons.push(m);
      return m;
    };
    btn(-0.2, 0.024, 0xd8433a, 'bet-down');
    btn(-0.12, 0.024, 0x48c66b, 'bet-up');
    this.spinButton = btn(0.16, 0.05, 0xffc94a, 'spin');

    // the reel box: no front face of its own, the panel with the window is in front
    const box = new THREE.Mesh(new THREE.BoxGeometry(W, 0.62, 0.44), [lacquer, lacquer, lacquer, lacquer, skit.hidden, lacquer]);
    add(box, 0, 1.17, FRONT - 0.22);
    const panelShape = new THREE.Shape();
    const rr = (s, x0, y0, x1, y1, r) => {
      s.moveTo(x0 + r, y0);
      s.lineTo(x1 - r, y0);
      s.quadraticCurveTo(x1, y0, x1, y0 + r);
      s.lineTo(x1, y1 - r);
      s.quadraticCurveTo(x1, y1, x1 - r, y1);
      s.lineTo(x0 + r, y1);
      s.quadraticCurveTo(x0, y1, x0, y1 - r);
      s.lineTo(x0, y0 + r);
      s.quadraticCurveTo(x0, y0, x0 + r, y0);
    };
    rr(panelShape, -W / 2, 0.86 - WIN_Y, W / 2, 1.48 - WIN_Y, 0.02);
    const hole = new THREE.Path();
    rr(hole, -WIN_W / 2, -WIN_H / 2, WIN_W / 2, WIN_H / 2, 0.012);
    panelShape.holes.push(hole);
    add(new THREE.Mesh(new THREE.ShapeGeometry(panelShape, 6), lacquer), 0, WIN_Y, FRONT);
    // gold bezel round the window
    const bezel = new THREE.Shape();
    rr(bezel, -WIN_W / 2 - 0.018, -WIN_H / 2 - 0.018, WIN_W / 2 + 0.018, WIN_H / 2 + 0.018, 0.024);
    const bh = new THREE.Path();
    rr(bh, -WIN_W / 2, -WIN_H / 2, WIN_W / 2, WIN_H / 2, 0.012);
    bezel.holes.push(bh);
    const bezelGeo = new THREE.ExtrudeGeometry(bezel, { depth: 0.012, bevelEnabled: detail, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 6 });
    add(new THREE.Mesh(bezelGeo, kit.gold), 0, WIN_Y, FRONT - 0.004);
    for (const x of [-W / 2 + 0.012, W / 2 - 0.012]) add(new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.6, 0.014), kit.gold), x, 1.17, FRONT + 0.004);

    // reels, behind the window, with a black box behind them
    add(new THREE.Mesh(new THREE.PlaneGeometry(WIN_W + 0.04, WIN_H + 0.04), skit.black), 0, WIN_Y, FRONT - R - 0.04);
    this.reels = [];
    for (let r = 0; r < REELS; r++) {
      const reel = new Reel(skit, r);
      add(reel.mesh, -WIN_W / 2 + REEL_W * (r + 0.5), WIN_Y, FRONT - R - 0.012);
      this.reels.push(reel);
    }
    for (let r = 1; r < REELS; r++) add(new THREE.Mesh(new THREE.BoxGeometry(0.007, WIN_H, 0.01), kit.darkMetal), -WIN_W / 2 + REEL_W * r, WIN_Y, FRONT - 0.008);
    const shade = add(new THREE.Mesh(new THREE.PlaneGeometry(WIN_W, WIN_H), skit.shadeMat), 0, WIN_Y, FRONT - 0.006);
    shade.renderOrder = 2;

    // the glass, and the overlay drawn on it (winning lines)
    this.overlay = makeCanvas(detail ? 1024 : 256, detail ? 512 : 128);
    this.overlayTex = kit.tex(this.overlay);
    this.overlayMat = new THREE.MeshBasicMaterial({ map: this.overlayTex, transparent: true, depthWrite: false, toneMapped: false, opacity: 1 });
    const ov = add(new THREE.Mesh(new THREE.PlaneGeometry(WIN_W, WIN_H), this.overlayMat), 0, WIN_Y, FRONT + 0.001);
    ov.renderOrder = 3;
    ov.visible = false;
    this.overlayMesh = ov;
    if (detail) {
      const glass = add(new THREE.Mesh(new THREE.PlaneGeometry(WIN_W + 0.02, WIN_H + 0.02), skit.glass), 0, WIN_Y, FRONT + 0.006);
      glass.renderOrder = 4;
    }
    // a glow round one reel while it teases a third star
    this.teaseMat = new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.tease = add(new THREE.Mesh(new THREE.PlaneGeometry(REEL_W, WIN_H), this.teaseMat), 0, WIN_Y, FRONT + 0.002);
    this.tease.renderOrder = 3;
    this.tease.visible = false;

    // the credit meter under the reels, the sign above them
    this.meter = makeCanvas(detail ? 768 : 256, detail ? 112 : 38);
    this.meterTex = kit.tex(this.meter);
    this.meterState = '';
    add(new THREE.Mesh(new THREE.PlaneGeometry(WIN_W - 0.02, 0.075), new THREE.MeshBasicMaterial({ map: this.meterTex, toneMapped: false })), 0, 0.935, FRONT + 0.001);
    this.setMeter({});
    this.signTex = kit.tex(marqueeCanvas(this.name, MACHINE_COLORS[seat], detail ? 1024 : 512, detail ? 300 : 150));
    this.signMat = new THREE.MeshBasicMaterial({ map: this.signTex, toneMapped: false });
    add(new THREE.Mesh(new THREE.PlaneGeometry(W - 0.06, 0.17), this.signMat), 0, 1.365, FRONT + 0.001);
    this.signMat.userData.base = new THREE.Color(1, 1, 1);

    // the lit arch on top
    this.topMat = new THREE.MeshBasicMaterial({ color: this.color.clone(), toneMapped: false });
    this.topMat.userData.base = this.color.clone();
    const top = new THREE.Mesh(new THREE.CylinderGeometry(W / 2, W / 2, 0.36, 40, 1, false, Math.PI / 2, Math.PI), this.topMat);
    top.rotation.x = Math.PI / 2;
    top.scale.set(1, 1, 0.42);
    add(top, 0, 1.48, FRONT - 0.2);
    const arch = new THREE.Mesh(new THREE.TorusGeometry(W / 2, 0.012, 8, 40, Math.PI), kit.gold);
    arch.scale.set(1, 0.42, 1);
    add(arch, 0, 1.48, FRONT - 0.02);
    for (let i = 0; i < 7; i++) {
      const a = (i + 0.5) * (Math.PI / 7);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), new THREE.MeshBasicMaterial({ color: 0xfff1c2, toneMapped: false }));
      add(bulb, Math.cos(a) * (W / 2 - 0.035), 1.48 + Math.sin(a) * (W / 2 - 0.035) * 0.42, FRONT - 0.012);
      bulb.material.userData.base = bulb.material.color.clone();
      (this.bulbs ??= []).push(bulb);
    }

    // the lever on the right
    const lever = new THREE.Group();
    lever.position.set(W / 2 + 0.035, 1.0, 0.02);
    g.add(lever);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.05, 24), skit.chrome);
    hub.rotation.z = Math.PI / 2;
    lever.add(hub);
    const arm = new THREE.Group();
    lever.add(arm);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.34, 12), skit.chrome);
    shaft.position.y = 0.17;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.034, 24, 16), new THREE.MeshPhysicalMaterial({ color: this.color.clone().multiplyScalar(0.9), roughness: 0.15, clearcoat: 1 }));
    ball.position.y = 0.35;
    ball.userData.key = 'spin';
    arm.add(shaft, ball);
    arm.position.x = 0.03;
    arm.rotation.x = -0.12;
    this.arm = arm;
    this.leverBall = ball;
    this.pull = null;

    g.traverse((o) => {
      if (o.isMesh && !(o.material?.isMeshBasicMaterial) && o !== box) {
        o.castShadow = detail;
        o.receiveShadow = true;
      }
    });
    box.receiveShadow = true;
    this.glow = 0; // celebration, 0..1, fades
    this.lines = null;
    this.lineIdx = 0;
    this.spinId = null;
  }

  // ---------------------------------------------------------------- reels

  get spinning() {
    return this.reels.some((r) => r.mode !== 'idle');
  }

  snap(stops) {
    this.reels.forEach((r, i) => r.snap(stops[i]));
    this.tease.visible = false;
  }

  /** Reels let go at time t (seconds, performance clock). */
  start(t) {
    this.clearWins();
    this.reels.forEach((r) => r.start(t));
    this.teasing = -1;
  }

  /**
   * Where they stop: reel r begins to slow at `from` + r stagger, and a reel that could bring
   * the third star spins on a little longer. Returns when the last reel will have landed.
   */
  plan(stops, from, grid = null) {
    let t = from;
    let stars = 0;
    this.teaseAt = [];
    for (let r = 0; r < REELS; r++) {
      const tease = stars >= 2 && grid;
      if (tease) t += SPIN.tease;
      this.reels[r].land(stops[r], t);
      this.teaseAt[r] = tease ? t - SPIN.tease : null;
      if (grid && grid[r].includes(SCATTER)) stars++;
      t += SPIN.stagger;
    }
    return t + SPIN.decel + SPIN.bounce;
  }

  /** Stop the rest as soon as possible (a second press of Spin). */
  hurry(now) {
    let k = 0;
    for (const r of this.reels) {
      if (r.mode === 'run' && r.plan) r.plan.t = Math.min(r.plan.t, now + k++ * 0.07);
    }
    this.teaseAt = [];
  }

  /** Pull the lever (just the animation). */
  pullLever(t) {
    this.pull = t;
  }

  update(t, dt, events) {
    this.reels.forEach((reel, i) => {
      const was = Math.floor(reel.s);
      const out = reel.update(t, dt);
      if (out) events?.stop?.(this, i);
      else if (reel.mode !== 'idle' && Math.floor(reel.s) !== was) events?.tick?.(this, i);
    });
    // a reel holding out for a third star glows
    const teasing = (this.teaseAt ?? []).findIndex((at, r) => at !== null && t >= at && this.reels[r].mode !== 'idle');
    if (teasing !== this.teasing) {
      this.teasing = teasing;
      if (teasing >= 0) events?.tease?.(this, teasing);
    }
    this.tease.visible = teasing >= 0;
    if (teasing >= 0) {
      this.tease.position.x = -SLOT.WIN_W / 2 + REEL_W * (teasing + 0.5);
      this.teaseMat.opacity = 0.16 + 0.12 * Math.sin(t * 14);
    }
    if (this.pull !== null) {
      const k = (t - this.pull) / 0.55;
      if (k >= 1) {
        this.pull = null;
        this.arm.rotation.x = -0.12;
      } else this.arm.rotation.x = -0.12 + (k < 0.35 ? easeOut(k / 0.35) : 1 - easeInOut((k - 0.35) / 0.65)) * 1.15;
    }
    // lights: the arch breathes, and blazes while a win is being shown
    this.glow = Math.max(0, this.glow - dt * 0.35);
    const k = 0.8 + 0.2 * Math.sin(t * 1.6 + this.seat) + this.glow * (0.6 + 0.6 * Math.sin(t * 18));
    this.topMat.color.copy(this.topMat.userData.base).multiplyScalar(clamp(k, 0.4, 2));
    this.bulbs.forEach((b, i) => {
      const on = this.glow > 0.05 ? (Math.floor(t * 8) + i) % 2 === 0 : (Math.floor(t * 1.5) + i) % 7 !== 0;
      b.material.color.copy(b.material.userData.base).multiplyScalar(on ? 1.2 : 0.35);
    });
    this.overlayMat.opacity = this.lines ? 0.85 + 0.15 * Math.sin(t * 6) : 1;
  }

  // ---------------------------------------------------------------- wins

  clearWins() {
    this.lines = null;
    this.overlayMesh.visible = false;
  }

  /**
   * Show a spin's wins on the glass: every winning cell framed, the rest dimmed, and one line
   * at a time drawn through (`which` = index into the wins, or -1 for all of them).
   */
  showWins(spin, which = -1) {
    const wins = [...spin.lines];
    const stars = spin.scatter.count >= 3 ? spin.scatter.cells : [];
    if (!wins.length && !stars.length) return this.clearWins();
    this.lines = wins;
    const c = this.overlay;
    const g = c.getContext('2d');
    const W = c.width;
    const H = c.height;
    g.clearRect(0, 0, W, H);
    const lit = new Set();
    const pick = which >= 0 ? [wins[which]].filter(Boolean) : wins;
    for (const l of pick) for (const [r, row] of l.cells) lit.add(`${r}:${row}`);
    if (which < 0 || !pick.length) for (const [r, row] of stars) lit.add(`${r}:${row}`);
    for (let r = 0; r < REELS; r++) {
      for (let row = 0; row < ROWS; row++) {
        const b = cellBox(r, row);
        if (!lit.has(`${r}:${row}`)) {
          g.fillStyle = 'rgba(8, 4, 2, .5)';
          g.fillRect(b.x0 * W, b.y0 * H, (b.x1 - b.x0) * W, (b.y1 - b.y0) * H);
        }
      }
    }
    const s = W / 1024;
    for (const key of lit) {
      const [r, row] = key.split(':').map(Number);
      const b = cellBox(r, row);
      g.save();
      g.shadowColor = '#ffd23f';
      g.shadowBlur = 18 * s;
      g.strokeStyle = '#ffe58a';
      g.lineWidth = 7 * s;
      g.beginPath();
      g.roundRect(b.x0 * W + 6 * s, b.y0 * H + 5 * s, (b.x1 - b.x0) * W - 12 * s, (b.y1 - b.y0) * H - 10 * s, 12 * s);
      g.stroke();
      g.restore();
    }
    for (const l of pick) {
      const rows = LINES[l.line];
      const pts = rows.map((row, r) => {
        const b = cellBox(r, row);
        return [b.cx * W, b.cy * H];
      });
      pts.unshift([4 * s, pts[0][1]]);
      pts.push([W - 4 * s, pts.at(-1)[1]]);
      const color = LINE_COLORS[l.line];
      g.save();
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.shadowColor = color;
      g.shadowBlur = 16 * s;
      for (const [w, col] of [[16 * s, 'rgba(0,0,0,.55)'], [9 * s, color], [3 * s, '#fffbe8']]) {
        g.strokeStyle = col;
        g.lineWidth = w;
        g.beginPath();
        pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.stroke();
      }
      g.restore();
      // the line's number at its start
      const [x, y] = [26 * s, pts[0][1]];
      g.beginPath();
      g.arc(x, y, 20 * s, 0, TAU);
      g.fillStyle = color;
      g.fill();
      g.lineWidth = 3 * s;
      g.strokeStyle = '#fffbe8';
      g.stroke();
      g.fillStyle = '#1a0d04';
      g.font = `800 ${22 * s}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(l.line + 1), x, y + 1 * s);
    }
    this.overlayTex.needsUpdate = true;
    this.overlayMesh.visible = true;
  }

  /** The credit meter: { bet, win, note, hot } as display strings. */
  setMeter(m) {
    const key = JSON.stringify(m);
    if (key === this.meterState) return;
    this.meterState = key;
    drawMeter(this.meter, { ...m, color: MACHINE_COLORS[this.seat] });
    this.meterTex.needsUpdate = true;
  }

  /** Light up for a win (0..1 how much). */
  celebrate(k = 1) {
    this.glow = Math.max(this.glow, clamp(k, 0, 1));
  }
}

export const LINE_COLORS = ['#ffd23f', '#ff5a5a', '#4fc3ff', '#7dff7a', '#ff8a3c', '#d77bff', '#ff6fb5', '#3fffd2', '#c3ff3f', '#ffffff'];

/** The bank: four machines in a row, centred on x = 0, each with a stool in front. */
export class SlotBank {
  constructor(kit, { detail = true, stools = true } = {}) {
    this.skit = new SlotKit(kit, { cell: detail ? 256 : 128 });
    this.group = new THREE.Group();
    this.machines = [];
    this.stools = [];
    for (let i = 0; i < MACHINES; i++) {
      const m = new SlotMachine(this.skit, i, { detail });
      m.group.position.x = (i - (MACHINES - 1) / 2) * SLOT.PITCH;
      this.group.add(m.group);
      this.machines.push(m);
      if (stools) {
        const s = kit.stool(false);
        s.position.set(m.group.position.x, 0, SLOT.STOOL_Z);
        this.group.add(s);
        this.stools.push(s);
      }
    }
  }

  machineX(seat) {
    return (seat - (MACHINES - 1) / 2) * SLOT.PITCH;
  }

  update(t, dt, events) {
    for (const m of this.machines) m.update(t, dt, events);
  }
}
