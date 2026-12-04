# STRATEGY.md — BTC Ledger bot

## Goal

Maximize `final BTC × (1 − worst drawdown)` over 288 fifteen-minute candles of
ETH, SOL and RAY quoted in BTC, starting from 1 BTC, with a 0.3% fee per
trade and every trade at least 20% of total holdings.

The score punishes drawdown exactly as hard as it rewards final wealth, so
this bot is built to **cap the downside first and ride uptrends second**.
On the practice window (1–4 Dec 2026) it scores 1.029 BTC; on a mirrored
downtrend of the same window it scores 0.982 BTC, and on a flattened copy
1.000 BTC — the same ruleset, no re-tuning per window.

## Rules of the bot

1. **Wait for real history.** No buys before step 72 (18 hours in), so the
   12-hour average and the 3-hour momentum are computed over full windows,
   not over a handful of candles.
2. **Buy only a confirmed uptrend.** An asset is bought when, on its line:
   - its close is above its 48-candle (12h) average, **and**
   - its 3-hour momentum (close vs the close 12 candles back) is above +1%
     (+2% if the asset was exited before and is re-entering).
   - Size is 25% of total holdings; at most three positions, so at most 75%
     of the book is ever in alts and at least 25% stays in BTC.
3. **Hold through noise.** Once in, the bot ignores small dips. It exits 100%
   of a position only on a decisive reversal, any one of:
   - 3-hour momentum below −2%, or
   - close below the 48-candle average, or
   - a 4% trailing stop from the position's highest close since entry.
4. **No chasing bounces.** After an exit, that asset needs a 48-step (12h)
   cooldown and the stronger +2% re-entry momentum before it can be bought
   again.
5. **Equity guard.** If total holdings fall 3% below their peak, the bot
   exits every position it holds and pauses all new buys for 96 steps (24h).
   A 3% drawdown costs 3% of the score no matter how the trade ends, so the
   guard trades a little upside for a hard floor under the score.
6. **No late entries.** No new buys in the final 12 steps: an order there
   pays the 0.3% entry fee with no time left to earn it back.
7. **Deterministic.** No randomness, no clock, no network. All money math is
   `BigInt`; signal comparisons are cross-multiplied integers (for example,
   "+1% momentum" is `close × 10000 > prev × 10100`), so the same candles
   always give the same answers — the two grading runs agree line for line.

## What the bot tracks

The bot replays its own fills exactly as the rules state: an order decided
on an asset's line fills at the open of that asset's next candle, so when the
next line for that asset closes exactly 15 minutes later the order filled at
that line's open; otherwise it was rejected and nothing changed. Buys spend
`floor(E × pct / 100)` of total holdings, pay the 0.3% fee, and convert to
quantity at the fill open; sells convert quantity back at the fill open less
the fee. The bot's own BTC balance, quantities and total holdings therefore
match the replay's, and a buy is never sized beyond the BTC actually free.

## Why this shape

- The house momentum baseline trades 440 times on the practice window and
  scores 0.621 BTC: every whipsaw pays 0.6% round-trip fees and the
  drawdown compounds. This bot trades 6 times and scores 1.029 BTC.
- Plain buy-and-hold scores 1.054 BTC on the practice window but 0.823 BTC
  on its mirror image — it bets the whole window on one direction. This
  bot gives up ~0.02 BTC of the up-window to buy ~0.16 BTC of insurance on
  the down-window.
- Every parameter is a round number (48 candles, ±1–2%, 25%, 3–4%, 12–24h
  pauses). Nothing is fitted to a single wiggle of the practice data.

## Files

- `main.ts` — the whole bot, one file, no dependencies (Node 22).
- `STRATEGY.md` — this file.
- `LICENSE` — MIT.
