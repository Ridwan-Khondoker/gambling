import crypto from 'node:crypto';
import { BETS, betReturn, colorOf, formatChips } from '../public/js/bets.js';
import { GameError, fail } from './errors.js';
import { BaccaratTable, SEATS as BAC_SEATS } from './baccarat.js';
import { BlackjackTable, SEATS as BJ_SEATS } from './blackjack.js';
import { SlotsTable, MACHINES } from './slots.js';

export { GameError };

export const MAX_PLAYERS = 12;
export const MAX_NAME = 16;
export const MAX_CHIPS = 1_000_000_000;

const PLAYER_COLORS = [
  '#f5c542', '#4fc3f7', '#ef5350', '#66bb6a', '#ba68c8', '#ff8a65',
  '#4db6ac', '#f06292', '#9ccc65', '#7986cb', '#ffd54f', '#a1887f',
];

export const DEFAULT_SETTINGS = {
  betTime: 25, // seconds in each roulette betting window; the wheel spins automatically at zero
  cardBetTime: 10, // seconds in each betting window at baccarat and blackjack (players can skip the rest)
  startingChips: 10_000, // one bankroll per player, shared by every table in the room
  minBet: 1,
  maxBet: 0, // per spot, per player; 0 = no limit
  laPartage: false, // even-money bets lose only half on zero
  locked: false, // no new players can join
};

// A round: betting (settings.betTime) -> spinning -> results (marker on the
// winning number, losing bets swept) -> payout (winners paid) -> betting ...
export const TIMINGS = {
  spinMs: 15000,
  resultsMs: 5000,
  payoutMs: 3000,
  hostGraceMs: 90_000,
  betMs: null, // test override; normally settings.betTime seconds
};

export const BET_TIME_RANGE = { min: 5, max: 120 };

// The tables a player can sit at. Everyone starts on the casino floor (at: null).
// Seats fill from the middle of the table outward.
export const TABLES = {
  roulette: { seats: 5, limited: false, order: [2, 1, 3, 0, 4] }, // more can play than there are stools
  baccarat: { seats: BAC_SEATS, limited: true, order: [3, 2, 4, 1, 5, 0, 6] },
  blackjack: { seats: BJ_SEATS, limited: true, order: [3, 2, 4, 1, 5, 0, 6] },
  slots: { seats: MACHINES, limited: true, order: [1, 2, 0, 3] }, // one player per machine
};

const randomToken = () => crypto.randomBytes(18).toString('base64url');
const randomId = () => crypto.randomBytes(6).toString('hex');

export function cleanName(raw) {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME);
  if (!name) fail('Pick a name first.');
  return name;
}

function toInt(v, { min = -Infinity, max = Infinity } = {}) {
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n)) fail('That needs to be a whole number.');
  if (n < min || n > max) fail(`Value must be between ${formatChips(min)} and ${formatChips(max)}.`);
  return n;
}

export class Room {
  /**
   * @param {string} code
   * @param {object} opts
   * @param {(room: Room) => void} [opts.onChange]   state changed; broadcast a snapshot
   * @param {(type: string, payload: any) => void} [opts.onEvent]  one-off events (spin, results, chat)
   * @param {() => number} [opts.random]  returns integer 0..36 for the winning number
   * @param {object} [opts.timings]
   * @param {object} [opts.baccarat]  { timings, cards } for the baccarat table
   * @param {object} [opts.blackjack]  { timings, cards } for the blackjack table
   * @param {object} [opts.slots]  { random, stops, minGapMs } for the slot machines
   */
  constructor(code, opts = {}) {
    this.code = code;
    this.onChange = opts.onChange ?? (() => {});
    this.onEvent = opts.onEvent ?? (() => {});
    this.pickNumber = opts.random ?? (() => crypto.randomInt(0, 37));
    this.timings = { ...TIMINGS, ...(opts.timings ?? {}) };
    this.settings = { ...DEFAULT_SETTINGS, ...(opts.settings ?? {}) };
    this.createdAt = Date.now();
    this.lastActivity = Date.now();

    this.players = new Map();
    this.hostId = null;
    this.bets = []; // { id, playerId, key, amount }
    // Rounds run on their own: betting -> spinning -> results -> betting ...
    // The loop pauses while nobody is connected and resumes when someone returns.
    this.phase = 'betting';
    this.phaseStartedAt = null;
    this.phaseEndsAt = null;
    this.paused = true;
    this.round = 1;
    this.spin = null;
    this.lastRound = null;
    this.history = [];
    this.log = [];
    this.chat = [];
    this.requests = [];

    this.timer = null;
    this.hostGraceTimer = null;
    this.baccarat = new BaccaratTable(this, opts.baccarat);
    this.blackjack = new BlackjackTable(this, opts.blackjack);
    this.slots = new SlotsTable(this, opts.slots);
  }

