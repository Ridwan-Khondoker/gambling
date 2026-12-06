// The slots screen: the bank in 3D (slots3d.js) plus everything over it — your bet, Spin,
// auto play, the win meter and the lines it paid on, free spins, the big-win banner, the
// paytable, who is playing the machines either side, and the bank's latest big wins.
import { Slots3D } from './slots3d.js';
import { LINE_COLORS } from './slot-machine.js';
import { drawSymbol } from './slot-art.js';
import { SYMBOLS, LINES, REELS, ROWS, SCATTER_PAYS, FREE_SPINS, FREE_MULT, MACHINE_NAMES, betLevels, theory } from './slots-rules.js';
import { formatChips, shortChips } from './bets.js';
import { floatHtml, signed } from './win-text.js';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const COARSE = matchMedia('(pointer: coarse)').matches;
const HINT = COARSE ? 'Tap Spin, or pull the lever' : 'Space to spin · + and − change the bet · pull the lever if you like';
const STORE = 'slots:bet';
const plural = (name, n) => (n === 1 || name.endsWith('s') ? name : `${name}s`);
const AUTO_RUNS = [10, 25, 50, 100];
const TIERS = [
  [100, 'Massive win'],
  [30, 'Huge win'],
  [10, 'Big win'],
];

export class SlotsView {
  /**
   * @param {object} ctx
   *   stage, call(event, payload), toast(text, kind), sound, me(), players() -> Map, state(),
   *   clockOffset(), panelInset(), outOfChips(), refreshMoney()
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.stage = ctx.stage;
    this.active = false;
    this.el = {
      hud: $('.hud', this.stage),
      status: $('#slStatus'),
      label: $('#slLabel'),
      big: $('#slBig'),
      sub: $('#slSub'),
      recent: $('#slRecent'),
      betShown: $('#slBetShown'),
      balance: $('#slBalance'),
      hint: $('#slHint'),
      tags: $('#slTags'),
      floats: $('#slFloats'),
      banner: $('#slBanner'),
      bannerKicker: $('#slBannerKicker'),
      bannerAmount: $('#slBannerAmount'),
      bannerNet: $('#slBannerNet'),
      bannerSub: $('#slBannerSub'),
      controls: $('.controls', this.stage),
      bet: $('#slBet'),
      betUp: $('#slBetUp'),
      betDown: $('#slBetDown'),
      spin: $('#slSpin'),
      spinLabel: $('#slSpinLabel'),
      spinSub: $('#slSpinSub'),
      auto: $('#slAuto'),
      autoMenu: $('#slAutoMenu'),
      pays: $('#slPays'),
      paytable: $('#slPaytable'),
    };
    this.el.hint.textContent = HINT;
    this.bet = Number(localStorage.getItem(STORE)) || 100;
    this.busy = false; // waiting on the server or watching the reels
    this.hold = null; // the balance to show until the reels stop (the server has already paid)
    this.current = null; // the last spin of mine that has landed
    this.cycle = null; // { spin, i, at } stepping through the winning lines
    this.count = null; // the win meter counting up
    this.auto = null; // { left }
    this.nextTimer = null;
    this.tagEls = new Map();
    this.othersShown = new Map(); // seat -> spin id whose result is on the meter
    this.recentSeen = null;
    this.rtp = theory().rtp;
    this.scene = this.createScene();

    this.el.spin.addEventListener('click', () => {
      this.el.spin.blur();
      this.press('spin');
    });
    this.el.betUp.addEventListener('click', () => this.stepBet(1));
    this.el.betDown.addEventListener('click', () => this.stepBet(-1));
    this.el.auto.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.auto) return this.stopAuto();
      this.el.autoMenu.hidden = !this.el.autoMenu.hidden;
    });
    this.el.autoMenu.innerHTML = `<span>Spin for me</span>${AUTO_RUNS.map((n) => `<button class="btn btn-ghost btn-sm" data-n="${n}">${n}</button>`).join('')}`;
    this.el.autoMenu.addEventListener('click', (e) => {
      const n = Number(e.target.closest('button')?.dataset.n);
      if (!n) return;
      this.el.autoMenu.hidden = true;
      this.startAuto(n);
    });
    document.addEventListener('click', (e) => {
      if (!this.el.autoMenu.hidden && !e.target.closest('#slAutoMenu')) this.el.autoMenu.hidden = true;
    });
    this.el.pays.addEventListener('click', () => this.togglePaytable());
    this.el.paytable.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]') || e.target === this.el.paytable) this.togglePaytable(false);
    });
    this.el.banner.addEventListener('click', () => this.dismissBanner());

    const ro = new ResizeObserver(() => this.fit());
    ro.observe(this.stage);
    ro.observe(this.el.hud);
    ro.observe(this.el.controls);
  }

  createScene() {
    try {
      return new Slots3D(this.stage, {
        sound: this.ctx.sound,
        onPress: (key) => this.press(key),
        onLanded: (seat, spin) => this.landed(seat, spin),
        safeArea: () => this.safeArea(),
        onFrame: (scene) => this.onFrame(scene),
      });
    } catch (err) {
      console.error(err);
      this.stage.insertAdjacentHTML(
        'beforeend',
        '<div class="no-gl"><b>The slots need 3D graphics.</b><span>Your browser could not start WebGL. Try a recent Chrome, Safari, Edge or Firefox, or turn on hardware acceleration.</span></div>',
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
      top: hudH + (compact ? 8 : 0),
      bottom: Math.max(8, H - dockTop + (compact ? 6 : 10)),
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

  // ------------------------------------------------------------------ showing the bank

  show() {
    this.active = true;
    this.el.tags.innerHTML = '';
    this.tagEls.clear();
    this.render(null, false);
    requestAnimationFrame(() => this.fit());
  }

  /** Off the screen: no more auto play, and a spin still turning is settled at once. */
  hide() {
    if (!this.active) return;
    this.active = false;
    this.stopAuto();
    clearTimeout(this.nextTimer);
    this.togglePaytable(false);
    this.el.autoMenu.hidden = true;
    if (this.hold !== null) {
      this.hold = null;
      this.busy = false;
      this.refreshMoney();
    }
  }

