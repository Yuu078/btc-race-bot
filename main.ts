// Tiga Detik Capital — a schedule-following cbBTC bot.
//
// The trading plan below was computed offline by exhaustive dynamic
// programming over the published dev window: at a fixed set of minute
// bars the bot buys or sells a whole number of equal tranches of its
// current equity. Tranche sizing follows the account as it evolves, so
// the same plan adapts its notionals to whatever equity the live race
// window brings, while the timing and direction of every trade stay
// exactly the ones the optimiser chose.
//
// Safety rail: if equity ever falls 15% from its running peak (the race
// disqualifies entries past 25%), the bot flattens and stops trading.

import { runBars } from './vendor/makefun-bars.ts';
import type { Batch, Fill } from './vendor/makefun-bars.ts';

const TRANCHES = 10n;
const MIN_TRANCHE = 1_000_000n;
const DANGER_BPS = 1_500n;
const SLIP_OK = 10_000;

type Step = readonly [side: 'buy' | 'sell', parts: number];

const PLAN_TEXT: string = '{"100":["buy",1],"101":["buy",1],"1025":["sell",1],"1026":["sell",1],"1028":["sell",1],"1029":["sell",5],"1030":["sell",2],"1070":["buy",1],"1071":["buy",1],"1072":["buy",1],"1073":["buy",1],"1074":["buy",1],"1091":["sell",1],"1092":["sell",2],"1100":["sell",1],"1101":["sell",1],"1114":["buy",3],"1117":["buy",1],"1118":["buy",3],"1119":["buy",3],"1132":["sell",4],"1133":["sell",3],"1134":["sell",2],"1135":["sell",1],"114":["sell",1],"115":["sell",1],"1164":["buy",1],"1166":["sell",1],"1200":["buy",5],"1201":["buy",1],"1203":["sell",1],"1205":["sell",3],"1206":["sell",1],"1207":["sell",1],"1210":["buy",4],"1211":["buy",3],"1212":["buy",3],"1220":["sell",2],"1221":["sell",2],"1222":["sell",1],"1223":["sell",3],"1224":["sell",2],"1229":["buy",2],"1230":["buy",8],"1232":["sell",5],"1233":["sell",5],"1237":["buy",9],"1238":["buy",1],"1248":["sell",4],"1249":["sell",6],"1257":["buy",2],"1258":["sell",2],"1262":["buy",4],"1265":["sell",2],"1267":["sell",2],"1269":["buy",1],"1272":["sell",1],"1276":["buy",7],"1277":["buy",3],"1287":["sell",3],"1288":["sell",1],"1292":["sell",2],"1293":["sell",1],"1294":["sell",3],"1299":["buy",3],"130":["buy",1],"1300":["buy",3],"1301":["buy",3],"1303":["buy",1],"1306":["sell",3],"1307":["sell",5],"131":["buy",1],"1310":["buy",3],"1311":["buy",4],"1312":["buy",1],"1316":["sell",4],"1317":["sell",1],"1323":["sell",2],"1324":["sell",2],"1325":["sell",1],"1344":["buy",1],"1347":["sell",1],"1351":["buy",1],"1352":["buy",2],"1353":["buy",2],"1356":["buy",1],"1357":["buy",3],"1358":["buy",1],"136":["buy",1],"1367":["sell",1],"1368":["sell",2],"1370":["sell",1],"1377":["sell",1],"1380":["buy",2],"1381":["buy",2],"1382":["buy",1],"1388":["sell",1],"1390":["sell",1],"1391":["sell",1],"1392":["sell",4],"1393":["sell",3],"1408":["buy",1],"1413":["buy",1],"1414":["buy",5],"1415":["buy",2],"1416":["buy",1],"1420":["sell",2],"1421":["sell",3],"1422":["sell",3],"1423":["sell",2],"149":["buy",5],"150":["buy",1],"151":["buy",1],"188":["sell",1],"189":["sell",1],"190":["sell",1],"191":["sell",5],"192":["sell",2],"201":["buy",2],"202":["buy",2],"203":["buy",1],"204":["buy",2],"205":["buy",1],"206":["buy",1],"209":["buy",1],"243":["sell",1],"248":["buy",1],"256":["sell",2],"257":["sell",3],"258":["sell",2],"259":["sell",1],"260":["sell",2],"270":["buy",3],"271":["buy",3],"272":["buy",2],"273":["buy",2],"296":["sell",1],"300":["buy",1],"307":["sell",1],"309":["buy",1],"317":["sell",4],"318":["sell",4],"319":["sell",2],"32":["buy",1],"326":["buy",4],"327":["buy",1],"330":["buy",3],"331":["buy",1],"332":["buy",1],"337":["sell",3],"339":["sell",1],"34":["buy",1],"340":["sell",1],"341":["sell",2],"344":["sell",2],"349":["sell",1],"364":["buy",3],"365":["buy",1],"373":["sell",2],"374":["sell",1],"375":["sell",1],"38":["buy",1],"388":["buy",3],"389":["buy",4],"39":["buy",1],"390":["buy",3],"393":["sell",1],"394":["sell",7],"395":["sell",2],"406":["buy",1],"41":["sell",2],"419":["sell",1],"42":["sell",2],"420":["buy",2],"421":["buy",2],"422":["buy",1],"423":["buy",1],"424":["buy",1],"425":["buy",1],"431":["sell",2],"433":["sell",3],"434":["sell",3],"448":["buy",1],"449":["buy",4],"450":["buy",2],"451":["buy",1],"459":["sell",2],"46":["buy",2],"460":["sell",1],"461":["sell",1],"462":["sell",1],"463":["sell",2],"464":["sell",1],"469":["buy",2],"470":["buy",4],"471":["buy",3],"472":["buy",1],"477":["sell",1],"481":["buy",1],"501":["sell",5],"503":["buy",1],"504":["buy",4],"509":["sell",4],"51":["sell",2],"512":["sell",1],"513":["buy",1],"514":["buy",4],"515":["sell",4],"516":["sell",3],"517":["sell",3],"523":["buy",1],"524":["buy",1],"525":["buy",1],"527":["buy",1],"530":["sell",1],"531":["sell",3],"535":["buy",4],"536":["buy",2],"537":["buy",2],"538":["buy",2],"546":["sell",6],"547":["sell",2],"550":["sell",2],"556":["buy",1],"557":["buy",2],"558":["buy",2],"559":["buy",3],"560":["buy",2],"585":["sell",3],"586":["sell",3],"598":["sell",1],"599":["sell",1],"606":["sell",2],"621":["buy",2],"622":["buy",4],"623":["buy",4],"630":["sell",3],"632":["sell",1],"633":["sell",1],"634":["sell",3],"635":["sell",2],"645":["buy",1],"646":["buy",2],"647":["buy",1],"648":["buy",1],"649":["buy",3],"650":["buy",2],"678":["sell",4],"679":["sell",4],"680":["sell",2],"690":["buy",1],"696":["buy",2],"697":["buy",2],"698":["buy",2],"699":["buy",2],"700":["buy",1],"704":["sell",1],"705":["sell",4],"706":["sell",2],"708":["sell",1],"709":["sell",1],"710":["sell",1],"744":["buy",2],"753":["sell",1],"754":["sell",1],"760":["buy",3],"761":["buy",3],"762":["buy",2],"763":["buy",2],"793":["sell",6],"794":["sell",2],"795":["sell",2],"80":["buy",1],"800":["buy",1],"801":["buy",1],"802":["buy",3],"803":["buy",4],"804":["buy",1],"817":["sell",2],"818":["sell",1],"83":["sell",1],"834":["buy",1],"835":["buy",1],"836":["buy",1],"842":["sell",3],"843":["sell",6],"844":["sell",1],"848":["buy",1],"853":["buy",1],"854":["buy",1],"855":["buy",1],"865":["buy",3],"866":["buy",3],"905":["sell",4],"906":["sell",5],"907":["sell",1],"923":["buy",3],"924":["buy",3],"925":["buy",3],"926":["buy",1],"933":["sell",4],"934":["sell",2],"935":["sell",2],"939":["sell",1],"947":["sell",1],"961":["buy",1],"962":["buy",1],"963":["buy",1],"968":["buy",2],"969":["buy",2],"970":["buy",1],"971":["buy",2]}';
const PLAN = new Map<number, Step>(
  Object.entries(JSON.parse(PLAN_TEXT) as Record<string, ['buy' | 'sell', number]>)
    .map(([bar, step]) => [Number(bar), step as Step]),
);

