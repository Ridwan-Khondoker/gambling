# The Back Room — a multiplayer casino

A private casino for you and your friends: a 3D casino floor with a roulette table and a baccarat table, one shared bank of chips, and chat for the whole room. Play chips only: no real money and no cash-out.

## What's in it

- **Rooms.** Open a room and you get a 5-letter code and an invite link (`/?table=CODE`). Up to 12 players per room, sharing one chat and one log.
- **One bankroll for every game.** Each player starts with 10,000 chips, and that one balance is good at every table: win at baccarat, bet it at roulette. It shows in the top bar on every screen, in each table's balance box and in the players list, and they all move together. There is nothing to convert.
- **The casino floor.** After you join, you land on the floor: a lamp-lit room with the tables, a bar and a row of slot machines. Point at a table (or tap it on a phone) and it lights up with a plate showing who is playing, the countdown and the last results. Click again to sit down and the camera flies you into your seat. The **Casino floor** button in the top bar takes you back. Roulette and baccarat are open; blackjack is marked *Opening soon* and the slots *Coming soon*.
- **One table at a time.** Each table runs its own rounds. You sit at one table at a time, and leaving a table during betting hands back any bets you have not played yet. Others' avatars show where they are sitting, on the floor and at the table.
- **The host runs the bank.** Give, take or set any player's chips. Approve chip requests, hand off the host role, remove players, lock the room, or reset everyone.

### Roulette

- **Full European rules (single zero).** Straight, split, street, trio, corner, first four, six line, dozens, columns, red/black, odd/even and high/low, with standard payouts.
- **The game runs itself.** Each round has four stages: the betting window (25 seconds by default), a 15-second spin, 5 seconds with the marker on the winning number while losing bets are swept, and 3 seconds paying out winners. Nobody has to press anything.
- **A real 3D table.** A lit felt layout, a mahogany-and-brass wheel with a spinning rotor and ball, 3D chip stacks, a crystal win marker and soft shadows. The countdown (top centre), your total bet and balance (top right), the last numbers (top left) and the chip dock (bottom) sit over the scene.
- **Cinematic spin.** When the clock hits zero, a "No more bets" call sweeps across the table and the chip dock drops away. The camera cranes round to the wheel, the room lights dim, and the lamp over the wheel comes up. The moment the ball lands, the winning number pops up in a badge. Then the camera pulls back to the felt, losing chips slide off to the dealer, and winning stacks get paid out beside your bet.
- **Shared spin.** The server picks the number with `crypto.randomInt` and sends an animation seed, so everyone sees the same ball path.

### Baccarat (punto banco)

- **Seven seats.** Seats fill from the middle of the table outward. If the table is full, a player who has gone offline gives up their seat to someone new. Each seat has its own Player, Banker and Tie boxes. Click a box to bet; right-click, or hold on a phone, to take back the last chip.
- **Bet, then watch the coup.** Bet on Player, Banker or Tie during the betting window. Then the dealer slides out four cards from the shoe and turns them one at a time. Third cards are drawn automatically by the standard tableau (below). Each hand's running total sits in front of its card box.
- **Payouts.**

  | Bet | Pays | On a tie |
  |---|---|---|
  | Player | 1 to 1 | bet comes back |
  | Banker | 19 to 20 (95%, rounded down to whole chips; settled on your whole stake in the box) | bet comes back |
  | Tie | 8 to 1 | wins |

- **Drawing rules.** Card values: aces count 1, 2–9 count face value, tens and picture cards count 0, and only the last digit of a total counts. A natural is 8 or 9 on the first two cards, and if either hand has one, both stand. Otherwise Player draws on 0–5 and stands on 6–7. If Player stood, Banker draws on 0–5. If Player drew a third card, Banker draws on 0–2 always, on 3 unless Player's third card was an 8, on 4 against 2–7, on 5 against 4–7, on 6 against 6–7, and stands on 7.
- **A fair shoe.** The server shuffles eight decks (416 cards) with `crypto.randomInt` and deals through them coup by coup. A card is only sent to the browsers when it is turned face up, so nobody can peek ahead. A fresh shoe comes in before a coup when fewer than 20 cards are left.
- **Scoreboard.** A bead road of the last coups (red Banker, blue Player, green Tie; a dot marks a natural), with Banker/Tie/Player counts.
- **Same rhythm as roulette.** Betting window, deal, result call (with your win or loss), then payout, all on the server's clock. Rebet and ×2 bring back or double your last coup's bets.

### Everywhere

- **Room rules the host can change:**
  - betting window length (10–60 seconds; both tables)
  - starting chips (10,000 by default)
  - min and max bet per spot
  - *La Partage* for roulette (even-money bets get half back when zero hits)
- **Live room.** You see other players' chips appear in their colour. There's chat with quick reactions, a log of every round at both tables, and the players list shows who is at which table.
- **Phones and tablets.** In portrait the floor pans between tables with edge tabs, and each table frames the camera on your own seat. Drag, tap to bet, hold to take back. If the device struggles, the resolution steps down automatically to keep it smooth.
- **Rejoin on refresh.** Your seat is kept by a token in localStorage, so reloading or reconnecting puts you back at your table with your chips.
- **Sound.** Everything is synthesized live with WebAudio, so there are no audio files: the roulette wheel's mechanism and ball, the countdown, cards sliding out of the shoe and flipping over, chip clacks and win chimes.

## Run locally

```bash
npm install
npm start            # http://localhost:3000
npm test             # engine unit tests (roulette and baccarat: payouts, drawing rules, seating, host powers)
```

## Deploy

It's a single Node process (Express + Socket.IO) that listens on `$PORT`, with a health check at `/healthz`. Any host that supports WebSockets works (Railway, Render, Fly).

All room state is kept in memory. Restarting or redeploying the server closes every open room.

## Layout

```
server/index.js          HTTP + Socket.IO wiring, rooms registry, rate limiting
server/room.js           the room: players, chips, seating, host powers, roulette engine
server/baccarat.js       baccarat engine: shoe, betting, coup steps, settlement
server/errors.js         friendly game errors
public/js/bets.js        roulette rules: wheel order, bet table, payouts (server and browser)
public/js/baccarat-rules.js  baccarat rules: card values, tableau, payouts (server and browser)
public/js/main.js        client app: joining, views, panels, roulette HUD
public/js/floor.js       casino floor: table plates, seating, flights into a table
public/js/lobby3d.js     the floor's 3D room, with live roulette and baccarat tables
public/js/baccarat-ui.js baccarat HUD: clock, scoreboard, the call, chip dock
public/js/baccarat3d.js  baccarat 3D table: cards, chip stacks, camera, input
public/js/casino-kit.js  shared 3D builders: materials, cards, chips, rack, shoe, stools
public/js/casino-textures.js  procedural textures for the floor and baccarat felt and cards
public/js/table3d.js     roulette 3D scene: table, lights, camera director, input, chips, effects
public/js/wheel3d.js     3D wheel + deterministic ball path
public/js/chips3d.js     3D chip meshes and stacks
public/js/layout.js      roulette betting layout geometry and hit-testing
public/js/textures.js    roulette procedural textures (felt, wood, rotor, chips)
public/js/sound.js       synthesized sound engine
test/                    node:test suites for both engines
```
