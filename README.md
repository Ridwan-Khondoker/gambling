# The Back Room — a multiplayer casino

A private casino for you and your friends: a 3D casino floor with roulette, baccarat and blackjack tables and a bank of slot machines, one shared bank of chips, and chat for the whole room. Play chips only: no real money and no cash-out.

## What's in it

- **Rooms.** Open a room and you get a 5-letter code and an invite link (`/?table=CODE`). Up to 12 players per room, sharing one chat and one log.
- **One bankroll for every game.** Each player starts with 10,000 chips, and that one balance is good at every table: win at baccarat, bet it at blackjack or roulette. It shows in the top bar on every screen, in each table's balance box and in the players list, and they all move together. There is nothing to convert.
- **The casino floor.** After you join, you land on the floor: a lamp-lit room with the tables, a bar and a row of slot machines. Point at a table (or tap it on a phone) and it lights up with a plate showing who is playing, the countdown and the last results. Click again to sit down and the camera flies you into your seat. The **Casino floor** button in the top bar takes you back. Roulette, baccarat, blackjack and the slots are all open.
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
- **Bet, then watch the coup.** Bet on Player, Banker or Tie during the betting window. Then the camera moves in close on the dealer's card boxes as four cards slide out of the shoe and are turned, Player's first. Third cards are drawn automatically by the standard tableau (below). Each hand's running total sits in front of its card box. The camera stays on the cards for the call, then pulls back to the table for the payout.
- **Payouts.**

  | Bet | Pays | On a tie |
  |---|---|---|
  | Player | 1 to 1 | bet comes back |
  | Banker | 19 to 20 (95%, rounded down to whole chips; settled on your whole stake in the box) | bet comes back |
  | Tie | 8 to 1 | wins |

- **Drawing rules.** Card values: aces count 1, 2–9 count face value, tens and picture cards count 0, and only the last digit of a total counts. A natural is 8 or 9 on the first two cards, and if either hand has one, both stand. Otherwise Player draws on 0–5 and stands on 6–7. If Player stood, Banker draws on 0–5. If Player drew a third card, Banker draws on 0–2 always, on 3 unless Player's third card was an 8, on 4 against 2–7, on 5 against 4–7, on 6 against 6–7, and stands on 7.
- **A fair shoe.** The server shuffles eight decks (416 cards) with `crypto.randomInt` and deals through them coup by coup. A card is only sent to the browsers when it is turned face up, so nobody can peek ahead. A fresh shoe comes in before a coup when fewer than 20 cards are left; as at a casino, its first card is turned and as many more as it counts are burned (tens and faces count 10).
- **The discard pile.** Used cards go face down into a clear holder by the dealer and stack up coup by coup, so you can see how far into the shoe the table is. The blackjack table keeps one too.
- **Scoreboard.** A bead road of the last coups (red Banker, blue Player, green Tie; a dot marks a natural), with Banker/Tie/Player counts.
- **A quick rhythm.** A 10-second betting window (the host can change it), the deal (about 4 seconds, up to 8 with third cards), the result call with your win or loss (3.5 seconds), then payout (2.5 seconds), all on the server's clock: about 20 to 24 seconds a coup. Rebet and ×2 bring back or double your last coup's bets.
- **Skip.** The **Skip** button in the dock (or <kbd>Enter</kbd>) closes the betting window early. On your own at the table it deals at once. With others, it shows how many are ready and the cards come out once everyone sitting there has pressed it; press it again to take yours back. Players who have gone offline don't count, and if the last one who hadn't pressed it leaves, the deal starts.

### Blackjack

