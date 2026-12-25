# Mahjong

Hong Kong-style mahjong in the browser, for family and friends. Open a table, share the link or its
six-letter code, and bots fill any empty seats.

## Running it

Needs npm. A recent enough Node is installed with the project.

    npm install
    npm run dev        # http://localhost:8787
    npm run dev:lan    # the same, also open to phones on your Wi-Fi at http://<this computer's address>:8787
    npm test           # rules, scoring, and whole games between bots
    npm run check      # types
    npm run deploy     # to Cloudflare; asks you to log in the first time

With `npm run dev` going, `npm run live` plays a game against the real server. On localhost, `?as=2`
at the end of a table's link plays as a second person in the same browser.

## How it fits together

- `src/tiles.ts`, `src/scoring.ts`, `src/game.ts`: the rules, as plain functions with no timers or network.
- `src/bot.ts`: the bot. It sees only what a player in its seat would.
- `src/worker.ts`: one Cloudflare Durable Object per table. It holds the wall and all four hands, checks every
  move, runs the timers, and sends each player only what they may see.
- `src/client/main.ts`, `public/style.css`: the page. No framework.

## House rules

- Three fan to win by default (or 1, or none). Highest hand is 13 fan.
- On a discard, the discarder pays double and the others pay single; or the discarder pays for everyone.
  Self-drawn, everyone pays double.
- One winner per hand: if two people can win on a discard, the one next in turn takes it.
- The dealer stays on after winning or after a drawn hand. There is no dead wall.
- Not included: seven pairs, winning outright with seven or eight flowers, and liability (包) payments.

## Art

- Backgrounds, all Cleveland Museum of Art, CC0:
  [*River Landscape*](https://clevelandart.org/art/1985.71.8) by Min Zhen, 1788;
  [*Cloudy Mountains*](https://clevelandart.org/art/1933.220) by Mi Youren, 1130;
  [*Traveling in Autumn Mountains*](https://clevelandart.org/art/1955.37.6) by Zha Shibiao, 1684;
  [*Landscapes in Various Styles after Old Masters*](https://clevelandart.org/art/1962.157.8), one leaf, by Mei Qing, 1690;
  [*A Solitary Crane in the Bamboo Grove*](https://clevelandart.org/art/1999.224) by Tao Hong, early 1600s.
- Tiles, back and lettering were drawn for this game. Flowers and the magpie are traced from public-domain
  paintings; the lettering uses the Aoyagi Kouzan and Kouzan Gyousho brush fonts, and the bold set is adapted from
  Zhi Mang Xing (Copyright 2018 The ZhiMangXing Project Authors, SIL Open Font License).
- Text: Alegreya Sans, SIL Open Font License (`public/fonts/LICENSE.txt`).

## At the table

- There is no time limit unless the host chooses one (Relaxed: 2 minutes a turn; Brisk: 1 minute; Fast: 20 seconds). Anyone can pause.
- Drag tiles to rearrange your hand; **Sort** puts it back in order. Tap a tile to pick it up and again to discard it.
- **Fan guide** (or the F key) lists every pattern with its fan, and what you have for certain so far.
- A game can be played over days. Bots only fill the seats left empty at the start; nobody plays a person's hand
  for them, so the table waits for whoever's move it is, and for everyone before the next hand. With a time limit,
  someone who runs out of time passes or discards the tile they drew.
- Coming back, you are shown the moves you missed, quickly and one at a time, and every tile that has moved stays
  marked. **Nudge**, in the menu and beside "Waiting for …", sends whoever the table is waiting for a message by
  whatever you already use to talk.
- Your seat is kept in your browser. To carry on from another device, open the table there and pick your name.
  Knowing the table's code and a name is all it takes, so within a table this runs on trust; everyone at the table
  is told when a seat is opened somewhere new.
- Closing the page, or **Home screen** in the menu, keeps your seat: the table stays under "Your tables". **Withdraw**
  gives the seat up for good. Nobody takes it over, so a game under way ends there and everyone still at the table
  goes back to the waiting room with the money they had. The last person to withdraw closes the table.
- A game under way is kept for two months after the last visit; any other table for a week.
- Everyone starts with 1,000 coins, and keeps what they have from one game to the next at the same table.
- Point at a pattern in the fan guide to see which of your tiles count towards it.
