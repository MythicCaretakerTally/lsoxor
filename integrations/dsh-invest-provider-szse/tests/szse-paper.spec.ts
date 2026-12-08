// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 深交所 ETF 模拟盘：只吃日线，但按境内 ETF 的规则记账。
 * @module tests/host/trading/szse-paper
 */

import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar, PaperMarketRef, TradingAccount } from 'dsh-invest';
import type { SzsePaperExecutor } from '../src/host/szse-paper.ts';
import { szseManifests } from '../src/shared/manifest.ts';

const T0 = 1_700_000_000_000;

function bar(price: number): PaperBar {
  return { at: T0, open: price, high: price, low: price, close: price };
}

function scope(prices: Readonly<Record<string, number | PaperBar>> = {}): ExecutorScope {
  return {
    root: '/tmp/szse-paper',
    now: () => T0,
    egress: async () => { throw new Error('paper must not read egress'); },
    credentialStore: () => { throw new Error('paper must not read credentials'); },
    paper: {
      async instrument() { return { stepSize: 100, minQty: 100 }; },
      async bar(query) {
        const value = prices[query.ticker];
        if (value === undefined) return undefined;
        return typeof value === 'number' ? bar(value) : value;
      },
      async funding() { return []; },
    },
  };
}

function account(balance = 100_000): TradingAccount {
  return { id: 'a1', label: 'etf paper', executorId: 'paper:szse:etf', mode: 'paper', balance, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 };
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1',
    executorSessionId: 'es1',
    accountId: 'a1',
    instrument: { venue: 'szse', ticker: '159915' },
    side: 'buy',
    type: 'market',
    qty: 100,
    referencePrice: 10,
    basis: 'sig',
    ...overrides,
  } as OrderIntent;
}

function limitIntent(limitPrice: number, overrides: Partial<Extract<OrderIntent, { type: 'limit' }>> = {}): OrderIntent {
  return {
    clientOrderId: 'c1',
    executorSessionId: 'es1',
    accountId: 'a1',
    instrument: { venue: 'szse', ticker: '159915' },
    side: 'buy',
    type: 'limit',
    qty: 100,
    limitPrice,
    basis: 'sig',
    ...overrides,
  } as OrderIntent;
}

/**
 * 从 manifest 投影出 ETF paper 执行器。
 *
 * `ExecutionFacet.createIn` 声明的是基类 `TradingExecutor`（`place` 返回 `unknown`，
 * 快照/账本方法可选）；本包的切面永交给 `createSzsePaperExecutor`，所以收窄回它自己
 * 的类型，用例才能读 `feeNotional` 与账本方法而不必逐个断言返回形状。
 */
function executorOf(scopeValue: ExecutorScope): SzsePaperExecutor {
  const manifest = szseManifests()[0]!;
  return manifest.facets.execution!.createIn!('paper', 'etf', scopeValue) as SzsePaperExecutor;
}

function paperOf(prices: Readonly<Record<string, number | PaperBar>> = {}) {
  return executorOf(scope(prices));
}

