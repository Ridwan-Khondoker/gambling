// Slot machine rules, shared by the server (which spins) and the browser (which draws the reels).
//
// Five reels, three rows, ten paylines. Each reel is a strip of 32 stops; a spin picks one stop
// per reel at random, and the window shows that stop and the two below it. Lines pay left to
// right from the first reel: three, four or five of a symbol in a row. The key is wild (reels
// 2-4 only) and stands in for anything but the star. Stars pay anywhere in the window, and three
// or more start free spins at the same bet, where every win pays double.

export const MACHINES = 4;
export const REELS = 5;
export const ROWS = 3;

/** The bank, left to right. Each machine is named for a cocktail and lit in its own colour. */
export const MACHINE_NAMES = ['Jack Rose', "Bee's Knees", 'Blue Moon', 'Aviation'];
export const MACHINE_COLORS = ['#ff4a6a', '#ffc94a', '#4ac8ff', '#b66bff'];

/** Symbols, lowest to highest. `pays[k]` is the win for k in a row, in line bets. */
export const SYMBOLS = {
  cherry: { name: 'Cherries', pays: [0, 0, 0, 5, 20, 60] },
  lemon: { name: 'Lemon', pays: [0, 0, 0, 5, 20, 60] },
  plum: { name: 'Plum', pays: [0, 0, 0, 8, 25, 80] },
  bell: { name: 'Bell', pays: [0, 0, 0, 10, 35, 125] },
  horseshoe: { name: 'Horseshoe', pays: [0, 0, 0, 15, 50, 175] },
  bar: { name: 'Bar', pays: [0, 0, 0, 20, 75, 250] },
  diamond: { name: 'Diamond', pays: [0, 0, 0, 30, 120, 500] },
  seven: { name: 'Seven', pays: [0, 0, 0, 50, 250, 1000] },
  key: { name: 'Key', wild: true, pays: [0, 0, 0, 0, 0, 0] },
  star: { name: 'Star', scatter: true, pays: [0, 0, 0, 0, 0, 0] },
};
export const SYMBOL_KEYS = Object.keys(SYMBOLS);
export const WILD = 'key';
export const SCATTER = 'star';

/** Stars anywhere: k stars pay SCATTER_PAYS[k] times the total bet and start FREE_SPINS[k]. */
export const SCATTER_PAYS = { 3: 2, 4: 10, 5: 50 };
export const FREE_SPINS = { 3: 8, 4: 12, 5: 20 };
export const FREE_MULT = 2;

/** Rows (0 top, 1 middle, 2 bottom) a line crosses on each reel. */
export const LINES = [
  [1, 1, 1, 1, 1],
  [0, 0, 0, 0, 0],
  [2, 2, 2, 2, 2],
  [0, 1, 2, 1, 0],
  [2, 1, 0, 1, 2],
  [1, 0, 0, 0, 1],
  [1, 2, 2, 2, 1],
  [0, 0, 1, 2, 2],
  [2, 2, 1, 0, 0],
  [1, 2, 1, 0, 1],
];

/** Total bet per spin (spread evenly over the ten lines). */
export const BET_LEVELS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];

export const STRIPS = [
  ['cherry', 'bell', 'lemon', 'plum', 'cherry', 'plum', 'bell', 'lemon', 'cherry', 'lemon', 'cherry', 'horseshoe', 'plum', 'bar', 'lemon', 'diamond', 'cherry', 'lemon', 'bar', 'seven', 'bell', 'diamond', 'horseshoe', 'lemon', 'cherry', 'plum', 'star', 'plum', 'seven', 'bar', 'bell', 'horseshoe'],
  ['diamond', 'plum', 'key', 'cherry', 'diamond', 'bar', 'lemon', 'plum', 'lemon', 'cherry', 'horseshoe', 'lemon', 'horseshoe', 'plum', 'horseshoe', 'plum', 'bar', 'cherry', 'plum', 'star', 'bell', 'seven', 'cherry', 'lemon', 'bell', 'key', 'cherry', 'bell', 'key', 'bell', 'bar', 'lemon'],
  ['plum', 'lemon', 'key', 'lemon', 'cherry', 'bar', 'seven', 'bell', 'horseshoe', 'bell', 'key', 'lemon', 'bar', 'cherry', 'horseshoe', 'plum', 'lemon', 'plum', 'key', 'plum', 'lemon', 'plum', 'cherry', 'diamond', 'bell', 'diamond', 'horseshoe', 'cherry', 'star', 'bell', 'cherry', 'bar'],
  ['lemon', 'bell', 'lemon', 'plum', 'diamond', 'bar', 'plum', 'bar', 'cherry', 'horseshoe', 'lemon', 'key', 'plum', 'cherry', 'diamond', 'cherry', 'key', 'bell', 'seven', 'cherry', 'bar', 'lemon', 'key', 'lemon', 'horseshoe', 'bell', 'cherry', 'star', 'plum', 'bell', 'plum', 'horseshoe'],
  ['bell', 'plum', 'cherry', 'diamond', 'lemon', 'bell', 'plum', 'diamond', 'horseshoe', 'seven', 'bell', 'lemon', 'bar', 'plum', 'cherry', 'bar', 'horseshoe', 'seven', 'lemon', 'cherry', 'bell', 'plum', 'lemon', 'cherry', 'lemon', 'bar', 'lemon', 'horseshoe', 'cherry', 'plum', 'cherry', 'star'],
];

