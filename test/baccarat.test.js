import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardValue, handTotal, bankerDraws, playHand, bacReturn, DECKS } from '../public/js/baccarat-rules.js';
import { newShoe } from '../server/baccarat.js';
import { Room } from '../server/room.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const c = (name) => ({ r: name.slice(0, -1), s: name.slice(-1) });
const cards = (...names) => names.map(c);
const dealer = (...names) => {
  const deck = cards(...names);
  return () => {
    if (!deck.length) throw new Error('ran out of stacked cards');
    return deck.shift();
  };
};

const BAC_FAST = { betMs: 30, dealMs: 8, revealMs: 8, drawMs: 8, flipMs: 8, settleMs: 8, resultsMs: 10, payoutMs: 10 };
const bacRoom = (stack, settings = { startingChips: 1000 }) =>
  new Room('BACC1', {
    settings,
    timings: { spinMs: 5, resultsMs: 5, payoutMs: 5, hostGraceMs: 50 },
    baccarat: { timings: BAC_FAST, cards: stack && cards(...stack) },
  });

async function until(fn, ms = 1000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(1);
  }
}

test('card values and hand totals', () => {
  assert.equal(cardValue(c('As')), 1);
  assert.equal(cardValue(c('7h')), 7);
  for (const r of ['10', 'J', 'Q', 'K']) assert.equal(cardValue({ r, s: 'd' }), 0);
  assert.equal(handTotal(cards('7h', '8c')), 5);
  assert.equal(handTotal(cards('Kh', '9c')), 9);
  assert.equal(handTotal(cards('5h', '5c', '10d')), 0);
});

test('an eight-deck shoe has 416 cards, 32 of each rank', () => {
  const shoe = newShoe();
  assert.equal(shoe.length, DECKS * 52);
  const byRank = new Map();
  for (const x of shoe) byRank.set(x.r, (byRank.get(x.r) ?? 0) + 1);
  assert.equal(byRank.size, 13);
  for (const n of byRank.values()) assert.equal(n, 32);
  assert.equal(new Set(shoe.map((x) => `${x.r}${x.s}`)).size, 52);
});

test('naturals: nobody draws when either side has 8 or 9', () => {
  let h = playHand(dealer('4h', '3s', '4d', '4c')); // Player 8, Banker 7
  assert.equal(h.natural, true);
  assert.equal(h.player.length, 2);
  assert.equal(h.banker.length, 2);
  assert.equal(h.winner, 'player');

  h = playHand(dealer('2h', '9s', '3d', 'Kc')); // Player 5 would draw, but Banker has a natural 9
  assert.equal(h.natural, true);
  assert.equal(h.player.length, 2);
  assert.equal(h.winner, 'banker');
});

test('the Player draws on 0–5 and stands on 6–7', () => {
  let h = playHand(dealer('2h', 'Ks', '3d', '7c', '4s')); // Player 5 draws a 4 -> 9; Banker 7 stands
  assert.equal(h.player.length, 3);
  assert.equal(h.playerTotal, 9);
  assert.equal(h.banker.length, 2);
  assert.equal(h.winner, 'player');

  h = playHand(dealer('Jh', '2s', '6d', 'Qc', '9c')); // Player 6 stands; Banker 2 draws without the tableau
  assert.equal(h.player.length, 2);
  assert.equal(h.banker.length, 3);
  assert.equal(h.bankerTotal, 1);
  assert.equal(h.winner, 'player');

  h = playHand(dealer('Jh', '3s', '7d', '3c')); // Player 7 stands; Banker 6 stands too
  assert.equal(h.banker.length, 2);
  assert.equal(h.winner, 'player');
});

test("the Banker's tableau after the Player draws", () => {
  // draws[total] = the Player third-card values (0–9) on which the Banker draws
  const draws = {
    0: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    1: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    2: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    3: [0, 1, 2, 3, 4, 5, 6, 7, 9],
    4: [2, 3, 4, 5, 6, 7],
    5: [4, 5, 6, 7],
    6: [6, 7],
    7: [],
  };
  const cardFor = (v) => (v === 0 ? c('Kh') : v === 1 ? c('Ah') : c(`${v}h`));
  for (let total = 0; total <= 7; total++) {
    for (let v = 0; v <= 9; v++) {
      assert.equal(bankerDraws(total, cardFor(v)), draws[total].includes(v), `banker ${total}, player third ${v}`);
    }
  }
  // Without a Player third card the Banker plays like the Player.
  for (let t = 0; t <= 7; t++) assert.equal(bankerDraws(t, null), t <= 5);
});

