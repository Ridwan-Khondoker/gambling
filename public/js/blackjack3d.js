// The blackjack table in 3D (three.js), seen from your seat. The dealer slides
// each card out of the shoe: players' cards land face up in front of their
// betting circles, the dealer's upcard face up and the hole card face down
// until the dealer plays. Everyone's chips sit in their circles; split hands
// sit side by side, insurance on the line, and busted bets go straight to the
// rack. Your circle lights up when pointed at during betting: a click bets,
// a right-click or long press takes the last chip back.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChipKit } from './chips3d.js';
import { makeCanvas, carpetCanvas, glowCanvas } from './textures.js';
import { blackjackFelt, wallCanvas } from './casino-textures.js';
import {
  CasinoKit, TABLE_H, flat, BJ, BJ_BOX, BJ_SEAT_ANGLES, BJ_DEALER_Z, CARD_W, CARD_H,
  bjPoints, bjBand, bjSeat, bjCardSpot, bjChipSpot, bjInsuranceSpot, bjDealerSpot,
} from './casino-kit.js';
import { cardName, handValue } from './blackjack-rules.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - (1 - t) ** 3;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const lerpAngle = (a, b, t) => a + ((((b - a + Math.PI) % TAU) + TAU) % TAU - Math.PI) * t;

const SEATS = 7;
const SHOE = { x: 0.64, z: 0.02, yaw: -0.55 };
const DISCARD = { x: -0.64, z: 0.02, yaw: 0.55 };
const RACK = { x: 0, z: -0.07 };
const P_SCALE = 1.35; // players' cards, larger than life so they read from across the table
const D_SCALE = 1.4; // the dealer's, larger still: everyone plays against them
const STOOL_R = BJ.R + 0.5;
const STOOL_TOP = 0.72; // height of a stool's seat above the floor
const _v = new THREE.Vector3();

/** A soft gold ring glow, `r` metres across the middle of its line. */
function ringCanvas(px = 160, line = 6) {
  const c = makeCanvas(px);
  const g = c.getContext('2d');
  g.shadowColor = 'rgba(255, 205, 110, 1)';
  g.shadowBlur = px * 0.1;
  g.strokeStyle = 'rgba(255, 240, 200, 1)';
  g.lineWidth = line;
  g.beginPath();
  g.arc(px / 2, px / 2, px * 0.34, 0, TAU);
  g.stroke();
  return c;
}

export class Blackjack3D {
  /**
   * @param {HTMLElement} stage
   * @param {object} opts
   *   onPlace(), onRemove(), onHover(key|null)
   *   safeArea() -> {top, bottom, left, right} px the shot keeps clear of
   *   onFrame(scene) after each render, to move the HTML over the table
   *   sound: the sound kit
   */
  constructor(stage, opts = {}) {
    this.stage = stage;
    this.opts = opts;
    this.sound = opts.sound;
    this.coarse = matchMedia('(pointer: coarse)').matches;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.size = { w: 1, h: 1 };
    this.seat = null;
    this.focus = false; // true: the camera is in close on the cards
    this.focusKey = '';
    this.locked = true;
    this.hoverKey = null;
    this.cards = new Map(); // key -> card on the felt
    this.hands = []; // [{ id, seat, k, n, keys }] in play order, as last synced
    this.dealerKeys = [];
    this.stacks = new Map(); // id -> chips on the felt
    this.turn = null; // { seat, k, n } of the hand whose turn it is
    this.tweens = [];
    this.shown = null; // { round, phase } last synced
    this.clockOffset = 0;
    this.lastChipSound = 0;
    this.v = new THREE.Vector3();
    this.ndc = new THREE.Vector2();
    this.labelYaw = Math.PI / 2;

    const canvas = document.createElement('canvas');
    canvas.className = 'gl';
    canvas.setAttribute('aria-label', 'Blackjack table');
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
    this.chipKit = new ChipKit(this.aniso);
    this.glowTex = new THREE.CanvasTexture(glowCanvas(128));

    this.build();
    this.bindInput();
    this.cam = { cur: null, from: null, to: null, t0: 0, dur: 0 };
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(stage);
    this.resize();
    document.fonts?.ready.then(() => this.refreshText());
    this.last = performance.now();
    renderer.setAnimationLoop((t) => this.frame(t));
  }

  // ------------------------------------------------------------------ world

