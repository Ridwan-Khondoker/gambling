// Blackjack rules, shared by the server (which deals and settles) and the
// browser (which shows totals and what each choice costs).

export { RANKS, SUITS, cardName } from './baccarat-rules.js';

export const DECKS = 6;
export const SEATS = 7;
export const MAX_HANDS = 4; // per player, after splits

/** Tens and faces count 10, aces 1 (or 11, see handValue), the rest their pips. */
export function cardPoints(card) {
  if (card.r === 'A') return 1;
  if (card.r === '10' || card.r === 'J' || card.r === 'Q' || card.r === 'K') return 10;
  return Number(card.r);
}

/** The best total of a hand: one ace counts 11 when that doesn't bust it ("soft"). */
export function handValue(cards) {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    total += cardPoints(c);
    if (c.r === 'A') aces += 1;
  }
  const soft = aces > 0 && total + 10 <= 21;
  return { total: soft ? total + 10 : total, soft };
}

/** A natural: the first two cards make 21. A split hand can't have one. */
export const isBlackjack = (cards, fromSplit = false) => !fromSplit && cards.length === 2 && handValue(cards).total === 21;

/** Two cards of the same value can be split (a king and a queen count too). */
export const canSplit = (cards) => cards.length === 2 && cardPoints(cards[0]) === cardPoints(cards[1]);

/** The dealer draws to 16 and stands on every 17, soft 17 included. */
export const dealerHits = (cards) => handValue(cards).total < 17;

/** The dealer looks for blackjack under an ace or a ten-value card. */
export const dealerPeeks = (upcard) => upcard.r === 'A' || cardPoints(upcard) === 10;

/**
 * What a hand hands back (stake included): blackjack pays 3 to 2 (rounded down to whole chips),
 * a win 1 to 1, a push returns the bet, a loss or a bust nothing.
 */
export function handReturn(result, bet) {
  switch (result) {
    case 'blackjack':
      return bet + Math.floor((bet * 3) / 2);
    case 'win':
      return bet * 2;
    case 'push':
      return bet;
    default:
      return 0;
  }
}

/** Insurance costs half the bet (rounded down) and pays 2 to 1 if the dealer has blackjack. */
export const insuranceCost = (bet) => Math.floor(bet / 2);
export const insuranceReturn = (amount, dealerBlackjack) => (dealerBlackjack ? amount * 3 : 0);

/** How a finished hand did against the dealer. */
export function handResult(hand, dealer) {
  const { total } = handValue(hand.cards);
  if (total > 21) return 'bust';
  const natural = isBlackjack(hand.cards, hand.fromSplit);
  if (dealer.blackjack) return natural ? 'push' : 'lose';
  if (natural) return 'blackjack';
  if (dealer.total > 21) return 'win';
  if (total > dealer.total) return 'win';
  if (total < dealer.total) return 'lose';
  return 'push';
}

/** Cards in the discard holder, from a table snapshot: everything out of the shoe that is not on the felt. */
export function bjDiscards(bj) {
  const onTable = bj.hands.reduce((n, h) => n + h.cards.length, 0) + (bj.dealer?.cards.length ?? 0);
  if (!bj.shoe?.no) return 0; // no shoe yet
  return Math.max(0, DECKS * 52 - bj.shoe.left - onTable);
}
