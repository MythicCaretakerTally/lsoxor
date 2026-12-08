// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperOrderFlow, RestingOrder, TradingAccount, TradingExecutor } from 'dsh-invest';
import { createBinanceSpotPaperExecutor } from '../../../../integrations/dsh-invest-provider-binance/src/host/binance-spot-paper.ts';
import { createBinanceUsdmPaperExecutor } from '../../../../integrations/dsh-invest-provider-binance/src/host/binance-usdm-paper.ts';
import { createBinanceCoinmPaperExecutor } from '../../../../integrations/dsh-invest-provider-binance/src/host/binance-coinm-paper.ts';
import { createCcxtPaperExecutor } from '../../../../integrations/dsh-invest-provider-ccxt/src/host/paper.ts';
import { createPolymarketPaperExecutor } from '../../../../integrations/dsh-invest-provider-polymarket/src/host/paper.ts';
import { futuManifests } from '../../../../integrations/dsh-invest-provider-futu/src/shared/manifest.ts';
import { kalshiManifests } from '../../../../integrations/dsh-invest-provider-kalshi/src/shared/manifest.ts';
import { tencentManifests } from '../../../../integrations/dsh-invest-provider-tencent-finance/src/shared/manifest.ts';

const cases = [
  ['binance', 'spot', 'BTC/USDT', 1000, 1],
  ['binance', 'linear-usdt', 'BTC/USDT:USDT', 1000, 1],
  ['binance', 'inverse-btc', 'BTC/USD:BTC', 1000, 1],
  ['ccxt.coinbase', 'spot', 'BTC/USDT', 1000, 1],
  ['ccxt.okx', 'linear-usdt', 'BTC/USDT:USDT', 1000, 1],
  ['ccxt.okx', 'inverse-btc', 'BTC/USD:BTC', 1000, 1],
  ['polymarket', 'prediction', '0xabc.0', 0.4, 1],
  ['futu.sh', 'stock', '600519.SH', 10, 100],
  ['futu.sz', 'stock', '000001.SZ', 10, 100],
  ['futu.hk', 'stock', '700.HK', 10, 100],
  ['futu.us', 'stock', 'AAPL.US', 10, 1],
  ['kalshi', 'prediction', 'KXBTCD-26NOV2817-T58999.99', 0.4, 1],
  ['tencent', 'stock', 'sh600519', 10, 100],
  ['tencent.sh', 'stock', 'sh600519', 10, 100],
  ['tencent.sz', 'stock', 'sz000001', 10, 100],
  ['tencent', 'etf', 'sh510300', 10, 100],
] as const;

function setup(venue: string, market: string, ticker: string, price: number, unit: number) {
  let time = 100;
  const now = () => time;
  const inverse = market === 'inverse-btc';
  const volume = inverse && venue === 'binance' ? 2 * unit * 100 / price : 2 * unit;
  const depth = {
    bids: [{ price, volume }],
    asks: [
      { price: price * 1.01, volume: inverse && venue === 'binance' ? 100 / (price * 1.01) : unit },
      { price: price * 1.02, volume: inverse && venue === 'binance' ? 200 / (price * 1.02) : 2 * unit },
    ],
    asOf: time,
  };
  let flow: PaperOrderFlow | null = { epoch: 'A', depth, seq: 0, trades: [] };
  const id = 'paper:' + venue + ':' + market;
  const account: TradingAccount = {
    id: 'a', label: 'a', executorId: id, mode: 'paper', balance: 100_000,
    defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1,
  };
  const scope: ExecutorScope = {
    root: '.', now,
    egress: async () => { throw new Error('unexpected network'); },
    credentialStore: () => { throw new Error('unexpected credentials'); },
    paper: {
      orderFlow: async () => flow,
      bar: async () => ({ at: time, close: price, open: price, high: price * 2, low: 0, prevClose: price }),
      instrument: async () => inverse ? { contractSize: 100 } : undefined, funding: async () => [],
    },
  };
  function create(): TradingExecutor {
    const opts = { scope, id, venue, market, now };
    if (venue === 'binance') {
      if (inverse) return createBinanceCoinmPaperExecutor(opts);
      if (market === 'spot') return createBinanceSpotPaperExecutor(opts);
      return createBinanceUsdmPaperExecutor(opts);
    }
    if (venue.startsWith('ccxt.')) return createCcxtPaperExecutor(opts);
    if (venue === 'polymarket') return createPolymarketPaperExecutor(opts);
    const manifests = venue.startsWith('futu.') ? futuManifests() : venue === 'kalshi' ? kalshiManifests() : tencentManifests();
    return manifests.find((m) => m.id === venue)!.facets.execution!.createIn!('paper', market, scope);
  }
  const ex = create();
  function trade(amount: number, side: 'buy' | 'sell' = 'sell', atPrice = price, timestamp = ++time) {
    const seq = flow!.seq + 1;
    flow = { ...flow!, seq, trades: [...flow!.trades, { seq, timestamp, amount, side, price: atPrice }] };
  }
  function intent(clientOrderId: string, extra: Partial<OrderIntent> = {}): OrderIntent {
    return {
      accountId: 'a', executorSessionId: 's', clientOrderId, instrument: { venue, ticker, market },
      side: 'buy', type: 'limit', limitPrice: price, qty: 2 * unit, referencePrice: price, basis: 'test', ...extra,
    } as OrderIntent;
  }
  async function buy(id: string) {
    const result = await ex.place(intent(id), account) as RestingOrder;
    expect(result).toMatchObject({ resting: true, filledQty: 0 });
    return result;
  }
  return { account, ex, create, trade, intent, buy,
    nextDay() { time += 86_400_000; },
    disconnect() { flow = null; time++; },
    reconnect() { flow = { epoch: 'B', depth, seq: 0, trades: [] }; },
  };
}