- **Seven seats, one hand each.** Seats fill from the middle of the table outward, and an offline player gives up their seat on a full table, as at baccarat. During the betting window you stack chips in your circle: one bet per seat, within the table minimum and maximum per hand. Rebet and ×2 bring back or double your last round's bet.
- **The deal.** Six decks (312 cards), shuffled by the server with `crypto.randomInt`; a fresh shoe comes in before a round when fewer than 60 cards are left. The dealer deals from first base (the seat on the dealer's left) round to the last seat: one card to every bet, the dealer's upcard, a second card to every bet, then the dealer's hole card face down. The hole card is only sent to the browsers when it is turned over.
- **Card values.** Aces count 1 or 11, 2-9 their pips, tens and picture cards 10. A hand with an ace counted as 11 is *soft*. Two cards making 21 are a blackjack.
- **Insurance.** When the dealer shows an ace, everyone with a hand is offered insurance for half their bet (rounded down), if they have the chips to cover it. It pays 2 to 1 if the dealer has blackjack and is lost otherwise. The offer closes after 8 seconds, or as soon as everyone has answered.
- **The peek.** Under an ace or a ten-value card the dealer checks for blackjack. With one, the hole card is turned straight away and the round ends: a player blackjack pushes, every other hand loses, and insurance is paid.
- **Your turn.** Hands play in seat order, first base first. On your turn you can:
  - **Hit**: take a card. Over 21 is a bust and loses at once; reaching 21 stands by itself.
  - **Stand**: keep your total.
  - **Double**: on any first two cards, including after a split. You put up your bet again, take exactly one more card, and stand.
  - **Split**: two cards of the same value (a king and a queen count) become two hands, each with its own bet of the same size. You can split up to 4 hands. Split aces get one card each and stand. 21 on a split hand is not a blackjack and pays 1 to 1.
- **Turns and timers.** Each decision has a 15-second clock, reset after every hit; a player who is offline gets 3 seconds. If the clock runs out, the hand stands. A player who leaves the table or the room mid-round has their unfinished hands stand, and the round carries on. Hands they still have in play are settled as normal if they are still in the room.
- **The dealer.** Once every hand is done, the dealer turns the hole card and draws to 16, standing on every 17, soft 17 included. If every hand has bust or has a blackjack, the dealer only turns the hole card.
- **Payouts.**

  | Result | Pays |
  |---|---|
  | Blackjack | 3 to 2 (rounded down to whole chips: a 25 bet gets 62 back) |
  | Win | 1 to 1 |
  | Push (same total as the dealer) | bet comes back |
  | Lose or bust | bet is lost |
  | Insurance, dealer has blackjack | 2 to 1 |

- **Same rhythm as baccarat.** A 10-second betting window (with **Skip**, as at baccarat; it needs at least one bet on the table), the deal, the players' turns, the dealer's hand, the results (3.5 seconds), then payout (2.5 seconds, when chips are credited), all on the server's clock. If nobody bets, a new betting window opens; if nobody is sitting at the table, it waits.
- **At the table.** The camera sits behind your seat, turned toward it, with the whole arc of circles in view (your seat and its neighbours on a phone). Click your circle to bet; right-click, or hold on a phone, to take the last chip back. Cards slide out of the shoe and land face up in front of each circle; split hands sit side by side, each with its own chips, and insurance goes on the insurance line. Every hand shows its running total over its cards (soft hands as 7/17), and the dealer's total sits over the dealer's cards. A busted bet goes to the rack at once. From the deal until the results are called, the camera moves in close on the dealer's cards and your own hands with their chips (if you have no hand in play, it follows whoever's turn it is), then pulls back for the payout.
- **Your move.** When it is your turn, your hand's circle pulses, the clock at the top counts down your 15 seconds, and a bar comes up with **Hit**, **Stand**, **Double** and **Split** (keys <kbd>H</kbd>, <kbd>S</kbd>, <kbd>D</kbd>, <kbd>P</kbd>); Double and Split grey out when you can't. When the dealer shows an ace you get **Take it** / **No thanks** for insurance (<kbd>Y</kbd> / <kbd>N</kbd>). Other players' turns show their name on the clock and a glow on their tag.
- **The call.** At the end of each round: the dealer's total (or bust, or blackjack), how your hand or hands did, and your net win or loss. The top left keeps the dealer's last rounds (green for a bust, red for a blackjack) with bust and blackjack counts.

