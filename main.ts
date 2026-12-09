// Early Rider — entrypoint for the Pump.fun 6H Paper Bot Sprint.
//
// The harness speaks agent-fun/replay/v2 over stdin/stdout: it says hello once before the
// first batch of orders, then sends one batch per slot with that slot's events, marks and
// fills, and finally a done message. This file only wires the protocol shim to the strategy;
// all trading logic lives in strategy.ts.
//
// Run it the way the grader does (Node 22.18 or later runs TypeScript as-is):
//   node main.ts
import { runBot } from './vendor/makefun-bot.ts';
import { BreakoutRider } from './strategy.ts';

const rider = new BreakoutRider();

await runBot({
  onHello(state) {
    rider.hello(state);
  },
  onBatch(state, batch) {
    return rider.decide(state, batch);
  },
  onDone(state, done) {
    rider.done(state, done);
  },
});