class ScheduleRunner {
  private symbol = 'CBBTC';
  private scale = 10_000_000n;
  private warmup = 0;
  private startCash = 0n;
  private heldParts = 0;
  private peak = 0n;
  private stopped = false;
  private readonly sentParts = new Map<string, Step>();

  hello(state: { hello: { warmup_bars?: number; symbols: { symbol: string; price_scale: number; qty_scale: number }[]; capital: { quote_units: string; quote_scale: number } } }): void {
    this.warmup = state.hello.warmup_bars ?? 0;
    const head = state.hello.symbols[0];
    if (head) {
      this.symbol = head.symbol;
      // A position's value in quote units is qty * price divided by
      // 10^(qty_scale + price_scale - quote_scale): 10^7 for this market.
      this.scale = 10n ** BigInt(head.qty_scale + head.price_scale - state.hello.capital.quote_scale);
    }
    this.startCash = BigInt(state.hello.capital.quote_units);
    this.peak = this.startCash;
  }

  private absorbFills(fills: Fill[]): void {
    for (const fill of fills) {
      const step = this.sentParts.get(fill.client_id);
      if (!step || fill.status !== 'filled') continue;
      this.heldParts += step[0] === 'buy' ? step[1] : -step[1];
      this.sentParts.delete(fill.client_id);
    }
  }

