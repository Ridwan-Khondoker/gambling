# The Back Room — multiplayer roulette

Private European roulette for you and your friends. Play chips only: no real money and no cash-out.

## What's in it

- **Lobbies.** Open a table and you get a 5-letter code and an invite link (`/?table=CODE`). Up to 12 players per table.
- **The host runs the bank.** Give, take or set any player's chips. Approve chip requests, hand off the host role, remove players, lock the table, or reset everyone.
- **Full European rules (single zero).** Straight, split, street, trio, corner, first four, six line, dozens, columns, red/black, odd/even and high/low, with standard payouts.
- **The game runs itself.** Each round has four stages: 20 seconds of betting, a 15-second spin, 5 seconds with the marker on the winning number while losing bets are swept, and 3 seconds paying out winners. Nobody has to press anything.
- **A real 3D table.** The whole table is rendered in WebGL with Three.js: a lit felt layout, a mahogany-and-brass wheel with a spinning rotor and ball, 3D chip stacks, a crystal win marker, soft shadows and a lamp-lit room around it. The countdown (top centre), your total bet and balance (top right), the last numbers (top left) and the chip dock (bottom) sit over the scene.
- **Cinematic spin.** When the clock hits zero, a "No more bets" call sweeps across the table and the chip dock drops away. The camera cranes round to the wheel, the room lights dim, and the lamp over the wheel comes up. As the ball slows, the camera drifts and pushes in. The moment the ball lands, the winning number pops up in a badge. Then the camera pulls back to the felt. The marker drops onto the number, losing chips slide off to the dealer, and winning stacks get paid out beside your bet with a chip fountain for big wins. Then the dock rises for the next round.
- **Phones and tablets.** In portrait the camera looks straight down the layout. Drag to slide along the table, tap a spot to bet, and hold a spot to take chips back. If the device struggles, the resolution steps down automatically to keep it smooth.
- **Table rules the host can change:**
  - betting window length (10–60 seconds)
  - starting chips
  - min and max bet per spot
  - *La Partage* (even-money bets get half back when zero hits)
- **Shared spin.** The server picks the number with `crypto.randomInt` and sends an animation seed, so everyone sees the same ball path.
- **Live table.** You see other players' chips appear in their colour. There's chat with quick reactions, a round log, and a history strip with red/black/zero stats.
- **Rejoin on refresh.** Your seat is kept by a token in localStorage, so reloading or reconnecting puts you back in your seat with your chips.
- **Sound.** Everything is synthesized live with WebAudio, so there are no audio files: chip clacks built from modal resonances, a soft mechanical knock and bearing hum as the dealer sets the wheel going, the ball's roll that changes as it drops from the track to the frets, pocket ticks and bounces, a brass bell for the result, win chimes and a crowd cheer for big wins. Sounds are panned to where they happen on the table.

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
public/js/table3d.js   Three.js scene: table, lights, camera director, input, chips, effects
public/js/wheel3d.js   3D wheel + deterministic ball path
public/js/chips3d.js   3D chip meshes and stacks
public/js/layout.js    betting layout geometry and hit-testing
public/js/textures.js  procedural canvas textures (felt, wood, rotor, chips)
public/js/sound.js     synthesized sound engine
public/js/main.js      client app
test/               node:test suite for the engine
```
