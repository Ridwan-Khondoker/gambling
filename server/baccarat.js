import crypto from 'node:crypto';
import { formatChips } from '../public/js/bets.js';
import { RANKS, SUITS, DECKS, SEATS, BAC_BETS, playHand, bacReturn, handTotal, cardValue } from '../public/js/baccarat-rules.js';
import { fail as failWith } from './errors.js';
import { SkipVote } from './skip.js';

export { SEATS };

// A coup: betting (settings.cardBetTime, or sooner if everyone skips) -> dealing (cards out face down, then
// turned: Player's two, Banker's two, any third cards) -> results (losing
// bets swept) -> payout (winners paid) -> betting ...
export const BAC_TIMINGS = {
  betMs: null, // test override; normally settings.cardBetTime seconds
  dealMs: 1600, // four cards slide out of the shoe; then the Player's are turned
  revealMs: 1200, // until the Banker's are turned
  drawMs: 1100, // a third card comes out
  flipMs: 800, // ...and is turned
  settleMs: 1000, // the call, then losing bets are swept
  resultsMs: 3500,
  payoutMs: 2500,
};

const randomId = () => crypto.randomBytes(6).toString('hex');

/** A shuffled eight-deck shoe. */
export function newShoe(random = (n) => crypto.randomInt(0, n)) {
  const cards = [];
  for (let d = 0; d < DECKS; d++) for (const s of SUITS) for (const r of RANKS) cards.push({ r, s });
  for (let i = cards.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export class BaccaratTable {
  /**
   * @param {import('./room.js').Room} room  the casino: players, chips, settings, log
   * @param {object} opts
   * @param {object} [opts.timings]
   * @param {{r:string,s:string}[]} [opts.cards]  tests: deal exactly these cards, in order
   */
  constructor(room, opts = {}) {
    this.room = room;
    this.timings = { ...BAC_TIMINGS, ...(opts.timings ?? {}) };
    this.stacked = opts.cards ? [...opts.cards] : null;
    this.shoe = [];
    this.shoeNo = 0;
    this.phase = 'betting';
    this.phaseStartedAt = null;
    this.phaseEndsAt = null;
    this.paused = true;
    this.round = 1;
    this.bets = []; // { id, playerId, key, amount }
    this.lastBets = new Map(); // playerId -> [{ key, amount }]
    this.hand = null; // what's on the felt: the cards dealt, face up once turned
    this.pending = null; // the whole coup, known only to the server until each card is turned
    this.lastHand = null;
    this.history = [];
    this.timer = null;
    this.skips = new SkipVote(room, 'baccarat');
  }

  // ---------------------------------------------------------------- shoe

  newShoe() {
    this.shoe = newShoe();
    this.shoeNo += 1;
    // As at a punto banco table: the first card is turned, and as many again as it counts are
    // burned (tens and faces count 10). They start the discard pile.
    const burn = 1 + (cardValue(this.shoe.pop()) || 10);
    this.shoe.splice(-(burn - 1));
    this.room.addLog(`Baccarat: a fresh shoe (${DECKS} decks) is in; ${burn} cards burned.`);
  }

  draw() {
    if (this.stacked?.length) return this.stacked.shift();
    if (!this.shoe.length) this.newShoe();
    return this.shoe.pop();
  }

  // ---------------------------------------------------------------- betting

  get betMs() {
    return this.timings.betMs ?? (this.room.settings.cardBetTime ?? this.room.settings.betTime) * 1000;
  }

  seated(playerId) {
    const p = this.room.players.get(playerId);
    if (!p) failWith('You are not in this room.');
    if (p.at !== 'baccarat') failWith('Take a seat at the baccarat table first.');
    return p;
  }

  requireBetting() {
    if (this.phase !== 'betting') failWith('No more bets — wait for the next coup.');
  }

  amountOn(playerId, key) {
    let sum = 0;
    for (const b of this.bets) if (b.playerId === playerId && b.key === key) sum += b.amount;
    return sum;
  }

  placeBet(playerId, key, rawAmount) {
    const p = this.seated(playerId);
    this.requireBetting();
    if (!Object.hasOwn(BAC_BETS, key)) failWith('Unknown bet.');
    const amount = Number(rawAmount);
    if (!Number.isInteger(amount) || amount < 1) failWith('That needs to be a whole number.');
    if (amount > p.chips) failWith('Not enough chips.');
    const onSpot = this.amountOn(playerId, key);
    const { minBet, maxBet } = this.room.settings;
    if (onSpot + amount < minBet) failWith(`Table minimum is ${formatChips(minBet)} per bet.`);
    if (maxBet > 0 && onSpot + amount > maxBet) failWith(`Table maximum is ${formatChips(maxBet)} per bet.`);
    p.chips -= amount;
    this.bets.push({ id: randomId(), playerId, key, amount });
    this.room.touch();
  }

  undoBet(playerId) {
    const p = this.seated(playerId);
    this.requireBetting();
    for (let i = this.bets.length - 1; i >= 0; i--) {
      if (this.bets[i].playerId === playerId) {
        p.chips += this.bets[i].amount;
        this.bets.splice(i, 1);
        this.room.touch();
        return;
      }
    }
  }

  /** Take back the last chip this player put on `key`. */
  removeSpot(playerId, key) {
    const p = this.seated(playerId);
    this.requireBetting();
    for (let i = this.bets.length - 1; i >= 0; i--) {
      const b = this.bets[i];
      if (b.playerId === playerId && b.key === key) {
        p.chips += b.amount;
        this.bets.splice(i, 1);
        this.room.touch();
        return;
      }
    }
  }

  clearBets(playerId) {
    this.seated(playerId);
    this.requireBetting();
    this.refund(playerId);
    this.room.touch();
  }

  /** Hand back a player's chips while bets are still open (leaving the table, leaving the room). */
  refund(playerId) {
    if (this.phase !== 'betting') return;
    const p = this.room.players.get(playerId);
    for (const b of this.bets) if (b.playerId === playerId && p) p.chips += b.amount;
    this.bets = this.bets.filter((b) => b.playerId !== playerId);
  }

  playerBets(playerId) {
    const map = new Map();
    for (const b of this.bets) if (b.playerId === playerId) map.set(b.key, (map.get(b.key) ?? 0) + b.amount);
    return [...map].map(([key, amount]) => ({ key, amount }));
  }

  rebet(playerId) {
    const p = this.seated(playerId);
    this.requireBetting();
    const last = this.lastBets.get(playerId);
    if (!last?.length) failWith('Nothing to repeat yet.');
    this.placeMany(p, last);
  }

  doubleBets(playerId) {
    const p = this.seated(playerId);
    this.requireBetting();
    const current = this.playerBets(playerId);
    if (!current.length) failWith('Place a bet first.');
    this.placeMany(p, current);
  }

  placeMany(p, list) {
    const total = list.reduce((s, b) => s + b.amount, 0);
    if (total > p.chips) failWith(`You need ${formatChips(total)} chips for that.`);
    const { maxBet } = this.room.settings;
    if (maxBet > 0) {
      for (const b of list) if (this.amountOn(p.id, b.key) + b.amount > maxBet) failWith(`Table maximum is ${formatChips(maxBet)} per bet.`);
    }
    for (const b of list) {
      p.chips -= b.amount;
      this.bets.push({ id: randomId(), playerId: p.id, key: b.key, amount: b.amount });
    }
    this.room.touch();
  }

  // ---------------------------------------------------------------- the coup

  schedule(ms, fn) {
    clearTimeout(this.timer);
    this.timer = setTimeout(fn, ms);
  }

  setPhase(phase, ms) {
    const now = Date.now();
    this.phase = phase;
    this.phaseStartedAt = now;
    this.phaseEndsAt = ms === null ? null : now + ms;
  }

  /** Someone sat down: open betting if the table was idle. */
  wake() {
    if (this.paused) this.startBetting();
  }

  startBetting() {
    this.paused = false;
    this.hand = null;
    this.pending = null;
    this.skips.clear();
    this.setPhase('betting', this.betMs);
    this.schedule(this.betMs, () => this.startDeal());
  }

  /** Nobody is seated: stop the clock while betting (a coup in progress still finishes). */
  pause() {
    if (this.paused || this.phase !== 'betting') return;
    clearTimeout(this.timer);
    this.paused = true;
    this.skips.clear();
    this.setPhase('betting', null);
  }

  /** Skip the rest of the betting window (or take that back with on = false). */
  skip(playerId, on = true) {
    this.seated(playerId);
    if (this.phase !== 'betting' || this.paused) failWith('Betting is closed — wait for the next coup.');
    this.skips.set(playerId, on);
    this.checkSkip();
    this.room.touch();
  }

  /** Deal now if everyone at the table has asked to skip (also after someone leaves or drops). */
  checkSkip() {
    if (this.phase !== 'betting' || this.paused || !this.skips.ids.size || !this.skips.agreed()) return;
    clearTimeout(this.timer);
    this.startDeal();
  }

  startDeal() {
    if (this.phase !== 'betting') return;
    this.skips.clear();
    if (!this.stacked?.length && this.shoe.length < 20) this.newShoe();
    const coup = playHand(() => this.draw());
    const T = this.timings;
    // The script every browser follows: cards out face down, then turned in the order a dealer turns them.
    const steps = [];
    let t = 0;
    steps.push({ t, deal: [['player', 0], ['banker', 0], ['player', 1], ['banker', 1]] });
    t += T.dealMs;
    steps.push({ t, turn: [['player', 0], ['player', 1]] });
    t += T.revealMs;
    steps.push({ t, turn: [['banker', 0], ['banker', 1]] });
    for (const side of ['player', 'banker']) {
      if (coup[side].length > 2) {
        t += T.drawMs;
        steps.push({ t, deal: [[side, 2]] });
        t += T.flipMs;
        steps.push({ t, turn: [[side, 2]] });
      }
    }
    t += T.settleMs;
    const now = Date.now();
    this.pending = coup;
    this.hand = { round: this.round, startedAt: now, endsAt: now + t, player: [], banker: [], playerTotal: null, bankerTotal: null };
    this.setPhase('dealing', t);
    this.runSteps(steps, 0, t);
    this.room.touch();
  }

  runSteps(steps, i, end) {
    const step = steps[i];
    if (!step) {
      this.schedule(end - (steps[i - 1]?.t ?? 0), () => this.settle());
      return;
    }
    const delay = step.t - (steps[i - 1]?.t ?? 0);
    const run = () => {
      if (this.phase !== 'dealing' || !this.hand) return;
      const at = Date.now();
      for (const [side, k] of step.deal ?? []) this.hand[side][k] = { card: null, dealtAt: at };
      for (const [side, k] of step.turn ?? []) {
        this.hand[side][k].card = this.pending[side][k];
        this.hand[side][k].turnedAt = at;
      }
      for (const side of ['player', 'banker']) {
        const shown = this.hand[side].filter((x) => x.card).map((x) => x.card);
        this.hand[`${side}Total`] = shown.length ? handTotal(shown) : null;
      }
      this.room.touch();
      this.runSteps(steps, i + 1, end);
    };
    if (i === 0) run();
    else this.schedule(delay, run);
  }

  settle() {
    if (this.phase !== 'dealing' || !this.pending) return;
    const coup = this.pending;
    // Each box is paid on everything a player has in it (so Banker's 5% is rounded once, not per chip).
    const boxes = new Map();
    for (const b of this.bets) {
      const id = `${b.playerId}:${b.key}`;
      const box = boxes.get(id) ?? { id, playerId: b.playerId, key: b.key, amount: 0 };
      box.amount += b.amount;
      boxes.set(id, box);
    }
    const perPlayer = new Map();
    const settledBets = [...boxes.values()].map((b) => {
      const returned = bacReturn(b.key, b.amount, coup.winner);
      const agg = perPlayer.get(b.playerId) ?? { wagered: 0, returned: 0 };
      agg.wagered += b.amount;
      agg.returned += returned;
      perPlayer.set(b.playerId, agg);
      return { ...b, returned, won: returned > b.amount, push: returned === b.amount };
    });
    const payouts = [];
    for (const [playerId, agg] of perPlayer) {
      const p = this.room.players.get(playerId);
      if (!p) continue;
      this.lastBets.set(playerId, this.playerBets(playerId));
      payouts.push({ playerId, name: p.name, color: p.color, ...agg, net: agg.returned - agg.wagered });
    }
    payouts.sort((a, b) => b.net - a.net);
    const entry = { round: this.round, winner: coup.winner, player: coup.playerTotal, banker: coup.bankerTotal, natural: coup.natural };
    this.history.unshift(entry);
    this.history = this.history.slice(0, 100);
    this.lastHand = { ...entry, cards: { player: coup.player, banker: coup.banker }, bets: settledBets, payouts, paid: false };
    this.bets = [];
    this.setPhase('results', this.timings.resultsMs);
    this.schedule(this.timings.resultsMs, () => this.payOut());
    this.room.touch();
  }

  payOut() {
    if (this.phase !== 'results' || !this.lastHand || this.lastHand.paid) return;
    const { round, winner, player, banker, payouts } = this.lastHand;
    if (!this.lastHand.void) {
      for (const x of payouts) {
        const p = this.room.players.get(x.playerId);
        if (!p) continue;
        p.chips = Math.min(1_000_000_000, p.chips + x.returned);
        p.stats.net += x.net;
        p.stats.spins += 1;
        if (x.net > 0) {
          p.stats.wins += 1;
          p.stats.biggestWin = Math.max(p.stats.biggestWin, x.net);
        }
      }
    }
    this.lastHand.paid = true;
    const call = winner === 'tie' ? `Tie at ${player}` : `${winner === 'banker' ? 'Banker' : 'Player'} wins ${Math.max(player, banker)} to ${Math.min(player, banker)}`;
    const winners = payouts.filter((x) => x.net > 0);
    this.room.addLog(
      `Baccarat coup ${round}: ${call}${winners.length ? ` — ${winners.map((w) => `${w.name} won ${formatChips(w.returned)} (+${formatChips(w.net)})`).join(', ')}` : '.'}`,
    );
    this.setPhase('payout', this.timings.payoutMs);
    this.schedule(this.timings.payoutMs, () => this.nextRound());
    this.room.touch();
  }

  nextRound() {
    this.round += 1;
    if (this.room.anyoneAt('baccarat')) this.startBetting();
    else {
      this.paused = true;
      this.hand = null;
      this.pending = null;
      this.setPhase('betting', null);
    }
    this.room.touch();
  }

  /** The host reset everyone's chips: hand back open bets, and don't pay out a coup already dealt. */
  resetBets() {
    if (this.phase === 'betting') this.bets = [];
    else if (this.lastHand && !this.lastHand.paid && this.lastHand.round === this.round) this.lastHand.void = true;
    else if (this.phase === 'dealing') this.bets = [];
    this.lastBets.clear();
  }

  destroy() {
    clearTimeout(this.timer);
  }

  /** Cards of the coup in play that have not come out of the shoe yet. */
  undealt() {
    if (this.phase !== 'dealing' || !this.pending || !this.hand) return 0;
    const dealt = this.hand.player.filter(Boolean).length + this.hand.banker.filter(Boolean).length;
    return this.pending.player.length + this.pending.banker.length - dealt;
  }

  snapshot() {
    return {
      phase: this.phase,
      phaseStartedAt: this.phaseStartedAt,
      phaseEndsAt: this.phaseEndsAt,
      paused: this.paused,
      round: this.round,
      // cards of this coup still to come out count as in the shoe (the coup is drawn whole at the start)
      shoe: { no: this.shoeNo, left: this.shoe.length + this.undealt() },
      bets: this.bets.map(({ id, playerId, key, amount }) => ({ id, playerId, key, amount })),
      skips: this.skips.list(),
      hand: this.hand,
      lastHand: this.lastHand && { ...this.lastHand },
      history: this.history.slice(0, 60),
      canRebet: [...this.lastBets].filter(([, v]) => v.length).map(([k]) => k),
    };
  }
}
