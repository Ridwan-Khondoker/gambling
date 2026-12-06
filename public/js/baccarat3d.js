// The baccarat table in 3D (three.js), seen from your seat. The dealer's shoe
// deals each coup face down into the Banker and Player boxes and turns the
// cards as the server reveals them; everyone's chips sit in their places.
// Your place's three boxes (Player, Banker, Tie) light up when pointed at:
// a click bets, a right-click or long press takes the last chip back.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChipKit } from './chips3d.js';
import { makeCanvas, carpetCanvas, glowCanvas } from './textures.js';
import { baccaratFelt, wallCanvas } from './casino-textures.js';
import { CasinoKit, TABLE_H, flat, rrPoints, BAC, BAC_BOX, bacPlaces, bacSpot, placeYaw, bacCardSpot, CARD_W, CARD_H } from './casino-kit.js';
import { cardName } from './baccarat-rules.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - (1 - t) ** 3;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const lerpAngle = (a, b, t) => a + ((((b - a + Math.PI) % TAU) + TAU) % TAU - Math.PI) * t;

const SHOE = { x: 0.62, z: -0.42, yaw: -0.35 };
const DISCARD = { x: -0.66, z: -0.4, yaw: 0.35 };
const RACK = { x: 0, z: -BAC.RR + 0.105 };
const KEYS = ['player', 'banker', 'tie'];
// box sizes on the felt (along the rail, toward the middle), as casino-textures draws them
const BOX = { player: [0.21, 0.085], banker: [0.21, 0.085], tie: [0.13, 0.06] };
const DEALER_BOX = [0.38, 0.19];
const DEALER_X = { banker: -0.24, player: 0.24 };
const DEALER_Z = -0.33;
const _v = new THREE.Vector3();
const STOOL_TOP = 0.72; // height of a stool's seat above the floor
const CARD_SCALE = 1.3; // a touch larger than life, so the pips read from the seats

/** A soft gold outline glow for a rounded box `w` x `h` metres. */
function boxGlowCanvas(w, h, ppm = 900) {
  const pad = 26;
  const c = makeCanvas(Math.round(w * ppm) + pad * 2, Math.round(h * ppm) + pad * 2);
  const g = c.getContext('2d');
  g.shadowColor = 'rgba(255, 205, 110, 1)';
  g.shadowBlur = 20;
  g.lineWidth = 6;
  g.strokeStyle = 'rgba(255, 240, 200, 1)';
  g.fillStyle = 'rgba(255, 210, 120, .2)';
  g.beginPath();
  g.roundRect(pad, pad, c.width - pad * 2, c.height - pad * 2, Math.min(c.height - pad * 2, 0.02 * ppm));
  g.fill();
  g.stroke();
  return { canvas: c, w: w + (pad * 2) / ppm, h: h + (pad * 2) / ppm };
}

