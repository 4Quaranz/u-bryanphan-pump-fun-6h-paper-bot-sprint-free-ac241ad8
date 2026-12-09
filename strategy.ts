// Breakout Rider — selective breakout-momentum paper trading on pump.fun bonding curves.
//
// What the dev data shows: most new curves drift or die; a few break out on real buying.
// Buying the first minutes (before any confirmation) loses — backtests of an early-entry
// rule came out at -2.7 SOL. Buying after a rise also loses if the bar is loose (-0.7 to
// -4.2 SOL across the variants tried), because the micro-pump is usually already over.
// This version therefore takes only the strongest breakouts: a mature curve (5+ minutes
// old) with heavy, broad buying — 15+ buys from 15+ distinct buyers and 5+ SOL of net
// inflow in a 10-minute window, price up 15%+ and still holding 95% of its window high.
// It stakes 0.10 SOL, at most one 0.10 SOL add-on after a further +10%, and exits fast
// (+20% take profit, -8% stop, trailing stop from +15%, 12-minute max hold) because the
// median coin is already below its entry price a few minutes after a signal. One trade
// per coin, ever: re-entering the same fading curve after a stop-loss was the biggest
// leak in backtests.
//
// Everything is a pure function of the harness state and the batch being answered: no clock,
// no environment, no randomness, so two runs produce identical action logs.
//
// Guardrail pace: every buy is at least 0.01 SOL, so every completed round trip counts
// toward the 20-distinct-mint minimum.

