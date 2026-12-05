// The casino floor in 3D (three.js): the back room with its tables under
// hanging lamps. Pointing at a table lights it up; choosing one flies the
// camera in to it. The page (lobby.js) draws the name plates and cards over
// the canvas from the screen positions this class reports.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DENOMS } from './chips.js';
import * as LY from './layout.js';
import { Wheel3D } from './wheel3d.js';
import { ChipKit, CHIP_H, CHIP_R } from './chips3d.js';
import { drawFelt, makeCanvas, noiseCanvas, woodCanvas, carpetCanvas, glowCanvas, chipSideCanvas, chipTopCanvas } from './textures.js';
import { blackjackFelt, baccaratFelt, stadiumNear, stadiumNearLength, cardFace, cardBack, wallCanvas, signCanvas, plaqueCanvas, slotScreen, beamCanvas, runnerCanvas } from './casino-textures.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const TABLE_H = 0.78; // felt height above the carpet
const CEIL = 4.6;
const BACK_Z = -4.2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const flat = (geo) => geo.rotateX(-Math.PI / 2);
const GOLD_POOL = new THREE.Color(0x9a6a26);

// Roulette: the same felt and layout as the game table.
const K = 0.0025;
const LX0 = -0.62;
const LZ0 = (-LY.H * K) / 2;
const WX = -1.24;
const RFELT = { x0: -1.76, x1: 1.72, z0: -0.64, z1: 0.64, r: 0.3 };
// Blackjack: an arc of radius R round the dealer, cut by the dealer's edge at z = -D.
const BJ = { R: 1.0, D: 0.16 };
// Baccarat: a stadium, straight half-length A, end radius RR.
const BAC = { A: 0.68, RR: 0.66 };

// ------------------------------------------------------------------ outlines (lists of [x, z])

function rrPoints(b, off = 0, seg = 10) {
  const x0 = b.x0 - off;
  const x1 = b.x1 + off;
  const z0 = b.z0 - off;
  const z1 = b.z1 + off;
  const r = Math.min(b.r + off, (z1 - z0) / 2, (x1 - x0) / 2);
  const pts = [];
  const corner = (cx, cz, a0) => {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      pts.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]);
    }
  };
  corner(x1 - r, z1 - r, 0);
  corner(x0 + r, z1 - r, Math.PI / 2);
  corner(x0 + r, z0 + r, Math.PI);
  corner(x1 - r, z0 + r, Math.PI * 1.5);
  return pts;
}

function bjPoints(off = 0, seg = 72) {
  const R = BJ.R + off;
  const d = BJ.D + off;
  const t0 = Math.asin(d / R);
  const pts = [];
  for (let i = 0; i <= seg; i++) {
    const th = -t0 + (i / seg) * (Math.PI + 2 * t0);
    pts.push([R * Math.cos(th), R * Math.sin(th)]);
  }
  return pts; // the dealer's straight edge closes it
}

/** A band along the blackjack arc between radii r1 and r2, ending at the dealer's edge z = -cut. */
function bjBand(r1, r2, cut, seg = 72) {
  const pts = [];
  const t2 = Math.asin(cut / r2);
  const t1 = Math.asin(cut / r1);
  for (let i = 0; i <= seg; i++) {
    const th = -t2 + (i / seg) * (Math.PI + 2 * t2);
    pts.push([r2 * Math.cos(th), r2 * Math.sin(th)]);
  }
  for (let i = seg; i >= 0; i--) {
    const th = -t1 + (i / seg) * (Math.PI + 2 * t1);
    pts.push([r1 * Math.cos(th), r1 * Math.sin(th)]);
  }
  return pts;
}

// shape space is (x, y = -z); flat() lays it back on the table
function toShape(pts, holes = []) {
  const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
  return s;
}

function planarUV(geo, b) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - b.x0) / (b.x1 - b.x0), 1 - (pos.getZ(i) - b.z0) / (b.z1 - b.z0));
  uv.needsUpdate = true;
  return geo;
}

// ------------------------------------------------------------------ the floor

export class Lobby3D {
  /**
   * @param {HTMLElement} stage
   * @param {object} opts
   * @param {(id: string|null) => void} opts.onHover
   * @param {(id: string) => void} opts.onSelect
   * @param {() => {left:number,right:number,top:number,bottom:number}} opts.safeArea  px kept clear of the panel and HUD
   * @param {(lobby: Lobby3D) => void} opts.onFrame  after each render, to move the plates
   */
  constructor(stage, opts = {}) {
    this.stage = stage;
    this.opts = opts;
    this.coarse = matchMedia('(pointer: coarse)').matches;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.entries = new Map();
    this.hover = null;
    this.focus = null;
    this.size = { w: 1, h: 1 };
    this.yaw = 0;
    this.yawV = 0;
    this.panX = 0;
    this.par = { x: 0, y: 0, tx: 0, ty: 0 };
    this.v = new THREE.Vector3();
    this.ndc = new THREE.Vector2();
    this.fly = null;

    const canvas = document.createElement('canvas');
    canvas.className = 'gl';
    canvas.setAttribute('aria-label', 'Casino floor');
    stage.prepend(canvas);
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.coarse ? 1.75 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.1, 60);
    this.fitCam = new THREE.PerspectiveCamera(36, 1, 0.1, 60);
    this.raycaster = new THREE.Raycaster();
    this.chipKit = new ChipKit(this.aniso);
    this.glowTex = new THREE.CanvasTexture(glowCanvas(128));
    this.beamTex = new THREE.CanvasTexture(beamCanvas());
    this.cardMats = new Map();

