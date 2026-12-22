# botarena-replayable-duel-arena

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/shinobu00013/botarena-replayable-duel-arena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/shinobu00013/botarena-replayable-duel-arena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

**BotArena** is a replayable duel arena for autonomous bots. Two bot strategies bid
blind (sealed-bid) on 30 delivery orders; the same order sequence is then played again
with the seats swapped. Every duel is fully deterministic — the same seed and bot pair
always produce the identical duel log, proven by a short log hash shown in the app.

## Run it

No build step, no network, no dependencies. Serve the `game/` folder with any static
server and open it in desktop Chrome:

```sh
node serve.ts
# then open http://localhost:8080
```

(`game/index.html` is the entry point; it loads only files inside `game/`.)

## The duel rules

- A duel is exactly **30 orders**, played **twice** with seats swapped; each bot starts
  each playing with **24 capacity units**.
- Each order needs **1–5 capacity units** and pays at most its **ceiling (8–28 points)**.
  Fulfilling it costs **3 points per unit**.
- On each order both bots see the size, the ceiling and their own remaining capacity,
  then secretly submit one **integer bid or pass**.
- A bid is valid only if **cost < bid ≤ ceiling** and the bot has enough capacity.
  The **lowest valid bid wins**; equal bids go to **seat 0** (fixed priority, shown in
  the app — the seat swap means each bot holds it once). An order with no valid bid
  goes to nobody.
- The winner spends the capacity and earns **bid − cost**. Higher total over both
  playings wins the duel; equal totals are a draw.

## Screens

1. **Arena** — pick bot A, bot B and a seed; play / pause / step forward / step back
   order by order. Both sealed bids reveal together, with capacity bars and pips,
   running score, a margin-per-order chart, an order strip for both playings, and a
   plain-language "why that order went the way it did" for every reveal.
2. **Replay** — reopen any finished duel from its seed, scrub or step through all 60
   orders, read why each was won/lost/unfilled, and check the seed + log hash
   (recomputed live; a mismatch is flagged).
3. **Leaderboard** — round-robin over all built-in bots (every ordered pair; each duel
   already swaps seats halfway): W/D/L, league points (3/1/0), average score, score
   diff, form dots, and a head-to-head matrix.
4. **Version comparison** — bot version X vs Y against the same three opponents on the
   same seed: score deltas per opponent plus the full list of orders whose outcome
   changed, so a version's effect is separated from the draw.
5. **Developer** — the bot interface, a register-your-own-bot playground, and JSON
   export/import of the full duel log (import re-verifies the hash and refuses a
   tampered log).

## Built-in bots

Seven deterministic reference bots: **Sprint** (volume, thin margins), **Marge**
(keeps 55% of the margin room), **Taktik v1.0** (scarcity pricing), **Taktik v2.0**
(scarcity + opponent shading + endgame capacity dump — compare it against v1),
**Knauser** (only rich margin-per-unit orders), **Endspurt** (hoards, then sprints),
and **Zufall-fix** (seeded pseudo-random margins that replay exactly).

## The bot interface

A bot is one JavaScript function. On every order the engine calls it with everything
that bot may see — never the opponent's bid — and it returns one integer bid, or
`null` to pass:

```js
function bid(view) {
  // view = { orderIndex, ordersTotal: 30, ordersRemaining,
  //          size, ceiling, cost, capacity, score, seat, half, history }
  if (view.capacity < view.size) return null;
  return view.cost + 2;
}
```

### Adding your own bot

Add a factory entry to the `BOTS` list in `game/src/bots.js` (id, name, version,
colour, tagline, and `create(context)` returning the `bid` function). It then appears
in every picker, the league and the comparison automatically. Keep it deterministic —
seed any randomness from the duel seed, as Zufall-fix does — or replays will not
reproduce. You can also prototype a bot without touching the source on the
**Developer** screen.

## Layout & tests

- `game/` — the static app (`index.html`, `src/engine.js`, `src/bots.js`,
  `src/app.js`, `src/style.css`). The engine is pure and DOM-free; the UI and the
  tests run the exact same module.
- `screenshots/` — real captures of the running app (arena, replay, leaderboard,
  version comparison).
- `main.ts` — hands `game/` + `screenshots/` in and writes the dossier.
- `test/engine.test.mjs` — headless checks (determinism, bid validation, seat swap,
  league points, export/import round-trip): `node test/engine.test.mjs`.

## License

MIT — see [LICENSE](LICENSE). No third-party libraries are used.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
