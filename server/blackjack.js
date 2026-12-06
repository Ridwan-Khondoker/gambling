import crypto from 'node:crypto';
import { formatChips } from '../public/js/bets.js';
import {
  RANKS,
  SUITS,
  DECKS,
  SEATS,
  MAX_HANDS,
  handValue,
  isBlackjack,
  canSplit,
  dealerHits,
  dealerPeeks,
  handReturn,
  handResult,
  insuranceCost,
  insuranceReturn,
} from '../public/js/blackjack-rules.js';
import { fail as failWith } from './errors.js';
import { SkipVote } from './skip.js';

export { SEATS };

// A round: betting (settings.cardBetTime, or sooner if everyone skips) -> dealing (two cards each, the dealer's
// second face down) -> insurance (only under a dealer ace) -> playing (each hand
// in turn, first base first) -> dealer (hole card turned, draws to 17) ->
// results (losing bets swept) -> payout (winners paid) -> betting ...
export const BJ_TIMINGS = {
  betMs: null, // test override; normally settings.cardBetTime seconds
  cardMs: 450, // between cards while dealing
  insuranceMs: 8000,
  peekMs: 1200, // the dealer checks under an ace or a ten
  turnMs: 15000, // per decision; a hit starts the clock again
  awayTurnMs: 3000, // the turn of a player who has gone offline
  gapMs: 700, // after a hand is done, before the next one's turn
  dealerCardMs: 900,
  settleMs: 1000,
  resultsMs: 3500,
  payoutMs: 2500,
};

const RESHUFFLE_AT = 60; // cards left in the shoe before a round: a fresh shoe below this
const randomId = () => crypto.randomBytes(6).toString('hex');

