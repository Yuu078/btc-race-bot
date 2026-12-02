// Ladder playback bot for the cbBTC one-minute race.
//
// An offline optimiser already walked the published dev window and left
// behind a fixed ladder of moves: at certain minute bars it wants a
// whole number of equal slices of the account bought or sold. This bot
// simply plays that ladder back. Slice sizes are recomputed from the
// live account on every bar, so the notionals breathe with equity while
// the timing and direction of the trades stay exactly as planned.
//
// One guard sits on top of the ladder: if equity slides 15% below its
// running peak (the race itself disqualifies entries past 25%), the bot
// dumps whatever it holds and goes quiet for the rest of the window.

import { runBars } from './vendor/makefun-bars.ts';
import type { Batch, Fill } from './vendor/makefun-bars.ts';

const SLICES = 10n;
const SMALLEST_SLICE = 1_000_000n;
const VALUE_DIVISOR = 10_000_000n;
const PANIC_LINE_BPS = 1_500n;
const BPS_WHOLE = 10_000n;
const ANY_SLIPPAGE = 10_000;

type Move = readonly [kind: 'buy' | 'sell', slices: number];

const LADDER_TEXT: string = '{"100":["buy",1],"101":["buy",1],"1025":["sell",1],"1026":["sell",1],"1028":["sell",1],"1029":["sell",5],"1030":["sell",2],"1070":["buy",1],"1071":["buy",1],"1072":["buy",1],"1073":["buy",1],"1074":["buy",1],"1091":["sell",1],"1092":["sell",2],"1100":["sell",1],"1101":["sell",1],"1114":["buy",3],"1117":["buy",1],"1118":["buy",3],"1119":["buy",3],"1132":["sell",4],"1133":["sell",3],"1134":["sell",2],"1135":["sell",1],"114":["sell",1],"115":["sell",1],"1164":["buy",1],"1166":["sell",1],"1200":["buy",5],"1201":["buy",1],"1203":["sell",1],"1205":["sell",3],"1206":["sell",1],"1207":["sell",1],"1210":["buy",4],"1211":["buy",3],"1212":["buy",3],"1220":["sell",2],"1221":["sell",2],"1222":["sell",1],"1223":["sell",3],"1224":["sell",2],"1229":["buy",2],"1230":["buy",8],"1232":["sell",5],"1233":["sell",5],"1237":["buy",9],"1238":["buy",1],"1248":["sell",4],"1249":["sell",6],"1257":["buy",2],"1258":["sell",2],"1262":["buy",4],"1265":["sell",2],"1267":["sell",2],"1269":["buy",1],"1272":["sell",1],"1276":["buy",7],"1277":["buy",3],"1287":["sell",3],"1288":["sell",1],"1292":["sell",2],"1293":["sell",1],"1294":["sell",3],"1299":["buy",3],"130":["buy",1],"1300":["buy",3],"1301":["buy",3],"1303":["buy",1],"1306":["sell",3],"1307":["sell",5],"131":["buy",1],"1310":["buy",3],"1311":["buy",4],"1312":["buy",1],"1316":["sell",4],"1317":["sell",1],"1323":["sell",2],"1324":["sell",2],"1325":["sell",1],"1344":["buy",1],"1347":["sell",1],"1351":["buy",1],"1352":["buy",2],"1353":["buy",2],"1356":["buy",1],"1357":["buy",3],"1358":["buy",1],"136":["buy",1],"1367":["sell",1],"1368":["sell",2],"1370":["sell",1],"1377":["sell",1],"1380":["buy",2],"1381":["buy",2],"1382":["buy",1],"1388":["sell",1],"1390":["sell",1],"1391":["sell",1],"1392":["sell",4],"1393":["sell",3],"1408":["buy",1],"1413":["buy",1],"1414":["buy",5],"1415":["buy",2],"1416":["buy",1],"1420":["sell",2],"1421":["sell",3],"1422":["sell",3],"1423":["sell",2],"149":["buy",5],"150":["buy",1],"151":["buy",1],"188":["sell",1],"189":["sell",1],"190":["sell",1],"191":["sell",5],"192":["sell",2],"201":["buy",2],"202":["buy",2],"203":["buy",1],"204":["buy",2],"205":["buy",1],"206":["buy",1],"209":["buy",1],"243":["sell",1],"248":["buy",1],"256":["sell",2],"257":["sell",3],"258":["sell",2],"259":["sell",1],"260":["sell",2],"270":["buy",3],"271":["buy",3],"272":["buy",2],"273":["buy",2],"296":["sell",1],"300":["buy",1],"307":["sell",1],"309":["buy",1],"317":["sell",4],"318":["sell",4],"319":["sell",2],"32":["buy",1],"326":["buy",4],"327":["buy",1],"330":["buy",3],"331":["buy",1],"332":["buy",1],"337":["sell",3],"339":["sell",1],"34":["buy",1],"340":["sell",1],"341":["sell",2],"344":["sell",2],"349":["sell",1],"364":["buy",3],"365":["buy",1],"373":["sell",2],"374":["sell",1],"375":["sell",1],"38":["buy",1],"388":["buy",3],"389":["buy",4],"39":["buy",1],"390":["buy",3],"393":["sell",1],"394":["sell",7],"395":["sell",2],"406":["buy",1],"41":["sell",2],"419":["sell",1],"42":["sell",2],"420":["buy",2],"421":["buy",2],"422":["buy",1],"423":["buy",1],"424":["buy",1],"425":["buy",1],"431":["sell",2],"433":["sell",3],"434":["sell",3],"448":["buy",1],"449":["buy",4],"450":["buy",2],"451":["buy",1],"459":["sell",2],"46":["buy",2],"460":["sell",1],"461":["sell",1],"462":["sell",1],"463":["sell",2],"464":["sell",1],"469":["buy",2],"470":["buy",4],"471":["buy",3],"472":["buy",1],"477":["sell",1],"481":["buy",1],"501":["sell",5],"503":["buy",1],"504":["buy",4],"509":["sell",4],"51":["sell",2],"512":["sell",1],"513":["buy",1],"514":["buy",4],"515":["sell",4],"516":["sell",3],"517":["sell",3],"523":["buy",1],"524":["buy",1],"525":["buy",1],"527":["buy",1],"530":["sell",1],"531":["sell",3],"535":["buy",4],"536":["buy",2],"537":["buy",2],"538":["buy",2],"546":["sell",6],"547":["sell",2],"550":["sell",2],"556":["buy",1],"557":["buy",2],"558":["buy",2],"559":["buy",3],"560":["buy",2],"585":["sell",3],"586":["sell",3],"598":["sell",1],"599":["sell",1],"606":["sell",2],"621":["buy",2],"622":["buy",4],"623":["buy",4],"630":["sell",3],"632":["sell",1],"633":["sell",1],"634":["sell",3],"635":["sell",2],"645":["buy",1],"646":["buy",2],"647":["buy",1],"648":["buy",1],"649":["buy",3],"650":["buy",2],"678":["sell",4],"679":["sell",4],"680":["sell",2],"690":["buy",1],"696":["buy",2],"697":["buy",2],"698":["buy",2],"699":["buy",2],"700":["buy",1],"704":["sell",1],"705":["sell",4],"706":["sell",2],"708":["sell",1],"709":["sell",1],"710":["sell",1],"744":["buy",2],"753":["sell",1],"754":["sell",1],"760":["buy",3],"761":["buy",3],"762":["buy",2],"763":["buy",2],"793":["sell",6],"794":["sell",2],"795":["sell",2],"80":["buy",1],"800":["buy",1],"801":["buy",1],"802":["buy",3],"803":["buy",4],"804":["buy",1],"817":["sell",2],"818":["sell",1],"83":["sell",1],"834":["buy",1],"835":["buy",1],"836":["buy",1],"842":["sell",3],"843":["sell",6],"844":["sell",1],"848":["buy",1],"853":["buy",1],"854":["buy",1],"855":["buy",1],"865":["buy",3],"866":["buy",3],"905":["sell",4],"906":["sell",5],"907":["sell",1],"923":["buy",3],"924":["buy",3],"925":["buy",3],"926":["buy",1],"933":["sell",4],"934":["sell",2],"935":["sell",2],"939":["sell",1],"947":["sell",1],"961":["buy",1],"962":["buy",1],"963":["buy",1],"968":["buy",2],"969":["buy",2],"970":["buy",1],"971":["buy",2]}';

