// The table in 3D (three.js): felt, rail, wheel, chips, the win marker, and a
// camera director that frames the layout for betting and swings round to the
// wheel for the spin. main.js drives it with the same calls the flat table had.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BETS, colorOf } from './bets.js';
import { DENOMS } from './chips.js';
import * as LY from './layout.js';
import { Wheel3D, LAND_FRAC, WHEEL_R } from './wheel3d.js';
import { ChipKit, CHIP_H, CHIP_R } from './chips3d.js';
import { drawFelt, makeCanvas, noiseCanvas, woodCanvas, carpetCanvas, glowCanvas, ringCanvas } from './textures.js';

export { LAND_FRAC };

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
// Layout units -> metres, and where the layout sits on the table.
const K = 0.0025;
const LX0 = -0.62;
const LX1 = LX0 + LY.W * K;
const LZ0 = (-LY.H * K) / 2;
const LZ1 = -LZ0;
const WX = -1.24; // wheel centre
const FELT = { x0: -1.76, x1: 1.72, z0: -0.64, z1: 0.64, r: 0.3 };
const FLOOR_Y = -0.78;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t) => 1 - (1 - t) ** 3;
const lerpAngle = (a, b, t) => a + ((((b - a + Math.PI) % TAU) + TAU) % TAU - Math.PI) * t;

const toWorld = (x, y, h = 0, out = new THREE.Vector3()) => out.set(LX0 + x * K, h, LZ0 + y * K);

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Rounded rectangles in shape space (x, y = -z); extruded/flat shapes are turned to lie on the table.
function roundedRect(path, b) {
  const { x0, x1, r } = b;
  const y0 = -b.z1;
  const y1 = -b.z0;
  path.moveTo(x0 + r, y0);
  path.lineTo(x1 - r, y0);
  path.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  path.lineTo(x1, y1 - r);
  path.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  path.lineTo(x0 + r, y1);
  path.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(x0, y0 + r);
  path.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return path;
}
const grow = (b, e) => ({ x0: b.x0 - e, z0: b.z0 - e, x1: b.x1 + e, z1: b.z1 + e, r: b.r + e });
const flat = (geo) => geo.rotateX(-Math.PI / 2);

const BAND = { red: 0xc0242c, black: 0x141416, green: 0x14935a };
// Where players' stacks go when several people bet the same spot (the last entry, usually you, is centred).
const CLUSTER = [
  [0, 0],
  [0.09, 0],
  [-0.09, 0],
  [0, -0.09],
  [0, 0.09],
  [0.09, -0.09],
  [-0.09, -0.09],
  [0.09, 0.09],
  [-0.09, 0.09],
];

export class Table3D {
  /**
   * @param {HTMLElement} stage  element the canvas fills
   * @param {object} opts
   *   onPlace(key), onRemove(key), onHover(bet|null), onLand(n)
   *   safeArea(shot) -> {top, bottom, left, right} px of the stage the shot must stay clear of
   *   sound: the sound kit
   */
  constructor(stage, opts = {}) {
    this.stage = stage;
    this.opts = opts;
    this.sound = opts.sound;
    this.locked = true;
    this.portrait = null;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.coarse = matchMedia('(pointer: coarse)').matches;
    this.stacks = new Map();
    this.tweens = [];
    this.flyers = [];
    this.bursts = [];
    this.sparks = [];
    this.hoverKey = null;
    this.winner = null;
    this.me = null;
    this.players = new Map();
    this.panX = -Infinity;
    this.panV = 0;
    this.panRange = [LX0, LX1];
    this.size = { w: 1, h: 1 };
    this.mood = 0;
    this.lastChipSound = 0;
    this.labelYaw = Math.PI / 2;
    this.v = new THREE.Vector3();
    this.ndc = new THREE.Vector2();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    const canvas = document.createElement('canvas');
    canvas.className = 'gl';
    canvas.setAttribute('aria-label', 'Roulette table');
    stage.prepend(canvas);
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.coarse ? 1.75 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    this.fx = document.createElement('div');
    this.fx.className = 'fx-layer';
    stage.appendChild(this.fx);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.05, 40);
    this.fitCam = new THREE.PerspectiveCamera(34, 1, 0.05, 40);
    this.raycaster = new THREE.Raycaster();
    this.chipKit = new ChipKit(this.aniso);
    this.glowTex = new THREE.CanvasTexture(glowCanvas(128));
    this.ringTex = new THREE.CanvasTexture(ringCanvas(256));

    this.buildWorld();
    this.wheel = new Wheel3D({
      anisotropy: this.aniso,
      onTick: (k) => this.sound?.tick(k, this.panOf(this.wheel.ball)),
      onHop: (k) => this.sound?.hop(k, this.panOf(this.wheel.ball)),
      onLand: (n) => {
        this.sound?.drop(this.panOf(this.wheel.ball));
        this.opts.onLand?.(n);
      },
    });
    this.wheel.group.position.set(WX, 0, 0);
    this.scene.add(this.wheel.group);
    this.buildOverlays();
    this.buildMarker();
    this.buildDust();
    this.bindInput();

    this.cam = { shot: 'board', from: null, to: null, cur: null, t0: 0, dur: 0 };
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(stage);
    this.resize();

