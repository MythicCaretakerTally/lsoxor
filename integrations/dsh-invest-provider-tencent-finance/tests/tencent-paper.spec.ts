// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 腾讯 A 股 / ETF / 港股模拟盘：6 个执行器与 A 股规则。
 * @module tests/host/trading/tencent-paper
 */

import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar, PaperBarQuery, PaperMarketRef, TradingAccount } from 'dsh-invest';
import type { TencentPaperExecutor } from '../src/host/tencent-paper.ts';
import { tencentManifests } from '../src/shared/manifest.ts';

const T0 = 1_700_000_000_000;
const DAY = 86_400_000;

function bar(price: number): PaperBar {
  return { at: T0, open: price, high: price, low: price, close: price };
}

function scope(
  prices: Readonly<Record<string, number | PaperBar>> = {},
  instrument?: { stepSize?: number; minQty?: number; minNotional?: number; name?: string },
): ExecutorScope {
  return {
    root: '/tmp/tencent-paper',
    now: () => T0,
    egress: async () => { throw new Error('paper must not read egress'); },
    credentialStore: () => { throw new Error('paper must not read credentials'); },
    paper: {
      async instrument() { return instrument; },
      async bar(query) {
        const direct = prices[`${query.marketType}:${query.ticker}`];
        const prefixed = prices[`${query.marketType}:${query.exchange}${query.ticker}`];
        const value = direct ?? prefixed;
        if (value === undefined) return undefined;
        return typeof value === 'number' ? bar(value) : value;
      },
      async funding() { return []; },
    },
  };
}

function account(balance = 100_000): TradingAccount {
  return { id: 'a1', label: 'paper', executorId: 'paper:tencent:stock', mode: 'paper', balance, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 };
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1',
    instrument: { venue: 'tencent', ticker: 'sh600519' }, side: 'buy', type: 'market', qty: 100, referencePrice: 10,
    basis: 'sig', ...overrides,
  } as OrderIntent;
}

function limitIntent(limitPrice: number, overrides: Partial<Extract<OrderIntent, { type: 'limit' }>> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1',
    instrument: { venue: 'tencent', ticker: 'sh600519' }, side: 'buy', type: 'limit', qty: 100, limitPrice,
    basis: 'sig', ...overrides,
  } as OrderIntent;
}

/**
 * 从 manifest 投影出一个 paper 执行器。
 *
 * `ExecutionFacet.createIn` 的声明类型是基类 `TradingExecutor`（核心只认识那一面：
 * `place` 返回 `unknown`，快照/账本方法可选），而本包的切面永交给
 * `createTencentPaperExecutor` —— 所以这里收窄回它自己的类型，用例才能读
 * `feeNotional` / `realizedPnl` 与账本方法，而不必对每个返回值逐个断言形状。
 */
function paperOf(venue: string, market: string, scopeValue: ExecutorScope): TencentPaperExecutor {
  const manifest = tencentManifests().find((one) => one.id === venue);
  return manifest!.facets.execution!.createIn!('paper', market, scopeValue) as TencentPaperExecutor;
}