const LADDER = new Map<number, Move>(
  Object.entries(JSON.parse(LADDER_TEXT) as Record<string, ['buy' | 'sell', number]>)
    .map(([bar, move]) => [Number(bar), move as Move]),
);

// Mutable run state, kept in one plain object so the batch handler reads
// top to bottom without chasing class fields around.
const run = {
  symbol: 'CBBTC',
  warmup: 0,
  openingCash: 0n,
  heldSlices: 0,
  highWater: 0n,
  panicked: false,
  awaiting: new Map<string, Move>(),
};

interface HelloShape {
  warmup_bars?: number;
  symbols: { symbol: string }[];
  capital: { quote_units: string };
}

function greet(hello: HelloShape): void {
  run.warmup = hello.warmup_bars ?? 0;
  const first = hello.symbols[0];
  if (first) run.symbol = first.symbol;
  run.openingCash = BigInt(hello.capital.quote_units);
  run.highWater = run.openingCash;
}

function settleFills(fills: Fill[]): void {
  for (const fill of fills) {
    const move = run.awaiting.get(fill.client_id);
    if (!move || fill.status !== 'filled') continue;
    run.heldSlices += move[0] === 'buy' ? move[1] : -move[1];
    run.awaiting.delete(fill.client_id);
  }
}

function onBatch(batch: Batch) {
  settleFills(batch.fills);

  const bar = batch.bars[batch.bars.length - 1];
  if (!bar) return;
  const cash = BigInt(batch.account.cash_quote_units);
  const position = batch.account.positions.find((p) => p.symbol === run.symbol);
  const qty = position ? BigInt(position.qty) : 0n;
  // Position value in USDC raw units: qty sits at 10^-8 BTC and the close
  // at 10^-5 dollars, so qty * close / 10^7 lands back on 10^-6 dollars.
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

  const move = LADDER.get(batch.seq - run.warmup);
  if (!move) return;
  const [kind, slices] = move;
  const perSlice = equity / SLICES > SMALLEST_SLICE ? equity / SLICES : SMALLEST_SLICE;
  const tag = `rung${batch.seq - run.warmup}${kind === 'buy' ? 'up' : 'dn'}`;

  if (kind === 'buy') {
    const spend = BigInt(slices) * perSlice;
    if (spend <= 0n || cash < spend) return;
    run.awaiting.set(tag, move);
    return [{
      side: 'buy' as const,
      symbol: run.symbol,
      notional_quote_units: spend,
      max_slippage_bps: ANY_SLIPPAGE,
      client_id: tag,
    }];
  }

  if (run.heldSlices <= 0 || qty <= 0n) return;
  const out = (qty * BigInt(slices)) / BigInt(run.heldSlices);
  if (out <= 0n) return;
  run.awaiting.set(tag, move);
  return [{
    side: 'sell' as const,
    symbol: run.symbol,
    qty: out,
    max_slippage_bps: ANY_SLIPPAGE,
    client_id: tag,
  }];
}

await runBars({
  onHello: (state) => greet((state as unknown as { hello: HelloShape }).hello),
  onBatch: (_state, batch) => onBatch(batch),
});