    document.fonts?.ready.then(() => this.refreshText());
    this.last = performance.now();
    renderer.setAnimationLoop((t) => this.frame(t));
  }

  // ------------------------------------------------------------------ world

  buildWorld() {
    const { scene, renderer } = this;
    scene.background = new THREE.Color(0x0a0706);
    scene.fog = new THREE.Fog(0x0a0706, 3.4, 8.5);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.32;
    pmrem.dispose();

    // Lights: a warm lamp over the layout, another over the wheel, a cool rim from the far side.
    this.hemi = new THREE.HemisphereLight(0xfff0dc, 0x1c0f08, 0.4);
    scene.add(this.hemi);
    const key = new THREE.SpotLight(0xffe7c8, 6.2, 0, 0.66, 0.8, 0);
    key.position.set(0.3, 3.3, 1.05);
    key.target.position.set(0.15, 0, 0);
    key.castShadow = true;
    const sm = this.coarse ? 1024 : 2048;
    key.shadow.mapSize.set(sm, sm);
    key.shadow.camera.near = 1.6;
    key.shadow.camera.far = 6;
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.01;
    key.shadow.radius = 3;
    scene.add(key, key.target);
    this.key = key;
    const lamp = new THREE.SpotLight(0xffd6a2, 3, 0, 0.42, 0.75, 0);
    lamp.position.set(WX + 0.25, 2.5, 0.7);
    lamp.target.position.set(WX, 0.05, 0);
    scene.add(lamp, lamp.target);
    this.lamp = lamp;
    const rim = new THREE.DirectionalLight(0x9db8ff, 0.7);
    rim.position.set(-1.2, 2.4, -3.2);
    scene.add(rim);

    // Floor
    const carpet = new THREE.CanvasTexture(carpetCanvas(512));
    carpet.colorSpace = THREE.SRGBColorSpace;
    carpet.wrapS = carpet.wrapT = THREE.RepeatWrapping;
    carpet.repeat.set(44, 44);
    carpet.anisotropy = this.aniso;
    const floor = new THREE.Mesh(flat(new THREE.PlaneGeometry(36, 36)), new THREE.MeshStandardMaterial({ map: carpet, color: 0x8a8a8a, roughness: 1 }));
    floor.position.y = FLOOR_Y;
    floor.receiveShadow = true;
    scene.add(floor);

    // Felt
    const maxTex = renderer.capabilities.maxTextureSize;
    const fw = Math.min(4096, maxTex);
    const fh = Math.round((fw * (FELT.z1 - FELT.z0)) / (FELT.x1 - FELT.x0));
    this.feltCanvas = makeCanvas(fw, fh);
    this.feltTex = new THREE.CanvasTexture(this.feltCanvas);
    this.feltTex.colorSpace = THREE.SRGBColorSpace;
    this.feltTex.anisotropy = this.aniso;
    const fibre = new THREE.CanvasTexture(noiseCanvas(256, { seed: 4, amount: 140 }));
    fibre.wrapS = fibre.wrapT = THREE.RepeatWrapping;
    fibre.repeat.set(30, 11);
    const feltMat = new THREE.MeshPhysicalMaterial({
      map: this.feltTex,
      roughness: 0.93,
      sheen: 0.8,
      sheenRoughness: 0.5,
      sheenColor: new THREE.Color(0x3c9c6e),
      bumpMap: fibre,
      bumpScale: 0.4,
    });
    const feltGeo = flat(new THREE.ShapeGeometry(roundedRect(new THREE.Shape(), FELT), 32));
    const pos = feltGeo.attributes.position;
    const uv = feltGeo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) - FELT.x0) / (FELT.x1 - FELT.x0), 1 - (pos.getZ(i) - FELT.z0) / (FELT.z1 - FELT.z0));
    }
    const felt = new THREE.Mesh(feltGeo, feltMat);
    felt.receiveShadow = true;
    scene.add(felt);

    // Padded leather rail
    const leatherBump = new THREE.CanvasTexture(noiseCanvas(256, { seed: 8, amount: 170, blur: 1 }));
    leatherBump.wrapS = leatherBump.wrapT = THREE.RepeatWrapping;
    leatherBump.repeat.set(16, 16);
    const leather = new THREE.MeshPhysicalMaterial({ color: 0x2c140b, roughness: 0.5, clearcoat: 0.45, clearcoatRoughness: 0.42, bumpMap: leatherBump, bumpScale: 0.9 });
    const bevel = 0.024;
    const e = 0.012;
    const width = 0.074;
    const cushionShape = roundedRect(new THREE.Shape(), grow(FELT, e + width));
    cushionShape.holes.push(roundedRect(new THREE.Path(), grow(FELT, e)));
    const cushion = new THREE.Mesh(
      flat(new THREE.ExtrudeGeometry(cushionShape, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.022, bevelSize: bevel, bevelSegments: 6, curveSegments: 32 })),
      leather,
    );
    cushion.position.y = 0.022;
    cushion.castShadow = true;
    cushion.receiveShadow = true;
    scene.add(cushion);

    this.goldMat = new THREE.MeshStandardMaterial({ color: 0xd9b45a, metalness: 1, roughness: 0.26 });
    const trimShape = roundedRect(new THREE.Shape(), grow(FELT, e + width + bevel + 0.006));
    trimShape.holes.push(roundedRect(new THREE.Path(), grow(FELT, e + width + bevel - 0.006)));
    const trim = new THREE.Mesh(flat(new THREE.ExtrudeGeometry(trimShape, { depth: 0.007, bevelEnabled: false, curveSegments: 32 })), this.goldMat);
    trim.position.y = -0.001;
    scene.add(trim);

    const woodTex = new THREE.CanvasTexture(woodCanvas(1024, 256, { light: [112, 50, 22], dark: [40, 15, 6], seed: 14, rings: 14 }));
    woodTex.colorSpace = THREE.SRGBColorSpace;
    woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
    woodTex.repeat.set(0.8, 3.5);
    woodTex.anisotropy = this.aniso;
    const wood = new THREE.MeshPhysicalMaterial({ map: woodTex, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.15 });
    const edge = new THREE.Mesh(
      flat(new THREE.ExtrudeGeometry(roundedRect(new THREE.Shape(), grow(FELT, e + width + bevel + 0.034)), { depth: 0.074, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 4, curveSegments: 32 })),
      wood,
    );
    edge.position.y = -0.089;
    edge.castShadow = true;
    edge.receiveShadow = true;
    scene.add(edge);
    const body = new THREE.Mesh(
      flat(new THREE.ExtrudeGeometry(roundedRect(new THREE.Shape(), grow(FELT, 0.03)), { depth: 0.69, bevelEnabled: false, curveSegments: 20 })),
      new THREE.MeshStandardMaterial({ color: 0x140b06, roughness: 0.6 }),
    );
    body.position.y = FLOOR_Y;
    body.castShadow = true;
    scene.add(body);

    // A pool of warm light on the carpet around the table
    const pool = new THREE.Mesh(
      flat(new THREE.PlaneGeometry(7.5, 4.8)),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x6a3a18, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    pool.position.set(0, FLOOR_Y + 0.002, 0.1);
    scene.add(pool);
  }

  buildOverlays() {
    this.chipRoot = new THREE.Group();
    this.scene.add(this.chipRoot);
    this.fxRoot = new THREE.Group();
    this.scene.add(this.fxRoot);
    this.hiGeo = flat(new THREE.PlaneGeometry(1, 1));
    const plane = (color) => {
      const m = new THREE.Mesh(
        this.hiGeo,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      );
      m.visible = false;
      m.renderOrder = 2;
      this.scene.add(m);
      return m;
    };
    this.hoverPlanes = Array.from({ length: 6 }, () => plane(0xfff1c4));
    this.winPlanes = Array.from({ length: 8 }, () => plane(0xffd46e));
    this.ringGeo = flat(new THREE.RingGeometry(CHIP_R + 0.0028, CHIP_R + 0.0072, 48));
    this.glowGeo = flat(new THREE.PlaneGeometry(0.15, 0.15));
    this.burstGeo = flat(new THREE.PlaneGeometry(1, 1));
    this.ringMats = new Map();
  }

  buildMarker() {
    const g = new THREE.Group();
    const gold = this.goldMat;
    const crystal = new THREE.MeshPhysicalMaterial({
      color: 0xeef6ff,
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      opacity: 0.4,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 3,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.029, 0.007, 48), gold);
    base.position.y = 0.0035;
    const body = new THREE.Mesh(
      new THREE.LatheGeometry([new THREE.Vector2(0.0225, 0.007), new THREE.Vector2(0.0229, 0.03), new THREE.Vector2(0.0208, 0.062), new THREE.Vector2(0.0198, 0.075)], 48),
      crystal,
    );
    body.renderOrder = 3;
    this.markerBand = new THREE.MeshStandardMaterial({ color: BAND.red, roughness: 0.35, metalness: 0.1, emissive: 0x000000 });
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0205, 0.0212, 0.014, 48), this.markerBand);
    band.position.y = 0.032;
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.066, 24), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2, emissive: 0x332a10 }));
    core.position.y = 0.041;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0208, 0.0204, 0.006, 48), gold);
    cap.position.y = 0.078;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.0088, 24, 16), gold);
    knob.position.y = 0.088;
    for (const m of [base, band, cap, knob, core]) m.castShadow = true;
    // a soft halo so the marker reads from across the table
    this.markerHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0xffe2a0, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.markerHalo.scale.set(0.16, 0.16, 1);
    this.markerHalo.position.y = 0.05;
    g.add(base, band, core, body, cap, knob, this.markerHalo);
    g.userData.size = 1.35;
    g.scale.setScalar(1.35);
    g.visible = false;
    this.scene.add(g);
    this.marker = g;
    this.markerAnim = null;
  }

  buildDust() {
    const n = this.coarse ? 110 : 240;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 4.2;
      pos[i * 3 + 1] = 0.15 + Math.random() * 1.9;
      pos[i * 3 + 2] = (Math.random() - 0.4) * 2.4;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ map: this.glowTex, size: 0.011, color: 0xffe0b0, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }),
    );
    this.scene.add(this.dust);
  }

  redrawFelt() {
    drawFelt(this.feltCanvas, { table: FELT, layout: { x0: LX0, z0: LZ0, k: K }, turn: this.portrait });
    this.feltTex.needsUpdate = true;
  }

  refreshText() {
    this.redrawFelt();
    this.wheel.refreshText();
    this.chipKit.refreshText();
  }

  // ------------------------------------------------------------------ sizing & camera

  resize() {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    this.visible = w > 0 && h > 0;
    if (!this.visible) return;
    if (w === this.size.w && h === this.size.h && this.cam.to) return;
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    const portrait = w / h < 0.85;
    const fov = portrait ? 44 : 34;
    for (const c of [this.camera, this.fitCam]) {
      c.fov = fov;
      c.aspect = w / h;
      c.updateProjectionMatrix();
    }
    if (portrait !== this.portrait) {
      this.portrait = portrait;
      this.labelYaw = portrait ? Math.PI : Math.PI / 2;
      this.redrawFelt();
      for (const st of this.stacks.values()) this.turnLabel(st);
    }
    this.retarget();
  }

  /** Recompute the current shot for the current screen (keeps any move in progress; `ease` glides small changes). */
  retarget(ease = false) {
    if (!this.visible) return;
    const c = this.cam;
    c.to = this.computeShot(c.shot);
    if (!c.cur) {
      c.cur = { ...c.to };
      this.applyCamera(c.cur);
    } else if (ease && !c.from && !this.reduced.matches) {
      c.from = { ...c.cur };
      c.t0 = performance.now();
      c.dur = 350;
      c.gentle = true;
    }
  }

  /** Move to 'board' or 'wheel' over `ms`. */
  shot(name, ms = 0) {
    const c = this.cam;
    c.from = ms > 0 && !this.reduced.matches && c.cur ? { ...c.cur } : null;
    c.shot = name;
    c.t0 = performance.now();
    c.dur = c.from ? ms : 0;
    c.gentle = false;
    c.to = this.visible ? this.computeShot(name) : c.to;
    this.panV = 0;
    if (name !== 'board') this.setHover(null);
  }

  region(name) {
    const { w, h } = this.size;
    const s = this.opts.safeArea?.(name) ?? { top: 0, bottom: 0, left: 0, right: 0 };
    return { x: s.left, y: s.top, w: Math.max(80, w - s.left - s.right), h: Math.max(80, h - s.top - s.bottom) };
  }

  computeShot(name) {
    const region = this.region(name);
    if (name === 'wheel') {
      const pts = [];
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * TAU;
        for (const y of [0, 0.115]) pts.push(new THREE.Vector3(WX + Math.cos(a) * (WHEEL_R + 0.012), y, Math.sin(a) * (WHEEL_R + 0.012)));
      }
      return this.fit({ tx: WX, ty: 0.05, tz: 0, az: (this.portrait ? 90 : -90) * DEG, el: (this.portrait ? 58 : 42) * DEG }, pts, region);
    }
    if (this.portrait) {
      const mid = (LX0 + LX1) / 2;
      const pts = [];
      for (const dx of [-0.15, 0.15]) for (const z of [LZ0 - 0.06, LZ1 + 0.06]) pts.push(new THREE.Vector3(mid + dx, 0, z));
      const p = this.fit({ tx: mid, ty: 0, tz: 0, az: 90 * DEG, el: 60 * DEG }, pts, region, true);
      // How much of the table's length shows: sets how far it can be dragged.
      const top = this.groundAt(this.fitCam, region.x + region.w / 2, region.y);
      const bot = this.groundAt(this.fitCam, region.x + region.w / 2, region.y + region.h);
      if (top && bot) {
        const lo = LX0 - 0.05 + (mid - top.x);
        const hi = LX1 + 0.05 - (bot.x - mid);
        this.panRange = lo <= hi ? [lo, hi] : [mid, mid];
      }
      this.panX = clamp(this.panX, this.panRange[0], this.panRange[1]);
      p.tx = this.panX;
      return p;
    }
    // Square on to the table and centred on the layout. Wide screens open the frame out (evenly on both
    // sides, so the layout stays centred) far enough to show the rim of the wheel on the left.
    const wide = region.w / region.h > 1.55 && region.w > 900;
    const mid = (LX0 + LX1) / 2;
    const left = wide ? WX + 0.3 : LX0 - 0.05;
    const pts = [];
    for (const x of [left, 2 * mid - left]) for (const z of [LZ0 - 0.035, LZ1 + 0.05]) for (const y of [0, 0.04]) pts.push(new THREE.Vector3(x, y, z));
    return this.fit({ tx: mid, ty: 0, tz: 0.02, az: 0, el: 52 * DEG }, pts, region);
  }

  place(cam, p, d = p.dist) {
    const ce = Math.cos(p.el);
    cam.position.set(p.tx + d * Math.sin(p.az) * ce, p.ty + d * Math.sin(p.el), p.tz + d * Math.cos(p.az) * ce);
    cam.lookAt(p.tx, p.ty, p.tz);
    cam.updateMatrixWorld();
  }

  /** Closest camera distance at which `pts` fit in `region`, plus the lens shift that centres them there. */
  fit(base, pts, region, widthOnly = false) {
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
    let hi = 30;
    for (let i = 0; i < 30; i++) {
      const d = (lo + hi) / 2;
      this.place(cam, base, d);
      const b = bounds();
      if (b && b.x1 - b.x0 <= region.w && (widthOnly || b.y1 - b.y0 <= region.h)) hi = d;
      else lo = d;
    }
    this.place(cam, base, hi);
    const b = bounds() ?? { x0: 0, x1: w, y0: 0, y1: h };
    const rcx = region.x + region.w / 2;
    const rcy = region.y + region.h / 2;
    let oy = (b.y0 + b.y1) / 2 - rcy;
    if (widthOnly) {
      v.set(base.tx, base.ty, base.tz).project(cam);
      oy = ((1 - v.y) / 2) * h - rcy;
    }
    const p = { ...base, dist: hi, ox: (b.x0 + b.x1) / 2 - rcx, oy };
    cam.setViewOffset(w, h, p.ox, p.oy, w, h);
    return p;
  }

  groundAt(cam, x, y) {
    const { w, h } = this.size;
    this.ndc.set((x / w) * 2 - 1, -(y / h) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, cam);
    this.plane.constant = 0;
    return this.raycaster.ray.intersectPlane(this.plane, new THREE.Vector3());
  }

  applyCamera(p) {
    const { w, h } = this.size;
    this.place(this.camera, p);
    this.camera.setViewOffset(w, h, p.ox, p.oy, w, h);
  }

  updateCamera(now) {
    const c = this.cam;
    if (!c.to) return;
    const target = { ...c.to };
    if (c.shot === 'wheel') {
      // Slow drift round the bowl while the ball runs, then lean in as it drops.
      const since = (now - c.t0) / 1000;
      if (!this.reduced.matches) target.az += clamp(since * 1.4, 0, 22) * DEG * (this.portrait ? -0.6 : 1);
      const ttl = this.wheel.timeToLand(now);
      let push = 0;
      if (ttl !== null) push = smooth(clamp(1 - ttl / 3.2, 0, 1));
      else if (this.wheel.spinState?.landed) push = 1;
      target.dist *= 1 - 0.15 * push;
      target.el += 5 * DEG * push;
    }
    let p = target;
    const k = c.from && c.dur ? clamp((now - c.t0) / c.dur, 0, 1) : 1;
    if (c.from && k < 1) {
      const e = easeInOut(k);
      p = {};
      for (const key of ['tx', 'ty', 'tz', 'el', 'dist', 'ox', 'oy']) p[key] = lerp(c.from[key], target[key], e);
      p.az = lerpAngle(c.from.az, target.az, e);
      // crane up and out through the middle of the move
      if (!c.gentle) {
        const bump = Math.sin(Math.PI * e);
        p.el += bump * 8 * DEG;
        p.dist *= 1 + bump * 0.12;
      }
    } else if (c.from) {
      c.from = null;
    }
    if (!this.reduced.matches) {
      const t = now / 1000;
      // the board stays square to the screen; only the wheel shot sways
      const sway = c.shot === 'wheel' ? 0.35 : 0;
      p = { ...p, az: p.az + Math.sin(t * 0.21) * sway * DEG, el: p.el + Math.sin(t * 0.17 + 1) * 0.25 * DEG };
    }
    c.cur = p;
    this.applyCamera(p);
  }

  canPan() {
    return this.portrait && this.cam.shot === 'board' && !this.cam.from;
  }

  panBy(dx) {
    const before = this.panX;
    this.panX = clamp(this.panX + dx, this.panRange[0], this.panRange[1]);
    if (this.cam.to) this.cam.to.tx = this.panX;
    if (this.cam.cur) {
      this.cam.cur.tx = this.panX;
      this.applyCamera(this.cam.cur);
    }
    return this.panX - before;
  }

  // ------------------------------------------------------------------ input

  bindInput() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e));
    c.addEventListener('pointercancel', () => {
      if (this.ptr) clearTimeout(this.ptr.timer);
      this.ptr = null;
      this.setHover(null);
    });
    c.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.ptr) this.setHover(null);
    });
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const key = this.pick(e);
      if (key && !this.locked) this.opts.onRemove?.(key);
    });
  }

  ray(e) {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.raycaster;
  }

  groundPoint(e) {
    this.plane.constant = 0;
    return this.ray(e).ray.intersectPlane(this.plane, new THREE.Vector3());
  }

  /** The bet under the pointer: a chip stack if one is hit, else the spot on the felt. */
  pick(e) {
    if (this.cam.shot !== 'board') return null;
    const rc = this.ray(e);
    const hits = rc.intersectObjects(this.chipRoot.children, true);
    for (const h of hits) {
      let o = h.object;
      while (o && !o.userData.key) o = o.parent;
      if (o && o.userData.kind === 'bet' && !o.userData.leaving) return o.userData.key;
    }
    this.plane.constant = 0;
    const p = rc.ray.intersectPlane(this.plane, this.v);
    if (!p) return null;
    return LY.hitTest((p.x - LX0) / K, (p.z - LZ0) / K, e.pointerType === 'mouse' ? 1.12 : 1.5);
  }

  onDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.canvas.setPointerCapture?.(e.pointerId);
    const touch = e.pointerType !== 'mouse';
    const key = this.pick(e);
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, done: false, key, touch, grab: this.groundPoint(e), hist: [] };
    this.ptr = p;
    this.panV = 0;
    if (touch) {
      this.setHover(key);
      p.timer = setTimeout(() => {
        if (this.ptr !== p || p.moved) return;
        p.done = true;
        if (key && !this.locked) {
          this.opts.onRemove?.(key);
          navigator.vibrate?.(12);
        }
      }, 520);
    }
  }

  onMove(e) {
    const p = this.ptr;
    if (!p || p.id !== e.pointerId) {
      if (e.pointerType === 'mouse') this.setHover(this.pick(e));
      return;
    }
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 9) {
      p.moved = true;
      clearTimeout(p.timer);
      if (p.touch) this.setHover(null);
    }
    if (p.moved && this.canPan() && p.grab) {
      const g = this.groundPoint(e);
      if (g) this.panBy(p.grab.x - g.x);
      const now = performance.now();
      p.hist.push({ t: now, x: this.panX });
      while (p.hist.length > 2 && now - p.hist[0].t > 110) p.hist.shift();
    }
  }

  onUp(e) {
    const p = this.ptr;
    if (!p || p.id !== e.pointerId) return;
    clearTimeout(p.timer);
    this.ptr = null;
    if (p.moved) {
      if (p.hist.length > 1) {
        const a = p.hist[0];
        const b = p.hist[p.hist.length - 1];
        if (b.t > a.t && performance.now() - b.t < 80) this.panV = ((b.x - a.x) / (b.t - a.t)) * 1000;
      }
    } else if (!p.done) {
      const key = this.pick(e) ?? p.key;
      if (key && !this.locked) this.opts.onPlace?.(key);
    }
    if (p.touch) this.setHover(null);
    else this.setHover(this.pick(e));
  }

  setLocked(locked) {
    this.locked = locked;
    if (locked) this.setHover(null);
  }

  placeRect(m, r, h = 0.0012) {
    toWorld(r.x + r.w / 2, r.y + r.h / 2, h, m.position);
    m.scale.set(r.w * K, 1, r.h * K);
    m.visible = true;
  }

  setHover(key) {
    if (this.locked || this.cam.shot !== 'board') key = null;
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    const rects = key ? LY.coverage(key) : [];
    this.hoverPlanes.forEach((m, i) => {
      if (rects[i]) this.placeRect(m, rects[i]);
      else m.visible = false;
    });
    this.canvas.style.cursor = key ? 'pointer' : '';
    this.opts.onHover?.(key ? BETS.get(key) : null);
  }

  // ------------------------------------------------------------------ results

  setWinner(n) {
    this.winner = n ?? null;
    this.winPlanes.forEach((m) => (m.visible = false));
    if (this.winner === null) return;
    const rects = [LY.cells.find((c) => c.n === n), ...LY.boxes.filter((b) => BETS.get(b.key)?.numbers.includes(n))].filter(Boolean);
    rects.forEach((r, i) => {
      const m = this.winPlanes[i];
      if (!m) return;
      this.placeRect(m, r, 0.0014);
      m.userData.strong = i === 0;
    });
    this.winAt = performance.now();
  }

  /** The win marker goes on the winning number (on top of any chips there); null takes it off. */
  setMarker(n, animate = true) {
    if (n === null || n === undefined) {
      this.marker.visible = false;
      this.markerAnim = null;
      return;
    }
    const a = LY.anchors.get(`straight:${n}`);
    if (!a) return;
    const at = toWorld(a.x, a.y);
    let top = 0;
    for (const st of this.stacks.values()) {
      if (st.key === `straight:${n}` && !st.leaving && st.group.position.distanceTo(at) < 0.02) top = Math.max(top, this.chipKit.height(st.amount));
    }
    this.markerBand.color.setHex(BAND[colorOf(n)]);
    this.marker.position.set(at.x, top, at.z);
    this.marker.scale.setScalar(this.marker.userData.size);
    this.marker.visible = true;
    this.markerAnim = animate && !this.reduced.matches ? { t0: performance.now(), y0: top + 0.6, y1: top, landed: false } : null;
    if (this.markerAnim) this.marker.position.y = this.markerAnim.y0;
  }

  burst(pos, color = 0xffe7a0, size = 0.28, dur = 0.9) {
    const m = new THREE.Mesh(
      this.burstGeo,
      new THREE.MeshBasicMaterial({ map: this.ringTex, color, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    m.position.set(pos.x, 0.002, pos.z);
    m.renderOrder = 3;
    this.fxRoot.add(m);
    this.bursts.push({ m, t0: performance.now(), dur: dur * 1000, size });
  }

  /** Brief pulse where a chip landed, in the player's colour. */
  ping(key, color = '#ffffff') {
    const a = LY.anchors.get(key);
    if (!a) return;
    this.burst(toWorld(a.x, a.y), new THREE.Color(color).getHex(), 0.16, 0.6);
  }

  /** Floating "+amount" text over a spot. */
  floatText(key, text, cls = '') {
    const a = LY.anchors.get(key);
    if (!a) return;
    let top = 0;
    for (const st of this.stacks.values()) if (st.key === key && !st.leaving) top = Math.max(top, this.chipKit.height(st.amount));
    const p = toWorld(a.x, a.y, top + 0.05, this.v).project(this.camera);
    const node = document.createElement('div');
    node.className = `float ${cls}`;
    node.textContent = text;
    node.style.left = `${((p.x + 1) / 2) * this.size.w}px`;
    node.style.top = `${((1 - p.y) / 2) * this.size.h}px`;
    this.fx.appendChild(node);
    setTimeout(() => node.remove(), 2600);
  }

  // ------------------------------------------------------------------ chips

  ringMat(color) {
    let m = this.ringMats.get(color);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.95, depthWrite: false });
      this.ringMats.set(color, m);
    }
    return m;
  }

  stackPos(w, out = new THREE.Vector3()) {
    const a = LY.anchors.get(w.key);
    toWorld(a.x, a.y, 0, out);
    out.x += w.off[0];
    out.z += w.off[1];
    if (w.kind === 'paid') {
      if (this.portrait) out.z -= 0.094;
      else out.x += 0.094;
    }
    return out;
  }

  turnLabel(st) {
    const top = st.chips[st.chips.length - 1];
    if (top) top.rotation.y = this.labelYaw + (top.userData.jit ?? 0);
  }

  buildChips(st) {
    for (const c of st.chips) st.group.remove(c);
    st.chips = this.chipKit.fill(st.group, st.amount, { yaw: this.labelYaw, seed: st.seed });
    const top = st.chips[st.chips.length - 1];
    top.userData.jit = top.rotation.y - this.labelYaw;
  }

  chipSound(soft, pos) {
    const now = performance.now();
    if (now - this.lastChipSound < 45) return;
    this.lastChipSound = now;
    this.sound?.chip(soft, this.panOf(pos));
  }

  /** Drop chips `from`.. onto the stack, one after another. */
  dropChips(st, from, delay = 0) {
    const n = st.chips.length;
    const soft = st.pid !== this.me;
    for (let i = from; i < n; i++) {
      const c = st.chips[i];
      const y1 = c.userData.restY;
      const y0 = y1 + 0.07 + (i - from) * 0.012;
      c.visible = false;
      c.position.y = y0;
      this.tween(0.17, delay + (i - from) * 0.05, (k) => {
        c.visible = true;
        c.position.y = y0 + (y1 - y0) * k * k;
      }, () => {
        c.position.y = y1;
        if (i - from < 4) this.chipSound(soft, st.group.position);
      });
    }
  }

  /**
   * Show the chips on the felt.
   * @param {Array<{playerId, key, amount, won?, returned?}>} bets
   * @param {string} me
   * @param {'live'|'results'|'payout'} mode
   * @param {Map<string, {color}>} players
   */
  setChips(bets, me, mode = 'live', players = this.players) {
    this.me = me;
    this.players = players ?? new Map();
    const animate = this.primed && !this.reduced.matches;
    const spots = new Map();
    for (const b of bets) {
      if (!spots.has(b.key)) spots.set(b.key, new Map());
      const byPlayer = spots.get(b.key);
      const agg = byPlayer.get(b.playerId) ?? { amount: 0, returned: 0, won: false };
      agg.amount += b.amount;
      agg.returned += b.returned ?? 0;
      agg.won = agg.won || Boolean(b.won) || (b.returned ?? 0) > 0;
      byPlayer.set(b.playerId, agg);
    }
    const want = new Map();
    for (const [key, byPlayer] of spots) {
      if (!LY.anchors.has(key)) continue;
      const entries = [...byPlayer].sort(([a], [b]) => (a === me) - (b === me));
      entries.forEach(([pid, agg], i) => {
        if (mode === 'payout' && !agg.won) return;
        const off = CLUSTER[(entries.length - 1 - i) % CLUSTER.length];
        const status = mode === 'live' ? 'live' : agg.won ? 'won' : 'lost';
        want.set(`${key}|${pid}|bet`, { key, pid, kind: 'bet', amount: agg.amount, status, off });
        if (mode === 'payout' && agg.returned > agg.amount) {
          want.set(`${key}|${pid}|paid`, { key, pid, kind: 'paid', amount: agg.returned - agg.amount, status: 'won', off });
        }
      });
    }

    // Stacks that are no longer on the felt
    let collect = 0;
    for (const [id, st] of this.stacks) {
      if (want.has(id)) continue;
      this.stacks.delete(id);
      if (!animate || st.swept) this.disposeStack(st);
      else if (st.status === 'lost') this.sweep(st, 0);
      else if (mode === 'live' && (st.status === 'won' || st.kind === 'paid')) this.collectStack(st, collect++ * 0.05);
      else this.liftStack(st);
    }

    // New and changed stacks
    let paidDelay = 0.15;
    for (const [id, w] of want) {
      let st = this.stacks.get(id);
      const pos = this.stackPos(w);
      if (!st) {
        st = this.createStack(id, w, pos);
        if (animate && w.kind === 'paid') {
          this.slideIn(st, paidDelay);
          paidDelay += 0.09;
        } else if (animate && mode === 'live') {
          this.dropChips(st, 0);
        }
      } else {
        if (st.amount !== w.amount) {
          const before = st.chips.length;
          const grew = w.amount > st.amount;
          st.amount = w.amount;
          this.buildChips(st);
          if (animate && grew) this.dropChips(st, Math.min(before, st.chips.length - 1));
        }
        if (st.group.position.distanceTo(pos) > 0.001) {
          const from = st.group.position.clone();
          if (animate) this.tween(0.25, 0, (k) => st.group.position.lerpVectors(from, pos, easeOut(k)));
          else st.group.position.copy(pos);
        }
      }
      this.setStatus(st, w.status, animate);
    }
    this.primed = true;
  }

  createStack(id, w, pos) {
    const g = new THREE.Group();
    g.position.copy(pos);
    g.userData = { key: w.key, kind: w.kind };
    const st = { id, key: w.key, pid: w.pid, kind: w.kind, amount: w.amount, group: g, chips: [], status: 'live', seed: hash(id) };
    this.buildChips(st);
    const color = this.players.get(w.pid)?.color ?? '#888888';
    st.ring = new THREE.Mesh(this.ringGeo, this.ringMat(color));
    st.ring.position.y = 0.0009;
    st.ring.renderOrder = 1;
    g.add(st.ring);
    st.glow = new THREE.Mesh(
      this.glowGeo,
      new THREE.MeshBasicMaterial({ map: this.ringTex, color: 0xffd77a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    st.glow.position.y = 0.0016;
    st.glow.visible = false;
    st.glow.renderOrder = 2;
    g.add(st.glow);
    this.chipRoot.add(g);
    this.stacks.set(id, st);
    return st;
  }

  disposeStack(st) {
    this.chipRoot.remove(st.group);
    st.glow.material.dispose();
  }

  setStatus(st, status, animate) {
    if (st.status === status) return;
    st.status = status;
    st.glow.visible = status === 'won';
    st.glowAt = performance.now();
    if (status === 'lost' && !st.sweeping) this.sweep(st, animate ? 2.3 : 0);
  }

  /** Losing chips are raked off towards the wheel. */
  sweep(st, delay) {
    if (st.sweeping) return;
    st.sweeping = true;
    st.group.userData.leaving = true;
    const g = st.group;
    const from = g.position.clone();
    const dir = new THREE.Vector3(WX - from.x, 0, -0.5 - from.z).normalize().multiplyScalar(0.34);
    let sounded = false;
    this.tween(0.75, delay, (k) => {
      if (!sounded) {
        sounded = true;
        const now = performance.now();
        if (!this.lastSweep || now - this.lastSweep > 350) {
          this.lastSweep = now;
          this.sound?.sweep(this.panOf(g.position));
        }
      }
      const e = k * k;
      g.position.set(from.x + dir.x * e, from.y + Math.sin(k * Math.PI) * 0.01, from.z + dir.z * e);
      const s = 1 - 0.9 * k ** 3;
      g.scale.set(s, s, s);
    }, () => {
      g.visible = false;
      st.swept = true;
      if (!this.stacks.has(st.id) || this.stacks.get(st.id) !== st) this.disposeStack(st);
    });
  }

  /** Winnings pushed back to the player when the next round opens. */
  collectStack(st, delay) {
    const g = st.group;
    g.userData.leaving = true;
    const from = g.position.clone();
    const to = this.portrait ? new THREE.Vector3(0.45, 0, 0) : new THREE.Vector3(0, 0, 0.45);
    this.tween(0.6, delay, (k) => {
      const e = k * k;
      g.position.set(from.x + to.x * e, from.y, from.z + to.z * e);
      const s = 1 - 0.85 * k ** 2;
      g.scale.set(s, s, s);
    }, () => this.disposeStack(st));
  }

  /** A bet taken back: lifted off the felt. */
  liftStack(st) {
    const g = st.group;
    g.userData.leaving = true;
    const y0 = g.position.y;
    this.tween(0.22, 0, (k) => {
      g.position.y = y0 + 0.06 * easeOut(k);
      const s = 1 - k * 0.9;
      g.scale.set(s, s, s);
    }, () => this.disposeStack(st));
  }

  /** Paid chips slide in from the dealer's side and settle beside the bet. */
  slideIn(st, delay) {
    const g = st.group;
    const to = g.position.clone();
    const from = to.clone().add(this.portrait ? new THREE.Vector3(-0.5, 0.09, 0) : new THREE.Vector3(-0.1, 0.09, -0.5));
    g.visible = false;
    this.tween(0.55, delay, (k) => {
      g.visible = true;
      const e = easeOut(k);
      g.position.lerpVectors(from, to, e);
      g.position.y = to.y + 0.09 * (1 - e) + Math.sin(e * Math.PI) * 0.02;
    }, () => {
      g.position.copy(to);
      this.chipSound(st.pid !== this.me, to);
    });
  }

  // ------------------------------------------------------------------ wheel

  spin(spin, clockOffset = 0) {
    this.wheel.spin(spin, clockOffset);
    if (Date.now() + clockOffset - spin.startedAt < 1200) this.sound?.wheelStart?.(this.panOf(this.wheel.rotor));
  }

  rest(n, highlight = true) {
    this.wheel.rest(n, highlight);
  }

  // ------------------------------------------------------------------ celebration

  /** A fountain of chips out of the winning stacks; bigger wins add sparks. */
  celebrate(big) {
    if (this.reduced.matches) return;
    const origins = [...this.stacks.values()].filter((s) => s.pid === this.me && s.status === 'won' && !s.group.userData.leaving).map((s) => s.group.position.clone());
    if (!origins.length) origins.push(toWorld(LY.W / 2, LY.H / 2));
    const toCam = new THREE.Vector3().subVectors(this.camera.position, origins[0]).setY(0).normalize();
    const side = new THREE.Vector3(-toCam.z, 0, toCam.x);
    const count = big ? 44 : 16;
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      const o = origins[i % origins.length];
      const d = DENOMS[Math.floor(Math.random() * (big ? 8 : 5))];
      const m = this.chipKit.mesh(d);
      m.position.set(o.x + (Math.random() - 0.5) * 0.04, 0.03 + Math.random() * 0.03, o.z + (Math.random() - 0.5) * 0.04);
      m.rotation.set(Math.random() * TAU, Math.random() * TAU, Math.random() * TAU);
      this.fxRoot.add(m);
      const vUp = 1.5 + Math.random() * (big ? 1.6 : 0.9);
      const v = new THREE.Vector3(0, vUp, 0).addScaledVector(toCam, 0.2 + Math.random() * 0.55).addScaledVector(side, (Math.random() - 0.5) * 1.3);
      const w = new THREE.Vector3((Math.random() - 0.5) * 22, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 22);
      this.flyers.push({ m, v, w, t0: now + i * (big ? 18 : 30), life: 2.4 + Math.random() * 0.8, rest: false, started: false });
    }
    if (big) this.sparkBurst(origins[0], 90);
  }

  sparkBurst(o, n) {
    const pos = new Float32Array(n * 3);
    const vel = [];
    for (let i = 0; i < n; i++) {
      pos[i * 3] = o.x;
      pos[i * 3 + 1] = 0.05;
      pos[i * 3 + 2] = o.z;
      const a = Math.random() * TAU;
      const s = 0.3 + Math.random() * 0.9;
      vel.push(new THREE.Vector3(Math.cos(a) * s, 1.2 + Math.random() * 1.8, Math.sin(a) * s));
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ map: this.glowTex, size: 0.045, color: 0xffd98a, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.fxRoot.add(pts);
    this.sparks.push({ pts, vel, t0: performance.now() });
  }

  // ------------------------------------------------------------------ frame

  tween(dur, delay, fn, done) {
    this.tweens.push({ t0: performance.now() + delay * 1000, dur: dur * 1000, fn, done });
  }

  panOf(obj) {
    const p = obj.isVector3 ? this.v.copy(obj) : obj.getWorldPosition(this.v);
    p.project(this.camera);
    return clamp(p.x * 0.75, -0.9, 0.9);
  }

  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.visible) return;

    this.wheel.update(dt, now);
    if (this.sound?.ball) {
      if (!this.ballT || now - this.ballT > 50) {
        this.ballT = now;
        this.sound.ball(this.wheel.ballSpeed, this.panOf(this.wheel.ball), this.wheel.zone);
        this.sound.rotor?.(this.wheel.wheelSpeed, this.panOf(this.wheel.rotor));
      }
    }

    // inertial pan on phones
    if (this.panV && !this.ptr) {
      const moved = this.panBy(this.panV * dt);
      this.panV *= Math.exp(-dt * 4.5);
      if (Math.abs(this.panV) < 0.01 || Math.abs(moved) < 1e-5) this.panV = 0;
    }
    this.updateCamera(now);

    // lighting follows the shot: the felt dims while the ball runs
    const mood = this.cam.shot === 'wheel' ? 1 : 0;
    this.mood += (mood - this.mood) * Math.min(1, dt * 1.6);
    this.key.intensity = lerp(6.2, 3, this.mood);
    this.lamp.intensity = lerp(3, 7.5, this.mood);
    this.hemi.intensity = lerp(0.4, 0.26, this.mood);

    // tweens (ones started from inside a callback land in the fresh list)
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
    // hover & winner glows
    for (const m of this.hoverPlanes) if (m.visible) m.material.opacity = 0.15 + 0.05 * Math.sin(t * 6);
    if (this.winner !== null) {
      const e = (now - this.winAt) / 1000;
      for (const m of this.winPlanes) {
        if (!m.visible) continue;
        const base = m.userData.strong ? 0.32 : 0.1;
        m.material.opacity = Math.min(1, e * 2) * (base + base * 0.7 * Math.sin(e * 4.2));
      }
    }
    for (const st of this.stacks.values()) {
      if (st.glow.visible) st.glow.material.opacity = 0.45 + 0.3 * Math.sin((now - st.glowAt) / 1000 * 4.5);
    }

    // marker drop
    const ma = this.markerAnim;
    if (ma) {
      const s = (now - ma.t0) / 1000;
      if (!ma.landed) {
        const y = ma.y0 - 0.5 * 5.2 * s * s;
        if (y <= ma.y1) {
          ma.landed = true;
          ma.tl = now;
          this.marker.position.y = ma.y1;
          this.sound?.marker(this.panOf(this.marker.position));
          this.burst(this.marker.position, 0xffe7a0, 0.32, 1);
        } else {
          this.marker.position.y = y;
        }
      } else {
        const k = (now - ma.tl) / 320;
        const S = this.marker.userData.size;
        if (k >= 1) {
          this.marker.scale.setScalar(S);
          this.markerAnim = null;
        } else {
          const sq = Math.sin(k * Math.PI * 2) * (1 - k) * 0.14;
          this.marker.scale.set(S * (1 + sq * 0.5), S * (1 - sq), S * (1 + sq * 0.5));
        }
      }
    }

    // bursts
    if (this.bursts.length) {
      this.bursts = this.bursts.filter((b) => {
        const k = (now - b.t0) / b.dur;
        if (k >= 1) {
          this.fxRoot.remove(b.m);
          b.m.material.dispose();
          return false;
        }
        const s = b.size * (0.3 + 0.9 * easeOut(k));
        b.m.scale.set(s, 1, s);
        b.m.material.opacity = (1 - k) ** 1.5;
        return true;
      });
    }

    this.updateFlyers(now, dt);

    if (this.marker.visible) this.markerHalo.material.opacity = 0.35 + 0.2 * Math.sin(t * 3);

    // dust drifts in the lamp light
    this.dust.rotation.y = t * 0.012;
    this.dust.position.y = Math.sin(t * 0.13) * 0.06;

    this.renderer.render(this.scene, this.camera);
    this.adapt(now, dt);
  }

  /** Weak GPU? Step the resolution down until it keeps up. */
  adapt(now, dt) {
    const a = (this.perf ??= { t0: now, n: 0, sum: 0 });
    if (now - a.t0 < 2500 && !a.started) return;
    a.started = true;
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

  updateFlyers(now, dt) {
    if (this.flyers.length) {
      const g = 6.2;
      this.flyers = this.flyers.filter((f) => {
        if (now < f.t0) return true;
        const m = f.m;
        const age = (now - f.t0) / 1000;
        if (!f.rest) {
          f.v.y -= g * dt;
          m.position.addScaledVector(f.v, dt);
          m.rotation.x += f.w.x * dt;
          m.rotation.y += f.w.y * dt;
          m.rotation.z += f.w.z * dt;
          const p = m.position;
          const onFelt = p.x > FELT.x0 && p.x < FELT.x1 && p.z > FELT.z0 && p.z < FELT.z1;
          const floor = (onFelt ? 0 : FLOOR_Y) + CHIP_H / 2;
          if (p.y < floor && f.v.y < 0) {
            p.y = floor;
            if (Math.abs(f.v.y) > 0.7) {
              f.v.y *= -0.3;
              f.v.x *= 0.55;
              f.v.z *= 0.55;
              f.w.multiplyScalar(0.45);
              if (onFelt) this.chipSound(true, p);
            } else {
              f.rest = true;
            }
          }
        } else {
          // settle flat on whichever face it fell
          const snap = (a) => Math.round(a / Math.PI) * Math.PI;
          m.rotation.x += (snap(m.rotation.x) - m.rotation.x) * Math.min(1, dt * 12);
          m.rotation.z += (snap(m.rotation.z) - m.rotation.z) * Math.min(1, dt * 12);
        }
        if (age > f.life) {
          const s = 1 - (age - f.life) / 0.35;
          if (s <= 0) {
            this.fxRoot.remove(m);
            return false;
          }
          m.scale.set(s, s, s);
        }
        return true;
      });
    }
    if (this.sparks.length) {
      this.sparks = this.sparks.filter((s) => {
        const age = (now - s.t0) / 1000;
        if (age > 1.8) {
          this.fxRoot.remove(s.pts);
          s.pts.geometry.dispose();
          s.pts.material.dispose();
          return false;
        }
        const pos = s.pts.geometry.attributes.position;
        for (let i = 0; i < s.vel.length; i++) {
          const v = s.vel[i];
          v.y -= 2.2 * dt;
          pos.setXYZ(i, pos.getX(i) + v.x * dt, pos.getY(i) + v.y * dt, pos.getZ(i) + v.z * dt);
        }
        pos.needsUpdate = true;
        s.pts.material.opacity = 1 - age / 1.8;
        return true;
      });
    }
  }
}

/** Little 3D renders of each chip for the tray (uses its own short-lived renderer). */
export function renderChipImages(px = 112) {
  const out = new Map();
  let r;
  try {
    const c = makeCanvas(px);
    r = new THREE.WebGLRenderer({ canvas: c, alpha: true, antialias: true, preserveDrawingBuffer: true });
    r.setClearColor(0x000000, 0);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.15;
    const scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(r);
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.55;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x302018, 1.3));
    const dl = new THREE.DirectionalLight(0xfff2dd, 2.8);
    dl.position.set(0.4, 1, 0.7);
    scene.add(dl);
    const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 2);
    cam.position.set(0, CHIP_R * 3.47, CHIP_R * 2.29);
    cam.lookAt(0, -0.002, 0);
    const kit = new ChipKit(4);
    for (const d of DENOMS) {
      const m = kit.mesh(d);
      m.rotation.y = Math.PI / 2;
      scene.add(m);
      r.render(scene, cam);
      out.set(d.value, c.toDataURL('image/png'));
      scene.remove(m);
    }
    pm.dispose();
    env.dispose();
  } catch {
    // no WebGL: the tray falls back to flat chips
  } finally {
    r?.dispose();
    r?.forceContextLoss();
  }
  return out;
}
