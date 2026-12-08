/**
 * FMP 美股模拟盘：只吃 1d 数据，但按美股现金账户的规则记账。
 * @module tests/host/trading/fmp-paper
 */

import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar, TradingAccount } from 'dsh-invest';
import { createFmpPaperExecutor } from '../src/host/fmp-paper.ts';
import { fmpManifests } from '../src/shared/manifest.ts';

const T0 = 1_700_000_000_000;

function bar(price: number): PaperBar {
  return { at: T0, open: price, high: price, low: price, close: price };
}

function scope(prices: Readonly<Record<string, number>> = {}): ExecutorScope {
  return {
    root: '/tmp/fmp-paper',
    now: () => T0,
    egress: async () => { throw new Error('paper must not read egress'); },
    credentialStore: () => { throw new Error('paper must not read credentials'); },
    paper: {
      async instrument() { return undefined; },
      async bar(query) {
        const price = prices[query.ticker];
        return price === undefined ? undefined : bar(price);
      },
      async funding() { return []; },
    },
  };
}

function account(balance = 10_000): TradingAccount {
  return { id: 'a1', label: 'us paper', executorId: 'paper:fmp:us-stock:1d', mode: 'paper', balance, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 };
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1',
    executorSessionId: 'es1',
    accountId: 'a1',
    instrument: { venue: 'fmp', ticker: 'AAPL' },
    side: 'buy',
    type: 'market',
    qty: 10,
    referencePrice: 100,
    basis: 'sig',
    ...overrides,
  } as OrderIntent;
}

function create(prices: Readonly<Record<string, number>> = {}) {
  return createFmpPaperExecutor({ scope: scope(prices), id: 'paper:fmp:us-stock:1d', venue: 'fmp', marketType: 'stock', now: () => T0 });
}

describe('FMP paper 执行器', () => {
  it('全周期与日线两个执行器：paper:fmp:us-stock / paper:fmp:us-stock:1d', () => {
    const manifests = fmpManifests({ credentials: undefined } as never);
    expect(manifests.map((one) => one.id)).toEqual(['fmp', 'fmp-1d', 'fmp.fx']);
    const full = manifests[0]!.facets.execution!.createIn!('paper', 'stock', scope());
    const daily = manifests[1]!.facets.execution!.createIn!('paper', 'stock', scope());
    expect(full.id).toBe('paper:fmp:us-stock');
    expect(daily.id).toBe('paper:fmp:us-stock:1d');
    expect(daily.mode).toBe('paper');
    expect(daily.market).toBe('spot');
  });

  it('按日线收盘价成交；买入零佣金', async () => {
    const ex = create({ AAPL: 100 });
    const fill = await ex.place(intent(), account());
    expect(fill).toMatchObject({ qty: 10, price: 100, notional: 1_000 });
    expect(fill.feeNotional).toBeUndefined();
    const snapshot = await ex.snapshotExecutorSession(account(), 'es1');
    expect(snapshot.cash).toBeCloseTo(9_000, 8);
    expect(snapshot.positions[0]).toMatchObject({ instrument: { venue: 'fmp', ticker: 'AAPL' }, qty: 10, avgPrice: 100 });
  });

  it('没有线上 bar 时：市价单按参考价，限价单拒绝', async () => {
    const ex = create();
    const fill = await ex.place(intent(), account());
    expect(fill.price).toBe(100);
    await expect(ex.place(intent({ clientOrderId: 'l-no-bar', type: 'limit', limitPrice: 99 }), account()))
      .rejects.toMatchObject({ message: 'paper-price-unavailable' });
  });

  it('旧 intent 只有 instrumentId：不再反解，直接拒单', async () => {
    const ex = create({ AAPL: 100 });
    const legacy = { ...intent(), instrument: undefined } as unknown as OrderIntent;
    await expect(ex.place(legacy, account()))
      .rejects.toMatchObject({ code: 'rejected', message: 'instrument-required' });
  });

  it('标的只读 instrument；不从 instrumentId 反解', async () => {
    const ex = create({ AAPL: 100, MSFT: 50 });
    // 旧字段故意指向另一只票：成交价仍取 `instrument.ticker` 的 AAPL。
    const stray = {
      ...intent({ instrument: { venue: 'fmp', ticker: 'AAPL' } }),
      instrumentId: 'MSFT',
    } as unknown as OrderIntent;
    const fill = await ex.place(stray, account());
    expect(fill.price).toBe(100);
  });

  it('卖出收 SEC 费 + TAF，现金账户不能做空', async () => {
    const ex = create({ AAPL: 100 });
    await ex.place(intent(), account());
    const sell = await ex.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 10 }), account());
    // 1000 × 0.00278% + 10 × 0.000166
    expect(sell.feeNotional).toBeCloseTo(1_000 * 0.0000278 + 10 * 0.000166, 10);

    const short = create({ AAPL: 100 });
    await expect(short.place(intent({ side: 'sell', qty: 1 }), account()))
      .rejects.toMatchObject({ message: 'insufficient-position' });
  });

  it('T+0：同日买入即可卖出', async () => {
    const ex = create({ AAPL: 100 });
    await ex.place(intent(), account());
    await expect(ex.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 5 }), account())).resolves.toBeDefined();
  });

  it('碎股按整数股向下取整；不足 1 股拒单', async () => {
    const ex = create({ AAPL: 100 });
    const fill = await ex.place(intent({ qty: 2.9 }), account());
    expect(fill.qty).toBe(2);
    await expect(ex.place(intent({ clientOrderId: 'c2', qty: 0.5 }), account()))
      .rejects.toMatchObject({ message: 'order-too-small' });
  });

  it('checkpoint 的 equity 用最新 mark', async () => {
    const buy = create({ AAPL: 100 });
    await buy.place(intent(), account());
    const later = create({ AAPL: 110 });
    later.restoreState('es1', buy.readState('es1'));
    await later.snapshotExecutorSession(account(), 'es1');
    const state = later.readState('es1') as { cash: number; equity: number };
    expect(state.equity).toBeCloseTo(state.cash + 100, 8);
  });
});

it('美股表单：USD、份额、T+1', async () => {
  const form = await create().orderForm!({ account: account(), ticker: 'AAPL' });
  expect(form?.currency).toBe('USD');
  expect(form?.quantity.unit).toBe('share');
  expect(form?.settlement).toEqual({ days: 1 });
  expect(form?.entries.map((entry) => entry.type)).toEqual(['limit', 'market']);
});