describe('Tencent paper 执行器', () => {
  it('6 个 manifest 投影出 7 个 paper 执行器', () => {
    const ids = tencentManifests().flatMap((manifest) =>
      (manifest.facets.execution?.caps.markets ?? []).map((market) => manifest.facets.execution!.createIn!('paper', market, scope()).id));
    expect(ids.sort()).toEqual([
      'paper:tencent.bj:stock', 'paper:tencent.hk:stock', 'paper:tencent.sh:stock',
      'paper:tencent.sz:stock', 'paper:tencent:etf', 'paper:tencent:stock',
      'paper:tencent:stock:1d',
    ]);
  });

  it('日线变体 paper:tencent:stock:1d 只读 1d 序列', async () => {
    const seen: { venue?: string; market?: string; tf?: string } = {};
    const base = scope({ 'stock:sh600519': 10 });
    const pinned = {
      ...base,
      paper: {
        ...base.paper!,
        async bar(query: PaperBarQuery) {
          seen.venue = query.venue; seen.market = query.marketType; seen.tf = query.timeframe;
          return base.paper!.bar(query);
        },
      },
    } as ExecutorScope;
    const ex = tencentManifests().find((m) => m.id === 'tencent-1d')!
      .facets.execution!.createIn!('paper', 'stock', pinned);
    expect(ex.id).toBe('paper:tencent:stock:1d');
    await ex.place(intent(), account());
    expect(seen).toEqual({ venue: 'tencent', market: 'stock', tf: '1d' });
  });

  it('优先用意图里的结构化标的，不再拆 instrumentId', async () => {
    const base = scope({ 'stock:sh600519': 10.5 });
    const reads: string[] = [];
    const paper = base.paper!;
    const sc: ExecutorScope = {
      ...base,
      paper: {
        ...paper,
        async bar(query: PaperBarQuery) { reads.push(query.ticker); return paper.bar(query); },
      },
    };
    const ex = paperOf('tencent', 'stock', sc);
    // 旧字段故意写成另一只票：用哪个由结构化身份决定。
    const stray = {
      ...intent({ instrument: { venue: 'tencent', ticker: 'sh600519' } }),
      instrumentId: '000001',
    } as unknown as OrderIntent;
    const fill = await ex.place(stray, account());
    expect(fill.price).toBe(10.5);
    // `symbolOf` 把 `sh600519` 折成裸代码 + exchange，湖读用的是它。
    expect(reads).toContain('600519');
    expect(reads).not.toContain('000001');
  });

  it('旧 intent 只有 instrumentId：不再反解，直接拒单', async () => {
    const ex = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }));
    const legacy = { ...intent(), instrument: undefined } as unknown as OrderIntent;
    await expect(ex.place(legacy, account()))
      .rejects.toMatchObject({ code: 'not-covered', message: expect.stringContaining('tencent-paper-instrument-invalid') });
  });

  it('A 股一手 100 股，佣金最低 5 元并含过户费', async () => {
    const ex = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }));
    const fill = await ex.place(intent(), account());
    // 1000 × 0.03% = 0.3 → 最低 5；过户费 0.01；经手费 0.0341；证管费 0.02。
    expect(fill.feeNotional).toBeCloseTo(5.0641, 8);
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.cash).toBeCloseTo(100_000 - 1_000 - 5.0641, 8);
    expect(snapshot.positions[0]).toMatchObject({ instrument: { venue: 'tencent', ticker: 'sh600519' }, qty: 100, avgPrice: 10 });
  });

  it('A 股 T+1：当天买入当天不能卖', async () => {
    const ex = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }));
    await ex.place(intent(), account());
    await expect(ex.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 100 }), account()))
      .rejects.toMatchObject({ message: 't1-not-sellable' });
  });

  it('买入必须整手；不足一手或非整手都拒单', async () => {
    const ex = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }));
    await expect(ex.place(intent({ qty: 50 }), account())).rejects.toMatchObject({ message: 'order-lot-size' });

    const withStep = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }, { stepSize: 100, minQty: 100 }));
    await expect(withStep.place(intent({ qty: 150 }), account())).rejects.toMatchObject({ message: 'order-lot-size' });
    const fill = await withStep.place(intent({ qty: 200 }), account());
    expect(fill.qty).toBe(200);
  });

  it('涨跌停按板块：创业板 20% 放行、25% 拒单', async () => {
    const ok = paperOf('tencent', 'stock', scope({ 'stock:sz300750': 12 }));
    await expect(ok.place(intent({ instrument: { venue: 'tencent', ticker: 'sz300750' }, referencePrice: 10 }), account())).resolves.toBeDefined();

    const bad = paperOf('tencent', 'stock', scope({ 'stock:sz300750': 12.5 }));
    await expect(bad.place(intent({ instrument: { venue: 'tencent', ticker: 'sz300750' }, referencePrice: 10 }), account()))
      .rejects.toMatchObject({ message: 'price-limit-exceeded' });
  });

  it('涨跌停按板块：北交所 30%、ST 5%', async () => {
    const bj = paperOf('tencent', 'stock', scope({ 'stock:bj430047': 13 }));
    await expect(bj.place(intent({ instrument: { venue: 'tencent', ticker: 'bj430047' }, referencePrice: 10 }), account())).resolves.toBeDefined();

    const st = paperOf('tencent', 'stock', scope({ 'stock:sh600001': 10.6 }, { name: 'ST某某' }));
    await expect(st.place(intent({ instrument: { venue: 'tencent', ticker: 'sh600001' }, referencePrice: 10 }), account()))
      .rejects.toMatchObject({ message: 'price-limit-exceeded' });
  });

  it('创业板 ST 仍走 20% 板块幅度', async () => {
    const ex = paperOf('tencent', 'stock', scope({ 'stock:sz300001': 12 }, { name: 'ST某某' }));
    await expect(ex.place(intent({ instrument: { venue: 'tencent', ticker: 'sz300001' }, referencePrice: 10 }), account())).resolves.toBeDefined();
  });

  it('checkpoint 的 equity 用最新 mark 的持仓市值，不是现金加浮盈', async () => {
    const buy = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }));
    await buy.place(intent(), account());
    const later = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 11 }));
    later.restoreState('r1', buy.readState('r1'));
    await later.snapshotExecutorSession(account(), 'r1');
    const state = later.readState('r1') as { cash: number; equity: number };
    expect(state.equity).toBeCloseTo(state.cash + 1_100, 8);
  });

  it('卖出手续费含印花税；跨日后可卖', async () => {
    const ex = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }));
    const buyScope = scope({ 'stock:sh600519': 10 });
    const buy = paperOf('tencent', 'stock', buyScope);
    await buy.place(intent(), account());
    // 用一个「第二天」的实例接管账本。
    const next = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 11 }));
    next.restoreState('r1', { ...(buy.readState('r1') as object), openedAt: T0 - DAY });
    // restore 的 boughtDay 仍是当天；这里用第二天的时钟重建执行器。
    const atNextDay = { ...buyScope, now: () => T0 + DAY } as ExecutorScope;
    const sellEx = paperOf('tencent', 'stock', atNextDay);
    sellEx.restoreState('r1', buy.readState('r1'));
    const sell = await sellEx.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 100, referencePrice: 11 }), account());
    // 成交价来自湖（10），不是 intent 的参考价 11：佣金 5；印花税 0.5；过户费 0.01；经手 0.0341；证管 0.02。
    expect(sell.feeNotional).toBeCloseTo(5 + 0.5 + 0.01 + 0.0341 + 0.02, 8);
    const snapshot = await sellEx.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.realizedPnl).toBeCloseTo(0, 8);
    void ex; void next;
  });

  it('ETF 与 A 股共用股票行情，但有独立执行器', async () => {
    const ex = paperOf('tencent', 'etf', scope({ 'stock:sh510050': 3 }));
    const fill = await ex.place(intent({ instrument: { venue: 'tencent', ticker: 'sh510050' }, referencePrice: 3 }), account());
    // 立即成交返回 `OrderFill`（`fillId`），不是挂单 `RestingOrder`。
    expect(fill.fillId).toBeDefined();
    expect('id' in fill).toBe(false);
    expect(fill.price).toBe(3);
    expect(ex.id).toBe('paper:tencent:etf');
  });

  it('限价买入按当前价成交，历史低点不触发新单', async () => {
    const ex = paperOf('tencent', 'stock', scope({
      'stock:sh600519': { at: T0, open: 10, high: 10.2, low: 9.8, close: 10 },
    }));
    const fill = await ex.place(limitIntent(10.1), account());
    expect('fillId' in fill).toBe(true);
    expect(fill.price).toBe(10);
    expect(fill.notional).toBeCloseTo(1000, 8);
    const resting = await ex.place(limitIntent(9.9, { clientOrderId: 'c2' }), account());
    expect(resting).toMatchObject({ resting: true, clientOrderId: 'c2', price: 9.9 });
    expect(await ex.openOrders(account())).toHaveLength(1);
    expect(await ex.cancel(account(), 'c2')).toBe(true);
  });

  it('限价卖出不回看当前 bar 的历史高点', async () => {
    const buy = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }));
    await buy.place(intent(), account());
    const day2 = {
      ...scope({ 'stock:sh600519': { at: T0, open: 10, high: 10.2, low: 9.9, close: 10 } }),
      now: () => T0 + DAY,
    } as ExecutorScope;
    const sellEx = paperOf('tencent', 'stock', day2);
    sellEx.restoreState('r1', buy.readState('r1'));
    const sell = await sellEx.place(limitIntent(10.1, { clientOrderId: 'c2', side: 'sell' }), account());
    expect(sell).toMatchObject({ resting: true, price: 10.1 });
  });

  it('主板 10% 涨跌停', async () => {
    const ok = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10.9 }));
    await expect(ok.place(intent(), account())).resolves.toBeDefined();
    const bad = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 11.1 }));
    await expect(bad.place(intent(), account())).rejects.toMatchObject({ message: 'price-limit-exceeded' });
  });

  it('资金不足与持仓不足分开报错', async () => {
    const poor = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }));
    await expect(poor.place(intent(), account(500))).rejects.toMatchObject({ message: 'insufficient-funds' });

    const empty = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }));
    await expect(empty.place(intent({ side: 'sell' }), account())).rejects.toMatchObject({ message: 'insufficient-position' });

    const ex = paperOf('tencent', 'stock', scope({ 'stock:sh600519': 10 }));
    await ex.place(intent(), account());
    await expect(ex.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 200 }), account()))
      .rejects.toMatchObject({ message: 'insufficient-position' });
    await expect(ex.place(intent({ clientOrderId: 'c3', side: 'sell', qty: 100 }), account()))
      .rejects.toMatchObject({ message: 't1-not-sellable' });
  });

  it('子 venue 只接本交易所的票，主 venue 不接港股', async () => {
    const sh = paperOf('tencent.sh', 'stock', scope({ 'stock:sh600519': 10 }));
    await expect(sh.place(intent({ instrument: { venue: 'tencent.sh', ticker: 'sh600519' } }), account())).resolves.toBeDefined();
    const shWrong = paperOf('tencent.sh', 'stock', scope());
    await expect(shWrong.place(intent({ instrument: { venue: 'tencent.sh', ticker: 'sz000001' } }), account()))
      .rejects.toMatchObject({ code: 'not-covered' });

    const bj = paperOf('tencent.bj', 'stock', scope({ 'stock:bj430047': 10 }));
    await expect(bj.place(intent({ instrument: { venue: 'tencent.bj', ticker: 'bj430047' } }), account())).resolves.toBeDefined();
    const bjWrong = paperOf('tencent.bj', 'stock', scope());
    await expect(bjWrong.place(intent({ instrument: { venue: 'tencent.bj', ticker: 'sh600519' } }), account()))
      .rejects.toMatchObject({ code: 'not-covered' });

    const main = paperOf('tencent', 'stock', scope());
    await expect(main.place(intent({ instrument: { venue: 'tencent.hk', ticker: 'hk00700' } }), account()))
      .rejects.toMatchObject({ code: 'not-covered' });

    const hk = paperOf('tencent.hk', 'stock', scope());
    await expect(hk.place(intent({ instrument: { venue: 'tencent.hk', ticker: 'hk00700' }, referencePrice: 300 }), account())).resolves.toBeDefined();
    const hkWrong = paperOf('tencent.hk', 'stock', scope());
    await expect(hkWrong.place(intent({ instrument: { venue: 'tencent.hk', ticker: 'sh600519' } }), account()))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('ticker 大小写不敏感，仍按板块判涨跌停', async () => {
    const ok = paperOf('tencent', 'stock', scope({ 'stock:sz300750': 12 }));
    await expect(ok.place(intent({ instrument: { venue: 'tencent', ticker: 'SZ300750' } }), account())).resolves.toBeDefined();
    const bad = paperOf('tencent', 'stock', scope({ 'stock:sz300750': 12.5 }));
    await expect(bad.place(intent({ instrument: { venue: 'tencent', ticker: 'SZ300750' } }), account()))
      .rejects.toMatchObject({ message: 'price-limit-exceeded' });
  });

  it('湖里的 A 股 symbol 是裸 6 位（带前缀的订单也能读到）', async () => {
    const ex = paperOf('tencent', 'stock', scope({ 'stock:600519': 10.5 }));
    const fill = await ex.place(intent({ referencePrice: 10 }), account());
    expect(fill.price).toBe(10.5);
  });

  it('持仓 mark 按结构化 ticker 读裸 symbol', async () => {
    const buy = paperOf('tencent', 'stock', scope({ 'stock:600519': 10 }));
    await buy.place(intent({ instrument: { venue: 'tencent', ticker: 'sh600519' }, referencePrice: 10 }), account());
    const later = paperOf('tencent', 'stock', scope({ 'stock:600519': 11 }));
    later.restoreState('r1', buy.readState('r1'));
    await later.snapshotExecutorSession(account(), 'r1');
    const state = later.readState('r1') as { cash: number; equity: number };
    expect(state.equity).toBeCloseTo(state.cash + 1_100, 8);
  });

  it('港股湖 symbol 也是裸 5 位', async () => {
    const ex = paperOf('tencent.hk', 'stock', scope({ 'stock:00700': 301 }));
    const fill = await ex.place(intent({ instrument: { venue: 'tencent.hk', ticker: 'hk00700' }, referencePrice: 300 }), account());
    expect(fill.price).toBe(301);
  });

  it('坏 checkpoint 抛错，不静默清空账本', () => {
    const ex = paperOf('tencent', 'stock', scope());
    expect(() => ex.restoreState('r1', { cash: 'nope' })).toThrow(/state-corrupt/);
  });

  it('T+1 按上海日期跨日，不跟本地时区', async () => {
    // 15:59Z = 上海 23:59；16:01Z = 上海次日 00:01。
    const buyScope = { ...scope({ 'stock:sh600519': 10 }), now: () => Date.parse('2026-11-18T15:59:00Z') } as ExecutorScope;
    const buy = paperOf('tencent', 'stock', buyScope);
    await buy.place(intent(), account());
    const sellScope = { ...scope({ 'stock:sh600519': 10 }), now: () => Date.parse('2026-11-18T16:01:00Z') } as ExecutorScope;
    const sellEx = paperOf('tencent', 'stock', sellScope);
    sellEx.restoreState('r1', buy.readState('r1'));
    await expect(sellEx.place(intent({ clientOrderId: 'c2', side: 'sell' }), account())).resolves.toBeDefined();
  });

  it('没有 bar 时限价单挂起，等下一根 bar', async () => {
    const ex = paperOf('tencent', 'stock', scope());
    const resting = await ex.place(limitIntent(9.9), account());
    expect(resting).toMatchObject({ resting: true, price: 9.9 });
  });

  it('ETF 裸代码 510050 也认', async () => {
    const ex = paperOf('tencent', 'etf', scope({ 'stock:sh510050': 3 }));
    const fill = await ex.place(intent({ instrument: { venue: 'tencent', ticker: '510050' }, referencePrice: 3 }), account());
    expect('fillId' in fill).toBe(true);
  });

  it('ETF 卖出免印花税与过户费', async () => {
    const buy = paperOf('tencent', 'etf', scope({ 'stock:sh510050': 3 }));
    await buy.place(intent({ instrument: { venue: 'tencent', ticker: 'sh510050' }, referencePrice: 3 }), account());
    const day2 = { ...scope({ 'stock:sh510050': 3 }), now: () => T0 + DAY } as ExecutorScope;
    const sellEx = paperOf('tencent', 'etf', day2);
    sellEx.restoreState('r1', buy.readState('r1'));
    const sell = await sellEx.place(intent({
      clientOrderId: 'c2',
      side: 'sell',
      instrument: { venue: 'tencent', ticker: 'sh510050' },
      referencePrice: 3,
    }), account());
    // 佣金最低 5；ETF 免印花税/过户费，但经手费 0.01023、证管费 0.006 照收。
    expect(sell.feeNotional).toBeCloseTo(5 + 0.01023 + 0.006, 8);
  });

  it('港股 T+0、双边印花税', async () => {
    const hk = scope();
    const ex = paperOf('tencent.hk', 'stock', hk);
    expect(ex.id).toBe('paper:tencent.hk:stock');
    await ex.place(intent({ instrument: { venue: 'tencent.hk', ticker: 'hk00700' }, qty: 100, referencePrice: 300 }), account());
    const sell = await ex.place(intent({ clientOrderId: 'c2', side: 'sell', instrument: { venue: 'tencent.hk', ticker: 'hk00700' }, qty: 100, referencePrice: 300 }), account());
    // 30000 × 0.03% = 9；印花税 30；过户费 0。
    expect(sell.feeNotional).toBeCloseTo(9 + 30, 8);
  });
});


