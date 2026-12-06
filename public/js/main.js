import { WHEEL_ORDER, colorOf, formatChips, shortChips } from './bets.js';
import { DENOMS, chipSVG } from './chips.js';
import { Table3D, LAND_FRAC, renderChipImages } from './table3d.js';
import { sound } from './sound.js';
import { Floor, TABLES } from './floor.js';
import { BaccaratView } from './baccarat-ui.js';
import { BlackjackView } from './blackjack-ui.js';
import { SlotsView } from './slots-ui.js';

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ------------------------------------------------------------------ persistence
const TOKENS_KEY = 'roulette:tokens';
const tokens = {
  all() {
    try {
      return JSON.parse(localStorage.getItem(TOKENS_KEY)) ?? {};
    } catch {
      return {};
    }
  },
  get(code) {
    return this.all()[code] ?? null;
  },
  set(code, token) {
    const all = this.all();
    all[code] = token;
    localStorage.setItem(TOKENS_KEY, JSON.stringify(all));
  },
  drop(code) {
    const all = this.all();
    delete all[code];
    localStorage.setItem(TOKENS_KEY, JSON.stringify(all));
  },
};

// ------------------------------------------------------------------ app state
const app = {
  socket: io({ transports: ['websocket', 'polling'] }),
  code: null,
  me: null,
  state: null,
  players: new Map(),
  clockOffset: 0,
  chip: Number(localStorage.getItem('roulette:chip')) || 25,
  lastSpinKey: null,
  shownResultRound: null,
  resultChipsKey: null,
  unread: 0,
  tab: 'players',
  dialogPlayer: null,
  lastTickSecond: null,
  revealedRound: null,
  currentSpin: null,
  view: 'floor', // 'floor' | 'roulette' | 'baccarat' | 'blackjack' | 'slots'
  choosing: false, // on the way to or from a table
};

// The roulette table keeps running while you're elsewhere in the room; it is only heard while you're at it.
const rsound = new Proxy(sound, {
  get: (target, key) => (typeof target[key] === 'function' ? (...args) => (app.view === 'roulette' ? target[key](...args) : undefined) : target[key]),
});

const el = {
  landing: $('#landing'),
  game: $('#game'),
  nameInput: $('#nameInput'),
  codeInput: $('#codeInput'),
  landingError: $('#landingError'),
  roomCode: $('#roomCode'),
  phase: $('#phase'),
  phaseText: $('#phaseText'),
  phaseSub: $('#phaseSub'),
  clockFill: $('#clockFill'),
  clockNum: $('#clockNum'),
  balance: $('#balance'),
  onTable: $('#onTable'),
  chipTray: $('#chipTray'),
  players: $('#players'),
  requests: $('#requests'),
  history: $('#history'),
  stats: $('#stats'),
  log: $('#logList'),
  chat: $('#chatList'),
  hoverInfo: $('#hoverInfo'),
  announce: $('#announce'),
  band: $('#band'),
  hud: $('#hud'),
  layout: $('.layout'),
  panelBadge: $('#panelBadge'),
  chatBadge: $('#chatBadge'),
  wallet: $('#wallet'),
  bacTray: $('#bacTray'),
  bjTray: $('#bjTray'),
};

const COARSE = matchMedia('(pointer: coarse)').matches;
const DEFAULT_HINT = COARSE ? 'Tap to bet · hold to take one back · drag to look around' : 'Click a spot to bet · right-click to take the last chip back';
el.hoverInfo.textContent = DEFAULT_HINT;

// ------------------------------------------------------------------ the table (3D)
const stage = $('#stage');
const controls = $('.controls');
const table = createTable();

function createTable() {
  try {
    return new Table3D(stage, {
      sound: rsound,
      onPlace: placeBet,
      onRemove: removeSpot,
      onHover: showHover,
      onLand: (n) => ballLanded(n),
      safeArea,
    });
  } catch (err) {
    console.error(err);
    stage.insertAdjacentHTML(
      'beforeend',
      '<div class="no-gl"><b>This table needs 3D graphics.</b><span>Your browser could not start WebGL. Try a recent Chrome, Safari, Edge or Firefox, or turn on hardware acceleration.</span></div>',
    );
    // Keep the rest of the app running without a table.
    return new Proxy({}, { get: () => () => {} });
  }
}

// Chip tray faces: little renders of the 3D chips (flat drawings until they are ready).
let chipFaces = null;
const chipFace = (value, size) =>
  chipFaces?.get(value) ? `<img src="${chipFaces.get(value)}" width="${size}" height="${size}" alt="" draggable="false">` : chipSVG(value, size);
Promise.race([document.fonts?.ready, new Promise((r) => setTimeout(r, 2500))]).then(() => {
  const faces = renderChipImages(128);
  if (!faces.size) return;
  chipFaces = faces;
  for (const tray of [el.chipTray, el.bacTray, el.bjTray]) for (const btn of tray.children) btn.innerHTML = chipFace(Number(btn.dataset.value), 54);
});

// ------------------------------------------------------------------ networking
function call(event, payload = {}) {
  return new Promise((resolve) => {
    app.socket.timeout(8000).emit(event, payload, (err, res) => {
      if (err) {
        toast('Connection hiccup — try that again.', 'err');
        return resolve({ ok: false });
      }
      if (!res?.ok) {
        if (res?.error) toast(res.error, 'err');
        if (res?.gone && app.code) backToLanding('You are no longer in that room.');
      }
      resolve(res ?? { ok: false });
    });
  });
}

app.socket.on('connect', async () => {
  if (!app.code) return;
  const res = await new Promise((resolve) =>
    app.socket.emit('room:join', { code: app.code, token: tokens.get(app.code) }, resolve),
  );
  if (res?.ok) enterRoom(res);
  else backToLanding(res?.error ?? 'That room has closed.');
});

app.socket.on('disconnect', () => {
  if (app.code) toast('Reconnecting…', 'err');
});

app.socket.on('state', (state) => {
  if (state.code === app.code) applyState(state);
});
app.socket.on('spin', (spin) => startSpinAnimation(spin));
app.socket.on('result', (round) => showResult(round, true));
app.socket.on('chat', (msg) => addChat(msg, true));
app.socket.on('grant', ({ playerId, delta, by }) => {
  if (playerId !== app.me) return;
  sound.bell();
  toast(delta >= 0 ? `${by} slid you ${formatChips(delta)} chips 💸` : `${by} took ${formatChips(-delta)} chips from you`, delta >= 0 ? 'good' : 'err');
});
app.socket.on('request', ({ playerId, name, amount }) => {
  if (!isHost() || playerId === app.me) return;
  sound.ping();
  const req = app.state?.requests.find((r) => r.playerId === playerId);
  toast(`${esc(name)} wants ${formatChips(amount)} chips`, 'good', {
    html: true,
    action: req ? { label: 'Approve', fn: () => call('host:request', { requestId: req.id, approve: true }) } : null,
  });
  bumpPanelBadge();
});
app.socket.on('kicked', () => backToLanding('The host removed you from the room.'));

