// Shared roulette rules: imported by the server (authoritative settlement)
// and by the browser (board layout, hover hints). Single-zero European wheel.

export const WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10,
  5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

export const RED_NUMBERS = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

export function colorOf(n) {
  if (n === 0) return 'green';
  return RED_NUMBERS.has(n) ? 'red' : 'black';
}

// Payout odds (x:1) per bet type.
export const PAYOUTS = {
  straight: 35,
  split: 17,
  street: 11,
  trio: 11,
  corner: 8,
  firstfour: 8,
  sixline: 5,
  dozen: 2,
  column: 2,
  red: 1,
  black: 1,
  odd: 1,
  even: 1,
  low: 1,
  high: 1,
};

export const EVEN_MONEY = new Set(['red', 'black', 'odd', 'even', 'low', 'high']);

// Number grid: 12 columns (c = 0..11) x 3 rows (r = 0 top .. 2 bottom).
// Top row holds 3, 6, 9 ... 36; bottom row holds 1, 4, 7 ... 34.
export const numAt = (c, r) => 3 * c + (3 - r);

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

const TYPE_NAMES = {
  straight: 'Straight',
  split: 'Split',
  street: 'Street',
  trio: 'Trio',
  corner: 'Corner',
  firstfour: 'First Four',
  sixline: 'Six Line',
};

function buildBetTable() {
  const table = new Map();
  const add = (type, numbers, key, label) => {
    const nums = [...numbers].sort((a, b) => a - b);
    const k = key ?? `${type}:${nums.join('-')}`;
    const name = label ?? `${TYPE_NAMES[type]} ${nums.join('/')}`;
    table.set(k, { key: k, type, numbers: nums, payout: PAYOUTS[type], label: name });
  };

  // Straight ups
  for (let n = 0; n <= 36; n++) add('straight', [n], undefined, `Straight ${n}`);

  for (let c = 0; c < 12; c++) {
    for (let r = 0; r < 3; r++) {
      // Horizontal split (same row, next column)
      if (c < 11) add('split', [numAt(c, r), numAt(c + 1, r)]);
      // Vertical split (same column, next row down)
      if (r < 2) add('split', [numAt(c, r), numAt(c, r + 1)]);
      // Corner
      if (c < 11 && r < 2) {
        add('corner', [numAt(c, r), numAt(c + 1, r), numAt(c, r + 1), numAt(c + 1, r + 1)]);
      }
    }
    const streetNums = [numAt(c, 0), numAt(c, 1), numAt(c, 2)];
    add('street', streetNums, undefined, `Street ${Math.min(...streetNums)}–${Math.max(...streetNums)}`);
    if (c < 11) {
      const six = [...streetNums, numAt(c + 1, 0), numAt(c + 1, 1), numAt(c + 1, 2)];
      add('sixline', six, undefined, `Six Line ${Math.min(...six)}–${Math.max(...six)}`);
    }
  }

  // Zero bets
  add('split', [0, 1]);
  add('split', [0, 2]);
  add('split', [0, 3]);
  add('trio', [0, 1, 2]);
  add('trio', [0, 2, 3]);
  add('firstfour', [0, 1, 2, 3], undefined, 'First Four 0/1/2/3');

  // Outside bets
  add('dozen', range(1, 12), 'dozen:1', '1st 12');
  add('dozen', range(13, 24), 'dozen:2', '2nd 12');
  add('dozen', range(25, 36), 'dozen:3', '3rd 12');
  // Column 1 = bottom row (1, 4, 7 ...), column 3 = top row (3, 6, 9 ...)
  for (let col = 1; col <= 3; col++) {
    add('column', range(1, 36).filter((n) => (n - col) % 3 === 0), `column:${col}`, `Column ${col}`);
  }
  add('red', [...RED_NUMBERS], 'red', 'Red');
  add('black', range(1, 36).filter((n) => !RED_NUMBERS.has(n)), 'black', 'Black');
  add('odd', range(1, 36).filter((n) => n % 2 === 1), 'odd', 'Odd');
  add('even', range(1, 36).filter((n) => n % 2 === 0), 'even', 'Even');
  add('low', range(1, 18), 'low', '1 to 18');
  add('high', range(19, 36), 'high', '19 to 36');

  return table;
}

export const BETS = buildBetTable();

/**
 * Amount returned to the player for a single bet (stake included).
 * 0 means the stake is lost.
 */
export function betReturn(key, amount, result, { laPartage = false } = {}) {
  const bet = BETS.get(key);
  if (!bet) return 0;
  if (bet.numbers.includes(result)) return amount * (bet.payout + 1);
  if (laPartage && result === 0 && EVEN_MONEY.has(bet.type)) return Math.floor(amount / 2);
  return 0;
}

export function formatChips(n) {
  return Math.round(n).toLocaleString('en-US');
}

export function shortChips(n) {
  const abs = Math.abs(n);
  const trim = (v) => v.toFixed(1).replace(/\.0$/, '');
  if (abs >= 1e9) return `${trim(n / 1e9)}B`;
  if (abs >= 1e6) return `${trim(n / 1e6)}M`;
  if (abs >= 1e4) return `${Math.round(n / 1e3)}K`;
  if (abs >= 1e3) return `${trim(n / 1e3)}K`;
  return String(n);
}
