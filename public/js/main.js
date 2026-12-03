import { BETS, WHEEL_ORDER, colorOf, formatChips, shortChips } from './bets.js';
import { DENOMS, chipSVG } from './chips.js';
import { Wheel, LAND_FRAC } from './wheel.js';
import { Board } from './board.js';
import { sound } from './sound.js';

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
  chip: Number(localStorage.getItem('roulette:chip')) || 5,
  lastSpinKey: null,
  shownResultRound: null,
  resultChipsKey: null,
  unread: 0,
  tab: 'players',
  dialogPlayer: null,
  lastTickSecond: null,
  revealedRound: null,
  currentSpin: null,
};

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
};

const DEFAULT_HINT = 'Tap a spot to bet · right-click or long-press to take chips back';

// ------------------------------------------------------------------ wheel & board
const wheel = new Wheel($('#wheel'), {
  onTick: (intensity) => sound.tick(intensity),
  onLand: (n) => ballLanded(n),
});
document.fonts?.ready.then(() => wheel.buildLayers());

const board = new Board($('#board'), {
  onPlace: placeBet,
  onRemove: removeSpot,
  onHover: showHover,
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
        if (res?.gone && app.code) backToLanding('You are no longer at that table.');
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
  else backToLanding(res?.error ?? 'That table has closed.');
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
app.socket.on('kicked', () => backToLanding('The host removed you from the table.'));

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
    $('#createBtn').textContent = 'Open a new table instead';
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
  else el.landingError.textContent = res?.error ?? 'Could not open a table.';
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
    el.landingError.textContent = 'Table codes are 5 characters.';
    el.codeInput.focus();
    return;
  }
  const token = tokens.get(code);
  const name = token ? el.nameInput.value.trim() : landingName();
  if (!token && !name) return;
  const res = await new Promise((resolve) => app.socket.emit('room:join', { code, name, token }, resolve));
  if (res?.ok) return enterRoom(res);
  if (token) tokens.drop(code);
  el.landingError.textContent = res?.error ?? 'Could not join that table.';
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
  document.title = `Table ${res.code} · The Back Room`;
  if (first) {
    app.state = null;
    app.lastSpinKey = null;
    app.shownResultRound = null;
    el.chat.innerHTML = '';
    for (const m of res.chat ?? []) addChat(m, false);
  }
  applyState(res.state);
  board.layout();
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
  document.title = 'The Back Room · Roulette';
  closeDialogs();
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
  if (!app.players.has(app.me)) return backToLanding('You are no longer at that table.');

  document.body.classList.toggle('is-host', isHost());
  $$('.host-only').forEach((n) => n.classList.toggle('hidden', !isHost()));

  // results = marker on the winning number, losing bets swept; payout = winners paid.
  const settled = (state.phase === 'results' || state.phase === 'payout') && state.lastRound;

  // Wheel sync for first load / late joiners
  if (state.phase === 'spinning' && state.spin) {
    startSpinAnimation(state.spin);
  } else if (!prev) {
    wheel.rest(state.history[0]?.number ?? 0, Boolean(settled));
  }
  if (settled && app.shownResultRound !== state.lastRound.round) {
    showResult(state.lastRound, false);
  }
  if (state.phase === 'betting') {
    // New round: clear the announcement and marker, and bring the chips back up.
    if (cam.shot !== 'board' || cam.busy) go('board');
    if (prev && prev.phase !== 'betting') {
      hideAnnouncement();
      board.setWinner(null);
      board.setMarker(null);
    }
  }
  stowChips(state.phase !== 'betting');

  // Chips on the felt
  if (settled) {
    const key = `${state.lastRound.round}:${state.phase}`;
    if (app.resultChipsKey !== key) {
      app.resultChipsKey = key;
      board.setChips(state.lastRound.bets, app.me, state.phase, app.players);
      if (state.phase === 'payout' && prev?.phase === 'results') payWinners(state.lastRound);
    }
  } else {
    app.resultChipsKey = null;
    board.setChips(state.bets, app.me, 'live', app.players);
  }
  board.setLocked(state.phase !== 'betting');

  // Chips other players just dropped
  if (prev && state.phase === 'betting') {
    const seen = new Set(prev.bets.map((b) => b.id));
    const fresh = state.bets.filter((b) => !seen.has(b.id) && b.playerId !== app.me);
    fresh.slice(-6).forEach((b) => board.ping(b.key, app.players.get(b.playerId)?.color));
    if (fresh.length) sound.chip(true);
  }

  renderMoney(prev);
  renderTray();
  renderButtons();
  renderPlayers();
  renderRequests();
  renderHistory(prev);
  renderLog();
  updatePhase();
  if (app.dialogPlayer) fillPlayerDialog();
}