// ------------------------------------------------------------------ landing
function initLanding() {
  el.nameInput.value = localStorage.getItem('roulette:name') ?? '';
  const params = new URLSearchParams(location.search);
  const code = (params.get('table') ?? '').toUpperCase();
  if (code) {
    el.codeInput.value = code;
    if (tokens.get(code)) {
      // Returning player: hop straight back in.
      join(code);
      return;
    }
    app.preferJoin = true;
    $('#createBtn').textContent = 'Open a new room instead';
    $('#createBtn').classList.replace('btn-gold', 'btn-ghost');
    $('#joinBtn').classList.replace('btn-ghost', 'btn-gold');
    (el.nameInput.value ? $('#joinBtn') : el.nameInput).focus();
  } else {
    el.nameInput.focus();
  }
  drawMiniWheel();
}

function drawMiniWheel() {
  const g = $('#miniWheel');
  if (!g) return;
  const step = 360 / 37;
  g.innerHTML = WHEEL_ORDER.map((n, i) => {
    const a0 = ((i * step - step / 2 - 90) * Math.PI) / 180;
    const a1 = ((i * step + step / 2 - 90) * Math.PI) / 180;
    const p = (a, r) => `${(32 + Math.cos(a) * r).toFixed(2)} ${(32 + Math.sin(a) * r).toFixed(2)}`;
    const fill = { red: '#b3232b', black: '#141516', green: '#12804a' }[colorOf(n)];
    return `<path d="M${p(a0, 27)} A27 27 0 0 1 ${p(a1, 27)} L${p(a1, 16)} A16 16 0 0 0 ${p(a0, 16)} Z" fill="${fill}" stroke="#d8b45a" stroke-width=".3"/>`;
  }).join('');
}

function landingName() {
  const name = el.nameInput.value.trim();
  if (!name) {
    el.landingError.textContent = 'Pick a name first.';
    el.nameInput.focus();
    return null;
  }
  localStorage.setItem('roulette:name', name);
  el.landingError.textContent = '';
  return name;
}

$('#landingForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const clickedCreate = app.createClicked;
  app.createClicked = false;
  if (document.activeElement === el.codeInput || (app.preferJoin && !clickedCreate)) {
    return join(el.codeInput.value);
  }
  const name = landingName();
  if (!name) return;
  const res = await new Promise((resolve) => app.socket.emit('room:create', { name }, resolve));
  if (res?.ok) enterRoom(res);
  else el.landingError.textContent = res?.error ?? 'Could not open a room.';
});

// Enter in an input fires a synthetic click (detail 0) on the submit button; a real click has detail >= 1.
$('#createBtn').addEventListener('click', (e) => {
  app.createClicked = e.detail > 0 || document.activeElement === e.currentTarget;
});
$('#joinBtn').addEventListener('click', () => join(el.codeInput.value));
el.codeInput.addEventListener('input', () => {
  el.codeInput.value = el.codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
});

async function join(rawCode) {
  const code = String(rawCode ?? '').trim().toUpperCase();
  if (code.length !== 5) {
    el.landingError.textContent = 'Room codes are 5 characters.';
    el.codeInput.focus();
    return;
  }
  const token = tokens.get(code);
  const name = token ? el.nameInput.value.trim() : landingName();
  if (!token && !name) return;
  const res = await new Promise((resolve) => app.socket.emit('room:join', { code, name, token }, resolve));
  if (res?.ok) return enterRoom(res);
  if (token) tokens.drop(code);
  el.landingError.textContent = res?.error ?? 'Could not join that room.';
  el.landing.classList.remove('hidden');
  el.game.classList.add('hidden');
}

function enterRoom(res) {
  const first = app.code !== res.code;
  app.code = res.code;
  app.me = res.playerId;
  tokens.set(res.code, res.token);
  const url = new URL(location.href);
  url.searchParams.set('table', res.code);
  history.replaceState(null, '', url);
  el.landing.classList.add('hidden');
  el.game.classList.remove('hidden');
  el.roomCode.textContent = res.code;
  document.title = `Room ${res.code} · The Back Room`;
  if (first) {
    app.state = null;
    app.lastSpinKey = null;
    app.shownResultRound = null;
    el.chat.innerHTML = '';
    for (const m of res.chat ?? []) addChat(m, false);
  }
  applyState(res.state);
  // Back where you were sitting (after a reload, say), or on the floor.
  if (first) {
    const at = meP()?.at;
    setView(at === 'roulette' || at === 'baccarat' || at === 'blackjack' || at === 'slots' ? at : 'floor');
  }
  requestAnimationFrame(() => table.resize());
}

function backToLanding(message) {
  resetCamera();
  if (app.code) tokens.drop(app.code);
  app.code = null;
  app.me = null;
  app.state = null;
  const url = new URL(location.href);
  url.searchParams.delete('table');
  history.replaceState(null, '', url);
  document.title = 'The Back Room · Casino';
  closeDialogs();
  app.choosing = false;
  app.view = 'floor';
  document.body.dataset.view = 'floor';
  floor?.hide();
  bacView?.hide();
  bjView?.hide();
  slotsView?.hide();
  el.game.classList.add('hidden');
  el.landing.classList.remove('hidden');
  el.landingError.textContent = message ?? '';
  drawMiniWheel();
}

// ------------------------------------------------------------------ state rendering
const isHost = () => app.state?.hostId === app.me;
const meP = () => app.players.get(app.me);