/** The bets a room's limits allow (min bet / max bet from the house rules). */
export function betLevels({ minBet = 1, maxBet = 0 } = {}) {
  const ok = BET_LEVELS.filter((b) => b >= minBet && (!maxBet || b <= maxBet));
  if (ok.length) return ok;
  return [BET_LEVELS.find((b) => b >= minBet) ?? BET_LEVELS.at(-1)];
}

/** `stops[r]` is the strip index showing in reel r's top row. Returns grid[reel][row] of symbol keys. */
export function gridOf(stops) {
  return stops.map((stop, r) => {
    const strip = STRIPS[r];
    return Array.from({ length: ROWS }, (_, row) => strip[(stop + row) % strip.length]);
  });
}

/**
 * Everything a window pays at `bet`.
 * lines: [{ line (0-9), symbol, count, pay, cells: [[reel, row], ...] }]
 * scatter: { count, cells, pay, freeSpins } (count < 3 pays nothing)
 */
export function evaluate(grid, bet, mult = 1) {
  const lineBet = bet / LINES.length;
  const lines = [];
  LINES.forEach((rows, line) => {
    const symbol = grid[0][rows[0]];
    if (SYMBOLS[symbol].scatter || SYMBOLS[symbol].wild) return;
    let count = 1;
    while (count < REELS) {
      const s = grid[count][rows[count]];
      if (s !== symbol && s !== WILD) break;
      count++;
    }
    const pay = SYMBOLS[symbol].pays[count] * lineBet * mult;
    if (pay > 0) lines.push({ line, symbol, count, pay, cells: rows.slice(0, count).map((row, reel) => [reel, row]) });
  });
  const cells = [];
  grid.forEach((col, reel) => col.forEach((s, row) => s === SCATTER && cells.push([reel, row])));
  const count = cells.length;
  const scatter = { count, cells, pay: (SCATTER_PAYS[count] ?? 0) * bet * mult, freeSpins: FREE_SPINS[count] ?? 0 };
  const total = lines.reduce((t, l) => t + l.pay, 0) + scatter.pay;
  return { lines, scatter, total };
}

/**
 * The machine's exact long-run return (and a few odds), worked out from the strips.
 * Every line sees each reel's stops with the same odds, so one line's return times ten is the
 * line game; stars sit at most once per reel, so each reel shows one with odds 3 x count / 32.
 */
export function theory() {
  const freq = STRIPS.map((strip) => {
    const f = Object.fromEntries(SYMBOL_KEYS.map((k) => [k, 0]));
    for (const s of strip) f[s] += 1 / strip.length;
    return f;
  });
  let lineReturn = 0;
  let lineHit = 0;
  for (const [s, def] of Object.entries(SYMBOLS)) {
    if (def.wild || def.scatter) continue;
    let run = freq[0][s];
    for (let k = 2; k <= REELS; k++) {
      const cont = freq[k - 1][s] + freq[k - 1][WILD];
      const exactly = k < REELS ? run * cont * (1 - freq[k][s] - freq[k][WILD]) : run * cont;
      if (def.pays[k] > 0) {
        lineReturn += (exactly * def.pays[k]) / LINES.length; // per unit of total bet, one line
        lineHit += exactly;
      }
      run *= cont;
    }
  }
  let dist = [1];
  for (const strip of STRIPS) {
    const n = strip.filter((s) => s === SCATTER).length;
    const q = (ROWS * n) / strip.length;
    const next = Array(dist.length + 1).fill(0);
    dist.forEach((v, i) => {
      next[i] += v * (1 - q);
      next[i + 1] += v * q;
    });
    dist = next;
  }
  let scatterReturn = 0;
  let spinsPerSpin = 0;
  let trigger = 0;
  for (const k of Object.keys(FREE_SPINS)) {
    scatterReturn += (dist[k] ?? 0) * (SCATTER_PAYS[k] ?? 0);
    spinsPerSpin += (dist[k] ?? 0) * FREE_SPINS[k];
    trigger += dist[k] ?? 0;
  }
  const base = lineReturn * LINES.length + scatterReturn;
  const freeSpin = (FREE_MULT * base) / (1 - spinsPerSpin); // one free spin, retriggers included
  return {
    base,
    free: spinsPerSpin * freeSpin,
    rtp: base + spinsPerSpin * freeSpin,
    lineHit,
    freeSpinsOdds: 1 / trigger,
  };
}
