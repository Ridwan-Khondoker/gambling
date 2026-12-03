// The roulette wheel as a 3D object: a lacquered wooden bowl with a ball
// track, brass deflectors, and a spinning rotor (number ring, pockets, frets,
// cone and turret). The ball follows a deterministic path from the server's
// seed so every player sees the same spin and the same landing.
import * as THREE from 'three';
import { WHEEL_ORDER } from './bets.js';
import { drawRotor, makeCanvas, woodCanvas, glowCanvas } from './textures.js';

const TAU = Math.PI * 2;
const N = WHEEL_ORDER.length;
const STEP = TAU / N;
const POCKET_INDEX = new Map(WHEEL_ORDER.map((n, i) => [n, i]));

export const LAND_FRAC = 0.9; // the ball drops into its pocket at this fraction of the spin
const IDLE_SPEED = 0.28; // rad/s
const SPIN_SPEED = 1.9;

// World sizes (metres).
export const WHEEL_R = 0.446; // outer radius of the bowl
const RT = 0.25; // radius covered by the rotor texture
const RING = [0.214, 0.248]; // number ring
const POCKET = [0.168, 0.214]; // pocket floors
const RING_Y = 0.046;
const POCKET_Y = 0.03;
const BALL_R = 0.0095;
// Frets between pockets: low enough that the ball can hop a few pockets before it settles.
const FRET_H = 0.0055;
const FRET_T = 0.0017;

// Normalised ball radius (as in the old flat wheel) -> radius and surface height under the ball.
const REST = 0.535;
const TRACK = 0.842;
const PROFILE = [
  [0.535, 0.191, POCKET_Y],
  [0.595, 0.211, POCKET_Y],
  [0.607, 0.218, RING_Y],
  [0.705, 0.248, RING_Y],
  [0.715, 0.254, 0.047],
  [0.775, 0.325, 0.066],
  [0.842, 0.366, 0.0735],
  [0.905, 0.385, 0.082],
];

function surface(rn, out) {
  const p = PROFILE;
  if (rn <= p[0][0]) return ((out.r = p[0][1]), (out.y = p[0][2]), out);
  for (let i = 1; i < p.length; i++) {
    if (rn <= p[i][0]) {
      const k = (rn - p[i - 1][0]) / (p[i][0] - p[i - 1][0]);
      out.r = p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k;
      out.y = p[i - 1][2] + (p[i][2] - p[i - 1][2]) * k;
      return out;
    }
  }
  const last = p[p.length - 1];
  out.r = last[1];
  out.y = last[2];
  return out;
}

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
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** RingGeometry UVs remapped so a texture covering radius `R` lines up across rings of different sizes. */
function ringUV(geo, R) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) / R + 1) / 2, (pos.getY(i) / R + 1) / 2);
  uv.needsUpdate = true;
  return geo;
}

const lathe = (pts, seg = 160) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);

export class Wheel3D {
  /**
   * @param {object} o
   * @param {(intensity:number)=>void} o.onTick  ball rattling across the frets
   * @param {(strength:number)=>void} o.onHop    ball striking a deflector, fret or the ring
   * @param {(n:number)=>void} o.onLand          ball settled in its pocket
   * @param {number} o.anisotropy
   */
  constructor({ onTick, onHop, onLand, anisotropy = 4 } = {}) {
    this.onTick = onTick ?? (() => {});
    this.onHop = onHop ?? (() => {});
    this.onLand = onLand ?? (() => {});
    this.group = new THREE.Group();
    this.group.name = 'wheel';
    this.rotor = new THREE.Group();
    this.group.add(this.rotor);

    this.wheelAngle = Math.random() * TAU;
    this.wheelSpeed = IDLE_SPEED;
    this.ballRel = 0;
    this.rn = REST;
    this.hop = 0;
    this.spinState = null;
    this.lastTickPocket = null;
    this.hopTrend = 0;
    this.hopPeak = 0;
    this.ballSpeed = 0; // m/s over the surface it is rolling on
    this.zone = 'pocket';
    this.prevBallAngle = null;
    this.glowUntil = 0;
    this._s = { r: 0, y: 0 };

    this.build(anisotropy);
    this.rest(0, false);
  }

