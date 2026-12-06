// The casino floor: the 3D room (lobby3d.js) plus what's drawn over it — a
// plate over each table saying what's on and who's there, and a tag on every
// seat with the player sitting in it. Pointing at a table opens its plate;
// choosing it takes you to your seat.
import { Lobby3D } from './lobby3d.js';
import { cardName, bacDiscards } from './baccarat-rules.js';
import { bjDiscards } from './blackjack-rules.js';
import { formatChips, shortChips, colorOf } from './bets.js';
import { MACHINE_NAMES, MACHINE_COLORS, betLevels } from './slots-rules.js';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const COARSE = matchMedia('(pointer: coarse)').matches;

export const TABLES = {
  roulette: { name: 'Roulette', blurb: 'Call where the ball lands. A single number pays 35 to 1.', seats: 5, open: true },
  baccarat: { name: 'Baccarat', blurb: 'Back the Player, the Banker or a Tie. The hand closest to 9 wins.', seats: 7, open: true, limited: true },
  blackjack: { name: 'Blackjack', blurb: 'Beat the dealer to 21 without going over. Blackjack pays 3 to 2.', seats: 7, open: true, limited: true },
  slots: { name: 'Slots', blurb: 'Four machines, five reels, ten lines. Three stars start free spins.', seats: 4, open: true, limited: true, unit: 'machines' },
};

export class Floor {
  /**
   * @param {object} ctx
   *   stage, onChoose(id), me() -> my player id, state() -> room snapshot, clockOffset(), panelInset()
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.stage = ctx.stage;
    this.plates = $('#plates', this.stage);
    this.plateEls = new Map();
    this.seatEls = new Map(); // playerId -> tag
    this.active = false;
    for (const [id, t] of Object.entries(TABLES)) this.buildPlate(id, t);
    $('#floorHint').textContent = COARSE
      ? 'Tap a table to see who’s there · tap again to sit down · drag to look around'
      : 'Point at a table to see who’s there · click to sit down · drag to look around';
    this.lobby = this.createLobby();
  }

  createLobby() {
    try {
      return new Lobby3D(this.stage, {
        onHover: (id) => this.onHover(id),
        onSelect: (id) => this.ctx.onChoose(id),
        onFrame: (lb) => this.onFrame(lb),
        // the room is centred on the whole window; the side panel floats over it
        safeArea: () => ({ left: 0, right: 0, top: 14, bottom: 58 }),
        // close to a table the shot moves clear of the panel, to land where the table's own view starts
        panelInset: () => this.ctx.panelInset(),
      });
    } catch (err) {
      console.error(err);
      this.stage.insertAdjacentHTML(
        'beforeend',
        '<div class="no-gl"><b>The casino needs 3D graphics.</b><span>Your browser could not start WebGL. Try a recent Chrome, Safari, Edge or Firefox, or turn on hardware acceleration.</span></div>',
      );
      // Without the room, the plates become a plain list of tables.
      this.stage.classList.add('flat');
      return null;
    }
  }

  buildPlate(id, t) {
    const el = document.createElement('div');
    el.className = `plate${t.soon ? ' soon' : ''}`;
    el.dataset.id = id;
    el.innerHTML = `<div class="plate-card">
      <div class="plate-head"><span class="plate-name">${esc(t.name)}</span><span class="plate-count">${esc(t.soon ?? '')}</span></div>
      <div class="plate-body"><div class="plate-inner">
        <p>${esc(t.blurb)}</p>
        ${t.soon ? '' : `<div class="plate-status"></div><div class="plate-row"><div class="faces"></div><span class="plate-limits"></span></div>
        <button class="btn btn-gold btn-sm plate-go">Take a seat</button>`}
      </div></div></div>`;
    el.querySelector('.plate-go')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.ctx.onChoose(id);
    });
    el.addEventListener('pointerenter', () => !COARSE && this.lobby && !this.lobby.focus && this.lobby.setHover(id));
    el.addEventListener('click', () => {
      if (!this.lobby) return this.ctx.onChoose(id);
      if (el.classList.contains('edge')) {
        this.lobby.panTo(id);
        return this.lobby.setHover(id);
      }
      return COARSE && this.lobby.hover !== id ? this.lobby.setHover(id) : this.ctx.onChoose(id);
    });
    this.plates.appendChild(el);
    this.plateEls.set(id, el);
  }

  // ------------------------------------------------------------------ showing the floor

  /** Come (back) onto the floor; from a table, the camera pulls back out from it. */
  async show(fromTable = null) {
    this.active = true;
    document.body.classList.remove('flying');
    if (!this.lobby) return;
    this.lobby.setHover(null);
    if (fromTable) {
      this.lobby.snapTo(fromTable);
      document.body.classList.add('flying');
      await new Promise((r) => requestAnimationFrame(r));
      await this.lobby.flyTo(null, 1300);
      document.body.classList.remove('flying');
    } else if (this.lobby.focus) {
      this.lobby.focus = null;
      this.lobby.fly = null;
    }
  }

