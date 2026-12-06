// "Skip": the players at a card table close its betting window early. A player on their own
// skips at once; with company, the cards come out once everyone sitting there (and online)
// has pressed it. Anyone can take theirs back while the window is open.
export class SkipVote {
  /**
   * @param {import('./room.js').Room} room
   * @param {string} table  'baccarat' or 'blackjack'
   */
  constructor(room, table) {
    this.room = room;
    this.table = table;
    this.ids = new Set();
  }

  clear() {
    this.ids.clear();
  }

  set(playerId, on) {
    if (on) this.ids.add(playerId);
    else this.ids.delete(playerId);
  }

  /** Online players sitting at the table: the ones who get a say. */
  voters() {
    const out = [];
    for (const p of this.room.players.values()) if (p.online && p.at === this.table) out.push(p.id);
    return out;
  }

  /** Everyone at the table has asked (anyone who has since left drops out of the count). */
  agreed() {
    const voters = this.voters();
    for (const id of this.ids) if (!voters.includes(id)) this.ids.delete(id);
    return voters.length > 0 && voters.every((id) => this.ids.has(id));
  }

  list() {
    return [...this.ids];
  }
}
