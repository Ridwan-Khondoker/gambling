// The Skip button at the card tables: closes the betting window early. On your own it deals at
// once; with others at the table it waits until everyone sitting there has pressed it.

/**
 * @param {HTMLButtonElement} btn
 * @param {object} o
 *   table: 'baccarat' | 'blackjack', t: that table's snapshot, players: Map, me: my id,
 *   seated: whether I have a seat there, needBet: Skip needs a bet on the table (blackjack)
 */
export function renderSkip(btn, { table, t, players, me, seated, needBet = false }) {
  const voters = [...players.values()].filter((p) => p.at === table && p.online);
  const skips = new Set(t.skips ?? []);
  const ready = voters.filter((p) => skips.has(p.id)).length;
  const mine = skips.has(me);
  const open = t.phase === 'betting' && !t.paused && seated;
  const noBets = needBet && !(t.bets?.length > 0);
  btn.disabled = !open || (noBets && !mine);
  btn.classList.toggle('on', open && mine);
  btn.dataset.on = mine ? '1' : '';
  let label = 'Skip';
  let sub = 'deal now';
  if (voters.length > 1) {
    const waiting = voters.filter((p) => !skips.has(p.id));
    if (mine) {
      label = 'Ready';
      sub = waiting.length === 1 ? `waiting on ${waiting[0].name}` : `waiting on ${waiting.length}`;
    } else sub = `${ready} of ${voters.length} ready`;
  }
  if (noBets && !mine && open) sub = 'bet first';
  const html = `<b>${label}</b><small>${esc(sub)}</small>`;
  if (btn.dataset.html !== html) {
    btn.dataset.html = html;
    btn.innerHTML = html;
  }
  btn.title = voters.length > 1
    ? 'Skip the rest of the countdown once everyone at the table has pressed it (Enter); press again to take it back'
    : 'Skip the rest of the countdown and deal now (Enter)';
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