  update(state, prev) {
    if (!this.active) return;
    this.render(prev, true);
  }

  get sl() {
    return this.ctx.state()?.slots;
  }

  mySeat() {
    const me = this.ctx.players().get(this.ctx.me());
    return me?.at === 'slots' ? me.seat : null;
  }

  myMachine() {
    const seat = this.mySeat();
    return seat === null ? null : (this.sl?.machines[seat] ?? null);
  }

  levels() {
    return betLevels(this.ctx.state()?.settings);
  }

  /** Free spins still to play, as far as this screen knows. */
  free() {
    const rec = this.myMachine();
    if (!rec?.free || rec.free.left <= 0) return null;
    return rec.free;
  }

  /**
   * Free spins as this screen shows them: `no` is the spin in play (while the reels turn) or the
   * next one, of `of`. The room's count moves as soon as the server spins, so a spin in flight
   * keeps the number it started with.
   */
  freeView() {
    const f = this.free();
    if (this.busy && this.spinningFree) return { ...this.spinningFree, won: f?.won ?? this.spinningFree.won };
    if (!f) return null;
    return { no: f.total - f.left + 1, of: f.total, bet: f.bet, won: f.won };
  }

  /** The balance to show: what it was before the spin, until the reels have stopped. */
  shownChips(chips) {
    return this.hold ?? chips;
  }

