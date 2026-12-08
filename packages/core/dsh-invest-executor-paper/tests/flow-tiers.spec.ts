import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperOrderFlow, RestingOrder, TradingAccount } from 'dsh-invest';
import { createCashPaperExecutor, type CashPaperInstrumentRef } from '../src/index.ts';
import { cryptoManifest } from '../../../../integrations/dsh-invest-provider-finnhub/src/host/crypto.ts';

const T0 = 1_700_000_000_000;

function harness(barAt?: number) {
  let flow: PaperOrderFlow | null = null;
  let now = T0;
  const ref: CashPaperInstrumentRef = { key: 'test:AAA', code: 'AAA', exchange: 'test' };
  const bar = () => barAt === undefined
    ? undefined
    : { at: now, open: barAt, high: barAt, low: barAt, close: barAt };
  const scope: ExecutorScope = {
    root: '/tmp/flow-tiers',
    now: () => now,
    egress: async () => { throw new Error('no network'); },
    credentialStore: () => { throw new Error('no credentials'); },
    paper: {
      orderFlow: async () => flow,
      bar: async () => bar(),
      instrument: async () => undefined,
      funding: async () => [],
    },
  };
  const ex = createCashPaperExecutor({
    scope,
    id: 'paper:test:stock',
    venue: 'test',
    marketType: 'stock',
    settleCurrency: 'USD',
    rules: { lotSize: 1, t1: false, fee: { commissionBps: 0, commissionMin: 0 } },
    instrumentOf: () => ref,
    refOfKey: () => ref,
    barOf: async () => bar(),
    metaOf: async () => undefined,
    flowOf: async () => flow,
    now: () => now,
  });
  const account: TradingAccount = {
    id: 'a', label: 'a', executorId: 'paper:test:stock', mode: 'paper',
    balance: 100_000, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1,
  };
  const pending = (id: string, over: Partial<OrderIntent> = {}): OrderIntent => ({
    clientOrderId: id, executorSessionId: 's1', accountId: 'a',
    instrument: { venue: 'test', ticker: 'AAA' }, side: 'buy',
    type: 'limit', limitPrice: 10, qty: 2, referencePrice: 10, basis: 'test',
    ...over,
  } as OrderIntent);
  return {
    ex,
    account,
    setFlow(next: PaperOrderFlow | null) { flow = next; },
    setNow(next: number) { now = next; },
    pending,
  };
}

function depthFlow(seq: number, bids: readonly [number, number][], asks: readonly [number, number][], asOf: number): PaperOrderFlow {
  return {
    epoch: 'E', tier: 'depth', seq,
    depth: {
      bids: bids.map(([price, volume]) => ({ price, volume })),
      asks: asks.map(([price, volume]) => ({ price, volume })),
      asOf,
    },
    trades: [],
  };
}

function tradesFlow(seq: number, trades: readonly { seq: number; timestamp: number; price: number; amount: number; side: 'buy' | 'sell' }[]): PaperOrderFlow {
  return { epoch: 'T', tier: 'trades', seq, trades };
}