/** A shuffled six-deck shoe. */
export function newShoe(random = (n) => crypto.randomInt(0, n)) {
  const cards = [];
  for (let d = 0; d < DECKS; d++) for (const s of SUITS) for (const r of RANKS) cards.push({ r, s });
  for (let i = cards.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export class BlackjackTable {
  /**
   * @param {import('./room.js').Room} room  the casino: players, chips, settings, log
   * @param {object} opts
   * @param {object} [opts.timings]
   * @param {{r:string,s:string}[]} [opts.cards]  tests: deal exactly these cards, in order
   */
  constructor(room, opts = {}) {
    this.room = room;
    this.timings = { ...BJ_TIMINGS, ...(opts.timings ?? {}) };
    this.stacked = opts.cards ? [...opts.cards] : null;
    this.shoe = [];
    this.shoeNo = 0;
    this.phase = 'betting';
    this.phaseStartedAt = null;
    this.phaseEndsAt = null;
    this.paused = true;
    this.round = 1;
    this.bets = []; // { id, playerId, amount } while betting
    this.lastBets = new Map(); // playerId -> the bet they played last round
    this.hands = []; // from the deal until the next betting window, in play order
    this.dealer = null; // { cards: [{ card, dealtAt, turnedAt }], peeked }
    this.insurance = null; // { offered: Set, decided: Set } during the insurance phase
    this.turn = null; // { handId, playerId, seat, startedAt, endsAt }
    this.lastRound = null;
    this.history = [];
    this.voidRound = null; // the host reset everyone mid-round: that round pays nothing
    this.skips = new SkipVote(room, 'blackjack');
    this.timer = null;
  }

  // ---------------------------------------------------------------- shoe

  newShoe() {
    this.shoe = newShoe();
    this.shoeNo += 1;
    this.room.addLog(`Blackjack: a fresh shoe (${DECKS} decks) is in.`);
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
    if (p.at !== 'blackjack') failWith('Take a seat at the blackjack table first.');
    return p;
  }

  requireBetting() {
    if (this.phase !== 'betting') failWith('No more bets — wait for the next round.');
  }

  betOf(playerId) {
    let sum = 0;
    for (const b of this.bets) if (b.playerId === playerId) sum += b.amount;
    return sum;
  }

  checkLimits(onCircle) {
    const { minBet, maxBet } = this.room.settings;
    if (onCircle < minBet) failWith(`Table minimum is ${formatChips(minBet)} per hand.`);
    if (maxBet > 0 && onCircle > maxBet) failWith(`Table maximum is ${formatChips(maxBet)} per hand.`);
  }

  placeBet(playerId, rawAmount) {
    const p = this.seated(playerId);
    this.requireBetting();
    const amount = Number(rawAmount);
    if (!Number.isInteger(amount) || amount < 1) failWith('That needs to be a whole number.');
    if (amount > p.chips) failWith('Not enough chips.');
    this.checkLimits(this.betOf(playerId) + amount);
    p.chips -= amount;
    this.bets.push({ id: randomId(), playerId, amount });
    this.room.touch();
  }

  /** Take back the last chip this player put in their circle. */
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

  clearBets(playerId) {
    this.seated(playerId);
    this.requireBetting();
    this.refund(playerId);
    this.room.touch();
  }

  /** Hand back a player's chips while bets are still open. */
  refund(playerId) {
    if (this.phase !== 'betting') return;
    const p = this.room.players.get(playerId);
    for (const b of this.bets) if (b.playerId === playerId && p) p.chips += b.amount;
    this.bets = this.bets.filter((b) => b.playerId !== playerId);
  }

  rebet(playerId) {
    const p = this.seated(playerId);
    this.requireBetting();
    const last = this.lastBets.get(playerId);
    if (!last) failWith('Nothing to repeat yet.');
    this.addToCircle(p, last);
  }

  doubleBet(playerId) {
    const p = this.seated(playerId);
    this.requireBetting();
    const current = this.betOf(playerId);
    if (!current) failWith('Place a bet first.');
    this.addToCircle(p, current);
  }

  addToCircle(p, amount) {
    if (amount > p.chips) failWith(`You need ${formatChips(amount)} chips for that.`);
    this.checkLimits(this.betOf(p.id) + amount);
    p.chips -= amount;
    this.bets.push({ id: randomId(), playerId: p.id, amount });
    this.room.touch();
  }

  /**
   * A player left the table (or the room): open bets come back; hands already dealt stand and
   * settle as usual; an insurance decision they owe counts as "no".
   */
  leave(playerId) {
    this.refund(playerId);
    if (this.insurance?.offered.has(playerId)) {
      this.insurance.decided.add(playerId);
      if (this.insurance.decided.size >= this.insurance.offered.size) this.peek();
    }
    for (const h of this.hands) if (h.playerId === playerId && h.status === 'playing') h.status = 'stood';
    if (this.turn?.playerId === playerId) this.endTurn();
  }

  // ---------------------------------------------------------------- the round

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
    this.skips.clear();
    this.hands = [];
    this.dealer = null;
    this.insurance = null;
    this.turn = null;
    this.setPhase('betting', this.betMs);
    this.schedule(this.betMs, () => this.startDeal());
  }

  /** Nobody is seated: stop the clock while betting (a round in progress still finishes). */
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
    if (this.phase !== 'betting' || this.paused) failWith('Betting is closed — wait for the next round.');
    if (on && !this.bets.length) failWith('Nobody has bet yet — put chips in your circle first.');
    this.skips.set(playerId, on);
    this.checkSkip();
    this.room.touch();
  }

  /** Deal now if there are bets and everyone at the table has asked to skip (also after someone leaves or drops). */
  checkSkip() {
    if (this.phase !== 'betting' || this.paused || !this.bets.length || !this.skips.ids.size || !this.skips.agreed()) return;
    clearTimeout(this.timer);
    this.startDeal();
  }

  idle() {
    this.paused = true;
    this.hands = [];
    this.dealer = null;
    this.insurance = null;
    this.turn = null;
    this.setPhase('betting', null);
  }

  startDeal() {
    if (this.phase !== 'betting') return;
    this.skips.clear();
    // Everyone's chips in their circle become one hand each, first base (seat 0) first.
    const byPlayer = new Map();
    for (const b of this.bets) byPlayer.set(b.playerId, (byPlayer.get(b.playerId) ?? 0) + b.amount);
    const hands = [];
    for (const [playerId, bet] of byPlayer) {
      const p = this.room.players.get(playerId);
      if (!p || p.at !== 'blackjack') {
        if (p) p.chips += bet;
        continue;
      }
      this.lastBets.set(playerId, bet);
      hands.push(this.newHand(playerId, p.seat, bet));
    }
    this.bets = [];
    if (!hands.length) {
      // Nobody bet: another betting window (if anyone is still here).
      if (this.room.anyoneAt('blackjack')) this.startBetting();
      else this.idle();
      this.room.touch();
      return;
    }
    hands.sort((a, b) => a.seat - b.seat);
    this.hands = hands;
    if (!this.stacked?.length && this.shoe.length < RESHUFFLE_AT) this.newShoe();
    this.dealer = { cards: [], peeked: false };
    // One card to each hand, the dealer's upcard, a second card each, the hole card face down.
    const order = [...hands, 'up', ...hands, 'hole'];
    const T = this.timings;
    this.setPhase('dealing', order.length * T.cardMs);
    let i = 0;
    const step = () => {
      if (this.phase !== 'dealing') return;
      const who = order[i];
      const at = Date.now();
      const card = this.draw();
      if (who === 'up') this.dealer.cards.push({ card, dealtAt: at, turnedAt: at });
      else if (who === 'hole') this.dealer.cards.push({ card, dealtAt: at, turnedAt: null });
      else who.cards.push({ card, dealtAt: at });
      i += 1;
      this.room.touch();
      if (i < order.length) this.schedule(T.cardMs, step);
      else this.schedule(T.cardMs, () => this.afterDeal());
    };
    step();
  }

  newHand(playerId, seat, bet) {
    return {
      id: randomId(),
      playerId,
      seat,
      index: 0,
      bet,
      cards: [],
      status: 'playing',
      doubled: false,
      fromSplit: false,
      splitAces: false,
      insurance: null,
      result: null,
      returned: null,
    };
  }

  afterDeal() {
    if (this.phase !== 'dealing') return;
    for (const h of this.hands) if (isBlackjack(this.cardsOf(h))) h.status = 'blackjack';
    const up = this.dealer.cards[0].card;
    if (up.r === 'A') {
      const offered = new Set();
      for (const h of this.hands) {
        const p = this.room.players.get(h.playerId);
        const cost = insuranceCost(h.bet);
        if (p && p.at === 'blackjack' && cost > 0 && p.chips >= cost) offered.add(h.playerId);
      }
      if (offered.size) {
        this.insurance = { offered, decided: new Set() };
        this.setPhase('insurance', this.timings.insuranceMs);
        this.schedule(this.timings.insuranceMs, () => this.peek());
        this.room.touch();
        return;
      }
    }
    this.peek();
  }

  takeInsurance(playerId, take) {
    const p = this.seated(playerId);
    if (this.phase !== 'insurance' || !this.insurance) failWith('Insurance is only offered when the dealer shows an ace.');
    if (!this.insurance.offered.has(playerId)) failWith('Insurance is not on offer to you.');
    if (this.insurance.decided.has(playerId)) failWith('You already decided.');
    if (take) {
      const hand = this.hands.find((h) => h.playerId === playerId);
      const cost = insuranceCost(hand.bet);
      if (cost > p.chips) failWith('Not enough chips for insurance.');
      p.chips -= cost;
      hand.insurance = cost;
    }
    this.insurance.decided.add(playerId);
    if (this.insurance.decided.size >= this.insurance.offered.size) this.peek();
    else this.room.touch();
  }

  /** Under an ace or a ten the dealer checks the hole card; a blackjack ends the round at once. */
  peek() {
    if (this.phase !== 'dealing' && this.phase !== 'insurance') return;
    this.insurance = null;
    const cards = this.cardsOf(this.dealer);
    const T = this.timings;
    if (dealerPeeks(cards[0])) {
      this.dealer.peeked = true;
      if (isBlackjack(cards)) {
        this.dealer.cards[1].turnedAt = Date.now();
        this.setPhase('dealer', T.peekMs);
        this.schedule(T.peekMs, () => this.settle());
        this.room.touch();
        return;
      }
    }
    this.setPhase('playing', null);
    this.turn = null;
    this.schedule(this.dealer.peeked ? T.peekMs : T.gapMs, () => this.nextTurn());
    this.room.touch();
  }

  cardsOf(hand) {
    return hand.cards.map((x) => x.card);
  }

  /** The next hand still to play gets the turn; when none is left, the dealer plays. */
  nextTurn() {
    if (this.phase !== 'playing') return;
    const hand = this.hands.find((h) => h.status === 'playing');
    if (!hand) {
      this.dealerPlays();
      return;
    }
    const p = this.room.players.get(hand.playerId);
    if (!p || p.at !== 'blackjack') {
      hand.status = 'stood';
      this.nextTurn();
      return;
    }
    this.startTurn(hand, p);
  }

  startTurn(hand, p) {
    const now = Date.now();
    const ms = p.online ? this.timings.turnMs : this.timings.awayTurnMs;
    this.turn = { handId: hand.id, playerId: hand.playerId, seat: hand.seat, startedAt: now, endsAt: now + ms };
    this.phaseEndsAt = now + ms;
    this.schedule(ms, () => {
      if (this.turn?.handId !== hand.id || hand.status !== 'playing') return;
      hand.status = 'stood';
      this.endTurn();
    });
    this.room.touch();
  }

  /** A hand is done: a short pause while its last card lands, then the next hand. */
  endTurn() {
    this.turn = null;
    this.phaseEndsAt = null;
    this.schedule(this.timings.gapMs, () => this.nextTurn());
    this.room.touch();
  }

  currentHand(playerId) {
    if (this.phase !== 'playing' || !this.turn || this.turn.playerId !== playerId) failWith("It's not your turn.");
    const hand = this.hands.find((h) => h.id === this.turn.handId);
    if (!hand || hand.status !== 'playing') failWith("It's not your turn.");
    return hand;
  }

  /** What the player whose turn it is can do with this hand. */
  options(hand) {
    const p = this.room.players.get(hand.playerId);
    const chips = p?.chips ?? 0;
    const two = hand.cards.length === 2;
    const handsOf = this.hands.filter((h) => h.playerId === hand.playerId).length;
    return {
      canDouble: two && !hand.splitAces && chips >= hand.bet,
      canSplit: two && !hand.splitAces && canSplit(this.cardsOf(hand)) && handsOf < MAX_HANDS && chips >= hand.bet,
    };
  }

  act(playerId, action) {
    const p = this.seated(playerId);
    const hand = this.currentHand(playerId);
    switch (action) {
      case 'hit':
        return this.hit(hand);
      case 'stand':
        hand.status = 'stood';
        return this.endTurn();
      case 'double':
        return this.double(p, hand);
      case 'split':
        return this.split(p, hand);
      default:
        failWith('Hit, stand, double or split.');
    }
  }

  dealTo(hand, at = Date.now()) {
    hand.cards.push({ card: this.draw(), dealtAt: at });
  }

  hit(hand) {
    this.dealTo(hand);
    const { total } = handValue(this.cardsOf(hand));
    if (total > 21) hand.status = 'bust';
    else if (total === 21) hand.status = 'stood';
    if (hand.status !== 'playing') return this.endTurn();
    const p = this.room.players.get(hand.playerId);
    this.startTurn(hand, p);
  }

  double(p, hand) {
    if (hand.cards.length !== 2 || hand.splitAces) failWith('You can only double on your first two cards.');
    if (p.chips < hand.bet) failWith('Not enough chips to double.');
    p.chips -= hand.bet;
    hand.bet *= 2;
    hand.doubled = true;
    this.dealTo(hand);
    hand.status = handValue(this.cardsOf(hand)).total > 21 ? 'bust' : 'stood';
    this.endTurn();
  }

  split(p, hand) {
    if (hand.cards.length !== 2 || hand.splitAces || !canSplit(this.cardsOf(hand))) failWith("Those two cards can't be split.");
    const mine = this.hands.filter((h) => h.playerId === p.id);
    if (mine.length >= MAX_HANDS) failWith(`You can split up to ${MAX_HANDS} hands.`);
    if (p.chips < hand.bet) failWith('Not enough chips to split.');
    p.chips -= hand.bet;
    const aces = hand.cards[0].card.r === 'A';
    const other = this.newHand(p.id, hand.seat, hand.bet);
    other.cards.push(hand.cards.pop());
    other.fromSplit = true;
    hand.fromSplit = true;
    this.hands.splice(this.hands.indexOf(hand) + 1, 0, other);
    this.hands.filter((h) => h.playerId === p.id).forEach((h, i) => (h.index = i));
    const now = Date.now();
    this.dealTo(hand, now);
    this.dealTo(other, now + this.timings.cardMs);
    if (aces) {
      // Split aces get one card each, and that's it.
      for (const h of [hand, other]) {
        h.splitAces = true;
        h.status = 'stood';
      }
      return this.endTurn();
    }
    if (handValue(this.cardsOf(other)).total === 21) other.status = 'stood';
    if (handValue(this.cardsOf(hand)).total === 21) {
      hand.status = 'stood';
      return this.endTurn();
    }
    this.startTurn(hand, p);
  }

  /** The hole card is turned; the dealer draws to 17 if anyone is still in. */
  dealerPlays() {
    this.turn = null;
    const T = this.timings;
    this.setPhase('dealer', null);
    this.dealer.cards[1].turnedAt = Date.now();
    this.room.touch();
    const live = this.hands.some((h) => h.status === 'stood');
    const draw = () => {
      if (this.phase !== 'dealer') return;
      if (live && dealerHits(this.cardsOf(this.dealer))) {
        const at = Date.now();
        this.dealer.cards.push({ card: this.draw(), dealtAt: at, turnedAt: at });
        this.room.touch();
        this.schedule(T.dealerCardMs, draw);
      } else this.schedule(T.settleMs, () => this.settle());
    };
    this.schedule(T.dealerCardMs, draw);
  }

  settle() {
    if (this.phase !== 'dealer' || !this.dealer) return;
    const cards = this.cardsOf(this.dealer);
    const { total } = handValue(cards);
    const dealer = { total, blackjack: isBlackjack(cards), bust: total > 21 };
    const perPlayer = new Map();
    const hands = this.hands.map((h) => {
      h.result = handResult({ cards: this.cardsOf(h), fromSplit: h.fromSplit }, dealer);
      h.returned = handReturn(h.result, h.bet);
      if (h.status === 'playing') h.status = 'stood';
      const insuranceReturned = h.insurance ? insuranceReturn(h.insurance, dealer.blackjack) : 0;
      const agg = perPlayer.get(h.playerId) ?? { wagered: 0, returned: 0 };
      agg.wagered += h.bet + (h.insurance ?? 0);
      agg.returned += h.returned + insuranceReturned;
      perPlayer.set(h.playerId, agg);
      return {
        handId: h.id,
        playerId: h.playerId,
        seat: h.seat,
        index: h.index,
        bet: h.bet,
        result: h.result,
        returned: h.returned,
        insurance: h.insurance,
        insuranceReturned,
      };
    });
    const payouts = [];
    for (const [playerId, agg] of perPlayer) {
      const p = this.room.players.get(playerId);
      if (!p) continue;
      payouts.push({ playerId, name: p.name, color: p.color, ...agg, net: agg.returned - agg.wagered });
    }
    payouts.sort((a, b) => b.net - a.net);
    this.history.unshift({ round: this.round, dealer: dealer.total, blackjack: dealer.blackjack, bust: dealer.bust });
    this.history = this.history.slice(0, 100);
    this.lastRound = { round: this.round, dealer, hands, payouts, paid: false };
    if (this.voidRound === this.round) this.lastRound.void = true;
    this.setPhase('results', this.timings.resultsMs);
    this.schedule(this.timings.resultsMs, () => this.payOut());
    this.room.touch();
  }

  payOut() {
    if (this.phase !== 'results' || !this.lastRound || this.lastRound.paid) return;
    const { round, dealer, payouts } = this.lastRound;
    if (!this.lastRound.void) {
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
    this.lastRound.paid = true;
    const call = dealer.blackjack ? 'dealer has blackjack' : dealer.bust ? `dealer busts with ${dealer.total}` : `dealer stands on ${dealer.total}`;
    const winners = payouts.filter((x) => x.net > 0);
    this.room.addLog(
      `Blackjack round ${round}: ${call}${winners.length ? ` — ${winners.map((w) => `${w.name} won ${formatChips(w.returned)} (+${formatChips(w.net)})`).join(', ')}` : '.'}`,
    );
    this.setPhase('payout', this.timings.payoutMs);
    this.schedule(this.timings.payoutMs, () => this.nextRound());
    this.room.touch();
  }

  nextRound() {
    this.round += 1;
    if (this.room.anyoneAt('blackjack')) this.startBetting();
    else this.idle();
    this.room.touch();
  }

  /** The host reset everyone's chips: open bets are dropped, and a round already dealt pays nothing. */
  resetBets() {
    if (this.phase === 'betting') this.bets = [];
    else if (this.lastRound && !this.lastRound.paid && this.lastRound.round === this.round) this.lastRound.void = true;
    else this.voidRound = this.round;
    this.lastBets.clear();
  }

  destroy() {
    clearTimeout(this.timer);
  }

  /** Chips a player has riding at this table right now (open bets, or hands not yet settled). */
  stakeOf(playerId) {
    let sum = this.betOf(playerId);
    if (['dealing', 'insurance', 'playing', 'dealer'].includes(this.phase)) {
      for (const h of this.hands) if (h.playerId === playerId) sum += h.bet + (h.insurance ?? 0);
    }
    return sum;
  }

  snapshot() {
    let dealer = null;
    if (this.dealer) {
      const shown = this.dealer.cards.filter((x) => x.turnedAt).map((x) => x.card);
      const value = shown.length ? handValue(shown) : null;
      const allUp = this.dealer.cards.length > 0 && this.dealer.cards.every((x) => x.turnedAt);
      dealer = {
        cards: this.dealer.cards.map((x) => ({ card: x.turnedAt ? x.card : null, dealtAt: x.dealtAt, turnedAt: x.turnedAt })),
        total: value?.total ?? null,
        soft: value?.soft ?? false,
        blackjack: allUp ? isBlackjack(shown) : null,
        bust: (value?.total ?? 0) > 21,
        peeked: this.dealer.peeked,
      };
    }
    let turn = null;
    if (this.turn) {
      const hand = this.hands.find((h) => h.id === this.turn.handId);
      turn = { ...this.turn, ...(hand ? this.options(hand) : { canDouble: false, canSplit: false }) };
    }
    return {
      phase: this.phase,
      phaseStartedAt: this.phaseStartedAt,
      phaseEndsAt: this.phaseEndsAt,
      paused: this.paused,
      round: this.round,
      shoe: { no: this.shoeNo, left: this.shoe.length },
      bets: this.bets.map(({ id, playerId, amount }) => ({ id, playerId, amount })),
      skips: this.skips.list(),
      hands: this.hands.map((h) => {
        const { total, soft } = handValue(this.cardsOf(h));
        return {
          id: h.id,
          playerId: h.playerId,
          seat: h.seat,
          index: h.index,
          bet: h.bet,
          cards: h.cards.map((x) => ({ card: x.card, dealtAt: x.dealtAt })),
          total,
          soft,
          status: h.status,
          doubled: h.doubled,
          fromSplit: h.fromSplit,
          insurance: h.insurance,
          result: h.result,
          returned: h.returned,
        };
      }),
      dealer,
      insurance: this.insurance && { offered: [...this.insurance.offered], decided: [...this.insurance.decided] },
      turn,
      lastRound: this.lastRound && { ...this.lastRound },
      history: this.history.slice(0, 60),
      canRebet: [...this.lastBets].filter(([, v]) => v > 0).map(([k]) => k),
    };
  }
}
