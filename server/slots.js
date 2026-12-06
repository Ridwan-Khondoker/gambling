import crypto from 'node:crypto';
import { formatChips } from '../public/js/bets.js';
import { MACHINES, MACHINE_NAMES, STRIPS, FREE_MULT, betLevels, gridOf, evaluate } from '../public/js/slots-rules.js';
import { fail } from './errors.js';

export { MACHINES };

// The slot bank: one machine per seat, each played on its own. A spin is settled the moment it
// is made (the bet comes off, any win goes on); the browser then spins the reels to the stops.
export const MIN_GAP_MS = 700; // a player's spins at least this far apart
export const BIG_WIN = 25; // a win of this many times the bet makes the room log
const CHIP_CAP = 1_000_000_000;
const RECENT = 12;

export class SlotsTable {
  /**
   * @param {import('./room.js').Room} room  the casino: players, chips, settings, log
   * @param {object} opts
   * @param {(n: number) => number} [opts.random]  integer 0..n-1 (crypto by default)
   * @param {() => number[] | null} [opts.stops]  tests: the next spin's stops (null rolls them)
   * @param {number} [opts.minGapMs]
   */
  constructor(room, opts = {}) {
    this.room = room;
    this.random = opts.random ?? ((n) => crypto.randomInt(0, n));
    this.scripted = opts.stops ?? null;
    this.minGapMs = opts.minGapMs ?? MIN_GAP_MS;
    this.state = new Map(); // playerId -> { free: { left, total, bet, won } | null, lastSpinAt }
    this.lastSpin = Array(MACHINES).fill(null); // the last spin made on each machine
    this.recent = []; // notable wins, newest first
    this.nextId = 1;
    this.spinsTotal = 0;
  }

  seated(playerId) {
    const p = this.room.players.get(playerId);
    if (!p) fail('You are not in this room.');
    if (p.at !== 'slots' || p.seat === null) fail('Take a seat at a slot machine first.');
    return p;
  }

  stateOf(playerId) {
    let st = this.state.get(playerId);
    if (!st) {
      st = { free: null, lastSpinAt: 0 };
      this.state.set(playerId, st);
    }
    return st;
  }

  rollStops() {
    const scripted = this.scripted?.();
    if (scripted) return [...scripted];
    return STRIPS.map((strip) => this.random(strip.length));
  }

  /** Free spins a player has waiting (0 if none). */
  freeLeft(playerId) {
    return this.state.get(playerId)?.free?.left ?? 0;
  }

  /** A player sat down at `seat`: the machine starts fresh. */
  sitDown(seat) {
    if (seat !== null && seat >= 0 && seat < MACHINES) this.lastSpin[seat] = null;
  }

  /**
   * One spin. While free spins run the bet is the one they were won at and nothing is charged;
   * otherwise `rawBet` must be one of the machine's bets and is taken off the player's chips.
   */
  spin(playerId, rawBet) {
    const p = this.seated(playerId);
    const st = this.stateOf(playerId);
    const now = Date.now();
    if (st.lastSpinAt && now - st.lastSpinAt < this.minGapMs) fail('The reels are still spinning.');
    let bet;
    if (st.free) bet = st.free.bet;
    else {
      bet = Number(rawBet);
      if (!betLevels(this.room.settings).includes(bet)) fail("Pick one of the machine's bets.");
      if (p.chips < bet) fail('Not enough chips for that bet.');
      p.chips -= bet;
    }
    st.lastSpinAt = now;
    const spin = this.play(p, st, bet);
    this.lastSpin[p.seat] = spin;
    this.room.touch();
    return { spin };
  }

