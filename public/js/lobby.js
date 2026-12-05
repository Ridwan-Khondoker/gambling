// Casino floor preview: the 3D room plus its name plates, seated friends and
// the "who's where" panel, with sample players standing in for a live room.
import { Lobby3D } from './lobby3d.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const COARSE = matchMedia('(pointer: coarse)').matches;

const PLAYERS = [
  { id: 'me', name: 'Rogue', color: '#e9c46a', chips: 1000, at: null },
  { id: 'lou', name: 'Lou', color: '#7fc8a9', chips: 1840, at: 'roulette', seat: 1 },
  { id: 'dev', name: 'Dev', color: '#e07a5f', chips: 620, at: 'roulette', seat: 3 },
  { id: 'mia', name: 'Mia', color: '#9d8df1', chips: 1325, at: 'blackjack', seat: 4 },
  { id: 'kai', name: 'Kai', color: '#5fb6e0', chips: 980, at: 'blackjack', seat: 1 },
  { id: 'sam', name: 'Sam', color: '#f2a65a', chips: 410, at: 'blackjack', seat: 5 },
  { id: 'ana', name: 'Ana', color: '#ef8fb1', chips: 2210, at: 'baccarat', seat: 2 },
];

const TABLES = {
  roulette: {
    name: 'Roulette',
    blurb: 'Call where the ball lands. A single number pays 35 to 1.',
    limits: 'Bets 1 – 5,000',
    seats: 5,
    enter: 'Your usual table. You sit down with Lou and Dev and the next round’s bets are open.',
  },
  blackjack: {
    name: 'Blackjack',
    blurb: 'Beat the dealer to 21 without going over. Blackjack pays 3 to 2.',
    limits: 'Bets 5 – 1,000',
    seats: 7,
    enter: 'You take the empty seat next to Mia. You join at the next deal: bet, then hit, stand, double or split.',
  },
  baccarat: {
    name: 'Baccarat',
    blurb: 'Back the Player, the Banker or a Tie. The hand closest to 9 wins.',
    limits: 'Bets 5 – 2,500',
    seats: 7,
    enter: 'You sit down across from Ana. Everyone bets on the same two hands, then the cards are turned.',
  },
  slots: {
    name: 'Slots',
    blurb: 'A bank of machines for when you want to play on your own.',
    soon: true,
  },
};

const here = (id) => PLAYERS.filter((p) => p.at === id);

// ------------------------------------------------------------------ plates and seat tags

const plates = $('#plates');
const plateEls = new Map();
const seatEls = [];
for (const [id, t] of Object.entries(TABLES)) {
  const people = here(id);
  const el = document.createElement('div');
  el.className = `plate${t.soon ? ' soon' : ''}`;
  el.dataset.id = id;
  const count = t.soon ? 'Coming soon' : people.length ? `${people.length} playing · ${t.seats - people.length} seats free` : 'Open · be the first';
  el.innerHTML = `<div class="plate-card">
    <div class="plate-head"><span class="plate-name">${esc(t.name)}</span><span class="plate-count">${esc(count)}</span></div>
    <div class="plate-body"><div class="plate-inner">
      <p>${esc(t.blurb)}</p>
      ${t.soon ? '' : `<div class="plate-row"><div class="faces">${people.map((p) => `<i style="--c:${p.color}" title="${esc(p.name)}">${esc(p.name[0])}</i>`).join('')}</div><span>${esc(t.limits)}</span></div>
      <button class="btn btn-gold btn-sm plate-go">Take a seat</button>`}
    </div></div></div>`;
  el.querySelector('.plate-go')?.addEventListener('click', (e) => {
    e.stopPropagation();
    choose(id);
  });
  el.addEventListener('pointerenter', () => !COARSE && !lobby.focus && lobby.setHover(id));
  el.addEventListener('click', () => {
    if (el.classList.contains('edge')) {
      lobby.panTo(id);
      return lobby.setHover(id);
    }
    return COARSE && lobby.hover !== id ? lobby.setHover(id) : choose(id);
  });
  plates.appendChild(el);
  plateEls.set(id, el);
  for (const p of people) {
    const s = document.createElement('div');
    s.className = 'seat-tag';
    s.style.setProperty('--c', p.color);
    s.innerHTML = `<b>${esc(p.name[0])}</b><span>${esc(p.name)}</span>`;
    plates.appendChild(s);
    seatEls.push({ el: s, table: id, seat: p.seat });
  }
}

function place(el, x, y, z) {
  const off = z > 1 || x < -200 || y < -200 || x > lobby.size.w + 200 || y > lobby.size.h + 200;
  el.style.visibility = off ? 'hidden' : '';
  el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
}

