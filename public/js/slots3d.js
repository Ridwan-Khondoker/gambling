// The slots screen in 3D: the bank of four machines against the wall, the camera in front of
// yours (with your neighbours either side), the reels, the lever and the buttons on the deck,
// other players' spins playing out on their machines, and gold coins for a big win.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { carpetCanvas, glowCanvas } from './textures.js';
import { wallCanvas } from './casino-textures.js';
import { CasinoKit, flat } from './casino-kit.js';
import { SlotBank, SLOT, SPIN } from './slot-machine.js';
import { MACHINES, REELS, SCATTER, gridOf } from './slots-rules.js';

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const COINS = 70;

export class Slots3D {
  /**
   * @param {HTMLElement} stage
   * @param {object} opts
   *   onPress(key)  'spin' | 'bet-up' | 'bet-down' from the deck or the lever
   *   onLanded(seat, spin)  a machine's reels have all stopped on `spin`
   *   safeArea() -> {top, bottom, left, right}
   *   onFrame(scene)
   *   sound
   */
  constructor(stage, opts = {}) {
    this.stage = stage;
    this.opts = opts;
    this.sound = opts.sound;
    this.coarse = matchMedia('(pointer: coarse)').matches;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.size = { w: 1, h: 1 };
    this.seat = null;
    this.v = new THREE.Vector3();
    this.ndc = new THREE.Vector2();
    this.hoverKey = null;
    this.pending = new Map(); // seat -> spin being shown on that machine
    this.lastTick = 0;

    const canvas = document.createElement('canvas');
    canvas.className = 'gl';
    canvas.setAttribute('aria-label', 'Slot machines');
    stage.prepend(canvas);
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.coarse ? 1.75 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 40);
    this.fitCam = new THREE.PerspectiveCamera(36, 1, 0.05, 40);
    this.raycaster = new THREE.Raycaster();
    this.kit = new CasinoKit(this.aniso);
    this.glowTex = new THREE.CanvasTexture(glowCanvas(128));

