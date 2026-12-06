import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STRIPS,
  LINES,
  BET_LEVELS,
  FREE_MULT,
  MACHINE_NAMES,
  betLevels,
  gridOf,
  evaluate,
  theory,
} from '../public/js/slots-rules.js';
import { Room } from '../server/room.js';

/** A small seeded generator, so searches and the simulation give the same answer every run. */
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

/** Stops whose window passes `pred(grid, result at a bet of 100)`. */
function findStops(pred, seed = 1) {
  const rnd = mulberry32(seed);
  for (let i = 0; i < 500_000; i++) {
    const stops = STRIPS.map((s) => Math.floor(rnd() * s.length));
    const grid = gridOf(stops);
    if (pred(grid, evaluate(grid, 100))) return stops;
  }
  throw new Error('no such stops');
}
const WIN = findStops((g, r) => r.total > 0 && r.scatter.count < 3 && r.lines.length === 1);
const LOSE = findStops((g, r) => r.total === 0);
const STARS3 = findStops((g, r) => r.scatter.count === 3 && r.lines.length === 0);
const pays = (stops, bet, mult = 1) => evaluate(gridOf(stops), bet, mult).total;

/** A room whose machines show `queue` stops in order, then `fallback` (or random ones). */
function slotRoom({ queue = [], fallback = null, minGapMs = 0, settings = {} } = {}) {
  const q = [...queue];
  const room = new Room('SL001', {
    settings: { startingChips: 10_000, ...settings },
    timings: { spinMs: 5, resultsMs: 5, payoutMs: 5, hostGraceMs: 50 },
    slots: { stops: () => (q.length ? q.shift() : fallback), minGapMs },
  });
  room.queue = q;
  return room;
}

function seat(room, ...names) {
  return names.map((n) => {
    const p = room.addPlayer(n);
    room.connect(p.id);
    room.sit(p.id, 'slots');
    return p;
  });
}

// filler columns that start nothing: reel 2 never matches reel 1 and has no key
const quiet = () => [
  ['bell', 'cherry', 'horseshoe'],
  ['plum', 'cherry', 'seven'],
  ['lemon', 'cherry', 'bar'],
  ['bell', 'lemon', 'plum'],
  ['diamond', 'bar', 'bell'],
];

// ------------------------------------------------------------------ rules

test('the machine returns about 96%: exact figure from the strips, and a seeded simulation agrees', () => {
  const t = theory();
  assert.ok(t.rtp > 0.94 && t.rtp < 0.97, `rtp ${t.rtp}`);
  assert.ok(t.freeSpinsOdds > 100 && t.freeSpinsOdds < 200, `free spins 1 in ${t.freeSpinsOdds}`);
  assert.equal(STRIPS.length, 5);
  for (const s of STRIPS) assert.equal(s.length, 32);
  assert.equal(LINES.length, 10);

  const rnd = mulberry32(2026);
  const roll = () => STRIPS.map((s) => Math.floor(rnd() * s.length));
  const bet = 100;
  let wagered = 0;
  let paid = 0;
  for (let i = 0; i < 200_000; i++) {
    wagered += bet;
    const r = evaluate(gridOf(roll()), bet);
    paid += r.total;
    let left = r.scatter.freeSpins;
    while (left > 0) {
      left -= 1;
      const f = evaluate(gridOf(roll()), bet, FREE_MULT);
      paid += f.total;
      left += f.scatter.freeSpins;
    }
  }
  const sim = paid / wagered;
  assert.ok(Math.abs(sim - t.rtp) < 0.03, `simulated ${sim.toFixed(4)} vs ${t.rtp.toFixed(4)}`);
});

test('lines pay left to right from the first reel; the key stands in; stars pay anywhere', () => {
  // three cherries across the middle: 5 line bets (a line bet is a tenth of the bet)
  let g = quiet();
  let r = evaluate(g, 100);
  assert.equal(r.lines.length, 1);
  assert.deepEqual(r.lines[0], { line: 0, symbol: 'cherry', count: 3, pay: 50, cells: [[0, 1], [1, 1], [2, 1]] });
  assert.equal(r.total, 50);
  assert.equal(r.scatter.count, 0);

  // a key in the middle of the run, and a fourth cherry: the four-count pays
  g = quiet();
  g[2][1] = 'key';
  g[3][1] = 'cherry';
  r = evaluate(g, 100);
  assert.equal(r.lines[0].count, 4);
  assert.equal(r.lines[0].pay, 200);

  // five sevens on the top line: 1,000 line bets
  g = quiet();
  for (let reel = 0; reel < 5; reel++) g[reel][0] = 'seven';
  r = evaluate(g, 10);
  const top = r.lines.find((l) => l.line === 1);
  assert.equal(top.count, 5);
  assert.equal(top.pay, 1000);

  // a line can't start with a key or a star
  for (const first of ['key', 'star']) {
    g = quiet();
    g[0][1] = first;
    r = evaluate(g, 100);
    assert.equal(r.lines.length, 0, first);
  }

  // three stars anywhere: twice the bet and eight free spins; doubled in free spins
  g = quiet();
  g[0][0] = 'star';
  g[2][2] = 'star';
  g[4][1] = 'star';
  r = evaluate(g, 100);
  assert.equal(r.scatter.count, 3);
  assert.equal(r.scatter.pay, 200);
  assert.equal(r.scatter.freeSpins, 8);
  assert.equal(evaluate(g, 100, FREE_MULT).total, (200 + 50) * 2);
  g[1][0] = 'star';
  assert.equal(evaluate(g, 100).scatter.freeSpins, 12);

  // bets follow the house rules
  assert.deepEqual(betLevels({ minBet: 1, maxBet: 0 }), BET_LEVELS);
  assert.deepEqual(betLevels({ minBet: 50, maxBet: 500 }), [50, 100, 200, 500]);
  assert.deepEqual(betLevels({ minBet: 7000, maxBet: 0 }), [5000]);
});

