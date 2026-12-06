import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  handValue,
  isBlackjack,
  canSplit,
  dealerHits,
  dealerPeeks,
  handReturn,
  handResult,
  insuranceCost,
  insuranceReturn,
  DECKS,
} from '../public/js/blackjack-rules.js';
import { newShoe } from '../server/blackjack.js';
import { Room } from '../server/room.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const c = (name) => ({ r: name.slice(0, -1), s: name.slice(-1) });
const cards = (...names) => names.map(c);
const has = (obj, name) => JSON.stringify(obj).includes(JSON.stringify(c(name)));

const BJ_FAST = {
  betMs: 30,
  cardMs: 2,
  insuranceMs: 80,
  peekMs: 4,
  turnMs: 400,
  awayTurnMs: 20,
  gapMs: 3,
  dealerCardMs: 3,
  settleMs: 3,
  resultsMs: 15,
  payoutMs: 15,
};
const bjRoom = (stack, timings = {}) =>
  new Room('BJ001', {
    settings: { startingChips: 1000 },
    timings: { spinMs: 5, resultsMs: 5, payoutMs: 5, hostGraceMs: 50 },
    blackjack: { timings: { ...BJ_FAST, ...timings }, cards: stack && cards(...stack) },
  });

async function until(fn, ms = 1500) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(1);
  }
}

function seat(room, ...names) {
  return names.map((n) => {
    const p = room.addPlayer(n);
    room.connect(p.id);
    room.sit(p.id, 'blackjack');
    return p;
  });
}

const myTurn = (bj, p) => bj.turn?.playerId === p.id;

// ------------------------------------------------------------------ rules

test('hand values: aces count 11 while they can, soft totals, several aces', () => {
  const v = (...n) => handValue(cards(...n));
  assert.deepEqual(v('As', '6d'), { total: 17, soft: true });
  assert.deepEqual(v('As', '6d', '10c'), { total: 17, soft: false });
  assert.deepEqual(v('As', 'Ad'), { total: 12, soft: true });
  assert.deepEqual(v('As', 'Ad', '9c'), { total: 21, soft: true });
  assert.deepEqual(v('As', 'Ad', 'Ac', 'Ah', '7s'), { total: 21, soft: true });
  assert.deepEqual(v('Ks', 'Qd'), { total: 20, soft: false });
  assert.deepEqual(v('10s', '5d', '9c'), { total: 24, soft: false });
  assert.equal(DECKS, 6);
  const shoe = newShoe();
  assert.equal(shoe.length, 312);
  assert.equal(shoe.filter((x) => x.r === 'A').length, 24);
});

test('blackjack, splits, the dealer and what each result pays', () => {
  assert.equal(isBlackjack(cards('As', 'Kd')), true);
  assert.equal(isBlackjack(cards('10s', 'Ad')), true);
  assert.equal(isBlackjack(cards('As', 'Kd'), true), false, 'not on a split hand');
  assert.equal(isBlackjack(cards('As', '5d', '5c')), false, 'three cards to 21 is just 21');

  assert.equal(canSplit(cards('8s', '8d')), true);
  assert.equal(canSplit(cards('Ks', 'Qd')), true, 'any two ten-value cards');
  assert.equal(canSplit(cards('10s', 'Jd')), true);
  assert.equal(canSplit(cards('As', 'Ad')), true);
  assert.equal(canSplit(cards('8s', '9d')), false);
  assert.equal(canSplit(cards('8s', '8d', '2c')), false);

  assert.equal(dealerHits(cards('As', '6d')), false, 'stands on soft 17');
  assert.equal(dealerHits(cards('10s', '6d')), true);
  assert.equal(dealerHits(cards('As', '5d')), true, 'soft 16 draws');
  assert.equal(dealerHits(cards('10s', '7d')), false);
  assert.equal(dealerPeeks(c('As')), true);
  assert.equal(dealerPeeks(c('Qs')), true);
  assert.equal(dealerPeeks(c('9s')), false);

  assert.equal(handReturn('blackjack', 25), 62, '3 to 2, rounded down');
  assert.equal(handReturn('blackjack', 10), 25);
  assert.equal(handReturn('win', 25), 50);
  assert.equal(handReturn('push', 25), 25);
  assert.equal(handReturn('lose', 25), 0);
  assert.equal(handReturn('bust', 25), 0);
  assert.equal(insuranceCost(25), 12);
  assert.equal(insuranceCost(1), 0);
  assert.equal(insuranceReturn(12, true), 36);
  assert.equal(insuranceReturn(12, false), 0);

  const dealer = (total, blackjack = false) => ({ total, blackjack, bust: total > 21 });
  const hand = (...n) => ({ cards: cards(...n), fromSplit: false });
  assert.equal(handResult(hand('As', 'Kd'), dealer(20)), 'blackjack');
  assert.equal(handResult(hand('As', 'Kd'), dealer(21, true)), 'push');
  assert.equal(handResult(hand('10s', 'Kd'), dealer(21, true)), 'lose');
  assert.equal(handResult(hand('10s', '5d', '9c'), dealer(25)), 'bust', 'a bust loses even if the dealer busts');
  assert.equal(handResult(hand('10s', '6d'), dealer(23)), 'win');
  assert.equal(handResult(hand('10s', '8d'), dealer(18)), 'push');
  assert.equal(handResult(hand('10s', '7d'), dealer(18)), 'lose');
  assert.equal(handResult({ cards: cards('As', 'Kd'), fromSplit: true }, dealer(20)), 'win', 'split 21 pays 1 to 1');
});