export class Baccarat3D {
  /**
   * @param {HTMLElement} stage
   * @param {object} opts
   *   onPlace(key), onRemove(key), onHover(key|null)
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
    this.focus = false; // true: the camera is in close on the dealer's cards
    this.locked = true;
    this.hoverKey = null;
    this.cards = new Map(); // 'player0' ... -> card
    this.stacks = new Map(); // 'seat:key' -> stack
    this.tweens = [];
    this.shown = null; // { round, phase } last synced
    this.winner = null;
    this.clockOffset = 0;
    this.lastChipSound = 0;
    this.v = new THREE.Vector3();
    this.ndc = new THREE.Vector2();
    this.places = bacPlaces();
    this.labelYaw = Math.PI / 2;

    const canvas = document.createElement('canvas');
    canvas.className = 'gl';
    canvas.setAttribute('aria-label', 'Baccarat table');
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
    const key = new THREE.SpotLight(0xffe3bd, 7.2, 0, 0.78, 0.75, 0);
    key.position.set(0, 2.5, 0.3);
    key.target.position.set(0, 0, -0.05);
    key.castShadow = true;
    const sm = this.coarse ? 1024 : 2048;
    key.shadow.mapSize.set(sm, sm);
    key.shadow.camera.near = 1.2;
    key.shadow.camera.far = 5;
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.01;
    key.shadow.radius = 3;
    scene.add(key, key.target);
    this.key = key;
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
    wall.position.set(0, -TABLE_H + 2.1, -3.3);
    scene.add(wall);
    for (const x of [-2.6, 2.6]) {
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(1.8, 2.6),
        new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x7a4a1c, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      glow.position.set(x, 1.1, -3.28);
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.16, 20, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd9a0, side: THREE.DoubleSide }));
      shade.position.set(x, 1.2, -3.17);
      scene.add(glow, shade);
    }

    // the table
    const table = new THREE.Group();
    scene.add(table);
    this.table = table;
    const maxTex = renderer.capabilities.maxTextureSize;
    const fw = Math.min(this.coarse ? 2048 : 4096, maxTex);
    this.felt = makeCanvas(fw, Math.round((fw * (BAC_BOX.z1 - BAC_BOX.z0)) / (BAC_BOX.x1 - BAC_BOX.x0)));
    baccaratFelt(this.felt, { a: BAC.A, r: BAC.RR, places: this.places });
    this.feltMat = kit.feltMaterial(this.felt, 0xb05060);
    kit.railTable(table, { outline: (o) => rrPoints(BAC_BOX, o, 20), box: BAC_BOX, feltMat: this.feltMat });
    kit.rack(table, RACK.x, RACK.z);
    kit.shoe(table, SHOE.x, SHOE.z, SHOE.yaw);
    // the discard holder, where finished coups go
    this.discard = kit.discardHolder(CARD_SCALE);
    this.discard.group.position.set(DISCARD.x, 0, DISCARD.z);
    this.discard.group.rotation.y = DISCARD.yaw;
    table.add(this.discard.group);
    this.shoeMouth = new THREE.Vector3(0, 0.03, 0.2).applyAxisAngle(new THREE.Vector3(0, 1, 0), SHOE.yaw).add(new THREE.Vector3(SHOE.x, 0, SHOE.z));

    this.stools = [];
    for (const p of this.places) {
      const s = kit.stool();
      const x = p.x + p.nx * 0.64;
      const z = p.z + p.nz * 0.64;
      s.position.set(x, -TABLE_H, z);
      s.rotation.y = Math.atan2(p.x - x, p.z - z);
      table.add(s);
      this.stools.push(s);
    }

    const pool = new THREE.Mesh(
      flat(new THREE.PlaneGeometry(6, 4.6)),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x6a3a18, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    pool.position.set(0, -TABLE_H + 0.002, 0.1);
    scene.add(pool);

    // glows: each place's three boxes, the seat number of your place, and the dealer's two card boxes
    const glowMat = (canvas) =>
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const glows = {};
    for (const k of KEYS) glows[k] = boxGlowCanvas(...BOX[k]);
    this.boxGlows = this.places.map((place) => {
      const out = {};
      for (const k of KEYS) {
        const at = bacSpot(place, k);
        const m = new THREE.Mesh(flat(new THREE.PlaneGeometry(glows[k].w, glows[k].h)), glowMat(glows[k].canvas));
        m.position.set(at.x, 0.0015, at.z);
        m.rotation.y = placeYaw(place);
        m.visible = false;
        m.renderOrder = 4;
        table.add(m);
        out[k] = m;
      }
      return out;
    });
    const dg = boxGlowCanvas(...DEALER_BOX);
    this.dealerGlows = {};
    for (const side of ['player', 'banker']) {
      const m = new THREE.Mesh(flat(new THREE.PlaneGeometry(dg.w, dg.h)), glowMat(dg.canvas));
      m.position.set(DEALER_X[side], 0.0012, DEALER_Z);
      m.visible = false;
      m.renderOrder = 4;
      table.add(m);
      this.dealerGlows[side] = m;
    }
    const ring = makeCanvas(128);
    {
      const g = ring.getContext('2d');
      g.shadowColor = 'rgba(255, 205, 110, 1)';
      g.shadowBlur = 14;
      g.strokeStyle = 'rgba(255, 240, 200, 1)';
      g.lineWidth = 6;
      g.beginPath();
      g.arc(64, 64, 40, 0, TAU);
      g.stroke();
    }
    this.seatRing = new THREE.Mesh(flat(new THREE.PlaneGeometry(0.1, 0.1)), glowMat(ring));
    this.seatRing.visible = false;
    table.add(this.seatRing);

    this.cardRoot = new THREE.Group();
    this.chipRoot = new THREE.Group();
    table.add(this.cardRoot, this.chipRoot);
    this.hits = new THREE.Group();
    table.add(this.hits);
  }

  refreshText() {
    baccaratFelt(this.felt, { a: BAC.A, r: BAC.RR, places: this.places });
    this.feltMat.map.needsUpdate = true;
    this.kit.refreshCards();
    this.chipKit.refreshText();
  }

  // ------------------------------------------------------------------ your seat

  /** Sit at `seat` (0–6), or watch with null: the camera moves behind it and its boxes take bets. */
  setSeat(seat) {
    if (seat === this.seat) return;
    this.seat = seat;
    this.hits.clear();
    this.setHover(null);
    const place = this.places[seat];
    if (place) {
      for (const k of KEYS) {
        const [w] = BOX[k];
        // generous targets: the whole width of the box and the gaps around it
        const m = new THREE.Mesh(flat(new THREE.PlaneGeometry(w + 0.04, k === 'tie' ? 0.08 : 0.1)), new THREE.MeshBasicMaterial({ visible: false }));
        const at = bacSpot(place, k);
        m.position.set(at.x, 0.002, at.z);
        m.rotation.y = placeYaw(place);
        m.userData.key = k;
        this.hits.add(m);
      }
      const at = { x: place.x + place.nx * 0.095, z: place.z + place.nz * 0.095 };
      this.seatRing.position.set(at.x, 0.0016, at.z);
    }
    this.seatRing.visible = !!place;
    this.retarget(true);
    // chips face whoever is looking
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

  /** Close in on the cards while they are dealt and called (true), or back out to the betting view. */
  setFocus(on) {
    if (on === this.focus) return;
    this.focus = on;
    this.retarget(true, on ? 1100 : 1000);
  }

  /** From the players' side behind your seat, looking over your place to the dealer's card boxes. */
  computeShot() {
    const region = this.region();
    const place = this.places[this.seat ?? 3];
    const az = clamp(place.x * 0.3, -0.4, 0.4);
    this.viewAz = az;
    if (this.focus) return this.cardShot(region, az);
    const pts = [];
    const add = (x, z, y = 0) => pts.push(new THREE.Vector3(x, y, z));
    for (const k of KEYS) {
      const at = bacSpot(place, k);
      const [w] = BOX[k];
      const tx = place.nz;
      const tz = -place.nx;
      add(at.x + (tx * w) / 2, at.z + (tz * w) / 2);
      add(at.x - (tx * w) / 2, at.z - (tz * w) / 2);
    }
    // the near edge of your place, and the rail behind it
    add(place.x + place.nx * 0.2, place.z + place.nz * 0.2);
    for (const side of ['banker', 'player']) {
      for (const dx of [-DEALER_BOX[0] / 2 - 0.03, DEALER_BOX[0] / 2 + 0.03]) {
        add(DEALER_X[side] + dx, DEALER_Z - DEALER_BOX[1] / 2);
        add(DEALER_X[side] + dx, DEALER_Z + DEALER_BOX[1] / 2);
      }
    }
    // room for the hand totals above the card boxes
    add(0, DEALER_Z - 0.22, 0.04);
    const tx = lerp(place.x, 0, 0.6);
    const tz = lerp(place.z, DEALER_Z, 0.45);
    return this.fit({ tx, ty: 0, tz, az, el: (this.portrait ? 60 : 47) * DEG }, pts, region);
  }

  /** In close on both hands, third cards and the totals under them, from your side of the table. */
  cardShot(region, az) {
    const pts = [];
    const add = (x, z, y = 0) => pts.push(new THREE.Vector3(x, y, z));
    for (const side of ['banker', 'player']) {
      for (let i = 0; i < 3; i++) {
        const sp = bacCardSpot(side, i, CARD_SCALE);
        const hw = ((i < 2 ? CARD_W : CARD_H) / 2) * CARD_SCALE + 0.01;
        const hd = ((i < 2 ? CARD_H : CARD_W) / 2) * CARD_SCALE + 0.01;
        add(sp.x - hw, sp.z - hd);
        add(sp.x + hw, sp.z - hd);
        add(sp.x - hw, sp.z + hd);
        add(sp.x + hw, sp.z + hd);
      }
      const t = this.totalPoint(side);
      add(t.x, t.z + 0.035, t.y);
    }
    // not quite edge to edge: a little of the felt round the cards
    const k = this.portrait ? 0.96 : 0.92;
    const r = { x: region.x + (region.w * (1 - k)) / 2, y: region.y, w: region.w * k, h: region.h };
    return this.fit({ tx: 0, ty: 0, tz: DEALER_Z + 0.04, az: az * 0.6, el: (this.portrait ? 70 : 63) * DEG }, pts, r);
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
    // stools whose seats would sit at the very bottom of the picture only clutter the foreground
    this.camera.updateMatrixWorld();
    for (const s of this.stools) {
      s.getWorldPosition(_v);
      _v.y += STOOL_TOP;
      s.visible = _v.project(this.camera).y > -0.8;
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

  // ------------------------------------------------------------------ the coup

  /**
   * Bring the felt up to date with the room.
   * @param {object} v
   *   round, phase ('betting'|'dealing'|'results'|'payout'), hand (server's, cards face down until turned),
   *   stacks [{ seat, key, amount, returned?, mine }], winner, clockOffset
   * @param {boolean} animate  false to lay everything out at once (first look, coming back to the table)
   */
  sync(v, animate = true) {
    this.clockOffset = v.clockOffset ?? 0;
    const prev = this.shown;
    this.shown = { round: v.round, phase: v.phase };
    const anim = animate && !!prev && !this.reduced.matches;
    const settled = v.phase === 'results' || v.phase === 'payout';

    // Coming (back) to the table: whatever was left from an earlier visit goes, and the coup is laid out as it stands.
    if (!prev) {
      this.clearCards(false);
      this.collectStacks(false);
    }
    // A new coup: the cards go to the discard holder and the players take their chips back.
    if (v.phase === 'betting' && prev && (prev.round !== v.round || prev.phase !== 'betting')) {
      this.clearCards(anim);
      this.collectStacks(anim);
      this.setWinner(null);
    }
    this.syncCards(v.hand, anim);
    if (v.discards !== undefined) this.discard.set(v.discards, anim);
    if (!settled) {
      this.setStacks(v.stacks, anim);
      this.setWinner(null);
      return;
    }
    const sameCoup = prev && prev.round === v.round;
    if (!sameCoup || (prev.phase !== 'results' && prev.phase !== 'payout')) {
      this.setStacks(v.stacks, false);
      this.resolveStacks(v.stacks, anim);
      this.setWinner(v.winner);
    }
    if (v.phase === 'payout' && !(sameCoup && prev.phase === 'payout')) this.payStacks(v.stacks, anim && sameCoup);
  }

  // ---------------------------------------------------------------- cards

  syncCards(hand, anim) {
    if (!hand) return;
    if (hand.round !== this.cardRound) {
      this.clearCards(anim);
      this.cardRound = hand.round;
    }
    const now = Date.now() + this.clockOffset;
    for (const side of ['player', 'banker']) {
      hand[side].forEach((slot, i) => {
        if (!slot) return;
        const id = side + i;
        let c = this.cards.get(id);
        if (!c) {
          const order = i < 2 ? i * 2 + (side === 'banker' ? 1 : 0) : 0;
          const late = now - slot.dealtAt > 1200;
          c = this.dealCard(side, i, anim && !late ? order * 0.3 : null);
          this.cards.set(id, c);
        }
        if (slot.card && !c.code) {
          c.code = cardName(slot.card);
          c.face.material = this.kit.cardMat(c.code);
          const late = now - (slot.turnedAt ?? 0) > 1200;
          const wait = Math.max(0, (c.ready - performance.now()) / 1000);
          this.turnCard(c, anim && !late ? wait + (i === 1 ? 0.3 : 0) : null);
        }
      });
    }
  }

  /** A card out of the shoe to its place in a dealer box, face down. `delay` null = put it there now. */
  dealCard(side, i, delay) {
    const spot = bacCardSpot(side, i, CARD_SCALE);
    const group = new THREE.Group();
    group.scale.setScalar(CARD_SCALE);
    const face = this.kit.card('back');
    face.position.y = 0.0003;
    const back = this.kit.card('back');
    back.rotation.z = Math.PI;
    back.position.y = -0.0003;
    group.add(face, back);
    group.rotation.z = Math.PI;
    this.cardRoot.add(group);
    const to = new THREE.Vector3(spot.x, 0.0016 + i * 0.0005, spot.z);
    const c = { side, i, code: null, group, face, back, spot, rest: to, ready: performance.now() };
    if (delay === null) {
      group.position.copy(to);
      group.rotation.y = spot.yaw;
      return c;
    }
    const from = this.shoeMouth;
    const dur = 0.45;
    group.visible = false;
    c.ready = performance.now() + (delay + dur) * 1000;
    let started = false;
    this.tween(dur, delay, (k) => {
      if (!started) {
        started = true;
        group.visible = true;
        this.sound?.cardSlide(this.panOf(to));
      }
      const e = easeOut(k);
      group.position.lerpVectors(from, to, e);
      group.position.y += Math.sin(Math.PI * k) * 0.012;
      group.rotation.y = lerpAngle(SHOE.yaw, spot.yaw, e);
    });
    return c;
  }

  /** Turn a card face up. */
  turnCard(c, delay) {
    if (delay === null) {
      c.group.rotation.z = 0;
      c.group.position.copy(c.rest);
      c.group.rotation.y = c.spot.yaw;
      c.faceUp = true;
      return;
    }
    let started = false;
    this.tween(0.42, delay, (k) => {
      if (!started) {
        started = true;
        this.sound?.cardFlip(this.panOf(c.rest));
      }
      const e = easeInOut(k);
      c.group.rotation.z = Math.PI * (1 - e);
      c.group.position.y = c.rest.y + Math.sin(Math.PI * k) * 0.035;
    }, () => {
      c.faceUp = true;
      c.group.position.y = c.rest.y;
    });
  }

  clearCards(anim) {
    if (!this.cards.size) return;
    const list = [...this.cards.values()];
    this.cards.clear();
    this.cardRound = null;
    if (!anim) {
      for (const c of list) this.cardRoot.remove(c.group);
      return;
    }
    const landY = this.discard.topY() + 0.004;
    list.forEach((c, n) => {
      const from = c.group.position.clone();
      const to = new THREE.Vector3(DISCARD.x, landY + n * 0.0003, DISCARD.z);
      const ry = c.group.rotation.y;
      this.tween(0.5, n * 0.06, (k) => {
        const e = easeInOut(k);
        c.group.position.lerpVectors(from, to, e);
        c.group.position.y += Math.sin(Math.PI * k) * 0.03;
        c.group.rotation.y = lerpAngle(ry, DISCARD.yaw, e);
        c.group.rotation.z = Math.PI * e;
      }, () => this.cardRoot.remove(c.group));
    });
    this.discard.landing = performance.now() + (0.5 + list.length * 0.06) * 1000;
    this.sound?.cardSlide(this.panOf(new THREE.Vector3(DISCARD.x, 0, DISCARD.z)));
  }

  /** The totals of the cards showing (after their turn has finished). */
  totals() {
    const out = { player: null, banker: null, cards: { player: 0, banker: 0 } };
    for (const c of this.cards.values()) {
      if (!c.faceUp || !c.code) continue;
      out.cards[c.side] += 1;
      const r = c.code.slice(0, -1);
      const v = r === 'A' ? 1 : ['10', 'J', 'Q', 'K'].includes(r) ? 0 : Number(r);
      out[c.side] = ((out[c.side] ?? 0) + v) % 10;
    }
    return out;
  }

  // ---------------------------------------------------------------- chips

  stackPos(seat, key) {
    const place = this.places[seat];
    const at = bacSpot(place, key);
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

  /** Make the chips on the felt match `list`: new stacks drop in, changed ones are re-stacked, gone ones lift off. */
  setStacks(list, anim) {
    const want = new Map();
    for (const s of list) if (this.places[s.seat]) want.set(`${s.seat}:${s.key}`, s);
    for (const [id, st] of this.stacks) {
      if (want.has(id)) continue;
      this.stacks.delete(id);
      this.liftStack(st, anim);
    }
    for (const [id, s] of want) {
      let st = this.stacks.get(id);
      if (!st) {
        const group = new THREE.Group();
        group.position.copy(this.stackPos(s.seat, s.key));
        this.chipRoot.add(group);
        st = { id, seat: s.seat, key: s.key, amount: 0, group, mine: s.mine, seed: s.seat * 7 + KEYS.indexOf(s.key) * 3 + 1 };
        this.stacks.set(id, st);
      }
      if (st.amount === s.amount) continue;
      const before = st.group.children.length;
      const grew = s.amount > st.amount;
      st.amount = s.amount;
      const chips = this.fillStack(st.group, s.amount, st.seed + s.amount);
      if (anim && grew) this.dropChips(st, chips, Math.min(before, chips.length - 1), s.mine);
    }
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

  /** The cards are called: losing bets are swept to the dealer; winners and pushes stay put. */
  resolveStacks(list, anim) {
    const outcome = new Map(list.map((s) => [`${s.seat}:${s.key}`, s]));
    let swept = false;
    for (const [id, st] of this.stacks) {
      const s = outcome.get(id);
      st.returned = s?.returned ?? 0;
      if (st.returned > 0) continue;
      this.stacks.delete(id);
      if (!anim) {
        this.chipRoot.remove(st.group);
        continue;
      }
      const from = st.group.position.clone();
      const to = new THREE.Vector3(RACK.x + (Math.random() - 0.5) * 0.3, 0.03, RACK.z + 0.02);
      this.tween(0.55, 1.1 + Math.random() * 0.15, (k) => {
        const e = easeInOut(k);
        st.group.position.lerpVectors(from, to, e);
        st.group.scale.setScalar(1 - 0.5 * e);
      }, () => this.chipRoot.remove(st.group));
      swept = true;
    }
    if (swept) setTimeout(() => this.sound?.sweep(0), 1100);
  }

  /** Winners are paid: the winnings slide out of the rack and land beside each winning bet. */
  payStacks(list, anim) {
    let n = 0;
    for (const st of this.stacks.values()) {
      const win = (st.returned ?? 0) - st.amount;
      if (win <= 0 || st.pay) continue;
      const place = this.places[st.seat];
      const group = new THREE.Group();
      // beside the bet, along the rail
      const to = st.group.position.clone().add(new THREE.Vector3(place.nz * 0.052, 0, -place.nx * 0.052));
      group.position.copy(to);
      this.fillStack(group, win, st.seed + 99);
      this.chipRoot.add(group);
      st.pay = { group, amount: win };
      if (!anim) continue;
      const from = new THREE.Vector3(RACK.x + (st.seat - 3) * 0.06, 0.03, RACK.z + 0.03);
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

  /** A new coup: everyone picks up what is left in front of them. */
  collectStacks(anim) {
    const list = [...this.stacks.values()];
    this.stacks.clear();
    for (const st of list) {
      const place = this.places[st.seat];
      for (const g of [st.group, st.pay?.group]) {
        if (!g) continue;
        if (!anim) {
          this.chipRoot.remove(g);
          continue;
        }
        const from = g.position.clone();
        const to = from.clone().add(new THREE.Vector3(place.nx * 0.32, 0.02, place.nz * 0.32));
        this.tween(0.45, 0.1, (k) => {
          const e = easeInOut(k);
          g.position.lerpVectors(from, to, e);
          g.scale.setScalar(1 - 0.7 * e);
        }, () => this.chipRoot.remove(g));
      }
    }
  }

  // ---------------------------------------------------------------- highlights

  setWinner(winner) {
    if (winner === this.winner) return;
    this.winner = winner;
    this.winAt = performance.now();
    for (const g of this.boxGlows) for (const k of KEYS) g[k].userData.win = k === winner;
    for (const side of ['player', 'banker']) this.dealerGlows[side].visible = winner === side || winner === 'tie';
  }

  /** Where a bet in `seat` shows on screen (for the floating "+95" over it). */
  screenOfSpot(seat, key, out) {
    const p = this.stackPos(seat, key);
    p.y = 0.04;
    return this.screenOf(p, out);
  }

  /** Screen position (CSS px in the stage) of a point in the table's space. */
  screenOf(p, out = { x: 0, y: 0, z: 0 }) {
    this.v.copy(p).project(this.camera);
    out.x = (this.v.x * 0.5 + 0.5) * this.size.w;
    out.y = (-this.v.y * 0.5 + 0.5) * this.size.h;
    out.z = this.v.z;
    return out;
  }

  /** Where a place's stool is, for the player tag over it. */
  seatPoint(seat) {
    const p = this.places[seat];
    return new THREE.Vector3(p.x + p.nx * 0.66, 0.34, p.z + p.nz * 0.66);
  }

  /** Where the running total of each hand is shown: on the felt just in front of its card box. */
  totalPoint(side) {
    return new THREE.Vector3(DEALER_X[side], 0.01, DEALER_Z + DEALER_BOX[1] / 2 + 0.045);
  }

  panOf(pos) {
    this.v.copy(pos).project(this.camera);
    return clamp(this.v.x * 0.7, -0.8, 0.8);
  }

  tween(dur, delay, fn, done) {
    this.tweens.push({ t0: performance.now() + delay * 1000, dur: dur * 1000, fn, done });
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
    const winE = this.winner ? Math.min(1, (now - this.winAt) / 500) : 0;
    this.boxGlows.forEach((g, seat) => {
      for (const k of KEYS) {
        const m = g[k];
        const hover = seat === this.seat && k === this.hoverKey && !this.locked;
        const win = m.userData.win && winE > 0;
        m.visible = hover || win;
        if (hover) m.material.opacity = 0.55 + 0.25 * pulse;
        else if (win) m.material.opacity = winE * (0.35 + 0.3 * pulse);
      }
    });
    for (const side of ['player', 'banker']) {
      const m = this.dealerGlows[side];
      if (m.visible) m.material.opacity = winE * (0.45 + 0.3 * pulse);
    }
    if (this.seatRing.visible) this.seatRing.material.opacity = 0.5 + 0.2 * Math.sin(t * 2);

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
