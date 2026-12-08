import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar, PaperInstrument, TradingAccount } from 'dsh-invest';
import {
  ashareQuantityRuleOf, createCashPaperExecutor, type CashPaperInstrumentRef, type CashPaperOptions,
} from '../src/index.ts';

const T0 = Date.parse('2026-12-04T01:30:00Z');

function bar(close: number, extra: Partial<PaperBar> = {}): PaperBar {
  return { at: T0, open: close, high: close, low: close, close, ...extra };
}

function account(): TradingAccount {
  return { id: 'a1', label: 'paper', executorId: 'paper:test:stock', mode: 'paper', balance: 100_000, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 };
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 's1', accountId: 'a1',
    instrument: { venue: 'test', ticker: 'sh600519' }, side: 'buy', type: 'market', qty: 100, referencePrice: 10,
    basis: 'test', ...overrides,
  } as OrderIntent;
}

function refOf(intent: OrderIntent): CashPaperInstrumentRef | undefined {
  const match = /^(sh|sz|bj)(\d{6})$/.exec(intent.instrument.ticker);
  return match === null ? undefined : { key: `${match[1]}${match[2]}`, code: match[2]!, exchange: match[1]! };
}

const rules: CashPaperOptions['rules'] = {
  lotSize: 100,
  t1: true,
  priceLimitBps: 1_000,
  quantityRuleOf: (ref) => ashareQuantityRuleOf(ref.code),
  priceLimitBpsOf: (ref) => (/^(?:30|301|688|689)/.test(ref.code) ? 2_000 : /^(?:4|83|87|92)/.test(ref.code) ? 3_000 : 1_000),
  priceCageBpsOf: () => 200,
  fee: { commissionBps: 3, commissionMin: 5, transferBps: 0.1, stampDutyBps: 5, stampDutyOnSellOnly: true },
};

function paper(bars: Record<string, PaperBar | number> = {}, instrument?: PaperInstrument) {
  const scope = {
    root: '/tmp/cash-paper-form',
    now: () => T0,
    egress: async () => { throw new Error('paper must not read egress'); },
    credentialStore: () => { throw new Error('paper must not read credentials'); },
    paper: {
      async bar() { return undefined; },
      async instrument() { return instrument; },
      async funding() { return []; },
    },
  } as ExecutorScope;
  return createCashPaperExecutor({
    scope,
    id: 'paper:test:stock',
    venue: 'test',
    marketType: 'stock',
    settleCurrency: 'CNY',
    rules,
    instrumentOf: refOf,
    refOfKey: (key) => refOf(intent({ instrument: { venue: 'test', ticker: key } })),
    barOf: async (ref) => {
      const value = bars[`${ref.exchange}${ref.code}`] ?? bars[ref.code];
      if (value === undefined) return undefined;
      return typeof value === 'number' ? bar(value) : value;
    },
    metaOf: async () => instrument,
    now: () => T0,
  });
}

describe('cash-paper 下单表单', () => {
  it('A 股票单：限价与市价，100 股整手，T+1，10% 涨跌停', async () => {
    const ex = paper({ sh600519: { at: T0, open: 10, high: 10, low: 10, close: 10, prevClose: 10 } }, { tickSize: 0.01 });
    const form = await ex.orderForm!({ account: account(), ticker: 'sh600519' });
    expect(form?.entries.map((entry) => entry.type)).toEqual(['limit', 'market']);
    expect(form?.quantity).toMatchObject({ unit: 'share', minQty: 100, step: 100 });
    expect(form?.settlement).toEqual({ days: 1 });
    expect(form?.price).toMatchObject({ tick: 0.01, bandBps: 1_000, prevClose: 10 });
    expect(form?.currency).toBe('CNY');
  });

  it('科创板 200 股起、1 股递增；北交所 100 股起、1 股递增', async () => {
    const star = paper({ sh688981: 10 });
    await expect(star.orderForm!({ account: account(), ticker: 'sh688981' })).resolves.toMatchObject({
      quantity: { minQty: 200, step: 1 },
      price: { bandBps: 2_000 },
    });
    const bj = paper({ bj430047: 10 });
    await expect(bj.orderForm!({ account: account(), ticker: 'bj430047' })).resolves.toMatchObject({
      quantity: { minQty: 100, step: 1 },
      price: { bandBps: 3_000 },
    });
  });

  it('拿不到标的规格时退回 rules：tick 缺席、数量按 lotSize', async () => {
    const form = await paper({}).orderForm!({ account: account(), ticker: 'sh600519' });
    expect(form?.quantity).toMatchObject({ minQty: 100, step: 100 });
    expect(form?.price.tick).toBeUndefined();
  });

  it('不能下单的标的抛 not-covered', async () => {
    const ex = paper({});
    await expect(ex.orderForm!({ account: account(), ticker: 'bad' })).rejects.toMatchObject({ code: 'not-covered' });
  });

  it('逐标的 T+1：ETF T+0 表单写 days 0', async () => {
    const ex = paper({}, undefined);
    const scoped = createCashPaperExecutor({
      scope: { root: '/tmp', now: () => T0, egress: async () => { throw new Error('no'); }, credentialStore: () => { throw new Error('no'); } },
      id: 'paper:test:etf', venue: 'test', marketType: 'etf', settleCurrency: 'CNY',
      rules: { ...rules, mixedSettlement: true, t1Of: (ref) => ref.code !== '513100' },
      instrumentOf: refOf,
      refOfKey: (key) => refOf(intent({ instrument: { venue: 'test', ticker: key } })),
      barOf: async () => undefined,
    });
    await expect(scoped.orderForm!({ account: account(), ticker: 'sh513100' })).resolves.toMatchObject({ settlement: { days: 0 } });
    await expect(scoped.orderForm!({ account: account(), ticker: 'sh510300' })).resolves.toMatchObject({ settlement: { days: 1 } });
    void ex;
  });

  it('预览报出数量问题与费用', async () => {
    const ex = paper({ sh600519: 10 }, { tickSize: 0.01 });
    await expect(ex.previewOrder!(intent({ type: 'limit', limitPrice: 10, qty: 105 }), account()))
      .resolves.toMatchObject({ issues: ['order-lot-size'] });
    await expect(ex.previewOrder!(intent({ type: 'limit', limitPrice: 10, qty: 100 }), account()))
      .resolves.toMatchObject({ qty: 100, price: 10, notional: 1_000, fee: 5.01, issues: [] });
  });

  it('预览报出涨跌停、笼子与停牌，不读账本', async () => {
    const ex = paper({ sh600519: { at: T0, open: 10, high: 10, low: 10, close: 10, prevClose: 10 } }, { tickSize: 0.01 });
    await expect(ex.previewOrder!(intent({ type: 'limit', limitPrice: 12, qty: 100 }), account()))
      .resolves.toMatchObject({ issues: ['price-limit-exceeded'] });
    await expect(ex.previewOrder!(intent({ type: 'limit', limitPrice: 10.5, qty: 100 }), account()))
      .resolves.toMatchObject({ issues: ['price-cage-exceeded'] });
    await expect(ex.previewOrder!(intent({ type: 'limit', limitPrice: 10, qty: 100 }), account()))
      .resolves.toMatchObject({ issues: [] });
  });
});