  build(anisotropy) {
    // ---- materials
    const woodTex = new THREE.CanvasTexture(woodCanvas(1024, 256, { light: [118, 52, 24], dark: [44, 16, 6], seed: 5, rings: 18 }));
    woodTex.colorSpace = THREE.SRGBColorSpace;
    woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
    woodTex.repeat.set(4, 1);
    woodTex.anisotropy = anisotropy;
    const bowlWood = new THREE.MeshPhysicalMaterial({ map: woodTex, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.12 });

    const trackTex = new THREE.CanvasTexture(woodCanvas(1024, 128, { light: [150, 86, 44], dark: [92, 46, 20], seed: 9, rings: 6 }));
    trackTex.colorSpace = THREE.SRGBColorSpace;
    trackTex.wrapS = trackTex.wrapT = THREE.RepeatWrapping;
    trackTex.repeat.set(6, 1);
    trackTex.anisotropy = anisotropy;
    const trackWood = new THREE.MeshPhysicalMaterial({ map: trackTex, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 });

    const apronMat = new THREE.MeshPhysicalMaterial({ color: 0x2a1a10, roughness: 0.4, metalness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.2 });
    this.gold = new THREE.MeshStandardMaterial({ color: 0xd9b45a, metalness: 1, roughness: 0.24 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xe8c878, metalness: 1, roughness: 0.18 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xdcc58e, metalness: 1, roughness: 0.3 });

    const shadowy = (m) => ((m.castShadow = true), (m.receiveShadow = true), m);

    // ---- bowl (static)
    const bowl = shadowy(
      new THREE.Mesh(
        lathe([
          [0.43, 0.0],
          [0.442, 0.005],
          [0.446, 0.02],
          [0.445, 0.06],
          [0.441, 0.088],
          [0.434, 0.103],
          [0.424, 0.111],
          [0.414, 0.1135],
          [0.405, 0.111],
          [0.399, 0.104],
          [0.395, 0.094],
          [0.39, 0.086],
          [0.383, 0.0815],
        ]),
        bowlWood,
      ),
    );
    this.group.add(bowl);
    const track = shadowy(
      new THREE.Mesh(
        lathe([
          [0.383, 0.0815],
          [0.372, 0.0765],
          [0.355, 0.0725],
          [0.338, 0.0695],
          [0.325, 0.066],
        ]),
        trackWood,
      ),
    );
    this.group.add(track);
    const apron = shadowy(
      new THREE.Mesh(
        lathe([
          [0.325, 0.066],
          [0.3, 0.06],
          [0.275, 0.053],
          [0.258, 0.0475],
          [0.253, 0.042],
          [0.251, 0.028],
        ]),
        apronMat,
      ),
    );
    this.group.add(apron);
    // floor under the rotor gap
    const under = new THREE.Mesh(new THREE.CircleGeometry(0.26, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x050302 }));
    under.position.y = 0.026;
    this.group.add(under);