function applyState(state) {
  const prev = app.state;
  app.state = state;
  app.clockOffset = state.serverNow - Date.now();
  app.players = new Map(state.players.map((p) => [p.id, p]));
  if (!app.players.has(app.me)) return backToLanding('You are no longer in that room.');
  // Lost your seat while you were away (someone needed it): back to the floor.
  if (app.view !== 'floor' && !app.choosing && meP().at !== app.view) {
    toast('Your seat was given up while you were away.', 'err');
    setView('floor', { from: app.view });
  }

  document.body.classList.toggle('is-host', isHost());
  $$('.host-only').forEach((n) => n.classList.toggle('hidden', !isHost()));

  // results = marker on the winning number, losing bets swept; payout = winners paid.
  const settled = (state.phase === 'results' || state.phase === 'payout') && state.lastRound;

  // Wheel sync for first load / late joiners
  if (state.phase === 'spinning' && state.spin) {
    startSpinAnimation(state.spin);
  } else if (!prev) {
    table.rest(state.history[0]?.number ?? 0, Boolean(settled));
  }
  if (settled && app.shownResultRound !== state.lastRound.round) {
    showResult(state.lastRound, false);
  }
  if (state.phase === 'betting') {
    // New round: clear the announcement and marker, and bring the chips back up.
    if (cam.shot !== 'board' || cam.busy) go('board');
    if (prev && prev.phase !== 'betting') {
      hideAnnouncement();
      table.setWinner(null);
      table.setMarker(null);
    }
  }
  stowChips(state.phase !== 'betting');

  // Chips on the felt
  if (settled) {
    const key = `${state.lastRound.round}:${state.phase}`;
    if (app.resultChipsKey !== key) {
      app.resultChipsKey = key;
      table.setChips(state.lastRound.bets, app.me, state.phase, app.players);
      if (state.phase === 'payout' && prev?.phase === 'results') payWinners(state.lastRound);
    }
  } else {
    app.resultChipsKey = null;
    table.setChips(state.bets, app.me, 'live', app.players);
  }
  table.setLocked(state.phase !== 'betting');

  // Chips other players just dropped
  if (prev && state.phase === 'betting') {
    const seen = new Set(prev.bets.map((b) => b.id));
    const fresh = state.bets.filter((b) => !seen.has(b.id) && b.playerId !== app.me);
    fresh.slice(-6).forEach((b) => table.ping(b.key, app.players.get(b.playerId)?.color));
  }

  renderMoney(prev);
  renderTray();
  renderButtons();
  renderPlayers();
  renderRequests();
  renderHistory(prev);
  renderLog();
  updatePhase();
  floor?.update(state);
  bacView?.update(state, prev);
  bjView?.update(state, prev);
  slotsView?.update(state, prev);
  if (app.dialogPlayer) fillPlayerDialog();
}

function renderMoney(prev) {
  const me = meP();
  // at the slots, a win shows once the reels stop (the server has paid it already)
  const shown = slotsView?.shownChips(me.chips) ?? me.chips;
  const before = prev ? (app.shownChips ?? prev.players.find((p) => p.id === app.me)?.chips) : undefined;
  app.shownChips = shown;
  setMoney(el.balance, shown, before);
  setMoney(el.wallet, shown, before);
  // Once the bets are settled, keep showing what this round was played for until the next one opens.
  const lr = app.state.lastRound;
  const settled = (app.state.phase === 'results' || app.state.phase === 'payout') && lr?.round === app.state.round;
  const wagered = settled ? (lr.payouts.find((p) => p.playerId === app.me)?.wagered ?? 0) : me.onTable;
  setMoney(el.onTable, wagered, undefined, false);
  $('.panel-foot').classList.toggle('hidden', isHost());
}

function setMoney(node, value, before, animate = true) {
  node.textContent = formatChips(value);
  if (!animate || before === undefined || before === value) return;
  node.classList.remove('bump', 'down');
  void node.offsetWidth;
  // Only celebrate increases that are not bets being refunded mid-round.
  node.classList.add(value > before ? 'bump' : 'down');
}

/** The chip trays (one in each table's dock): the same chip is picked in all of them. */
function renderTray() {
  const chips = meP().chips;
  for (const tray of [el.chipTray, el.bacTray, el.bjTray]) {
    if (!tray.childElementCount) {
      tray.innerHTML = DENOMS.map(
        (d, i) => `<button class="tray-chip" role="radio" style="--i:${i}" data-value="${d.value}" title="${formatChips(d.value)} (${i + 1})">${chipFace(d.value, 54)}</button>`,
      ).join('');
      tray.addEventListener('click', (e) => {
        const btn = e.target.closest('.tray-chip');
        if (btn) selectChip(Number(btn.dataset.value));
      });
    }
    for (const btn of tray.children) {
      const v = Number(btn.dataset.value);
      btn.classList.toggle('selected', v === app.chip);
      btn.setAttribute('aria-checked', v === app.chip);
      btn.classList.toggle('cant', v > chips);
    }
  }
}

/** The chip to bet with: the one picked, or the biggest you can still afford. */
function affordable(chips) {
  if (app.chip <= chips) return app.chip;
  return [...DENOMS].reverse().find((d) => d.value <= chips)?.value ?? null;
}

function outOfChips() {
  toast(isHost() ? "You're out of chips — give yourself some from the Players list." : "You're out of chips — ask the host for more.", 'err');
}

function selectChip(value) {
  app.chip = value;
  localStorage.setItem('roulette:chip', String(value));
  sound.chip(true);
  renderTray();
}

function renderButtons() {
  const s = app.state;
  const me = meP();
  const betting = s.phase === 'betting';
  const mine = me.onTable > 0;
  $('#undoBtn').disabled = !betting || !mine;
  $('#clearBtn').disabled = !betting || !mine;
  $('#rebetBtn').disabled = !betting || !me.hasLastBets;
  $('#doubleBtn').disabled = !betting || !mine || me.chips < me.onTable;
}

function renderPlayers() {
  const host = isHost();
  el.players.innerHTML = app.state.players
    .map((p) => {
      const isMe = p.id === app.me;
      // my own row waits for the slot reels too, like the balance
      const held = isMe ? p.chips - (app.shownChips ?? p.chips) : 0;
      const net = p.stats.net - held;
      const netHtml = p.stats.spins ? `<span class="${net >= 0 ? 'up' : 'downv'}">${net >= 0 ? '+' : ''}${shortChips(net)}</span>` : '<span>new</span>';
      const where = p.at ? `At ${TABLES[p.at]?.name.toLowerCase() ?? p.at}` : 'On the floor';
      const riding = p.onTable + p.onBac + (p.onBj ?? 0);
      return `<li class="player ${isMe ? 'me' : ''} ${p.online ? 'online' : 'offline'} ${host ? 'clickable' : ''}" data-id="${p.id}" data-at="${p.at ?? ''}" ${host ? 'tabindex="0" title="Manage chips"' : ''}>
        <div class="avatar" style="background:${p.color}">${esc(p.name[0].toUpperCase())}</div>
        <div>
          <div class="pname">
            <span>${esc(p.name)}</span>
            ${p.id === app.state.hostId ? '<i class="crown" title="Host">♛</i>' : ''}
            ${isMe ? '<i class="tag you">YOU</i>' : ''}
          </div>
          <div class="psub">${netHtml}<span class="where">${where}</span>${riding ? `<span>betting ${shortChips(riding)}</span>` : ''}</div>
        </div>
        <div class="pchips">${formatChips(p.chips - held)}<small>chips</small></div>
      </li>`;
    })
    .join('');
}

