// The baccarat table screen: the 3D table (baccarat3d.js) plus everything drawn
// over it — the countdown, the scoreboard, the call at the end of each coup,
// the running total of each hand, who is sitting where, and the chip dock.
import { Baccarat3D } from './baccarat3d.js';
import { BAC_BETS, bacReturn, bacDiscards } from './baccarat-rules.js';
import { formatChips, shortChips } from './bets.js';
import { renderSkip } from './skip-ui.js';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const COARSE = matchMedia('(pointer: coarse)').matches;
const HINT = COARSE
  ? 'Tap Player, Banker or Tie in your place to bet · hold to take one back'
  : 'Click Player, Banker or Tie in your place to bet · right-click to take one back';
const NAMES = { player: 'Player', banker: 'Banker', tie: 'Tie' };
const CARD_HOLD_MS = 1800; // how long the camera stays on the cards once the coup is called

/** The camera is in close on the cards while they are dealt, and for a moment once the coup is called. */
function cardsInFocus(bac, now) {
  return bac.phase === 'dealing' || (bac.phase === 'results' && now - bac.phaseStartedAt < CARD_HOLD_MS);
}

export class BaccaratView {
  /**
   * @param {object} ctx
   *   stage, call(event, payload), toast(text, kind), sound, chip() -> selected chip value,
   *   me() -> my player id, players() -> Map, state() -> room snapshot, clockOffset(), panelInset(), outOfChips()
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.stage = ctx.stage;
    this.active = false;
    this.el = {
      hud: $('.hud', this.stage),
      phase: $('#bacPhase'),
      phaseText: $('#bacPhaseText'),
      phaseSub: $('#bacPhaseSub'),
      clock: $('#bacClock'),
      clockFill: $('#bacClockFill'),
      announce: $('#bacAnnounce'),
      band: $('#bacBand'),
      road: $('#bacRoad'),
      stats: $('#bacStats'),
      onTable: $('#bacOnTable'),
      balance: $('#bacBalance'),
      hint: $('#bacHint'),
      totals: { player: $('#bacTotalPlayer'), banker: $('#bacTotalBanker') },
      tags: $('#bacTags'),
      controls: $('.controls', this.stage),
      floats: $('#bacFloats'),
    };
    this.el.hint.textContent = HINT;
    this.scene = this.createScene();
    this.tagEls = new Map();
    this.shownResult = null;
    this.bandRound = null;
    this.lastTick = null;
    this.paidRound = null;

    $('#bacUndo').addEventListener('click', () => {
      ctx.sound.remove();
      ctx.call('bac:undo');
    });
    $('#bacClear').addEventListener('click', () => {
      ctx.sound.remove();
      ctx.call('bac:clear');
    });
    $('#bacRebet').addEventListener('click', () => ctx.call('bac:rebet'));
    $('#bacDouble').addEventListener('click', () => ctx.call('bac:double'));
    $('#bacSkip').addEventListener('click', (e) => {
      ctx.sound.chip(true);
      ctx.call('bac:skip', { on: !e.currentTarget.dataset.on });
    });

    const ro = new ResizeObserver(() => this.fit());
    ro.observe(this.stage);
    ro.observe(this.el.hud);
    ro.observe(this.el.controls);
  }

  createScene() {
    try {
      return new Baccarat3D(this.stage, {
        sound: this.ctx.sound,
        onPlace: (key) => this.place(key),
        onRemove: (key) => this.remove(key),
        onHover: (key) => this.hover(key),
        safeArea: () => this.safeArea(),
        onFrame: (scene) => this.onFrame(scene),
      });
    } catch (err) {
      console.error(err);
      this.stage.insertAdjacentHTML(
        'beforeend',
        '<div class="no-gl"><b>This table needs 3D graphics.</b><span>Your browser could not start WebGL. Try a recent Chrome, Safari, Edge or Firefox, or turn on hardware acceleration.</span></div>',
      );
      return new Proxy({}, { get: () => () => {} });
    }
  }

  // ------------------------------------------------------------------ layout

  safeArea() {
    const H = this.stage.clientHeight;
    const compact = this.stage.classList.contains('compact');
    const hudH = this.el.hud.offsetHeight;
    const dock = this.el.controls.firstElementChild;
    const dockTop = this.el.controls.offsetTop + (dock?.offsetTop ?? 0);
    const side = this.ctx.panelInset();
    return {
      top: hudH + (compact ? 30 : 18),
      bottom: Math.max(8, H - dockTop + (compact ? 4 : 8)),
      left: compact ? 6 : 26,
      right: (compact ? 6 : 26) + side,
    };
  }

  fit() {
    const W = this.stage.clientWidth - this.ctx.panelInset();
    const H = this.stage.clientHeight;
    if (!W || !H) return;
    this.stage.classList.toggle('compact', W < 700 || H < 440);
    this.stage.classList.toggle('narrow', W < 1040);
    this.scene.retarget?.(true);
  }

  // ------------------------------------------------------------------ showing the table

  /** The table comes on screen: lay out the coup as it stands, without replaying it. */
  show() {
    this.active = true;
    this.shownResult = null;
    this.scene.shown = null;
    this.el.tags.innerHTML = '';
    this.tagEls.clear();
    this.render(null, false);
    requestAnimationFrame(() => this.fit());
  }