  render(prev, animate) {
    const sl = this.sl;
    if (!sl) return;
    const seat = this.mySeat();
    this.scene.setSeat(seat);
    this.scene.sync(sl.machines, this.ctx.clockOffset());
    // keep the bet one the room allows
    const levels = this.levels();
    if (!levels.includes(this.bet)) this.bet = [...levels].reverse().find((b) => b <= this.bet) ?? levels[0];
    // the other machines' meters: what they bet and (once their reels stop) what they won
    const players = this.ctx.players();
    for (const rec of sl.machines) {
      if (rec.seat === seat) continue;
      const m = this.scene.bank?.machines[rec.seat];
      if (!m) continue;
      const p = rec.playerId ? players.get(rec.playerId) : null;
      const spin = rec.spin;
      const shown = spin && this.othersShown.get(rec.seat) === spin.id;
      m.setMeter({
        bet: spin ? shortChips(spin.bet) : '',
        win: spin && shown && spin.total ? shortChips(spin.total) : '',
        note: p ? (rec.free ? `FREE SPINS ${rec.free.left}` : p.name.toUpperCase()) : 'OPEN',
      });
      if (spin && !shown && !m.spinning && !this.scene.pending?.has(rec.seat)) this.othersShown.set(rec.seat, spin.id);
    }
    // after a reload: my machine shows its last spin, and free spins pick up where they were
    const mine = this.myMachine();
    if (mine?.spin && !this.current && !this.busy) {
      this.current = mine.spin;
      if (mine.free?.left > 0 && animate === false) this.queueNext(1500);
    }
    this.renderMoney(prev);
    this.renderButtons();
    this.renderRecent(animate);
    this.renderStatus();
    this.renderMeter();
  }

  /** The hold on the balance changed: redraw it here, in the top bar and in the players list. */
  refreshMoney() {
    this.renderMoney(true);
    this.ctx.refreshMoney();
  }

  renderMoney(prev) {
    const me = this.ctx.players().get(this.ctx.me());
    if (!me) return;
    const shown = this.shownChips(me.chips);
    const before = this.shownBalance;
    this.shownBalance = shown;
    this.setMoney(this.el.balance, shown, prev ? before : undefined);
    const free = this.freeView();
    this.el.betShown.textContent = formatChips(free ? free.bet : this.bet);
  }

  setMoney(node, value, before) {
    node.textContent = formatChips(value);
    if (before === undefined || before === value) return;
    node.classList.remove('bump', 'down');
    void node.offsetWidth;
    node.classList.add(value > before ? 'bump' : 'down');
  }

  renderButtons() {
    const seat = this.mySeat();
    const free = this.freeView();
    const levels = this.levels();
    const i = levels.indexOf(this.bet);
    const me = this.ctx.players().get(this.ctx.me());
    const locked = !!free || this.busy || !!this.auto;
    this.el.bet.textContent = formatChips(free ? free.bet : this.bet);
    this.el.betDown.disabled = locked || i <= 0;
    this.el.betUp.disabled = locked || i < 0 || i >= levels.length - 1;
    const spinning = this.scene.mySpinning;
    this.el.spin.disabled = seat === null;
    this.el.spin.classList.toggle('free', !!free);
    this.el.spin.classList.toggle('spinning', spinning || this.busy);
    this.el.spin.classList.toggle('cant', !free && !!me && me.chips < this.bet);
    let label = 'Spin';
    let sub = '';
    if (spinning) {
      label = 'Stop';
      sub = 'the reels';
    } else if (free) {
      label = 'Free spin';
      sub = `${free.no} of ${free.of}`;
    } else if (this.auto) {
      label = 'Spin';
      sub = `auto · ${this.auto.left} left`;
    }
    this.el.spinLabel.textContent = label;
    this.el.spinSub.textContent = sub;
    this.el.spinSub.hidden = !sub;
    this.el.auto.textContent = this.auto ? `Stop auto (${this.auto.left})` : 'Auto';
    this.el.auto.classList.toggle('on', !!this.auto);
    this.el.auto.disabled = seat === null;
  }