    const torus = (r, y, tube, mat) => {
      const t = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 10, 180).rotateX(Math.PI / 2), mat);
      t.position.y = y;
      t.castShadow = true;
      this.group.add(t);
      return t;
    };
    torus(0.4145, 0.1132, 0.0026, brass);
    torus(0.325, 0.0662, 0.0016, brass);
    torus(0.4455, 0.004, 0.003, brass);

    // Deflectors: diamonds on the apron, alternately upright and lying along the track.
    const diaGeo = new THREE.OctahedronGeometry(1, 0);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + STEP * 0.5;
      const d = new THREE.Mesh(diaGeo, brass);
      const r = 0.29;
      d.position.set(r * Math.sin(a), 0.0575 + (k % 2 ? 0.006 : 0.004), -r * Math.cos(a));
      d.rotation.y = -a;
      if (k % 2) d.scale.set(0.0055, 0.0095, 0.016);
      else d.scale.set(0.016, 0.0055, 0.0075);
      if (!(k % 2)) d.rotation.y = -a + Math.PI / 2;
      d.castShadow = true;
      this.group.add(d);
    }

    // ---- rotor (spins)
    const rotorCanvas = makeCanvas(2048);
    drawRotor(rotorCanvas, { RT, ring: RING, pocket: POCKET });
    const rotorTex = new THREE.CanvasTexture(rotorCanvas);
    rotorTex.colorSpace = THREE.SRGBColorSpace;
    rotorTex.anisotropy = anisotropy;
    this.rotorCanvas = rotorCanvas;
    this.rotorTex = rotorTex;
    const ringMat = new THREE.MeshPhysicalMaterial({ map: rotorTex, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1 });
    const pocketMat = new THREE.MeshStandardMaterial({ map: rotorTex, roughness: 0.55 });

    const ring = new THREE.Mesh(ringUV(new THREE.RingGeometry(RING[0], RING[1], 160, 1), RT).rotateX(-Math.PI / 2), ringMat);
    ring.position.y = RING_Y;
    ring.receiveShadow = true;
    this.rotor.add(ring);
    const floor = new THREE.Mesh(ringUV(new THREE.RingGeometry(POCKET[0], POCKET[1], 160, 1), RT).rotateX(-Math.PI / 2), pocketMat);
    floor.position.y = POCKET_Y;
    floor.receiveShadow = true;
    this.rotor.add(floor);
    // walls: ring edge outside, pocket wall inside
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x1c0e06, roughness: 0.6, side: THREE.DoubleSide });
    const edge = new THREE.Mesh(new THREE.CylinderGeometry(RING[1], RING[1], RING_Y - 0.026, 160, 1, true), this.gold);
    edge.position.y = (RING_Y + 0.026) / 2;
    this.rotor.add(edge);
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(RING[0], RING[0], RING_Y - POCKET_Y, 160, 1, true), wallMat);
    wall.position.y = (RING_Y + POCKET_Y) / 2;
    wall.receiveShadow = true;
    this.rotor.add(wall);
    const lip = new THREE.Mesh(new THREE.TorusGeometry(RING[1], 0.0018, 8, 180).rotateX(Math.PI / 2), brass);
    lip.position.y = RING_Y;
    this.rotor.add(lip);

    // Frets between the pockets
    const fretGeo = new THREE.BoxGeometry(FRET_T, FRET_H, POCKET[1] - POCKET[0] + 0.001);
    const frets = new THREE.InstancedMesh(fretGeo, chrome, N);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < N; i++) {
      const a = (i + 0.5) * STEP;
      const r = (POCKET[0] + POCKET[1]) / 2;
      q.setFromAxisAngle(up, -a);
      m4.compose(new THREE.Vector3(r * Math.sin(a), POCKET_Y + FRET_H / 2, -r * Math.cos(a)), q, new THREE.Vector3(1, 1, 1));
      frets.setMatrixAt(i, m4);
    }
    frets.castShadow = true;
    this.rotor.add(frets);

    // Cone
    const coneTex = new THREE.CanvasTexture(woodCanvas(1024, 256, { light: [126, 58, 26], dark: [52, 20, 8], seed: 21, rings: 10 }));
    coneTex.colorSpace = THREE.SRGBColorSpace;
    coneTex.wrapS = coneTex.wrapT = THREE.RepeatWrapping;
    coneTex.repeat.set(3, 1);
    const coneMat = new THREE.MeshPhysicalMaterial({ map: coneTex, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
    const cone = shadowy(
      new THREE.Mesh(
        lathe([
          [0.168, POCKET_Y],
          [0.166, 0.036],
          [0.148, 0.047],
          [0.118, 0.061],
          [0.085, 0.074],
          [0.058, 0.082],
          [0.04, 0.0855],
          [0.0, 0.087],
        ]),
        coneMat,
      ),
    );
    this.rotor.add(cone);
    // Gold spokes inlaid on the cone
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU + Math.PI / 4;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.002, 0.11), this.gold);
      spoke.position.set(0.105 * Math.sin(a), 0.0672, -0.105 * Math.cos(a));
      // heading out along the radius, tilted down the cone's slope
      spoke.rotation.set(-0.37, -a, 0, 'YXZ');
      this.rotor.add(spoke);
    }

    // Turret with its cross handle
    const turret = shadowy(
      new THREE.Mesh(
        lathe(
          [
            [0.046, 0.0855],
            [0.047, 0.09],
            [0.034, 0.097],
            [0.017, 0.103],
            [0.011, 0.112],
            [0.0105, 0.124],
            [0.015, 0.129],
            [0.017, 0.135],
            [0.012, 0.141],
            [0.006, 0.145],
            [0.0, 0.1465],
          ],
          64,
        ),
        brass,
      ),
    );
    this.rotor.add(turret);
    const armGeo = new THREE.CylinderGeometry(0.0035, 0.0035, 0.118, 16).rotateZ(Math.PI / 2);
    const knobGeo = new THREE.SphereGeometry(0.0075, 20, 14);
    for (let k = 0; k < 2; k++) {
      const arm = new THREE.Mesh(armGeo, brass);
      arm.position.y = 0.122;
      arm.rotation.y = (k * Math.PI) / 2;
      arm.castShadow = true;
      this.rotor.add(arm);
      for (const s of [-1, 1]) {
        const knob = new THREE.Mesh(knobGeo, brass);
        const a = (k * Math.PI) / 2;
        knob.position.set(Math.cos(a) * 0.059 * s, 0.122, -Math.sin(a) * 0.059 * s);
        knob.castShadow = true;
        this.rotor.add(knob);
      }
    }

    // Winning-pocket glow
    const glowTex = new THREE.CanvasTexture(glowCanvas(64));
    this.glow = new THREE.Mesh(
      new THREE.RingGeometry(POCKET[0] + 0.002, RING[1], 8, 1, Math.PI / 2 - STEP / 2, STEP).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffe7a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.glow.position.y = RING_Y + 0.0012;
    this.glow.visible = false;
    this.rotor.add(this.glow);
    this.glowSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffd98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.glowSprite.scale.set(0.12, 0.12, 1);
    this.glowSprite.visible = false;
    this.group.add(this.glowSprite);

    // ---- ball
    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_R, 32, 20),
      new THREE.MeshPhysicalMaterial({ color: 0xfbf8f0, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.04 }),
    );
    this.ball.castShadow = true;
    this.group.add(this.ball);
  }

  /** Redraw the number ring (after web fonts arrive). */
  refreshText() {
    drawRotor(this.rotorCanvas, { RT, ring: RING, pocket: POCKET });
    this.rotorTex.needsUpdate = true;
  }

  /** Put the ball in a pocket with no animation. */
  rest(number, highlight = true) {
    this.spinState = null;
    this.ballRel = (POCKET_INDEX.get(number) ?? 0) * STEP;
    this.rn = REST;
    this.hop = 0;
    this.setHighlight(highlight ? number : null);
  }

  setHighlight(n) {
    if (n === null || n === undefined) {
      this.glow.visible = false;
      this.glowSprite.visible = false;
      return;
    }
    this.glow.rotation.y = -(POCKET_INDEX.get(n) ?? 0) * STEP;
    this.glow.visible = true;
    this.glowSprite.visible = true;
    this.glowAt = performance.now();
  }

  /** Animate a spin that started at `spin.startedAt` (server clock); `clockOffset` = serverNow - Date.now(). */
  spin(spin, clockOffset = 0) {
    const rand = mulberry32(spin.seed);
    const target = (POCKET_INDEX.get(spin.result) ?? 0) * STEP;
    const startRel = this.ballRel;
    const travel = norm(startRel - target) + TAU * spin.laps;
    const jitters = Array.from({ length: 4 }, () => ({ amp: (rand() - 0.5) * 0.22, freq: 2 + rand() * 4, phase: rand() * TAU }));
    this.setHighlight(null);
    this.lastTickPocket = null;
    this.hopTrend = 0;
    this.hopPeak = 0;
    this.spinState = {
      result: spin.result,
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

  /** Seconds until the ball drops, or null when no spin is running. */
  timeToLand(now = performance.now()) {
    const s = this.spinState;
    if (!s || s.landed) return null;
    return (s.start + s.landAt - now) / 1000;
  }

  update(dt, now) {
    const s = this.spinState;
    let speed = IDLE_SPEED;
    if (s) {
      const t = now - s.start;
      const k = Math.max(0, Math.min(1, 1 - t / s.duration));
      const up = Math.max(0, Math.min(1, t / 700)); // the dealer's push takes a moment
      speed = IDLE_SPEED + (SPIN_SPEED - IDLE_SPEED) * k ** 1.6 * up * up * (3 - 2 * up);
      this.updateBall(t, s);
    }
    this.wheelSpeed = speed;
    this.wheelAngle = norm(this.wheelAngle + speed * dt);
    this.rotor.rotation.y = -this.wheelAngle;

    // Ball
    const sf = surface(this.rn, this._s);
    const a = this.wheelAngle + this.ballRel;
    this.ball.position.set(sf.r * Math.sin(a), sf.y + BALL_R + this.hop + this.fretLift(sf.r), -sf.r * Math.cos(a));
    // rolling speed over whatever it is touching (bowl when out on the track, rotor once among the pockets)
    if (this.prevBallAngle !== null && dt > 0) {
      let d = a - this.prevBallAngle;
      d = ((d + Math.PI) % TAU + TAU) % TAU - Math.PI;
      const onRotor = this.rn < 0.72;
      const w = d / dt - (onRotor ? speed : 0);
      const v = Math.abs(w) * sf.r;
      this.ballSpeed += (v - this.ballSpeed) * Math.min(1, dt * 12);
      this.zone = !s || s.landed ? 'pocket' : this.rn > 0.8 ? 'track' : this.rn > 0.62 ? 'apron' : 'frets';
    }
    this.prevBallAngle = a;
    this.ball.rotation.x += this.ballSpeed * dt * 40;
    this.ball.rotation.z += this.ballSpeed * dt * 23;

    // Pocket glow pulse
    if (this.glow.visible) {
      const e = (now - this.glowAt) / 1000;
      const pulse = 0.45 + 0.25 * Math.sin(e * 5);
      this.glow.material.opacity = Math.min(1, e * 3) * pulse;
      this.glowSprite.material.opacity = Math.min(1, e * 3) * (0.5 + 0.3 * Math.sin(e * 5));
      this.glowSprite.position.copy(this.ball.position);
      this.glowSprite.position.y += 0.01;
    }
  }

  /** Among the pockets the ball rolls up and over each fret rather than through it. */
  fretLift(r) {
    if (this.rn >= 0.6) return 0;
    const f = this.ballRel / STEP - 0.5;
    const s = Math.abs(f - Math.round(f)) * STEP * r - FRET_T / 2; // gap from the ball's centre to the fret's side
    let y = BALL_R; // centre height over the pocket floor
    if (s <= 0) y = FRET_H + BALL_R;
    else if (s < BALL_R) y = Math.max(BALL_R, FRET_H + Math.sqrt(BALL_R * BALL_R - s * s));
    return Math.max(0, y - BALL_R - this.hop);
  }

  updateBall(t, s) {
    if (t >= s.landAt) {
      this.ballRel = s.target;
      this.rn = REST;
      this.hop = 0;
      if (!s.landed) {
        s.landed = true;
        this.setHighlight(s.result);
        this.onLand(s.result);
      }
      return;
    }
    const u = Math.max(0, t) / s.landAt;
    const eased = 1 - (1 - u) ** 2.7;
    let rel = s.startRel - s.travel * eased;
    let rn;
    let hop = 0;
    if (u < 0.05) {
      const k = u / 0.05;
      rn = lerp(REST, TRACK, easeInOut(k));
      hop = Math.sin(Math.PI * k) * 0.045;
    } else if (u < 0.6) {
      rn = TRACK + Math.sin(u * 60) * 0.002;
    } else if (u < 0.78) {
      const k = (u - 0.6) / 0.18;
      rn = lerp(TRACK, 0.607, k * k);
      // clips a deflector on the way down
      hop = Math.max(0, Math.sin(k * Math.PI * 2.2)) * 0.011 * (1 - k);
    } else {
      const k = (u - 0.78) / 0.22;
      const b = Math.abs(Math.sin(k * Math.PI * (3 + s.bounceSeed * 2))) * (1 - k) ** 2;
      rn = lerp(0.588, REST, easeInOut(k)) + b * 0.05;
      hop = b * 0.032;
    }
    if (u > 0.62) {
      const k = (u - 0.62) / 0.38;
      const fade = (1 - k) ** 2 * Math.sin(k * Math.PI);
      for (const j of s.jitters) rel += j.amp * fade * Math.sin(k * j.freq * TAU + j.phase);
    }

    // A strike each time the ball comes back down from a hop.
    const trend = Math.sign(hop - this.hop);
    if (trend > 0 && this.hopTrend <= 0 && this.hopPeak > 0.0015) {
      this.onHop(Math.min(1, this.hopPeak / 0.03));
      this.hopPeak = 0;
    }
    if (trend !== 0) this.hopTrend = trend;
    this.hopPeak = Math.max(this.hopPeak, hop);
    if (trend < 0 && hop < 0.0004 && this.hopPeak > 0.0015) {
      this.onHop(Math.min(1, this.hopPeak / 0.03));
      this.hopPeak = 0;
    }

    this.ballRel = rel;
    this.rn = rn;
    this.hop = hop;

    if (rn < 0.62) {
      const pocket = Math.floor(norm(rel + STEP / 2) / STEP);
      if (pocket !== this.lastTickPocket) {
        if (this.lastTickPocket !== null) this.onTick(1 - u);
        this.lastTickPocket = pocket;
      }
    }
  }
}