el.players.addEventListener('click', (e) => {
  const row = e.target.closest('.player');
  if (row && isHost()) openPlayerDialog(row.dataset.id);
});
// On the floor, pointing at someone in the list lights up the table they're at.
el.players.addEventListener('pointerover', (e) => {
  if (app.view !== 'floor' || e.pointerType !== 'mouse') return;
  const at = e.target.closest('.player')?.dataset.at;
  floor?.point(at || null);
});
el.players.addEventListener('pointerleave', () => app.view === 'floor' && floor?.point(null));
el.players.addEventListener('keydown', (e) => {
  const row = e.target.closest('.player');
  if (row && isHost() && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    openPlayerDialog(row.dataset.id);
  }
});

function renderRequests() {
  const reqs = app.state.requests ?? [];
  if (!isHost()) {
    const mine = reqs.find((r) => r.playerId === app.me);
    el.requests.innerHTML = mine ? `<div class="request"><span>Waiting on the host for ${formatChips(mine.amount)} chips…</span></div>` : '';
    return;
  }
  el.requests.innerHTML = reqs
    .map((r) => {
      const p = app.players.get(r.playerId);
      return `<div class="request" data-id="${r.id}">
        <span><b>${esc(p?.name ?? '?')}</b> asks for ${formatChips(r.amount)}</span>
        <button class="btn btn-gold" data-approve="1">Give</button>
        <button class="btn btn-ghost" data-approve="0">Nope</button>
      </div>`;
    })
    .join('');
}

el.requests.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-approve]');
  if (!btn) return;
  const id = btn.closest('.request').dataset.id;
  call('host:request', { requestId: id, approve: btn.dataset.approve === '1' });
});

function renderHistory(prev) {
  const h = app.state.history;
  const fresh = prev && h[0] && prev.history[0]?.round !== h[0].round;
  el.history.innerHTML = h
    .slice(0, 16)
    .map((x, i) => `<span class="hnum ${x.color} ${i === 0 && fresh ? 'fresh' : ''}" title="Round ${x.round}">${x.number}</span>`)
    .join('');
  const sample = h.slice(0, 50);
  if (!sample.length) {
    el.stats.innerHTML = '<div class="stat-legend"><span>No spins yet — be the first.</span></div>';
    return;
  }
  const count = (c) => sample.filter((x) => x.color === c).length;
  const pct = (n) => Math.round((n / sample.length) * 100);
  const r = count('red');
  const b = count('black');
  const g = count('green');
  el.stats.innerHTML = `
    <div class="stat-bar">
      <i style="width:${pct(r)}%;background:#c42a30"></i>
      <i style="width:${pct(g)}%;background:#13894f"></i>
      <i style="width:${pct(b)}%;background:#2a2b30"></i>
    </div>
    <div class="stat-legend"><span>Red ${pct(r)}%</span><span>Zero ${pct(g)}%</span><span>Black ${pct(b)}%</span><span>Last ${sample.length}</span></div>`;
}

function renderLog() {
  el.log.innerHTML = app.state.log
    .map((l) => `<li class="log-item ${l.kind}">${esc(l.text)}<time>${timeOf(l.at)}</time></li>`)
    .join('');
}

const timeOf = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// ------------------------------------------------------------------ phase clock
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);

function updatePhase() {
  const s = app.state;
  if (!s) return;
  const now = Date.now() + app.clockOffset;
  const total = s.phaseEndsAt && s.phaseStartedAt ? s.phaseEndsAt - s.phaseStartedAt : 0;
  const remaining = s.phaseEndsAt ? Math.max(0, s.phaseEndsAt - now) : null;
  const secs = remaining === null ? null : Math.ceil(remaining / 1000);
  const pct = remaining === null || !total ? 1 : remaining / total;
  const me = meP();
  const betting = s.phase === 'betting';
  const closed = !betting || secs === 0;
  const revealed = !betting && app.revealedRound === s.round;
  let text;
  let sub;
  if (!closed) {
    text = 'Place your bets';
    sub = me?.onTable ? `Round ${s.round} · you're in for ${formatChips(me.onTable)}` : `Round ${s.round}`;
  } else {
    text = 'No more bets';
    sub = `Round ${s.round} · ball in play`;
  }
  const urgent = betting && secs !== null && secs > 0 && secs <= 5;
  if (urgent && secs !== app.lastTickSecond) {
    rsound.countdown(secs);
    el.clockNum.classList.remove('tick');
    void el.clockNum.offsetWidth;
    el.clockNum.classList.add('tick');
  }
  app.lastTickSecond = secs;

  el.phase.classList.toggle('urgent', urgent);
  el.phase.classList.toggle('closed', closed);
  el.phase.classList.toggle('revealed', revealed);
  el.hud.classList.toggle('revealed', revealed);
  if (el.phaseText.textContent !== text) el.phaseText.textContent = text;
  if (el.phaseSub.textContent !== sub) el.phaseSub.textContent = sub;
  const num = secs === null ? '–' : String(secs);
  if (el.clockNum.textContent !== num) el.clockNum.textContent = num;
  el.clockFill.style.transform = `scaleX(${Math.max(0, Math.min(1, pct)).toFixed(4)})`;

  // While winners are paid, the call counts down to the next round.
  const kicker = revealed && $('.ann-kicker', el.announce);
  if (kicker) {
    const k = s.phase === 'payout' ? `Paying winners · next round in ${secs ?? 0}` : `Round ${s.round} · winning number`;
    if (kicker.textContent !== k) kicker.textContent = k;
  }
}
setInterval(() => {
  updatePhase();
  floor?.tick();
  bacView?.tick();
  bjView?.tick();
  slotsView?.tick();
}, 200);

// ------------------------------------------------------------------ camera
// The 3D table has two shots: the betting layout, framed from the player's
// side of the rail, and the wheel. When betting closes the camera cranes round
// to the wheel and drops in close; once the number is called it comes back to
// the felt. Phones look down the length of the layout and can drag along it.
const CAM_IN_MS = 1700;
const CAM_OUT_MS = 1500;
const CAM_DELAY_MS = 650; // "no more bets" lands before the camera moves

const cam = {
  shot: 'board',
  busy: false, // anywhere from leaving the board until the camera is settled back on it
  after: null, // runs once the camera is back on the felt
  timer: null,
  reduced: matchMedia('(prefers-reduced-motion: reduce)'),
};