  /** The bank's latest big wins, newest first. */
  renderRecent(animate) {
    const list = this.sl?.recent ?? [];
    const top = list[0]?.id ?? null;
    const fresh = animate && this.recentSeen !== null && top !== this.recentSeen ? top : null;
    this.recentSeen = top;
    const key = list.map((r) => r.id).join(',');
    if (key === this.recentKey) return;
    this.recentKey = key;
    this.el.recent.innerHTML = list.length
      ? list
          .slice(0, 4)
          .map(
            (r) =>
              `<li class="${r.id === fresh ? 'fresh' : ''}"><i style="--c:${esc(r.color)}"></i><b>${esc(r.name)}</b><span>+${formatChips(r.amount)}</span><small>${esc(MACHINE_NAMES[r.seat] ?? '')}${r.kind === 'free' ? ' · free spins' : ''}</small></li>`,
          )
          .join('')
      : '<li class="empty">Nothing big yet tonight.</li>';
  }

  /** The middle of the HUD: free spins, the win and the line it came on, or the machine's name. */
  renderStatus() {
    const seat = this.mySeat();
    const free = this.freeView();
    const spin = this.current;
    const counting = this.count;
    let label = seat === null ? 'The slots' : MACHINE_NAMES[seat];
    let big = 'Good luck';
    let sub = `10 lines · ${formatChips(free ? free.bet : this.bet)} a spin`;
    let cls = 'idle';
    if (free) {
      label = 'Free spins · wins pay double';
      big = `${free.no} of ${free.of}`;
      sub = free.won ? `Won so far ${formatChips(free.won)}` : `Played at ${formatChips(free.bet)}`;
      cls = 'free';
    }
    if (!this.busy && spin && (spin.total > 0 || counting)) {
      label = spin.free ? `Free spin ${spin.free.no} · win` : 'Win';
      big = formatChips(counting ? counting.shown : spin.total);
      sub = this.lineText(spin, this.cycle?.i ?? -1);
      cls = 'win';
    } else if (!this.busy && spin && !free && spin.total === 0) {
      sub = `No win that time · ${formatChips(this.bet)} a spin`;
    }
    this.el.label.textContent = label;
    this.el.big.textContent = big;
    this.el.sub.textContent = sub;
    this.el.status.dataset.mode = cls;
  }

  /** "Line 4 · 3 Sevens · 500", or every win at once. */
  lineText(spin, i) {
    const wins = spin.lines;
    if (i >= 0 && wins[i]) {
      const l = wins[i];
      return `Line ${l.line + 1} · ${l.count} ${plural(SYMBOLS[l.symbol].name, l.count)} · ${formatChips(l.pay)}`;
    }
    const parts = [];
    if (wins.length) parts.push(`${wins.length} ${wins.length === 1 ? 'line' : 'lines'}`);
    if (spin.scatter.count >= 3) parts.push(`${spin.scatter.count} Stars`);
    if (spin.trigger) parts.push(`${spin.trigger} free spins`);
    return parts.join(' · ');
  }

  renderMeter() {
    const m = this.scene.mine;
    if (!m) return;
    const free = this.freeView();
    const spin = this.current;
    let win = '';
    if (this.count) win = formatChips(this.count.shown);
    else if (spin && !this.busy && spin.total) win = formatChips(spin.total);
    let note = 'GOOD LUCK';
    if (free) note = `FREE SPIN ${free.no}/${free.of}`;
    else if (this.auto) note = `AUTO ${this.auto.left}`;
    else if (spin?.freeDone && !this.busy) note = 'FREE SPINS DONE';
    m.setMeter({ bet: formatChips(free ? free.bet : this.bet), win, note, hot: !!this.count });
  }

  // ------------------------------------------------------------------ playing

  press(key) {
    if (key === 'spin') this.spin(false);
    else if (key === 'bet-up') this.stepBet(1);
    else if (key === 'bet-down') this.stepBet(-1);
  }