    this.buildMaterials();
    this.buildRoom();
    this.buildRoulette();
    this.buildBlackjack();
    this.buildBaccarat();
    this.buildSlots();
    this.buildBar();
    this.buildEntrance();
    this.bindInput();

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(stage);
    this.resize();
    document.fonts?.ready.then(() => this.refreshText());
    this.last = performance.now();
    renderer.setAnimationLoop((t) => this.frame(t));
  }

  // ------------------------------------------------------------------ materials

  tex(canvas, { repeat = null, srgb = true } = {}) {
    const t = new THREE.CanvasTexture(canvas);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = this.aniso;
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(...repeat);
    }
    return t;
  }

  buildMaterials() {
    const leatherBump = this.tex(noiseCanvas(256, { seed: 8, amount: 170, blur: 1 }), { repeat: [16, 16], srgb: false });
    this.leather = new THREE.MeshPhysicalMaterial({ color: 0x2c140b, roughness: 0.5, clearcoat: 0.45, clearcoatRoughness: 0.42, bumpMap: leatherBump, bumpScale: 0.9 });
    this.seatLeather = new THREE.MeshPhysicalMaterial({ color: 0x4a1512, roughness: 0.48, clearcoat: 0.5, clearcoatRoughness: 0.4, bumpMap: leatherBump, bumpScale: 0.6 });
    this.gold = new THREE.MeshStandardMaterial({ color: 0xd9b45a, metalness: 1, roughness: 0.26 });
    this.brass = new THREE.MeshStandardMaterial({ color: 0xc9a050, metalness: 1, roughness: 0.32 });
    this.darkMetal = new THREE.MeshStandardMaterial({ color: 0x1a1512, metalness: 0.8, roughness: 0.4 });
    this.body = new THREE.MeshStandardMaterial({ color: 0x140b06, roughness: 0.6 });
    const woodTex = this.tex(woodCanvas(1024, 256, { light: [112, 50, 22], dark: [40, 15, 6], seed: 14, rings: 14 }), { repeat: [0.8, 3.5] });
    this.wood = new THREE.MeshPhysicalMaterial({ map: woodTex, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.15 });
    this.fibre = this.tex(noiseCanvas(256, { seed: 4, amount: 140 }), { repeat: [24, 10], srgb: false });
  }

  feltMaterial(canvas, sheen) {
    return new THREE.MeshPhysicalMaterial({
      map: this.tex(canvas),
      roughness: 0.93,
      sheen: 0.8,
      sheenRoughness: 0.5,
      sheenColor: new THREE.Color(sheen),
      bumpMap: this.fibre,
      bumpScale: 0.4,
    });
  }

  card(code) {
    let m = this.cardMats.get(code);
    if (!m) {
      const canvas = code === 'back' ? cardBack() : cardFace(code.slice(0, -1), code.slice(-1));
      m = new THREE.MeshStandardMaterial({ map: this.tex(canvas), roughness: 0.45, alphaTest: 0.5, side: THREE.DoubleSide });
      m.userData.code = code;
      this.cardMats.set(code, m);
    }
    const mesh = new THREE.Mesh(flat(new THREE.PlaneGeometry(0.063, 0.088)), m);
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Lay cards on the felt at (x, z), fanned a little, the first underneath. */
  dealCards(group, codes, x, z, yaw = 0) {
    const mid = (codes.length - 1) / 2;
    codes.forEach((code, i) => {
      const c = this.card(code);
      const ox = (i - mid) * 0.03;
      const oz = -i * 0.006;
      c.position.set(x + ox * Math.cos(yaw) + oz * Math.sin(yaw), 0.0016 + i * 0.0006, z - ox * Math.sin(yaw) + oz * Math.cos(yaw));
      c.rotation.y = yaw + (i - mid) * 0.09;
      group.add(c);
    });
  }

  /** A column of chips lying in the dealer's rack: a roll of `n` chips along z. */
  chipRoll(d, n) {
    const side = this.tex(chipSideCanvas(d, 256, 32), { repeat: [1, n] });
    const top = this.tex(chipTopCanvas(d, ''));
    const m = new THREE.Mesh(new THREE.CylinderGeometry(CHIP_R * 0.97, CHIP_R * 0.97, n * CHIP_H, 40, 1), [
      new THREE.MeshPhysicalMaterial({ map: side, roughness: 0.42, clearcoat: 0.35 }),
      new THREE.MeshPhysicalMaterial({ map: top, roughness: 0.4 }),
      new THREE.MeshPhysicalMaterial({ map: top, roughness: 0.4 }),
    ]);
    m.rotation.x = Math.PI / 2;
    m.castShadow = true;
    return m;
  }

  /** The dealer's chip rack: a sunken wooden tray of chip rolls. */
  rack(group, x, z, yaw = 0) {
    const g = new THREE.Group();
    const tray = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.03, 0.17), this.wood);
    tray.position.y = 0.012;
    tray.receiveShadow = true;
    g.add(tray);
    const kinds = [DENOMS[0], DENOMS[0], DENOMS[1], DENOMS[1], DENOMS[2], DENOMS[2], DENOMS[3], DENOMS[4]];
    kinds.forEach((d, i) => {
      const roll = this.chipRoll(d, 16 + ((i * 7) % 5));
      roll.position.set(-0.315 + i * 0.09, 0.03 + CHIP_R * 0.35, 0);
      g.add(roll);
    });
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    group.add(g);
  }

  /** The card shoe, with the top card showing at its mouth. */
  shoe(group, x, z, yaw) {
    const g = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.1, 0.32), new THREE.MeshPhysicalMaterial({ color: 0x15100d, roughness: 0.3, clearcoat: 0.8 }));
    box.position.y = 0.05;
    box.castShadow = true;
    g.add(box);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.152, 0.012, 0.06), this.gold);
    lip.position.set(0, 0.006, 0.17);
    g.add(lip);
    const top = this.card('back');
    top.rotation.x = -0.45;
    top.position.set(0, 0.075, 0.14);
    g.add(top);
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    group.add(g);
  }

  stool(back = true) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.025, 32), this.darkMetal);
    base.position.y = 0.0125;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.64, 12), this.brass);
    post.position.y = 0.34;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.009, 8, 40), this.brass);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.3;
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.175, 0.075, 36), this.seatLeather);
    seat.position.y = 0.69;
    g.add(base, post, ring, seat);
    if (back) {
      const rest = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.2, 28, 1, true, Math.PI * 0.6, Math.PI * 0.8), this.seatLeather);
      rest.position.y = 0.83;
      g.add(rest);
    }
    g.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    return g;
  }

  /** A stool at (x, z) in `group`, facing (fx, fz). Returns the seat's position (local). */
  seatAt(group, x, z, fx, fz) {
    const s = this.stool();
    s.position.set(x, -TABLE_H, z);
    s.rotation.y = Math.atan2(fx - x, fz - z); // the back rest away from the table
    group.add(s);
    return new THREE.Vector3(x, -TABLE_H + 1.08, z);
  }

  // ------------------------------------------------------------------ room

  buildRoom() {
    const { scene, renderer } = this;
    scene.background = new THREE.Color(0x080605);
    scene.fog = new THREE.Fog(0x080605, 14, 32);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.34;
    pmrem.dispose();
    scene.add(new THREE.HemisphereLight(0xffe8cc, 0x1a0e08, 0.5));

    // carpet
    const carpet = this.tex(carpetCanvas(512), { repeat: [22, 18] });
    const floor = new THREE.Mesh(flat(new THREE.PlaneGeometry(18, 15)), new THREE.MeshStandardMaterial({ map: carpet, color: 0x9a9a9a, roughness: 1 }));
    floor.position.set(0, 0, 3.3);
    floor.receiveShadow = true;
    scene.add(floor);

    // walls: back and both sides, in 2 m bays
    const wallTex = this.tex(wallCanvas(), { repeat: [9, 1] });
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.82 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(18, 4.2), wallMat);
    back.position.set(0, 2.1, BACK_Z);
    back.receiveShadow = true;
    scene.add(back);
    for (const sx of [-1, 1]) {
      const t = wallTex.clone();
      t.repeat.set(7.5, 1);
      t.needsUpdate = true;
      const side = new THREE.Mesh(new THREE.PlaneGeometry(15, 4.2), new THREE.MeshStandardMaterial({ map: t, roughness: 0.82 }));
      side.rotation.y = -sx * Math.PI / 2;
      side.position.set(sx * 9, 2.1, 3.3);
      scene.add(side);
    }
    const frieze = new THREE.Mesh(new THREE.BoxGeometry(18, 0.4, 0.12), new THREE.MeshStandardMaterial({ color: 0x0d0907, roughness: 0.6 }));
    frieze.position.set(0, 4.3, BACK_Z + 0.06);
    scene.add(frieze);
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(18, 0.03, 0.16), this.gold);
    cornice.position.set(0, 4.1, BACK_Z + 0.08);
    scene.add(cornice);
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(18, 15), new THREE.MeshStandardMaterial({ color: 0x0a0705, roughness: 0.9 }));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, CEIL, 3.3);
    scene.add(ceiling);

    // the room's name, lit, over the roulette table
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 0.81),
      new THREE.MeshBasicMaterial({ map: this.tex(signCanvas('THE BACK ROOM', 'ROULETTE  ·  BLACKJACK  ·  BACCARAT')), transparent: true, toneMapped: false, depthWrite: false }),
    );
    sign.position.set(0, 3.32, BACK_Z + 0.02);
    scene.add(sign);
    this.sign = sign;
    const signGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(7.5, 2.6),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x6a4214, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    signGlow.position.set(0, 3.3, BACK_Z + 0.01);
    scene.add(signGlow);

    // wall sconces, with soft light washing down the wall
    for (const x of [-6.6, -2.9, 2.9, 6.6]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.26, 0.03), this.brass);
      plate.position.set(x, 2.55, BACK_Z + 0.015);
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.16, 20, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd9a0, side: THREE.DoubleSide }));
      shade.position.set(x, 2.68, BACK_Z + 0.13);
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(1.6, 2.4),
        new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x7a4a1c, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      glow.position.set(x, 2.55, BACK_Z + 0.02);
      scene.add(plate, shade, glow);
    }
    for (const x of [-4.6, 4.6]) {
      const wash = new THREE.SpotLight(0xffc98a, 3.2, 0, 0.7, 0.9, 0);
      wash.position.set(x, CEIL - 0.1, BACK_Z + 1.4);
      wash.target.position.set(x, 1.2, BACK_Z);
      scene.add(wash, wash.target);
    }
  }

  buildEntrance() {
    const { scene } = this;
    const runner = new THREE.Mesh(flat(new THREE.PlaneGeometry(1.5, 7.4)), new THREE.MeshStandardMaterial({ map: this.tex(runnerCanvas(), { repeat: [1, 4] }), roughness: 1 }));
    runner.position.set(0, 0.006, 3.55);
    runner.receiveShadow = true;
    scene.add(runner);
    const velvet = new THREE.MeshPhysicalMaterial({ color: 0x6a0f18, roughness: 0.7, sheen: 1, sheenColor: new THREE.Color(0xd04050), sheenRoughness: 0.4 });
    const tops = [];
    for (const sx of [-1, 1]) {
      for (const z of [1.55, 3.0, 4.45]) {
        const post = new THREE.Group();
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.03, 28), this.brass);
        base.position.y = 0.015;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.9, 14), this.brass);
        pole.position.y = 0.46;
        const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 20, 14), this.brass);
        knob.position.y = 0.93;
        post.add(base, pole, knob);
        post.position.set(sx * 1.05, 0, z);
        post.traverse((o) => o.isMesh && (o.castShadow = true));
        scene.add(post);
        tops.push(new THREE.Vector3(sx * 1.05, 0.88, z));
      }
    }
    for (let i = 0; i < tops.length; i++) {
      const a = tops[i];
      const b = tops[i + 1];
      if (!b || b.x !== a.x) continue;
      const mid = a.clone().lerp(b, 0.5);
      mid.y -= 0.2;
      const curve = new THREE.CatmullRomCurve3([a, a.clone().lerp(mid, 0.55).setY(a.y - 0.13), mid, b.clone().lerp(mid, 0.55).setY(b.y - 0.13), b]);
      const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.02, 10, false), velvet);
      rope.castShadow = true;
      scene.add(rope);
    }
  }

  /** A drum-shaded lamp hanging over (x, z), and the spotlight and beam it throws on a table. */
  lamp({ x, z, y = 2.45, r = 0.34, reach = 1.4, intensity = 5.2, bars = null }) {
    const { scene } = this;
    const g = new THREE.Group();
    const shadeMat = new THREE.MeshPhysicalMaterial({ color: 0x0f2c22, metalness: 0.4, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.2 });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffe6b8, side: THREE.BackSide });
    const heads = bars ?? [[0, 0]];
    for (const [dx, dz] of heads) {
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.78, r, 0.24, 48, 1, true), shadeMat);
      shade.position.set(dx, 0, dz);
      const inner = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.77, r * 0.99, 0.235, 48, 1, true), glowMat);
      inner.position.set(dx, 0, dz);
      const lens = new THREE.Mesh(flat(new THREE.CircleGeometry(r * 0.97, 48)).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xfff3dc }));
      lens.position.set(dx, -0.1, dz);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.78, r * 0.78, 0.02, 48), shadeMat);
      cap.position.set(dx, 0.12, dz);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.008, 8, 64), this.gold);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(dx, -0.12, dz);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0xffb860, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.scale.set(r * 4.6, r * 2.6, 1);
      halo.position.set(dx, -0.16, dz);
      g.add(shade, inner, lens, cap, rim, halo);
      if (!bars) {
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, CEIL - y, 8), this.brass);
        rod.position.set(dx, (CEIL - y) / 2 + 0.12, dz);
        g.add(rod);
      }
    }
    if (bars) {
      const xs = heads.map((h) => h[0]);
      const len = Math.max(...xs) - Math.min(...xs);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(len + 0.3, 0.05, 0.08), this.brass);
      bar.position.y = 0.16;
      g.add(bar);
      for (const sx of [-1, 1]) {
        const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, CEIL - y, 8), this.brass);
        rod.position.set((sx * len) / 2, (CEIL - y) / 2 + 0.16, 0);
        g.add(rod);
      }
    }
    g.position.set(x, y, z);
    scene.add(g);

    const drop = y - TABLE_H;
    const spot = new THREE.SpotLight(0xffe3bd, intensity, 0, Math.atan(reach / drop), 0.6, 0);
    spot.position.set(x, y - 0.12, z);
    spot.target.position.set(x, TABLE_H, z);
    spot.castShadow = true;
    const sm = this.coarse ? 1024 : 2048;
    spot.shadow.mapSize.set(sm, sm);
    spot.shadow.camera.near = 0.5;
    spot.shadow.camera.far = y + 1;
    spot.shadow.bias = -0.0002;
    spot.shadow.normalBias = 0.012;
    scene.add(spot, spot.target);

    const beamGeo = new THREE.CylinderGeometry(r * 0.95, reach * 0.95, drop - 0.12, 48, 1, true);
    if (bars) beamGeo.scale((reach * 1.7) / reach, 1, 0.7);
    const beam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({ color: 0xffd9a0, alphaMap: this.beamTex, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    beam.position.set(x, TABLE_H + (drop - 0.12) / 2, z);
    beam.renderOrder = 2;
    scene.add(beam);
    return { spot, beam, base: intensity };
  }

  /**
   * Felt, padded rail, gold trim, lacquered edge and the dark body below, from an outline function
   * `outline(off)` → [x, z] points grown by `off`. `band(r1, r2)` gives the rail's shape when the rail
   * does not run all round (blackjack).
   */
  railTable(group, { outline, box, feltMat, band = null }) {
    const feltGeo = planarUV(flat(new THREE.ShapeGeometry(toShape(outline(0)))), box);
    const felt = new THREE.Mesh(feltGeo, feltMat);
    felt.receiveShadow = true;
    group.add(felt);

    const e = 0.012;
    const w = 0.074;
    const bevel = 0.024;
    const ring = (o1, o2) => (band ? toShape(band(o1, o2)) : toShape(outline(o2), [outline(o1)]));
    const cushion = new THREE.Mesh(
      flat(new THREE.ExtrudeGeometry(ring(e, e + w), { depth: 0.014, bevelEnabled: true, bevelThickness: 0.022, bevelSize: bevel, bevelSegments: 5, curveSegments: 12 })),
      this.leather,
    );
    cushion.position.y = 0.022;
    cushion.castShadow = true;
    cushion.receiveShadow = true;
    group.add(cushion);

    const trimMat = this.gold.clone();
    trimMat.emissive = new THREE.Color(0xffc45a);
    trimMat.emissiveIntensity = 0;
    const trim = new THREE.Mesh(flat(new THREE.ExtrudeGeometry(ring(e + w + bevel - 0.006, e + w + bevel + 0.006), { depth: 0.007, bevelEnabled: false })), trimMat);
    trim.position.y = -0.001;
    group.add(trim);

    const edgeOff = e + w + bevel + 0.034;
    const edge = new THREE.Mesh(
      flat(new THREE.ExtrudeGeometry(toShape(outline(edgeOff)), { depth: 0.074, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 4 })),
      this.wood,
    );
    edge.position.y = -0.089;
    edge.castShadow = true;
    edge.receiveShadow = true;
    group.add(edge);
    const body = new THREE.Mesh(flat(new THREE.ExtrudeGeometry(toShape(outline(-0.06)), { depth: TABLE_H - 0.1, bevelEnabled: false })), this.body);
    body.position.y = -TABLE_H;
    body.castShadow = true;
    group.add(body);
    const plinth = new THREE.Mesh(flat(new THREE.ExtrudeGeometry(toShape(outline(-0.03)), { depth: 0.06, bevelEnabled: false })), this.brass);
    plinth.position.y = -TABLE_H;
    group.add(plinth);

    // the glow that comes up round the table when it is pointed at: a bright line and two soft halos
    const glows = [];
    const outer = edgeOff + 0.012;
    for (const [a, b, k] of [[0.0, 0.018, 1], [0.018, 0.07, 0.45], [0.07, 0.2, 0.16]]) {
      const m = new THREE.MeshBasicMaterial({ color: 0xffcf6a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const halo = new THREE.Mesh(flat(new THREE.ShapeGeometry(toShape(outline(outer + b), [outline(outer + a)]))), m);
      halo.position.y = -0.004;
      halo.renderOrder = 3;
      m.userData.k = k;
      group.add(halo);
      glows.push(m);
    }
    return { trimMat, glows };
  }

  /** Register a table (or the slot bank) so it can be pointed at and flown to. */
  addEntry(id, group, { lamp, glows = [], trimMat = null, seats = [], plate, shot, pool }) {
    group.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(group);
    const size = bounds.getSize(new THREE.Vector3());
    const centre = bounds.getCenter(new THREE.Vector3());
    const hit = new THREE.Mesh(new THREE.BoxGeometry(size.x + 0.1, Math.max(1.1, size.y), size.z + 0.1), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(centre.x, Math.max(0.55, centre.y), centre.z);
    hit.userData.id = id;
    this.scene.add(hit);
    const entry = { id, group, hit, bounds, lamp, glows, trimMat, seats, plate, shot, pool, poolBase: pool?.material.color.clone(), h: 0, d: 0 };
    this.entries.set(id, entry);
    return entry;
  }

  floorPool(x, z, sx, sz, rot = 0) {
    const pool = new THREE.Mesh(
      flat(new THREE.PlaneGeometry(sx, sz)),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x6a3a18, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    pool.position.set(x, 0.004, z);
    pool.rotation.y = rot;
    this.scene.add(pool);
    return pool;
  }

  /** A camera shot looking at `group` from its players' side: `back` m out, `up` m above the felt. */
  tableShot(group, back, up, lift = 0) {
    const t = new THREE.Vector3(0, 0, lift).applyMatrix4(group.matrixWorld);
    const p = new THREE.Vector3(0, up, back).applyMatrix4(group.matrixWorld);
    return { pos: p, target: t };
  }

  // ------------------------------------------------------------------ tables

  buildRoulette() {
    const group = new THREE.Group();
    group.position.set(0, TABLE_H, -1.45);
    this.scene.add(group);
    const fw = 2048;
    const fh = Math.round((fw * (RFELT.z1 - RFELT.z0)) / (RFELT.x1 - RFELT.x0));
    this.rouletteFelt = makeCanvas(fw, fh);
    drawFelt(this.rouletteFelt, { table: RFELT, layout: { x0: LX0, z0: LZ0, k: K } });
    const feltMat = this.feltMaterial(this.rouletteFelt, 0x3c9c6e);
    this.rouletteFeltMat = feltMat;
    const { trimMat, glows } = this.railTable(group, { outline: (o) => rrPoints(RFELT, o), box: RFELT, feltMat });

    this.wheel = new Wheel3D({ anisotropy: this.aniso });
    this.wheel.group.position.set(WX, 0, 0);
    group.add(this.wheel.group);

    // a few bets down already
    for (const [key, amount] of [['straight:17', 25], ['red', 100], ['dozen:2', 30], ['straight:8', 5], ['split:20-23', 5]]) {
      const a = LY.anchors.get(key);
      if (!a) continue;
      const st = new THREE.Group();
      st.position.set(LX0 + a.x * K, 0, LZ0 + a.y * K);
      this.chipKit.fill(st, amount, { yaw: 0, seed: amount + a.x });
      group.add(st);
    }

    const seats = [-0.45, 0.05, 0.55, 1.05, 1.55].map((x) => this.seatAt(group, x, RFELT.z1 + 0.5, x, 0));
    const lamp = this.lamp({ x: 0.1, z: -1.45, y: 2.55, r: 0.24, reach: 2.0, intensity: 5.4, bars: [[-1.25, 0], [0, 0], [1.25, 0]] });
    const pool = this.floorPool(0, -1.3, 7, 4);
    group.updateMatrixWorld(true);
    this.addEntry('roulette', group, {
      lamp,
      glows,
      trimMat,
      seats,
      pool,
      plate: new THREE.Vector3(0.1, 0.32, -0.95),
      shot: this.tableShot(group, 2.6, 2.0, 0.0),
    });
  }

  buildBlackjack() {
    const group = new THREE.Group();
    group.position.set(-3.35, TABLE_H, 0.75);
    group.rotation.y = 0.42;
    this.scene.add(group);
    const box = { x0: -BJ.R, x1: BJ.R, z0: -BJ.D, z1: BJ.R };
    const seatAngles = Array.from({ length: 7 }, (_, i) => Math.PI / 2 + 1.1 - (i * 2.2) / 6);
    this.bjFelt = makeCanvas(2048, Math.round((2048 * (box.z1 - box.z0)) / (box.x1 - box.x0)));
    this.bjSeats = seatAngles;
    this.bjBox = box;
    blackjackFelt(this.bjFelt, { R: BJ.R, box, seats: seatAngles });
    const feltMat = this.feltMaterial(this.bjFelt, 0x4a86b0);
    this.bjFeltMat = feltMat;
    const { trimMat, glows } = this.railTable(group, {
      outline: bjPoints,
      box,
      feltMat,
      band: (o1, o2) => bjBand(BJ.R + o1, BJ.R + o2, BJ.D),
    });

    this.rack(group, 0, -0.07);
    this.shoe(group, 0.64, 0.02, -0.55);
    // discard holder
    const discard = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.12), new THREE.MeshPhysicalMaterial({ color: 0x9fb8c8, transparent: true, opacity: 0.35, roughness: 0.1 }));
    discard.position.set(-0.64, 0.035, 0.02);
    discard.rotation.y = 0.55;
    group.add(discard);
    const used = this.card('back');
    used.position.set(-0.64, 0.05, 0.02);
    used.rotation.y = 0.55;
    group.add(used);

    // a hand in progress: the dealer shows a six; two players have cards and chips out
    this.dealCards(group, ['back', '6d'], 0, 0.2);
    const at = (th, r) => [r * Math.cos(th), r * Math.sin(th)];
    for (const [i, cards, amount] of [[4, ['Ks', '7h'], 30], [1, ['Ah', '9c'], 25], [5, ['8d', '8s'], 10]]) {
      const th = seatAngles[i];
      const [cx, cz] = at(th, 0.76);
      const st = new THREE.Group();
      st.position.set(cx, 0, cz);
      this.chipKit.fill(st, amount, { yaw: -th + Math.PI / 2, seed: i + 3 });
      group.add(st);
      if (cards.length) {
        const [kx, kz] = at(th, 0.6);
        this.dealCards(group, cards, kx, kz, -(th - Math.PI / 2));
      }
    }

    const seats = seatAngles.map((th) => {
      const [x, z] = at(th, BJ.R + 0.5);
      return this.seatAt(group, x, z, 0, 0);
    });
    group.updateMatrixWorld(true);
    const c = new THREE.Vector3(0, 0, 0.35).applyMatrix4(group.matrixWorld);
    const lamp = this.lamp({ x: c.x, z: c.z, y: 2.45, r: 0.36, reach: 1.25, intensity: 5.4 });
    const pool = this.floorPool(c.x, c.z, 4.6, 4.2, group.rotation.y);
    this.addEntry('blackjack', group, {
      lamp,
      glows,
      trimMat,
      seats,
      pool,
      plate: new THREE.Vector3(0, 0.36, -0.3),
      shot: this.tableShot(group, 2.35, 1.85, 0.32),
    });
  }

  buildBaccarat() {
    const group = new THREE.Group();
    group.position.set(3.35, TABLE_H, 0.75);
    group.rotation.y = -0.42;
    this.scene.add(group);
    const { A, RR } = BAC;
    const box = { x0: -A - RR, x1: A + RR, z0: -RR, z1: RR, r: RR };
    const track = RR - 0.17;
    const len = stadiumNearLength(A, track);
    const places = Array.from({ length: 7 }, (_, i) => stadiumNear(A, track, (len * (i + 0.5)) / 7));
    this.bacFelt = makeCanvas(2048, Math.round((2048 * (box.z1 - box.z0)) / (box.x1 - box.x0)));
    this.bacPlaces = places;
    baccaratFelt(this.bacFelt, { a: A, r: RR, places });
    const feltMat = this.feltMaterial(this.bacFelt, 0xb05060);
    this.bacFeltMat = feltMat;
    const { trimMat, glows } = this.railTable(group, { outline: (o) => rrPoints(box, o, 20), box, feltMat });

    this.rack(group, 0, -RR + 0.105);
    this.shoe(group, 0.62, -0.42, -0.35);
    // last hand: Banker 9 beats Player 7
    this.dealCards(group, ['9c', 'Kh'], -0.24, -0.33);
    this.dealCards(group, ['4d', '3s'], 0.24, -0.33);
    for (const [i, dz, amount] of [[2, 0, 100]]) {
      const p = places[i];
      const st = new THREE.Group();
      st.position.set(p.x - p.nx * -dz, 0, p.z - p.nz * -dz);
      this.chipKit.fill(st, amount, { yaw: Math.atan2(p.nx, p.nz) - Math.PI / 2, seed: i + 11 });
      group.add(st);
    }

    const seats = places.map((p) => this.seatAt(group, p.x + p.nx * 0.64, p.z + p.nz * 0.64, p.x, p.z));
    group.updateMatrixWorld(true);
    const lamp = this.lamp({ x: group.position.x, z: group.position.z, y: 2.45, r: 0.38, reach: 1.45, intensity: 5.4 });
    const pool = this.floorPool(group.position.x, group.position.z + 0.2, 5.2, 4.2, group.rotation.y);
    this.addEntry('baccarat', group, {
      lamp,
      glows,
      trimMat,
      seats,
      pool,
      plate: new THREE.Vector3(0, 0.36, -0.8),
      shot: this.tableShot(group, 2.45, 1.9, -0.05),
    });
  }

  buildSlots() {
    const group = new THREE.Group();
    group.position.set(-4.85, 0.0, -3.05);
    group.rotation.y = 0.42;
    this.scene.add(group);
    const cab = new THREE.MeshPhysicalMaterial({ color: 0x2a0a12, metalness: 0.5, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.15 });
    const lights = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Group();
      m.position.x = (i - 1.5) * 0.7;
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.78, 0.6), cab);
      base.position.y = 0.39;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.05, 0.24), this.darkMetal);
      deck.position.set(0, 0.8, 0.2);
      deck.rotation.x = 0.25;
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.92, 0.42), cab);
      upper.position.set(0, 1.25, -0.08);
      const bezel = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.62), this.gold);
      bezel.position.set(0, 1.3, 0.131);
      const screenMat = new THREE.MeshBasicMaterial({ map: this.tex(slotScreen(i * 13 + 5)), color: 0xb8b8b8 });
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.56), screenMat);
      screen.position.set(0, 1.3, 0.133);
      const topMat = new THREE.MeshBasicMaterial({ color: [0xff4a6a, 0xffc94a, 0x4ac8ff, 0xb66bff][i] });
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.4, 32, 1, false, Math.PI / 2, Math.PI), topMat);
      top.rotation.x = Math.PI / 2;
      top.scale.set(1, 1, 0.55);
      top.position.set(0, 1.71, -0.08);
      for (let b = 0; b < 3; b++) {
        const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 16), new THREE.MeshBasicMaterial({ color: [0xff5050, 0xffd040, 0x50ff90][b] }));
        btn.position.set(-0.14 + b * 0.14, 0.835, 0.24);
        btn.rotation.x = 0.25;
        m.add(btn);
      }
      m.add(base, deck, upper, bezel, screen, top);
      m.traverse((o) => {
        if (o.isMesh && o.material !== screenMat && o.material !== topMat) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      for (const mat of [screenMat, topMat]) mat.userData.base = mat.color.clone();
      lights.push(screenMat, topMat);
      group.add(m);
      const s = this.stool(false);
      s.position.set(m.position.x, 0, 0.75);
      group.add(s);
    }
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 2.4),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x3a1640, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    glow.position.set(0, 1.3, -0.4);
    group.add(glow);
    group.updateMatrixWorld(true);
    const pool = this.floorPool(group.position.x + 0.3, group.position.z + 0.6, 4.4, 3, group.rotation.y);
    pool.material.color.set(0x3a1c40);
    pool.material.opacity = 0.5;
    this.slotLights = lights;
    this.addEntry('slots', group, {
      lamp: null,
      pool,
      plate: new THREE.Vector3(0, 2.0, 0),
      shot: this.tableShot(group, 2.2, 1.5, 0),
      seats: [],
    });
  }

  buildBar() {
    const { scene } = this;
    const group = new THREE.Group();
    group.position.set(5.6, 0, -3.25);
    group.rotation.y = -0.12;
    scene.add(group);
    const counter = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.06, 0.62), this.wood);
    counter.position.y = 0.53;
    counter.castShadow = true;
    counter.receiveShadow = true;
    const top = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.05, 0.74), new THREE.MeshPhysicalMaterial({ color: 0x17110e, roughness: 0.2, clearcoat: 1 }));
    top.position.y = 1.085;
    top.receiveShadow = true;
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 3.0, 10), this.brass);
    rail.rotation.z = Math.PI / 2;
    rail.position.set(0, 0.2, 0.42);
    group.add(counter, top, rail);
    // back bar: lit shelves of bottles
    const backlight = new THREE.Mesh(
      new THREE.PlaneGeometry(3.6, 2.0),
      new THREE.MeshBasicMaterial({ map: this.glowTex, color: 0x8a5420, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    backlight.position.set(0, 1.85, BACK_Z - group.position.z + 0.03);
    group.add(backlight);
    const glassCols = [0xb86a1c, 0x5a7a2a, 0xd8c8a0, 0x8a1c1c, 0xc89030, 0x2a5a4a];
    const r = (n) => ((Math.sin(n * 91.7) * 43758.5) % 1 + 1) % 1;
    for (let s = 0; s < 3; s++) {
      const y = 1.4 + s * 0.42;
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.03, 0.22), this.brass);
      shelf.position.set(0, y, BACK_Z - group.position.z + 0.13);
      group.add(shelf);
      for (let b = 0; b < 11; b++) {
        const col = glassCols[Math.floor(r(s * 31 + b) * glassCols.length)];
        const hgt = 0.18 + r(s * 17 + b * 3) * 0.08;
        const mat = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.22, roughness: 0.12, metalness: 0.2 });
        const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.048, hgt, 14), mat);
        bottle.position.set(-1.25 + b * 0.25 + (r(b + s) - 0.5) * 0.06, y + 0.015 + hgt / 2, BACK_Z - group.position.z + 0.13);
        const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.045, 0.1, 12), mat);
        neck.position.set(bottle.position.x, y + 0.015 + hgt + 0.05, bottle.position.z);
        group.add(bottle, neck);
      }
    }
    for (let i = 0; i < 4; i++) {
      const s = this.stool(true);
      s.position.set(-1.1 + i * 0.72, 0, 0.75);
      s.rotation.y = Math.PI;
      group.add(s);
    }
    const plaque = new THREE.Mesh(
      new THREE.PlaneGeometry(1.1, 0.215),
      new THREE.MeshBasicMaterial({ map: this.tex(plaqueCanvas('The Bar')), transparent: true, toneMapped: false }),
    );
    plaque.position.set(0, 2.92, BACK_Z - group.position.z + 0.05);
    group.add(plaque);
    const light = new THREE.SpotLight(0xffc27a, 3, 0, 0.7, 0.8, 0);
    light.position.set(group.position.x, CEIL - 0.1, -1.6);
    light.target.position.set(group.position.x, 0.9, -3.4);
    scene.add(light, light.target);
  }

  refreshText() {
    drawFelt(this.rouletteFelt, { table: RFELT, layout: { x0: LX0, z0: LZ0, k: K } });
    blackjackFelt(this.bjFelt, { R: BJ.R, box: this.bjBox, seats: this.bjSeats });
    baccaratFelt(this.bacFelt, { a: BAC.A, r: BAC.RR, places: this.bacPlaces });
    for (const m of [this.rouletteFeltMat, this.bjFeltMat, this.bacFeltMat]) m.map.needsUpdate = true;
    for (const m of this.cardMats.values()) {
      const code = m.userData.code;
      m.map.image = code === 'back' ? cardBack() : cardFace(code.slice(0, -1), code.slice(-1));
      m.map.needsUpdate = true;
    }
    this.sign.material.map.image = signCanvas('THE BACK ROOM', 'ROULETTE  ·  BLACKJACK  ·  BACCARAT');
    this.sign.material.map.needsUpdate = true;
    this.wheel.refreshText?.();
    this.chipKit.refreshText();
  }

  // ------------------------------------------------------------------ camera

  get portrait() {
    return this.size.w / this.size.h < 0.9;
  }

  /** The wide shot of the room, fitted to the part of the screen not covered by the panel or HUD. */
  homeShot() {
    const { w, h } = this.size;
    const s = this.opts.safeArea?.() ?? { left: 0, right: 0, top: 0, bottom: 0 };
    const rw = Math.max(120, w - s.left - s.right);
    const rh = Math.max(120, h - s.top - s.bottom);
    const cam = this.fitCam;
    cam.fov = this.camera.fov;
    const tanFull = Math.tan((cam.fov * DEG) / 2);
    const tanV = tanFull * (rh / h);
    const tanH = tanV * (rw / rh);
    const portrait = this.portrait;
    const el = (portrait ? 34 : 29) * DEG + this.par.y * 0.012;
    const az = this.yaw + this.par.x * 0.035;
    const px = portrait ? this.panX : 0;
    const target = new THREE.Vector3(px, 0.8, -0.4);
    const pts = (this._pts ??= []);
    pts.length = 0;
    for (const id of portrait ? ['roulette'] : ['roulette', 'blackjack', 'baccarat']) {
      const b = this.entries.get(id).bounds;
      for (const x of [b.min.x, b.max.x]) for (const z of [b.min.z, b.max.z]) for (const y of [0, 0.95]) pts.push(new THREE.Vector3(x + px, y, z));
    }
    // keep the room's name in the top of the shot
    for (const x of [-1.6, 1.6]) pts.push(new THREE.Vector3(x + px, 3.55, BACK_Z));
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    const box = { x0: 0, x1: 0, y0: 0, y1: 0 };
    const measure = (d) => {
      cam.position.copy(target).addScaledVector(dir, d);
      cam.lookAt(target);
      cam.updateMatrixWorld();
      box.x0 = box.y0 = Infinity;
      box.x1 = box.y1 = -Infinity;
      for (const p of pts) {
        this.v.copy(p).applyMatrix4(cam.matrixWorldInverse);
        const zz = Math.max(0.05, -this.v.z);
        const tx = this.v.x / zz;
        const ty = this.v.y / zz;
        box.x0 = Math.min(box.x0, tx);
        box.x1 = Math.max(box.x1, tx);
        box.y0 = Math.min(box.y0, ty);
        box.y1 = Math.max(box.y1, ty);
      }
      return box.x1 - box.x0 <= 2 * tanH * 0.94 && box.y1 - box.y0 <= 2 * tanV * 0.94;
    };
    let lo = 2;
    let hi = 40;
    for (let i = 0; i < 22; i++) {
      const d = (lo + hi) / 2;
      if (measure(d)) hi = d;
      else lo = d;
    }
    measure(hi);
    // shift the lens so the fitted extent sits in the middle of the free part of the screen
    const cx = (box.x0 + box.x1) / 2;
    const cy = (box.y0 + box.y1) / 2;
    const ox = (cx / (tanFull * (w / h))) * (w / 2) + (s.right - s.left) / 2;
    const oy = (-cy / tanFull) * (h / 2) + (s.bottom - s.top) / 2;
    return { pos: target.clone().addScaledVector(dir, hi), target, ox, oy };
  }

  /** Fly to a table's close shot (or home with null). Resolves when the camera arrives. */
  flyTo(id, ms = 1400) {
    this.focus = id;
    const from = { pos: this.camera.position.clone(), target: this.curTarget?.clone() ?? new THREE.Vector3() };
    const entry = id ? this.entries.get(id) : null;
    return new Promise((resolve) => {
      this.fly = { from, entry, t0: performance.now(), ms: this.reduced.matches ? 1 : ms, resolve };
    });
  }

  updateCamera(now, dt) {
    // pointer parallax eases in; drag spin settles
    this.par.x += (this.par.tx - this.par.x) * Math.min(1, dt * 2.5);
    this.par.y += (this.par.ty - this.par.y) * Math.min(1, dt * 2.5);
    if (this.panGoal != null) {
      this.panX += (this.panGoal - this.panX) * Math.min(1, dt * 4);
      if (Math.abs(this.panGoal - this.panX) < 0.005) this.panGoal = null;
    }
    if (!this.drag && this.yawV) {
      this.nudge(this.yawV * dt);
      this.yawV *= Math.exp(-dt * 5);
      if (Math.abs(this.yawV) < 0.01) this.yawV = 0;
    }
    const home = this.homeShot();
    let pos = home.pos;
    let target = home.target;
    let k = 0;
    const f = this.fly;
    if (f) {
      const t = clamp((now - f.t0) / f.ms, 0, 1);
      const e = easeInOut(t);
      const to = f.entry ? f.entry.shot : home;
      const fromPos = f.from.pos;
      const fromT = f.from.target;
      pos = new THREE.Vector3().lerpVectors(fromPos, to.pos, e);
      pos.y += Math.sin(Math.PI * t) * 0.25;
      target = new THREE.Vector3().lerpVectors(fromT, to.target, e);
      k = f.entry ? e : 1 - e;
      if (t >= 1) {
        if (!f.entry) this.fly = null;
        else f.done = true;
        if (!f.resolved) {
          f.resolved = true;
          f.resolve();
        }
      }
    }
    this.camera.position.copy(pos);
    this.camera.lookAt(target);
    this.curTarget = target;
    // the lens shift that keeps the room clear of the panel fades out as we close in on a table
    const { w, h } = this.size;
    const sa = this.opts.safeArea?.() ?? { left: 0, right: 0 };
    this.camera.setViewOffset(w, h, lerp(home.ox, (sa.right - sa.left) / 2, k), home.oy * (1 - k), w, h);
    this.closeness = k;
  }

  /** On a narrow screen, slide along the room to bring a table to the middle. */
  panTo(id) {
    const e = this.entries.get(id);
    if (e) this.panGoal = clamp(e.group.position.x + (id === 'roulette' ? 0.1 : 0), -3.4, 3.4);
  }

  nudge(d) {
    this.panGoal = null;
    if (this.portrait) this.panX = clamp(this.panX + d * 6, -3.4, 3.4);
    else this.yaw = clamp(this.yaw + d, -0.32, 0.32);
  }

  resize() {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    this.visible = w > 0 && h > 0;
    if (!this.visible) return;
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    const fov = this.portrait ? 50 : 36;
    for (const c of [this.camera, this.fitCam]) {
      c.fov = fov;
      c.aspect = w / h;
      c.updateProjectionMatrix();
    }
  }

  // ------------------------------------------------------------------ input

  bindInput() {
    const el = this.canvas;
    el.addEventListener('pointerdown', (e) => {
      this.ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, t: performance.now(), moved: false };
      this.yawV = 0;
    });
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      if (e.pointerType === 'mouse') {
        this.par.tx = ((e.clientX - r.left) / r.width) * 2 - 1;
        this.par.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
      }
      const p = this.ptr;
      if (p && p.id === e.pointerId) {
        if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 7) {
          p.moved = true;
          this.drag = true;
          el.setPointerCapture?.(e.pointerId);
        }
        if (p.moved && !this.focus) {
          const d = -(e.clientX - p.lx) / Math.max(400, r.width) * 1.2;
          this.nudge(d);
          const now = performance.now();
          this.yawV = d / Math.max(0.016, (now - (p.lt ?? now - 16)) / 1000);
          p.lt = now;
          p.lx = e.clientX;
          return;
        }
      }
      if (e.pointerType === 'mouse' && !this.focus) this.setHover(this.pick(e));
    });
    const end = (e) => {
      const p = this.ptr;
      this.ptr = null;
      this.drag = false;
      if (!p || p.moved || this.focus) return;
      const id = this.pick(e);
      if (!id) return this.setHover(null);
      if (e.pointerType !== 'mouse' && this.hover !== id) return this.setHover(id);
      this.opts.onSelect?.(id);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', () => {
      this.ptr = null;
      this.drag = false;
    });
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.focus) {
        this.setHover(null);
        this.par.tx = this.par.ty = 0;
      }
    });
  }

  pick(e) {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects([...this.entries.values()].map((x) => x.hit), false);
    return hits[0]?.object.userData.id ?? null;
  }

  setHover(id) {
    if (id === this.hover) return;
    this.hover = id;
    this.canvas.style.cursor = id ? 'pointer' : '';
    this.opts.onHover?.(id);
  }

  /** Screen position (CSS px in the stage) of a point given in a table's own space. */
  screenOf(id, local, out = { x: 0, y: 0, z: 0 }) {
    const e = this.entries.get(id);
    this.v.copy(local).applyMatrix4(e.group.matrixWorld).project(this.camera);
    out.x = (this.v.x * 0.5 + 0.5) * this.size.w;
    out.y = (-this.v.y * 0.5 + 0.5) * this.size.h;
    out.z = this.v.z;
    return out;
  }

  // ------------------------------------------------------------------ frame

  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.visible) return;
    this.wheel.update(dt, now);
    this.updateCamera(now, dt);

    const active = this.focus ?? this.hover;
    const pulse = 0.88 + 0.12 * Math.sin(now / 260);
    for (const e of this.entries.values()) {
      const on = e.id === active ? 1 : 0;
      const dim = active && !on ? 1 : 0;
      e.h += (on - e.h) * Math.min(1, dt * 7);
      e.d += (dim - e.d) * Math.min(1, dt * 4);
      for (const m of e.glows) m.opacity = e.h * m.userData.k * pulse;
      if (e.trimMat) e.trimMat.emissiveIntensity = e.h * 0.7;
      if (e.lamp) {
        e.lamp.spot.intensity = e.lamp.base * (1 + 0.38 * e.h - 0.35 * e.d);
        e.lamp.beam.material.opacity = (0.045 + 0.05 * e.h - 0.02 * e.d) * (1 - (this.closeness ?? 0));
      }
      if (e.pool) {
        e.pool.material.opacity = 0.5 + 0.4 * e.h - 0.25 * e.d;
        e.pool.material.color.lerpColors(e.poolBase, GOLD_POOL, e.h);
      }
    }
    if (this.slotLights) {
      const s = this.entries.get('slots');
      const k = 0.55 + 0.45 * s.h;
      this.slotLights.forEach((m, i) => {
        const flick = i % 2 ? 0.85 + 0.15 * Math.sin(now / 300 + i) : 1;
        m.color.copy(m.userData.base).multiplyScalar(k * flick);
      });
    }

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