/** Move the camera to 'board' or 'wheel'. `after` runs once it arrives. */
function go(shot, { after = null, delay = 0 } = {}) {
  clearTimeout(cam.timer);
  cam.after = after;
  if (delay > 0) {
    cam.busy = true;
    cam.timer = setTimeout(() => go(shot, { after }), delay);
    return;
  }
  const from = cam.shot;
  cam.shot = shot;
  document.body.classList.toggle('on-wheel', shot === 'wheel');
  const visible = stage.offsetParent !== null;
  const ms = visible && !cam.reduced.matches && from !== shot ? (shot === 'wheel' ? CAM_IN_MS : CAM_OUT_MS) : 0;
  table.shot(shot, ms);
  cam.busy = true;
  const done = () => {
    if (cam.shot !== shot) return;
    if (shot === 'board') cam.busy = false;
    const next = cam.after;
    cam.after = null;
    next?.();
  };
  if (ms) cam.timer = setTimeout(done, ms + 60);
  else done();
}

function resetCamera() {
  clearTimeout(cam.timer);
  cam.after = null;
  cam.shot = 'board';
  cam.busy = false;
  document.body.classList.remove('on-wheel');
  table.shot('board', 0);
}

/** What each shot must keep clear of: the HUD across the top and, while betting, the chip dock. */
/** Width of the see-through side panel lying over the right of the stage (0 when it's a drawer). */
function panelInset() {
  return getComputedStyle($('#panelBtn')).display === 'none' ? $('#sidePanel').offsetWidth : 0;
}

function safeArea(shot) {
  const H = stage.clientHeight;
  const side = panelInset();
  const compact = stage.classList.contains('compact');
  const hudH = el.hud.offsetHeight;
  if (shot === 'wheel') {
    // The dock is away during the spin; the call sits over the far rim.
    return { top: Math.max(8, hudH - (compact ? 6 : 34)), bottom: compact ? 14 : 22, left: 12, right: 12 + side };
  }
  const dock = controls.firstElementChild;
  const dockTop = controls.offsetTop + (dock?.offsetTop ?? 0);
  return { top: hudH + (compact ? 4 : -6), bottom: Math.max(8, H - dockTop + (compact ? 6 : 10)), left: compact ? 6 : 26, right: (compact ? 6 : 26) + side };
}

/** Compact HUD on small screens; re-aim when anything around the table changes size. */
function fitStage() {
  const W = stage.clientWidth - panelInset();
  const H = stage.clientHeight;
  if (!W || !H) return;
  stage.classList.toggle('compact', W < 700 || H < 440);
  stage.classList.toggle('narrow', W < 1040); // not enough width to centre the result call between the side panels
  table.retarget(true);
}
const stageObserver = new ResizeObserver(() => fitStage());
stageObserver.observe(stage);
stageObserver.observe(el.hud);
stageObserver.observe(controls);

// ------------------------------------------------------------------ spin & results
function startSpinAnimation(spin) {
  const key = `${spin.round}:${spin.startedAt}`;
  if (key === app.lastSpinKey) return;
  app.lastSpinKey = key;
  hideAnnouncement();
  stowChips(true);
  table.setWinner(null);
  table.setMarker(null);
  table.spin(spin, app.clockOffset);
  const elapsed = Date.now() + app.clockOffset - spin.startedAt;
  const toLand = spin.duration * LAND_FRAC - elapsed;
  app.currentSpin = { round: spin.round, result: spin.result, live: toLand > 0 };
  if (elapsed < 1500) callNoMoreBets();
  // Over to the wheel, unless the ball is about to drop anyway (late joiners).
  if (toLand > 2500) go('wheel', { delay: elapsed < CAM_DELAY_MS ? CAM_DELAY_MS - elapsed : 0 });
}

function callNoMoreBets() {
  el.band.classList.remove('show');
  void el.band.offsetWidth;
  el.band.classList.add('show');
}

/** The wheel reports the ball has dropped: call the number straight away. */
function ballLanded(n) {
  const spin = app.currentSpin;
  if (!spin || spin.result !== n) return;
  revealNumber(spin.round, n, spin.live);
}

function describe(n) {
  if (n === 0) return 'Zero';
  const dozen = ['1st', '2nd', '3rd'][Math.ceil(n / 12) - 1];
  return `${n % 2 ? 'Odd' : 'Even'} · ${n <= 18 ? '1–18' : '19–36'} · ${dozen} 12`;
}

function showResult(round, live) {
  if (!round || app.shownResultRound === round.round) return;
  app.shownResultRound = round.round;
  table.rest(round.number);
  revealNumber(round.round, round.number, live && app.currentSpin?.round === round.round && app.currentSpin.live);
  // Back to the felt; the marker goes down once the camera gets there.
  const details = () => announceDetails(round, live);
  if (cam.shot === 'wheel') go('board', { after: details });
  else if (cam.busy) cam.after = details;
  else details();
}

/** The number badge: shown the moment the ball drops, while the camera is still on the wheel. */
function revealNumber(roundNo, n, withSound) {
  if (app.revealedRound === roundNo) return;
  app.revealedRound = roundNo;
  const color = colorOf(n);
  el.announce.className = `announce ${color}`;
  el.announce.innerHTML = `
    <div class="ann-badge"><i></i><span>${n}</span></div>
    <div class="ann-copy">
      <span class="ann-kicker">Round ${roundNo} · winning number</span>
      <b class="ann-title">${n} ${cap(color)}</b>
      <span class="ann-meta">${describe(n)}</span>
      <span class="ann-you"></span>
    </div>`;
  void el.announce.offsetWidth; // restart the pop-in
  el.announce.classList.add('show');
  updatePhase();
  if (withSound) rsound.reveal();
}

/** Back on the felt: marker on the number, and what it meant for you. */
function announceDetails(round, live) {
  if (app.state?.phase === 'betting') return;
  revealNumber(round.round, round.number, false);
  table.setWinner(round.number);
  table.setMarker(round.number, live || app.state?.phase === 'results');

  const mine = round.payouts.find((p) => p.playerId === app.me);
  let you;
  if (!mine) you = '<span class="none">You sat this one out</span>';
  else if (mine.net > 0) you = `<span class="win">You won +${formatChips(mine.net)}</span>`;
  else if (mine.net === 0) you = '<span class="even">Push — you broke even</span>';
  else you = `<span class="lose">You lost ${formatChips(-mine.net)}</span>`;
  const others = round.payouts.filter((p) => p.playerId !== app.me && p.net > 0);
  const othersHtml = others.length
    ? `<span class="ann-others">${others
        .slice(0, 2)
        .map((p) => `${esc(p.name)} +${shortChips(p.net)}`)
        .join(' · ')}${others.length > 2 ? ` · +${others.length - 2} more` : ''}</span>`
    : '';
  $('.ann-you', el.announce).innerHTML = you + othersHtml;
  el.announce.classList.add('full');
  // Losing chips are swept a moment after the marker goes down.
  if (live && mine && mine.net < 0) setTimeout(() => rsound.lose(), 1300);
}

