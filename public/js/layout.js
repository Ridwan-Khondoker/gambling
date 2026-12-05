// Geometry of the betting layout, in layout units (the felt is printed from
// this, taps are resolved against it and chips are stacked on its anchors).
//
//   x runs along the table: zero at x = M, then 12 number columns, then "2 to 1".
//   y runs across it: top row (3, 6, 9 ...) at the far side, then the 1, 4, 7 row,
//   then the dozens, then the even-money bets nearest the player.
import { BETS, colorOf, numAt } from './bets.js';

export const M = 8; // outer margin
export const L = 62; // column width
export const S = 74; // row height
export const DZ = 52; // dozens strip
export const OUT = 54; // even-money strip
export const W = 14 * L + 2 * M;
export const H = 3 * S + DZ + OUT + 2 * M;
export const X0 = M + L; // first number column

/** Number cells (including zero) for drawing and highlights. */
export const cells = [];
/** Outside-bet boxes: columns, dozens, even money. */
export const boxes = [];
/** Where chips sit for each bet key. */
export const anchors = new Map();
/** Small hotspots for splits, corners, streets, six lines (later ones win). */
const hot = [];
/** Large hotspots: straights and outside bets. */
const big = [];

function addHot(key, x, y, w, h) {
  hot.push({ key, x: x - w / 2, y: y - h / 2, w, h });
  anchors.set(key, { x, y });
}

// ---- zero
cells.push({ n: 0, x: M, y: M, w: L, h: 3 * S, color: 'green' });
big.push({ key: 'straight:0', x: M, y: M, w: L * 0.86, h: 3 * S });
anchors.set('straight:0', { x: M + L / 2 + 4, y: M + 1.5 * S }); // on the 0 (drawn a touch right of centre in the pointed cell)

// ---- numbers
for (let c = 0; c < 12; c++) {
  for (let r = 0; r < 3; r++) {
    const n = numAt(c, r);
    const x = X0 + c * L;
    const y = M + r * S;
    cells.push({ n, x, y, w: L, h: S, color: colorOf(n) });
    big.push({ key: `straight:${n}`, x, y, w: L, h: S });
    anchors.set(`straight:${n}`, { x: x + L / 2, y: y + S / 2 });
  }
}

// ---- columns (2 to 1)
for (let r = 0; r < 3; r++) {
  const key = `column:${3 - r}`;
  const x = X0 + 12 * L;
  const y = M + r * S;
  boxes.push({ key, x, y, w: L, h: S, label: '2 to 1', small: true });
  big.push({ key, x, y, w: L, h: S });
  anchors.set(key, { x: x + L / 2, y: y + S / 2 });
}

// ---- dozens
const DZ_Y = M + 3 * S;
['1st 12', '2nd 12', '3rd 12'].forEach((label, i) => {
  const key = `dozen:${i + 1}`;
  const x = X0 + i * 4 * L;
  boxes.push({ key, x, y: DZ_Y, w: 4 * L, h: DZ, label });
  big.push({ key, x, y: DZ_Y, w: 4 * L, h: DZ });
  anchors.set(key, { x: x + 2 * L, y: DZ_Y + DZ / 2 });
});

// ---- even money
const OUT_Y = DZ_Y + DZ;
[
  ['low', '1 – 18'],
  ['even', 'EVEN'],
  ['red', null],
  ['black', null],
  ['odd', 'ODD'],
  ['high', '19 – 36'],
].forEach(([key, label], i) => {
  const x = X0 + i * 2 * L;
  boxes.push({ key, x, y: OUT_Y, w: 2 * L, h: OUT, label, diamond: label ? null : key });
  big.push({ key, x, y: OUT_Y, w: 2 * L, h: OUT });
  anchors.set(key, { x: x + L, y: OUT_Y + OUT / 2 });
});

// ---- inside combinations
const eW = L * 0.3;
const eH = S * 0.3;
for (let c = 0; c < 12; c++) {
  for (let r = 0; r < 3; r++) {
    const n = numAt(c, r);
    if (c < 11) addHot(`split:${n}-${numAt(c + 1, r)}`, X0 + (c + 1) * L, M + (r + 0.5) * S, eW, S * 0.56);
    if (r < 2) {
      const b = numAt(c, r + 1);
      addHot(`split:${Math.min(n, b)}-${Math.max(n, b)}`, X0 + (c + 0.5) * L, M + (r + 1) * S, L * 0.56, eH);
    }
    if (c < 11 && r < 2) {
      const nums = [numAt(c, r), numAt(c + 1, r), numAt(c, r + 1), numAt(c + 1, r + 1)].sort((p, q) => p - q);
      addHot(`corner:${nums.join('-')}`, X0 + (c + 1) * L, M + (r + 1) * S, eW * 1.1, eH * 1.1);
    }
  }
  const street = [numAt(c, 2), numAt(c, 1), numAt(c, 0)];
  addHot(`street:${street.join('-')}`, X0 + (c + 0.5) * L, M + 3 * S, L * 0.56, eH);
  if (c < 11) {
    const six = [...street, numAt(c + 1, 2), numAt(c + 1, 1), numAt(c + 1, 0)].sort((p, q) => p - q);
    addHot(`sixline:${six.join('-')}`, X0 + (c + 1) * L, M + 3 * S, eW * 1.1, eH * 1.1);
  }
}
addHot('split:0-3', X0, M + 0.5 * S, eW, S * 0.56);
addHot('split:0-2', X0, M + 1.5 * S, eW, S * 0.56);
addHot('split:0-1', X0, M + 2.5 * S, eW, S * 0.56);
addHot('trio:0-2-3', X0, M + S, eW * 1.1, eH * 1.1);
addHot('trio:0-1-2', X0, M + 2 * S, eW * 1.1, eH * 1.1);
addHot('firstfour:0-1-2-3', X0, M + 3 * S, eW * 1.1, eH * 1.1);

for (const key of anchors.keys()) if (!BETS.has(key)) console.warn('Layout spot without bet', key);

const inside = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/** The bet under a point on the layout, or null. `slop` widens the small hotspots for touch. */
export function hitTest(x, y, slop = 1) {
  for (let i = hot.length - 1; i >= 0; i--) {
    const h = hot[i];
    const r = slop === 1 ? h : { x: h.x - (h.w * (slop - 1)) / 2, y: h.y - (h.h * (slop - 1)) / 2, w: h.w * slop, h: h.h * slop };
    if (inside(r, x, y)) return h.key;
  }
  for (const b of big) if (inside(b, x, y)) return b.key;
  return null;
}

/** Rectangles to light up for a bet: the numbers it covers, or its own box for outside bets. */
export function coverage(key) {
  const bet = BETS.get(key);
  if (!bet) return [];
  const box = boxes.find((b) => b.key === key);
  const nums = bet.numbers.map((n) => cells.find((c) => c.n === n)).filter(Boolean);
  return box ? [box, ...nums] : nums;
}
