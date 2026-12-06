// The furniture every table in the casino is built from: felt, padded rail, gold trim, lacquered
// edge, stools, the dealer's chip rack and shoe, and playing cards. Shared by the casino floor and
// the tables you sit down at.
import * as THREE from 'three';
import { DENOMS } from './chips.js';
import { CHIP_H, CHIP_R } from './chips3d.js';
import { noiseCanvas, woodCanvas, chipSideCanvas, chipTopCanvas } from './textures.js';
import { cardFace, cardBack, stadiumNear, stadiumNearLength } from './casino-textures.js';

export const TABLE_H = 0.78; // felt height above the carpet
export const flat = (geo) => geo.rotateX(-Math.PI / 2);
export const CARD_W = 0.063;
export const CARD_H = 0.088;
const CARD_T = 0.00025; // a card's thickness: an eight-deck shoe stands about 10 cm
const PER_SLAB = 4; // cards per slab in a discard stack
const MAX_DISCARDS = 416;

/** The edge of a few cards stacked: off-white paper, a fine dark line between each card. */
function cardEdgeCanvas(cards) {
  const band = 12;
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = cards * band;
  const g = c.getContext('2d');
  for (let i = 0; i < cards; i++) {
    const l = 88 + Math.round(Math.random() * 6);
    g.fillStyle = `hsl(40, 28%, ${l}%)`;
    g.fillRect(0, i * band, 4, band);
    g.fillStyle = 'rgba(70, 55, 40, 0.4)';
    g.fillRect(0, i * band + band - 2, 4, 2);
  }
  // the slab's own bottom sits a touch in shadow
  g.fillStyle = 'rgba(40, 30, 20, 0.35)';
  g.fillRect(0, c.height - 3, 4, 3);
  return c;
}

// Baccarat: a stadium, straight half-length A, end radius RR, seven places round the near side.
export const BAC = { A: 0.68, RR: 0.66 };
export const BAC_BOX = { x0: -BAC.A - BAC.RR, x1: BAC.A + BAC.RR, z0: -BAC.RR, z1: BAC.RR, r: BAC.RR };
export function bacPlaces() {
  const track = BAC.RR - 0.17;
  const len = stadiumNearLength(BAC.A, track);
  return Array.from({ length: 7 }, (_, i) => stadiumNear(BAC.A, track, (len * (i + 0.5)) / 7));
}

/** Where a bet sits in a baccarat place: Player nearest the player, then Banker, then Tie toward the middle. */
const BAC_SPOT_DEPTH = { player: 0, banker: -0.105, tie: -0.2 };
export function bacSpot(place, key, out = { x: 0, z: 0 }) {
  const d = BAC_SPOT_DEPTH[key] ?? 0;
  out.x = place.x + place.nx * d;
  out.z = place.z + place.nz * d;
  return out;
}
/** Turn that faces a place's lettering (and chip tops) to the player sitting there. */
export const placeYaw = (place) => Math.atan2(place.nx, place.nz);

/**
 * The dealer's two card boxes (Banker on the left, Player on the right, as the players see them).
 * The first two cards sit side by side; a third lies sideways on the outer end.
 */
export function bacCardSpot(side, i, scale = 1) {
  const cx = side === 'banker' ? -0.24 : 0.24;
  const out = side === 'banker' ? -1 : 1;
  const half = (CARD_W / 2 + 0.006) * scale;
  // the pair sits a little toward the middle so a third card, laid sideways on the outer end, stays in the box
  const c = cx - out * 0.028 * scale;
  if (i < 2) return { x: c + (i === 0 ? -half : half), z: -0.33, yaw: 0 };
  return { x: c + out * (2 * half + 0.006 + (CARD_H / 2) * scale), z: -0.33, yaw: Math.PI / 2 };
}

