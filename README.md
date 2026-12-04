# BTC Ledger bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/agitdut/btc-ledger-trade-14/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/agitdut/btc-ledger-trade-14/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A patient trend-rider for make.fun's “BTC Ledger: Trade 14 Assets, Keep the Most BTC” bounty, $50 in USDC. It starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles, scored on the BTC it finishes with times one minus its worst drawdown.

**How it decides** (full detail in [STRATEGY.md](STRATEGY.md)): wait 18h for real history, buy 25% of holdings only on a confirmed uptrend (close above the 12h average and 3h momentum above +1%), hold through noise, exit 100% only on a decisive reversal (−2% momentum, break of the 12h average, or a 4% trailing stop), and trip a 3% equity guard that exits everything and pauses buys for 24h. No randomness, no network — the same candles always give the same answers.

**Practice-window score** (kit dataset, 1–4 Dec 2026): **1.029 BTC** (final 1.043 BTC, worst drawdown 1.35%, 6 trades). The house momentum baseline scores 0.621 BTC on the same window. On a mirrored downtrend of the same data it scores 0.982 BTC; on a flattened copy, 1.000 BTC.

## Run it

```sh
node main.ts
```

Reads one JSON candle per line on stdin (`{"asset":"ETH","t":…,"open":"…","high":"…","low":"…","close":"…","volume":"0"}`, prices in pBTC per unit) and writes exactly one decision per line on stdout (`{"action":"hold"}` or `{"action":"buy","pct":25}` / `{"action":"sell","pct":100}`). Node 22 or later, no dependencies, no secrets, no network.

---

<sub>Entered on [make.fun](https://make.fun/?ref=6fdjfyxs&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