  hide() {
    this.active = false;
  }

  /** Fly in to a table before taking a seat there. */
  async flyIn(id) {
    if (!this.lobby || !this.active) return;
    this.lobby.setHover(id);
    document.body.classList.add('flying');
    await this.lobby.flyTo(id, 1250);
  }

  // ------------------------------------------------------------------ live state

  update(state) {
    if (!state) return;
    const me = this.ctx.me();
    const here = (id) => state.players.filter((p) => p.at === id);
    const { minBet, maxBet } = state.settings;
    const limits = `Bets ${formatChips(minBet)} – ${maxBet ? formatChips(maxBet) : 'no limit'}`;
    for (const [id, t] of Object.entries(TABLES)) {
      if (t.soon) continue;
      const el = this.plateEls.get(id);
      const people = here(id);
      const mine = people.some((p) => p.id === me);
      const full = t.limited && people.length >= t.seats && !mine;
      const count = people.length
        ? t.limited
          ? `${people.length} of ${t.seats} ${t.unit ?? 'seats'} taken`
          : `${people.length} playing`
        : 'Open · be the first';
      el.querySelector('.plate-count').textContent = count;
      el.querySelector('.faces').innerHTML = people
        .slice(0, 7)
        .map((p) => `<i style="--c:${p.color}" title="${esc(p.name)}" class="${p.online ? '' : 'away'}">${esc(p.name[0].toUpperCase())}</i>`)
        .join('');
      const levels = id === 'slots' ? betLevels(state.settings) : null;
      el.querySelector('.plate-limits').textContent = levels ? `Spins ${formatChips(levels[0])} – ${formatChips(levels.at(-1))}` : limits;
      const go = el.querySelector('.plate-go');
      go.textContent = full ? (id === 'slots' ? 'Every machine taken' : 'Table full') : mine ? (id === 'slots' ? 'Back to your machine' : 'Back to your seat') : id === 'slots' ? 'Pick a machine' : 'Take a seat';
      go.disabled = full;
      el.classList.toggle('full', full);
    }

    // the live tables
    if (this.lobby) {
      const settled = (state.phase === 'results' || state.phase === 'payout') && state.lastRound?.round === state.round;
      const rbets = settled ? state.lastRound.bets.filter((b) => b.returned > 0) : state.bets;
      this.lobby.setRoulette(rbets, state.phase === 'spinning' ? state.spin : null, this.ctx.clockOffset(), state.history[0]?.number ?? 0);

      const bac = state.baccarat;
      const seatOf = new Map(state.players.filter((p) => p.at === 'baccarat').map((p) => [p.id, p.seat]));
      const bsettled = (bac.phase === 'results' || bac.phase === 'payout') && bac.lastHand?.round === bac.round;
      const list = bsettled ? bac.lastHand.bets.filter((b) => b.returned > 0) : bac.bets;
      const agg = new Map();
      for (const b of list) {
        const seat = seatOf.get(b.playerId);
        if (seat === undefined || seat === null) continue;
        const k = `${seat}:${b.key}`;
        agg.set(k, { seat, key: b.key, amount: (agg.get(k)?.amount ?? 0) + b.amount });
      }
      const cards = bac.hand
        ? {
            player: bac.hand.player.filter(Boolean).map((x) => (x.card ? cardName(x.card) : 'back')),
            banker: bac.hand.banker.filter(Boolean).map((x) => (x.card ? cardName(x.card) : 'back')),
          }
        : null;
      this.lobby.setBaccarat(cards, [...agg.values()]);
      this.lobby.setSlots?.(state.slots?.machines, this.ctx.clockOffset());

      const bj = state.blackjack;
      const of = new Map();
      for (const h of bj.hands) of.set(h.seat, (of.get(h.seat) ?? 0) + 1);
      const hands = bj.hands.map((h) => ({ seat: h.seat, index: h.index, of: of.get(h.seat), cards: h.cards.map((x) => cardName(x.card)) }));
      const dealer = bj.dealer ? bj.dealer.cards.map((x) => (x.card ? cardName(x.card) : 'back')) : [];
      const stacks = [];
      if (bj.phase === 'betting') {
        const bjSeat = new Map(state.players.filter((p) => p.at === 'blackjack').map((p) => [p.id, p.seat]));
        const sums = new Map();
        for (const b of bj.bets) {
          const seat = bjSeat.get(b.playerId);
          if (seat !== undefined && seat !== null) sums.set(seat, (sums.get(seat) ?? 0) + b.amount);
        }
        for (const [seat, amount] of sums) stacks.push({ seat, index: 0, of: 1, amount });
      } else {
        for (const h of bj.hands) {
          if (h.status !== 'bust' && h.returned !== 0) stacks.push({ seat: h.seat, index: h.index, of: of.get(h.seat), amount: Math.max(h.bet, h.returned ?? 0) });
          if (h.insurance && (bj.phase === 'insurance' || bj.dealer?.blackjack)) stacks.push({ seat: h.seat, index: 0, of: 1, amount: h.insurance, insurance: true });
        }
      }
      this.lobby.setBlackjack(hands, dealer, stacks);
      this.lobby.setDiscards?.({ baccarat: bacDiscards(bac), blackjack: bjDiscards(bj) });
    }

    // seat tags
    const seen = new Set();
    for (const p of state.players) {
      if (!p.at || p.seat === null || !TABLES[p.at] || p.seat >= TABLES[p.at].seats) continue;
      seen.add(p.id);
      let t = this.seatEls.get(p.id);
      if (!t) {
        t = { el: document.createElement('div') };
        t.el.className = 'seat-tag';
        this.plates.appendChild(t.el);
        this.seatEls.set(p.id, t);
      }
      t.table = p.at;
      t.seat = p.seat;
      t.el.style.setProperty('--c', p.color);
      t.el.classList.toggle('me', p.id === me);
      t.el.classList.toggle('away', !p.online);
      const html = `<b>${esc(p.name[0].toUpperCase())}</b><span>${esc(p.id === me ? `${p.name} (you)` : p.name)}</span>`;
      if (t.html !== html) {
        t.html = html;
        t.el.innerHTML = html;
      }
    }
    for (const [id, t] of this.seatEls) {
      if (seen.has(id)) continue;
      t.el.remove();
      this.seatEls.delete(id);
    }
    const others = state.players.filter((p) => p.id !== me && p.online).length;
    $('#floorSub').textContent = `Every table is open · ${others ? `${others} ${others === 1 ? 'friend' : 'friends'} here` : 'invite friends with the room code'}`;
    this.tick();
  }