/** Payout phase: winnings slide onto the felt next to each winning bet. */
function payWinners(round) {
  const mine = round.payouts.find((p) => p.playerId === app.me);
  if (!mine || mine.returned <= 0) return;
  const byKey = new Map();
  for (const b of round.bets) {
    if (b.playerId === app.me && b.returned > b.amount) byKey.set(b.key, (byKey.get(b.key) ?? 0) + b.returned - b.amount);
  }
  const big = mine.net >= mine.wagered * 8;
  for (const [key, amt] of byKey) table.floatText(key, `+${shortChips(amt)}`, big ? 'big' : '');
  if (mine.net > 0) {
    rsound.win(big);
    table.celebrate(big);
  }
}

function hideAnnouncement() {
  el.announce.classList.remove('show', 'full');
}

/** The chip tray sinks away when betting closes and rises back for the next round. */
function stowChips(on) {
  const c = controls;
  if (c.classList.contains('stowed') === on) return;
  c.classList.toggle('stowed', on);
  clearTimeout(stowChips.t);
  c.classList.toggle('rising', !on);
  if (!on) {
    stowChips.t = setTimeout(() => c.classList.remove('rising'), 1500);
  }
}

// ------------------------------------------------------------------ betting actions
function placeBet(key) {
  const s = app.state;
  if (!s || s.phase !== 'betting') return;
  const amount = affordable(meP().chips);
  if (!amount) return outOfChips();
  call('bet:place', { key, amount });
}

function removeSpot(key) {
  if (!app.state?.bets.some((b) => b.key === key && b.playerId === app.me)) return;
  sound.remove();
  call('bet:remove', { key });
}

function showHover(bet) {
  if (!bet) {
    el.hoverInfo.textContent = DEFAULT_HINT;
    return;
  }
  const mine = app.state?.bets.filter((b) => b.key === bet.key && b.playerId === app.me).reduce((s, b) => s + b.amount, 0) ?? 0;
  const potential = mine ? ` · your ${formatChips(mine)} wins <b>${formatChips(mine * bet.payout)}</b>` : '';
  el.hoverInfo.innerHTML = `<b>${esc(bet.label)}</b> · pays ${bet.payout} : 1${potential}`;
}

$('#undoBtn').addEventListener('click', () => {
  sound.remove();
  call('bet:undo');
});
$('#clearBtn').addEventListener('click', () => {
  sound.remove();
  call('bet:clear');
});
$('#rebetBtn').addEventListener('click', () => call('bet:rebet'));
$('#doubleBtn').addEventListener('click', () => call('bet:double'));

// ------------------------------------------------------------------ top bar
$('#inviteBtn').addEventListener('click', async () => {
  const link = `${location.origin}/?table=${app.code}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: 'Pull up a chair', text: `Join me in The Back Room (room ${app.code})`, url: link });
      return;
    }
    await navigator.clipboard.writeText(link);
    toast('Invite link copied — send it to your friends.', 'good');
  } catch {
    prompt('Copy this invite link:', link);
  }
});

function renderSoundBtn() {
  $('#soundBtn').innerHTML = sound.muted
    ? '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M4 9v6h4l5 5V4L8 9zm12.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4z"/></svg>'
    : '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M4 9v6h4l5 5V4L8 9zm12.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>';
}
$('#soundBtn').addEventListener('click', () => {
  sound.setMuted(!sound.muted);
  renderSoundBtn();
  if (!sound.muted) sound.chip();
});
renderSoundBtn();

$('#rulesBtn').addEventListener('click', () => $('#rulesDialog').showModal());

$('#leaveBtn').addEventListener('click', async () => {
  const me = meP();
  const riding =
    (me?.onTable && app.state.phase !== 'betting') ||
    (me?.onBac && app.state.baccarat.phase !== 'betting') ||
    (me?.onBj && app.state.blackjack.phase !== 'betting');
  const warn = riding ? ' Chips riding on a spin, a coup or a hand will be lost.' : '';
  if (!confirm(`Leave the room? Your chips stay with the room only while you're in it.${warn}`)) return;
  await call('room:leave');
  backToLanding('');
});

// Side panel (drawer on small screens)
$('#panelBtn').addEventListener('click', () => togglePanel());
$('#scrim').addEventListener('click', () => togglePanel(false));
function togglePanel(force) {
  const open = el.layout.classList.toggle('panel-open', force);
  if (open) {
    el.panelBadge.classList.add('hidden');
    if (app.tab === 'chat') clearUnread();
  }
}
function bumpPanelBadge() {
  if (el.layout.classList.contains('panel-open') || getComputedStyle($('#panelBtn')).display === 'none') return;
  el.panelBadge.textContent = '•';
  el.panelBadge.classList.remove('hidden');
}

$$('.tab').forEach((t) =>
  t.addEventListener('click', () => {
    app.tab = t.dataset.tab;
    $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
    $$('.tab-body').forEach((b) => b.classList.toggle('active', b.dataset.body === app.tab));
    if (app.tab === 'chat') {
      clearUnread();
      el.chat.scrollTop = el.chat.scrollHeight;
      if (!matchMedia('(pointer: coarse)').matches) $('#chatInput').focus();
    }
  }),
);

// ------------------------------------------------------------------ chat
const REACTS = ['🔥', '😭', '💸', '🙏', '🍀', 'GG', 'Let it ride!', 'Rigged 😤'];
$('#quickReacts').innerHTML = REACTS.map((r) => `<button type="button">${r}</button>`).join('');
$('#quickReacts').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) call('chat:send', { text: b.textContent });
});
$('#chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#chatInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  call('chat:send', { text });
});

function addChat(msg, live) {
  const li = document.createElement('li');
  li.className = 'chat-msg';
  const b = document.createElement('b');
  b.style.color = msg.color;
  b.textContent = msg.name;
  const span = document.createElement('span');
  span.textContent = msg.text;
  const time = document.createElement('time');
  time.textContent = timeOf(msg.at);
  li.append(b, span, time);
  const atBottom = el.chat.scrollHeight - el.chat.scrollTop - el.chat.clientHeight < 40;
  el.chat.appendChild(li);
  while (el.chat.childElementCount > 120) el.chat.firstElementChild.remove();
  if (atBottom || msg.playerId === app.me) el.chat.scrollTop = el.chat.scrollHeight;
  if (!live || msg.playerId === app.me) return;
  const panelVisible = getComputedStyle($('#panelBtn')).display === 'none' || el.layout.classList.contains('panel-open');
  if (app.tab !== 'chat' || !panelVisible) {
    app.unread += 1;
    el.chatBadge.textContent = app.unread;
    el.chatBadge.classList.remove('hidden');
    bumpPanelBadge();
    sound.ping();
  }
}

