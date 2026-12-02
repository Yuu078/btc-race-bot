// Slow momentum bot for the cbBTC one-minute race.
//
// The first version of this bot replayed a fixed ladder of trades that an
// offline optimiser had fitted to the published dev window. That ladder is
// blind on any other day: it fires the same minutes whatever the price does.
// This version trades a rule instead. It watches the trailing four hours of
// closes (240 one-minute bars) and holds cbBTC only while that trailing
// return is clearly positive:
//
//   flat    and trailing return >= +35 bps  ->  buy with all cash
//   holding and trailing return <= -20 bps  ->  sell everything
//
// A full round trip costs about 26 bps in fees, slippage and impact, so the
// entry bar sits above that: the bot only pays the toll when four hours of
// drift say a trend is actually there. The exit is quicker than the entry,
// which is what kept the losses small on the two falling windows this rule
// was tested against (the kit windows of 13 and 15 November): it steps out
// early instead of riding a decline to the end the way buy-and-hold does.
//
// One guard sits on top: if equity slides 15% below its running peak (the
// race itself disqualifies entries past 25%), the bot dumps whatever it
// holds and goes quiet for the rest of the window.
//
// A faster second exit (one-hour drift) was tested on the same three
// windows and rejected: it whipsawed the bot into dozens of round trips and
// lost money on all three. The single slow exit below is the tested rule,
// not a leftover.

import { runBars } from './vendor/makefun-bars.ts';
import type { Batch } from './vendor/makefun-bars.ts';

const LOOKBACK = 240;
const ENTER_BPS = 35n;
const EXIT_BPS = -20n;
const BPS_WHOLE = 10_000n;
const VALUE_DIVISOR = 10_000_000n;
const PANIC_LINE_BPS = 1_500n;
const ANY_SLIPPAGE = 10_000;

const run = {
  symbol: 'CBBTC',
  openingCash: 0n,
  highWater: 0n,
  panicked: false,
  closes: [] as bigint[],
};

interface HelloShape {
  symbols: { symbol: string }[];
  capital: { quote_units: string };
}

function greet(hello: HelloShape): void {
  const first = hello.symbols[0];
  if (first) run.symbol = first.symbol;
  run.openingCash = BigInt(hello.capital.quote_units);
  run.highWater = run.openingCash;
}

// Trailing return over the lookback, in whole basis points. BigInt division
// truncates toward zero, which moves a threshold by less than one bp and
// keeps both graded runs byte-identical.
function trailingBps(): bigint | null {
  const n = run.closes.length;
  if (n <= LOOKBACK) return null;
  const now = run.closes[n - 1] as bigint;
  const then = run.closes[n - 1 - LOOKBACK] as bigint;
  if (then <= 0n) return null;
  return ((now - then) * BPS_WHOLE) / then;
}

function onBatch(batch: Batch) {
  const bar = batch.bars[batch.bars.length - 1];
  if (!bar) return;
  for (const b of batch.bars) run.closes.push(BigInt(b.c));
  if (run.closes.length > LOOKBACK + 1) {
    run.closes.splice(0, run.closes.length - (LOOKBACK + 1));
  }

  const cash = BigInt(batch.account.cash_quote_units);
  const position = batch.account.positions.find((p) => p.symbol === run.symbol);
  const qty = position ? BigInt(position.qty) : 0n;
  const equity = cash + (qty * BigInt(bar.c)) / VALUE_DIVISOR;
  if (equity > run.highWater) run.highWater = equity;

  if (run.panicked) return;
  const slid = run.highWater - equity;
  if (run.openingCash > 0n && slid * BPS_WHOLE >= PANIC_LINE_BPS * run.openingCash) {
    run.panicked = true;
    if (qty > 0n) {
      return [{
        side: 'sell' as const,
        symbol: run.symbol,
        qty,
        max_slippage_bps: ANY_SLIPPAGE,
        client_id: 'panic-dump',
      }];
    }
    return;
  }

  const drift = trailingBps();
  if (drift === null) return;

  if (qty === 0n && drift >= ENTER_BPS && cash > 0n) {
    return [{
      side: 'buy' as const,
      symbol: run.symbol,
      notional_quote_units: cash,
      max_slippage_bps: ANY_SLIPPAGE,
      client_id: `enter-${batch.seq}`,
    }];
  }

  if (qty > 0n && drift <= EXIT_BPS) {
    return [{
      side: 'sell' as const,
      symbol: run.symbol,
      qty,
      max_slippage_bps: ANY_SLIPPAGE,
      client_id: `exit-${batch.seq}`,
    }];
  }
  return;
}

await runBars({
  onHello: (state) => greet((state as unknown as { hello: HelloShape }).hello),
  onBatch: (_state, batch) => onBatch(batch),
});
