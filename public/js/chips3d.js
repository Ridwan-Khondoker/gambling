// Casino chips as 3D objects: shared geometry, per-denomination materials,
// stacks for bets, and loose chips for the win fountain.
import * as THREE from 'three';
import { DENOMS } from './chips.js';
import { shortChips } from './bets.js';
import { chipTopCanvas, chipSideCanvas, rng } from './textures.js';

export const CHIP_R = 0.043;
export const CHIP_H = 0.0078;
const MAX_STACK = 12;

/** Chips that make up `amount`, biggest first (bottom of the stack), capped for height. */
export function breakdown(amount) {
  const out = [];
  let left = amount;
  for (let i = DENOMS.length - 1; i >= 0 && out.length < 40; i--) {
    const d = DENOMS[i];
    while (left >= d.value && out.length < 40) {
      out.push(d);
      left -= d.value;
    }
  }
  if (!out.length) out.push(DENOMS[0]);
  return out.slice(0, MAX_STACK);
}

export class ChipKit {
  constructor(anisotropy = 4) {
    this.anisotropy = anisotropy;
    this.geo = new THREE.CylinderGeometry(CHIP_R, CHIP_R, CHIP_H, 56, 1);
    this.sides = new Map();
    this.tops = new Map();
  }

  tex(canvas) {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = this.anisotropy;
    return t;
  }

  side(d) {
    let m = this.sides.get(d.value);
    if (!m) {
      const map = this.tex(chipSideCanvas(d));
      map.wrapS = THREE.RepeatWrapping;
      m = new THREE.MeshPhysicalMaterial({ map, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.35 });
      this.sides.set(d.value, m);
    }
    return m;
  }

  top(d, label = shortChips(d.value)) {
    const id = `${d.value}:${label}`;
    let m = this.tops.get(id);
    if (!m) {
      m = new THREE.MeshPhysicalMaterial({ map: this.tex(chipTopCanvas(d, label)), roughness: 0.38, clearcoat: 0.4, clearcoatRoughness: 0.3 });
      this.tops.set(id, m);
    }
    return m;
  }

  /** Throw away cached faces (after the web fonts load) so new chips get crisp lettering. */
  refreshText() {
    for (const [id, m] of this.tops) {
      const [v, label] = id.split(':');
      const d = DENOMS.find((x) => x.value === Number(v));
      m.map.image = chipTopCanvas(d, label);
      m.map.needsUpdate = true;
    }
  }

  mesh(d, label) {
    const top = this.top(d, label);
    const m = new THREE.Mesh(this.geo, [this.side(d), top, top]);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  /**
   * Fill `group` with a stack for `amount`: the fewest chips that make it up, biggest at the bottom,
   * each showing its own value (so five 5s become one 25 only once they add up to it).
   * `yaw` turns the top chip so its lettering faces the camera. Returns the chip meshes, bottom first.
   */
  fill(group, amount, { yaw = Math.PI / 2, seed = 1 } = {}) {
    const list = breakdown(amount);
    const r = rng(seed);
    const chips = list.map((d, i) => {
      const top = i === list.length - 1;
      const m = this.mesh(d);
      m.position.set((r() - 0.5) * 0.0026, CHIP_H / 2 + i * CHIP_H + 0.0004, (r() - 0.5) * 0.0026);
      m.rotation.y = top ? yaw + (r() - 0.5) * 0.25 : r() * Math.PI * 2;
      m.userData.restY = m.position.y;
      group.add(m);
      return m;
    });
    return chips;
  }

  height(amount) {
    return breakdown(amount).length * CHIP_H;
  }
}