  /** The status line on each plate (with its countdown). */
  tick() {
    if (!this.active) return;
    const state = this.ctx.state();
    if (!state) return;
    const now = Date.now() + this.ctx.clockOffset();
    const secs = (endsAt) => (endsAt ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : null);
    // roulette
    let r;
    if (state.phase === 'betting') r = state.paused ? 'Waiting for players' : `Bets open · ${secs(state.phaseEndsAt)}s`;
    else if (state.phase === 'spinning') r = 'Ball in play';
    else if (state.lastRound) r = `${state.lastRound.number} ${state.lastRound.color} came up`;
    this.setStatus('roulette', r, state.history.slice(0, 6).map((x) => `<i class="hnum ${colorOf(x.number)}">${x.number}</i>`).join(''));
    // baccarat
    const bac = state.baccarat;
    let b;
    if (bac.phase === 'betting') b = bac.paused ? 'Waiting for players' : `Bets open · ${secs(bac.phaseEndsAt)}s`;
    else if (bac.phase === 'dealing') b = 'Cards out';
    else if (bac.lastHand) {
      const h = bac.lastHand;
      b = h.winner === 'tie' ? `Tie at ${h.player}` : `${h.winner === 'banker' ? 'Banker' : 'Player'} won ${Math.max(h.player, h.banker)}–${Math.min(h.player, h.banker)}`;
    }
    this.setStatus('baccarat', b, bac.history.slice(0, 8).map((x) => `<i class="bead w-${x.winner}">${x.winner[0].toUpperCase()}</i>`).join(''));
    // blackjack
    const bj = state.blackjack;
    let j;
    if (bj.phase === 'betting') j = bj.paused ? 'Waiting for players' : `Bets open · ${secs(bj.phaseEndsAt)}s`;
    else if (bj.phase === 'dealing') j = 'Cards out';
    else if (bj.phase === 'insurance') j = 'Insurance offered';
    else if (bj.phase === 'playing') {
      const p = bj.turn && state.players.find((x) => x.id === bj.turn.playerId);
      j = p ? `${p.name} to play` : 'Hands in play';
    } else if (bj.phase === 'dealer') j = 'Dealer plays';
    else if (bj.lastRound) {
      const d = bj.lastRound.dealer;
      j = d.blackjack ? 'Dealer blackjack' : d.bust ? `Dealer bust with ${d.total}` : `Dealer stood on ${d.total}`;
    }
    const marks = bj.history
      .slice(0, 6)
      .map((x) => `<i class="dmark d-${x.blackjack ? 'bj' : x.bust ? 'bust' : 'stand'}">${x.blackjack ? 'BJ' : x.dealer}</i>`)
      .join('');
    this.setStatus('blackjack', j, marks);
    // slots: the latest big win on the bank, and which machines are in use
    const sl = state.slots;
    if (sl) {
      const top = sl.recent?.[0];
      const busy = sl.machines.filter((m) => m.playerId).length;
      let s;
      if (top && now - top.at < 15 * 60 * 1000) s = `${top.name} won ${shortChips(top.amount)} on ${MACHINE_NAMES[top.seat]}${top.kind === 'free' ? ' free spins' : ''}`;
      else if (busy) s = `${busy} ${busy === 1 ? 'machine' : 'machines'} in play`;
      else s = 'Every machine free';
      const dots = sl.machines
        .map((m) => `<i class="smark${m.playerId ? ' on' : ''}" style="--c:${MACHINE_COLORS[m.seat]}" title="${esc(MACHINE_NAMES[m.seat])}${m.playerId ? '' : ' · free'}"></i>`)
        .join('');
      this.setStatus('slots', s, dots);
    }
  }

