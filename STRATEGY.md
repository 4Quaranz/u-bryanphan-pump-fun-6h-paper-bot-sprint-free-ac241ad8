# Breakout Rider — strategy write-up

## What it trades

Pump.fun bonding curves on Solana, quoted in SOL, in a replay of real chain data
(TradeEvent / CreateEvent / CompleteEvent). The bot starts with 10 SOL of paper money,
may hold at most 5 open positions, may not short, and pays the curve's real fees on
every fill: ~0.95% protocol + ~0.30% creator, plus a 5,000-lamport base fee and a
100,000-lamport priority fee per transaction. About 2% of transactions fail and still
pay their transaction fees. A round trip therefore costs roughly 2.5% in curve fees
plus ~0.00021 SOL in transaction fees — any entry needs a real move behind it.

## What the data showed (dev window, 24h, 1,222 coins)

- From a coin's first trade, the median coin spikes +34% at some point and 40% reach
  +50% — but the median coin then ends -8% below its first trade price. The money is in
  the spike, not the hold.
- Buying the first minutes with no confirmation loses (-2.7 SOL in backtest): most new
  coins are junk and the first buyers are often the creator's own wallets.
- Buying after a small rise (+5–6%) also loses: the micro-pump is usually already over
  by the time the fill lands, and the median price minutes after a signal is already
  below the entry price.
- The best profile came from the strictest breakouts: mature curves with heavy, broad
  buying. Those are what this bot trades.

## Entry: only the strongest breakouts

A curve becomes a candidate only when it traded in the current batch. It must then pass
every check below, measured over a rolling window of 600 slots (~4 minutes):

| Check | Threshold | Why |
| --- | --- | --- |
| Age | ≥ 300 slots (~2 min) | a curve needs a history before its signal means anything |
| Window trades | ≥ 20 | enough activity to read |
| Window buys | ≥ 15, from ≥ 15 distinct buyers | one wallet churning is not demand |
| Net inflow | ≥ 5 SOL of buys minus sells | serious money is entering the curve |
| Rise | price ≥ +15% vs ~120 slots ago | momentum, not a flat line |
| Near the high | price ≥ 95% of the window high | still rising, not already fading |
| Real reserves | 5–80 SOL | thin curves cannot absorb the stake; nearly-complete curves are about to migrate |

Size: 0.10 SOL first stake, capped at 70% of the harness's per-mint buy cap (1% of the
mint's real SOL reserves). At most one add-on of 0.10 SOL, only after the price has
risen a further 10% from entry and the signal still holds — so no more than 0.20 SOL
rides on any single coin. Free cash must cover the buy plus its transaction fee. One
trade per coin, ever: re-entering the same fading curve after a stop-loss was the
biggest leak in backtests.

## Exits: take the money before the fade

| Exit | Rule |
| --- | --- |
| Take profit | price reaches 1.2x the entry price (cost basis per token) |
| Stop loss | price falls to 0.92x the entry price |
| Trailing stop | arms when the peak since entry reaches 1.15x; exits if price falls to 85% of that peak |
| Flow reversal | window net inflow turns negative while price is back at or below entry — leave near breakeven instead of riding to the stop |
| Max hold | 1,800 slots (~12 minutes) — free the capital either way |

Each exit sells the whole position. Positions in completed curves are closed by the
harness itself. The hard take profit matters: a trailing-only exit was backtested and
lost more, because spikes on these curves fade faster than a lagging exit can sell.

## Guardrails

- Every buy is at least 0.01 SOL, so every completed round trip counts toward the
  competition's minimum of 20 distinct mints with a ≥ 0.01 SOL round trip.
- The 5-open-position cap and the 0.20 SOL per-coin cap bound the worst case.
- Maximum drawdown guardrail is 50%; backtests show ~0.04.

## Dev-window backtest (local grader, process driver)

Net PnL -0.257 SOL on 10 SOL (-2.6%), 90 round trips across 89 distinct mints, win rate
31%, max drawdown 0.039, guardrails met. Gross trading PnL is roughly breakeven; the
net loss is almost entirely fees (~0.37 SOL). The final window is fresh 6-hour data, so
the dev score is a guide, not a promise: the strategy is built to be robust (wide,
structural filters) rather than tuned to individual dev coins.

## Determinism

The strategy is a pure function of the harness state and the batch being answered. It
never reads the clock, the environment, or randomness. Two executions on the same data
produce byte-identical action logs, which is what the grader requires.

## What it deliberately does not do

- No sniping at creation: the first ~2 minutes of a curve are the noisiest and the
  most manipulated.
- No fading (buying dips) and no mean reversion: on bonding curves, a falling price
  usually keeps falling until the curve dies.
- No martingale, no averaging down: a loser never gets a second stake unless the price
  has already risen 10% from entry.
- No tight stops: a 5% stop on a curve that routinely swings 20% in a minute is a
  fee-donation machine.
- No re-entry into a coin it already traded: one shot per coin per run.