test('payouts: Player 1 to 1, Banker 19 to 20 rounded down, Tie 8 to 1, pushes on a tie', () => {
  assert.equal(bacReturn('player', 10, 'player'), 20);
  assert.equal(bacReturn('banker', 10, 'player'), 0);
  assert.equal(bacReturn('tie', 10, 'player'), 0);
  assert.equal(bacReturn('banker', 100, 'banker'), 195);
  assert.equal(bacReturn('banker', 10, 'banker'), 19);
  assert.equal(bacReturn('banker', 25, 'banker'), 48); // 23.75 winnings -> 23
  assert.equal(bacReturn('banker', 1, 'banker'), 1); // 0.95 -> 0: the stake comes back
  assert.equal(bacReturn('player', 10, 'banker'), 0);
  assert.equal(bacReturn('tie', 10, 'tie'), 90);
  assert.equal(bacReturn('player', 10, 'tie'), 10);
  assert.equal(bacReturn('banker', 10, 'tie'), 10);
});

test('a coup: bets, cards turned one step at a time, settlement and payout', async () => {
  // Player 2,3 (5) draws a 7 -> 2. Banker K,6 (6) draws on a Player 7 -> a 2 makes 8. Banker wins 8 to 2.
  const room = bacRoom(['2h', 'Ks', '3d', '6c', '7s', '2c']);
  const alice = room.addPlayer('Alice');
  const bob = room.addPlayer('Bob');
  const carol = room.addPlayer('Carol');
  for (const p of [alice, bob, carol]) room.connect(p.id);
  const bac = room.baccarat;
  assert.equal(bac.paused, true, 'the table waits until somebody sits down');

  assert.throws(() => bac.placeBet(alice.id, 'banker', 100), /Take a seat/);
  room.sit(alice.id, 'baccarat');
  room.sit(bob.id, 'baccarat');
  room.sit(carol.id, 'baccarat');
  assert.equal(bac.paused, false);
  assert.equal(bac.phase, 'betting');
  assert.deepEqual([alice.seat, bob.seat, carol.seat], [3, 2, 4], 'seats fill from the middle');

  bac.placeBet(alice.id, 'banker', 60);
  bac.placeBet(alice.id, 'banker', 40); // paid on the 100 in the box, not chip by chip
  bac.placeBet(bob.id, 'player', 50);
  bac.placeBet(carol.id, 'tie', 10);
  assert.throws(() => bac.placeBet(bob.id, 'dragon', 5), /Unknown bet/);
  assert.equal(alice.chips, 900);
  assert.throws(() => room.placeBet(alice.id, 'red', 10), /roulette table/);

  await until(() => bac.phase === 'dealing');
  // Cards come out face down: nobody can see what they are until they're turned.
  assert.equal(bac.hand.player.length, 2);
  assert.ok(bac.hand.player.every((x) => x.card === null));
  assert.equal(bac.hand.playerTotal, null);
  const leaked = JSON.stringify(room.snapshot());
  assert.ok(!leaked.includes('"7s"') && !leaked.includes('"r":"7"'), 'undealt cards are never sent');
  assert.throws(() => bac.placeBet(alice.id, 'banker', 10), /No more bets/);

  await until(() => bac.hand?.player[0]?.card);
  assert.equal(bac.hand.playerTotal, 5);
  assert.ok(bac.hand.banker.every((x) => x.card === null), 'banker still face down');

  await until(() => bac.phase === 'results');
  assert.equal(bac.lastHand.winner, 'banker');
  assert.equal(bac.lastHand.player, 2);
  assert.equal(bac.lastHand.banker, 8);
  assert.equal(bac.lastHand.cards.player.length, 3);
  assert.equal(bac.lastHand.cards.banker.length, 3);
  assert.deepEqual(
    bac.lastHand.bets.filter((b) => b.playerId === alice.id).map((b) => [b.key, b.amount, b.returned]),
    [['banker', 100, 195]],
  );
  assert.equal(alice.chips, 900, 'not paid until the payout phase');

  await until(() => bac.phase === 'payout');
  assert.equal(alice.chips, 900 + 195);
  assert.equal(bob.chips, 950);
  assert.equal(carol.chips, 990);
  assert.equal(alice.stats.net, 95);
  assert.equal(bac.history[0].winner, 'banker');

  await until(() => bac.phase === 'betting');
  assert.equal(bac.round, 2);
  assert.equal(bac.hand, null);
  bac.rebet(alice.id);
  assert.equal(bac.amountOn(alice.id, 'banker'), 100);
  room.destroy();
});