describe('Tencent paper 交易时段', () => {
  it('把行情时钟查询带给 cash-paper，闭市时拒市价单', async () => {
    const seen: PaperMarketRef[] = [];
    const base = scope({ 'stock:sh600519': 10 });
    const closed = {
      ...base,
      paper: {
        ...base.paper!,
        session: async (query: PaperMarketRef) => {
          seen.push(query);
          return { open: false, nextOpenAt: T0 + DAY };
        },
      },
    } as ExecutorScope;
    const ex = paperOf('tencent', 'stock', closed);
    await expect(ex.place(intent(), account())).rejects.toThrow(/market-closed/);
    expect(seen[0]).toMatchObject({
      venue: 'tencent', marketType: 'stock', exchange: 'sh', ticker: '600519',
    });
  });
});

describe('Tencent paper A 股新规则', () => {
  it('科创板 200 股起、1 股递增', async () => {
    const ex = paperOf('tencent', 'stock', scope({ 'stock:sh688001': 10 }));
    const tooFew = await ex.place(intent({ instrument: { venue: 'tencent', ticker: 'sh688001' }, qty: 100 }), account())
      .catch((error: unknown) => error);
    expect(tooFew).toMatchObject({ code: 'rejected', message: 'order-too-small' });
    const fill = await ex.place(intent({ clientOrderId: 'c2', instrument: { venue: 'tencent', ticker: 'sh688001' }, qty: 250 }), account());
    expect('fillId' in fill).toBe(true);
  });

  it('跨境 ETF 当天可卖，股票 ETF 仍 T+1', async () => {
    const ex = paperOf('tencent', 'etf', scope({ 'stock:sh513100': 1, 'stock:sh510050': 3 }));
    await ex.place(intent({ instrument: { venue: 'tencent', ticker: 'sh513100' }, referencePrice: 1 }), account());
    const sell = await ex.place(intent({
      clientOrderId: 'c2', side: 'sell', instrument: { venue: 'tencent', ticker: 'sh513100' }, referencePrice: 1,
    }), account());
    expect('fillId' in sell).toBe(true);
    await ex.place(intent({ clientOrderId: 'c3', instrument: { venue: 'tencent', ticker: 'sh510050' }, referencePrice: 3 }), account());
    await expect(ex.place(intent({
      clientOrderId: 'c4', side: 'sell', instrument: { venue: 'tencent', ticker: 'sh510050' }, referencePrice: 3,
    }), account())).rejects.toThrow(/t1-not-sellable/);
  });

  it('科创/创业限价单受 ±2% 价格笼子约束', async () => {
    const ex = paperOf('tencent', 'stock', scope({ 'stock:sh688001': 10 }));
    await expect(ex.place(limitIntent(10.5, {
      instrument: { venue: 'tencent', ticker: 'sh688001' }, qty: 200,
    }), account())).rejects.toThrow(/price-cage-exceeded/);
    const inside = await ex.place(limitIntent(10.1, {
      clientOrderId: 'c2', instrument: { venue: 'tencent', ticker: 'sh688001' }, qty: 200,
    }), account());
    expect('fillId' in inside).toBe(true);
  });
});