// ------------------------------------------------------------------ a round

test('a round: deal from first base, the hole card stays hidden, turns in order, hit/double, the dealer draws, payout', async () => {
  // Deal order: Bob (seat 2), Alice (seat 3), dealer up, Bob, Alice, dealer hole; then Bob hits, Alice doubles, dealer draws.
  const room = bjRoom(['10h', '5s', '9s', '6c', '6d', '7h', '5d', '7c', '3c']);
  const bj = room.blackjack;
  const alice = room.addPlayer('Alice');
  const bob = room.addPlayer('Bob');
  for (const p of [alice, bob]) room.connect(p.id);
  assert.throws(() => bj.placeBet(alice.id, 50), /Take a seat at the blackjack table/);
  assert.equal(bj.paused, true, 'the table waits until somebody sits down');
  room.sit(alice.id, 'blackjack');
  room.sit(bob.id, 'blackjack');
  assert.deepEqual([alice.seat, bob.seat], [3, 2], 'seats fill from the middle');
  assert.equal(bj.phase, 'betting');

  bj.placeBet(alice.id, 30);
  bj.placeBet(alice.id, 20);
  bj.placeBet(bob.id, 100);
  assert.equal(alice.chips, 950);
  assert.equal(room.snapshot().players.find((p) => p.id === alice.id).onBj, 50);
  assert.throws(() => room.placeBet(alice.id, 'red', 10), /roulette table/);

  await until(() => bj.phase === 'dealing');
  assert.throws(() => bj.placeBet(alice.id, 10), /No more bets/);
  await until(() => bj.phase === 'playing');
  const snap = room.snapshot().blackjack;
  assert.deepEqual(snap.hands.map((h) => [h.seat, h.bet]), [[2, 100], [3, 50]], 'first base first, one hand each');
  assert.equal(snap.hands[0].total, 16);
  assert.equal(snap.hands[1].total, 11);
  assert.equal(snap.dealer.cards[1].card, null, 'the hole card is face down');
  assert.equal(snap.dealer.total, 9, 'only the upcard counts');
  assert.ok(!has(room.snapshot(), '7h'), 'the hole card is never sent before it is turned');
  assert.equal(snap.dealer.peeked, false, 'no peek under a 9');

  await until(() => myTurn(bj, bob));
  assert.throws(() => bj.act(alice.id, 'hit'), /not your turn/);
  const t = room.snapshot().blackjack.turn;
  assert.equal(t.seat, 2);
  assert.ok(t.endsAt > t.startedAt);
  bj.act(bob.id, 'hit'); // 16 + 5 = 21: stands by itself
  assert.equal(bj.hands[0].status, 'stood');
  assert.equal(bj.turn, null, 'a short gap before the next hand');

  await until(() => myTurn(bj, alice));
  assert.equal(room.snapshot().blackjack.turn.canDouble, true);
  assert.equal(room.snapshot().blackjack.turn.canSplit, false);
  assert.throws(() => bj.act(alice.id, 'split'), /can't be split/);
  bj.act(alice.id, 'double'); // 11 + 7 = 18, one card only
  assert.equal(alice.chips, 900);
  assert.equal(bj.hands[1].bet, 100);
  assert.equal(bj.hands[1].cards.length, 3);
  assert.equal(bj.hands[1].status, 'stood');
  assert.equal(room.snapshot().players.find((p) => p.id === alice.id).onBj, 100);

  await until(() => bj.phase === 'results');
  const last = bj.lastRound;
  assert.deepEqual(last.dealer, { total: 19, blackjack: false, bust: false });
  assert.deepEqual(
    last.hands.map((h) => [h.seat, h.bet, h.result, h.returned]),
    [
      [2, 100, 'win', 200],
      [3, 100, 'lose', 0],
    ],
  );
  assert.equal(bob.chips, 900, 'not paid until the payout phase');
  assert.ok(has(room.snapshot().blackjack.dealer, '7h'), 'the hole card shows once turned');
  await until(() => bj.phase === 'payout');
  assert.equal(bob.chips, 1100);
  assert.equal(alice.chips, 900);
  assert.equal(bob.stats.net, 100);
  assert.equal(room.snapshot().players.find((p) => p.id === alice.id).onBj, 0);
  assert.equal(bj.history[0].dealer, 19);
  await until(() => bj.phase === 'betting');
  assert.equal(bj.round, 2);
  assert.deepEqual(bj.hands, [], 'the felt is cleared for the next bets');
  bj.rebet(alice.id);
  assert.equal(bj.betOf(alice.id), 50, 'rebet repeats the bet before the double');
  bj.doubleBet(alice.id);
  assert.equal(bj.betOf(alice.id), 100);
  room.destroy();
});

test('splitting a pair: two hands, a double after the split, each paid on its own', async () => {
  // 8,8 against a dealer 10 (peeks, no blackjack); split; first hand 8+3 doubles to 21, second 8+10 stands.
  const room = bjRoom(['8h', '10s', '8c', '7d', '3d', '10c', '10h']);
  const bj = room.blackjack;
  const [a] = seat(room, 'A');
  bj.placeBet(a.id, 100);
  await until(() => myTurn(bj, a));
  assert.equal(bj.dealer.peeked, true, 'the dealer checked under the ten');
  assert.equal(room.snapshot().blackjack.turn.canSplit, true);
  bj.act(a.id, 'split');
  assert.equal(a.chips, 800);
  const snap = room.snapshot().blackjack;
  assert.deepEqual(
    snap.hands.map((h) => [h.index, h.fromSplit, h.cards.length, h.total]),
    [
      [0, true, 2, 11],
      [1, true, 2, 18],
    ],
  );
  assert.equal(bj.turn.handId, bj.hands[0].id, 'the first hand plays on');
  bj.act(a.id, 'double');
  assert.equal(a.chips, 700);
  await until(() => bj.turn?.handId === bj.hands[1].id);
  bj.act(a.id, 'stand');
  await until(() => bj.phase === 'payout');
  assert.deepEqual(
    bj.lastRound.hands.map((h) => [h.index, h.bet, h.result, h.returned]),
    [
      [0, 200, 'win', 400],
      [1, 100, 'win', 200],
    ],
  );
  assert.equal(bj.lastRound.dealer.total, 17);
  assert.equal(a.chips, 1300);
  room.destroy();
});

test('split aces get one card each and stand; 21 on a split ace is not blackjack', async () => {
  const room = bjRoom(['As', '9c', 'Ad', '8h', 'Kd', '5c']);
  const bj = room.blackjack;
  const [a] = seat(room, 'A');
  bj.placeBet(a.id, 100);
  await until(() => myTurn(bj, a));
  bj.act(a.id, 'split');
  assert.deepEqual(
    bj.hands.map((h) => [h.status, h.cards.length]),
    [
      ['stood', 2],
      ['stood', 2],
    ],
  );
  assert.throws(() => bj.act(a.id, 'hit'), /not your turn/);
  await until(() => bj.phase === 'payout');
  assert.deepEqual(
    bj.lastRound.hands.map((h) => [h.result, h.returned]),
    [
      ['win', 200],
      ['lose', 0],
    ],
  );
  assert.equal(a.chips, 1000);
  room.destroy();
});

test('insurance against a dealer blackjack pays 2 to 1; a player blackjack pushes', async () => {
  // Bob (seat 2) A,K blackjack; Alice (seat 3) 9,9; dealer A up, K in the hole.
  const room = bjRoom(['Ah', '9d', 'As', 'Kc', '9s', 'Kd']);
  const bj = room.blackjack;
  const [alice, bob] = seat(room, 'Alice', 'Bob');
  bj.placeBet(alice.id, 100);
  bj.placeBet(bob.id, 50);
  await until(() => bj.phase === 'insurance');
  const snap = room.snapshot().blackjack;
  assert.deepEqual(new Set(snap.insurance.offered), new Set([alice.id, bob.id]));
  assert.equal(snap.dealer.cards[1].card, null);
  assert.ok(!has(room.snapshot(), 'Kd'));
  assert.equal(bj.hands[0].status, 'blackjack');
  assert.throws(() => bj.act(alice.id, 'hit'), /not your turn/);
  bj.takeInsurance(alice.id, true);
  assert.equal(alice.chips, 850);
  assert.throws(() => bj.takeInsurance(alice.id, true), /already decided/);
  bj.takeInsurance(bob.id, false);
  // Everyone decided: the dealer peeks at once and shows the blackjack.
  assert.equal(bj.phase, 'dealer');
  assert.ok(has(room.snapshot().blackjack.dealer, 'Kd'));
  assert.equal(room.snapshot().blackjack.dealer.blackjack, true);
  await until(() => bj.phase === 'payout');
  const byPlayer = Object.fromEntries(bj.lastRound.hands.map((h) => [h.playerId, [h.result, h.returned, h.insurance, h.insuranceReturned]]));
  assert.deepEqual(byPlayer[alice.id], ['lose', 0, 50, 150]);
  assert.deepEqual(byPlayer[bob.id], ['push', 50, null, 0]);
  assert.equal(alice.chips, 1000, 'insurance covered the loss');
  assert.equal(bob.chips, 1000);
  room.destroy();
});

test('insurance lost when the dealer has no blackjack; the dealer stands on soft 17', async () => {
  const room = bjRoom(['10h', 'Ac', '9h', '6d']);
  const bj = room.blackjack;
  const [a] = seat(room, 'A');
  bj.placeBet(a.id, 100);
  await until(() => bj.phase === 'insurance');
  bj.takeInsurance(a.id, true);
  await until(() => myTurn(bj, a));
  assert.equal(bj.dealer.peeked, true);
  assert.equal(room.snapshot().blackjack.dealer.cards[1].card, null, 'still face down after the peek');
  bj.act(a.id, 'stand');
  await until(() => bj.phase === 'payout');
  assert.equal(bj.dealer.cards.length, 2, 'soft 17: no more cards');
  assert.deepEqual(bj.lastRound.dealer, { total: 17, blackjack: false, bust: false });
  assert.equal(bj.lastRound.hands[0].insuranceReturned, 0);
  assert.equal(bj.lastRound.payouts[0].net, 50, 'won 100, lost 50 of insurance');
  assert.equal(a.chips, 1050);
  room.destroy();
});

test('nobody answers the insurance question: it closes on its timer as a no', async () => {
  const room = bjRoom(['10h', 'Ac', '9h', '6d'], { insuranceMs: 20 });
  const bj = room.blackjack;
  const [a] = seat(room, 'A');
  bj.placeBet(a.id, 100);
  await until(() => bj.phase === 'insurance');
  await until(() => bj.phase === 'playing');
  assert.equal(bj.hands[0].insurance, null);
  assert.equal(a.chips, 900);
  room.destroy();
});

test('a turn that runs out stands; the dealer draws and busts', async () => {
  const room = bjRoom(['10h', '5c', '6d', '10s', '10d'], { turnMs: 25 });
  const bj = room.blackjack;
  const [a] = seat(room, 'A');
  bj.placeBet(a.id, 10);
  await until(() => myTurn(bj, a));
  await until(() => bj.phase === 'results');
  assert.equal(bj.hands[0].status, 'stood');
  assert.equal(bj.hands[0].cards.length, 2);
  assert.deepEqual(bj.lastRound.dealer, { total: 25, blackjack: false, bust: true });
  assert.equal(bj.lastRound.hands[0].result, 'win');
  room.destroy();
});

test('everyone busts: the dealer only turns the hole card', async () => {
  const room = bjRoom(['10h', '5c', '6d', '10s', '9c']);
  const bj = room.blackjack;
  const [a] = seat(room, 'A');
  bj.placeBet(a.id, 10);
  await until(() => myTurn(bj, a));
  bj.act(a.id, 'hit'); // 25
  assert.equal(bj.hands[0].status, 'bust');
  assert.throws(() => bj.act(a.id, 'hit'), /not your turn/);
  await until(() => bj.phase === 'results');
  assert.equal(bj.dealer.cards.length, 2);
  assert.equal(bj.lastRound.hands[0].result, 'bust');
  assert.equal(bj.lastRound.dealer.total, 15);
  room.destroy();
});

test('a double needs the first two cards; double and split need the chips', async () => {
  const room = bjRoom(['8h', '9s', '8c', '9d', '2c', '2d']);
  const bj = room.blackjack;
  const [a] = seat(room, 'A');
  bj.placeBet(a.id, 600);
  await until(() => myTurn(bj, a));
  assert.equal(room.snapshot().blackjack.turn.canSplit, false, '400 left is not enough for another 600');
  assert.throws(() => bj.act(a.id, 'split'), /Not enough chips to split/);
  assert.throws(() => bj.act(a.id, 'double'), /Not enough chips to double/);
  bj.act(a.id, 'hit'); // 18
  assert.throws(() => bj.act(a.id, 'double'), /first two cards/);
  assert.throws(() => bj.act(a.id, 'surrender'), /Hit, stand, double or split/);
  bj.act(a.id, 'stand');
  await until(() => bj.phase === 'payout');
  room.destroy();
});

// ------------------------------------------------------------------ comings and goings

test('a player who leaves mid-round: their hand stands, the round finishes, they are still paid', async () => {
  // Bob (seat 2) 10,9 = 19; Alice (seat 3) 10,8 = 18; dealer 7,10 = 17.
  const room = bjRoom(['10h', '10c', '7s', '9h', '8c', '10d']);
  const bj = room.blackjack;
  const [alice, bob] = seat(room, 'Alice', 'Bob');
  bj.placeBet(alice.id, 50);
  bj.placeBet(bob.id, 50);
  await until(() => myTurn(bj, bob));
  room.sit(bob.id, null);
  assert.equal(bob.at, null);
  assert.equal(bj.hands[0].status, 'stood');
  await until(() => myTurn(bj, alice));
  bj.act(alice.id, 'stand');
  await until(() => bj.phase === 'payout');
  assert.equal(bob.chips, 1050, 'their winning hand still paid');
  assert.equal(alice.chips, 1050);
  await until(() => bj.phase === 'betting');
  assert.equal(bj.paused, false, 'Alice is still sitting there');
  room.destroy();
});

test('a player removed from the room mid-round: the round settles without them', async () => {
  const room = bjRoom(['10h', '10c', '7s', '9h', '8c', '10d']);
  const bj = room.blackjack;
  const [alice, bob] = seat(room, 'Alice', 'Bob');
  bj.placeBet(alice.id, 50);
  bj.placeBet(bob.id, 50);
  await until(() => myTurn(bj, bob));
  room.removePlayer(bob.id);
  await until(() => myTurn(bj, alice));
  bj.act(alice.id, 'stand');
  await until(() => bj.phase === 'payout');
  assert.deepEqual(
    bj.lastRound.payouts.map((p) => p.playerId),
    [alice.id],
  );
  assert.equal(alice.chips, 1050);
  room.destroy();
});

test('an offline player gets a short turn, then stands', async () => {
  const room = bjRoom(['10h', '7s', '9h', '10d'], { turnMs: 5000, awayTurnMs: 15 });
  const bj = room.blackjack;
  const [a, b] = seat(room, 'A', 'B');
  bj.placeBet(a.id, 10);
  room.disconnect(a.id);
  await until(() => myTurn(bj, a));
  assert.ok(bj.turn.endsAt - bj.turn.startedAt <= 15);
  await until(() => bj.phase === 'results');
  assert.equal(bj.hands[0].status, 'stood');
  assert.ok(b);
  room.destroy();
});

test('no bets: a fresh betting window opens for the same round; nobody seated: the table pauses', async () => {
  const room = bjRoom();
  const bj = room.blackjack;
  const [a] = seat(room, 'A');
  const first = bj.phaseStartedAt;
  await until(() => bj.phaseStartedAt !== first);
  assert.equal(bj.phase, 'betting');
  assert.equal(bj.round, 1);
  room.sit(a.id, null);
  assert.equal(bj.paused, true);
  assert.equal(bj.phaseEndsAt, null);
  room.destroy();
});

test('leaving the table while betting hands the bet back; seats fill from the middle; an away player gives up theirs', () => {
  const room = bjRoom();
  const bj = room.blackjack;
  const ps = [];
  for (let i = 0; i < 8; i++) {
    const p = room.addPlayer(`P${i}`);
    room.connect(p.id);
    ps.push(p);
  }
  for (let i = 0; i < 7; i++) room.sit(ps[i].id, 'blackjack');
  assert.deepEqual(ps.slice(0, 7).map((p) => p.seat), [3, 2, 4, 1, 5, 0, 6]);
  assert.throws(() => room.sit(ps[7].id, 'blackjack'), /full/);

  bj.placeBet(ps[0].id, 70);
  bj.undoBet(ps[0].id);
  assert.equal(ps[0].chips, 1000, 'undo takes the last chip back');
  bj.placeBet(ps[0].id, 70);
  room.sit(ps[0].id, 'baccarat');
  assert.equal(ps[0].chips, 1000, 'moving tables refunds the blackjack bet');
  assert.equal(bj.bets.length, 0);

  bj.placeBet(ps[5].id, 10);
  room.disconnect(ps[5].id);
  room.sit(ps[7].id, 'blackjack');
  assert.equal(ps[7].seat, 3, 'took the free middle seat');
  room.sit(ps[0].id, 'blackjack');
  assert.equal(ps[0].seat, 0, 'took the stool of the player who went away');
  assert.equal(ps[5].at, null);
  assert.equal(ps[5].chips, 1000, 'and they got their bet back');
  room.destroy();
});

test('skip at blackjack: it needs a bet on the table, then works like baccarat', async () => {
  const room = bjRoom(null, { betMs: 60_000 });
  const a = room.addPlayer('A');
  const b = room.addPlayer('B');
  room.connect(a.id);
  room.connect(b.id);
  const bj = room.blackjack;
  room.sit(a.id, 'blackjack');
  room.sit(b.id, 'blackjack');
  assert.throws(() => bj.skip(a.id), /Nobody has bet yet/);
  bj.placeBet(b.id, 50);
  bj.skip(a.id); // sitting this one out, but happy to go
  assert.equal(bj.phase, 'betting');
  bj.skip(b.id);
  assert.equal(bj.phase, 'dealing');
  assert.deepEqual(room.snapshot().blackjack.skips, []);
  room.destroy();
});

test('host reset voids a round not yet paid, whether it is settled or still being played', async () => {
  const room = bjRoom(['10h', '7s', '9h', '10d', '10c', '7c', '9c', '10s']);
  const bj = room.blackjack;
  const [a] = seat(room, 'A');
  bj.placeBet(a.id, 500);
  await until(() => myTurn(bj, a));
  bj.act(a.id, 'stand');
  await until(() => bj.phase === 'results');
  room.resetBalances(a.id);
  assert.equal(a.chips, 1000);
  await until(() => bj.phase === 'payout');
  assert.equal(a.chips, 1000, 'the reset stands');

  await until(() => bj.phase === 'betting');
  bj.placeBet(a.id, 500);
  await until(() => myTurn(bj, a));
  room.resetBalances(a.id);
  bj.act(a.id, 'stand');
  await until(() => bj.phase === 'payout');
  assert.equal(bj.lastRound.void, true);
  assert.equal(a.chips, 1000, 'a reset mid-round voids that round too');
  room.destroy();
});