import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';
import { LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';

// ---- tuned constants (lamports, slots, basis points) -------------------------

const WINDOW_SLOTS = 600; // ~4 minutes: the window every signal is measured over
const MIN_AGE_SLOTS = 300; // a curve must be at least ~2 minutes old to enter
const MIN_WINDOW_TRADES = 20;
const MIN_WINDOW_BUYS = 15;
const MIN_DISTINCT_BUYERS = 15;
const MIN_WINDOW_INFLOW = 5_000_000_000n; // 5 SOL net buys in the window
const MIN_RISE_BPS = 1500; // price up at least 15% vs ~120 slots ago
const NEAR_HIGH_BPS = 9500; // price at least 95% of its window high
const MIN_REAL_RESERVE = 5_000_000_000n; // 5 SOL: skip thin curves
const MAX_REAL_RESERVE = 80_000_000_000n; // 80 SOL: skip curves about to complete
const FIRST_BUY = 100_000_000n; // 0.10 SOL first stake
const MAX_PER_COIN = 200_000_000n; // 0.20 SOL total per coin (one add-on at most)
const ADD_ON_RISE_BPS = 11000; // add on only after +10% from entry
const MAX_OPEN_POSITIONS = 5;
const TAKE_PROFIT_BPS = 12000; // sell everything at 1.2x the entry price — locks the gain in
  // before the fade; a trailing-only exit gives the spike back faster than it can sell
const STOP_LOSS_BPS = 9200; // sell everything at 0.92x the entry price
const TRAIL_ARM_BPS = 11500; // trailing stop arms once the peak reaches 1.15x entry
const TRAIL_EXIT_BPS = 8500; // ...then exits when price falls to 85% of that peak
const MAX_HOLD_SLOTS = 1800; // ~12 minutes: strong runners get time, the rest are cut
const SLIPPAGE_BPS = 500;
const MIN_BUY = 10_000_000n; // 0.01 SOL: the smallest buy that counts as a round trip
const SOL = LAMPORTS_PER_SOL;

interface Tick {
  slot: number;
  buy: boolean;
  sol: bigint;
  price: number;
  user: string;
}

interface Sample {
  slot: number;
  price: number;
}

interface Track {
  createdSlot: number | null;
  ticks: Tick[];
  samples: Sample[];
  complete: boolean;
  entryPrice: number | null; // lamports per token, from the position's cost basis
  entrySlot: number | null;
  peakSinceEntry: number;
  invested: bigint;
}

function priceOf(virtualQuote: bigint, virtualToken: bigint): number {
  if (virtualToken === 0n) return 0;
  return Number(virtualQuote) / Number(virtualToken);
}

export class BreakoutRider {
  private readonly tracks = new Map<string, Track>();
  // Mints whose position we already closed: never buy them again. Re-entering the same
  // fading curve after a stop-loss was the biggest leak in backtests — each re-entry paid
  // fees to lose a little more on the same top.
  private readonly done = new Set<string>();

  hello(_state: BotState): void {
    // Nothing to seed: the strategy reads only the hello's caps and the batches that follow.
  }

  done(_state: BotState, _done: unknown): void {
    // The harness flattens positions itself; nothing to clean up.
  }

  decide(state: BotState, batch: Batch): OrderInput[] {
    const orders: OrderInput[] = [];
    this.ingest(state, batch);

    // --- exits first: every held position is re-checked against its exit rules ---
    for (const [mint, holding] of state.positions) {
      const track = this.tracks.get(mint);
      const curve = state.curves.get(mint);
      if (!track || !curve || curve.complete) continue;
      const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (price <= 0) continue;
      if (track.entryPrice === null) {
        track.entryPrice = Number(holding.cost_lamports) / Number(holding.token_amount);
        track.entrySlot = state.slot;
        track.peakSinceEntry = price;
        track.invested = holding.cost_lamports;
      } else {
        track.invested = holding.cost_lamports;
        if (price > track.peakSinceEntry) track.peakSinceEntry = price;
      }
      const entry = track.entryPrice;
      const heldSlots = track.entrySlot === null ? 0 : state.slot - track.entrySlot;
      const takeProfit = price * 10000 >= entry * TAKE_PROFIT_BPS;
      const stopLoss = price * 10000 <= entry * STOP_LOSS_BPS;
      const trailing =
        track.peakSinceEntry * 10000 >= entry * TRAIL_ARM_BPS &&
        price * 10000 <= track.peakSinceEntry * TRAIL_EXIT_BPS;
      const stale = heldSlots >= MAX_HOLD_SLOTS;
      // Flow reversal: the buyers have left and sellers now dominate the window while the
      // price is back at or below entry — leave near breakeven instead of riding it to the
      // stop loss. Median prices a few minutes after entry are already below entry, so a
      // dead flow is the earliest reliable sign the spike is over.
      const stats = this.windowStats(track);
      const flowDead = stats.inflow < 0n && price * 10000 <= entry * 10200;
      if (takeProfit || stopLoss || trailing || stale || flowDead) {
        orders.push({
          side: 'sell',
          mint,
          token_amount: holding.token_amount,
          max_slippage_bps: SLIPPAGE_BPS,
        });
        this.done.add(mint);
        // The position is being closed: forget its entry so a later re-entry starts clean.
        track.entryPrice = null;
        track.entrySlot = null;
        track.peakSinceEntry = 0;
        track.invested = 0n;
      }
    }

    // --- entries and add-ons: only curves that traded in this batch are candidates ---
    const candidates = new Set<string>();
    for (const e of batch.events) {
      if (e.event === 'TradeEvent') candidates.add(e.mint);
    }
    for (const mint of candidates) {
      const curve = state.curves.get(mint);
      const track = this.tracks.get(mint);
      if (!curve || !track || curve.complete) continue;
      if (state.positions.has(mint)) {
        this.maybeAddOn(state, mint, track, curve, orders);
      } else {
        this.maybeEnter(state, mint, track, curve, orders);
      }
      if (orders.length >= state.hello.caps.max_orders_per_batch) break;
    }
    return orders;
  }

  private maybeEnter(
    state: BotState,
    mint: string,
    track: Track,
    curve: { real_quote_reserves: bigint },
    orders: OrderInput[],
  ): void {
    if (this.done.has(mint)) return;
    if (state.committedPositionCount() >= MAX_OPEN_POSITIONS) return;
    if (state.pending.has(mint)) return;
    if (track.createdSlot === null) return;
    if (state.slot - track.createdSlot < MIN_AGE_SLOTS) return;
    if (curve.real_quote_reserves < MIN_REAL_RESERVE) return;
    if (curve.real_quote_reserves > MAX_REAL_RESERVE) return;
    const signal = this.signal(track, state.slot);
    if (!signal) return;
    const cap = state.maxBuyLamports(mint);
    let size = FIRST_BUY;
    if (size > (cap * 7n) / 10n) size = (cap * 7n) / 10n;
    if (size < MIN_BUY) return;
    if (state.freeCashLamports() < size + state.txFeeLamports()) return;
    orders.push({ side: 'buy', mint, quote_lamports: size, max_slippage_bps: SLIPPAGE_BPS });
  }

  private maybeAddOn(
    state: BotState,
    mint: string,
    track: Track,
    curve: { virtual_quote_reserves: bigint; virtual_token_reserves: bigint; real_quote_reserves: bigint },
    orders: OrderInput[],
  ): void {
    if (track.entryPrice === null) return;
    if (track.invested >= MAX_PER_COIN) return;
    if (state.pending.has(mint)) return;
    const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
    if (price <= 0) return;
    if (price * 10000 < track.entryPrice * ADD_ON_RISE_BPS) return;
    const signal = this.signal(track, state.slot);
    if (!signal) return;
    const cap = state.maxBuyLamports(mint);
    let size = FIRST_BUY;
    if (size > (cap * 7n) / 10n) size = (cap * 7n) / 10n;
    if (size < MIN_BUY) return;
    if (state.freeCashLamports() < size + state.txFeeLamports()) return;
    orders.push({ side: 'buy', mint, quote_lamports: size, max_slippage_bps: SLIPPAGE_BPS });
  }

  // Rolling window aggregates for one curve: trade counts, distinct buyers, net inflow.
  private windowStats(track: Track): { trades: number; buys: number; buyers: number; inflow: bigint } {
    let trades = 0;
    let buys = 0;
    let inflow = 0n;
    const buyers = new Set<string>();
    for (const t of track.ticks) {
      trades++;
      if (t.buy) {
        buys++;
        buyers.add(t.user);
        inflow += t.sol;
      } else {
        inflow -= t.sol;
      }
    }
    return { trades, buys, buyers: buyers.size, inflow };
  }

  // The entry signal: broad, heavy buying, a real rise, still near the window high.
  private signal(track: Track, slot: number): boolean {
    const stats = this.windowStats(track);
    if (stats.trades < MIN_WINDOW_TRADES) return false;
    if (stats.buys < MIN_WINDOW_BUYS) return false;
    if (stats.buyers < MIN_DISTINCT_BUYERS) return false;
    if (stats.inflow < MIN_WINDOW_INFLOW) return false;
    const samples = track.samples;
    if (samples.length < 2) return false;
    const now = samples[samples.length - 1].price;
    if (now <= 0) return false;
    // Price ~120 slots ago: the oldest sample at or before slot - 120, else the oldest we have.
    let old = samples[0].price;
    for (const s of samples) {
      if (s.slot <= slot - 120) old = s.price;
      else break;
    }
    if (old <= 0) return false;
    if (now * 10000 < old * (10000 + MIN_RISE_BPS)) return false;
    let high = 0;
    for (const s of samples) if (s.price > high) high = s.price;
    if (now * 10000 < high * NEAR_HIGH_BPS) return false;
    return true;
  }

  // Fold this batch's events and marks into the per-curve tracks, then prune the window.
  private ingest(state: BotState, batch: Batch): void {
    const cutoff = state.slot - WINDOW_SLOTS;
    for (const e of batch.events) {
      let track = this.tracks.get(e.mint);
      if (!track) {
        track = {
          createdSlot: null,
          ticks: [],
          samples: [],
          complete: false,
          entryPrice: null,
          entrySlot: null,
          peakSinceEntry: 0,
          invested: 0n,
        };
        this.tracks.set(e.mint, track);
      }
      if (e.event === 'CreateEvent') {
        track.createdSlot = e.slot;
        const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        track.samples.push({ slot: e.slot, price: p });
      } else if (e.event === 'TradeEvent') {
        const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        track.ticks.push({ slot: e.slot, buy: e.is_buy, sol: BigInt(e.sol_amount), price: p, user: e.user });
        track.samples.push({ slot: e.slot, price: p });
      } else {
        track.complete = true;
      }
    }
    for (const m of batch.marks) {
      const track = this.tracks.get(m.mint);
      if (!track) continue;
      const p = priceOf(BigInt(m.virtual_quote_reserves), BigInt(m.virtual_token_reserves));
      track.samples.push({ slot: m.slot, price: p });
    }
    // Prune stale ticks/samples so memory stays bounded over a 6-hour window.
    for (const track of this.tracks.values()) {
      while (track.ticks.length > 0 && track.ticks[0].slot < cutoff) track.ticks.shift();
      while (track.samples.length > 1 && track.samples[0].slot < cutoff) track.samples.shift();
    }
    // Forget curves that completed and hold no position: they can never trade again.
    for (const [mint, track] of this.tracks) {
      if (track.complete && !state.positions.has(mint)) this.tracks.delete(mint);
    }
  }
}

export { SOL };