  hide() {
    this.active = false;
    this.scene.setHover?.(null);
  }

  update(state, prev) {
    if (!this.active) return;
    this.render(prev, true);
  }

  get bac() {
    return this.ctx.state()?.baccarat;
  }

  /** My seat from the room snapshot. */
  mySeat() {
    const me = this.ctx.players().get(this.ctx.me());
    return me?.at === 'baccarat' ? me.seat : null;
  }

  render(prev, animate) {
    const state = this.ctx.state();
    const bac = state?.baccarat;
    if (!bac) return;
    const pb = prev?.baccarat;
    const players = this.ctx.players();
    const me = this.ctx.me();
    const seatOf = (id) => {
      const p = players.get(id);
      return p?.at === 'baccarat' ? p.seat : null;
    };
    this.scene.setSeat(this.mySeat());
    this.scene.setLocked(bac.phase !== 'betting');

    const settled = (bac.phase === 'results' || bac.phase === 'payout') && bac.lastHand?.round === bac.round;
    const source = settled ? bac.lastHand.bets : bac.bets;
    const agg = new Map();
    for (const b of source) {
      const seat = seatOf(b.playerId);
      if (seat === null || seat === undefined) continue;
      const id = `${seat}:${b.key}`;
      const s = agg.get(id) ?? { seat, key: b.key, amount: 0, returned: 0, mine: b.playerId === me };
      s.amount += b.amount;
      s.returned += b.returned ?? 0;
      agg.set(id, s);
    }
    this.scene.sync(
      {
        round: bac.round,
        phase: bac.phase,
        hand: bac.hand,
        stacks: [...agg.values()],
        winner: settled ? bac.lastHand.winner : null,
        discards: bacDiscards(bac),
        clockOffset: this.ctx.clockOffset(),
      },
      animate,
    );
    this.scene.setFocus?.(cardsInFocus(bac, Date.now() + this.ctx.clockOffset()));

    // "No more bets" as the cards come out
    if (bac.phase === 'dealing' && this.bandRound !== bac.round) {
      this.bandRound = bac.round;
      const elapsed = Date.now() + this.ctx.clockOffset() - bac.phaseStartedAt;
      if (elapsed < 1500) {
        this.el.band.classList.remove('show');
        void this.el.band.offsetWidth;
        this.el.band.classList.add('show');
      }
    }

    if (bac.phase === 'betting') this.hideCall();
    if (settled && this.shownResult !== bac.round) this.showCall(bac.lastHand, animate && pb?.phase === 'dealing');
    if (bac.phase === 'payout' && pb?.phase === 'results' && this.paidRound !== bac.round) {
      this.paidRound = bac.round;
      this.payMe(bac.lastHand);
    }

    this.renderMoney(prev);
    this.renderButtons();
    this.renderRoad(pb);
    this.tick();
  }

  renderMoney(prev) {
    const state = this.ctx.state();
    const me = this.ctx.players().get(this.ctx.me());
    if (!me) return;
    const before = prev?.players.find((p) => p.id === me.id);
    const bac = state.baccarat;
    const settled = (bac.phase === 'results' || bac.phase === 'payout') && bac.lastHand?.round === bac.round;
    const wagered = settled ? (bac.lastHand.payouts.find((p) => p.playerId === me.id)?.wagered ?? 0) : me.onBac;
    this.setMoney(this.el.balance, me.chips, before?.chips);
    this.setMoney(this.el.onTable, wagered);
  }

