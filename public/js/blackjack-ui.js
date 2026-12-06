// The blackjack table screen: the 3D table (blackjack3d.js) plus everything drawn
// over it — the clock (betting, insurance, whose turn it is), the dealer's last
// results, the call at the end of each round, every hand's total, who is
// sitting where, the chip dock while betting, and Hit / Stand / Double / Split
// when it is your turn.
import { Blackjack3D } from './blackjack3d.js';
import { insuranceCost, bjDiscards } from './blackjack-rules.js';
import { formatChips, shortChips } from './bets.js';
import { renderSkip } from './skip-ui.js';

const CARD_HOLD_MS = 1800; // how long the camera stays on the cards once the round is settled

/** The camera is in close on the cards from the deal until a moment after the results are called. */
function cardsInFocus(bj, now) {
  if (['dealing', 'insurance', 'playing', 'dealer'].includes(bj.phase)) return true;
  return bj.phase === 'results' && now - bj.phaseStartedAt < CARD_HOLD_MS;
}

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const COARSE = matchMedia('(pointer: coarse)').matches;
const HINT = COARSE ? 'Tap your circle to bet · hold to take one back' : 'Click your circle to bet · right-click to take one back';
const RESULT = { blackjack: 'Blackjack', win: 'Win', push: 'Push', lose: 'Lose', bust: 'Bust' };