function renderMoney(prev) {
  const me = meP();
  const before = prev?.players.find((p) => p.id === app.me);
  setMoney(el.balance, me.chips, before?.chips);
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

function renderTray() {
  const chips = meP().chips;
  if (!el.chipTray.childElementCount) {
    el.chipTray.innerHTML = DENOMS.map(
      (d, i) => `<button class="tray-chip" role="radio" style="--i:${i}" data-value="${d.value}" title="${formatChips(d.value)} (${i + 1})">${chipSVG(d.value, 54)}</button>`,
    ).join('');
    el.chipTray.addEventListener('click', (e) => {
      const btn = e.target.closest('.tray-chip');
      if (btn) selectChip(Number(btn.dataset.value));
    });
  }
  for (const btn of el.chipTray.children) {
    const v = Number(btn.dataset.value);
    btn.classList.toggle('selected', v === app.chip);
    btn.setAttribute('aria-checked', v === app.chip);
    btn.classList.toggle('cant', v > chips);
  }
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
      const net = p.stats.net;
      const netHtml = p.stats.spins ? `<span class="${net >= 0 ? 'up' : 'downv'}">${net >= 0 ? '+' : ''}${shortChips(net)}</span>` : '<span>new</span>';
      return `<li class="player ${isMe ? 'me' : ''} ${p.online ? 'online' : 'offline'} ${host ? 'clickable' : ''}" data-id="${p.id}" ${host ? 'tabindex="0" title="Manage chips"' : ''}>
        <div class="avatar" style="background:${p.color}">${esc(p.name[0].toUpperCase())}</div>
        <div>
          <div class="pname">
            <span>${esc(p.name)}</span>
            ${p.id === app.state.hostId ? '<i class="crown" title="Host">♛</i>' : ''}
            ${isMe ? '<i class="tag you">YOU</i>' : ''}
          </div>
          <div class="psub">${netHtml}${p.onTable ? `<span>betting ${shortChips(p.onTable)}</span>` : ''}</div>
        </div>
        <div class="pchips">${formatChips(p.chips)}<small>chips</small></div>
      </li>`;
    })
    .join('');
}

el.players.addEventListener('click', (e) => {
  const row = e.target.closest('.player');
  if (row && isHost()) openPlayerDialog(row.dataset.id);
});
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
    sound.tick(0.6);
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
setInterval(updatePhase, 200);

// ------------------------------------------------------------------ camera
// The table is a single surface; the camera is a 3D transform on it. On
// larger screens the betting shot frames the layout at a tilt, like standing
// at the rail. When betting closes the camera swings round to the wheel end of
// the table and drops in close; once the result is in, it pulls back to the felt.
// On phones the betting view stays a flat, scrollable table and only the
// wheel shot is staged.
const PERSPECTIVE = 1500; // px
const BOARD_TILT = 20; // deg
const WHEEL_TILT = 44;
const CAM_IN_MS = 1500;
const CAM_OUT_MS = 1300;
const CAM_EASE = 'cubic-bezier(.65,0,.35,1)';
const CAM_DELAY_MS = 650; // "no more bets" lands before the camera moves
const IDENTITY = `translate(0px, 0px) perspective(${PERSPECTIVE}px) rotateX(0deg) rotateZ(0deg) scale(1) translate(0px, 0px)`;

const cam = {
  stage: $('#stage'),
  rail: $('#table'),
  hud: $('#hud'),
  controls: $('.controls'),
  wrap: $('.wheel-wrap'),
  boardZone: $('.board-zone'),
  fit: null, // true: framed table (no scrolling); false: scrolling table
  shot: 'board',
  busy: false, // anywhere from leaving the board until the camera is settled back on it
  after: null, // runs once the camera is back on the felt
  timer: null,
  reduced: matchMedia('(prefers-reduced-motion: reduce)'),
};