// Blackjack: an arc of radius R round the dealer's spot (0, 0), cut by the dealer's straight edge at
// z = -D. Seven betting circles on radius CIRCLE, seat 0 (first base, on the dealer's left) at +x.
export const BJ = { R: 1.0, D: 0.16, CIRCLE: 0.76, INS: 0.5425 };
export const BJ_BOX = { x0: -BJ.R, x1: BJ.R, z0: -BJ.D, z1: BJ.R };
/** Seat `s` seen from the dealer: its angle, the way out to the player (u), the player's right (r), and the turn that faces them. */
export function bjSeat(s) {
  const th = Math.PI / 2 - 1.1 + (s * 2.2) / 6;
  const ux = Math.cos(th);
  const uz = Math.sin(th);
  return { th, ux, uz, rx: uz, rz: -ux, yaw: Math.atan2(ux, uz) };
}
export const BJ_SEAT_ANGLES = Array.from({ length: 7 }, (_, s) => bjSeat(s).th);
/** How far hand k of n (after splits) sits to its player's right of the middle of the seat. */
export const bjHandOffset = (k, n) => (k - (n - 1) / 2) * (n > 3 ? 0.085 : n > 2 ? 0.1 : 0.12);
/** Card j of hand k (of n) in a seat: dealt just inside the betting circle, each card up and to the right of the last. */
export function bjCardSpot(seat, k, n, j, scale = 1) {
  const a = bjSeat(seat);
  const d = 0.6 - j * 0.024 * scale;
  const side = bjHandOffset(k, n) + j * 0.018 * scale;
  return { x: a.ux * d + a.rx * side, z: a.uz * d + a.rz * side, yaw: a.yaw };
}
/** The chips of hand k (of n): in the betting circle, side by side once a hand is split. */
export function bjChipSpot(seat, k = 0, n = 1) {
  const a = bjSeat(seat);
  const side = n > 1 ? (k - (n - 1) / 2) * 0.09 : 0;
  return { x: a.ux * BJ.CIRCLE + a.rx * side, z: a.uz * BJ.CIRCLE + a.rz * side };
}
/** Insurance chips: on the insurance line in front of the seat. */
export function bjInsuranceSpot(seat) {
  const a = bjSeat(seat);
  return { x: a.ux * BJ.INS + a.rx * 0.05, z: a.uz * BJ.INS + a.rz * 0.05 };
}
/** The dealer's cards: a row in front of the rack, centred on however many there are. */
export const BJ_DEALER_Z = 0.13;
export function bjDealerSpot(j, n, scale = 1) {
  return { x: (j - (Math.max(2, n) - 1) / 2) * 0.068 * scale, z: BJ_DEALER_Z, yaw: 0 };
}

// ------------------------------------------------------------------ outlines (lists of [x, z])

export function rrPoints(b, off = 0, seg = 10) {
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

/** The blackjack table's outline, grown by `off`; the dealer's straight edge closes it. */
export function bjPoints(off = 0, seg = 72) {
  const R = BJ.R + off;
  const d = BJ.D + off;
  const t0 = Math.asin(d / R);
  const pts = [];
  for (let i = 0; i <= seg; i++) {
    const th = -t0 + (i / seg) * (Math.PI + 2 * t0);
    pts.push([R * Math.cos(th), R * Math.sin(th)]);
  }
  return pts;
}

/** A band along the blackjack arc between radii r1 and r2, ending at the dealer's edge z = -cut. */
export function bjBand(r1, r2, cut = BJ.D, seg = 72) {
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
export function toShape(pts, holes = []) {
  const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
  return s;
}

export function planarUV(geo, b) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - b.x0) / (b.x1 - b.x0), 1 - (pos.getZ(i) - b.z0) / (b.z1 - b.z0));
  uv.needsUpdate = true;
  return geo;
}

export class CasinoKit {
  constructor(aniso = 4) {
    this.aniso = aniso;
    this.cardMats = new Map();
    this.buildMaterials();
  }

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

  /** The material for a card: 'back', or rank + suit like '10h' or 'Qs'. */
  cardMat(code) {
    let m = this.cardMats.get(code);
    if (!m) {
      const canvas = code === 'back' ? cardBack() : cardFace(code.slice(0, -1), code.slice(-1));
      m = new THREE.MeshStandardMaterial({ map: this.tex(canvas), roughness: 0.45, alphaTest: 0.5, side: THREE.DoubleSide });
      m.userData.code = code;
      this.cardMats.set(code, m);
    }
    return m;
  }

