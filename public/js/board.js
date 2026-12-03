import { BETS, colorOf, numAt, shortChips } from './bets.js';
import { chipMarkup } from './chips.js';

const M = 8; // outer margin

/**
 * Table geometry is computed in a "horizontal" frame:
 *   x runs along the table (0 -> 36), y runs across (top row 3,6,9... -> outside bets).
 * In vertical mode the whole drawing is rotated 90° and text is counter-rotated.
 */
function geometry(vertical) {
  return vertical
    ? { L: 50, S: 72, DZ: 50, OUT: 50 }
    : { L: 62, S: 74, DZ: 52, OUT: 54 };
}

export class Board {
  constructor(el, { onPlace, onRemove, onHover } = {}) {
    this.el = el;
    this.onPlace = onPlace ?? (() => {});
    this.onRemove = onRemove ?? (() => {});
    this.onHover = onHover ?? (() => {});
    this.vertical = null;
    this.anchors = new Map();
    this.cellEls = new Map();
    this.locked = false;
    this.lastChips = { list: [], me: null, mode: 'live' };

    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(el);
    this.layout();
  }

  layout() {
    const w = this.el.clientWidth || window.innerWidth;
    const vertical = w < 560;
    if (vertical === this.vertical) return;
    this.vertical = vertical;
    this.render();
    this.setChips(this.lastChips.list, this.lastChips.me, this.lastChips.mode);
    if (this.lastWinner !== undefined) this.setWinner(this.lastWinner);
    if (this.lastMarker !== undefined) this.setMarker(this.lastMarker, false);
  }

  // Map a point in the horizontal frame to the rendered frame (for upright text).
  up(cx, cy) {
    return this.vertical ? `transform="rotate(-90 ${cx.toFixed(1)} ${cy.toFixed(1)})"` : '';
  }