/** Layout box of `node` relative to `ancestor` (ignores CSS transforms). */
function boxIn(node, ancestor) {
  let x = 0;
  let y = 0;
  for (let n = node; n && n !== ancestor; n = n.offsetParent) {
    x += n.offsetLeft;
    y += n.offsetTop;
  }
  return { x, y, w: node.offsetWidth, h: node.offsetHeight };
}

/** Where a point on the table ends up on screen for camera `c` (same maths as the CSS transform). */
function project(c, x, y) {
  const vx = c.s * (x - c.px);
  const vy = c.s * (y - c.py);
  const rz = (c.r * Math.PI) / 180;
  const ax = (c.a * Math.PI) / 180;
  const rx = vx * Math.cos(rz) - vy * Math.sin(rz);
  const ry = vx * Math.sin(rz) + vy * Math.cos(rz);
  const w = 1 - (ry * Math.sin(ax)) / PERSPECTIVE;
  return w > 0.05 ? { x: c.x + rx / w, y: c.y + (ry * Math.cos(ax)) / w } : null;
}

/** Camera that fits `rect` (table coords) inside `region` (stage coords) at tilt `a` and turn `r`. */
function frameShot(rect, region, a, r, round, alignBottom = false) {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const pts = round
    ? Array.from({ length: 48 }, (_, i) => {
        const t = (i / 48) * Math.PI * 2;
        return [cx + (Math.cos(t) * rect.w) / 2, cy + (Math.sin(t) * rect.h) / 2];
      })
    : [[rect.x, rect.y], [rect.x + rect.w, rect.y], [rect.x, rect.y + rect.h], [rect.x + rect.w, rect.y + rect.h]];
  const c = { px: cx, py: cy, a, r, s: 1, x: 0, y: 0 };
  const bounds = () => {
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const [x, y] of pts) {
      const p = project(c, x, y);
      if (!p) return null;
      b.x0 = Math.min(b.x0, p.x);
      b.x1 = Math.max(b.x1, p.x);
      b.y0 = Math.min(b.y0, p.y);
      b.y1 = Math.max(b.y1, p.y);
    }
    return b;
  };
  let lo = 0.05;
  let hi = 8;
  for (let i = 0; i < 30; i++) {
    c.s = (lo + hi) / 2;
    const b = bounds();
    if (b && b.x1 - b.x0 <= region.w && b.y1 - b.y0 <= region.h) lo = c.s;
    else hi = c.s;
  }
  c.s = lo;
  const b = bounds();
  c.x = region.x + region.w / 2 - (b.x0 + b.x1) / 2;
  c.y = alignBottom ? region.y + region.h - b.y1 : region.y + region.h / 2 - (b.y0 + b.y1) / 2;
  return c;
}

/** The part of the stage a shot may fill: below the HUD, above the chip dock. */
function shotRegion(shot) {
  const st = cam.stage;
  const top0 = st.getBoundingClientRect().top + st.clientTop;
  const W = st.clientWidth;
  const H = st.clientHeight;
  const hudBottom = cam.hud.getBoundingClientRect().bottom - top0;
  if (shot === 'wheel') {
    // The dock is away during the spin, so the wheel gets the full height; the call sits over its far rim.
    const y = Math.max(8, hudBottom - (cam.fit ? 30 : 4));
    return { x: 14, y, w: W - 28, h: Math.max(80, H - (cam.fit ? 26 : 14) - y) };
  }
  const dockTop = Math.min(H, cam.controls.getBoundingClientRect().top - top0);
  const y = hudBottom + 2;
  return { x: 24, y, w: W - 48, h: Math.max(80, dockTop - 12 - y) };
}