  setMoney(node, value, before) {
    node.textContent = formatChips(value);
    if (before === undefined || before === value) return;
    node.classList.remove('bump', 'down');
    void node.offsetWidth;
    node.classList.add(value > before ? 'bump' : 'down');
  }

  renderButtons() {
    const bac = this.bac;
    const me = this.ctx.players().get(this.ctx.me());
    const betting = bac.phase === 'betting' && this.mySeat() !== null;
    const mine = (me?.onBac ?? 0) > 0;
    $('#bacUndo').disabled = !betting || !mine;
    $('#bacClear').disabled = !betting || !mine;
    $('#bacRebet').disabled = !betting || !bac.canRebet.includes(this.ctx.me());
    $('#bacDouble').disabled = !betting || !mine || me.chips < me.onBac;
    renderSkip($('#bacSkip'), { table: 'baccarat', t: bac, players: this.ctx.players(), me: this.ctx.me(), seated: this.mySeat() !== null });
    const stowed = bac.phase !== 'betting';
    const c = this.el.controls;
    if (c.classList.contains('stowed') !== stowed) {
      c.classList.toggle('stowed', stowed);
      clearTimeout(this.riseTimer);
      c.classList.toggle('rising', !stowed);
      if (!stowed) this.riseTimer = setTimeout(() => c.classList.remove('rising'), 1500);
    }
  }

  /** The scoreboard: one bead per coup, filled down columns of six, oldest first. */
  renderRoad(pb) {
    const h = this.bac.history;
    const fresh = pb && h[0] && pb.history[0]?.round !== h[0].round;
    const cols = this.stage.classList.contains('compact') ? 10 : 12;
    // show whole columns, the newest coup in the last one
    const shown = Math.min(h.length, (cols - 1) * 6 + (h.length % 6 || 6));
    const list = h.slice(0, shown).reverse();
    const key = `${list.length}:${h[0]?.round ?? 0}:${cols}`;
    if (key !== this.roadKey) {
      this.roadKey = key;
      const cells = list.map((x, i) => {
        const letter = x.winner === 'banker' ? 'B' : x.winner === 'player' ? 'P' : 'T';
        const last = i === list.length - 1;
        const score = x.winner === 'tie' ? `at ${x.player}` : `${Math.max(x.player, x.banker)}–${Math.min(x.player, x.banker)}`;
        return `<i class="bead w-${x.winner}${last ? ' last' : ''}${last && fresh ? ' fresh' : ''}${x.natural ? ' natural' : ''}" title="Coup ${x.round}: ${NAMES[x.winner]} ${score}${x.natural ? ', natural' : ''}">${letter}</i>`;
      });
      while (cells.length < cols * 6) cells.push('<i class="bead empty"></i>');
      this.el.road.innerHTML = cells.join('');
    }
    if (!h.length) {
      this.el.stats.innerHTML = '<div class="stat-legend"><span>No coups yet — be the first.</span></div>';
      return;
    }
    const n = h.length;
    const count = (w) => h.filter((x) => x.winner === w).length;
    const pct = (c) => Math.round((c / n) * 100);
    const b = count('banker');
    const p = count('player');
    const t = count('tie');
    this.el.stats.innerHTML = `
      <div class="stat-bar">
        <i style="width:${pct(b)}%;background:#c42a30"></i>
        <i style="width:${pct(t)}%;background:#13894f"></i>
        <i style="width:${pct(p)}%;background:#2f6fd0"></i>
      </div>
      <div class="stat-legend"><span>Banker ${b}</span><span>Tie ${t}</span><span>Player ${p}</span><span>Last ${n}</span></div>`;
  }

  // ------------------------------------------------------------------ clock

