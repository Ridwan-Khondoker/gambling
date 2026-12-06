import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BETS, betReturn, colorOf, WHEEL_ORDER, numAt } from '../public/js/bets.js';
import { Room } from '../server/room.js';

const fastRoom = (number = 17, extra = {}) =>
  new Room('TEST1', { settings: { startingChips: 1000 }, random: () => number, timings: { spinMs: 5, resultsMs: 5, payoutMs: 5, hostGraceMs: 50 }, ...extra });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('wheel has 37 unique pockets and correct colours', () => {
  assert.equal(WHEEL_ORDER.length, 37);
  assert.equal(new Set(WHEEL_ORDER).size, 37);
  assert.equal(colorOf(0), 'green');
  assert.equal(colorOf(32), 'red');
  assert.equal(colorOf(15), 'black');
  // Colours alternate around the wheel after zero
  for (let i = 1; i < 36; i++) assert.notEqual(colorOf(WHEEL_ORDER[i]), colorOf(WHEEL_ORDER[i + 1]));
});

test('grid layout matches a real table', () => {
  assert.equal(numAt(0, 0), 3);
  assert.equal(numAt(0, 2), 1);
  assert.equal(numAt(11, 0), 36);
  assert.equal(numAt(11, 2), 34);
});

test('bet table contains every standard European bet', () => {
  const count = (type) => [...BETS.values()].filter((b) => b.type === type).length;
  assert.equal(count('straight'), 37);
  assert.equal(count('split'), 57 + 3); // 57 on the grid + 3 with zero
  assert.equal(count('street'), 12);
  assert.equal(count('corner'), 22);
  assert.equal(count('sixline'), 11);
  assert.equal(count('trio'), 2);
  assert.equal(count('firstfour'), 1);
  assert.equal(count('dozen'), 3);
  assert.equal(count('column'), 3);
  assert.deepEqual(BETS.get('column:1').numbers.slice(0, 3), [1, 4, 7]);
  assert.deepEqual(BETS.get('column:3').numbers.slice(0, 3), [3, 6, 9]);
  assert.ok(BETS.has('split:1-2'));
  assert.ok(BETS.has('split:1-4'));
  assert.ok(BETS.has('corner:1-2-4-5'));
  assert.ok(!BETS.has('split:3-4'), '3 and 4 are not adjacent');
});

test('payouts', () => {
  assert.equal(betReturn('straight:17', 10, 17), 360);
  assert.equal(betReturn('split:17-20', 10, 17), 180);
  assert.equal(betReturn('street:16-17-18', 10, 17), 120);
  assert.equal(betReturn('corner:16-17-19-20', 10, 17), 90);
  assert.equal(betReturn('sixline:16-17-18-19-20-21', 10, 17), 60);
  assert.equal(betReturn('dozen:2', 10, 17), 30);
  assert.equal(betReturn('column:2', 10, 17), 30);
  assert.equal(betReturn('black', 10, 17), 20);
  assert.equal(betReturn('red', 10, 17), 0);
  assert.equal(betReturn('odd', 10, 17), 20);
  assert.equal(betReturn('low', 10, 17), 20);
  assert.equal(betReturn('firstfour:0-1-2-3', 10, 0), 90);
  assert.equal(betReturn('trio:0-1-2', 10, 2), 120);
  // Zero loses every outside bet...
  for (const k of ['red', 'black', 'odd', 'even', 'low', 'high', 'dozen:1', 'column:1']) assert.equal(betReturn(k, 10, 0), 0);
  // ...unless La Partage is on, which hands back half of even-money bets.
  assert.equal(betReturn('red', 10, 0, { laPartage: true }), 5);
  assert.equal(betReturn('dozen:1', 10, 0, { laPartage: true }), 0);
});

test('rounds run on their own: betting window, auto spin, settlement, next window', async () => {
  const room = new Room('T2', { settings: { startingChips: 1000 }, random: () => 17, timings: { betMs: 60, spinMs: 20, resultsMs: 30, payoutMs: 30 } });
  const host = room.addPlayer('Host');
  const sam = room.addPlayer('Sam');
  assert.equal(room.hostId, host.id);
  assert.equal(host.chips, 1000);
  assert.equal(room.paused, true, 'nothing runs until someone is connected');
  room.connect(host.id);
  room.connect(sam.id);
  assert.equal(room.phase, 'betting');
  assert.ok(room.phaseEndsAt, 'the clock starts without anyone betting');

  room.placeBet(host.id, 'straight:17', 10);
  room.placeBet(host.id, 'red', 100);
  room.placeBet(sam.id, 'black', 50);
  assert.equal(host.chips, 890);

  await wait(70); // window closes by itself
  assert.equal(room.phase, 'spinning');
  assert.throws(() => room.placeBet(sam.id, 'red', 5), /No more bets/);
  await wait(25);
  assert.equal(room.phase, 'results', 'marker on the number');
  assert.equal(room.history[0].number, 17);
  assert.equal(room.lastRound.payouts.find((p) => p.playerId === host.id).net, 250);
  assert.equal(host.chips, 890, 'winners are not paid until the payout phase');

  await wait(35);
  assert.equal(room.phase, 'payout');
  assert.equal(host.chips, 890 + 360); // straight wins, red loses
  assert.equal(sam.chips, 950 + 100);
  assert.equal(host.stats.net, 250);

  await wait(35);
  assert.equal(room.phase, 'betting');
  assert.equal(room.round, 2);
  assert.ok(room.phaseEndsAt, 'next window opened automatically');
  room.rebet(host.id);
  assert.deepEqual(
    room.playerBets(host.id).sort((a, b) => a.key.localeCompare(b.key)),
    [
      { key: 'red', amount: 100 },
      { key: 'straight:17', amount: 10 },
    ],
  );
  room.destroy();
});