/** Point the camera at `shot`, optionally moving there over `ms`. Returns the zoom factor. */
function aim(shot, ms = 0) {
  const { rail, stage } = cam;
  let transform = IDENTITY;
  let scale = 1;
  if (shot === 'wheel' || cam.fit) {
    const onWheel = shot === 'wheel';
    const box = boxIn(onWheel ? cam.wrap : cam.boardZone, rail);
    if (onWheel) {
      // leave room for the bowl's wooden side
      const pad = box.w * 0.04;
      Object.assign(box, { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 });
    }
    const c = frameShot(
      box,
      shotRegion(shot),
      onWheel ? WHEEL_TILT : BOARD_TILT,
      // On the framed table the wheel sits at the left end: swing round so the layout is behind it.
      onWheel && cam.fit ? -90 : 0,
      onWheel,
      // Phones: the layout runs on behind the wheel, so sit the wheel low and show the felt above it.
      onWheel && !cam.fit,
    );
    const ox = rail.offsetLeft - stage.scrollLeft;
    const oy = rail.offsetTop - stage.scrollTop;
    transform =
      `translate(${(c.x - ox).toFixed(1)}px, ${(c.y - oy).toFixed(1)}px) perspective(${PERSPECTIVE}px) ` +
      `rotateX(${c.a}deg) rotateZ(${c.r}deg) scale(${c.s.toFixed(4)}) translate(${(-c.px).toFixed(1)}px, ${(-c.py).toFixed(1)}px)`;
    scale = c.s;
  }
  if (ms) {
    void rail.offsetWidth; // commit the starting transform before transitioning
    rail.style.transition = `transform ${ms}ms ${CAM_EASE}`;
  } else {
    rail.style.transition = 'none';
  }
  rail.style.transform = transform;
  return scale;
}

function lockTableScroll(on) {
  const a = cam.stage;
  if (on === a.classList.contains('zoom-lock')) return;
  if (on) {
    // Keep the width identical when the scrollbar disappears.
    const bar = a.offsetWidth - a.clientWidth;
    const pad = parseFloat(getComputedStyle(a).paddingRight) || 0;
    a.classList.add('zoom-lock');
    if (bar > 0) a.style.paddingRight = `${pad + bar}px`;
  } else {
    a.classList.remove('zoom-lock');
    a.style.paddingRight = '';
  }
}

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
  const visible = cam.stage.offsetParent !== null;
  const ms = visible && !cam.reduced.matches && from !== shot ? (shot === 'wheel' ? CAM_IN_MS : CAM_OUT_MS) : 0;
  if (shot === 'wheel' && !cam.fit) lockTableScroll(true);
  const scale = aim(shot, ms);
  // Keep the wheel crisp at whatever size it is about to be drawn.
  if (shot === 'wheel') wheel.setRenderScale(scale * 1.3);
  cam.busy = true;
  const done = () => {
    if (cam.shot !== shot) return;
    if (shot === 'board') {
      lockTableScroll(false);
      wheel.setRenderScale(cam.fit ? scale : 1);
      cam.busy = false;
    }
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
  lockTableScroll(false);
  aim('board');
  wheel.setRenderScale(1);
}

/** Pick framed vs scrolling table for the space available, and re-aim. */
function fitStage() {
  const st = cam.stage;
  const W = st.clientWidth;
  const H = st.clientHeight;
  if (!W || !H) return;
  const fit = W >= 700 && H >= 440;
  st.classList.toggle('narrow', W < 1040); // not enough width to centre the result call between the side panels
  if (fit !== cam.fit) {
    cam.fit = fit;
    st.classList.toggle('fit', fit);
    if (fit) {
      lockTableScroll(false);
      st.scrollTop = 0;
    } else if (cam.shot === 'wheel') {
      lockTableScroll(true);
    }
  }
  const scale = aim(cam.shot);
  wheel.setRenderScale(cam.shot === 'wheel' ? scale * 1.3 : cam.fit ? scale : 1);
}
const stageObserver = new ResizeObserver(() => fitStage());
stageObserver.observe(cam.stage);
stageObserver.observe(cam.boardZone);

// ------------------------------------------------------------------ spin & results
function startSpinAnimation(spin) {
  const key = `${spin.round}:${spin.startedAt}`;
  if (key === app.lastSpinKey) return;
  app.lastSpinKey = key;
  hideAnnouncement();
  stowChips(true);
  board.setWinner(null);
  board.setMarker(null);
  wheel.spin(spin, app.clockOffset);
  const elapsed = Date.now() + app.clockOffset - spin.startedAt;
  const toLand = spin.duration * LAND_FRAC - elapsed;
  app.currentSpin = { round: spin.round, result: spin.result, live: toLand > 0 };
  if (elapsed < 1500) {
    sound.bell();
    sound.roll(toLand / 1000);
    callNoMoreBets();
  }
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
  wheel.rest(round.number);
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
  if (withSound) sound.bell();
}