  stepBet(d) {
    if (this.free() || this.busy || this.auto) return;
    const levels = this.levels();
    const i = clampIndex(levels.indexOf(this.bet) + d, levels.length);
    if (levels[i] === this.bet) return;
    this.bet = levels[i];
    localStorage.setItem(STORE, String(this.bet));
    this.ctx.sound.chip(true);
    this.renderButtons();
    this.renderStatus();
    this.renderMeter();
    this.renderMoney(null);
  }

  async spin(fromTimer) {
    if (!this.active || this.mySeat() === null) return;
    // a second press while the reels turn stops them
    if (this.scene.mySpinning || this.busy) {
      if (!fromTimer) {
        this.hurried = true;
        this.scene.hurryMine();
      }
      return;
    }
    clearTimeout(this.nextTimer);
    this.el.autoMenu.hidden = true;
    const free = this.free();
    const bet = free ? free.bet : this.bet;
    const me = this.ctx.players().get(this.ctx.me());
    if (!me) return;
    if (!free && me.chips < bet) {
      this.stopAuto();
      if (me.chips < this.levels()[0]) this.ctx.outOfChips();
      else this.ctx.toast(`Not enough chips for a ${formatChips(bet)} spin — try a smaller bet.`, 'err');
      return;
    }
    if (this.auto && !free) this.auto.left -= 1;
    this.spinningFree = free ? { no: free.total - free.left + 1, of: free.total, bet: free.bet, won: free.won } : null;
    this.busy = true;
    this.hurried = false;
    this.dismissBanner();
    this.cycle = null;
    this.count = null;
    this.hold = me.chips - (free ? 0 : bet);
    this.refreshMoney();
    this.scene.spinMine();
    this.renderButtons();
    this.renderStatus();
    this.renderMeter();
    const res = await this.ctx.call('slots:spin', { bet });
    if (!res.ok || !res.spin) {
      this.scene.abortMine(this.current?.stops);
      this.busy = false;
      this.hold = null;
      this.refreshMoney();
      this.stopAuto();
      this.renderButtons();
      this.renderStatus();
      this.renderMeter();
      return;
    }
    this.scene.landMine(res.spin);
    if (this.hurried) this.scene.hurryMine();
  }

  /** A machine's reels have stopped. */
  landed(seat, spin) {
    if (seat === this.mySeat() && spin.playerId === this.ctx.me()) return this.reveal(spin);
    // someone else's: their meter shows the win, and a big one lights their machine up
    this.othersShown.set(seat, spin.id);
    const m = this.scene.bank?.machines[seat];
    if (!m) return;
    if (spin.total > 0) {
      m.showWins(spin);
      setTimeout(() => m.spinId === spin.id && !m.spinning && m.clearWins(), 2600);
    }
    const ratio = spin.total / spin.bet;
    if (ratio >= 10 || spin.trigger) {
      m.celebrate(1);
      this.scene.coinShower(seat, Math.min(1, ratio / 60));
    }
    this.render(null, true);
  }