export class BlackjackView {
  /**
   * @param {object} ctx
   *   stage, call(event, payload), toast(text, kind), sound, me() -> my player id, players() -> Map,
   *   state() -> room snapshot, clockOffset(), panelInset(), affordable(chips), outOfChips()
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.stage = ctx.stage;
    this.active = false;
    this.el = {
      hud: $('.hud', this.stage),
      phase: $('#bjPhase'),
      phaseText: $('#bjPhaseText'),
      phaseSub: $('#bjPhaseSub'),
      clock: $('#bjClock'),
      clockFill: $('#bjClockFill'),
      announce: $('#bjAnnounce'),
      band: $('#bjBand'),
      road: $('#bjRoad'),
      stats: $('#bjStats'),
      onTable: $('#bjOnTable'),
      balance: $('#bjBalance'),
      hint: $('#bjHint'),
      totals: $('#bjTotals'),
      tags: $('#bjTags'),
      controls: $('.controls', this.stage),
      floats: $('#bjFloats'),
      play: $('#bjPlay'),
      playTitle: $('#bjPlayTitle'),
      playSub: $('#bjPlaySub'),
      insure: $('#bjInsure'),
      insureText: $('#bjInsureText'),
    };
    this.el.hint.textContent = HINT;
    this.scene = this.createScene();
    this.tagEls = new Map();
    this.pillEls = new Map();
    this.shownResult = null;
    this.bandRound = null;
    this.lastTick = null;
    this.paidRound = null;
    this.turnKey = null;
    this.busy = false;

    $('#bjUndo').addEventListener('click', () => {
      this.ctx.sound.remove();
      this.ctx.call('bj:undo');
    });
    $('#bjClear').addEventListener('click', () => {
      this.ctx.sound.remove();
      this.ctx.call('bj:clear');
    });
    $('#bjRebet').addEventListener('click', () => this.ctx.call('bj:rebet'));
    $('#bjX2').addEventListener('click', () => this.ctx.call('bj:x2'));
    $('#bjSkip').addEventListener('click', (e) => {
      this.ctx.sound.chip(true);
      this.ctx.call('bj:skip', { on: !e.currentTarget.dataset.on });
    });
    for (const action of ['hit', 'stand', 'double', 'split']) $(`#bj-${action}`).addEventListener('click', () => this.act(action));
    $('#bjInsYes').addEventListener('click', () => this.insure(true));
    $('#bjInsNo').addEventListener('click', () => this.insure(false));

    const ro = new ResizeObserver(() => this.fit());
    ro.observe(this.stage);
    ro.observe(this.el.hud);
    ro.observe(this.el.controls);
  }

  createScene() {
    try {
      return new Blackjack3D(this.stage, {
        sound: this.ctx.sound,
        onPlace: () => this.place(),
        onRemove: () => this.remove(),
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

  /** The table comes on screen: lay out the round as it stands, without replaying it. */
  show() {
    this.active = true;
    this.shownResult = null;
    this.scene.shown = null;
    this.el.tags.innerHTML = '';
    this.tagEls.clear();
    this.el.totals.innerHTML = '';
    this.pillEls.clear();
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

  get bj() {
    return this.ctx.state()?.blackjack;
  }

  /** My seat from the room snapshot. */
  mySeat() {
    const me = this.ctx.players().get(this.ctx.me());
    return me?.at === 'blackjack' ? me.seat : null;
  }

  /** The hand whose turn it is, if it is mine. */
  myTurn() {
    const bj = this.bj;
    if (!bj?.turn || bj.turn.playerId !== this.ctx.me()) return null;
    return bj.hands.find((h) => h.id === bj.turn.handId) ?? null;
  }

  render(prev, animate) {
    const state = this.ctx.state();
    const bj = state?.blackjack;
    if (!bj) return;
    const pj = prev?.blackjack;
    const players = this.ctx.players();
    const me = this.ctx.me();
    this.scene.setSeat(this.mySeat());
    this.scene.setLocked(bj.phase !== 'betting');

    const bets = new Map();
    for (const b of bj.bets) {
      const p = players.get(b.playerId);
      if (p?.at !== 'blackjack' || p.seat === null || p.seat === undefined) continue;
      const s = bets.get(p.seat) ?? { seat: p.seat, amount: 0, mine: b.playerId === me };
      s.amount += b.amount;
      bets.set(p.seat, s);
    }
    this.scene.sync(
      {
        round: bj.round,
        phase: bj.phase,
        bets: [...bets.values()],
        hands: bj.hands.map((h) => ({ ...h, mine: h.playerId === me })),
        dealer: bj.dealer,
        turn: bj.turn,
        discards: bjDiscards(bj),
        clockOffset: this.ctx.clockOffset(),
      },
      animate,
    );
    this.scene.setFocus?.(cardsInFocus(bj, Date.now() + this.ctx.clockOffset()));

    // "No more bets" as the cards come out
    if (bj.phase === 'dealing' && this.bandRound !== bj.round) {
      this.bandRound = bj.round;
      const elapsed = Date.now() + this.ctx.clockOffset() - bj.phaseStartedAt;
      if (elapsed < 1500) {
        this.el.band.classList.remove('show');
        void this.el.band.offsetWidth;
        this.el.band.classList.add('show');
      }
    }

    // your turn: a chime as it comes round to you
    const mine = this.myTurn();
    const key = mine ? `${bj.round}:${mine.id}` : null;
    if (key && key !== this.turnKey && animate) this.ctx.sound.turn?.();
    this.turnKey = key;

    const settled = (bj.phase === 'results' || bj.phase === 'payout') && bj.lastRound?.round === bj.round;
    if (bj.phase === 'betting') this.hideCall();
    if (settled && this.shownResult !== bj.round) this.showCall(bj.lastRound, animate && pj?.phase === 'dealer');
    if (bj.phase === 'payout' && pj?.phase === 'results' && this.paidRound !== bj.round) {
      this.paidRound = bj.round;
      this.payMe(bj.lastRound);
    }

    this.renderMoney(prev);
    this.renderButtons();
    this.renderRoad(pj);
    this.tick();
  }

  renderMoney(prev) {
    const me = this.ctx.players().get(this.ctx.me());
    if (!me) return;
    const before = prev?.players.find((p) => p.id === me.id);
    const bj = this.bj;
    const settled = (bj.phase === 'results' || bj.phase === 'payout') && bj.lastRound?.round === bj.round;
    const wagered = settled ? (bj.lastRound.payouts.find((p) => p.playerId === me.id)?.wagered ?? 0) : (me.onBj ?? 0);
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
    const bj = this.bj;
    const me = this.ctx.players().get(this.ctx.me());
    const betting = bj.phase === 'betting' && this.mySeat() !== null;
    const stake = betting ? (me?.onBj ?? 0) : 0;
    $('#bjUndo').disabled = !betting || !stake;
    $('#bjClear').disabled = !betting || !stake;
    $('#bjRebet').disabled = !betting || !!stake || !bj.canRebet.includes(this.ctx.me());
    $('#bjX2').disabled = !betting || !stake || me.chips < stake;
    renderSkip($('#bjSkip'), { table: 'blackjack', t: bj, players: this.ctx.players(), me: this.ctx.me(), seated: this.mySeat() !== null, needBet: true });
    const stowed = bj.phase !== 'betting';
    const c = this.el.controls;
    if (c.classList.contains('stowed') !== stowed) {
      c.classList.toggle('stowed', stowed);
      clearTimeout(this.riseTimer);
      c.classList.toggle('rising', !stowed);
      if (!stowed) this.riseTimer = setTimeout(() => c.classList.remove('rising'), 1500);
    }

    // Hit / Stand / Double / Split on your turn
    const hand = this.myTurn();
    this.el.play.classList.toggle('show', !!hand);
    if (hand) {
      const mineHands = bj.hands.filter((h) => h.playerId === this.ctx.me());
      const label = mineHands.length > 1 ? `Hand ${hand.index + 1} of ${mineHands.length}` : 'Your hand';
      const soft = hand.soft && hand.total < 21 ? `soft ${hand.total}` : String(hand.total);
      this.el.playTitle.textContent = `${label} · ${soft}`;
      const up = bj.dealer?.cards[0]?.card;
      this.el.playSub.textContent = up ? `Dealer shows ${up.r === 'A' ? 'an ace' : bj.dealer.total}` : '';
      const canDouble = bj.turn.canDouble;
      const canSplit = bj.turn.canSplit;
      $('#bj-double').disabled = !canDouble || this.busy;
      $('#bj-split').disabled = !canSplit || this.busy;
      $('#bj-hit').disabled = this.busy;
      $('#bj-stand').disabled = this.busy;
      $('#bj-double').title = canDouble ? `Double (D) · ${formatChips(hand.bet)} more, one card` : 'Double on your first two cards';
      $('#bj-split').title = canSplit ? `Split (P) · ${formatChips(hand.bet)} more` : 'Split a pair';
      $('#bj-split').hidden = hand.cards.length !== 2;
    }

    // insurance, when the dealer shows an ace
    const ins = bj.phase === 'insurance' && bj.insurance;
    const offered = ins && bj.insurance.offered.includes(this.ctx.me()) && !bj.insurance.decided.includes(this.ctx.me());
    this.el.insure.classList.toggle('show', !!offered);
    if (offered) {
      const myHand = bj.hands.find((h) => h.playerId === this.ctx.me());
      const cost = insuranceCost(myHand?.bet ?? 0);
      const even = myHand?.status === 'blackjack';
      this.el.insureText.innerHTML = even
        ? `Dealer shows an ace. Insure your blackjack for <b>${formatChips(cost)}</b>? It pays 2 to 1 if the dealer has blackjack too.`
        : `Dealer shows an ace. Insurance costs <b>${formatChips(cost)}</b> and pays 2 to 1 if the dealer has blackjack.`;
      $('#bjInsYes').disabled = this.busy;
      $('#bjInsNo').disabled = this.busy;
    }
  }

  /** The dealer's last results: one marker per round, newest last. */
  renderRoad(pj) {
    const h = this.bj.history;
    const fresh = pj && h[0] && pj.history[0]?.round !== h[0].round;
    const cols = this.stage.classList.contains('compact') ? 10 : 14;
    const list = h.slice(0, cols).reverse();
    const key = `${list.length}:${h[0]?.round ?? 0}:${cols}`;
    if (key !== this.roadKey) {
      this.roadKey = key;
      this.el.road.innerHTML = list
        .map((x, i) => {
          const last = i === list.length - 1;
          const kind = x.blackjack ? 'bj' : x.bust ? 'bust' : 'stand';
          const label = x.blackjack ? 'BJ' : x.dealer;
          const title = `Round ${x.round}: ${x.blackjack ? 'dealer blackjack' : x.bust ? `dealer bust with ${x.dealer}` : `dealer stood on ${x.dealer}`}`;
          return `<i class="dmark d-${kind}${last ? ' last' : ''}${last && fresh ? ' fresh' : ''}" title="${title}">${label}</i>`;
        })
        .join('');
    }
    if (!h.length) {
      this.el.stats.innerHTML = '<div class="stat-legend"><span>No rounds yet — be the first.</span></div>';
      return;
    }
    const n = h.length;
    const busts = h.filter((x) => x.bust).length;
    const bjs = h.filter((x) => x.blackjack).length;
    const pct = (c) => Math.round((c / n) * 100);
    this.el.stats.innerHTML = `
      <div class="stat-bar">
        <i style="width:${pct(busts)}%;background:#13894f"></i>
        <i style="width:${100 - pct(busts) - pct(bjs)}%;background:#3a3b40"></i>
        <i style="width:${pct(bjs)}%;background:#c42a30"></i>
      </div>
      <div class="stat-legend"><span>Bust ${busts}</span><span>Stood ${n - busts - bjs}</span><span>Blackjack ${bjs}</span><span>Last ${n}</span></div>`;
  }

  // ------------------------------------------------------------------ clock

  tick() {
    if (!this.active) return;
    const bj = this.bj;
    if (!bj) return;
    const now = Date.now() + this.ctx.clockOffset();
    this.scene.setFocus?.(cardsInFocus(bj, now));
    const total = bj.phaseEndsAt ? bj.phaseEndsAt - (bj.turn?.startedAt ?? bj.phaseStartedAt) : 0;
    const remaining = bj.phaseEndsAt ? Math.max(0, bj.phaseEndsAt - now) : null;
    const secs = remaining === null ? null : Math.ceil(remaining / 1000);
    const pct = remaining === null || !total ? 1 : remaining / total;
    const me = this.ctx.players().get(this.ctx.me());
    const seated = this.mySeat() !== null;
    const mine = this.myTurn();
    let text;
    let sub = `Round ${bj.round}`;
    let open = false; // a clock is running for something you can still do
    if (bj.phase === 'betting') {
      open = secs !== 0;
      text = open ? 'Place your bets' : 'No more bets';
      if (open && me?.onBj) sub = `Round ${bj.round} · you're in for ${formatChips(me.onBj)}`;
      if (bj.paused) sub = 'Waiting for players';
    } else if (bj.phase === 'dealing') {
      text = 'No more bets';
      sub = `Round ${bj.round} · cards out`;
    } else if (bj.phase === 'insurance') {
      open = secs !== 0;
      text = 'Insurance?';
      sub = 'Dealer shows an ace';
    } else if (bj.phase === 'playing') {
      if (mine) {
        open = secs !== 0;
        text = 'Your turn';
      } else if (bj.turn) {
        const p = this.ctx.players().get(bj.turn.playerId);
        open = secs !== 0;
        text = p ? `${p.name}'s turn` : 'Next hand';
        const many = bj.hands.filter((h) => h.playerId === bj.turn.playerId).length;
        const hand = bj.hands.find((h) => h.id === bj.turn.handId);
        if (many > 1 && hand) sub = `Round ${bj.round} · hand ${hand.index + 1} of ${many}`;
      } else text = 'Players play';
    } else if (bj.phase === 'dealer') {
      text = 'Dealer plays';
    } else text = 'Round over';
    if (!seated) sub = 'Watching · take a seat from the floor to play';
    const urgent = open && secs !== null && secs > 0 && secs <= 5 && (bj.phase === 'betting' || !!mine);
    if (urgent && secs !== this.lastTick && seated) {
      this.ctx.sound.countdown(secs);
      this.el.clock.classList.remove('tick');
      void this.el.clock.offsetWidth;
      this.el.clock.classList.add('tick');
    }
    this.lastTick = secs;
    const revealed = this.shownResult === bj.round && bj.phase !== 'betting';
    this.el.phase.classList.toggle('urgent', urgent);
    this.el.phase.classList.toggle('closed', !open);
    this.el.phase.classList.toggle('mine', !!mine);
    this.el.phase.classList.toggle('revealed', revealed);
    this.el.hud.classList.toggle('revealed', revealed);
    if (this.el.phaseText.textContent !== text) this.el.phaseText.textContent = text;
    if (this.el.phaseSub.textContent !== sub) this.el.phaseSub.textContent = sub;
    const num = secs === null ? '–' : String(secs);
    if (this.el.clock.textContent !== num) this.el.clock.textContent = num;
    this.el.clockFill.style.transform = `scaleX(${Math.max(0, Math.min(1, pct)).toFixed(4)})`;
    const kicker = revealed && $('.ann-kicker', this.el.announce);
    if (kicker) {
      const k = bj.phase === 'payout' ? `Paying winners · next round in ${secs ?? 0}` : `Round ${bj.round}`;
      if (kicker.textContent !== k) kicker.textContent = k;
    }
  }

  // ------------------------------------------------------------------ the call

  showCall(round, live) {
    this.shownResult = round.round;
    const d = round.dealer;
    const kind = d.blackjack ? 'bj' : d.bust ? 'bust' : 'stand';
    const title = d.blackjack ? 'Dealer blackjack' : d.bust ? 'Dealer busts' : 'Dealer stands';
    const me = this.ctx.me();
    const mineHands = round.hands.filter((h) => h.playerId === me);
    const totals = new Map(this.bj.hands.map((h) => [h.id, h.total]));
    let meta;
    if (mineHands.length === 1) {
      const h = mineHands[0];
      const t = totals.get(h.handId);
      meta = {
        blackjack: 'Your blackjack pays 3 to 2',
        win: d.bust ? `Your ${t} stood · dealer went over` : `Your ${t} beats ${d.total}`,
        push: d.blackjack ? 'Blackjack against blackjack · your bet comes back' : `${t} each · your bet comes back`,
        lose: d.blackjack ? 'Every hand without blackjack loses' : `Your ${t} loses to ${d.total}`,
        bust: `You went over with ${t}`,
      }[h.result];
      if (h.insurance) meta += h.insuranceReturned ? ' · insurance pays 2 to 1' : ' · insurance lost';
    } else if (mineHands.length > 1) {
      meta = mineHands.map((h) => `Hand ${h.index + 1} ${RESULT[h.result].toLowerCase()}`).join(' · ');
    } else {
      const won = round.hands.filter((h) => h.returned > h.bet).length;
      meta = round.hands.length ? `${won} of ${round.hands.length} ${round.hands.length === 1 ? 'hand' : 'hands'} won` : '';
    }
    const mine = round.payouts.find((p) => p.playerId === me);
    let you;
    if (!mine) you = '<span class="none">You sat this one out</span>';
    else if (mine.net > 0) you = `<span class="win">You won +${formatChips(mine.net)}</span>`;
    else if (mine.net === 0) you = '<span class="even">You broke even</span>';
    else you = `<span class="lose">You lost ${formatChips(-mine.net)}</span>`;
    const others = round.payouts.filter((p) => p.playerId !== me && p.net > 0);
    const othersHtml = others.length
      ? `<span class="ann-others">${others
          .slice(0, 2)
          .map((p) => `${esc(p.name)} +${shortChips(p.net)}`)
          .join(' · ')}${others.length > 2 ? ` · +${others.length - 2} more` : ''}</span>`
      : '';
    const a = this.el.announce;
    a.className = `announce bj d-${kind}`;
    a.innerHTML = `
      <div class="ann-badge"><i></i><span>${d.blackjack ? 'BJ' : d.total}</span></div>
      <div class="ann-copy">
        <span class="ann-kicker">Round ${round.round}</span>
        <b class="ann-title">${title}</b>
        <span class="ann-meta">${esc(meta)}</span>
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

  /** Payout: "+amount" over each of my winning hands (and insurance), and the chime. */
  payMe(round) {
    const mine = round.payouts.find((p) => p.playerId === this.ctx.me());
    if (!mine || mine.returned <= 0 || this.mySeat() === null) return;
    const hands = round.hands.filter((h) => h.playerId === this.ctx.me());
    const n = hands.length;
    const big = mine.net >= mine.wagered * 2;
    let i = 0;
    for (const h of hands) {
      const wins = [];
      if (h.returned > h.bet) wins.push([this.scene.stakePoint(h.seat, h.index, n), h.returned - h.bet]);
      if (h.insuranceReturned > (h.insurance ?? 0)) wins.push([this.scene.insurancePoint(h.seat), h.insuranceReturned - h.insurance]);
      for (const [pt, amt] of wins) {
        setTimeout(() => {
          const s = this.scene.screenOf(pt);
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
    }
    if (mine.net > 0) this.ctx.sound.win(big);
  }

  // ------------------------------------------------------------------ betting and playing

  place() {
    const bj = this.bj;
    if (!bj || bj.phase !== 'betting' || this.mySeat() === null) return;
    const me = this.ctx.players().get(this.ctx.me());
    const amount = this.ctx.affordable(me.chips);
    if (!amount) return this.ctx.outOfChips();
    this.ctx.call('bj:place', { amount });
  }

  remove() {
    if (!this.bj?.bets.some((b) => b.playerId === this.ctx.me())) return;
    this.ctx.sound.remove();
    this.ctx.call('bj:undo');
  }

  async act(action) {
    if (!this.myTurn() || this.busy) return;
    if (action === 'double' && !this.bj.turn.canDouble) return;
    if (action === 'split' && !this.bj.turn.canSplit) return;
    this.busy = true;
    try {
      if (action === 'double' || action === 'split') this.ctx.sound.chip();
      await this.ctx.call('bj:action', { action });
    } finally {
      this.busy = false;
      this.renderButtons();
    }
  }

  async insure(take) {
    if (this.busy) return;
    this.busy = true;
    try {
      if (take) this.ctx.sound.chip();
      await this.ctx.call('bj:insurance', { take });
    } finally {
      this.busy = false;
      this.renderButtons();
    }
  }

  /** Keys at the table: H hit, S stand, D double, P split; Y / N for insurance. True if used. */
  key(k) {
    if (this.myTurn()) {
      const action = { h: 'hit', s: 'stand', d: 'double', p: 'split' }[k];
      if (action) {
        this.act(action);
        return true;
      }
    }
    if (this.el.insure.classList.contains('show') && (k === 'y' || k === 'n')) {
      this.insure(k === 'y');
      return true;
    }
    return false;
  }

  hover(key) {
    if (!key) {
      this.el.hint.textContent = HINT;
      return;
    }
    const me = this.ctx.me();
    const mine = this.bj?.bets.filter((b) => b.playerId === me).reduce((s, b) => s + b.amount, 0) ?? 0;
    const chip = this.ctx.affordable(this.ctx.players().get(me)?.chips ?? 0);
    const bet = mine ? `your bet <b>${formatChips(mine)}</b>` : chip ? `add <b>${formatChips(chip)}</b>` : 'out of chips';
    this.el.hint.innerHTML = `<b>Your circle</b> · ${bet} · blackjack pays 3 to 2`;
  }

  // ------------------------------------------------------------------ over the canvas

  onFrame(scene) {
    if (!this.active) return;
    const { w, h } = scene.size;
    const bj = this.bj;
    const me = this.ctx.me();
    const turnId = bj?.turn?.handId ?? null;
    const settled = bj && (bj.phase === 'results' || bj.phase === 'payout');

    // every hand's total, just beyond its top card; the dealer's above the dealer's cards
    const show = scene.showing();
    const seen = new Set();
    const pill = (id, cls) => {
      seen.add(id);
      let el = this.pillEls.get(id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'bj-total';
        el.innerHTML = '<div><span></span><b></b></div>';
        this.el.totals.appendChild(el);
        this.pillEls.set(id, el);
      }
      if (el.dataset.cls !== cls) {
        el.dataset.cls = cls;
        el.className = `bj-total show ${cls}`;
      }
      return el;
    };
    const fill = (el, label, num) => {
      const span = el.firstChild.firstChild;
      const b = el.firstChild.lastChild;
      if (span.textContent !== label) span.textContent = label;
      if (b.textContent !== num) {
        const grew = b.textContent !== '';
        b.textContent = num;
        if (grew) {
          el.classList.remove('pop');
          void el.offsetWidth;
          el.classList.add('pop');
        }
      }
    };
    const place = (el, p) => {
      const s = scene.screenOf(p);
      const off = s.z > 1 || s.x < -60 || s.x > w + 60 || s.y < -60 || s.y > h + 60;
      el.style.visibility = off ? 'hidden' : '';
      el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px, 0)`;
    };
    for (const hd of show.hands) {
      const v = hd.shown;
      if (!v) continue;
      const allIn = v.count === hd.keys.length;
      const bust = v.total > 21;
      const natural = hd.status === 'blackjack' && allIn;
      const result = settled && allIn ? hd.result : null;
      let label = '';
      if (result) label = RESULT[result];
      else if (natural) label = 'Blackjack';
      else if (bust) label = 'Bust';
      const live = hd.status === 'playing' && !bust;
      const num = natural ? '21' : v.soft && v.total < 21 && live ? `${v.total - 10}/${v.total}` : String(v.total);
      const cls = [
        hd.mine ? 'mine' : 'other',
        hd.id === turnId ? 'turn' : '',
        result ? `r-${result}` : natural ? 'r-blackjack' : bust ? 'r-bust' : '',
        label ? 'labelled' : '',
      ].join(' ');
      const el = pill(hd.id, cls);
      fill(el, label, num);
      place(el, scene.handPoint(hd.seat, hd.k, hd.n, v.count));
    }
    if (show.dealer) {
      const d = show.dealer;
      const allUp = bj?.dealer && d.count === bj.dealer.cards.length;
      const bust = d.total > 21;
      const natural = allUp && d.count === 2 && d.total === 21;
      const num = d.soft && d.total < 17 && !settled ? `${d.total - 10}/${d.total}` : String(d.total);
      const el = pill('dealer', `dealer ${natural ? 'r-dealer-bj' : bust ? 'r-bust' : ''} labelled`);
      fill(el, natural ? 'Blackjack' : bust ? 'Bust' : 'Dealer', num);
      place(el, scene.dealerPoint());
    }
    for (const [id, el] of this.pillEls) {
      if (seen.has(id)) continue;
      el.remove();
      this.pillEls.delete(id);
    }

    // who is sitting where; a name never hides under the bar along the bottom
    const players = this.ctx.players();
    const tagSeen = new Set();
    let floorY = h;
    const bars = [this.el.play, this.el.insure].filter((b) => b.classList.contains('show'));
    if (!this.el.controls.classList.contains('stowed')) bars.push(this.el.controls.firstElementChild);
    if (bars.length) {
      const top = this.stage.getBoundingClientRect().top;
      for (const b of bars) if (b) floorY = Math.min(floorY, b.getBoundingClientRect().top - top);
    }
    const placeTag = (el, p) => {
      const s = scene.screenOf(p);
      const off = s.z > 1 || s.x < -60 || s.x > w + 60 || s.y < -60;
      el.style.visibility = off ? 'hidden' : '';
      const y = Math.min(s.y, floorY - 44); // the name hangs ~40px below the point
      el.style.transform = `translate3d(${s.x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    };
    for (const p of players.values()) {
      if (p.at !== 'blackjack' || p.seat === null || p.id === me) continue;
      tagSeen.add(p.id);
      let tag = this.tagEls.get(p.id);
      if (!tag) {
        tag = document.createElement('div');
        tag.className = 'seat-tag named';
        this.el.tags.appendChild(tag);
        this.tagEls.set(p.id, tag);
      }
      const html = `<b>${esc(p.name[0].toUpperCase())}</b><span>${esc(p.name)}${p.onBj ? ` · ${shortChips(p.onBj)}` : ''}</span>`;
      if (tag.dataset.html !== html) {
        tag.dataset.html = html;
        tag.innerHTML = html;
      }
      tag.style.setProperty('--c', p.color);
      tag.classList.toggle('away', !p.online);
      tag.classList.toggle('turn', bj?.turn?.playerId === p.id);
      placeTag(tag, scene.seatPoint(p.seat));
    }
    for (const [id, tag] of this.tagEls) {
      if (tagSeen.has(id)) continue;
      tag.remove();
      this.tagEls.delete(id);
    }
  }
}
