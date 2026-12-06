// Baccarat (punto banco) rules, shared by the server (which deals) and the
// browser (which shows totals and what each bet pays).

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = ['s', 'h', 'd', 'c'];
export const DECKS = 8;
export const SEATS = 7;

export const BAC_BETS = {
  player: { label: 'Player', pays: '1 to 1' },
  banker: { label: 'Banker', pays: '19 to 20' },
  tie: { label: 'Tie', pays: '8 to 1' },
};

/** Tens and faces count 0, aces 1, the rest their pips. */
export function cardValue(card) {
  if (card.r === 'A') return 1;
  if (card.r === '10' || card.r === 'J' || card.r === 'Q' || card.r === 'K') return 0;
  return Number(card.r);
}

/** A hand counts the last digit of its card values. */
export const handTotal = (cards) => cards.reduce((s, c) => s + cardValue(c), 0) % 10;

/** The Player draws a third card on 0–5 and stands on 6–7. */
export const playerDraws = (total) => total <= 5;

/** The Banker's tableau: what the Banker does depends on its total and the Player's third card. */
export function bankerDraws(total, playerThird) {
  if (!playerThird) return total <= 5;
  const v = cardValue(playerThird);
  switch (total) {
    case 0:
    case 1:
    case 2:
      return true;
    case 3:
      return v !== 8;
    case 4:
      return v >= 2 && v <= 7;
    case 5:
      return v >= 4 && v <= 7;
    case 6:
      return v === 6 || v === 7;
    default:
      return false;
  }
}

/**
 * Deal one coup with `draw()` supplying cards: Player, Banker, Player, Banker, then any third cards.
 * Either side on 8 or 9 with two cards is a natural and nobody draws.
 */
export function playHand(draw) {
  const player = [draw()];
  const banker = [draw()];
  player.push(draw());
  banker.push(draw());
  const natural = handTotal(player) >= 8 || handTotal(banker) >= 8;
  let third = null;
  if (!natural) {
    if (playerDraws(handTotal(player))) {
      third = draw();
      player.push(third);
    }
    if (bankerDraws(handTotal(banker), third)) banker.push(draw());
  }
  const playerTotal = handTotal(player);
  const bankerTotal = handTotal(banker);
  const winner = playerTotal > bankerTotal ? 'player' : bankerTotal > playerTotal ? 'banker' : 'tie';
  return { player, banker, natural, playerTotal, bankerTotal, winner };
}

/**
 * What a bet hands back (stake included). Player pays 1 to 1, Banker 19 to 20 (rounded down to
 * whole chips), Tie 8 to 1; on a tie, Player and Banker bets come back.
 */
export function bacReturn(key, amount, winner) {
  if (winner === 'tie') {
    if (key === 'tie') return amount * 9;
    return key === 'player' || key === 'banker' ? amount : 0;
  }
  if (key !== winner) return 0;
  return key === 'banker' ? amount + Math.floor((amount * 19) / 20) : amount * 2;
}

export const cardName = (c) => `${c.r}${c.s}`;

/** Cards in the discard holder, from a table snapshot: everything out of the shoe that is not on the felt. */
export function bacDiscards(bac) {
  const onTable = bac.hand ? bac.hand.player.filter(Boolean).length + bac.hand.banker.filter(Boolean).length : 0;
  if (!bac.shoe?.no) return 0; // no shoe yet
  return Math.max(0, DECKS * 52 - bac.shoe.left - onTable);
}