describe('SZSE ETF paper 执行器', () => {
  it('manifest 投影出 paper:szse:etf，并声明日线湖', () => {
    const manifest = szseManifests()[0]!;
    expect(manifest.facets.execution!.caps.markets).toEqual(['etf']);
    expect(manifest.facets.lake!.caps.markets).toEqual(['etf']);
    expect(paperOf().id).toBe('paper:szse:etf');
  });

  it('买入 100 份：佣金最低 5 元，ETF 免印花税/过户费', async () => {
    const ex = paperOf({ '159915': 10 });
    const fill = await ex.place(intent(), account());
    expect(fill.feeNotional).toBeCloseTo(5.0541, 8);
    const snapshot = await ex.snapshotExecutorSession(account(), 'es1');
    expect(snapshot.cash).toBeCloseTo(100_000 - 1_000 - 5.0541, 8);
  });

  it('T+1：当天买入当天不能卖', async () => {
    const ex = paperOf({ '159915': 10 });
    await ex.place(intent(), account());
    await expect(ex.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 100 }), account()))
      .rejects.toMatchObject({ message: 't1-not-sellable' });
  });

  it('按 stepSize 取整；10% 涨跌停', async () => {
    const ex = paperOf({ '159915': 10 });
    await expect(ex.place(intent({ qty: 150 }), account())).rejects.toMatchObject({ message: 'order-lot-size' });
    const fill = await ex.place(intent({ qty: 200 }), account());
    expect(fill.qty).toBe(200);

    const bad = paperOf({ '159915': 11.5 });
    await expect(bad.place(intent(), account())).rejects.toMatchObject({ message: 'price-limit-exceeded' });
  });

  it('限价单要等 bar 振幅穿过，成交价取限价', async () => {
    const ex = paperOf({ '159915': { at: T0, open: 10, high: 10.2, low: 9.8, close: 10 } });
    const fill = await ex.place(limitIntent(9.9), account());
    expect(fill.price).toBe(9.9);
    const resting = await ex.place(limitIntent(9.7, { clientOrderId: 'c2' }), account());
    expect(resting).toMatchObject({ resting: true, price: 9.7 });
    expect(await ex.cancel(account(), 'c2')).toBe(true);
  });

  it('限价卖出在 high 穿过时按限价成交', async () => {
    const buy = paperOf({ '159915': 10 });
    await buy.place(intent(), account());
    const day2 = { ...scope({ '159915': { at: T0, open: 10, high: 10.2, low: 9.9, close: 10 } }), now: () => T0 + 86_400_000 } as ExecutorScope;
    const sellEx = executorOf(day2);
    sellEx.restoreState('es1', buy.readState('es1'));
    const sell = await sellEx.place(limitIntent(10.1, { clientOrderId: 'c2', side: 'sell' }), account());
    expect(sell.price).toBe(10.1);
  });

  it('资金不足与持仓不足分开报错', async () => {
    const poor = paperOf({ '159915': 10 });
    await expect(poor.place(intent(), account(500))).rejects.toMatchObject({ message: 'insufficient-funds' });
    const empty = paperOf({ '159915': 10 });
    await expect(empty.place(intent({ side: 'sell' }), account())).rejects.toMatchObject({ message: 'insufficient-position' });
    const ex = paperOf({ '159915': 10 });
    await ex.place(intent(), account());
    await expect(ex.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 100 }), account()))
      .rejects.toMatchObject({ message: 't1-not-sellable' });
  });

  it('标的必须是本 venue 的 6 位代码', async () => {
    const ex = paperOf({ '159915': 10 });
    await expect(ex.place(intent({ instrument: { venue: 'szse', ticker: 'AAPL' } }), account()))
      .rejects.toMatchObject({ code: 'not-covered', message: expect.stringContaining('szse-paper-instrument-invalid') });
    await expect(ex.place(intent({ instrument: { venue: 'sse', ticker: '159915' } }), account()))
      .rejects.toMatchObject({ code: 'not-covered' });
    await expect(ex.place(intent({ instrument: { venue: 'szse', ticker: '510050' } }), account()))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('旧 intent 只有 instrumentId：不再反解，直接拒单', async () => {
    const ex = paperOf({ '159915': 10 });
    const legacy = { ...intent(), instrument: undefined } as unknown as OrderIntent;
    await expect(ex.place(legacy, account()))
      .rejects.toMatchObject({ code: 'rejected', message: 'instrument-required' });
  });

  it('标的只读 instrument；旧 instrumentId 字段不再参与', async () => {
    const ex = paperOf({ '159915': 10 });
    // 旧字段故意指向另一只（且属于别的交易所）的代码：成交仍按 `instrument.ticker`。
    const stray = {
      ...intent({ instrument: { venue: 'szse', ticker: '159915' } }),
      instrumentId: '510050',
    } as unknown as OrderIntent;
    const fill = await ex.place(stray, account());
    expect(fill.price).toBe(10);
  });

  it('快照按结构化 ticker 读湖，mark 随湖价格刷新', async () => {
    const prices: Record<string, number> = { '159915': 10 };
    const ex = executorOf(scope(prices));
    const fill = await ex.place(intent({ instrument: { venue: 'szse', ticker: '159915' } }), account());
    expect(fill.price).toBe(10);

    prices['159915'] = 12;
    const snapshot = await ex.snapshotExecutorSession(account(), 'es1');
    expect(snapshot.positions[0]?.markPrice).toBe(12);
  });

  it('没有 bar 时市价单拒绝，不拿参考价编成交', async () => {
    const ex = paperOf();
    await expect(ex.place(intent(), account()))
      .rejects.toMatchObject({ code: 'not-covered', message: 'history-not-installed' });
  });

  it('坏 checkpoint 抛错，不静默清空账本', () => {
    const ex = paperOf({ '159915': 10 });
    expect(() => ex.restoreState('es1', { cash: 'nope' })).toThrow(/state-corrupt/);
  });

  it('T+1 按上海日期跨日，不跟本地时区', async () => {
    const buyScope = { ...scope({ '159915': 10 }), now: () => Date.parse('2026-11-18T15:59:00Z') } as ExecutorScope;
    const buy = executorOf(buyScope);
    await buy.place(intent(), account());
    const sellScope = { ...scope({ '159915': 10 }), now: () => Date.parse('2026-11-18T16:01:00Z') } as ExecutorScope;
    const sellEx = executorOf(sellScope);
    sellEx.restoreState('es1', buy.readState('es1'));
    await expect(sellEx.place(intent({ clientOrderId: 'c2', side: 'sell' }), account())).resolves.toBeDefined();
  });

  it('卖出无印花税，checkpoint equity 用最新 mark', async () => {
    const buy = paperOf({ '159915': 10 });
    await buy.place(intent(), account());
    // 跨日卖出：用第二天的时钟重建执行器。
    const day2 = { ...scope({ '159915': 11 }), now: () => T0 + 86_400_000 } as ExecutorScope;
    const sellEx = executorOf(day2);
    sellEx.restoreState('es1', buy.readState('es1'));
    const sell = await sellEx.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 100 }), account());
    expect(sell.feeNotional).toBeCloseTo(5.05951, 8);
    await sellEx.snapshotExecutorSession(account(), 'es1');
    const state = sellEx.readState('es1') as { cash: number; equity: number };
    expect(state.equity).toBeCloseTo(state.cash, 8);
    expect(state.cash).toBeGreaterThan(100_000);
  });
});


describe('SZSE ETF paper 交易时段', () => {
  it('闭市时把交易所时钟查询带给 cash-paper，并拒市价单', async () => {
    const seen: PaperMarketRef[] = [];
    const base = scope({ '159915': 10 });
    const closed = {
      ...base,
      paper: {
        ...base.paper!,
        session: async (query: PaperMarketRef) => {
          seen.push(query);
          return { open: false };
        },
      },
    } as ExecutorScope;
    const ex = executorOf(closed);
    await expect(ex.place(intent(), account())).rejects.toThrow(/market-closed/);
    expect(seen[0]).toMatchObject({ venue: 'szse', marketType: 'etf', exchange: 'sz', ticker: '159915' });
  });
});
