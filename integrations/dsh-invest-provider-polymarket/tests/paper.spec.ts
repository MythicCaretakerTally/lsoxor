// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Polymarket 模拟盘：概率价、long-only、零手续费、按 mark 盯市。
 * @module tests/paper
 */

import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar, TradingAccount } from 'dsh-invest';
import { polymarketManifests } from '../src/shared/manifest.ts';
import { createPolymarketPaperExecutor } from '../src/host/paper.ts';

const T0 = 1_700_000_000_000;

function bar(price: number): PaperBar {
  return { at: T0, open: price, high: price, low: price, close: price };
}

function scope(prices: Readonly<Record<string, number>> = {}): ExecutorScope {
  return {
    root: '/tmp/polymarket-paper',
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

function account(balance = 1_000): TradingAccount {
  return { id: 'a1', label: 'pm paper', executorId: 'paper:polymarket:prediction', mode: 'paper', balance, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 };
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 'es1', accountId: 'a1',
    instrument: { venue: 'polymarket', ticker: '0xabc.0' }, side: 'buy', type: 'market', qty: 100, referencePrice: 0.4,
    basis: 'sig', ...overrides,
  } as OrderIntent;
}

function paper(prices: Readonly<Record<string, number>> = {}) {
  return createPolymarketPaperExecutor({ scope: scope(prices), id: 'paper:polymarket:prediction', venue: 'polymarket', market: 'prediction', now: () => T0 });
}

describe('Polymarket paper 执行器', () => {
  it('manifest 投影出 paper:polymarket:prediction，并声明日线湖', () => {
    const manifest = polymarketManifests({ pages: 1, warn: () => {} })[0]!;
    const ex = manifest.facets.execution!.createIn!('paper', 'prediction', scope());
    expect(ex.id).toBe('paper:polymarket:prediction');
    expect(manifest.facets.lake!.caps.markets).toEqual(['prediction']);
    expect(manifest.facets.lake!.caps.kinds).toEqual(['trade']);
  });

  it('买入按概率价扣现金；卖出记已实现盈亏', async () => {
    const ex = paper({ '0xabc.0': 0.4 });
    const fill = await ex.place(intent(), account());
    expect(fill).toMatchObject({ qty: 100, price: 0.4, notional: 40 });
    expect(fill.feeNotional).toBeUndefined();
    let snapshot = await ex.snapshotExecutorSession(account(), 'es1');
    expect(snapshot.cash).toBeCloseTo(960, 8);
    expect(snapshot.positions[0]?.instrument).toEqual({ venue: 'polymarket', ticker: '0xabc.0' });

    const later = paper({ '0xabc.0': 0.55 });
    later.restoreState('es1', ex.readState('es1'));
    await later.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 40 }), account());
    snapshot = await later.snapshotExecutorSession(account(), 'es1');
    expect(snapshot.realizedPnl).toBeCloseTo(6, 8);
    expect(snapshot.cash).toBeCloseTo(960 + 22, 8);
  });

  it('没有线上 bar 时：市价单按参考价，限价单拒绝', async () => {
    const ex = paper();
    const fill = await ex.place(intent(), account());
    expect(fill.price).toBe(0.4);
    await expect(ex.place(intent({ clientOrderId: 'l-no-bar', type: 'limit', limitPrice: 0.35 }), account()))
      .rejects.toMatchObject({ message: 'paper-price-unavailable' });
  });

  it('湖查询只用结构化标的的 ticker', async () => {
    const ex = paper({ '0xdef.0': 0.4 });
    const fill = await ex.place(intent({ instrument: { venue: 'polymarket', ticker: '0xdef.0' } }), account());
    expect(fill.price).toBe(0.4);
  });

  it('不能做空；价格必须在 (0, 1]', async () => {
    const ex = paper({ '0xabc.0': 0.4 });
    await expect(ex.place(intent({ side: 'sell' }), account())).rejects.toMatchObject({ message: 'insufficient-position' });

    const tooHigh = paper();
    await expect(tooHigh.place(intent({ referencePrice: 1.2 }), account())).rejects.toMatchObject({ message: 'price-required' });
  });

  it('checkpoint 的 equity 用最新 mark', async () => {
    const buy = paper({ '0xabc.0': 0.4 });
    await buy.place(intent(), account());
    const later = paper({ '0xabc.0': 0.6 });
    later.restoreState('es1', buy.readState('es1'));
    await later.snapshotExecutorSession(account(), 'es1');
    const state = later.readState('es1') as { cash: number; equity: number };
    expect(state.equity).toBeCloseTo(state.cash + 60, 8);
  });
});

it('预测市场表单：0.001 tick、T+0、份额', async () => {
  const form = await paper().orderForm!({ account: account(), ticker: '0xabc.0' });
  expect(form?.price.tick).toBe(0.001);
  expect(form?.settlement).toEqual({ days: 0 });
  expect(form?.quantity.unit).toBe('share');
  expect(form?.entries.map((entry) => entry.type)).toEqual(['limit', 'market']);
});