  tick() {
    if (!this.active) return;
    const bac = this.bac;
    if (!bac) return;
    const now = Date.now() + this.ctx.clockOffset();
    this.scene.setFocus?.(cardsInFocus(bac, now));
    const total = bac.phaseEndsAt && bac.phaseStartedAt ? bac.phaseEndsAt - bac.phaseStartedAt : 0;
    const remaining = bac.phaseEndsAt ? Math.max(0, bac.phaseEndsAt - now) : null;
    const secs = remaining === null ? null : Math.ceil(remaining / 1000);
    const pct = remaining === null || !total ? 1 : remaining / total;
    const betting = bac.phase === 'betting';
    const closed = !betting || secs === 0;
    const me = this.ctx.players().get(this.ctx.me());
    const seated = this.mySeat() !== null;
    let text;
    let sub;
    if (!closed) {
      text = 'Place your bets';
      sub = me?.onBac ? `Coup ${bac.round} · you're in for ${formatChips(me.onBac)}` : `Coup ${bac.round}`;
      if (bac.paused) sub = 'Waiting for players';
    } else if (bac.phase === 'dealing') {
      text = 'No more bets';
      sub = `Coup ${bac.round} · cards out`;
    } else {
      text = 'No more bets';
      sub = `Coup ${bac.round}`;
    }
    if (!seated) sub = 'Watching · take a seat from the floor to play';
    const urgent = betting && secs !== null && secs > 0 && secs <= 5;
    if (urgent && secs !== this.lastTick && seated) {
      this.ctx.sound.countdown(secs);
      this.el.clock.classList.remove('tick');
      void this.el.clock.offsetWidth;
      this.el.clock.classList.add('tick');
    }
    this.lastTick = secs;
    const revealed = this.shownResult === bac.round && !betting;
    this.el.phase.classList.toggle('urgent', urgent);
    this.el.phase.classList.toggle('closed', closed);
    this.el.phase.classList.toggle('revealed', revealed);
    this.el.hud.classList.toggle('revealed', revealed);
    if (this.el.phaseText.textContent !== text) this.el.phaseText.textContent = text;
    if (this.el.phaseSub.textContent !== sub) this.el.phaseSub.textContent = sub;
    const num = secs === null ? '–' : String(secs);
    if (this.el.clock.textContent !== num) this.el.clock.textContent = num;
    this.el.clockFill.style.transform = `scaleX(${Math.max(0, Math.min(1, pct)).toFixed(4)})`;
    const kicker = revealed && $('.ann-kicker', this.el.announce);
    if (kicker) {
      const k = bac.phase === 'payout' ? `Paying winners · next coup in ${secs ?? 0}` : `Coup ${bac.round}`;
      if (kicker.textContent !== k) kicker.textContent = k;
    }
  }

  // ------------------------------------------------------------------ the call

  showCall(hand, live) {
    this.shownResult = hand.round;
    const w = hand.winner;
    const top = w === 'tie' ? hand.player : Math.max(hand.player, hand.banker);
    const title = w === 'tie' ? `Tie at ${hand.player}` : `${NAMES[w]} wins`;
    const meta =
      w === 'tie'
        ? `${hand.natural ? 'Naturals · ' : ''}Player and Banker bets come back`
        : `${Math.max(hand.player, hand.banker)} to ${Math.min(hand.player, hand.banker)}${hand.natural ? ' · natural' : ''}`;
    const mine = hand.payouts.find((p) => p.playerId === this.ctx.me());
    let you;
    if (!mine) you = '<span class="none">You sat this one out</span>';
    else if (mine.net > 0) you = `<span class="win">You won +${formatChips(mine.net)}</span>`;
    else if (mine.net === 0) you = '<span class="even">You broke even</span>';
    else you = `<span class="lose">You lost ${formatChips(-mine.net)}</span>`;
    const others = hand.payouts.filter((p) => p.playerId !== this.ctx.me() && p.net > 0);
    const othersHtml = others.length
      ? `<span class="ann-others">${others
          .slice(0, 2)
          .map((p) => `${esc(p.name)} +${shortChips(p.net)}`)
          .join(' · ')}${others.length > 2 ? ` · +${others.length - 2} more` : ''}</span>`
      : '';
    const a = this.el.announce;
    a.className = `announce bac w-${w}`;
    a.innerHTML = `
      <div class="ann-badge"><i></i><span>${top}</span></div>
      <div class="ann-copy">
        <span class="ann-kicker">Coup ${hand.round}</span>
        <b class="ann-title">${title}</b>
        <span class="ann-meta">${meta}</span>
        <span class="ann-you">${you}${othersHtml}</span>
      </div>`;
    void a.offsetWidth;
    a.classList.add('show', 'full');
    this.tick();
    if (live) {
      this.ctx.sound.reveal();
      if (mine && mine.net < 0) setTimeout(() => this.ctx.sound.lose(), 1200);
    }
  }

  hideCall() {
    this.el.announce.classList.remove('show', 'full');
    this.shownResult = null;
  }