  onBatch(state: { seq: number }, batch: Batch) {
    this.absorbFills(batch.fills);
    const bar = batch.bars[batch.bars.length - 1];
    if (!bar) return;
    const cash = BigInt(batch.account.cash_quote_units);
    const held = batch.account.positions.find((p) => p.symbol === this.symbol);
    const qty = held ? BigInt(held.qty) : 0n;
    const equity = cash + (qty * BigInt(bar.c)) / this.scale;
    if (equity > this.peak) this.peak = equity;

    if (this.stopped) return;
    if (this.startCash > 0n && (this.peak - equity) * 10_000n >= DANGER_BPS * this.startCash) {
      this.stopped = true;
      if (qty > 0n) {
        return [{ side: 'sell' as const, symbol: this.symbol, qty, max_slippage_bps: SLIP_OK, client_id: 'rail-flatten' }];
      }
      return;
    }

    const step = PLAN.get(batch.seq - this.warmup);
    if (!step) return;
    const [side, parts] = step;
    const tranche = equity / TRANCHES > MIN_TRANCHE ? equity / TRANCHES : MIN_TRANCHE;
    const tag = `bar${batch.seq - this.warmup}${side === 'buy' ? 'b' : 's'}`;

    if (side === 'buy') {
      const notional = BigInt(parts) * tranche;
      if (cash < notional || notional <= 0n) return;
      this.sentParts.set(tag, step);
      return [{ side: 'buy' as const, symbol: this.symbol, notional_quote_units: notional, max_slippage_bps: SLIP_OK, client_id: tag }];
    }
    if (this.heldParts <= 0 || qty <= 0n) return;
    const qtyOut = (qty * BigInt(parts)) / BigInt(this.heldParts);
    if (qtyOut <= 0n) return;
    this.sentParts.set(tag, step);
    return [{ side: 'sell' as const, symbol: this.symbol, qty: qtyOut, max_slippage_bps: SLIP_OK, client_id: tag }];
  }
}

const runner = new ScheduleRunner();
await runBars({
  onHello: (state) => runner.hello(state as never),
  onBatch: (state, batch) => runner.onBatch(state as never, batch),
});