// ------------------------------------------------------------------ at the machine

test('a spin takes the bet and pays the win at once; stats move; everyone sees the last spin', () => {
  const room = slotRoom({ queue: [WIN, LOSE] });
  const [ana] = seat(room, 'Ana');
  assert.equal(ana.at, 'slots');
  assert.equal(ana.seat, 1);

  const { spin } = room.slots.spin(ana.id, 100);
  const won = pays(WIN, 100);
  assert.ok(won > 0);
  assert.equal(ana.chips, 10_000 - 100 + won);
  assert.deepEqual(spin.stops, WIN);
  assert.equal(spin.total, won);
  assert.equal(spin.bet, 100);
  assert.equal(spin.seat, 1);
  assert.equal(spin.free, null);
  assert.equal(spin.trigger, 0);
  assert.equal(spin.freeLeft, 0);
  assert.equal(ana.stats.spins, 1);
  assert.equal(ana.stats.wins, 1);
  assert.equal(ana.stats.net, won - 100);

  const next = room.slots.spin(ana.id, '200').spin;
  assert.ok(next.id > spin.id);
  assert.equal(next.total, 0);
  assert.equal(ana.chips, 10_000 - 100 + won - 200);
  assert.equal(ana.stats.spins, 2);
  assert.equal(ana.stats.wins, 1);

  const snap = room.snapshot();
  assert.equal(snap.slots.machines.length, 4);
  assert.equal(snap.slots.machines[1].playerId, ana.id);
  assert.equal(snap.slots.machines[1].spin.id, next.id);
  assert.equal(snap.slots.machines[0].playerId, null);
  assert.equal(snap.players[0].freeSpins, 0);
  assert.equal(snap.slots.spinsTotal, 2);
  room.destroy();
});