test('a natural tie: Player and Banker bets push, the Tie pays 8 to 1', async () => {
  const room = bacRoom(['4h', '9s', '4d', '9c']);
  const a = room.addPlayer('A');
  room.connect(a.id);
  room.sit(a.id, 'baccarat');
  room.baccarat.placeBet(a.id, 'player', 10);
  room.baccarat.placeBet(a.id, 'banker', 20);
  room.baccarat.placeBet(a.id, 'tie', 5);
  assert.equal(a.chips, 965);
  await until(() => room.baccarat.phase === 'payout');
  assert.equal(room.baccarat.lastHand.winner, 'tie');
  assert.equal(room.baccarat.lastHand.natural, true);
  assert.equal(a.chips, 965 + 10 + 20 + 45);
  room.destroy();
});

test('one bankroll: everyone starts on 10,000, and chips won at baccarat can be bet at roulette', async () => {
  // Banker 8 beats Player 2 (the same shoe as the coup above)
  const room = bacRoom(['2h', 'Ks', '3d', '6c', '7s', '2c'], {});
  const a = room.addPlayer('A');
  room.connect(a.id);
  assert.equal(a.chips, 10_000, 'the default starting bankroll');
  room.sit(a.id, 'baccarat');
  room.baccarat.placeBet(a.id, 'banker', 1000);
  await until(() => room.baccarat.phase === 'payout');
  assert.equal(a.chips, 10_950);
  assert.equal(room.snapshot().players.find((x) => x.id === a.id).chips, 10_950, 'every screen reads the same balance');
  room.sit(a.id, 'roulette');
  room.placeBet(a.id, 'red', 10_950);
  assert.equal(a.chips, 0, 'the whole bankroll, winnings included, is good at the wheel');
  room.destroy();
});

test('while a coup is dealt, its cards still to come count as in the shoe', async () => {
  // Player 2+3 = 5 draws a third card; Banker 3+4 = 7 stands
  const room = bacRoom(['2h', '3s', '3d', '4c', '9s']);
  const a = room.addPlayer('A');
  room.connect(a.id);
  room.sit(a.id, 'baccarat');
  room.baccarat.placeBet(a.id, 'player', 10);
  await until(() => room.baccarat.phase === 'dealing');
  const bac = room.baccarat;
  assert.equal(bac.undealt(), 1, 'four out, the third card to come');
  await until(() => bac.phase === 'results');
  assert.equal(bac.undealt(), 0);
  room.destroy();
});

test('a fresh shoe burns its first card and as many more as it counts', () => {
  const room = new Room('BACC3', { timings: { hostGraceMs: 50 } });
  const sizes = new Set();
  for (let i = 0; i < 40; i++) {
    room.baccarat.newShoe();
    const burned = DECKS * 52 - room.baccarat.shoe.length;
    assert.ok(burned >= 2 && burned <= 11, `burned ${burned}`);
    sizes.add(burned);
  }
  assert.ok(sizes.size > 3, 'the burn depends on the card');
  room.destroy();
});

test('the card tables share a 10-second betting window, set by the host; roulette keeps its own', () => {
  const room = new Room('BACC2', { timings: { hostGraceMs: 50 } });
  const a = room.addPlayer('A');
  const b = room.addPlayer('B');
  room.connect(a.id);
  room.connect(b.id);
  assert.equal(room.settings.betTime, 25, 'roulette');
  room.sit(a.id, 'baccarat');
  room.sit(b.id, 'blackjack');
  const len = (t) => t.phaseEndsAt - t.phaseStartedAt;
  assert.equal(len(room.baccarat), 10_000);
  assert.equal(len(room.blackjack), 10_000);
  room.updateSettings(room.hostId, { cardBetTime: 20 });
  assert.equal(room.settings.cardBetTime, 20);
  assert.equal(room.settings.betTime, 25);
  room.sit(a.id, null);
  room.sit(a.id, 'baccarat');
  assert.equal(len(room.baccarat), 20_000, 'from the next window');
  room.destroy();
});