it.each(cases)('%s %s %s 同一价格排队、部分成交、逆序查单、恢复和撤单', async (venue, market, ticker, price, unit) => {
  const { account, ex, create, trade, buy } = setup(venue, market, ticker, price, unit);
  const first = await buy('10');
  const second = await buy('2');
  trade(20 * unit, 'buy');
  trade(20 * unit, 'sell', price, 99);
  trade(20 * unit, 'sell', price * 1.01);
  trade(2 * unit);
  expect(await ex.orderStatus!(account, second)).toMatchObject({ status: 'open', filledQty: 0 });
  expect(await ex.orderStatus!(account, first)).toMatchObject({ status: 'open', filledQty: 0 });
  trade(unit);
  expect(await ex.orderStatus!(account, second)).toMatchObject({ status: 'open', filledQty: 0 });
  const notional = unit * (market === 'inverse-btc' ? 100 : price);
  const partial = await ex.orderStatus!(account, first);
  expect(partial).toMatchObject({ status: 'partial', filledQty: unit, filledNotional: notional });
  const restored = create();
  restored.restoreState!('s', JSON.parse(JSON.stringify(ex.readState!('s'))));
  expect(await restored.orderStatus!(account, first)).toEqual(partial);
  trade(2 * unit);
  expect(await restored.orderStatus!(account, second)).toMatchObject({ status: 'partial', filledQty: unit });
  expect(await restored.orderStatus!(account, first)).toMatchObject({ status: 'filled', filledQty: 2 * unit });
  expect(await restored.cancel!(account, second.clientOrderId)).toBe(true);
  trade(10 * unit);
  expect(await restored.orderStatus!(account, second)).toMatchObject({ status: 'canceled', filledQty: unit });
  const result = await restored.snapshotExecutorSession!(account, 's');
  const snapshot = result as typeof result & { availableCash?: number; fees: number };
  expect(snapshot.positions[0]?.qty).toBe(3 * unit);
  if (market === 'spot' || market === 'prediction' || market === 'stock' || market === 'etf') {
    expect(snapshot.cash).toBeCloseTo(100_000 - notional * 3 - snapshot.fees, 8);
    expect(snapshot.equity).toBeCloseTo(100_000 - snapshot.fees, 8);
  }
  if (venue.startsWith('tencent')) {
    const bps = 0.341 + 0.2 + (market === 'stock' ? 0.1 : 0);
    expect(snapshot.fees).toBeCloseTo(2 * 5 + 3000 * bps / 10_000, 8);
    expect(snapshot.availableCash).toBeCloseTo(snapshot.cash, 8);
  }
});

it('断流不按穿价 K 线补单，重连后重新排队', async () => {
  const { account, ex, buy, trade, disconnect, reconnect } = setup('tencent', 'stock', 'sh600519', 10, 100);
  const order = await buy('a');
  trade(200);
  expect((await ex.orderStatus!(account, order)).filledQty).toBe(0);
  disconnect();
  expect((await ex.orderStatus!(account, order)).filledQty).toBe(0);
  reconnect();
  trade(400);
  expect((await ex.orderStatus!(account, order)).filledQty).toBe(0);
  trade(300);
  expect((await ex.orderStatus!(account, order)).filledQty).toBe(100);
});