  /** Roll, pay and record one spin (the bet, if any, is already taken). */
  play(p, st, bet, { quiet = false } = {}) {
    const free = st.free;
    const stops = this.rollStops();
    const result = evaluate(gridOf(stops), bet, free ? FREE_MULT : 1);
    p.chips = Math.min(CHIP_CAP, p.chips + result.total);

    const net = result.total - (free ? 0 : bet);
    p.stats.spins += 1;
    p.stats.net += net;
    if (result.total > 0) p.stats.wins += 1;
    if (net > 0) p.stats.biggestWin = Math.max(p.stats.biggestWin, net);
    this.spinsTotal += 1;

    let freeInfo = null;
    if (free) {
      freeInfo = { no: free.total - free.left + 1, of: free.total };
      free.left -= 1;
      free.won += result.total;
    }
    const trigger = result.scatter.freeSpins;
    if (trigger) {
      if (st.free) {
        st.free.left += trigger;
        st.free.total += trigger;
      } else st.free = { left: trigger, total: trigger, bet, won: 0 };
    }
    let freeDone;
    if (st.free && st.free.left === 0) {
      freeDone = { total: st.free.total, won: st.free.won };
      st.free = null;
    }

    const spin = {
      id: this.nextId++,
      playerId: p.id,
      seat: p.seat,
      at: Date.now(),
      bet,
      stops,
      lines: result.lines,
      scatter: result.scatter,
      total: result.total,
      free: freeInfo,
      freeLeft: st.free?.left ?? 0,
      trigger,
    };
    if (freeDone) spin.freeDone = freeDone;

    const machine = MACHINE_NAMES[p.seat] ?? 'the slots';
    if (!quiet) {
      if (result.total >= BIG_WIN * bet) {
        this.room.addLog(`${p.name} won ${formatChips(result.total)} on ${machine}.`);
        this.note(p, 'win', result.total, bet);
      }
      if (trigger) {
        this.room.addLog(
          free
            ? `${p.name} won ${trigger} more free spins on ${machine}.`
            : `${p.name} hit ${trigger} free spins on ${machine}.`,
        );
      }
      if (freeDone) {
        this.room.addLog(`${p.name}'s free spins on ${machine} paid ${formatChips(freeDone.won)}.`);
        this.note(p, 'free', freeDone.won, bet);
      }
    }
    return spin;
  }

  note(p, kind, amount, bet) {
    this.recent.unshift({ id: this.nextId++, playerId: p.id, name: p.name, color: p.color, seat: p.seat, amount, bet, kind, at: Date.now() });
    this.recent = this.recent.slice(0, RECENT);
  }

  /**
   * A player leaves the bank (another table, the floor, the room, or their machine is given to
   * someone else): free spins they still have are played out now and paid.
   */
  leave(playerId) {
    const st = this.state.get(playerId);
    const p = this.room.players.get(playerId);
    if (st?.free && p) {
      let played = 0;
      let paid = 0;
      let last = null;
      while (st.free) {
        last = this.play(p, st, st.free.bet, { quiet: true });
        played += 1;
        paid += last.total;
      }
      const machine = MACHINE_NAMES[p.seat] ?? 'the slots';
      this.room.addLog(`${p.name}'s ${played} free spin${played === 1 ? '' : 's'} on ${machine} paid ${formatChips(paid)}.`);
      this.note(p, 'free', last.freeDone.won, last.bet);
    }
    this.state.delete(playerId);
  }

  /** The host reset everyone's chips: free spins and the machines' last spins go. */
  reset() {
    this.state.clear();
    this.lastSpin.fill(null);
    this.recent = [];
  }

  destroy() {}

  snapshot() {
    const holders = Array(MACHINES).fill(null);
    for (const p of this.room.players.values()) {
      if (p.at === 'slots' && p.seat !== null && p.seat < MACHINES) holders[p.seat] = p.id;
    }
    return {
      machines: holders.map((playerId, seat) => {
        const free = playerId ? this.state.get(playerId)?.free : null;
        return { seat, playerId, spin: this.lastSpin[seat], free: free ? { ...free } : null };
      }),
      recent: this.recent,
      spinsTotal: this.spinsTotal,
    };
  }
}
