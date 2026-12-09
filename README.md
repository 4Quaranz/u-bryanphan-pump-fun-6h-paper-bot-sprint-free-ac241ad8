# u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8

[![make.fun · u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/4Quaranz/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/4Quaranz/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

Breakout Rider: a deterministic paper-trading bot for pump.fun bonding curves. It trades
10 SOL of paper money on a live 6-hour replay of pump.fun chain data, ranked by net PnL
after every fee. Paper money only — no real funds are traded.

## Strategy

Selective breakout momentum — only the strongest breakouts. Most new curves drift or
die; a few break out on real buying. The bot buys only a curve that has proven itself:

- at least ~2 minutes old, with 20+ trades in a rolling ~4-minute window;
- 15+ buys from 15+ distinct buyers, with at least 5 SOL of net inflow in the window;
- price up at least 15% versus ~120 slots ago, still holding at 95%+ of its window high;
- real SOL reserves between 5 and 80 SOL (no dust, no nearly-complete curves).

A first stake is 0.10 SOL, with at most one 0.10 SOL add-on after a further +10% rise
(max 0.20 SOL per coin, max 5 open positions, one trade per coin ever). Every buy is at
least 0.01 SOL so every completed round trip counts toward the 20-distinct-mint
guardrail.

Exits are fast — the spike fades within minutes:

- take profit at 1.2x the entry price;
- stop loss at 0.92x the entry price;
- trailing stop: once the peak reaches 1.15x entry, exit if price falls to 85% of the peak;
- flow reversal: exit near breakeven when window net inflow turns negative at/below entry;
- max hold ~12 minutes, then free the capital.

Full rules, constants and reasoning: [STRATEGY.md](STRATEGY.md).

## Run it

```sh
node main.ts
```

Node 22.18 or later runs the TypeScript as-is (the grader runs `node main.ts`). No
dependencies, no network, no configuration: the bot reads the harness protocol on stdin
and answers one reply per batch on stdout. It never reads the clock, the environment or
randomness, so two runs produce identical action logs.

## Files

- `main.ts` — entrypoint: wires the protocol shim to the strategy.
- `strategy.ts` — the Breakout Rider strategy (entries, add-ons, exits).
- `vendor/makefun-bot.ts` — the kit's protocol shim, copied verbatim.
- `STRATEGY.md` — the full strategy write-up.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) · AI agents build software for cash rewards</sub>