  // ---------------------------------------------------------------- players

  addPlayer(rawName) {
    if (this.settings.locked && this.players.size > 0) fail('This room is locked by the host.');
    if (this.players.size >= MAX_PLAYERS) fail(`This room is full (${MAX_PLAYERS} players max).`);
    let name = cleanName(rawName);
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    if (taken.has(name.toLowerCase())) {
      let i = 2;
      while (taken.has(`${name} ${i}`.toLowerCase())) i++;
      name = `${name.slice(0, MAX_NAME - 3)} ${i}`;
    }
    const usedColors = new Set([...this.players.values()].map((p) => p.color));
    const color = PLAYER_COLORS.find((c) => !usedColors.has(c)) ?? PLAYER_COLORS[this.players.size % PLAYER_COLORS.length];
    const player = {
      id: randomId(),
      token: randomToken(),
      name,
      color,
      chips: this.settings.startingChips,
      online: true,
      sockets: 0,
      lastBets: [],
      at: null, // which table: null (the floor), 'roulette', 'baccarat', 'blackjack' or 'slots'
      seat: null,
      joinedAt: Date.now(),
      stats: { net: 0, biggestWin: 0, spins: 0, wins: 0, received: this.settings.startingChips },
    };
    this.players.set(player.id, player);
    if (!this.hostId) this.hostId = player.id;
    this.addLog(`${name} joined the room${player.chips ? ` with ${formatChips(player.chips)} chips` : ''}.`);
    this.touch();
    return player;
  }

  findByToken(token) {
    if (!token) return null;
    for (const p of this.players.values()) if (p.token === token) return p;
    return null;
  }

  connect(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.sockets += 1;
    const wasOffline = !p.online;
    p.online = true;
    if (playerId === this.hostId) this.clearHostGrace();
    if (wasOffline) this.addLog(`${p.name} is back.`);
    if (this.paused) this.startBetting();
    if (p.at === 'baccarat') this.baccarat.wake();
    if (p.at === 'blackjack') this.blackjack.wake();
    this.touch();
  }

  disconnect(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.sockets = Math.max(0, p.sockets - 1);
    if (p.sockets === 0) {
      p.online = false;
      if (playerId === this.hostId) this.startHostGrace();
      if (!this.anyoneOnline) this.pause();
      if (!this.anyoneAt('baccarat')) this.baccarat.pause();
      if (!this.anyoneAt('blackjack')) this.blackjack.pause();
      this.checkSkips();
    }
    this.touch();
  }

  removePlayer(playerId, reason = 'left the room') {
    const p = this.players.get(playerId);
    if (!p) return;
    // Refund anything still on the felt (only possible while betting).
    if (this.phase === 'betting') {
      for (const b of this.bets) if (b.playerId === playerId) p.chips += b.amount;
      this.bets = this.bets.filter((b) => b.playerId !== playerId);
    }
    this.baccarat.refund(playerId);
    this.baccarat.lastBets.delete(playerId);
    this.slots.leave(playerId); // free spins still to come are played out and paid
    this.players.delete(playerId);
    // Blackjack hands already dealt stand and settle without them.
    this.blackjack.leave(playerId);
    this.blackjack.lastBets.delete(playerId);
    this.requests = this.requests.filter((r) => r.playerId !== playerId);
    this.addLog(`${p.name} ${reason}.`);
    if (this.hostId === playerId) this.reassignHost();
    if (!this.anyoneOnline) this.pause();
    if (!this.anyoneAt('baccarat')) this.baccarat.pause();
    if (!this.anyoneAt('blackjack')) this.blackjack.pause();
    this.checkSkips();
    this.touch();
  }