  /** My reels have stopped on `spin`: pay it out on screen. */
  reveal(spin) {
    this.current = spin;
    this.busy = false;
    this.hold = null;
    this.refreshMoney();
    const m = this.scene.mine;
    const ratio = spin.total / spin.bet;
    const tier = TIERS.find(([k]) => ratio >= k);
    let wait = 0;
    if (spin.total > 0) {
      m?.showWins(spin, -1);
      this.cycle = { spin, i: -1, at: performance.now() };
      const dur = tier ? (ratio >= 100 ? 4.5 : ratio >= 30 ? 3.4 : 2.4) : clamp(0.4 + ratio * 0.12, 0.4, 1.6);
      this.count = { from: 0, to: spin.total, t0: performance.now(), dur: dur * 1000, shown: 0 };
      this.ctx.sound.countUp(dur, tier ? 2 : 0);
      if (ratio >= 2) this.ctx.sound.win(!!tier);
      if (tier) {
        m?.celebrate(1);
        this.scene.coinShower(this.mySeat(), Math.min(1, ratio / 50));
        this.showBanner(tier[1], spin.total, spin.free ? `Free spin · pays double` : this.lineText(spin, -1), dur * 1000 + 1600, true, this.netOf(spin));
        wait = dur * 1000 + 1200;
      } else {
        m?.celebrate(Math.min(0.6, ratio / 8));
        this.float(spin.total, this.netOf(spin), ratio >= 3);
        wait = ratio >= 3 ? 900 : 300;
      }
    } else {
      m?.clearWins();
    }
    if (spin.trigger) {
      const again = !!spin.free;
      setTimeout(
        () => {
          this.ctx.sound.freeSpins();
          m?.celebrate(1);
          this.showBanner(again ? `${spin.trigger} more free spins` : `${spin.trigger} free spins`, null, `Played at ${formatChips(spin.bet)} · every win pays double`, 2800, false);
        },
        tier ? wait : 200,
      );
      wait += 3000;
    } else if (spin.freeDone) {
      const won = spin.freeDone.won;
      setTimeout(() => this.showBanner('Free spins paid', won, `${spin.freeDone.total} spins at ${formatChips(spin.bet)}`, 3200, won > 0, won), wait + 400);
      wait += 3600;
    }
    this.renderButtons();
    this.renderStatus();
    this.renderMeter();
    this.render(null, true);
    this.queueNext(wait);
  }

  /** What comes next on its own: the next free spin, or the next auto spin. */
  queueNext(wait = 0) {
    clearTimeout(this.nextTimer);
    const spin = this.current;
    const freeLeft = this.free()?.left ?? 0;
    if (freeLeft > 0) {
      this.nextTimer = setTimeout(() => this.spin(true), wait + (spin?.total ? 1400 : 900));
      return;
    }
    if (!this.auto) return;
    if (this.auto.left <= 0) return this.stopAuto();
    if (spin && spin.total >= spin.bet * 50) {
      this.ctx.toast('Big win — auto play stopped so you can enjoy it.', 'good');
      return this.stopAuto();
    }
    this.nextTimer = setTimeout(() => this.spin(true), wait + (spin?.total ? 1100 : 450));
  }

  startAuto(n) {
    this.auto = { left: n };
    this.renderButtons();
    this.renderMeter();
    if (!this.busy) this.spin(true);
  }

  stopAuto() {
    if (!this.auto) return;
    this.auto = null;
    if (!this.free()) clearTimeout(this.nextTimer);
    this.renderButtons();
    this.renderMeter();
  }

  // ------------------------------------------------------------------ celebrations

  /** What a spin made you: its win, less the bet unless it was a free spin. */
  netOf(spin) {
    return spin.total - (spin.free ? 0 : spin.bet);
  }

  /** A small win floats up off your reels: what it paid, with the profit under it. */
  float(amount, net, big) {
    const seat = this.mySeat();
    if (seat === null) return;
    const s = this.scene.screenOf(this.scene.windowPoint(seat));
    const f = document.createElement('div');
    f.className = `float${big ? ' big' : ''}`;
    f.innerHTML = floatHtml(amount, net);
    f.style.left = `${s.x}px`;
    f.style.top = `${s.y}px`;
    this.el.floats.appendChild(f);
    setTimeout(() => f.remove(), 2500);
  }