/** Back on the felt: marker on the number, and what it meant for you. */
function announceDetails(round, live) {
  if (app.state?.phase === 'betting') return;
  revealNumber(round.round, round.number, false);
  board.setWinner(round.number);
  board.setMarker(round.number, live || app.state?.phase === 'results');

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
  if (live && mine && mine.net < 0) setTimeout(() => sound.lose(), 1300);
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
  for (const [key, amt] of byKey) board.floatText(key, `+${shortChips(amt)}`, big ? 'big' : '');
  sound.chip();
  if (mine.net > 0) {
    sound.win(big);
    celebrate(big);
  }
}

function hideAnnouncement() {
  el.announce.classList.remove('show', 'full');
}

/** The chip tray sinks away when betting closes and rises back for the next round. */
function stowChips(on) {
  const c = cam.controls;
  if (c.classList.contains('stowed') === on) return;
  c.classList.toggle('stowed', on);
  clearTimeout(stowChips.t);
  c.classList.toggle('rising', !on);
  if (!on) {
    sound.chip(true);
    stowChips.t = setTimeout(() => c.classList.remove('rising'), 1500);
  }
}

function celebrate(big) {
  const layer = $('#celebrate');
  layer.innerHTML = '';
  const count = big ? 26 : 12;
  for (let i = 0; i < count; i++) {
    const d = DENOMS[Math.floor(Math.random() * Math.min(DENOMS.length, big ? 8 : 5))];
    const node = document.createElement('div');
    node.className = 'flying-chip';
    node.innerHTML = chipSVG(d.value, 30 + Math.random() * 22);
    node.style.setProperty('--dx', `${(Math.random() - 0.5) * 120}vw`);
    node.style.setProperty('--dy', `${-30 - Math.random() * 60}vh`);
    node.style.setProperty('--rot', `${(Math.random() - 0.5) * 720}deg`);
    node.style.setProperty('--dur', `${1.2 + Math.random() * 1.2}s`);
    layer.appendChild(node);
  }
  clearTimeout(celebrate.t);
  celebrate.t = setTimeout(() => (layer.innerHTML = ''), 2800);
}

// ------------------------------------------------------------------ betting actions
function placeBet(key) {
  const s = app.state;
  if (!s || s.phase !== 'betting') return;
  const me = meP();
  let amount = app.chip;
  if (amount > me.chips) {
    // Fall back to the biggest chip we can afford.
    const fit = [...DENOMS].reverse().find((d) => d.value <= me.chips);
    if (!fit) {
      toast(isHost() ? "You're out of chips — give yourself some from the Players list." : "You're out of chips — ask the host for more.", 'err');
      return;
    }
    amount = fit.value;
  }
  sound.chip();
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
$('#rebetBtn').addEventListener('click', () => {
  sound.chip();
  call('bet:rebet');
});
$('#doubleBtn').addEventListener('click', () => {
  sound.chip();
  call('bet:double');
});

// ------------------------------------------------------------------ top bar
$('#inviteBtn').addEventListener('click', async () => {
  const link = `${location.origin}/?table=${app.code}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: 'Pull up a chair', text: `Join my roulette table (${app.code})`, url: link });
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
  const warn = me?.onTable && app.state.phase !== 'betting' ? ' Chips riding on this spin will be lost.' : '';
  if (!confirm(`Leave the table? Your chips stay with the table only while you're seated.${warn}`)) return;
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
$('#pdQuick').innerHTML = [100, 500, 1000, 5000]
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
  sf.betTime.value = String(s.betTime);
  if (!sf.betTime.value) {
    sf.betTime.insertAdjacentHTML('beforeend', `<option value="${s.betTime}">${s.betTime} seconds</option>`);
    sf.betTime.value = String(s.betTime);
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
    startingChips: Number(sf.startingChips.value),
    minBet: Number(sf.minBet.value),
    maxBet: Number(sf.maxBet.value),
    laPartage: sf.laPartage.checked,
    locked: sf.locked.checked,
  };
  const res = await new Promise((resolve) => app.socket.emit('host:settings', { settings }, resolve));
  if (res?.ok) {
    sd.close();
    toast('Table rules updated.', 'good');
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
$('#askQuick').innerHTML = [500, 1000, 2500, 5000]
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
  else if (k === 'z') $('#undoBtn').click();
  else if (k === 'r') $('#rebetBtn').click();
  else if (k === 'd') $('#doubleBtn').click();
});

initLanding();
