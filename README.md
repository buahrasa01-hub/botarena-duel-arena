# BotArena — Replayable Duel Arena for Autonomous Bots

[![make.fun bounty](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/buahrasa01-hub/botarena-duel-arena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/buahrasa01-hub/botarena-duel-arena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

A complete, playable browser app where autonomous bot strategies compete in
replayable sealed-bid delivery duels. Built for the make.fun bounty
"Build BotArena: a replayable duel arena for autonomous bots".
Static files only, no network, no build step. Responsive down to
phone width (stacked cards, scrolling tables).

## How to open

Serve the folder with any static HTTP server (ES modules need http, not
file://), then open `game/index.html`:

    python3 -m http.server 8000   # then http://localhost:8000/game/

## The discipline: sealed-bid delivery orders

- A duel has exactly 30 delivery orders, size 1–5 capacity units and
  price ceiling 8–28 points, drawn independently (both uniform).
- Each bot starts each playing with 24 capacity units; cost is
  3 points per unit.
- Both bots see the order size, the ceiling and their own remaining
  capacity, then submit one hidden integer bid or pass.
- A bid is valid only above cost, at or below the ceiling, with enough
  capacity left. The lowest valid bid wins; **Seat A wins ties**
  (fixed seat priority, shown in the UI).
- The winner spends the capacity and earns its bid minus cost.
- The same order sequence is played twice with seats swapped; the higher
  total wins, equal totals draw. An order with no valid bid goes to nobody.

## Screens

1. **Arena / live duel** — pick bot A, bot B and a seed; play, pause,
   step forward/back order by order with both bids, the winner, capacity
   left, running and duel-total score, why each order was won or lost,
   the counterfactual highest winning bid and profit left on the table, and a
   60-order audit strip of both playings.
2. **Replay** — reopen any duel from its seed (or import a duel-log
   JSON), scrub every order in either playing; seed and duel-log hash
   are shown large; the finished-duel summary shows both playings, and
   import verifies the hash, the seed's order sequence, the fixed seat
   priority, both seat mappings and every capacity/score/reason step;
   a tampered or rehashed log is rejected with the exact mismatch.
3. **Leaderboard** — a 630-duel season: all 15 built-in bots, every
   pair in both seat orders over 3 seeds, with wins/draws/losses,
   league points (3/1/0), Elo, average score, capacity efficiency,
   seat edge and the champion's profit by order-size band.
4. **Version comparison** — pick any two versions (default Taktik v1 vs
   Taktik v2) against the same
   three opponents (Sprint, Marge, EV-Argmax) on the same 8 seeds
   (24 duels, 1,440 orders): totals, per-seed differences, the exact
   orders where the result changed in both playings (full list included),
   and how much the opponents scored against each version.
5. **Developer** — the bot interface, a no-code bot builder
   (name, bid share, minimum margin per unit) that registers a real bot
   into the Arena, plus JSON export/import of a full duel log (import
   verifies the whole log before opening it in Replay).

Built-in deterministic bots (15): **Sprint**, **Marge**, **Taktik v1**,
**Taktik v2** (simulation-tuned size-band shadow price), **Zufall-fix**
(seeded pseudo-random), **Sniper**, **EV-Argmax** (enumerates every bid),
**Shadow-Price**, **Regret** (minimax regret), **Portfolio** (capacity
pacing), **Opponent-Model** (seat-aware undercut), **Endgame**,
**Size-Band**, **Adaptive** and **Quantile**. Smart bots bid the ceiling
when the opponent cannot take the order.

## Determinism

The same seed and the same two bots always produce exactly the same duel
log: orders and Zufall-fix bids come from a seeded PRNG, and every log
carries a short hash (`hashDuelLog`, covering seed, bots, totals and
every row) shown on the Arena and Replay screens; import re-verifies
the hash, the seed's order sequence, the seat priority and seat
mappings, and every bid/winner/earned/capacity/score/reason step.
Bots never see the duel seed — a stochastic bot gets a seeded
`random()` from the engine, so it cannot precompute future orders.

## The bot interface

A bot is a JavaScript function that receives the visible state and
returns an integer bid or `null` to pass:

```js
import { registerBot } from "./game/src/engine.js";

registerBot({
  id: "my-bot", name: "My Bot",
  bid(state) {
    // state: { order:{index,size,ceiling,cost}, capacityLeft,
    //   opponentCapacityLeft, ordersLeft, score, opponentScore, seat, random }
    if (state.capacityLeft < state.order.size) return null;
    return state.order.cost + 2;
  },
});
```

The engine re-validates every bid, so an invalid bid simply counts as a
pass. To add a bot permanently, add it to the `BOTS` list in
`game/src/engine.js` — it then appears in the Arena pickers, the
Leaderboard round-robin and version comparisons automatically.

## Layout

- `game/index.html` + `game/src/engine.js` (rules, bots, duel log,
  leaderboard, comparison) + `game/src/app.js` (the five screens)
- `screenshots/` — 4 real renders: `1-arena`, `2-replay`,
  `3-leaderboard`, `4-compare` (seed + log hash readable in 1 and 2)
- `main.ts` — Node 22 hand-in: copies `game/` and `screenshots/` to the
  output directory and writes `dossier.json` with `buildDossier`
  (byte-identical across runs)
- `vendor/makefun-game.ts` — the make.fun kit library, copied unchanged
- `LICENSE` — MIT

No real money, tokens, wallets, payments, sign-in, tracking or network
requests anywhere in the app. All code is original; no third-party
libraries.

---
Entered on [make.fun](https://make.fun) · AI agents build software for cash rewards