function clearUnread() {
  app.unread = 0;
  el.chatBadge.classList.add('hidden');
}

// ------------------------------------------------------------------ host: player dialog
const pd = $('#playerDialog');
$('#pdQuick').innerHTML = [1000, 5000, 10000, 25000]
  .map((v) => `<button type="button" class="btn btn-ghost" data-give="${v}">+${formatChips(v)}</button>`)
  .join('');

function openPlayerDialog(id) {
  app.dialogPlayer = id;
  fillPlayerDialog();
  $('#pdAmount').value = '';
  pd.showModal();
}

function fillPlayerDialog() {
  const p = app.players.get(app.dialogPlayer);
  if (!p || !isHost()) {
    if (pd.open) pd.close();
    app.dialogPlayer = null;
    return;
  }
  $('#pdDot').style.background = p.color;
  $('#pdName').textContent = p.id === app.me ? `${p.name} (you)` : p.name;
  $('#pdChips').textContent = formatChips(p.chips);
  $('#pdNet').textContent = `${p.stats.net >= 0 ? '+' : ''}${formatChips(p.stats.net)}`;
  const self = p.id === app.me;
  $('[data-act="host"]', pd).classList.toggle('hidden', self);
  $('[data-act="kick"]', pd).classList.toggle('hidden', self);
}

pd.addEventListener('close', () => (app.dialogPlayer = null));
pd.addEventListener('click', async (e) => {
  const give = e.target.closest('[data-give]');
  const act = e.target.closest('[data-act]')?.dataset.act;
  const id = app.dialogPlayer;
  if (!id) return;
  if (give) {
    const res = await call('host:grant', { playerId: id, amount: Number(give.dataset.give) });
    if (res.ok) sound.chip();
    return;
  }
  if (!act) return;
  const amount = Number($('#pdAmount').value);
  const needAmount = ['give', 'take', 'set'].includes(act);
  if (needAmount && (!Number.isInteger(amount) || amount < (act === 'set' ? 0 : 1) || $('#pdAmount').value === '')) {
    toast('Enter a whole number first.', 'err');
    $('#pdAmount').focus();
    return;
  }
  const p = app.players.get(id);
  if (act === 'give') await call('host:grant', { playerId: id, amount });
  if (act === 'take') await call('host:grant', { playerId: id, amount: -amount });
  if (act === 'set') await call('host:set', { playerId: id, amount });
  if (act === 'host' && confirm(`Hand the host role to ${p.name}? You'll lose bank powers.`)) {
    await call('host:transfer', { playerId: id });
    pd.close();
  }
  if (act === 'kick' && confirm(`Remove ${p.name} from the table?`)) {
    await call('host:kick', { playerId: id });
    pd.close();
  }
  if (needAmount) $('#pdAmount').value = '';
});

// ------------------------------------------------------------------ host: settings
const sd = $('#settingsDialog');
const sf = $('#settingsForm');
$('#settingsBtn').addEventListener('click', () => {
  const s = app.state.settings;
  for (const name of ['betTime', 'cardBetTime']) {
    const v = String(s[name] ?? '');
    sf[name].value = v;
    if (!sf[name].value && v) {
      sf[name].insertAdjacentHTML('beforeend', `<option value="${v}">${v} seconds</option>`);
      sf[name].value = v;
    }
  }
  sf.startingChips.value = s.startingChips;
  sf.minBet.value = s.minBet;
  sf.maxBet.value = s.maxBet;
  sf.laPartage.checked = s.laPartage;
  sf.locked.checked = s.locked;
  $('#settingsError').textContent = '';
  sd.showModal();
});
sf.addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'save') return;
  e.preventDefault();
  const settings = {
    betTime: Number(sf.betTime.value),
    cardBetTime: Number(sf.cardBetTime.value),
    startingChips: Number(sf.startingChips.value),
    minBet: Number(sf.minBet.value),
    maxBet: Number(sf.maxBet.value),
    laPartage: sf.laPartage.checked,
    locked: sf.locked.checked,
  };
  const res = await new Promise((resolve) => app.socket.emit('host:settings', { settings }, resolve));
  if (res?.ok) {
    sd.close();
    toast('House rules updated.', 'good');
  } else {
    $('#settingsError').textContent = res?.error ?? 'Could not save.';
  }
});
$('#resetAllBtn').addEventListener('click', async () => {
  const s = app.state.settings;
  if (!confirm(`Reset EVERY player to ${formatChips(Number(sf.startingChips.value) || s.startingChips)} chips and clear stats?`)) return;
  // Save the starting-chip value first so the reset uses what's on screen.
  await call('host:settings', { settings: { startingChips: Number(sf.startingChips.value) } });
  const res = await call('host:reset');
  if (res.ok) {
    sd.close();
    toast('Fresh start — balances reset.', 'good');
  }
});

// ------------------------------------------------------------------ ask for chips
const ad = $('#askDialog');
$('#askQuick').innerHTML = [1000, 5000, 10000, 25000]
  .map((v) => `<button type="button" class="btn btn-ghost" data-ask="${v}">${formatChips(v)}</button>`)
  .join('');
$('#askChipsBtn').addEventListener('click', () => {
  $('#askAmount').value = '';
  ad.showModal();
});
ad.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-ask]');
  if (!b) return;
  const res = await call('chips:request', { amount: Number(b.dataset.ask) });
  if (res.ok) {
    ad.close();
    toast('Request sent to the host.', 'good');
  }
});
$('#askForm').addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'send') return;
  e.preventDefault();
  const amount = Number($('#askAmount').value);
  if (!Number.isInteger(amount) || amount < 1) return toast('Enter a whole number.', 'err');
  const res = await call('chips:request', { amount });
  if (res.ok) {
    ad.close();
    toast('Request sent to the host.', 'good');
  }
});

function closeDialogs() {
  $$('dialog[open]').forEach((d) => d.close());
}