test('skip: alone, the coup is dealt at once; together, once everyone at the table has pressed it', async () => {
  const room = new Room('BACC4', { timings: { hostGraceMs: 50 }, baccarat: { timings: { ...BAC_FAST, betMs: 60_000 } } });
  const a = room.addPlayer('A');
  const b = room.addPlayer('B');
  const c2 = room.addPlayer('C');
  for (const p of [a, b, c2]) room.connect(p.id);
  const bac = room.baccarat;
  assert.throws(() => bac.skip(a.id), /Take a seat/);
  room.sit(a.id, 'baccarat');
  assert.equal(bac.phase, 'betting');
  bac.skip(a.id);
  assert.equal(bac.phase, 'dealing', 'on your own, at once');
  await until(() => bac.phase === 'betting' && !bac.paused);
  assert.deepEqual(bac.skips.list(), [], 'a fresh window starts with nobody skipping');

  room.sit(b.id, 'baccarat');
  room.sit(c2.id, 'roulette');
  bac.skip(a.id);
  assert.equal(bac.phase, 'betting', 'B has not pressed it');
  assert.deepEqual(room.snapshot().baccarat.skips, [a.id], 'everyone can see who is waiting');
  bac.skip(a.id, false);
  bac.skip(b.id);
  assert.equal(bac.phase, 'betting', 'A took theirs back');
  bac.skip(a.id);
  assert.equal(bac.phase, 'dealing', 'both pressed it');
  await until(() => bac.phase === 'betting' && !bac.paused);

  // the one who had not pressed it walks away (or drops): the rest have all asked
  bac.skip(b.id);
  room.sit(a.id, null);
  assert.equal(bac.phase, 'dealing');
  await until(() => bac.phase === 'betting' && !bac.paused);
  room.sit(a.id, 'baccarat');
  bac.skip(a.id);
  room.disconnect(b.id);
  assert.equal(bac.phase, 'dealing', 'an offline player has no say');
  room.destroy();
});

test('leaving the table hands back open bets; moving tables refunds roulette chips', () => {
  const room = bacRoom();
  const a = room.addPlayer('A');
  room.connect(a.id);
  room.sit(a.id, 'roulette');
  room.placeBet(a.id, 'red', 40);
  assert.equal(a.chips, 960);
  room.sit(a.id, 'baccarat');
  assert.equal(a.chips, 1000, 'roulette bets came back');
  assert.equal(room.bets.length, 0);
  room.baccarat.placeBet(a.id, 'player', 70);
  assert.equal(a.chips, 930);
  room.sit(a.id, null);
  assert.equal(a.chips, 1000);
  assert.equal(room.baccarat.bets.length, 0);
  assert.equal(a.at, null);
  assert.equal(room.baccarat.paused, true, 'nobody left at the table');
  assert.throws(() => room.sit(a.id, 'craps'), /not open yet/);
  room.destroy();
});

test('baccarat has seven seats, filled from the middle; a player who went away gives up theirs when needed', () => {
  const room = bacRoom();
  const ps = [];
  for (let i = 0; i < 8; i++) {
    const p = room.addPlayer(`P${i}`);
    room.connect(p.id);
    ps.push(p);
  }
  for (let i = 0; i < 7; i++) room.sit(ps[i].id, 'baccarat');
  assert.deepEqual(ps.slice(0, 7).map((p) => p.seat), [3, 2, 4, 1, 5, 0, 6]);
  assert.throws(() => room.sit(ps[7].id, 'baccarat'), /full/);

  room.sit(ps[3].id, null); // seat 1 comes free
  room.sit(ps[7].id, 'baccarat');
  assert.equal(ps[7].seat, 1, 'takes the free seat');

  room.baccarat.placeBet(ps[5].id, 'banker', 10);
  room.disconnect(ps[5].id);
  room.sit(ps[3].id, 'baccarat');
  assert.equal(ps[3].seat, 0, 'took the stool of the player who went away');
  assert.equal(ps[5].at, null);
  assert.equal(ps[5].chips, 1000, 'and they got their bet back');
  room.destroy();
});

test('removing a player mid-coup: their bets still settle without them, nobody else is affected', async () => {
  const room = bacRoom(['9h', '2s', 'Kd', '3c']); // Player natural 9
  const a = room.addPlayer('A');
  const b = room.addPlayer('B');
  room.connect(a.id);
  room.connect(b.id);
  room.sit(a.id, 'baccarat');
  room.sit(b.id, 'baccarat');
  room.baccarat.placeBet(a.id, 'player', 10);
  room.baccarat.placeBet(b.id, 'player', 10);
  await until(() => room.baccarat.phase === 'dealing');
  room.removePlayer(a.id);
  await until(() => room.baccarat.phase === 'payout');
  assert.equal(b.chips, 1010);
  assert.equal(room.baccarat.lastHand.payouts.length, 1);
  room.destroy();
});

test('host reset voids a coup that has not been paid yet', async () => {
  const room = bacRoom(['9h', '2s', 'Kd', '3c']);
  const a = room.addPlayer('A');
  room.connect(a.id);
  room.sit(a.id, 'baccarat');
  room.baccarat.placeBet(a.id, 'player', 500);
  await until(() => room.baccarat.phase === 'results');
  room.resetBalances(a.id);
  assert.equal(a.chips, 1000);
  await until(() => room.baccarat.phase === 'payout');
  assert.equal(a.chips, 1000, 'the reset stands');
  room.destroy();
});