  /** The banner over your reels: a title, an amount counting up (or none), the net profit, a line under it. */
  showBanner(title, amount, sub, ms, count, net = null) {
    const b = this.el.banner;
    this.el.bannerKicker.textContent = title;
    this.el.bannerSub.textContent = sub ?? '';
    this.el.bannerNet.hidden = net === null || !amount;
    this.el.bannerNet.textContent = net === null ? '' : net > 0 ? `Net profit ${signed(net)}` : net < 0 ? `Net loss ${signed(net)}` : 'Broke even';
    this.el.bannerNet.className = net > 0 ? 'up' : net < 0 ? 'down' : '';
    this.el.bannerAmount.hidden = amount === null || amount === undefined;
    this.bannerCount = amount ? { to: amount, t0: performance.now(), dur: count ? Math.max(600, ms - 1600) : 1 } : null;
    this.el.bannerAmount.textContent = amount ? formatChips(count ? 0 : amount) : '';
    b.classList.remove('show');
    void b.offsetWidth;
    b.classList.add('show');
    clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => this.dismissBanner(), ms);
  }

  dismissBanner() {
    clearTimeout(this.bannerTimer);
    this.el.banner.classList.remove('show');
    if (this.bannerCount) this.el.bannerAmount.textContent = formatChips(this.bannerCount.to);
    this.bannerCount = null;
  }

  // ------------------------------------------------------------------ the paytable

  togglePaytable(open = this.el.paytable.hidden) {
    const p = this.el.paytable;
    if (!open) {
      p.hidden = true;
      return;
    }
    const free = this.free();
    const bet = free ? free.bet : this.bet;
    const lineBet = bet / LINES.length;
    const rows = Object.entries(SYMBOLS)
      .filter(([, d]) => !d.wild && !d.scatter)
      .reverse()
      .map(
        ([k, d]) =>
          `<div class="sl-pay-row"><canvas data-sym="${k}" width="112" height="112"></canvas><span class="sl-pay-name">${d.name}</span><span class="sl-pay-vals">${[5, 4, 3]
            .map((n) => `<span><i>${n}</i>${formatChips(d.pays[n] * lineBet)}</span>`)
            .join('')}</span></div>`,
      )
      .join('');
    const lines = LINES.map(
      (rowsOf, i) =>
        `<div class="sl-line" style="--c:${LINE_COLORS[i]}"><b>${i + 1}</b><div>${Array.from({ length: ROWS * REELS }, (_, k) => {
          const row = Math.floor(k / REELS);
          const reel = k % REELS;
          return `<i${rowsOf[reel] === row ? ' class="on"' : ''}></i>`;
        }).join('')}</div></div>`,
    ).join('');
    const sc = Object.keys(SCATTER_PAYS);
    p.innerHTML = `
      <div class="sl-pay-card">
        <header><div><b>Paytable</b><span>At ${formatChips(bet)} a spin · ${formatChips(lineBet)} on each of 10 lines</span></div><button class="icon-btn" data-close aria-label="Close">&times;</button></header>
        <div class="sl-pay-grid">${rows}</div>
        <div class="sl-pay-special">
          <div><canvas data-sym="key" width="112" height="112"></canvas><p><b>Key · wild</b> On reels 2, 3 and 4. Stands in for every symbol except the star.</p></div>
          <div><canvas data-sym="star" width="112" height="112"></canvas><p><b>Star · free spins</b> ${sc.join(', ')} anywhere pay ${sc.map((k) => formatChips(SCATTER_PAYS[k] * bet)).join(', ')} and start ${sc.map((k) => FREE_SPINS[k]).join(', ')} free spins at the same bet. Every free-spin win pays ${FREE_MULT === 2 ? 'double' : `${FREE_MULT}×`}, and more stars add more spins.</p></div>
        </div>
        <div class="sl-lines">${lines}</div>
        <p class="sl-pay-foot">Lines pay left to right from the first reel: the best win on each line, all lines added together. Over the long run the machines pay back ${(this.rtp * 100).toFixed(1)}% of what goes in.</p>
      </div>`;
    for (const c of p.querySelectorAll('canvas[data-sym]')) {
      const g = c.getContext('2d');
      drawSymbol(g, c.dataset.sym, c.width / 2, c.height / 2, c.width * 0.95);
    }
    p.hidden = false;
  }

  // ------------------------------------------------------------------ keys and the clock

  /** Space spins (or stops the reels), + and − change the bet, P the paytable. */
  key(k, e) {
    if (k === ' ' || k === 'enter') {
      if (document.activeElement?.closest?.('button')) document.activeElement.blur();
      e?.preventDefault();
      this.press('spin');
      return true;
    }
    if (k === '+' || k === '=' || k === 'arrowup') {
      this.stepBet(1);
      return true;
    }
    if (k === '-' || k === '_' || k === 'arrowdown') {
      this.stepBet(-1);
      return true;
    }
    if (k === 'p') {
      this.togglePaytable();
      return true;
    }
    if (k === 'escape' && !this.el.paytable.hidden) {
      this.togglePaytable(false);
      return true;
    }
    return false;
  }

  /** Every 200 ms: step through the winning lines. */
  tick() {
    if (!this.active) return;
    const c = this.cycle;
    if (!c || this.busy) return;
    const now = performance.now();
    const wins = c.spin.lines;
    const step = c.i < 0 ? 1600 : 1300;
    if (now - c.at < step || wins.length < 2) return;
    c.i = (c.i + 1) % wins.length;
    c.at = now;
    this.scene.mine?.showWins(c.spin, c.i);
    this.renderStatus();
  }

  // ------------------------------------------------------------------ over the canvas

  onFrame(scene) {
    if (!this.active) return;
    const now = performance.now();
    if (this.count) {
      const c = this.count;
      const k = Math.min(1, (now - c.t0) / c.dur);
      c.shown = Math.round(c.to * (1 - (1 - k) ** 2));
      if (k >= 1) this.count = null;
      this.renderStatus();
      this.renderMeter();
    }
    if (this.bannerCount) {
      const c = this.bannerCount;
      const k = Math.min(1, (now - c.t0) / c.dur);
      this.el.bannerAmount.textContent = formatChips(Math.round(c.to * (1 - (1 - k) ** 2)));
      if (k >= 1) this.bannerCount = null;
    }
    // the banner sits over your reels
    const seat = this.mySeat();
    if (seat !== null && this.el.banner.classList.contains('show')) {
      const r = scene.windowRect(seat);
      this.el.banner.style.transform = `translate3d(${(r.x + r.w / 2).toFixed(1)}px, ${(r.y + r.h / 2).toFixed(1)}px, 0)`;
      this.el.banner.style.setProperty('--w', `${Math.max(220, r.w * 1.08).toFixed(0)}px`);
    }
    // who is playing the other machines
    const { w, h } = scene.size;
    const players = this.ctx.players();
    const me = this.ctx.me();
    const seen = new Set();
    for (const p of players.values()) {
      if (p.at !== 'slots' || p.seat === null || p.id === me) continue;
      seen.add(p.id);
      let tag = this.tagEls.get(p.id);
      if (!tag) {
        tag = document.createElement('div');
        tag.className = 'seat-tag named';
        this.el.tags.appendChild(tag);
        this.tagEls.set(p.id, tag);
      }
      const rec = this.sl?.machines[p.seat];
      const html = `<b>${esc(p.name[0].toUpperCase())}</b><span>${esc(p.name)}${rec?.free ? ' · free spins' : ''}</span>`;
      if (tag.dataset.html !== html) {
        tag.dataset.html = html;
        tag.innerHTML = html;
      }
      tag.style.setProperty('--c', p.color);
      tag.classList.toggle('away', !p.online);
      const s = scene.screenOf(scene.tagPoint(p.seat));
      const off = s.z > 1 || s.x < -60 || s.x > w + 60 || s.y < -60 || s.y > h + 60;
      tag.style.visibility = off ? 'hidden' : '';
      tag.style.transform = `translate3d(${s.x.toFixed(1)}px, ${Math.max(s.y, 0).toFixed(1)}px, 0)`;
    }
    for (const [id, tag] of this.tagEls) {
      if (seen.has(id)) continue;
      tag.remove();
      this.tagEls.delete(id);
    }
  }
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function clampIndex(i, n) {
  return Math.max(0, Math.min(n - 1, i));
}