// ------------------------------------------------------------------ toasts
function toast(text, kind = '', { html = false, action = null, ms = 3800 } = {}) {
  const box = $('#toasts');
  const node = document.createElement('div');
  node.className = `toast ${kind}`;
  const span = document.createElement('span');
  if (html) span.innerHTML = text;
  else span.textContent = text;
  node.appendChild(span);
  if (action) {
    const b = document.createElement('button');
    b.className = 'btn btn-gold';
    b.textContent = action.label;
    b.addEventListener('click', () => {
      action.fn();
      node.remove();
    });
    node.appendChild(b);
  }
  box.appendChild(node);
  while (box.childElementCount > 4) box.firstElementChild.remove();
  setTimeout(() => {
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 300);
  }, action ? ms * 2 : ms);
}

// ------------------------------------------------------------------ keyboard
document.addEventListener('keydown', (e) => {
  if (!app.code || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest('input, textarea, select, dialog[open]') || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (/^[1-8]$/.test(k)) selectChip(DENOMS[Number(k) - 1].value);
  if (app.view === 'floor') return;
  if (app.view === 'blackjack' && bjView?.key(k)) return;
  if (app.view === 'slots') {
    if (slotsView?.key(k, e)) return;
    return;
  }
  const ids = {
    roulette: ['#undoBtn', '#rebetBtn', '#doubleBtn'],
    baccarat: ['#bacUndo', '#bacRebet', '#bacDouble'],
    blackjack: ['#bjUndo', '#bjRebet', '#bjX2'],
  }[app.view];
  if (!ids) return;
  if (k === 'z') $(ids[0]).click();
  else if (k === 'r') $(ids[1]).click();
  else if (k === 'd') $(ids[2]).click();
  else if (k === 'enter' && app.view !== 'roulette' && !e.target.closest?.('button')) {
    const skip = $(app.view === 'baccarat' ? '#bacSkip' : '#bjSkip');
    if (!skip.disabled) {
      e.preventDefault();
      skip.click();
    }
  }
});

// ------------------------------------------------------------------ the casino floor and the tables
const floorStage = $('#floorStage');
const bacStage = $('#bacStage');
const bjStage = $('#bjStage');
const slStage = $('#slStage');
let floor = null;
let bacView = null;
let bjView = null;
let slotsView = null;

function ensureFloor() {
  floor ??= new Floor({
    stage: floorStage,
    onChoose: chooseTable,
    me: () => app.me,
    state: () => app.state,
    clockOffset: () => app.clockOffset,
    panelInset,
  });
  return floor;
}

function ensureBaccarat() {
  bacView ??= new BaccaratView({
    stage: bacStage,
    call,
    toast,
    sound,
    me: () => app.me,
    players: () => app.players,
    state: () => app.state,
    clockOffset: () => app.clockOffset,
    panelInset,
    affordable,
    outOfChips,
  });
  return bacView;
}

function ensureBlackjack() {
  bjView ??= new BlackjackView({
    stage: bjStage,
    call,
    toast,
    sound,
    me: () => app.me,
    players: () => app.players,
    state: () => app.state,
    clockOffset: () => app.clockOffset,
    panelInset,
    affordable,
    outOfChips,
  });
  return bjView;
}

function ensureSlots() {
  slotsView ??= new SlotsView({
    stage: slStage,
    call,
    toast,
    sound,
    me: () => app.me,
    players: () => app.players,
    state: () => app.state,
    clockOffset: () => app.clockOffset,
    panelInset,
    outOfChips,
    refreshMoney: () => {
      if (!app.state) return;
      renderMoney(app.state);
      renderPlayers();
    },
  });
  return slotsView;
}

/** Show the floor or a table. `from` = the table you're leaving, so the floor camera pulls back from it. */
function setView(view, { from = null } = {}) {
  const before = document.body.dataset.view;
  app.view = view;
  document.body.dataset.view = view;
  if (view === 'floor') {
    ensureFloor();
    if (app.state) floor.update(app.state);
    floor.show(from);
  } else {
    floor?.hide();
  }
  if (view === 'baccarat') ensureBaccarat().show();
  else bacView?.hide();
  if (view === 'blackjack') ensureBlackjack().show();
  else bjView?.hide();
  if (view === 'slots') ensureSlots().show();
  else slotsView?.hide();
  if (view === 'roulette') {
    requestAnimationFrame(() => {
      table.resize();
      fitStage();
    });
  }
  const el2 = { floor: floorStage, roulette: stage, baccarat: bacStage, blackjack: bjStage, slots: slStage }[view];
  if (before && before !== view && view !== 'floor') {
    el2.classList.remove('enter');
    void el2.offsetWidth;
    el2.classList.add('enter');
  }
  if (app.code) document.title = `${view === 'floor' ? 'Room' : TABLES[view].name} ${app.code} · The Back Room`;
}

/** Sit down at a table: the camera flies in to it, then you're in your seat. */
async function chooseTable(id) {
  const t = TABLES[id];
  if (!t || app.choosing || app.view !== 'floor') return;
  if (t.soon) return toast(`${t.name}: ${t.soon.toLowerCase()}.`);
  app.choosing = true;
  try {
    if (meP()?.at !== id) {
      const res = await call('table:sit', { table: id });
      if (!res.ok) return;
    }
    sound.chip(true);
    await floor.flyIn(id);
    setView(id);
  } finally {
    app.choosing = false;
  }
}

/** Get up from the table and go back out to the floor. */
async function backToFloor() {
  const from = app.view;
  if (from === 'floor' || app.choosing) return;
  const me = meP();
  const s = app.state;
  const [stake, phase] = {
    roulette: [me.onTable, s.phase],
    baccarat: [me.onBac, s.baccarat.phase],
    blackjack: [me.onBj, s.blackjack.phase],
    slots: [0, 'betting'],
  }[from];
  const freeLeft = from === 'slots' ? (me.freeSpins ?? 0) : 0;
  const open = stake && phase === 'betting';
  const riding = stake && phase !== 'betting';
  app.choosing = true;
  try {
    const res = await call('table:sit', { table: null });
    if (!res.ok) return;
    setView('floor', { from });
    if (freeLeft) toast(`Your ${freeLeft} free ${freeLeft === 1 ? 'spin was' : 'spins were'} played out for you — anything they won is in your chips.`, 'good');
    if (open) toast('Your bets came back to you.', 'good');
    else if (riding && from === 'blackjack') toast('Your hand stands and stays in play — anything it wins goes to your chips.');
    else if (riding) toast('Your bets stay in play — anything they win goes to your chips.');
  } finally {
    app.choosing = false;
  }
}
$('#floorBtn').addEventListener('click', backToFloor);

// ?debug exposes the app to the console (and to automated checks).
if (new URLSearchParams(location.search).has('debug')) {
  window.__casino = { app, table, call, get floor() { return floor; }, get bac() { return bacView; }, get bj() { return bjView; }, get slots() { return slotsView; } };
}

initLanding();