### Slots

- **A bank of four machines.** Each is named for a cocktail (*Jack Rose*, *Bee's Knees*, *Blue Moon* and *Aviation*) and played by one person at a time; they fill from the middle of the bank, and an offline player gives up their machine when someone needs it. The machines all share the same reels and pays; only the name and the lights differ. Everyone in the room sees the other machines' reels and big wins.
- **Five reels, three rows, ten lines.** Each reel is a strip of 32 stops, and the server picks one stop per reel with `crypto.randomInt`. The bet is per spin (10, 20, 50, 100, 200, 500, 1K, 2K or 5K, within the room's min and max bet) and is spread evenly over the ten lines, so a *line bet* is a tenth of it. The spin is settled the moment it is made; the reels then spin to where the server stopped them.
- **Lines pay left to right**, starting on the first reel: three, four or five of a symbol in a row along any of the ten lines. Every line is paid, and each line pays its best run.

  | Symbol | 3 in a row | 4 in a row | 5 in a row |
  |---|---|---|---|
  | Seven | 50 | 250 | 1,000 |
  | Diamond | 30 | 120 | 500 |
  | Bar | 20 | 75 | 250 |
  | Horseshoe | 15 | 50 | 175 |
  | Bell | 10 | 35 | 125 |
  | Plum | 8 | 25 | 80 |
  | Cherries, Lemon | 5 | 20 | 60 |

  (in line bets: five sevens on a 100 bet pay 10,000)
- **The key is wild.** It turns up on reels 2, 3 and 4 only, and stands in for any symbol except the star.
- **Stars pay anywhere** in the window: 3 stars pay twice the bet, 4 pay 10 times, 5 pay 50 times, and they start **free spins**: 8, 12 or 20 of them, at the bet that won them. Free spins cost nothing and every win in them pays double. Stars during free spins add more spins. Free spins come up about once in 140 spins.
- **The return.** Worked out exactly from the reel strips (`theory()` in `slots-rules.js`), the machines pay back about **96.1%** of what goes in over the long run: about 85.4% from ordinary spins and 10.6% from free spins. A test runs 200,000 seeded spins and checks they agree.
- **At the machine.** The camera stands in front of your machine, with its neighbours on either side. Press **Spin** (or <kbd>Space</kbd>, or pull the lever); press it again while the reels turn to stop them sooner. <kbd>+</kbd> and <kbd>-</kbd> change the bet, and **Paytable** (<kbd>P</kbd>) shows every pay worked out at your bet, with the ten lines drawn out. The reels stop left to right, and when two stars are already showing the next reel spins a little longer. Winning lines light up one at a time with what each paid. Wins of 10, 30 and 100 times the bet get a *Big*, *Huge* or *Massive* win banner, a count-up and a shower of coins. Your balance waits for the reels to stop before it shows the win.
- **Free spins and auto play.** Free spins play themselves, counting down on the machine and at the top of the screen, and end with what they paid in total. **Auto** plays 10, 25, 50 or 100 spins in a row; it stops on a win of 50 times the bet or more, when you run short of chips, or when you press it again.
- **Leaving.** Free spins wait for you if you lose your connection. If you leave the bank with some still to play (another table, the floor, or the room), they are played out at once and paid to your chips.

### Everywhere

- **Room rules the host can change:**
  - roulette's betting window (10–60 seconds; 25 by default)
  - the betting window at baccarat and blackjack (5–30 seconds; 10 by default)
  - starting chips (10,000 by default)
  - min and max bet per spot (per hand at blackjack; per spin at the slots)
  - *La Partage* for roulette (even-money bets get half back when zero hits)
- **Live room.** You see other players' chips appear in their colour. There's chat with quick reactions, a log of every round at every table, and the players list shows who is at which table.
- **Phones and tablets.** In portrait the floor pans between tables with edge tabs, and each table frames the camera on your own seat. Drag, tap to bet, hold to take back. If the device struggles, the resolution steps down automatically to keep it smooth.
- **Rejoin on refresh.** Your seat is kept by a token in localStorage, so reloading or reconnecting puts you back at your table with your chips.
- **Sound.** Everything is synthesized live with WebAudio, so there are no audio files: the roulette wheel's mechanism and ball, the countdown, cards sliding out of the shoe and flipping over, chip clacks, a nudge when it's your turn at blackjack, and win chimes.

## Run locally

```bash
npm install
npm start            # http://localhost:3000
npm test             # engine unit tests (roulette, baccarat, blackjack and slots: payouts, drawing rules, turns, seating, host powers)
```

## Deploy

It's a single Node process (Express + Socket.IO) that listens on `$PORT`, with a health check at `/healthz`. Any host that supports WebSockets works (Railway, Render, Fly).

All room state is kept in memory. Restarting or redeploying the server closes every open room.

## Layout

```
server/index.js          HTTP + Socket.IO wiring, rooms registry, rate limiting
server/room.js           the room: players, chips, seating, host powers, roulette engine
server/baccarat.js       baccarat engine: shoe, betting, coup steps, settlement
server/blackjack.js      blackjack engine: shoe, betting, deal, insurance, turns, dealer, settlement
server/slots.js          slot machines: spins, free spins, playing out on leaving, notable wins
server/skip.js           Skip at the card tables: who has pressed it, and whether everyone has
server/errors.js         friendly game errors
public/js/bets.js        roulette rules: wheel order, bet table, payouts (server and browser)
public/js/baccarat-rules.js  baccarat rules: card values, tableau, payouts (server and browser)
public/js/blackjack-rules.js blackjack rules: hand values, splits, dealer draws, payouts (server and browser)
public/js/slots-rules.js slot rules: reel strips, lines, pays, free spins, the exact return (server and browser)
public/js/main.js        client app: joining, views, panels, roulette HUD
public/js/floor.js       casino floor: table plates, seating, flights into a table
public/js/lobby3d.js     the floor's 3D room, with live roulette, baccarat and blackjack tables and the slot bank
public/js/baccarat-ui.js baccarat HUD: clock, scoreboard, the call, chip dock
public/js/baccarat3d.js  baccarat 3D table: cards, chip stacks, camera, input
public/js/blackjack-ui.js blackjack HUD: clock and turns, dealer's last rounds, the call, hand totals, Hit/Stand/Double/Split
public/js/blackjack3d.js blackjack 3D table: dealing, splits, chip stacks, camera, input
public/js/skip-ui.js     the Skip button at baccarat and blackjack: its label and who it is waiting on
public/js/win-text.js    how a win reads at every table: the total paid, with the net profit under it
public/js/slots-ui.js    slots HUD: bet and spin dock, win banners and count-ups, free spins, auto play, paytable
public/js/slots3d.js     slots 3D room: your machine and its neighbours, camera, coin showers, input
public/js/slot-machine.js a 3D slot machine: cabinet, spinning reel drums, win lines, meter, lever (also on the floor)
public/js/slot-art.js    slot symbols, reel atlases, marquee signs and meters, all drawn on canvas
public/js/casino-kit.js  shared 3D builders and table geometry: materials, cards, chips, rack, shoe, stools
public/js/casino-textures.js  procedural textures for the floor, the baccarat and blackjack felts, and cards
public/js/table3d.js     roulette 3D scene: table, lights, camera director, input, chips, effects
public/js/wheel3d.js     3D wheel + deterministic ball path
public/js/chips3d.js     3D chip meshes and stacks
public/js/layout.js      roulette betting layout geometry and hit-testing
public/js/textures.js    roulette procedural textures (felt, wood, rotor, chips)
public/js/sound.js       synthesized sound engine
test/                    node:test suites for each engine (test/blackjack.test.js for blackjack, test/slots.test.js for slots)
```