  /** Payout: "+95" over each of my winning bets, and the chime. */
  payMe(hand) {
    const mine = hand.payouts.find((p) => p.playerId === this.ctx.me());
    const seat = this.mySeat();
    if (!mine || mine.returned <= 0 || seat === null) return;
    const byKey = new Map();
    for (const b of hand.bets) if (b.playerId === this.ctx.me() && b.returned > b.amount) byKey.set(b.key, (byKey.get(b.key) ?? 0) + b.returned - b.amount);
    const big = mine.net >= mine.wagered * 5;
    let i = 0;
    for (const [key, amt] of byKey) {
      setTimeout(() => {
        const s = this.scene.screenOfSpot(seat, key);
        const f = document.createElement('div');
        f.className = `float${big ? ' big' : ''}`;
        f.textContent = `+${shortChips(amt)}`;
        f.style.left = `${s.x}px`;
        f.style.top = `${s.y}px`;
        this.el.floats.appendChild(f);
        setTimeout(() => f.remove(), 2500);
      }, 250 + i * 150);
      i++;
    }
    if (mine.net > 0) this.ctx.sound.win(big);
  }

  // ------------------------------------------------------------------ betting

  place(key) {
    const bac = this.bac;
    if (!bac || bac.phase !== 'betting' || this.mySeat() === null) return;
    const me = this.ctx.players().get(this.ctx.me());
    const amount = this.ctx.affordable(me.chips);
    if (!amount) return this.ctx.outOfChips();
    this.ctx.call('bac:place', { key, amount });
  }

  remove(key) {
    if (!this.bac?.bets.some((b) => b.key === key && b.playerId === this.ctx.me())) return;
    this.ctx.sound.remove();
    this.ctx.call('bac:remove', { key });
  }

  hover(key) {
    if (!key) {
      this.el.hint.textContent = HINT;
      return;
    }
    const mine = this.bac?.bets.filter((b) => b.key === key && b.playerId === this.ctx.me()).reduce((s, b) => s + b.amount, 0) ?? 0;
    const win = mine ? bacReturn(key, mine, key) - mine : 0;
    const potential = mine ? ` · your ${formatChips(mine)} wins <b>${formatChips(win)}</b>` : '';
    this.el.hint.innerHTML = `<b>${NAMES[key]}</b> · pays ${BAC_BETS[key].pays}${potential}`;
  }

  // ------------------------------------------------------------------ over the canvas

  onFrame(scene) {
    if (!this.active) return;
    const { w, h } = scene.size;
    // running totals of each hand
    const t = scene.totals();
    for (const side of ['player', 'banker']) {
      const el = this.el.totals[side];
      const v = t[side];
      const show = v !== null;
      el.classList.toggle('show', show);
      if (!show) continue;
      const s = scene.screenOf(scene.totalPoint(side));
      el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0)`;
      const txt = String(v);
      const num = el.querySelector('b');
      if (num.textContent !== txt) {
        num.textContent = txt;
        el.classList.remove('pop');
        void el.offsetWidth;
        el.classList.add('pop');
      }
      el.classList.toggle('won', scene.winner === side || scene.winner === 'tie');
    }
    // who is sitting where
    const players = this.ctx.players();
    const me = this.ctx.me();
    const seen = new Set();
    for (const p of players.values()) {
      if (p.at !== 'baccarat' || p.seat === null || p.id === me) continue;
      seen.add(p.id);
      let tag = this.tagEls.get(p.id);
      if (!tag) {
        tag = document.createElement('div');
        tag.className = 'seat-tag named';
        this.el.tags.appendChild(tag);
        this.tagEls.set(p.id, tag);
      }
      const html = `<b>${esc(p.name[0].toUpperCase())}</b><span>${esc(p.name)}${p.onBac ? ` · ${shortChips(p.onBac)}` : ''}</span>`;
      if (tag.dataset.html !== html) {
        tag.dataset.html = html;
        tag.innerHTML = html;
      }
      tag.style.setProperty('--c', p.color);
      tag.classList.toggle('away', !p.online);
      const s = scene.screenOf(scene.seatPoint(p.seat));
      const off = s.z > 1 || s.x < -60 || s.x > w + 60 || s.y < -60 || s.y > h + 60;
      tag.style.visibility = off ? 'hidden' : '';
      tag.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0)`;
    }
    for (const [id, tag] of this.tagEls) {
      if (seen.has(id)) continue;
      tag.remove();
      this.tagEls.delete(id);
    }
  }
}