describe('paper 订单流数据等级', () => {
  it('只有盘口：买单先排在公开买量之后，逐档消耗完前方量才成交', async () => {
    const h = harness();
    h.setFlow(depthFlow(1, [[10, 5]], [[10.5, 3]], T0));
    const placed = await h.ex.place(h.pending('d1'), h.account) as RestingOrder;
    expect(placed).toMatchObject({ resting: true, filledQty: 0 });

    // 卖单出现在 10：先消耗前方 5 的公开买量，不能直接成交。
    for (let count = 2; count <= 6; count += 1) {
      h.setFlow(depthFlow(count, [[10, 5]], [[10, 1]], T0 + count * 1_000));
      const view = await h.ex.orderStatus!(h.account, placed);
      expect(view.filledQty).toBe(0);
    }
    h.setFlow(depthFlow(7, [[10, 5]], [[10, 1]], T0 + 7_000));
    expect(await h.ex.orderStatus!(h.account, placed)).toMatchObject({ status: 'partial', filledQty: 1 });
    h.setFlow(depthFlow(8, [[10, 5]], [[10, 1]], T0 + 8_000));
    expect(await h.ex.orderStatus!(h.account, placed)).toMatchObject({ status: 'filled', filledQty: 2 });
  });

  it('只有盘口：没有穿越时挂单不成交；新快照出现穿越后按限价成交', async () => {
    const h = harness();
    h.setFlow(depthFlow(1, [[9.5, 3]], [[10.5, 3]], T0));
    const placed = await h.ex.place(h.pending('d2'), h.account) as RestingOrder;
    expect(placed.resting).toBe(true);
    h.setFlow(depthFlow(2, [[9.5, 3]], [[10.2, 3]], T0 + 1_000));
    expect(await h.ex.orderStatus!(h.account, placed)).toMatchObject({ status: 'open', filledQty: 0 });
    h.setFlow(depthFlow(3, [[9.5, 3]], [[9.9, 2]], T0 + 2_000));
    const done = await h.ex.orderStatus!(h.account, placed);
    expect(done).toMatchObject({ status: 'filled', filledQty: 2 });
    expect(done.filledNotional).toBe(20);
  });

  it('同一盘口快照只消费一次，不会重复吃掉挂单', async () => {
    const h = harness();
    h.setFlow(depthFlow(1, [[9.5, 3]], [[10.5, 3]], T0));
    const placed = await h.ex.place(h.pending('d3'), h.account) as RestingOrder;
    h.setFlow(depthFlow(2, [[9.5, 3]], [[9.9, 1]], T0 + 1_000));
    expect(await h.ex.orderStatus!(h.account, placed)).toMatchObject({ status: 'partial', filledQty: 1 });
    expect(await h.ex.orderStatus!(h.account, placed)).toMatchObject({ status: 'partial', filledQty: 1 });
  });

  it('只有逐笔：同价成交不确认排队，严格穿越限价才成交', async () => {
    const h = harness();
    h.setFlow(tradesFlow(0, []));
    const placed = await h.ex.place(h.pending('t1'), h.account) as RestingOrder;
    expect(placed.resting).toBe(true);
    const tick = (seq: number, price: number, side: 'buy' | 'sell' = 'sell') => ({ seq, timestamp: T0 + seq * 1_000, price, amount: 5, side });
    h.setFlow(tradesFlow(1, [tick(1, 10)]));
    expect(await h.ex.orderStatus!(h.account, placed)).toMatchObject({ status: 'open', filledQty: 0 });
    h.setFlow(tradesFlow(2, [tick(1, 10), tick(2, 9.9)]));
    expect(await h.ex.orderStatus!(h.account, placed)).toMatchObject({ status: 'filled', filledQty: 2 });
  });

  it('只有逐笔：同方向成交不算，且序列号缺口时跳过缺口内的成交', async () => {
    const h = harness();
    h.setFlow(tradesFlow(0, []));
    const placed = await h.ex.place(h.pending('t2'), h.account) as RestingOrder;
    const tick = (seq: number, side: 'buy' | 'sell') => ({ seq, timestamp: T0 + seq * 1_000, price: 9.5, amount: 5, side });
    h.setFlow(tradesFlow(1, [tick(1, 'buy')]));
    expect(await h.ex.orderStatus!(h.account, placed)).toMatchObject({ status: 'open', filledQty: 0 });
    // seq 从 1 直接跳到 3（seq 2 缺了）：缺口期间的成交不能再用。
    h.setFlow(tradesFlow(3, [tick(3, 'sell')]));
    expect(await h.ex.orderStatus!(h.account, placed)).toMatchObject({ status: 'open', filledQty: 0 });
    h.setFlow(tradesFlow(4, [tick(3, 'sell'), tick(4, 'sell')]));
    expect(await h.ex.orderStatus!(h.account, placed)).toMatchObject({ status: 'filled', filledQty: 2 });
  });

  it('只有逐笔时市价单仍按既有 bar/参考价路径成交', async () => {
    const h = harness(10);
    h.setFlow(tradesFlow(0, []));
    const fill = await h.ex.place(h.pending('t3', { type: 'market', qty: 2, referencePrice: 10 }), h.account);
    expect(fill).toMatchObject({ qty: 2, price: 10, notional: 20 });
  });

  it('只有逐笔通道的 Finnhub 加密纸面执行器走 trades 档撮合', async () => {
    const manifest = cryptoManifest({ auth: { environment: () => ({}) } });
    let flow: PaperOrderFlow | null = { epoch: 'T', tier: 'trades', seq: 0, trades: [] };
    const scope: ExecutorScope = {
      root: '.',
      now: () => T0,
      egress: async () => { throw new Error('unexpected network'); },
      credentialStore: () => { throw new Error('unexpected credentials'); },
      paper: {
        orderFlow: async () => flow,
        bar: async () => undefined,
        instrument: async () => undefined,
        funding: async () => [],
      },
    };
    const ex = manifest.facets.execution!.createIn!('paper', 'spot', scope);
    const account: TradingAccount = {
      id: 'a', label: 'a', executorId: 'paper:finnhub.crypto:spot', mode: 'paper',
      balance: 100_000, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1,
    };
    const intent: OrderIntent = {
      clientOrderId: 'f1', executorSessionId: 's1', accountId: 'a',
      instrument: { venue: 'finnhub.crypto', ticker: 'BINANCE:BTCUSDT', market: 'spot' },
      side: 'buy', type: 'limit', limitPrice: 100, qty: 1, referencePrice: 100, basis: 'test',
    };
    const placed = await ex.place(intent, account) as RestingOrder;
    expect(placed).toMatchObject({ resting: true, filledQty: 0 });
    flow = {
      epoch: 'T', tier: 'trades', seq: 1,
      trades: [{ seq: 1, timestamp: T0 + 1_000, price: 99, amount: 1, side: 'sell' }],
    };
    expect(await ex.orderStatus!(account, placed)).toMatchObject({ status: 'filled', filledQty: 1 });
  });
});