  build() {
    const { scene, renderer, kit } = this;
    scene.background = new THREE.Color(0x0a0706);
    scene.fog = new THREE.Fog(0x0a0706, 4.5, 12);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.3;
    pmrem.dispose();

    this.hemi = new THREE.HemisphereLight(0xfff0dc, 0x1c0f08, 0.42);
    scene.add(this.hemi);
    const key = new THREE.SpotLight(0xffe3bd, 7.2, 0, 0.8, 0.75, 0);
    key.position.set(0, 2.5, 0.75);
    key.target.position.set(0, 0, 0.35);
    key.castShadow = true;
    const sm = this.coarse ? 1024 : 2048;
    key.shadow.mapSize.set(sm, sm);
    key.shadow.camera.near = 1.2;
    key.shadow.camera.far = 5;
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.01;
    key.shadow.radius = 3;
    scene.add(key, key.target);
    const rim = new THREE.DirectionalLight(0x9db8ff, 0.6);
    rim.position.set(-1.2, 2.4, -3.2);
    scene.add(rim);

    // carpet, and a dark wall behind the dealer with sconces glowing on it
    const carpet = kit.tex(carpetCanvas(512), { repeat: [30, 30] });
    const floor = new THREE.Mesh(flat(new THREE.PlaneGeometry(24, 24)), new THREE.MeshStandardMaterial({ map: carpet, color: 0x8a8a8a, roughness: 1 }));
    floor.position.y = -TABLE_H;
    floor.receiveShadow = true;
    scene.add(floor);
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(16, 4.2), new THREE.MeshStandardMaterial({ map: kit.tex(wallCanvas(), { repeat: [8, 1] }), roughness: 0.85, color: 0x9a9a9a }));
    wall.position.set(0, -TABLE_H + 2.1, -3.1);
    scene.add(wall);
    for (const x of [-2.6, 2.6]) {
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(1.8, 2.6),
        new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x7a4a1c, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      glow.position.set(x, 1.1, -3.08);
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.16, 20, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd9a0, side: THREE.DoubleSide }));
      shade.position.set(x, 1.2, -2.97);
      scene.add(glow, shade);
    }

    // the table
    const table = new THREE.Group();
    scene.add(table);
    this.table = table;
    const maxTex = renderer.capabilities.maxTextureSize;
    const fw = Math.min(this.coarse ? 2048 : 4096, maxTex);
    this.felt = makeCanvas(fw, Math.round((fw * (BJ_BOX.z1 - BJ_BOX.z0)) / (BJ_BOX.x1 - BJ_BOX.x0)));
    blackjackFelt(this.felt, { R: BJ.R, box: BJ_BOX, seats: BJ_SEAT_ANGLES });
    this.feltMat = kit.feltMaterial(this.felt, 0x4a86b0);
    kit.railTable(table, { outline: bjPoints, box: BJ_BOX, feltMat: this.feltMat, band: (o1, o2) => bjBand(BJ.R + o1, BJ.R + o2, BJ.D) });
    kit.rack(table, RACK.x, RACK.z);
    kit.shoe(table, SHOE.x, SHOE.z, SHOE.yaw);
    this.discard = kit.discardHolder(P_SCALE);
    this.discard.group.position.set(DISCARD.x, 0, DISCARD.z);
    this.discard.group.rotation.y = DISCARD.yaw;
    table.add(this.discard.group);
    this.shoeMouth = new THREE.Vector3(0, 0.03, 0.2).applyAxisAngle(new THREE.Vector3(0, 1, 0), SHOE.yaw).add(new THREE.Vector3(SHOE.x, 0, SHOE.z));

    this.stools = [];
    for (let s = 0; s < SEATS; s++) {
      const a = bjSeat(s);
      const st = kit.stool();
      st.position.set(a.ux * STOOL_R, -TABLE_H, a.uz * STOOL_R);
      st.rotation.y = Math.atan2(-a.ux, -a.uz);
      table.add(st);
      this.stools.push(st);
    }

    const pool = new THREE.Mesh(
      flat(new THREE.PlaneGeometry(6, 4.6)),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x6a3a18, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    pool.position.set(0, -TABLE_H + 0.002, 0.5);
    scene.add(pool);

    // glows: your betting circle, and the hand whose turn it is
    const glowMat = (canvas) =>
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const ring = ringCanvas();
    this.seatRing = new THREE.Mesh(flat(new THREE.PlaneGeometry(0.26, 0.26)), glowMat(ring));
    this.seatRing.visible = false;
    this.seatRing.renderOrder = 4;
    this.hoverRing = new THREE.Mesh(flat(new THREE.PlaneGeometry(0.24, 0.24)), glowMat(ringCanvas(160, 12)));
    this.hoverRing.visible = false;
    this.hoverRing.renderOrder = 4;
    this.turnRing = new THREE.Mesh(flat(new THREE.PlaneGeometry(0.2, 0.2)), glowMat(ringCanvas(160, 10)));
    this.turnRing.visible = false;
    this.turnRing.renderOrder = 4;
    this.turnPos = new THREE.Vector3();
    table.add(this.seatRing, this.hoverRing, this.turnRing);

    this.cardRoot = new THREE.Group();
    this.chipRoot = new THREE.Group();
    table.add(this.cardRoot, this.chipRoot);
    this.hits = new THREE.Group();
    table.add(this.hits);
  }

  refreshText() {
    blackjackFelt(this.felt, { R: BJ.R, box: BJ_BOX, seats: BJ_SEAT_ANGLES });
    this.feltMat.map.needsUpdate = true;
    this.kit.refreshCards();
    this.chipKit.refreshText();
  }

  // ------------------------------------------------------------------ your seat

  /** Sit at `seat` (0–6, first base first), or watch with null: the camera moves behind it and its circle takes bets. */
  setSeat(seat) {
    if (seat === this.seat) return;
    this.seat = seat;
    this.hits.clear();
    this.setHover(null);
    const has = seat !== null && seat !== undefined && seat >= 0 && seat < SEATS;
    if (has) {
      const at = bjChipSpot(seat);
      const m = new THREE.Mesh(flat(new THREE.CircleGeometry(0.11, 32)), new THREE.MeshBasicMaterial({ visible: false }));
      m.position.set(at.x, 0.002, at.z);
      m.userData.key = 'bet';
      this.hits.add(m);
      this.seatRing.position.set(at.x, 0.0016, at.z);
      this.hoverRing.position.set(at.x, 0.0017, at.z);
    }
    this.seatRing.visible = has;
    this.retarget(true);
    for (const st of this.stacks.values()) this.turnLabels(st);
  }

  setLocked(locked) {
    this.locked = locked;
    if (locked) this.setHover(null);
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
    const fov = this.portrait ? 50 : 36;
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

  /** Close in on the cards while a round is played (true), or back out to the betting view. */
  setFocus(on) {
    if (on === this.focus) return;
    this.focus = on;
    this.focusKey = this.focusHands().key;
    this.retarget(true, on ? 1100 : 1000);
  }

  /** The hands the close-up frames: yours; with none of your own, the one whose turn it is, else every hand in play. */
  focusHands() {
    const all = this.hands ?? [];
    let list = all.filter((h) => h.mine);
    if (!list.length && this.turn) list = all.filter((h) => h.seat === this.turn.seat);
    if (!list.length) list = all;
    return { list, key: list.map((h) => `${h.seat}:${h.k}/${h.n}`).join(',') };
  }

  /** In close on the dealer's cards and the hands that matter to you, with room for the cards still to come. */
  cardShot(region, az) {
    const pts = [];
    const add = (x, z, y = 0) => pts.push(new THREE.Vector3(x, y, z));
    const near = (x, z, r, y = 0) => {
      add(x - r, z, y);
      add(x + r, z, y);
      add(x, z - r, y);
      add(x, z + r, y);
    };
    // the dealer's row (room for four cards at least) and the total above it
    const n = Math.max(4, this.dealerKeys.length);
    const hw = (CARD_W / 2) * D_SCALE + 0.01;
    const hd = (CARD_H / 2) * D_SCALE + 0.01;
    for (const j of [0, n - 1]) {
      const sp = bjDealerSpot(j, n, D_SCALE);
      add(sp.x - hw, sp.z - hd);
      add(sp.x + hw, sp.z + hd);
    }
    const dp = this.dealerPoint();
    add(dp.x, dp.z - 0.025, dp.y);
    // each hand: its cards (room for five), its total, and its chips
    const r = Math.hypot(CARD_W, CARD_H) * 0.5 * P_SCALE;
    for (const h of this.focusHands().list) {
      for (const j of [0, 4]) {
        const sp = bjCardSpot(h.seat, h.k, h.n, j, P_SCALE);
        near(sp.x, sp.z, r);
      }
      const t = this.handPoint(h.seat, h.k, h.n, 5);
      add(t.x, t.z, t.y);
      const at = bjChipSpot(h.seat, h.k, h.n);
      near(at.x, at.z, 0.05, 0.02);
    }
    let cx = 0;
    let cz = 0;
    for (const p of pts) {
      cx += p.x / pts.length;
      cz += p.z / pts.length;
    }
    const k = this.portrait ? 0.96 : 0.9;
    const box = { x: region.x + (region.w * (1 - k)) / 2, y: region.y, w: region.w * k, h: region.h };
    return this.fit({ tx: cx, ty: 0, tz: cz, az, el: (this.portrait ? 68 : 60) * DEG }, pts, box);
  }

  /**
   * From behind your seat, turned partway toward it, looking over the table at the dealer. On a wide
   * screen the whole arc of circles is in the picture; on a tall one, your seat and its neighbours.
   */
  computeShot() {
    const region = this.region();
    const seat = this.seat ?? 3;
    const a = bjSeat(seat);
    const az = clamp((Math.PI / 2 - a.th) * 0.5, -0.45, 0.45);
    this.viewAz = az;
    if (this.focus && this.hands.length) return this.cardShot(region, az);
    const pts = [];
    const add = (x, z, y = 0) => pts.push(new THREE.Vector3(x, y, z));
    const near = this.portrait ? 1 : 3;
    // on a phone, the rail in front of you too
    if (this.portrait) add(a.ux * (BJ.R + 0.05), a.uz * (BJ.R + 0.05));
    for (let s = Math.max(0, seat - near); s <= Math.min(SEATS - 1, seat + near); s++) {
      const b = bjSeat(s);
      const at = (d, side = 0) => add(b.ux * d + b.rx * side, b.uz * d + b.rz * side);
      at(BJ.CIRCLE + 0.1);
      at(BJ.CIRCLE, 0.1);
      at(BJ.CIRCLE, -0.1);
      at(0.45, 0.06);
    }
    // the dealer's cards, the total above them, and the chip rack behind (clear of the clock and the call)
    add(-0.17, BJ_DEALER_Z + 0.06);
    add(0.17, BJ_DEALER_Z + 0.06);
    add(0, BJ_DEALER_Z - 0.13, 0.04);
    add(-0.4, RACK.z - 0.09, 0.04);
    add(0.4, RACK.z - 0.09, 0.04);
    const tx = a.ux * 0.38;
    const tz = a.uz * 0.38;
    return this.fit({ tx, ty: 0, tz, az, el: (this.portrait ? 60 : 53) * DEG }, pts, region);
  }

  place(cam, p, d = p.dist) {
    const ce = Math.cos(p.el);
    cam.position.set(p.tx + d * Math.sin(p.az) * ce, p.ty + d * Math.sin(p.el), p.tz + d * Math.cos(p.az) * ce);
    cam.lookAt(p.tx, p.ty, p.tz);
    cam.updateMatrixWorld();
  }

  /** Closest camera distance at which `pts` fit in `region`, plus the lens shift that centres them there. */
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

  /** Recompute the shot for the current screen; `ease` glides there. */
  retarget(ease = false, dur = 700) {
    if (!this.visible) return;
    const c = this.cam;
    c.to = this.computeShot();
    this.labelYaw = this.viewAz + Math.PI / 2;
    if (!c.cur || !ease || this.reduced.matches) {
      c.cur = { ...c.to };
      c.from = null;
      this.applyCamera(c.cur);
    } else {
      c.from = { ...c.cur };
      c.t0 = performance.now();
      c.dur = dur;
    }
  }

  applyCamera(p) {
    this.place(this.camera, p);
    const { w, h } = this.size;
    this.camera.setViewOffset(w, h, p.ox, p.oy, w, h);
    // stools in the lower part of the picture are close to the camera and loom over the table; at the edge they are cut off
    this.camera.updateMatrixWorld();
    for (const s of this.stools) {
      s.getWorldPosition(_v);
      _v.y += STOOL_TOP;
      _v.project(this.camera);
      s.visible = _v.y > -0.35 && Math.abs(_v.x) < 0.92;
    }
  }

  updateCamera(now) {
    const c = this.cam;
    if (!c.from || !c.to) return;
    const k = clamp((now - c.t0) / c.dur, 0, 1);
    const e = easeInOut(k);
    const cur = {};
    for (const key of ['tx', 'ty', 'tz', 'el', 'dist', 'ox', 'oy']) cur[key] = lerp(c.from[key], c.to[key], e);
    cur.az = lerpAngle(c.from.az, c.to.az, e);
    c.cur = cur;
    this.applyCamera(cur);
    if (k >= 1) c.from = null;
  }

  // ------------------------------------------------------------------ input

  bindInput() {
    const el = this.canvas;
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      this.ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), button: e.button, moved: false };
      if (e.pointerType !== 'mouse') {
        const key = this.pick(e);
        this.setHover(key);
        clearTimeout(this.pressTimer);
        if (key) {
          this.pressTimer = setTimeout(() => {
            if (this.ptr && !this.ptr.moved) {
              this.ptr.long = true;
              if (!this.locked) this.opts.onRemove?.(key);
            }
          }, 480);
        }
      }
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.ptr;
      if (p && p.id === e.pointerId && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 9) p.moved = true;
      if (e.pointerType === 'mouse') this.setHover(this.pick(e));
    });
    el.addEventListener('pointerup', (e) => {
      const p = this.ptr;
      this.ptr = null;
      clearTimeout(this.pressTimer);
      if (!p || p.moved || p.long) return;
      const key = this.pick(e);
      if (e.pointerType !== 'mouse') setTimeout(() => this.ptr || this.setHover(null), 600);
      if (!key || this.locked) return;
      if (p.button === 2) this.opts.onRemove?.(key);
      else if (p.button === 0) this.opts.onPlace?.(key);
    });
    el.addEventListener('pointercancel', () => {
      this.ptr = null;
      clearTimeout(this.pressTimer);
    });
    el.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && this.setHover(null));
  }

  pick(e) {
    if (!this.hits.children.length) return null;
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.raycaster.intersectObjects(this.hits.children, false)[0]?.object.userData.key ?? null;
  }

  setHover(key) {
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.canvas.style.cursor = key && !this.locked ? 'pointer' : '';
    this.opts.onHover?.(key);
  }

  // ------------------------------------------------------------------ the round

  /**
   * Bring the felt up to date with the room.
   * @param {object} v
   *   round, phase, bets [{ seat, amount, mine }] (betting), hands (server's, each with `mine`),
   *   dealer (server's), turn { seat, handId } | null, clockOffset
   * @param {boolean} animate  false to lay everything out at once (first look, coming back to the table)
   */
  sync(v, animate = true) {
    this.clockOffset = v.clockOffset ?? 0;
    const prev = this.shown;
    this.shown = { round: v.round, phase: v.phase };
    const anim = animate && !!prev && !this.reduced.matches;

    // Coming (back) to the table: whatever was left from an earlier visit goes, and the round is laid out as it stands.
    if (!prev) {
      this.clearCards(false);
      this.collectStacks(false);
    }
    // A new round: the cards go to the discard holder and the players take their chips back.
    if (v.phase === 'betting' && prev && (prev.round !== v.round || prev.phase !== 'betting')) {
      this.clearCards(anim);
      this.collectStacks(anim);
    }
    const of = new Map();
    for (const h of v.hands) of.set(h.seat, (of.get(h.seat) ?? 0) + 1);
    this.syncCards(v, of, anim);
    if (v.discards !== undefined) this.discard.set(v.discards, anim);

    // the chips: bets while betting; then each hand's stake, and insurance while it is still live
    const want = [];
    const lost = new Set();
    if (v.phase === 'betting') {
      for (const b of v.bets) want.push({ id: `b${b.seat}:0`, seat: b.seat, k: 0, n: 1, amount: b.amount, mine: b.mine });
    } else {
      for (const h of v.hands) {
        const n = of.get(h.seat);
        const id = `b${h.seat}:${h.index}`;
        if (h.status === 'bust' || h.returned === 0) lost.add(id);
        else want.push({ id, seat: h.seat, k: h.index, n, amount: h.bet, mine: h.mine, returned: h.returned });
        if (!h.insurance) continue;
        const iid = `i${h.seat}`;
        const live = v.phase === 'dealing' || v.phase === 'insurance' || v.dealer?.blackjack === true;
        if (live) want.push({ id: iid, seat: h.seat, ins: true, amount: h.insurance, mine: h.mine, returned: h.returned === null ? null : v.dealer?.blackjack ? h.insurance * 3 : 0 });
        else lost.add(iid);
      }
    }
    this.setStacks(want, lost, anim);
    if (v.phase === 'payout') this.payStacks(anim && prev?.round === v.round && prev.phase === 'results');

    const th = v.turn && this.hands.find((h) => h.id === v.turn.handId);
    this.turn = th ? { seat: th.seat, k: th.k, n: th.n } : null;
    if (this.turn) {
      const at = bjChipSpot(th.seat, th.k, th.n);
      this.turnPos.set(at.x, 0.0018, at.z);
    }
    // in close: follow a split, or (with no hand of your own) whoever's turn it is
    if (this.focus) {
      const key = this.focusHands().key;
      if (key !== this.focusKey) {
        this.focusKey = key;
        this.retarget(true, 800);
      }
    }
  }

  // ---------------------------------------------------------------- cards

  syncCards(v, of, anim) {
    const dealt = v.hands.length || v.dealer;
    if (!dealt) return;
    if (v.round !== this.cardRound) {
      this.clearCards(anim);
      this.cardRound = v.round;
    }
    const now = Date.now() + this.clockOffset;
    const seen = new Set();
    const lead = (x) => (anim && now - x.dealtAt <= 1200 ? Math.max(0, (x.dealtAt - now) / 1000) : null);
    this.hands = v.hands.map((h) => {
      const n = of.get(h.seat);
      const keys = h.cards.map((x, j) => {
        const key = `p${h.seat}:${cardName(x.card)}@${x.dealtAt}`;
        seen.add(key);
        const spot = bjCardSpot(h.seat, h.index, n, j, P_SCALE);
        const to = new THREE.Vector3(spot.x, 0.0016 + j * 0.0006, spot.z);
        const c = this.cards.get(key);
        if (!c) this.cards.set(key, this.dealCard(key, x.card, to, spot.yaw, P_SCALE, lead(x), true));
        else if (!c.rest.equals(to)) this.moveCard(c, to, spot.yaw, anim);
        return key;
      });
      return { id: h.id, seat: h.seat, k: h.index, n, keys, status: h.status, result: h.result, mine: h.mine };
    });
    const dc = v.dealer?.cards ?? [];
    this.dealerKeys = dc.map((x, j) => {
      const key = `d${j}`;
      seen.add(key);
      const spot = bjDealerSpot(j, dc.length, D_SCALE);
      const to = new THREE.Vector3(spot.x, 0.0016 + j * 0.0006, spot.z);
      let c = this.cards.get(key);
      const up = !!x.card && x.turnedAt === x.dealtAt;
      if (!c) {
        c = this.dealCard(key, up ? x.card : null, to, 0, D_SCALE, lead(x), up);
        this.cards.set(key, c);
      } else if (!c.rest.equals(to)) this.moveCard(c, to, 0, anim);
      if (x.card && !c.card) {
        // the hole card is turned
        const late = !anim || now - (x.turnedAt ?? 0) > 1200;
        const wait = Math.max(0, (c.ready - performance.now()) / 1000);
        this.turnCard(c, x.card, late ? null : wait);
      }
      return key;
    });
    for (const [key, c] of this.cards) {
      if (seen.has(key)) continue;
      this.cards.delete(key);
      this.cardRoot.remove(c.group);
    }
  }

  /** A card out of the shoe to `to`: face up as it lands for `faceUp`, else face down. `delay` null = put it there now. */
  dealCard(key, card, to, yaw, scale, delay, faceUp) {
    const group = new THREE.Group();
    group.scale.setScalar(scale);
    const face = this.kit.card(card ? cardName(card) : 'back');
    face.position.y = 0.0003;
    const back = this.kit.card('back');
    back.rotation.z = Math.PI;
    back.position.y = -0.0003;
    group.add(face, back);
    this.cardRoot.add(group);
    const c = { key, card: faceUp ? card : null, group, face, back, rest: to.clone(), yaw, faceUp: false, ready: performance.now(), motion: null };
    if (delay === null) {
      group.position.copy(to);
      group.rotation.y = yaw;
      group.rotation.z = faceUp ? 0 : Math.PI;
      c.faceUp = faceUp;
      return c;
    }
    const from = this.shoeMouth;
    const dur = 0.5;
    group.visible = false;
    group.rotation.z = Math.PI;
    c.ready = performance.now() + (delay + dur) * 1000;
    let started = false;
    c.motion = this.tween(dur, delay, (k) => {
      if (!started) {
        started = true;
        group.visible = true;
        this.sound?.cardSlide(this.panOf(c.rest));
      }
      const e = easeOut(k);
      group.position.lerpVectors(from, c.rest, e);
      group.position.y += Math.sin(Math.PI * k) * (faceUp ? 0.03 : 0.012);
      group.rotation.y = lerpAngle(SHOE.yaw, c.yaw, e);
      if (faceUp) group.rotation.z = Math.PI * (1 - easeInOut(clamp((k - 0.2) / 0.7, 0, 1)));
    }, () => {
      c.motion = null;
      group.position.copy(c.rest);
      c.faceUp = faceUp;
    });
    return c;
  }

  /** Slide a card on the felt to a new place (a split, or the dealer's row making room). */
  moveCard(c, to, yaw, anim) {
    c.rest.copy(to);
    c.yaw = yaw;
    if (c.motion) return; // still on its way out of the shoe: it lands at the new place
    if (!anim) {
      c.group.position.copy(to);
      c.group.rotation.y = yaw;
      return;
    }
    const from = c.group.position.clone();
    const ry = c.group.rotation.y;
    c.motion = this.tween(0.35, 0, (k) => {
      const e = easeInOut(k);
      c.group.position.lerpVectors(from, c.rest, e);
      c.group.position.y += Math.sin(Math.PI * k) * 0.01;
      c.group.rotation.y = lerpAngle(ry, c.yaw, e);
    }, () => {
      c.motion = null;
      c.group.position.copy(c.rest);
    });
  }

  /** Turn the dealer's hole card face up. */
  turnCard(c, card, delay) {
    c.card = card;
    c.face.material = this.kit.cardMat(cardName(card));
    if (delay === null) {
      c.group.rotation.z = 0;
      c.faceUp = true;
      return;
    }
    let started = false;
    this.tween(0.45, delay, (k) => {
      if (!started) {
        started = true;
        this.sound?.cardFlip(this.panOf(c.rest));
      }
      const e = easeInOut(k);
      c.group.rotation.z = Math.PI * (1 - e);
      c.group.position.y = c.rest.y + Math.sin(Math.PI * k) * 0.04;
    }, () => {
      c.faceUp = true;
      c.group.position.y = c.rest.y;
    });
  }

  clearCards(anim) {
    this.hands = [];
    this.dealerKeys = [];
    this.turn = null;
    this.cardRound = null;
    if (!this.cards.size) return;
    const list = [...this.cards.values()];
    this.cards.clear();
    if (!anim) {
      for (const c of list) this.cardRoot.remove(c.group);
      return;
    }
    const landY = this.discard.topY() + 0.004;
    list.forEach((c, n) => {
      c.motion && (c.motion.dead = true);
      const from = c.group.position.clone();
      const to = new THREE.Vector3(DISCARD.x, landY + n * 0.0003, DISCARD.z);
      const ry = c.group.rotation.y;
      const rz = c.group.rotation.z;
      this.tween(0.5, n * 0.04, (k) => {
        const e = easeInOut(k);
        c.group.position.lerpVectors(from, to, e);
        c.group.position.y += Math.sin(Math.PI * k) * 0.03;
        c.group.rotation.y = lerpAngle(ry, DISCARD.yaw, e);
        c.group.rotation.z = lerp(rz, Math.PI, e);
      }, () => this.cardRoot.remove(c.group));
    });
    this.discard.landing = performance.now() + (0.5 + list.length * 0.04) * 1000;
    this.sound?.cardSlide(this.panOf(new THREE.Vector3(DISCARD.x, 0, DISCARD.z)));
  }

  /** Totals of what is showing, once the cards have landed: each hand's, and the dealer's. */
  showing() {
    const value = (keys) => {
      const cards = [];
      for (const k of keys) {
        const c = this.cards.get(k);
        if (c?.faceUp && c.card) cards.push(c.card);
      }
      return cards.length ? { ...handValue(cards), count: cards.length } : null;
    };
    return {
      hands: this.hands.map((h) => ({ ...h, shown: value(h.keys) })),
      dealer: value(this.dealerKeys),
    };
  }

  // ---------------------------------------------------------------- chips

  stackPos(s) {
    const at = s.ins ? bjInsuranceSpot(s.seat) : bjChipSpot(s.seat, s.k, s.n);
    return new THREE.Vector3(at.x, 0, at.z);
  }

  turnLabels(st) {
    for (const g of [st.group, st.pay?.group]) {
      const top = g?.children[g.children.length - 1];
      if (top) top.rotation.y = this.labelYaw + (top.userData.jit ?? 0);
    }
  }

  fillStack(group, amount, seed) {
    group.clear();
    const chips = this.chipKit.fill(group, amount, { yaw: this.labelYaw, seed });
    const top = chips[chips.length - 1];
    if (top) top.userData.jit = top.rotation.y - this.labelYaw;
    return chips;
  }

  chipSound(soft, pos) {
    const now = performance.now();
    if (now - this.lastChipSound < 45) return;
    this.lastChipSound = now;
    this.sound?.chip(soft, this.panOf(pos));
  }

  /**
   * Make the chips on the felt match `list`: new stacks drop in, changed ones are re-stacked or slide
   * over (a split), and gone ones are swept to the rack (`lost`) or lifted off (taken back).
   */
  setStacks(list, lost, anim) {
    const want = new Map(list.map((s) => [s.id, s]));
    let swept = false;
    for (const [id, st] of this.stacks) {
      if (want.has(id)) continue;
      this.stacks.delete(id);
      if (lost.has(id)) {
        this.sweepStack(st, anim);
        swept = anim || swept;
      } else this.liftStack(st, anim);
    }
    if (swept) setTimeout(() => this.sound?.sweep(0), 350);
    for (const s of want.values()) {
      if (lost.has(s.id) || s.seat < 0 || s.seat >= SEATS) continue;
      const pos = this.stackPos(s);
      let st = this.stacks.get(s.id);
      let before = 0;
      if (!st) {
        const group = new THREE.Group();
        group.position.copy(pos);
        this.chipRoot.add(group);
        st = { id: s.id, seat: s.seat, k: s.k ?? 0, n: s.n ?? 1, ins: !!s.ins, amount: 0, group, mine: s.mine, seed: s.seat * 7 + (s.k ?? 0) * 3 + (s.ins ? 5 : 1) };
        this.stacks.set(s.id, st);
      } else {
        before = st.group.children.length;
        if (!st.group.position.equals(pos)) this.slide(st.group, pos, anim);
      }
      st.k = s.k ?? 0;
      st.n = s.n ?? 1;
      st.returned = s.returned;
      if (st.amount === s.amount) continue;
      const grew = s.amount > st.amount;
      st.amount = s.amount;
      const chips = this.fillStack(st.group, s.amount, st.seed + s.amount);
      if (anim && grew) this.dropChips(st, chips, Math.min(before, chips.length - 1), s.mine);
    }
  }

  slide(group, to, anim) {
    if (!anim) {
      group.position.copy(to);
      return;
    }
    const from = group.position.clone();
    this.tween(0.35, 0, (k) => group.position.lerpVectors(from, to, easeInOut(k)));
  }

  dropChips(st, chips, from, mine) {
    for (let i = from; i < chips.length; i++) {
      const c = chips[i];
      const y1 = c.position.y;
      const y0 = y1 + 0.07 + (i - from) * 0.012;
      c.visible = false;
      this.tween(0.17, (i - from) * 0.05, (k) => {
        c.visible = true;
        c.position.y = y0 + (y1 - y0) * k * k;
      }, () => {
        c.position.y = y1;
        if (i - from < 4) this.chipSound(!mine, st.group.position);
      });
    }
  }

  /** Chips taken back off the felt before the deal. */
  liftStack(st, anim) {
    const g = st.group;
    if (!anim) {
      this.chipRoot.remove(g);
      return;
    }
    const y0 = g.position.y;
    this.tween(0.22, 0, (k) => {
      g.position.y = y0 + k * 0.05;
      g.scale.setScalar(1 - k * 0.6);
    }, () => this.chipRoot.remove(g));
  }

  /** A lost bet goes to the dealer's rack. */
  sweepStack(st, anim) {
    if (!anim) {
      this.chipRoot.remove(st.group);
      return;
    }
    const from = st.group.position.clone();
    const to = new THREE.Vector3(RACK.x + (Math.random() - 0.5) * 0.4, 0.03, RACK.z + 0.03);
    this.tween(0.6, 0.35 + Math.random() * 0.1, (k) => {
      const e = easeInOut(k);
      st.group.position.lerpVectors(from, to, e);
      st.group.scale.setScalar(1 - 0.5 * e);
    }, () => this.chipRoot.remove(st.group));
  }

  /** Winners are paid: the winnings slide out of the rack and land beside each winning stake. */
  payStacks(anim) {
    let n = 0;
    for (const st of this.stacks.values()) {
      const win = (st.returned ?? 0) - st.amount;
      if (win <= 0 || st.pay) continue;
      const a = bjSeat(st.seat);
      const group = new THREE.Group();
      // beside a lone stake; above it, toward the dealer, once the seat's hands are split
      const to = st.group.position.clone();
      if (st.n > 1 || st.ins) to.add(new THREE.Vector3(-a.ux * 0.09, 0, -a.uz * 0.09));
      else to.add(new THREE.Vector3(a.rx * 0.092, 0, a.rz * 0.092));
      group.position.copy(to);
      this.fillStack(group, win, st.seed + 99);
      this.chipRoot.add(group);
      st.pay = { group, amount: win };
      if (!anim) continue;
      const from = new THREE.Vector3(RACK.x + (st.seat - 3) * 0.08, 0.03, RACK.z + 0.04);
      group.visible = false;
      this.tween(0.6, n * 0.12, (k) => {
        group.visible = true;
        const e = easeOut(k);
        group.position.lerpVectors(from, to, e);
        group.position.y += Math.sin(Math.PI * k) * 0.03;
      }, () => {
        group.position.copy(to);
        this.chipSound(!st.mine, to);
      });
      n++;
    }
  }

  /** A new round: everyone picks up what is left in front of them. */
  collectStacks(anim) {
    const list = [...this.stacks.values()];
    this.stacks.clear();
    for (const st of list) {
      const a = bjSeat(st.seat);
      for (const g of [st.group, st.pay?.group]) {
        if (!g) continue;
        if (!anim) {
          this.chipRoot.remove(g);
          continue;
        }
        const from = g.position.clone();
        const to = from.clone().add(new THREE.Vector3(a.ux * 0.32, 0.02, a.uz * 0.32));
        this.tween(0.45, 0.1, (k) => {
          const e = easeInOut(k);
          g.position.lerpVectors(from, to, e);
          g.scale.setScalar(1 - 0.7 * e);
        }, () => this.chipRoot.remove(g));
      }
    }
  }

  // ---------------------------------------------------------------- where things are on screen

  /** Screen position (CSS px in the stage) of a point in the table's space. */
  screenOf(p, out = { x: 0, y: 0, z: 0 }) {
    this.v.copy(p).project(this.camera);
    out.x = (this.v.x * 0.5 + 0.5) * this.size.w;
    out.y = (-this.v.y * 0.5 + 0.5) * this.size.h;
    out.z = this.v.z;
    return out;
  }

  /** Just beyond the top card of hand k (of n) in a seat with `count` cards: where its total shows. */
  handPoint(seat, k, n, count) {
    const a = bjSeat(seat);
    const top = bjCardSpot(seat, k, n, Math.max(0, count - 1), P_SCALE);
    const d = 0.068 * P_SCALE;
    return new THREE.Vector3(top.x - a.ux * d, 0.01, top.z - a.uz * d);
  }

  /** Above the dealer's cards, toward the rack. */
  dealerPoint() {
    return new THREE.Vector3(0, 0.01, BJ_DEALER_Z - 0.075 * D_SCALE - 0.02);
  }

  /** Where a hand's chips are (for the floating "+amount"). */
  stakePoint(seat, k, n) {
    const at = bjChipSpot(seat, k, n);
    return new THREE.Vector3(at.x, 0.04, at.z);
  }

  /** Where a seat's insurance chips are. */
  insurancePoint(seat) {
    const at = bjInsuranceSpot(seat);
    return new THREE.Vector3(at.x, 0.04, at.z);
  }

  /** On the rail in front of a seat, for the tag of the player sitting there. */
  seatPoint(seat) {
    const a = bjSeat(seat);
    return new THREE.Vector3(a.ux * (BJ.R + 0.04), 0.06, a.uz * (BJ.R + 0.04));
  }

  panOf(pos) {
    this.v.copy(pos).project(this.camera);
    return clamp(this.v.x * 0.7, -0.8, 0.8);
  }

  tween(dur, delay, fn, done) {
    const tw = { t0: performance.now() + delay * 1000, dur: dur * 1000, fn, done, dead: false };
    this.tweens.push(tw);
    return tw;
  }

  // ------------------------------------------------------------------ frame

  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.visible) return;
    this.updateCamera(now);

    if (this.tweens.length) {
      const list = this.tweens;
      this.tweens = [];
      for (const tw of list) {
        if (tw.dead) continue;
        const k = (now - tw.t0) / tw.dur;
        if (k < 0) {
          this.tweens.push(tw);
          continue;
        }
        tw.fn(Math.min(1, k));
        if (k >= 1) tw.done?.();
        else this.tweens.push(tw);
      }
    }

    const t = now / 1000;
    const pulse = 0.5 + 0.5 * Math.sin(t * 5);
    if (this.seatRing.visible) this.seatRing.material.opacity = 0.32 + 0.14 * Math.sin(t * 2);
    const hover = this.hoverKey === 'bet' && !this.locked && this.seat !== null;
    this.hoverRing.visible = hover;
    if (hover) this.hoverRing.material.opacity = 0.6 + 0.3 * pulse;
    this.turnRing.visible = !!this.turn;
    if (this.turn) {
      this.turnRing.position.copy(this.turnPos);
      this.turnRing.material.opacity = 0.55 + 0.4 * pulse;
      const s = 1 + 0.06 * pulse;
      this.turnRing.scale.set(s, 1, s);
    }

    this.renderer.render(this.scene, this.camera);
    this.opts.onFrame?.(this);
    this.adapt(now, dt);
  }

  /** Weak GPU? Step the resolution down until it keeps up. */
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