  render() {
    const g = geometry(this.vertical);
    this.g = g;
    const { L, S, DZ, OUT } = g;
    const W = 14 * L + 2 * M;
    const H = 3 * S + DZ + OUT + 2 * M;
    const viewBox = this.vertical ? `0 0 ${H} ${W}` : `0 0 ${W} ${H}`;
    const outer = this.vertical ? `translate(${H} 0) rotate(90)` : '';
    const x0 = M + L; // first number column
    const parts = [];
    const hot = [];
    this.anchors.clear();

    const anchor = (key, x, y) => this.anchors.set(key, { x, y });
    const hs = (key, x, y, w, h, extra = '') => {
      hot.push(`<rect class="hs ${extra}" data-key="${key}" x="${(x - w / 2).toFixed(2)}" y="${(y - h / 2).toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="${Math.min(w, h) / 3}"/>`);
      anchor(key, x, y);
    };

    // ---- Zero
    const zTop = M;
    const zBot = M + 3 * S;
    parts.push(`<path class="cell n-green" data-n="0" d="M${x0} ${zTop} L${M + L * 0.42} ${zTop} Q${M} ${zTop} ${M} ${zTop + S * 0.5} L${M} ${zBot - S * 0.5} Q${M} ${zBot} ${M + L * 0.42} ${zBot} L${x0} ${zBot} Z"/>`);
    const zcx = M + L * 0.55;
    const zcy = M + 1.5 * S;
    parts.push(`<text class="num" x="${zcx}" y="${zcy}" ${this.up(zcx, zcy)}>0</text>`);
    hot.push(`<rect class="hs" data-key="straight:0" x="${M}" y="${M}" width="${L * 0.86}" height="${3 * S}"/>`);
    anchor('straight:0', zcx, zcy);

    // ---- Numbers
    for (let c = 0; c < 12; c++) {
      for (let r = 0; r < 3; r++) {
        const n = numAt(c, r);
        const x = x0 + c * L;
        const y = M + r * S;
        const cx = x + L / 2;
        const cy = y + S / 2;
        parts.push(`<rect class="cell n-${colorOf(n)}" data-n="${n}" x="${x}" y="${y}" width="${L}" height="${S}"/>`);
        const rx = Math.min(L, S) * 0.36;
        parts.push(`<ellipse class="num-bg n-${colorOf(n)}" data-n="${n}" cx="${cx}" cy="${cy}" rx="${rx}" ry="${rx}"/>`);
        parts.push(`<text class="num" x="${cx}" y="${cy}" ${this.up(cx, cy)}>${n}</text>`);
        hot.push(`<rect class="hs" data-key="straight:${n}" x="${x}" y="${y}" width="${L}" height="${S}"/>`);
        anchor(`straight:${n}`, cx, cy);
      }
    }

    // ---- Column bets (2 to 1)
    for (let r = 0; r < 3; r++) {
      const col = 3 - r;
      const x = x0 + 12 * L;
      const y = M + r * S;
      const cx = x + L / 2;
      const cy = y + S / 2;
      parts.push(`<rect class="cell outside" data-out="column:${col}" x="${x}" y="${y}" width="${L}" height="${S}"/>`);
      parts.push(`<text class="lbl small" x="${cx}" y="${cy}" ${this.up(cx, cy)}>2 to 1</text>`);
      hot.push(`<rect class="hs" data-key="column:${col}" x="${x}" y="${y}" width="${L}" height="${S}"/>`);
      anchor(`column:${col}`, cx, cy);
    }

    // ---- Dozens
    const dzY = M + 3 * S;
    ['1st 12', '2nd 12', '3rd 12'].forEach((label, i) => {
      const x = x0 + i * 4 * L;
      const cx = x + 2 * L;
      const cy = dzY + DZ / 2;
      parts.push(`<rect class="cell outside" data-out="dozen:${i + 1}" x="${x}" y="${dzY}" width="${4 * L}" height="${DZ}"/>`);
      parts.push(`<text class="lbl" x="${cx}" y="${cy}">${label}</text>`);
      hot.push(`<rect class="hs" data-key="dozen:${i + 1}" x="${x}" y="${dzY}" width="${4 * L}" height="${DZ}"/>`);
      anchor(`dozen:${i + 1}`, cx - L * 0.9, cy);
    });

    // ---- Even-money bets
    const outY = dzY + DZ;
    const outside = [
      ['low', '1 – 18'],
      ['even', 'EVEN'],
      ['red', null],
      ['black', null],
      ['odd', 'ODD'],
      ['high', '19 – 36'],
    ];
    outside.forEach(([key, label], i) => {
      const x = x0 + i * 2 * L;
      const cx = x + L;
      const cy = outY + OUT / 2;
      parts.push(`<rect class="cell outside" data-out="${key}" x="${x}" y="${outY}" width="${2 * L}" height="${OUT}"/>`);
      if (label) {
        parts.push(`<text class="lbl" x="${cx}" y="${cy}">${label}</text>`);
      } else {
        const dw = L * 0.62;
        const dh = OUT * 0.3;
        parts.push(`<path class="diamond d-${key}" d="M${cx - dw} ${cy} L${cx} ${cy - dh} L${cx + dw} ${cy} L${cx} ${cy + dh} Z"/>`);
      }
      hot.push(`<rect class="hs" data-key="${key}" x="${x}" y="${outY}" width="${2 * L}" height="${OUT}"/>`);
      anchor(key, cx - L * 0.55, cy);
    });

    // ---- Inside combination hotspots (drawn last so they win over straights)
    const eW = L * 0.3;
    const eH = S * 0.3;
    for (let c = 0; c < 12; c++) {
      for (let r = 0; r < 3; r++) {
        const n = numAt(c, r);
        if (c < 11) hs(`split:${n}-${numAt(c + 1, r)}`, x0 + (c + 1) * L, M + (r + 0.5) * S, eW, S * 0.56);
        if (r < 2) {
          const a = n;
          const b = numAt(c, r + 1);
          hs(`split:${Math.min(a, b)}-${Math.max(a, b)}`, x0 + (c + 0.5) * L, M + (r + 1) * S, L * 0.56, eH);
        }
        if (c < 11 && r < 2) {
          const nums = [numAt(c, r), numAt(c + 1, r), numAt(c, r + 1), numAt(c + 1, r + 1)].sort((p, q) => p - q);
          hs(`corner:${nums.join('-')}`, x0 + (c + 1) * L, M + (r + 1) * S, eW * 1.1, eH * 1.1, 'corner');
        }
      }
      const street = [numAt(c, 2), numAt(c, 1), numAt(c, 0)];
      hs(`street:${street.join('-')}`, x0 + (c + 0.5) * L, M + 3 * S, L * 0.56, eH);
      if (c < 11) {
        const six = [...street, numAt(c + 1, 2), numAt(c + 1, 1), numAt(c + 1, 0)].sort((p, q) => p - q);
        hs(`sixline:${six.join('-')}`, x0 + (c + 1) * L, M + 3 * S, eW * 1.1, eH * 1.1, 'corner');
      }
    }
    hs('split:0-3', x0, M + 0.5 * S, eW, S * 0.56);
    hs('split:0-2', x0, M + 1.5 * S, eW, S * 0.56);
    hs('split:0-1', x0, M + 2.5 * S, eW, S * 0.56);
    hs('trio:0-2-3', x0, M + S, eW * 1.1, eH * 1.1, 'corner');
    hs('trio:0-1-2', x0, M + 2 * S, eW * 1.1, eH * 1.1, 'corner');
    hs('firstfour:0-1-2-3', x0, M + 3 * S, eW * 1.1, eH * 1.1, 'corner');

    for (const key of this.anchors.keys()) if (!BETS.has(key)) console.warn('Board spot without bet', key);

    this.el.innerHTML = `
      <svg class="board-svg ${this.vertical ? 'vertical' : ''}" viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet">
        <g transform="${outer}">
          <rect class="board-bg" x="${M - 3}" y="${M - 3}" width="${W - 2 * M + 6}" height="${H - 2 * M + 6}" rx="10"/>
          <g class="cells">${parts.join('')}</g>
          <path class="grid-lines" d="${this.gridPath(x0)}"/>
          <g class="chips"></g>
          <g class="markers"></g>
          <g class="hotspots">${hot.join('')}</g>
          <g class="floaters"></g>
        </g>
      </svg>`;

    this.svg = this.el.querySelector('svg');
    this.chipLayer = this.el.querySelector('.chips');
    this.floatLayer = this.el.querySelector('.floaters');
    this.markerLayer = this.el.querySelector('.markers');
    this.cellEls.clear();
    this.outEls = new Map();
    this.el.querySelectorAll('[data-n]').forEach((node) => {
      const n = Number(node.dataset.n);
      if (!this.cellEls.has(n)) this.cellEls.set(n, []);
      this.cellEls.get(n).push(node);
    });
    this.el.querySelectorAll('[data-out]').forEach((node) => this.outEls.set(node.dataset.out, node));
    this.bindEvents();
  }