test('spins need a seat, a listed bet, the chips, and the reels to have stopped', () => {
  const room = slotRoom({ settings: { maxBet: 500 } });
  const ana = room.addPlayer('Ana');
  room.connect(ana.id);
  assert.throws(() => room.slots.spin(ana.id, 100), /Take a seat at a slot machine first/);
  room.sit(ana.id, 'slots');
  assert.throws(() => room.slots.spin(ana.id, 123), /Pick one of the machine's bets/);
  assert.throws(() => room.slots.spin(ana.id, 1000), /Pick one of the machine's bets/, 'over the max bet');
  ana.chips = 30;
  assert.throws(() => room.slots.spin(ana.id, 50), /Not enough chips for that bet/);
  assert.equal(ana.chips, 30);
  room.destroy();

  const slow = slotRoom({ minGapMs: 700 });
  const [ben] = seat(slow, 'Ben');
  slow.slots.spin(ben.id, 10);
  const chips = ben.chips;
  assert.throws(() => slow.slots.spin(ben.id, 10), /The reels are still spinning/);
  assert.equal(ben.chips, chips, 'the refused spin cost nothing');
  slow.destroy();
});

test('three stars start free spins at the same bet: no charge, wins doubled, a retrigger adds more', () => {
  const room = slotRoom({ queue: [STARS3, WIN, STARS3], fallback: LOSE });
  const [ana] = seat(room, 'Ana');
  const name = MACHINE_NAMES[ana.seat];

  let { spin } = room.slots.spin(ana.id, 100);
  const triggerPay = pays(STARS3, 100);
  assert.equal(spin.trigger, 8);
  assert.equal(spin.freeLeft, 8);
  assert.equal(spin.free, null);
  assert.equal(ana.chips, 10_000 - 100 + triggerPay);
  assert.equal(room.snapshot().slots.machines[ana.seat].free.left, 8);
  assert.equal(room.snapshot().players[0].freeSpins, 8);
  assert.ok(room.log.some((l) => l.text === `Ana hit 8 free spins on ${name}.`));

  // the bet asked for is ignored: free spins play at 100 and pay double
  let chips = ana.chips;
  spin = room.slots.spin(ana.id, 5000).spin;
  assert.equal(spin.bet, 100);
  assert.deepEqual(spin.free, { no: 1, of: 8 });
  assert.equal(spin.freeLeft, 7);
  assert.equal(spin.total, pays(WIN, 100) * 2);
  assert.equal(ana.chips, chips + spin.total);
  let won = spin.total;

  // stars again during free spins: eight more
  chips = ana.chips;
  spin = room.slots.spin(ana.id, 100).spin;
  assert.deepEqual(spin.free, { no: 2, of: 8 });
  assert.equal(spin.trigger, 8);
  assert.equal(spin.freeLeft, 14);
  assert.equal(spin.total, triggerPay * 2);
  assert.equal(ana.chips, chips + spin.total);
  won += spin.total;
  assert.ok(room.log.some((l) => l.text === `Ana won 8 more free spins on ${name}.`));

  // play the rest out (losing windows): the last one reports the feature
  chips = ana.chips;
  for (let i = 3; i <= 16; i++) {
    spin = room.slots.spin(ana.id, 100).spin;
    assert.deepEqual(spin.free, { no: i, of: 16 });
  }
  assert.equal(spin.freeLeft, 0);
  assert.deepEqual(spin.freeDone, { total: 16, won });
  assert.equal(ana.chips, chips, 'losing free spins cost nothing');
  assert.equal(room.slots.freeLeft(ana.id), 0);
  assert.ok(room.log.some((l) => l.text.startsWith(`Ana's free spins on ${name} paid`)));
  assert.equal(room.slots.recent[0].kind, 'free');
  assert.equal(room.slots.recent[0].amount, won);

  // back to paying for spins
  chips = ana.chips;
  spin = room.slots.spin(ana.id, 100).spin;
  assert.equal(spin.free, null);
  assert.equal(ana.chips, chips - 100);
  room.destroy();
});

test('leaving with free spins to come plays them out and pays them', () => {
  const room = slotRoom({ queue: [STARS3], fallback: WIN });
  const [ana] = seat(room, 'Ana');
  const name = MACHINE_NAMES[ana.seat];
  room.slots.spin(ana.id, 100);
  room.slots.spin(ana.id, 100); // free spin 1 of 8
  const chips = ana.chips;
  room.sit(ana.id, 'baccarat');
  assert.equal(ana.at, 'baccarat');
  assert.equal(ana.chips, chips + 7 * pays(WIN, 100) * 2);
  assert.equal(room.slots.freeLeft(ana.id), 0);
  assert.ok(room.log.some((l) => l.text === `Ana's 7 free spins on ${name} paid ${(7 * pays(WIN, 100) * 2).toLocaleString('en-US')}.`));
  room.destroy();

  // removed from the room: played out too, without trouble
  const r2 = slotRoom({ queue: [STARS3], fallback: LOSE });
  const [ben] = seat(r2, 'Ben', 'Cy');
  r2.slots.spin(ben.id, 100);
  r2.removePlayer(ben.id);
  assert.equal(r2.slots.state.has(ben.id), false);
  assert.ok(r2.log.some((l) => l.text.startsWith("Ben's 8 free spins")));
  r2.destroy();
});

test('four machines, filled from the middle; an away player gives theirs up (free spins paid first)', () => {
  const room = slotRoom({ queue: [STARS3], fallback: LOSE });
  const ps = [];
  for (let i = 0; i < 5; i++) {
    const p = room.addPlayer(`P${i}`);
    room.connect(p.id);
    ps.push(p);
  }
  for (let i = 0; i < 4; i++) room.sit(ps[i].id, 'slots');
  assert.deepEqual(ps.slice(0, 4).map((p) => p.seat), [1, 2, 0, 3]);
  assert.throws(() => room.sit(ps[4].id, 'slots'), /Every slot machine is taken \(4 machines\)/);

  room.slots.spin(ps[2].id, 100); // free spins for P2 on machine 0
  assert.equal(room.slots.freeLeft(ps[2].id), 8);
  room.disconnect(ps[2].id);
  assert.equal(room.slots.freeLeft(ps[2].id), 8, 'going offline keeps them');
  room.sit(ps[4].id, 'slots');
  assert.equal(ps[4].seat, 0, 'took the machine of the player who went away');
  assert.equal(ps[2].at, null);
  assert.equal(room.slots.freeLeft(ps[2].id), 0, 'their free spins were played out');
  assert.equal(room.snapshot().slots.machines[0].spin, null, 'the machine starts fresh');
  room.destroy();
});

test('host reset drops free spins and the machines’ last spins', () => {
  const room = slotRoom({ queue: [STARS3] });
  const [ana] = seat(room, 'Ana');
  room.slots.spin(ana.id, 100);
  room.resetBalances(room.hostId);
  assert.equal(ana.chips, 10_000);
  assert.equal(room.slots.freeLeft(ana.id), 0);
  assert.equal(room.snapshot().slots.machines[ana.seat].spin, null);
  room.destroy();
});