    this.build();
    this.bindInput();
    this.cam = { cur: null, from: null, to: null, t0: 0, dur: 0 };
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(stage);
    this.resize();
    this.last = performance.now();
    renderer.setAnimationLoop((t) => this.frame(t));
  }

  // ------------------------------------------------------------------ world

  build() {
    const { scene, renderer, kit } = this;
    scene.background = new THREE.Color(0x0a0706);
    scene.fog = new THREE.Fog(0x0a0706, 4, 11);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.35;
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0xfff0dc, 0x1c0f08, 0.5));
    const key = new THREE.SpotLight(0xffe3bd, 9, 0, 0.75, 0.7, 0);
    key.position.set(0, 2.9, 2.2);
    key.target.position.set(0, 0.9, 0);
    key.castShadow = true;
    const sm = this.coarse ? 1024 : 2048;
    key.shadow.mapSize.set(sm, sm);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 6;
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.01;
    scene.add(key, key.target);
    const rim = new THREE.DirectionalLight(0x9db8ff, 0.5);
    rim.position.set(-2, 2.4, -1.5);
    scene.add(rim);

    const carpet = kit.tex(carpetCanvas(512), { repeat: [30, 30] });
    const floor = new THREE.Mesh(flat(new THREE.PlaneGeometry(24, 24)), new THREE.MeshStandardMaterial({ map: carpet, color: 0x8a8a8a, roughness: 1 }));
    floor.receiveShadow = true;
    scene.add(floor);
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(16, 4.2), new THREE.MeshStandardMaterial({ map: kit.tex(wallCanvas(), { repeat: [8, 1] }), roughness: 0.85, color: 0x9a9a9a }));
    wall.position.set(0, 2.1, -0.75);
    wall.receiveShadow = true;
    scene.add(wall);
    // the bank's colour spilling on the wall and carpet
    const spill = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 2.6),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x3a1640, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    spill.position.set(0, 1.4, -0.74);
    scene.add(spill);
    const pool = new THREE.Mesh(
      flat(new THREE.PlaneGeometry(4.4, 2.6)),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x3a1c40, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    pool.position.set(0, 0.002, 0.5);
    scene.add(pool);
    for (const x of [-2.2, 2.2]) {
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(1.6, 2.4),
        new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x7a4a1c, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      glow.position.set(x, 1.9, -0.73);
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.16, 20, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd9a0, side: THREE.DoubleSide }));
      shade.position.set(x, 2.0, -0.62);
      scene.add(glow, shade);
    }

    this.bank = new SlotBank(kit, { detail: true });
    scene.add(this.bank.group);
    // something to show before anyone has played: each machine resting on a different stop
    this.bank.machines.forEach((m, i) => m.snap(Array.from({ length: REELS }, (_, r) => (i * 7 + r * 5 + 3) % 32)));

    // hit targets: the deck buttons and the lever's ball, on your machine only
    this.hits = [];

    // coins for a big win
    const coinGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.003, 18);
    this.coins = new THREE.InstancedMesh(coinGeo, new THREE.MeshStandardMaterial({ color: 0xffcf5a, metalness: 1, roughness: 0.25, emissive: 0x3a2400 }), COINS);
    this.coins.frustumCulled = false;
    this.coins.visible = false;
    this.coinState = Array.from({ length: COINS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), t: 0, live: false }));
    scene.add(this.coins);
    this.coinsLeft = 0;
  }

  // ------------------------------------------------------------------ your machine

  /** Sit at machine `seat` (0-3), or just look at the bank with null. */
  setSeat(seat) {
    if (seat === this.seat) return;
    this.seat = seat;
    this.hits = [];
    const m = this.mine;
    if (m) {
      for (const b of m.buttons) this.hits.push(b);
      this.hits.push(m.leverBall);
    }
    this.setHover(null);
    this.retarget(true);
  }

  get mine() {
    return this.seat === null || this.seat === undefined ? null : this.bank.machines[this.seat];
  }

  get mySpinning() {
    return !!this.mine?.spinning;
  }

  /** You pressed Spin: the lever comes down and the reels go. */
  spinMine() {
    const m = this.mine;
    if (!m) return;
    const t = performance.now() / 1000;
    m.pullLever(t);
    m.start(t + 0.12);
    this.pending.delete(this.seat);
    this.sound?.lever(this.panOf(this.seat));
    setTimeout(() => this.sound?.reelStart(this.panOf(this.seat)), 120);
  }

  /** The server's answer: where the reels stop. */
  landMine(spin) {
    const m = this.mine;
    if (!m) return;
    m.spinId = spin.id;
    this.pending.set(this.seat, spin);
    const t = performance.now() / 1000;
    const from = Math.max(t + 0.05, m.reels[0].t0 + SPIN.minRun);
    m.plan(spin.stops, from, gridOf(spin.stops));
  }

  /** The request failed: put the reels back where they were. */
  abortMine(stops) {
    const m = this.mine;
    if (!m) return;
    if (stops) m.snap(stops);
    else m.reels.forEach((r) => r.snap(Math.round(r.s) + r.off - 1));
  }

  hurryMine() {
    this.mine?.hurry(performance.now() / 1000);
  }

  // ------------------------------------------------------------------ everyone's machines

  /**
   * Bring the other machines up to date: a spin made in the last moments plays out, an older one
   * is just shown where it stopped. Your own machine is left alone unless it is idle and the room
   * has a spin it has not shown (after a reload, say).
   */
  sync(machines, clockOffset = 0) {
    const now = Date.now() + clockOffset;
    for (const rec of machines) {
      const m = this.bank.machines[rec.seat];
      if (!m) continue;
      const spin = rec.spin;
      if (!spin) continue;
      if (spin.id === m.spinId) continue;
      if (rec.seat === this.seat && (m.spinning || this.pending.has(rec.seat))) continue;
      m.spinId = spin.id;
      const age = (now - spin.at) / 1000;
      if (rec.seat !== this.seat && age < 1.6 && !this.reduced.matches) {
        const t = performance.now() / 1000;
        m.start(t);
        m.pullLever(t);
        this.pending.set(rec.seat, spin);
        m.plan(spin.stops, t + Math.max(0.2, SPIN.minRun - age), gridOf(spin.stops));
      } else {
        m.snap(spin.stops);
        if (rec.seat !== this.seat) m.clearWins();
      }
    }
  }

  // ------------------------------------------------------------------ coins

  /** A shower of coins out of a machine's window: `k` 0..1 how many. */
  coinShower(seat, k = 1) {
    if (this.reduced.matches) return;
    const x0 = this.bank.machineX(seat);
    const n = Math.round(COINS * clamp(k, 0.2, 1));
    let made = 0;
    const t = performance.now() / 1000;
    for (const c of this.coinState) {
      if (made >= n) break;
      if (c.live) continue;
      c.live = true;
      c.t = t + made * 0.018;
      c.p.set(x0 + (Math.random() - 0.5) * 0.4, SLOT.WIN_Y + (Math.random() - 0.5) * 0.15, SLOT.FRONT + 0.03);
      c.v.set((Math.random() - 0.5) * 1.4, 1.2 + Math.random() * 1.6, 0.8 + Math.random() * 1.1);
      c.r.set(Math.random() * 6, Math.random() * 6, 0);
      c.w.set((Math.random() - 0.5) * 24, (Math.random() - 0.5) * 24, 0);
      made++;
    }
    this.coins.visible = true;
  }

  updateCoins(t, dt) {
    if (!this.coins.visible) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    let any = false;
    this.coinState.forEach((c, i) => {
      if (!c.live || t < c.t) {
        this.coins.setMatrixAt(i, hidden);
        any ||= c.live;
        return;
      }
      c.v.y -= 9.8 * dt;
      c.p.addScaledVector(c.v, dt);
      c.r.x += c.w.x * dt;
      c.r.y += c.w.y * dt;
      if (c.p.y < 0.006) {
        c.p.y = 0.006;
        c.v.y *= -0.3;
        c.v.x *= 0.6;
        c.v.z *= 0.6;
        c.w.multiplyScalar(0.5);
        if (Math.abs(c.v.y) < 0.2) c.live = false;
      }
      q.setFromEuler(c.r);
      m.compose(c.p, q, one);
      this.coins.setMatrixAt(i, c.live ? m : hidden);
      any = true;
    });
    this.coins.instanceMatrix.needsUpdate = true;
    if (!any) this.coins.visible = false;
  }

  // ------------------------------------------------------------------ camera

  get portrait() {
    return this.size.w / this.size.h < 0.85;
  }

  resize() {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    this.visible = w > 0 && h > 0;
    if (!this.visible) return;
    if (w === this.size.w && h === this.size.h && this.cam.to) return;
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    const fov = this.portrait ? 46 : 34;
    for (const c of [this.camera, this.fitCam]) {
      c.fov = fov;
      c.aspect = w / h;
      c.updateProjectionMatrix();
    }
    this.retarget();
  }

  region() {
    const { w, h } = this.size;
    const s = this.opts.safeArea?.() ?? { top: 0, bottom: 0, left: 0, right: 0 };
    return { x: s.left, y: s.top, w: Math.max(80, w - s.left - s.right), h: Math.max(80, h - s.top - s.bottom) };
  }

  /** Square on to your machine, from about where you would sit, with the whole of it in the picture. */
  computeShot() {
    const seat = this.seat ?? 1.5;
    const x = this.bank.machineX(seat);
    const pts = [];
    const add = (px, py, pz) => pts.push(new THREE.Vector3(x + px, py, pz));
    const half = SLOT.W / 2;
    add(-half, 1.62, SLOT.FRONT - 0.2); // the top of the arch
    add(half, 1.62, SLOT.FRONT - 0.2);
    add(-half, 0.8, 0.44); // the front of the deck
    add(half + 0.09, 0.8, 0.44);
    add(half + 0.09, 1.38, 0.05); // the lever
    if (this.seat === null || this.seat === undefined) {
      add(-SLOT.PITCH * 1.6, 1.0, 0.2);
      add(SLOT.PITCH * 1.6, 1.0, 0.2);
    }
    const az = this.seat === null || this.seat === undefined ? 0 : clamp(-(seat - 1.5) * 0.07, -0.12, 0.12);
    return this.fit({ tx: x, ty: 1.2, tz: SLOT.FRONT, az, el: (this.portrait ? 4 : 7) * DEG }, pts, this.region());
  }

  place(cam, p, d = p.dist) {
    const ce = Math.cos(p.el);
    cam.position.set(p.tx + d * Math.sin(p.az) * ce, p.ty + d * Math.sin(p.el), p.tz + d * Math.cos(p.az) * ce);
    cam.lookAt(p.tx, p.ty, p.tz);
    cam.updateMatrixWorld();
  }

  fit(base, pts, region) {
    const cam = this.fitCam;
    cam.clearViewOffset();
    const { w, h } = this.size;
    const v = this.v;
    const bounds = () => {
      const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const p of pts) {
        v.copy(p).project(cam);
        if (v.z > 1 || v.z < -1) return null;
        const x = ((v.x + 1) / 2) * w;
        const y = ((1 - v.y) / 2) * h;
        b.x0 = Math.min(b.x0, x);
        b.x1 = Math.max(b.x1, x);
        b.y0 = Math.min(b.y0, y);
        b.y1 = Math.max(b.y1, y);
      }
      return b;
    };
    let lo = 0.3;
    let hi = 20;
    for (let i = 0; i < 28; i++) {
      const d = (lo + hi) / 2;
      this.place(cam, base, d);
      const b = bounds();
      if (b && b.x1 - b.x0 <= region.w * 0.96 && b.y1 - b.y0 <= region.h * 0.96) hi = d;
      else lo = d;
    }
    this.place(cam, base, hi);
    const b = bounds() ?? { x0: 0, x1: w, y0: 0, y1: h };
    return { ...base, dist: hi, ox: (b.x0 + b.x1) / 2 - (region.x + region.w / 2), oy: (b.y0 + b.y1) / 2 - (region.y + region.h / 2) };
  }

  retarget(ease = false) {
    if (!this.visible) return;
    const c = this.cam;
    c.to = this.computeShot();
    if (!c.cur || !ease || this.reduced.matches) {
      c.cur = { ...c.to };
      c.from = null;
      this.applyCamera(c.cur);
    } else {
      c.from = { ...c.cur };
      c.t0 = performance.now();
      c.dur = 700;
    }
  }

  applyCamera(p) {
    this.place(this.camera, p);
    const { w, h } = this.size;
    this.camera.setViewOffset(w, h, p.ox, p.oy, w, h);
    this.camera.updateMatrixWorld();
    // stools close to the camera loom over the bottom of the picture (yours is right under it)
    this.bank.stools.forEach((s, i) => {
      this.v.set(s.position.x, 0.72, s.position.z).project(this.camera);
      s.visible = i !== this.seat && this.v.y > -0.55;
    });
  }

  updateCamera(now) {
    const c = this.cam;
    if (!c.from || !c.to) return;
    const k = clamp((now - c.t0) / c.dur, 0, 1);
    const e = easeInOut(k);
    const cur = {};
    for (const key of ['tx', 'ty', 'tz', 'el', 'az', 'dist', 'ox', 'oy']) cur[key] = lerp(c.from[key], c.to[key], e);
    c.cur = cur;
    this.applyCamera(cur);
    if (k >= 1) c.from = null;
  }

  // ------------------------------------------------------------------ input

  bindInput() {
    const el = this.canvas;
    el.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && this.setHover(this.pick(e)));
    el.addEventListener('pointerleave', () => this.setHover(null));
    el.addEventListener('pointerdown', (e) => (this.down = { x: e.clientX, y: e.clientY }));
    el.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) return;
      const key = this.pick(e);
      if (key) this.opts.onPress?.(key);
    });
  }

  pick(e) {
    if (!this.hits.length) return null;
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.raycaster.intersectObjects(this.hits, false)[0]?.object.userData.key ?? null;
  }

  setHover(key) {
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.canvas.style.cursor = key ? 'pointer' : '';
  }

  // ------------------------------------------------------------------ where things are on screen

  screenOf(p, out = { x: 0, y: 0, z: 0 }) {
    this.v.copy(p).project(this.camera);
    out.x = (this.v.x * 0.5 + 0.5) * this.size.w;
    out.y = (-this.v.y * 0.5 + 0.5) * this.size.h;
    out.z = this.v.z;
    return out;
  }

  /** On the front of a machine's deck, for the tag of whoever is playing it. */
  tagPoint(seat) {
    return new THREE.Vector3(this.bank.machineX(seat), 0.86, 0.44);
  }

  /** The middle of a machine's reels (for "+amount"). */
  windowPoint(seat) {
    return new THREE.Vector3(this.bank.machineX(seat), SLOT.WIN_Y, SLOT.FRONT + 0.01);
  }

  /** The reel window's corners on screen, for laying HTML over it. */
  windowRect(seat) {
    const x = this.bank.machineX(seat);
    const a = this.screenOf(new THREE.Vector3(x - SLOT.WIN_W / 2, SLOT.WIN_Y + SLOT.WIN_H / 2, SLOT.FRONT));
    const b = this.screenOf(new THREE.Vector3(x + SLOT.WIN_W / 2, SLOT.WIN_Y - SLOT.WIN_H / 2, SLOT.FRONT));
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }

  panOf(seat) {
    if (seat === null || seat === undefined) return 0;
    this.v.copy(this.windowPoint(seat)).project(this.camera);
    return clamp(this.v.x * 0.7, -0.8, 0.8);
  }

  // ------------------------------------------------------------------ frame

  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.visible) return;
    this.updateCamera(now);
    const t = now / 1000;
    this.bank.update(t, dt, {
      tick: (m, i) => {
        // one tick per symbol from the last reel still turning on your machine
        if (m.seat !== this.seat) return;
        const last = m.reels.findLastIndex((r) => r.mode !== 'idle');
        if (i !== last || now - this.lastTick < 45) return;
        this.lastTick = now;
        this.sound?.reelTick(this.panOf(m.seat), Math.min(1, Math.abs(m.reels[i].v) / SPIN.speed));
      },
      stop: (m, i) => {
        const spin = this.pending.get(m.seat);
        const mine = m.seat === this.seat;
        if (mine) this.sound?.reelStop(i, this.panOf(m.seat));
        if (spin && mine) {
          const grid = gridOf(spin.stops);
          if (grid[i].includes(SCATTER)) {
            const n = grid.slice(0, i + 1).filter((col) => col.includes(SCATTER)).length;
            this.sound?.star(n, this.panOf(m.seat));
          }
        }
        if (spin && !m.spinning) {
          this.pending.delete(m.seat);
          this.opts.onLanded?.(m.seat, spin);
        }
      },
      tease: (m) => {
        if (m.seat === this.seat) this.sound?.anticipation(SPIN.tease + 0.3, this.panOf(m.seat));
      },
    });
    // the button under the pointer lights up
    const mine = this.mine;
    if (mine) {
      for (const b of mine.buttons) {
        const hot = this.hoverKey === b.userData.key;
        const pulse = b.userData.key === 'spin' && !mine.spinning ? 0.85 + 0.25 * Math.sin(t * 4) : 1;
        b.material.color.copy(b.material.userData.base).multiplyScalar((hot ? 1.5 : 1) * pulse);
      }
    }
    this.updateCoins(t, dt);
    this.renderer.render(this.scene, this.camera);
    this.opts.onFrame?.(this);
    this.adapt(now, dt);
  }

  adapt(now, dt) {
    const a = (this.perf ??= { t0: now, n: 0, sum: 0 });
    if (now - a.t0 < 2500) return;
    a.n++;
    a.sum += dt;
    if (a.n < 90) return;
    const avg = a.sum / a.n;
    a.n = 0;
    a.sum = 0;
    const pr = this.renderer.getPixelRatio();
    if (avg > 0.03 && pr > 1) {
      this.renderer.setPixelRatio(Math.max(1, pr - 0.25));
      this.renderer.setSize(this.size.w, this.size.h, false);
    }
  }
}

export { MACHINES };
