/** A mistake the player can fix: shown to them as-is, never logged. */
export class GameError extends Error {}

export const fail = (msg) => {
  throw new GameError(msg);
};