function onFrame(lb) {
  const { w, h } = lb.size;
  for (const [id, el] of plateEls) {
    const e = lb.entries.get(id);
    const s = lb.screenOf(id, e.plate);
    // on a narrow screen, tables off to the side show as a tab at the edge that slides the view over
    const side = lb.portrait && !TABLES[id].soon ? (s.x < 24 ? 'left' : s.x > w - 24 ? 'right' : '') : '';
    el.classList.toggle('edge', !!side);
    el.dataset.side = side;
    if (side) place(el, side === 'left' ? 8 : w - 8, h * 0.7, 0);
    else place(el, s.x, s.y, s.z);
  }
  for (const t of seatEls) {
    const e = lb.entries.get(t.table);
    const s = lb.screenOf(t.table, e.seats[t.seat]);
    place(t.el, s.x, s.y, s.z);
  }
}

function onHover(id) {
  document.body.classList.toggle('floor-hover', !!id);
  for (const [pid, el] of plateEls) {
    el.classList.toggle('open', pid === id);
    el.classList.toggle('dim', !!id && pid !== id);
  }
  for (const t of seatEls) t.el.classList.toggle('named', t.table === id);
}

// ------------------------------------------------------------------ choosing a table

const veil = $('#veil');
let toastTimer = 0;
function toast(text) {
  let el = $('.floor-toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'floor-toast';
    $('#floor').appendChild(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

async function choose(id) {
  const t = TABLES[id];
  if (t.soon) return toast('Slots are coming soon.');
  if (lobby.focus) return;
  lobby.setHover(id);
  document.body.classList.add('flying');
  await lobby.flyTo(id);
  $('#veilTitle').textContent = t.name;
  $('#veilText').textContent = t.enter;
  veil.hidden = false;
  requestAnimationFrame(() => veil.classList.add('show'));
}

$('#veilBack').addEventListener('click', async () => {
  veil.classList.remove('show');
  setTimeout(() => (veil.hidden = true), 250);
  await lobby.flyTo(null);
  document.body.classList.remove('flying');
  lobby.setHover(null);
});

// ------------------------------------------------------------------ panel

function renderPlayers() {
  const where = (p) => (p.at ? `At ${TABLES[p.at].name.toLowerCase()}` : 'On the floor');
  $('#players').innerHTML = PLAYERS.map(
    (p) => `<li class="player online ${p.id === 'me' ? 'me' : ''}" data-at="${p.at ?? ''}">
      <div class="avatar" style="background:${p.color}">${esc(p.name[0])}</div>
      <div><div class="pname"><span>${esc(p.name)}</span>${p.id === 'me' ? '<i class="tag you">YOU</i>' : ''}</div><div class="psub"><span class="where">${esc(where(p))}</span></div></div>
      <div class="pchips">${p.chips.toLocaleString('en-US')}<small>chips</small></div>
    </li>`,
  ).join('');
  for (const li of document.querySelectorAll('#players .player[data-at]:not([data-at=""])')) {
    li.addEventListener('pointerenter', () => !lobby.focus && lobby.setHover(li.dataset.at));
    li.addEventListener('pointerleave', () => !lobby.focus && lobby.setHover(null));
  }
}

const CHAT = [
  ['Lou', 'roulette is running hot tonight'],
  ['Mia', 'blackjack table needs one more, who’s in'],
  ['Ana', 'banker three times in a row…'],
  ['Kai', 'Sam just split eights again'],
];
$('#chat').innerHTML = CHAT.map(([n, t]) => {
  const p = PLAYERS.find((x) => x.name === n);
  return `<li><b style="color:${p.color}">${esc(n)}</b> ${esc(t)}</li>`;
}).join('');

for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t === tab);
    for (const b of document.querySelectorAll('.tab-body')) b.classList.toggle('active', b.dataset.body === tab.dataset.tab);
  });
}
$('#panelBtn').addEventListener('click', () => $('#layout').classList.toggle('panel-open'));
$('#scrim').addEventListener('click', () => $('#layout').classList.remove('panel-open'));

const friends = PLAYERS.length - 1;
$('#floorSub').textContent = `3 tables open · ${friends} friends here`;
$('#floorHint').textContent = COARSE ? 'Tap a table to see who’s there · tap again to sit' : 'Point at a table to see who’s there · click to sit down · drag to look around';

// ------------------------------------------------------------------ the room

const panelInset = () => (getComputedStyle($('#panelBtn')).display === 'none' ? $('#sidePanel').offsetWidth : 0);
const lobby = new Lobby3D($('#floor'), {
  onHover,
  onSelect: choose,
  onFrame,
  safeArea: () => ({ left: 0, right: panelInset(), top: 14, bottom: 58 }),
});
renderPlayers();
window.__lobby = lobby;