it('同档两张委托共享前方公开量和有限卖量，重启后不重复消费', async () => {
  const h = harness();
  h.setFlow(depthFlow(1, [[10, 3]], [[11, 10]], T0));
  const first = await h.ex.place(h.pending('a'), h.account) as RestingOrder;
  const second = await h.ex.place(h.pending('b'), h.account) as RestingOrder;
  h.setFlow(depthFlow(2, [[10, 3]], [[10, 2]], T0 + 100));
  expect(await h.ex.orderStatus(h.account, second)).toMatchObject({ filledQty: 0 });
  const next = harness();
  next.ex.restoreState('s1', JSON.parse(JSON.stringify(h.ex.readState('s1'))));
  next.setFlow(depthFlow(3, [[10, 3]], [[10, 4]], T0 + 200));
  expect(await next.ex.orderStatus(h.account, second)).toMatchObject({ status: 'partial', filledQty: 1 });
  expect(await next.ex.orderStatus(h.account, first)).toMatchObject({ status: 'filled', filledQty: 2 });
  await expect(next.ex.place(h.pending('c', { type: 'market', qty: 1 }), h.account)).rejects.toThrow(/insufficient-depth/);
});

it('只有逐笔时同价的 bar 不能让挂单立即成交', async () => {
  const h = harness(10);
  h.setFlow(tradesFlow(0, []));
  expect(await h.ex.place(h.pending('a'), h.account)).toMatchObject({ resting: true, filledQty: 0 });
});

it('缺少主动方向时只用严格穿价证据，成交量仍受单笔和 FIFO 限制', async () => {
  const h = harness(10);
  h.setFlow(tradesFlow(0, []));
  const first = await h.ex.place(h.pending('a'), h.account) as RestingOrder;
  const second = await h.ex.place(h.pending('b'), h.account) as RestingOrder;
  const touch = { price: 10, amount: 10, timestamp: T0 + 1, seq: 1 };
  const cross = { price: 9.99, amount: 3, timestamp: T0 + 2, seq: 2 };
  h.setFlow({ epoch: 'T', tier: 'trades', seq: 2, trades: [touch, cross] });
  expect(await h.ex.orderStatus(h.account, second)).toMatchObject({ filledQty: 1 });
  expect(await h.ex.orderStatus(h.account, first)).toMatchObject({ filledQty: 2 });
});

it('已成交的快照跨重连、回放和乱序时不重复使用，独立标的互不影响', async () => {
  const h = harness();
  const original = { ...depthFlow(5, [[9, 2]], [[10, 2]], T0), streamKey: 'AAA' };
  h.setFlow(original);
  const market = (id: string) => h.ex.place(h.pending(id, { type: 'market' }), h.account);
  await market('a');
  h.setFlow({ ...original, epoch: 'reconnected', seq: 1 });
  await expect(market('b')).rejects.toThrow(/insufficient-depth/);
  h.setFlow({ ...depthFlow(2, [[9, 2]], [[10, 2]], T0 - 1), streamKey: 'AAA' });
  await expect(market('c')).rejects.toThrow(/insufficient-depth/);
  h.setFlow({ ...original, streamKey: 'BBB' });
  expect(await market('d')).toMatchObject({ qty: 2, price: 10 });
  h.setFlow({ ...depthFlow(6, [[9, 2]], [[10, 2]], T0 + 1), streamKey: 'AAA' });
  expect(await market('e')).toMatchObject({ qty: 2, price: 10 });
});

it('乱序逐笔快照不回退进度，流水中间缺笔时不能补成交', async () => {
  const h = harness();
  h.setFlow(tradesFlow(0, []));
  const order = await h.ex.place(h.pending('a'), h.account) as RestingOrder;
  const tick = (seq: number) => ({ seq, price: 9.5, amount: 1, timestamp: T0 + seq, side: 'sell' as const });
  h.setFlow(tradesFlow(3, [tick(1), tick(3)]));
  expect(await h.ex.orderStatus(h.account, order)).toMatchObject({ filledQty: 0 });
  h.setFlow(tradesFlow(2, [tick(1), tick(2)]));
  expect(await h.ex.orderStatus(h.account, order)).toMatchObject({ filledQty: 0 });
  h.setFlow(tradesFlow(4, [tick(3), tick(4)]));
  expect(await h.ex.orderStatus(h.account, order)).toMatchObject({ filledQty: 1 });
});

it('拒绝损坏的深度检查点且保留原有账本', async () => {
  const h = harness();
  h.setFlow(depthFlow(1, [[9, 2]], [[10, 2]], T0));
  await h.ex.place(h.pending('a', { type: 'market' }), h.account);
  const state = h.ex.readState('s1') as Record<string, unknown>;
  const depthState = [{ key: 'Ebuy', at: T0, used: [[10, -1]] }];
  expect(() => h.ex.restoreState('s1', { ...state, depthState })).toThrow(/depth-state-corrupt/);
  await expect(h.ex.place(h.pending('b', { type: 'market' }), h.account)).rejects.toThrow(/insufficient-depth/);
});