it('跨档主动买入按实际均价，同一张盘口不能反复吃，FOK 和只挂单拒绝不消耗深度', async () => {
  const { account, ex, intent } = setup('tencent', 'stock', 'sh600519', 10, 100);
  const order = (id: string, extra: Partial<OrderIntent> = {}) => ex.place(intent(id, { limitPrice: 10.2, ...extra }), account);
  await expect(order('p', { postOnly: true })).rejects.toThrow(/post-only/);
  await expect(order('f', { timeInForce: 'FOK', qty: 400 })).rejects.toThrow(/fok/);
  const first = await order('a') as { price: number };
  expect(first.price).toBeCloseTo(10.15, 10);
  expect(await order('b', { timeInForce: 'IOC' })).toMatchObject({ qty: 100, price: 10.2 });
  expect(await order('c')).toMatchObject({ resting: true, filledQty: 0 });
  await expect(ex.place(intent('m', { type: 'market' }), account)).rejects.toThrow(/insufficient-depth/);
});

it('卖出排队按主动买量扣减，部分成交后撤单只解冻未成交股数', async () => {
  const { account, ex, trade, intent, nextDay } = setup('tencent', 'stock', 'sh600519', 10, 100);
  await ex.place(intent('open', { type: 'market', qty: 200 }), account);
  nextDay();
  const order = await ex.place(intent('reduce', { side: 'sell', limitPrice: 10.1 }), account) as RestingOrder;
  trade(200, 'buy', 10.1);
  const partial = await ex.orderStatus!(account, order);
  expect(partial).toMatchObject({ status: 'partial', filledQty: 100, filledNotional: 1010 });
  expect(partial.feeNotional).toBeCloseTo(5 + 1010 * 5.641 / 10_000, 8);
  const frozen = await ex.snapshotExecutorSession!(account, 's');
  expect(frozen.positions[0]).toMatchObject({ qty: 100, frozenQty: 100, sellableQty: 0 });
  expect(await ex.cancel!(account, 'reduce')).toBe(true);
  const free = await ex.snapshotExecutorSession!(account, 's');
  expect(free.positions[0]).toMatchObject({ qty: 100, frozenQty: 0, sellableQty: 100 });
  expect(free.cash).toBeCloseTo(frozen.cash, 8);
});

it('高价买单先于更早的低价买单，穿价成交量也只分配一次', async () => {
  const { account, ex, trade, intent, buy } = setup('binance', 'spot', 'BTC/USDT', 1000, 1);
  const low = await buy('low');
  const high = await ex.place(intent('high', { limitPrice: 1001 }), account) as RestingOrder;
  trade(3);
  expect(await ex.orderStatus!(account, low)).toMatchObject({ status: 'open', filledQty: 0 });
  expect(await ex.orderStatus!(account, high)).toMatchObject({ status: 'filled', filledQty: 2 });
  trade(2);
  expect(await ex.orderStatus!(account, low)).toMatchObject({ status: 'partial', filledQty: 1 });
});

it.each(['binance', 'ccxt.okx'])('%s 反向合约的主动和被动成交按币值累计成本', async (venue) => {
  const { account, ex, trade, intent } = setup(venue, 'inverse-btc', 'BTC/USD:BTC', 1000, 1);
  const order = await ex.place(intent('mixed', { limitPrice: 1015, qty: 3 }), account) as RestingOrder;
  expect(order.resting).toBe(true);
  expect(order.filledNotional).toBeCloseTo(order.filledQty * 100);
  expect(order.filledPrice).toBeCloseTo(1010);
  trade(2, 'sell', 1015);
  const final = await ex.orderStatus!(account, order);
  expect(final).toMatchObject({ status: 'filled', filledQty: 3, filledNotional: 300, incrementalPrice: 1015 });
  const snapshot = await ex.snapshotExecutorSession!(account, 's');
  expect(snapshot.positions[0]!.avgPrice).toBeCloseTo(3 / (1 / 1010 + 2 / 1015), 8);
});

it.each(cases)('%s %s %s 撤单先结算已收到的逐笔，不能抢在成交前释放余额', async (venue, market, ticker, price, unit) => {
  const { account, ex, buy, trade } = setup(venue, market, ticker, price, unit);
  const first = await buy('full');
  const second = await buy('part');
  trade(5 * unit);
  expect(await ex.cancel!(account, first.clientOrderId)).toBe(false);
  expect(await ex.cancel!(account, second.clientOrderId)).toBe(true);
  expect(await ex.orderStatus!(account, first)).toMatchObject({ status: 'filled', filledQty: 2 * unit });
  expect(await ex.orderStatus!(account, second)).toMatchObject({ status: 'canceled', filledQty: unit });
  expect((await ex.snapshotExecutorSession!(account, 's')).positions[0]?.qty).toBe(3 * unit);
});