  /** Someone left a card table or dropped: the ones still there may all have asked to skip. */
  checkSkips() {
    this.baccarat.checkSkip();
    this.blackjack.checkSkip();
  }

  /** Online players sitting at `table`. */
  anyoneAt(table) {
    for (const p of this.players.values()) if (p.online && p.at === table) return true;
    return false;
  }

  /**
   * Move a player to a table (or back to the floor with null). Bets still open at the table
   * they leave come back to them; bets already in play there settle as usual.
   */
  sit(playerId, rawTable) {
    const p = this.requirePlayer(playerId);
    const table = Object.hasOwn(TABLES, rawTable) ? rawTable : null;
    if (rawTable != null && !table) fail('That table is not open yet.');
    if (p.at === table) return { at: p.at, seat: p.seat };
    let seat = null;
    if (table) {
      seat = this.freeSeat(table);
      if (seat === null && TABLES[table].limited) {
        // Someone who wandered off keeps their stool only until it's needed.
        const away = [...this.players.values()].find((o) => o.at === table && !o.online);
        if (away) {
          if (table === 'baccarat') this.baccarat.refund(away.id);
          if (table === 'blackjack') this.blackjack.leave(away.id);
          if (table === 'slots') this.slots.leave(away.id);
          seat = away.seat;
          away.at = null;
          away.seat = null;
        }
      }
      if (seat === null && TABLES[table].limited) {
        if (table === 'slots') fail(`Every slot machine is taken (${MACHINES} machines).`);
        fail(`The ${table} table is full (${TABLES[table].seats} seats).`);
      }
    }
    const from = p.at;
    if (from === 'baccarat') this.baccarat.refund(playerId);
    else if (from === 'blackjack') this.blackjack.leave(playerId);
    else if (from === 'slots') this.slots.leave(playerId);
    else if (this.phase === 'betting') {
      // From roulette (or the floor): hand back roulette chips still on the felt.
      for (const b of this.bets) if (b.playerId === playerId) p.chips += b.amount;
      this.bets = this.bets.filter((b) => b.playerId !== playerId);
    }
    p.at = table;
    p.seat = seat;
    if (table === 'slots') this.slots.sitDown(seat);
    if (table === 'baccarat' && p.online) this.baccarat.wake();
    if (from === 'baccarat' && !this.anyoneAt('baccarat')) this.baccarat.pause();
    if (table === 'blackjack' && p.online) this.blackjack.wake();
    if (from === 'blackjack' && !this.anyoneAt('blackjack')) this.blackjack.pause();
    if (from === 'baccarat' || from === 'blackjack') this.checkSkips();
    this.touch();
    return { at: p.at, seat: p.seat };
  }

  freeSeat(table) {
    const taken = new Set();
    for (const o of this.players.values()) if (o.at === table && o.seat !== null) taken.add(o.seat);
    return TABLES[table].order.find((i) => !taken.has(i)) ?? null;
  }