  gridPath(x0) {
    const { L, S, DZ, OUT } = this.g;
    const d = [];
    const yTop = M;
    const yNum = M + 3 * S;
    const yDz = yNum + DZ;
    const yOut = yDz + OUT;
    // horizontals
    for (let r = 1; r < 3; r++) d.push(`M${x0} ${M + r * S} H${x0 + 13 * L}`);
    d.push(`M${x0} ${yTop} H${x0 + 13 * L}`);
    d.push(`M${x0} ${yNum} H${x0 + 13 * L}`);
    d.push(`M${x0} ${yDz} H${x0 + 12 * L}`);
    d.push(`M${x0} ${yOut} H${x0 + 12 * L}`);
    // verticals in the number grid
    for (let c = 0; c <= 13; c++) d.push(`M${x0 + c * L} ${yTop} V${yNum}`);
    // dozens & outside dividers
    for (let i = 0; i <= 3; i++) d.push(`M${x0 + i * 4 * L} ${yNum} V${yDz}`);
    for (let i = 0; i <= 6; i++) d.push(`M${x0 + i * 2 * L} ${yDz} V${yOut}`);
    return d.join(' ');
  }

  bindEvents() {
    const svg = this.svg;
    let pressTimer = null;
    let longPressed = false;
    const keyOf = (e) => e.target.closest?.('.hs')?.dataset.key;

    svg.addEventListener('pointerover', (e) => {
      const key = keyOf(e);
      if (key) this.preview(key);
    });
    svg.addEventListener('pointerleave', () => this.preview(null));
    svg.addEventListener('pointerdown', (e) => {
      const key = keyOf(e);
      if (!key) return;
      longPressed = false;
      if (e.pointerType !== 'mouse') {
        this.preview(key);
        clearTimeout(pressTimer);
        pressTimer = setTimeout(() => {
          longPressed = true;
          if (!this.locked) this.onRemove(key);
          navigator.vibrate?.(15);
        }, 520);
      }
    });
    const cancel = () => clearTimeout(pressTimer);
    svg.addEventListener('pointerup', cancel);
    svg.addEventListener('pointercancel', cancel);
    svg.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' && Math.abs(e.movementX) + Math.abs(e.movementY) > 6) cancel();
    });
    svg.addEventListener('click', (e) => {
      const key = keyOf(e);
      if (!key || longPressed || this.locked) return;
      const pt = this.anchors.get(key);
      this.onPlace(key, pt);
    });
    svg.addEventListener('contextmenu', (e) => {
      const key = keyOf(e);
      if (!key) return;
      e.preventDefault();
      if (!this.locked) this.onRemove(key);
    });
  }

  preview(key) {
    if (key === this.previewKey) return;
    this.previewKey = key;
    this.svg.querySelectorAll('.lit').forEach((n) => n.classList.remove('lit'));
    if (key) {
      const bet = BETS.get(key);
      if (bet) {
        for (const n of bet.numbers) for (const node of this.cellEls.get(n) ?? []) node.classList.add('lit');
        this.outEls.get(key)?.classList.add('lit');
      }
    }
    this.onHover(key ? BETS.get(key) : null);
  }

  setLocked(locked) {
    this.locked = locked;
    this.el.classList.toggle('locked', locked);
  }

  setWinner(n) {
    this.lastWinner = n;
    this.svg.querySelectorAll('.winner').forEach((node) => node.classList.remove('winner'));
    if (n === null || n === undefined) return;
    for (const node of this.cellEls.get(n) ?? []) node.classList.add('winner');
    for (const [key, node] of this.outEls) {
      if (BETS.get(key)?.numbers.includes(n)) node.classList.add('winner');
    }
  }

  /** Put the win marker on the winning number (null takes it off). */
  setMarker(n, animate = true) {
    this.lastMarker = n;
    if (!this.markerLayer) return;
    this.markerLayer.innerHTML = '';
    if (n === null || n === undefined) return;
    const pt = this.anchors.get(`straight:${n}`);
    if (!pt) return;
    const { L, S } = this.g;
    const u = Math.min(L, S) * 0.42;
    const band = { red: '#c42a30', black: '#1b1c20', green: '#13894f' }[colorOf(n)];
    const turn = this.vertical ? ' rotate(-90)' : '';
    const f = (v) => (v * u).toFixed(2);
    this.markerLayer.innerHTML = `
      <g transform="translate(${pt.x.toFixed(2)} ${pt.y.toFixed(2)})${turn}">
        ${animate ? `<circle class="marker-burst" r="${f(0.7)}"/>` : ''}
        <g class="marker ${animate ? 'drop' : ''}">
          <ellipse cx="${f(0.08)}" cy="${f(0.06)}" rx="${f(0.5)}" ry="${f(0.2)}" fill="rgba(0,0,0,.5)"/>
          <ellipse cx="0" cy="0" rx="${f(0.4)}" ry="${f(0.15)}" fill="url(#markerGold)"/>
          <path d="M${f(-0.34)} 0 V${f(-0.86)} A${f(0.34)} ${f(0.12)} 0 0 1 ${f(0.34)} ${f(-0.86)} V0 A${f(0.34)} ${f(0.12)} 0 0 1 ${f(-0.34)} 0 Z"
            fill="url(#markerGlass)" stroke="rgba(255,255,255,.85)" stroke-width="${f(0.03)}"/>
          <path d="M${f(-0.34)} ${f(-0.36)} V${f(-0.52)} A${f(0.34)} ${f(0.12)} 0 0 0 ${f(0.34)} ${f(-0.52)} V${f(-0.36)} A${f(0.34)} ${f(0.12)} 0 0 1 ${f(-0.34)} ${f(-0.36)} Z"
            fill="${band}" opacity=".85"/>
          <ellipse cx="0" cy="${f(-0.86)}" rx="${f(0.34)}" ry="${f(0.12)}" fill="url(#markerGold)"/>
          <circle cx="0" cy="${f(-1.02)}" r="${f(0.13)}" fill="url(#markerGold)"/>
          <path d="M${f(-0.2)} ${f(-0.8)} V${f(-0.08)}" stroke="rgba(255,255,255,.9)" stroke-width="${f(0.06)}" stroke-linecap="round"/>
        </g>
      </g>`;
  }

  /**
   * @param {Array<{playerId, key, amount, won?, returned?}>} bets
   * @param {Map<string, {color, name}>} players
   * @param {string} me
   * @param {'live'|'results'} mode
   */
  setChips(bets, me, mode = 'live', players = this.players) {
    this.lastChips = { list: bets, me, mode };
    this.players = players;
    if (!this.chipLayer || !players) return;
    const { L, S } = this.g;
    const r = Math.min(L, S) * 0.29;

    // Aggregate per spot per player.
    const spots = new Map();
    for (const b of bets) {
      if (!spots.has(b.key)) spots.set(b.key, new Map());
      const byPlayer = spots.get(b.key);
      const agg = byPlayer.get(b.playerId) ?? { amount: 0, returned: 0, won: false };
      agg.amount += b.amount;
      agg.returned += b.returned ?? 0;
      agg.won = agg.won || Boolean(b.won) || (b.returned ?? 0) > 0;
      byPlayer.set(b.playerId, agg);
    }

    const out = [];
    for (const [key, byPlayer] of spots) {
      const pt = this.anchors.get(key);
      if (!pt) continue;
      // Other players underneath, me on top.
      const entries = [...byPlayer].sort(([a], [b]) => (a === me) - (b === me));
      entries.forEach(([playerId, agg], i) => {
        // Visually stack up-and-left regardless of orientation.
        const o = (entries.length - 1 - i) * -4.5;
        const cx = this.vertical ? pt.x + o : pt.x + o * 0.6;
        const cy = this.vertical ? pt.y - o * 0.6 : pt.y + o;
        const p = players.get(playerId);
        let cls = playerId === me ? 'mine' : 'theirs';
        if (mode === 'results') cls += agg.won ? ' won' : ' lost';
        if (mode === 'payout') {
          if (!agg.won) return; // swept during the marker phase
          cls += ' won';
        }
        const upright = this.vertical ? 'transform="rotate(-90)"' : '';
        out.push(chipMarkup(cx, cy, r, agg.amount, { ring: p?.color ?? '#888', cls, upright }));
        if (mode === 'payout' && agg.returned > agg.amount) {
          // Winnings slide in from the dealer's side and land beside the bet.
          const d = r * 2.15;
          const px = this.vertical ? -110 : 0;
          const py = this.vertical ? 0 : -110;
          out.push(
            chipMarkup(this.vertical ? cx : cx + d, this.vertical ? cy - d : cy, r, agg.returned - agg.amount, {
              ring: p?.color ?? '#888',
              cls: `${playerId === me ? 'mine' : 'theirs'} paid`,
              upright,
              style: `--px:${px}px;--py:${py}px;animation-delay:${(i * 0.08 + out.length * 0.03).toFixed(2)}s`,
            }),
          );
        }
      });
    }
    this.chipLayer.innerHTML = out.join('');
  }

  /** Floating "+amount" text above a spot. */
  floatText(key, text, cls = '') {
    const pt = this.anchors.get(key);
    if (!pt || !this.floatLayer) return;
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    const x = this.vertical ? pt.x - 18 : pt.x;
    const y = this.vertical ? pt.y : pt.y - 18;
    node.setAttribute('x', x);
    node.setAttribute('y', y);
    node.setAttribute('class', `float ${cls}`);
    if (this.vertical) node.setAttribute('transform', `rotate(-90 ${x} ${y})`);
    node.textContent = text;
    this.floatLayer.appendChild(node);
    setTimeout(() => node.remove(), 2600);
  }

  /** Brief pulse where a chip landed (used for other players' bets too). */
  ping(key, color) {
    const pt = this.anchors.get(key);
    if (!pt || !this.floatLayer) return;
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    node.setAttribute('cx', pt.x);
    node.setAttribute('cy', pt.y);
    node.setAttribute('r', 10);
    node.setAttribute('class', 'ping');
    node.style.stroke = color;
    this.floatLayer.appendChild(node);
    setTimeout(() => node.remove(), 700);
  }

  amountLabel(n) {
    return shortChips(n);
  }
}