  /** A card lying face up on the felt (its top toward -z). */
  card(code) {
    this.cardGeo ??= flat(new THREE.PlaneGeometry(CARD_W, CARD_H));
    const mesh = new THREE.Mesh(this.cardGeo, this.cardMat(code));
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

  /**
   * The dealer's discard holder: a clear acrylic tray, low at the players' end (+z), with the used
   * cards stacked in it face down, never quite square. `setCount(n)` restacks it to n cards;
   * `topY()` is the height the next card lands at. Cards are `scale` times life size, like the table's.
   */
  discardHolder(scale = 1.3) {
    const W = CARD_W * scale;
    const D = CARD_H * scale;
    const g = new THREE.Group();
    const t = 0.004;
    const inner = { w: W + 0.01, d: D + 0.01 };
    const wallH = 0.05;
    this.acrylic ??= new THREE.MeshPhysicalMaterial({
      color: 0xd6e6f0,
      transparent: true,
      opacity: 0.13,
      roughness: 0.06,
      clearcoat: 1,
      depthWrite: false,
    });
    const slab = (w, h, d, x, y, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.acrylic);
      m.position.set(x, y, z);
      m.renderOrder = 3;
      g.add(m);
    };
    slab(inner.w + 2 * t, t, inner.d + 2 * t, 0, t / 2, 0); // base
    slab(inner.w + 2 * t, wallH, t, 0, t + wallH / 2, -inner.d / 2 - t / 2); // the dealer's end
    slab(t, wallH, inner.d + 2 * t, -inner.w / 2 - t / 2, t + wallH / 2, 0);
    slab(t, wallH, inner.d + 2 * t, inner.w / 2 + t / 2, t + wallH / 2, 0);
    slab(inner.w + 2 * t, 0.018, t, 0, t + 0.009, inner.d / 2 + t / 2); // a low lip at the players' end

    // the stack: slabs of a few cards each, every one a hair off square
    this.cardEdgeMat ??= new THREE.MeshStandardMaterial({ map: this.tex(cardEdgeCanvas(PER_SLAB)), roughness: 0.82 });
    this.cardTopMat ??= new THREE.MeshStandardMaterial({ color: 0xf1ebdf, roughness: 0.7 });
    const geo = new THREE.BoxGeometry(W, PER_SLAB * CARD_T, D);
    const e = this.cardEdgeMat;
    const tp = this.cardTopMat;
    const stack = new THREE.InstancedMesh(geo, [e, e, tp, tp, e, e], Math.ceil(MAX_DISCARDS / PER_SLAB));
    stack.castShadow = true;
    stack.receiveShadow = true;
    stack.count = 0;
    g.add(stack);
    const top = this.card('back');
    top.scale.setScalar(scale);
    top.castShadow = true;
    top.visible = false;
    g.add(top);

    const floor = t;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    // the same small slips every time the stack is rebuilt
    const jitter = (i, k) => {
      const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
      return (x - Math.floor(x)) * 2 - 1;
    };
    let count = -1;
    let timer = null;
    const holder = {
      group: g,
      count: 0,
      landing: 0, // performance.now() when cards on their way in land
      /** Restack to n cards; with `anim`, a growing stack waits for the cards in flight to land. */
      set(n, anim) {
        clearTimeout(timer);
        const wait = holder.landing - performance.now();
        if (anim && n > count && wait > 0) timer = setTimeout(() => holder.setCount(n), wait);
        else holder.setCount(n);
      },
      setCount(n) {
        n = Math.max(0, Math.min(MAX_DISCARDS, Math.round(n)));
        if (n === count) return;
        count = n;
        holder.count = n;
        const slabs = Math.ceil(n / PER_SLAB);
        let yaw = 0;
        let ox = 0;
        let oz = 0;
        for (let i = 0; i < slabs; i++) {
          const cards = Math.min(PER_SLAB, n - i * PER_SLAB);
          ox = jitter(i, 1) * 0.0022;
          oz = jitter(i, 2) * 0.0022;
          yaw = jitter(i, 3) * 0.03;
          q.setFromAxisAngle(up, yaw);
          pos.set(ox, floor + (i * PER_SLAB + cards / 2) * CARD_T, oz);
          s.set(1, cards / PER_SLAB, 1);
          stack.setMatrixAt(i, m.compose(pos, q, s));
        }
        stack.count = slabs;
        stack.instanceMatrix.needsUpdate = true;
        stack.computeBoundingSphere();
        top.visible = n > 0;
        top.position.set(ox, floor + n * CARD_T + 0.0002, oz);
        top.rotation.y = yaw;
      },
      topY() {
        return floor + Math.max(0, count) * CARD_T;
      },
    };
    holder.setCount(0);
    return holder;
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

  /** Redraw card faces once the web fonts are in. */
  refreshCards() {
    for (const m of this.cardMats.values()) {
      const code = m.userData.code;
      m.map.image = code === 'back' ? cardBack() : cardFace(code.slice(0, -1), code.slice(-1));
      m.map.needsUpdate = true;
    }
  }
}