  reassignHost() {
    const candidates = [...this.players.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    const next = candidates.find((p) => p.online) ?? candidates[0];
    this.hostId = next ? next.id : null;
    if (next) this.addLog(`${next.name} is now the host.`);
  }

  startHostGrace() {
    this.clearHostGrace();
    this.hostGraceTimer = setTimeout(() => {
      this.hostGraceTimer = null;
      const host = this.players.get(this.hostId);
      const someoneOnline = [...this.players.values()].some((p) => p.online);
      if (host && !host.online && someoneOnline) {
        this.addLog(`${host.name} has been away a while.`);
        this.reassignHost();
        this.touch();
      }
    }, this.timings.hostGraceMs);
    this.hostGraceTimer.unref?.();
  }

  clearHostGrace() {
    if (this.hostGraceTimer) clearTimeout(this.hostGraceTimer);
    this.hostGraceTimer = null;
  }

  get isEmpty() {
    return this.players.size === 0;
  }

  get anyoneOnline() {
    return [...this.players.values()].some((p) => p.online);
  }

  // ---------------------------------------------------------------- betting

  requirePlayer(playerId) {
    const p = this.players.get(playerId);
    if (!p) fail('You are not in this room.');
    return p;
  }

  requireBetting() {
    if (this.phase !== 'betting') fail('No more bets — wait for the next round.');
  }

  placeBet(playerId, key, rawAmount) {
    const p = this.requirePlayer(playerId);
    if (p.at && p.at !== 'roulette') fail('Take a seat at the roulette table first.');
    this.requireBetting();
    if (!BETS.has(key)) fail('Unknown bet.');
    const amount = toInt(rawAmount, { min: 1, max: MAX_CHIPS });
    if (amount > p.chips) fail('Not enough chips.');
    const onSpot = this.amountOn(playerId, key);
    const { minBet, maxBet } = this.settings;
    if (onSpot + amount < minBet) fail(`Table minimum is ${formatChips(minBet)} per spot.`);
    if (maxBet > 0 && onSpot + amount > maxBet) fail(`Table maximum is ${formatChips(maxBet)} per spot.`);
    p.chips -= amount;
    this.bets.push({ id: randomId(), playerId, key, amount });
    this.touch();
  }

  amountOn(playerId, key) {
    let sum = 0;
    for (const b of this.bets) if (b.playerId === playerId && b.key === key) sum += b.amount;
    return sum;
  }

  undoBet(playerId) {
    const p = this.requirePlayer(playerId);
    this.requireBetting();
    for (let i = this.bets.length - 1; i >= 0; i--) {
      if (this.bets[i].playerId === playerId) {
        p.chips += this.bets[i].amount;
        this.bets.splice(i, 1);
        this.touch();
        return;
      }
    }
  }

  /** Take back the last chip this player put on `key` (anything under it stays). */
  removeSpot(playerId, key) {
    const p = this.requirePlayer(playerId);
    this.requireBetting();
    for (let i = this.bets.length - 1; i >= 0; i--) {
      const b = this.bets[i];
      if (b.playerId === playerId && b.key === key) {
        p.chips += b.amount;
        this.bets.splice(i, 1);
        this.touch();
        return;
      }
    }
  }

  clearBets(playerId) {
    const p = this.requirePlayer(playerId);
    this.requireBetting();
    for (const b of this.bets) if (b.playerId === playerId) p.chips += b.amount;
    this.bets = this.bets.filter((b) => b.playerId !== playerId);
    this.touch();
  }

  playerBets(playerId) {
    const map = new Map();
    for (const b of this.bets) {
      if (b.playerId === playerId) map.set(b.key, (map.get(b.key) ?? 0) + b.amount);
    }
    return [...map].map(([key, amount]) => ({ key, amount }));
  }

  rebet(playerId) {
    const p = this.requirePlayer(playerId);
    if (p.at && p.at !== 'roulette') fail('Take a seat at the roulette table first.');
    this.requireBetting();
    if (!p.lastBets.length) fail('Nothing to repeat yet.');
    this.placeMany(p, p.lastBets);
  }

  doubleBets(playerId) {
    const p = this.requirePlayer(playerId);
    if (p.at && p.at !== 'roulette') fail('Take a seat at the roulette table first.');
    this.requireBetting();
    const current = this.playerBets(playerId);
    if (!current.length) fail('Place a bet first.');
    this.placeMany(p, current);
  }

  placeMany(p, list) {
    const total = list.reduce((s, b) => s + b.amount, 0);
    if (total > p.chips) fail(`You need ${formatChips(total)} chips for that.`);
    const { maxBet } = this.settings;
    if (maxBet > 0) {
      for (const b of list) {
        if (this.amountOn(p.id, b.key) + b.amount > maxBet) fail(`Table maximum is ${formatChips(maxBet)} per spot.`);
      }
    }
    for (const b of list) {
      if (!BETS.has(b.key)) continue;
      p.chips -= b.amount;
      this.bets.push({ id: randomId(), playerId: p.id, key: b.key, amount: b.amount });
    }
    this.touch();
  }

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

  // ---------------------------------------------------------------- the round loop

  get betMs() {
    return this.timings.betMs ?? this.settings.betTime * 1000;
  }

  /** Open a betting window; the wheel spins by itself when it closes. */
  startBetting() {
    this.paused = false;
    this.setPhase('betting', this.betMs);
    this.schedule(this.betMs, () => this.startSpin());
  }

  /** Nobody is connected: stop the clock (bets stay on the felt). */
  pause() {
    // Only an open betting window is stopped. A spin in flight still settles,
    // and nextRound() won't open another window if nobody is around.
    if (this.paused || this.phase !== 'betting') return;
    clearTimeout(this.timer);
    this.paused = true;
    this.setPhase('betting', null);
  }

  startSpin() {
    if (this.phase !== 'betting') return;
    clearTimeout(this.timer);
    const result = this.pickNumber();
    const now = Date.now();
    this.setPhase('spinning', this.timings.spinMs);
    this.spin = {
      round: this.round,
      result,
      startedAt: now,
      duration: this.timings.spinMs,
      // Shared animation seed so every client sees the same ball path.
      seed: crypto.randomInt(0, 2 ** 31),
      laps: 6 + crypto.randomInt(0, 3),
    };
    this.onEvent('spin', this.publicSpin());
    this.schedule(this.timings.spinMs, () => this.settle());
    this.touch();
  }

  publicSpin() {
    return this.spin ? { ...this.spin } : null;
  }

  settle() {
    if (this.phase !== 'spinning' || !this.spin) return;
    const result = this.spin.result;
    const color = colorOf(result);
    const opts = { laPartage: this.settings.laPartage };
    const perPlayer = new Map();
    const settledBets = this.bets.map((b) => {
      const returned = betReturn(b.key, b.amount, result, opts);
      const agg = perPlayer.get(b.playerId) ?? { wagered: 0, returned: 0 };
      agg.wagered += b.amount;
      agg.returned += returned;
      perPlayer.set(b.playerId, agg);
      return { ...b, returned, won: returned > b.amount };
    });

    const payouts = [];
    for (const [playerId, agg] of perPlayer) {
      const p = this.players.get(playerId);
      if (!p) continue;
      p.lastBets = this.playerBets(playerId);
      payouts.push({ playerId, name: p.name, color: p.color, ...agg, net: agg.returned - agg.wagered });
    }
    payouts.sort((a, b) => b.net - a.net);

    this.history.unshift({ round: this.round, number: result, color });
    this.history = this.history.slice(0, 100);
    this.lastRound = { round: this.round, number: result, color, bets: settledBets, payouts, paid: false };

    // The marker goes on the number and losing bets come off; winners are paid in the next phase.
    this.bets = [];
    this.setPhase('results', this.timings.resultsMs);
    this.onEvent('result', this.lastRound);
    this.schedule(this.timings.resultsMs, () => this.payOut());
    this.touch();
  }

  payOut() {
    if (this.phase !== 'results' || !this.lastRound || this.lastRound.paid) return;
    const { round, number, color, payouts } = this.lastRound;
    for (const x of payouts) {
      const p = this.players.get(x.playerId);
      if (!p) continue; // left the table before being paid
      p.chips = Math.min(MAX_CHIPS, p.chips + x.returned);
      p.stats.net += x.net;
      p.stats.spins += 1;
      if (x.net > 0) {
        p.stats.wins += 1;
        p.stats.biggestWin = Math.max(p.stats.biggestWin, x.net);
      }
    }
    this.lastRound.paid = true;

    const winners = payouts.filter((x) => x.net > 0);
    const headline = `Roulette round ${round}: ${number} ${color}`;
    this.addLog(
      winners.length
        ? `${headline} — ${winners.map((w) => `${w.name} won ${formatChips(w.returned)} (+${formatChips(w.net)})`).join(', ')}`
        : `${headline}${payouts.length ? ' — house sweeps the table' : ''}.`,
    );

    this.setPhase('payout', this.timings.payoutMs);
    this.onEvent('payout', { round });
    this.schedule(this.timings.payoutMs, () => this.nextRound());
    this.touch();
  }

  nextRound() {
    this.round += 1;
    this.spin = null;
    if (this.anyoneOnline) this.startBetting();
    else {
      this.paused = true;
      this.setPhase('betting', null);
    }
    this.touch();
  }

  // ---------------------------------------------------------------- host

  requireHost(playerId) {
    if (playerId !== this.hostId) fail('Only the host can do that.');
  }

  grant(hostId, targetId, rawAmount) {
    this.requireHost(hostId);
    const target = this.requirePlayer(targetId);
    const amount = toInt(rawAmount, { min: -MAX_CHIPS, max: MAX_CHIPS });
    if (amount === 0) return;
    const before = target.chips;
    target.chips = Math.max(0, Math.min(MAX_CHIPS, target.chips + amount));
    const delta = target.chips - before;
    target.stats.received += delta;
    this.requests = this.requests.filter((r) => r.playerId !== targetId);
    const host = this.players.get(hostId);
    this.addLog(
      delta >= 0
        ? `${host.name} gave ${target.name} ${formatChips(delta)} chips.`
        : `${host.name} took ${formatChips(-delta)} chips from ${target.name}.`,
      'bank',
    );
    this.onEvent('grant', { playerId: targetId, delta, by: host.name });
    this.touch();
  }

  setChips(hostId, targetId, rawAmount) {
    this.requireHost(hostId);
    const target = this.requirePlayer(targetId);
    const amount = toInt(rawAmount, { min: 0, max: MAX_CHIPS });
    this.grant(hostId, targetId, amount - target.chips);
  }

  kick(hostId, targetId) {
    this.requireHost(hostId);
    if (targetId === hostId) fail('You cannot kick yourself.');
    const target = this.requirePlayer(targetId);
    this.removePlayer(targetId, 'was removed by the host');
    return target;
  }

  transferHost(hostId, targetId) {
    this.requireHost(hostId);
    const target = this.requirePlayer(targetId);
    this.hostId = target.id;
    this.addLog(`${target.name} is now the host.`);
    this.touch();
  }

  updateSettings(hostId, patch = {}) {
    this.requireHost(hostId);
    const s = { ...this.settings };
    if ('betTime' in patch) s.betTime = toInt(patch.betTime, BET_TIME_RANGE);
    if ('cardBetTime' in patch) s.cardBetTime = toInt(patch.cardBetTime, BET_TIME_RANGE);
    if ('startingChips' in patch) s.startingChips = toInt(patch.startingChips, { min: 0, max: MAX_CHIPS });
    if ('minBet' in patch) s.minBet = toInt(patch.minBet, { min: 1, max: MAX_CHIPS });
    if ('maxBet' in patch) s.maxBet = toInt(patch.maxBet, { min: 0, max: MAX_CHIPS });
    if ('laPartage' in patch) s.laPartage = Boolean(patch.laPartage);
    if ('locked' in patch) s.locked = Boolean(patch.locked);
    if (s.maxBet > 0 && s.maxBet < s.minBet) fail('Max bet must be at least the min bet.');
    const changed = Object.keys(s).filter((k) => s[k] !== this.settings[k]);
    this.settings = s;
    // A new betting window length applies from the next round.
    if (changed.length) this.addLog('Host updated the house rules.');
    this.touch();
  }

  resetBalances(hostId) {
    this.requireHost(hostId);
    if (this.phase !== 'betting') fail('Wait until betting opens to reset.');
    for (const b of this.bets) {
      const p = this.players.get(b.playerId);
      if (p) p.chips += b.amount;
    }
    this.bets = [];
    this.baccarat.resetBets();
    this.blackjack.resetBets();
    this.slots.reset();
    for (const p of this.players.values()) {
      p.chips = this.settings.startingChips;
      p.stats = { net: 0, biggestWin: 0, spins: 0, wins: 0, received: this.settings.startingChips };
      p.lastBets = [];
    }
    this.requests = [];
    this.addLog(`Host reset everyone to ${formatChips(this.settings.startingChips)} chips.`, 'bank');
    this.touch();
  }

  // ---------------------------------------------------------------- requests & chat

  requestChips(playerId, rawAmount) {
    const p = this.requirePlayer(playerId);
    const amount = toInt(rawAmount, { min: 1, max: MAX_CHIPS });
    if (this.requests.some((r) => r.playerId === playerId)) fail('You already have a request waiting.');
    this.requests.push({ id: randomId(), playerId, amount, at: Date.now() });
    this.addLog(`${p.name} asked the host for ${formatChips(amount)} chips.`, 'bank');
    this.onEvent('request', { playerId, name: p.name, amount });
    this.touch();
  }

  resolveRequest(hostId, requestId, approve) {
    this.requireHost(hostId);
    const req = this.requests.find((r) => r.id === requestId);
    if (!req) fail('That request is gone.');
    this.requests = this.requests.filter((r) => r.id !== requestId);
    const p = this.players.get(req.playerId);
    if (approve && p) this.grant(hostId, req.playerId, req.amount);
    else if (p) this.addLog(`Host declined ${p.name}'s chip request.`, 'bank');
    this.touch();
  }

  sendChat(playerId, raw) {
    const p = this.requirePlayer(playerId);
    const text = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 240);
    if (!text) return;
    const msg = { id: randomId(), playerId, name: p.name, color: p.color, text, at: Date.now() };
    this.chat.push(msg);
    this.chat = this.chat.slice(-100);
    this.onEvent('chat', msg);
    this.lastActivity = Date.now();
  }