  setStatus(id, text, trail) {
    const el = this.plateEls.get(id)?.querySelector('.plate-status');
    if (!el) return;
    const html = `<span>${esc(text ?? '')}</span><span class="trail">${trail}</span>`;
    if (el.dataset.html !== html) {
      el.dataset.html = html;
      el.innerHTML = html;
    }
  }

  // ------------------------------------------------------------------ over the canvas

  onFrame(lb) {
    if (!this.active) return;
    const { w, h } = lb.size;
    const edges = { left: [], right: [] };
    for (const [id, el] of this.plateEls) {
      const e = lb.entries.get(id);
      const s = lb.screenOf(id, e.plate);
      // on a narrow screen, tables off to the side show as a tab at the edge that slides the view over
      const side = lb.portrait && !TABLES[id].soon ? (s.x < 24 ? 'left' : s.x > w - 24 ? 'right' : '') : '';
      el.classList.toggle('edge', !!side);
      el.dataset.side = side;
      if (side) edges[side].push({ el, far: side === 'left' ? -s.x : s.x - w });
      else place(el, s.x, s.y, s.z, lb);
    }
    // tabs on the same side stack upwards, the nearest table lowest
    for (const side of ['left', 'right']) {
      edges[side].sort((a, b) => a.far - b.far);
      edges[side].forEach((t, i) => place(t.el, side === 'left' ? 8 : w - 8, h * 0.7 - i * 46, 0, lb));
    }
    for (const t of this.seatEls.values()) {
      const e = lb.entries.get(t.table);
      const at = e?.seats[t.seat];
      if (!at) continue;
      const s = lb.screenOf(t.table, at);
      place(t.el, s.x, s.y, s.z, lb);
    }
  }

  onHover(id) {
    document.body.classList.toggle('floor-hover', !!id);
    for (const [pid, el] of this.plateEls) {
      el.classList.toggle('open', pid === id);
      el.classList.toggle('dim', !!id && pid !== id);
    }
    for (const t of this.seatEls.values()) t.el.classList.toggle('named', t.table === id);
  }

  /** Light up a table from outside the canvas (the players list). */
  point(id) {
    if (this.lobby && !this.lobby.focus) this.lobby.setHover(id);
  }
}

function place(el, x, y, z, lb) {
  const off = z > 1 || x < -200 || y < -200 || x > lb.size.w + 200 || y > lb.size.h + 200;
  el.style.visibility = off ? 'hidden' : '';
  el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
}
