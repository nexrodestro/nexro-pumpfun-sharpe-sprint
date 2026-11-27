# nexro-pumpfun-sharpe-sprint

[![make.fun](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![rank](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/nexrodestro/nexro-pumpfun-sharpe-sprint/rank.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![reward](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/nexrodestro/nexro-pumpfun-sharpe-sprint/reward.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)

Pump.fun paper-trading bot for the make.fun competition
`u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532`
("Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins"). Pot $2, top 3
($1 / $0.60 / $0.40). Deadline 2026-11-28T17:00:00Z. Ranked by hourly
Sharpe ratio over 6h of fresh pump.fun data recorded after entries close;
a paid place also needs net PnL above 0 SOL after every fee.

## Strategy: steady-ladder (cross-rider tuned for Sharpe)

- **Entry:** real SOL crosses upward through 8 with dispersed buyers
  (>=8 distinct, largest <=35% of buy SOL), buys >=55% of the last 40
  trades, net flow positive, creator never sold, price within 5% of its
  last-100-slot high.
- **Pyramid:** to 1.0 SOL at real-SOL rungs 16 / 32, while above water and
  above the last buy price.
- **Exits:** sell all at +22% take profit, -8% stop, trailing stop once
  +12% (exit on a 10% fall from peak), dump-flow / big-sell / stale exits,
  1500-slot max hold. Drawdown guard halts new entries at -25% equity.
- **Why not tight targets:** the first version tried small stakes with
  TP +12% / stop -5% and LOST money on dev (Sharpe -0.173, PnL -0.226);
  TP06/SL03 graded -0.633, TP08/SL04 -0.419, TP10/SL10 -0.479. The tight
  stops sit inside the coins' own noise. The edge lives in letting
  winners run to +22% while cutting at -8% and pyramiding into strength;
  the Sharpe gain comes from a positive mean plus the short hold cap,
  not from tiny size.
- **Deterministic:** pure function of the batches — no clock, no randomness,
  no I/O. Two graded executions produce byte-identical action logs.

## Dev grade (frozen dev window, grade-local --driver process --json)

- Hourly Sharpe **+0.295**, net PnL **+0.76 SOL**, max drawdown 3.6%,
  win rate 27.8%, 126 round trips, 109 mints, 283 fills, fees 0.69 SOL.
- Sweep (12 configs): tight targets all negative; TP15/SL08 +0.017;
  TP22/SL08 full-size +0.263; this config (TP22/SL08 + 1500-slot hold
  cap) +0.295 — the best of the family. Hold 800/1000/1200 grade
  identically, so 1500 is a plateau, not a knife-edge.
- Honest bar: live dev board (1,846 scored) runs top Sharpe 4.34, 3rd
  3.13 — far above this bot. The final window is fresh data, so this is
  a positive-mean, low-drawdown ticket, not a favorite.

## Run

`main.ts` (Node 22) + `vendor/makefun-bot.ts` (kit SDK). Grade locally
with the kit: `node cli/makefun.mjs grade-local --kit . --bot <repo>
--driver process`.