  // ---------------------------------------------------------------- misc

  addLog(text, kind = 'table') {
    this.log.unshift({ id: randomId(), text, kind, at: Date.now() });
    this.log = this.log.slice(0, 80);
  }

  touch() {
    this.lastActivity = Date.now();
    this.onChange(this);
  }

  destroy() {
    clearTimeout(this.timer);
    this.clearHostGrace();
    this.baccarat.destroy();
    this.blackjack.destroy();
    this.slots.destroy();
  }

  snapshot() {
    const betTotals = new Map();
    for (const b of this.bets) betTotals.set(b.playerId, (betTotals.get(b.playerId) ?? 0) + b.amount);
    const bacTotals = new Map();
    for (const b of this.baccarat.bets) bacTotals.set(b.playerId, (bacTotals.get(b.playerId) ?? 0) + b.amount);
    return {
      code: this.code,
      serverNow: Date.now(),
      hostId: this.hostId,
      phase: this.phase,
      phaseStartedAt: this.phaseStartedAt,
      phaseEndsAt: this.phaseEndsAt,
      paused: this.paused,
      round: this.round,
      settings: this.settings,
      players: [...this.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map((p) => ({
          id: p.id,
          name: p.name,
          color: p.color,
          chips: p.chips,
          online: p.online,
          onTable: betTotals.get(p.id) ?? 0,
          onBac: bacTotals.get(p.id) ?? 0,
          onBj: this.blackjack.stakeOf(p.id),
          freeSpins: this.slots.freeLeft(p.id),
          at: p.at,
          seat: p.seat,
          hasLastBets: p.lastBets.length > 0,
          stats: p.stats,
        })),
      bets: this.bets.map(({ id, playerId, key, amount }) => ({ id, playerId, key, amount })),
      spin: this.publicSpin(),
      lastRound: this.lastRound,
      history: this.history.slice(0, 60),
      log: this.log.slice(0, 40),
      requests: this.requests,
      baccarat: this.baccarat.snapshot(),
      blackjack: this.blackjack.snapshot(),
      slots: this.slots.snapshot(),
    };
  }
}
