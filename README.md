# The Back Room — multiplayer roulette

Private European roulette for you and your friends. Play chips only: no real money and no cash-out.

## What's in it

- **Lobbies.** Open a table and you get a 5-letter code and an invite link (`/?table=CODE`). Up to 12 players per table.
- **The host runs the bank.** Give, take or set any player's chips. Approve chip requests, hand off the host role, remove players, lock the table, or reset everyone.
- **Full European rules (single zero).** Straight, split, street, trio, corner, first four, six line, dozens, columns, red/black, odd/even and high/low, with standard payouts.
- **The game runs itself.** Each round has four stages: 20 seconds of betting, a 15-second spin, 5 seconds with the marker on the winning number while losing bets are swept, and 3 seconds paying out winners. Nobody has to press anything.
- **A table you stand at.** On tablets and computers the table is one 3D surface seen at a tilt. Over it sit the countdown (top centre), your total bet and balance (top right), the last numbers (top left) and the chip dock (bottom).
- **Spin camera.** When the clock hits zero, a "No more bets" call sweeps across the table and the chip dock drops away. Then the camera swings round to the wheel end of the table and drops in close, with the layout behind the wheel. The moment the ball lands, the winning number pops up in a badge above the wheel. When the result is in, the camera pulls back to the felt: the marker goes on the number, losing bets are swept, and winners are paid. Then the dock rises again for the next round. On phones the betting layout stays flat and scrollable, and the camera still swings down to the wheel for every spin.
- **Table rules the host can change:**
  - betting window length (10–60 seconds)
  - starting chips
  - min and max bet per spot
  - *La Partage* (even-money bets get half back when zero hits)
- **Shared spin.** The server picks the number with `crypto.randomInt` and sends an animation seed, so everyone sees the same ball path.
- **Live table.** You see other players' chips appear in their colour. There's chat with quick reactions, a round log, and a history strip with red/black/zero stats.
- **Rejoin on refresh.** Your seat is kept by a token in localStorage, so reloading or reconnecting puts you back in your seat with your chips.
- **Works on phones.** The board switches to a vertical layout on narrow screens. Long-press a spot to take chips back.
- **Sound.** Chip clacks, ball ticks and win chimes are synthesized with WebAudio, so there are no audio files.

## Run locally

```bash
npm install
npm start            # http://localhost:3000
npm test             # engine unit tests (payouts, limits, host powers)
```

## Deploy

It's a single Node process (Express + Socket.IO) that listens on `$PORT`, with a health check at `/healthz`. Any host that supports WebSockets works (Railway, Render, Fly).

All table state is kept in memory. Restarting or redeploying the server closes every open table.

## Layout

```
server/index.js     HTTP + Socket.IO wiring, rooms registry, rate limiting
server/room.js      authoritative game engine (bets, spins, settlement, host powers)
public/js/bets.js   shared rules: wheel order, bet table, payouts (used by server and browser)
public/js/wheel.js  canvas wheel + deterministic ball physics
public/js/board.js  SVG betting board, hotspots, chip stacks
public/js/main.js   client app
test/               node:test suite for the engine
```
