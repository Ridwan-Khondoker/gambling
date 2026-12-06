// How a win reads at every table: the total your bets paid you, with the net profit under it.
import { formatChips, shortChips } from './bets.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** "+950", "−100", "0" */
export const signed = (n, fmt = formatChips) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '0');

/** The net line under a total: "Net profit +950", "Net loss −100", "Broke even". */
export function netLine(net) {
  if (net > 0) return `<small class="ann-net up">Net profit ${signed(net)}</small>`;
  if (net < 0) return `<small class="ann-net down">Net loss ${signed(net)}</small>`;
  return '<small class="ann-net">Broke even</small>';
}

/**
 * Your line on a result card, from your payout ({ wagered, returned, net }).
 * Anything paid back shows as the total, with the net under it.
 */
export function youResult(mine) {
  if (!mine) return '<span class="none">You sat this one out</span>';
  if (mine.returned <= 0) return `<span class="lose">You lost ${formatChips(mine.wagered)}</span>`;
  const head =
    mine.net === 0
      ? `<span class="even">You got ${formatChips(mine.returned)} back</span>`
      : `<span class="${mine.net > 0 ? 'win' : 'even'}">You won ${formatChips(mine.returned)}</span>`;
  return `<span class="ann-mine">${head}${netLine(mine.net)}</span>`;
}

/** Everyone else who came out ahead, by what they were paid: "Ana won 1.9K · Ben won 400 · +1 more". */
export function othersResult(payouts, me) {
  const others = payouts.filter((p) => p.playerId !== me && p.net > 0);
  if (!others.length) return '';
  const list = others
    .slice(0, 2)
    .map((p) => `${esc(p.name)} won ${shortChips(p.returned)}`)
    .join(' · ');
  return `<span class="ann-others">${list}${others.length > 2 ? ` · +${others.length - 2} more` : ''}</span>`;
}

/** The number that floats up off a winning bet: what it paid, with the profit under it. */
export function floatHtml(returned, net) {
  return `<b>${shortChips(returned)}</b><small class="${net >= 0 ? 'up' : 'down'}">${signed(net, shortChips)}</small>`;
}