test('empty rounds still spin, and the loop pauses when everyone leaves', async () => {
  const room = new Room('T3', { settings: { startingChips: 1000 }, random: () => 5, timings: { betMs: 20, spinMs: 10, resultsMs: 10, payoutMs: 10 } });
  const a = room.addPlayer('A');
  room.connect(a.id);
  await wait(35);
  assert.ok(room.history.length >= 1, 'a spin happened with no bets on the table');
  assert.equal(room.history[0].number, 5);
  // Wait for a betting window, then disconnect.
  while (room.phase !== 'betting') await wait(2);
  room.disconnect(a.id);
  assert.equal(room.paused, true);
  assert.equal(room.phaseEndsAt, null);
  const spins = room.history.length;
  await wait(60);
  assert.equal(room.history.length, spins, 'no spins while nobody is here');
  room.connect(a.id);
  assert.equal(room.paused, false);
  assert.equal(room.phase, 'betting');
  assert.ok(room.phaseEndsAt);
  room.destroy();
});

test('cannot overbet, undo and clear refund', () => {
  const room = fastRoom();
  const p = room.addPlayer('A');
  assert.throws(() => room.placeBet(p.id, 'red', 1001), /Not enough chips/);
  assert.throws(() => room.placeBet(p.id, 'red', 1.5), /whole number/);
  assert.throws(() => room.placeBet(p.id, 'nope', 5), /Unknown bet/);
  room.placeBet(p.id, 'red', 100);
  room.placeBet(p.id, 'odd', 50);
  room.undoBet(p.id);
  assert.equal(p.chips, 900);
  room.clearBets(p.id);
  assert.equal(p.chips, 1000);
  room.destroy();
});

test('taking back a spot removes only the last chip put there', () => {
  const room = fastRoom();
  const p = room.addPlayer('A');
  room.placeBet(p.id, 'red', 25);
  room.placeBet(p.id, 'odd', 10);
  room.placeBet(p.id, 'red', 5);
  room.removeSpot(p.id, 'red');
  assert.equal(room.amountOn(p.id, 'red'), 25);
  assert.equal(room.amountOn(p.id, 'odd'), 10);
  assert.equal(p.chips, 965);
  room.removeSpot(p.id, 'red');
  assert.equal(room.amountOn(p.id, 'red'), 0);
  room.removeSpot(p.id, 'red'); // nothing left there: no-op
  assert.equal(p.chips, 990);
  room.destroy();
});

test('table limits', () => {
  const room = fastRoom();
  const h = room.addPlayer('H');
  room.updateSettings(h.id, { minBet: 10, maxBet: 100 });
  assert.throws(() => room.placeBet(h.id, 'red', 5), /minimum/);
  room.placeBet(h.id, 'red', 60);
  room.placeBet(h.id, 'red', 5); // already above min on that spot
  assert.throws(() => room.placeBet(h.id, 'red', 50), /maximum/);
  room.destroy();
});

test('host powers are host-only', () => {
  const room = fastRoom();
  const h = room.addPlayer('H');
  const p = room.addPlayer('P');
  assert.throws(() => room.grant(p.id, p.id, 100), /Only the host/);
  room.grant(h.id, p.id, 500);
  assert.equal(p.chips, 1500);
  room.grant(h.id, p.id, -99999);
  assert.equal(p.chips, 0, 'chips never go negative');
  room.setChips(h.id, p.id, 250);
  assert.equal(p.chips, 250);
  room.requestChips(p.id, 300);
  assert.throws(() => room.requestChips(p.id, 300), /already/);
  room.resolveRequest(h.id, room.requests[0].id, true);
  assert.equal(p.chips, 550);
  room.transferHost(h.id, p.id);
  assert.equal(room.hostId, p.id);
  room.kick(p.id, h.id);
  assert.equal(room.players.size, 1);
  room.destroy();
});

test('host leaving hands the crown to the next player', () => {
  const room = fastRoom();
  const a = room.addPlayer('A');
  const b = room.addPlayer('B');
  room.placeBet(a.id, 'red', 10);
  room.removePlayer(a.id);
  assert.equal(room.hostId, b.id);
  assert.equal(room.bets.length, 0);
  room.destroy();
});

test('duplicate names get a suffix; locked tables refuse joins', () => {
  const room = fastRoom();
  const h = room.addPlayer('Sam');
  const s2 = room.addPlayer('sam');
  assert.equal(s2.name, 'sam 2');
  room.updateSettings(h.id, { locked: true });
  assert.throws(() => room.addPlayer('Late'), /locked/);
  room.destroy();
});

test('RNG is fair-ish over many spins', () => {
  const room = new Room('RNG');
  const counts = new Array(37).fill(0);
  for (let i = 0; i < 37000; i++) counts[room.pickNumber()]++;
  for (const c of counts) assert.ok(c > 700 && c < 1300, `count ${c} out of range`);
});
