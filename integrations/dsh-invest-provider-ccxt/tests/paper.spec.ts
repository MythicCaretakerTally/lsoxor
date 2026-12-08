/**
 * CCXT 模拟盘：spot 与永续两种账本、按交易所费率、湖符号编码。
 * @module tests/paper
 */

import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar, TradingAccount } from 'dsh-invest';
import { createCcxtPaperExecutor, DEFAULT_FEE_BPS, PAPER_FEE_BPS } from '../src/host/paper.ts';
import { ccxtManifests } from '../src/shared/manifest.ts';
import { SOURCES } from '../src/shared/descriptor.ts';

const T0 = 1_700_000_000_000;

function bar(price: number): PaperBar {
  return { at: T0, open: price, high: price, low: price, close: price };
}

function scope(prices: Readonly<Record<string, number>> = {}, seen?: { ticker?: string }) {
  const executorScope: ExecutorScope = {
    root: '/tmp/ccxt-paper',
    now: () => T0,
    egress: async () => { throw new Error('paper must not read egress'); },
    credentialStore: () => { throw new Error('paper must not read credentials'); },
    paper: {
      async instrument() { return undefined; },
      async bar(query) {
        if (seen !== undefined) seen.ticker = query.ticker;
        const price = prices[query.ticker];
        return price === undefined ? undefined : bar(price);
      },
      async funding() { return []; },
    },
  };
  return executorScope;
}

function account(balance = 100_000): TradingAccount {
  return { id: 'a1', label: 'ccxt paper', executorId: 'paper:ccxt.coinbase:spot', mode: 'paper', balance, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 };
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 'es1', accountId: 'a1',
    instrument: { venue: 'gate', ticker: 'BTC/USDT' }, side: 'buy', type: 'market', qty: 1, referencePrice: 50_000,
    basis: 'sig', ...overrides,
  } as OrderIntent;
}

function spot(prices: Readonly<Record<string, number>> = {}, seen?: { ticker?: string }) {
  return createCcxtPaperExecutor({ scope: scope(prices, seen), id: 'paper:ccxt.coinbase:spot', venue: 'ccxt.coinbase', market: 'spot', now: () => T0 });
}

function perp(prices: Readonly<Record<string, number>> = {}) {
  return createCcxtPaperExecutor({ scope: scope(prices), id: 'paper:ccxt.hyperliquid:linear-pusdc', venue: 'ccxt.hyperliquid', market: 'linear-pusdc', now: () => T0 });
}

describe('CCXT paper 执行器', () => {
  it('spot：按交易所 taker 费率收双边手续费，湖符号是 encodeURIComponent', async () => {
    const seen: { ticker?: string } = {};
    const ex = spot({ 'BTC%2FUSDT': 50_000 }, seen);
    const fill = await ex.place(intent(), account());
    expect(seen.ticker).toBe('BTC%2FUSDT');
    // coinbase 60 bps：50_000 × 0.006 = 300。
    expect(fill.feeNotional).toBeCloseTo(300, 8);
    const snapshot = await ex.snapshotExecutorSession(account(), 'es1');
    expect(snapshot.cash).toBeCloseTo(100_000 - 50_000 - 300, 8);
    expect(snapshot.positions[0]).toMatchObject({ instrument: { venue: 'ccxt.coinbase', ticker: 'BTC/USDT', market: 'spot' }, qty: 1, avgPrice: 50_000 });
  });

  it('spot：卖出记已实现盈亏；不能做空', async () => {
    const ex = spot({ 'BTC%2FUSDT': 50_000 });
    await ex.place(intent(), account());
    const later = spot({ 'BTC%2FUSDT': 55_000 });
    later.restoreState('es1', ex.readState('es1'));
    const sell = await later.place(intent({ clientOrderId: 'c2', side: 'sell' }), account());
    expect(sell.feeNotional).toBeCloseTo(55_000 * 0.006, 8);
    const snapshot = await later.snapshotExecutorSession(account(), 'es1');
    expect(snapshot.realizedPnl).toBeCloseTo(5_000, 8);

    const short = spot({ 'BTC%2FUSDT': 50_000 });
    await expect(short.place(intent({ side: 'sell' }), account()))
      .rejects.toMatchObject({ message: 'insufficient-position' });
  });

  it('没有线上 bar 时：市价单按参考价，限价单拒绝（不拿委托价当成交价）', async () => {
    const ex = spot();
    const fill = await ex.place(intent(), account());
    expect(fill.price).toBe(50_000);
    await expect(ex.place(intent({ clientOrderId: 'l-no-bar', type: 'limit', limitPrice: 49_000 }), account()))
      .rejects.toMatchObject({ message: 'paper-price-unavailable' });
  });

  it('公开数据面优先：filters 约束数量，markPrice 用于快照估值', async () => {
    const ex = createCcxtPaperExecutor({
      scope: scope({ 'BTC%2FUSDT': 50_000 }),
      id: 'paper:ccxt.coinbase:spot', venue: 'ccxt.coinbase', market: 'spot', now: () => T0,
      publicData: {
        market: async () => ({ kind: 'spot' }),
        instrument: async () => ({ stepSize: 0.001, minQty: 0.001 }),
        markPrice: async () => 61_000,
        funding: async () => undefined,
      },
    });
    const fill = await ex.place(intent({ qty: 0.0109 }), account(10_000));
    expect(fill.qty).toBe(0.01);
    const snapshot = await ex.snapshotExecutorSession(account(10_000), 'es1');
    expect(snapshot.positions[0]?.markPrice).toBe(61_000);
  });

  it('永续：公开资金费历史结算进现金，mark 用线上标记价', async () => {
    const clock = { value: T0 };
    const settlement = T0 + 8 * 3_600_000;
    const ex = createCcxtPaperExecutor({
      scope: scope({ 'BTC%2FUSDT': 50_000 }),
      id: 'paper:ccxt.hyperliquid:linear-pusdc', venue: 'ccxt.hyperliquid', market: 'linear-pusdc',
      now: () => clock.value,
      publicData: {
        market: async () => ({ kind: 'linear', settle: 'PUSDC' }),
        instrument: async () => ({ stepSize: 0.001, minQty: 0.001 }),
        markPrice: async () => 50_000,
        funding: async () => [{ at: settlement, rate: 0.0001, markPrice: 50_000 }],
      },
    });
    const fill = await ex.place(intent({ qty: 1.0009, leverage: 10 }), account(10_000));
    expect(fill.qty).toBe(1);
    clock.value = settlement + 3_600_000;
    const snapshot = await ex.snapshotExecutorSession(account(10_000), 'es1');
    // hyperliquid 4.5 bps：50_000 × 0.00045 = 22.5；资金费 1 × 50_000 × 0.0001 = 5。
    expect(snapshot.fees).toBeCloseTo(22.5, 8);
    expect(snapshot.funding).toBeCloseTo(5, 8);
    expect(snapshot.cash).toBeCloseTo(10_000 - 22.5 - 5, 8);
    expect(snapshot.positions[0]?.markPrice).toBe(50_000);
  });

  it('账户级只读数据：费率覆盖 preset，杠杆收敛到该标的档位', async () => {
    const ex = createCcxtPaperExecutor({
      scope: scope({ 'BTC%2FUSDT': 50_000 }),
      id: 'paper:ccxt.hyperliquid:linear-pusdc', venue: 'ccxt.hyperliquid', market: 'linear-pusdc',
      now: () => T0,
      accountData: {
        source: 'live',
        fees: async () => ({ makerBps: 0, takerBps: 30 }),
        leverageBracket: async () => ({ maxLeverage: 10 }),
      },
    });
    const fill = await ex.place(intent({ qty: 1, leverage: 20 }), account(10_000)) as { feeNotional?: number };
    // 30 bps：50_000 × 0.003 = 150。
    expect(fill.feeNotional).toBeCloseTo(150, 8);
    const snapshot = await ex.snapshotExecutorSession(account(10_000), 'es1');
    expect(snapshot.positions[0]?.leverage).toBe(10);
  });

  it('反向永续：张数 × contractSize 算名义，手续费/资金费按币结算', async () => {
    const clock = { value: T0 };
    const settlement = T0 + 8 * 3_600_000;
    const ex = createCcxtPaperExecutor({
      scope: scope(),
      id: 'paper:ccxt.binancecoinm:inverse-btc', venue: 'ccxt.binancecoinm', market: 'inverse-btc',
      now: () => clock.value,
      publicData: {
        market: async () => ({ kind: 'inverse', contractSize: 100 }),
        instrument: async () => ({ stepSize: 1, minQty: 1, tickSize: 0.1, contractSize: 100 }),
        markPrice: async () => 50_000,
        funding: async () => [{ at: settlement, rate: 0.0001, markPrice: 50_000 }],
      },
    });
    const fill = await ex.place(intent({
      qty: 1, leverage: 10, referencePrice: 50_000,
      instrument: { venue: 'ccxt.binancecoinm', ticker: 'BTC/USD:BTC', market: 'inverse-btc' },
    }), account(1));
    // 名义 = 1 张 × 100 USD；手续费 10 bps / 50000 = 0.000002 BTC。
    expect(fill).toMatchObject({ notional: 100 });
    expect(fill.feeNotional).toBeCloseTo(0.000_002, 12);
    clock.value = settlement + 3_600_000;
    const snapshot = await ex.snapshotExecutorSession(account(1), 'es1');
    // 资金费 = 1 × 100 × 0.0001 / 50000 = 0.0000002 BTC。
    expect(snapshot.funding).toBeCloseTo(0.000_000_2, 12);
    expect(snapshot.cash).toBeCloseTo(1 - 0.000_002 - 0.000_000_2, 12);
    expect(snapshot.positions[0]).toMatchObject({ markPrice: 50_000, notional: 100 });
  });

  it('反向永续缺少 contractSize 时拒单，不猜 1', async () => {
    const ex = createCcxtPaperExecutor({
      scope: scope(),
      id: 'paper:ccxt.binancecoinm:inverse-btc', venue: 'ccxt.binancecoinm', market: 'inverse-btc',
      now: () => T0,
      publicData: {
        market: async () => ({ kind: 'inverse' }),
        instrument: async () => ({ stepSize: 1, minQty: 1 }),
        markPrice: async () => 50_000,
        funding: async () => undefined,
      },
    });
    await expect(ex.place(intent({
      qty: 1,
      leverage: 10,
      instrument: { venue: 'ccxt.binancecoinm', ticker: 'BTC/USD:BTC', market: 'inverse-btc' },
    }), account(1)))
      .rejects.toMatchObject({ message: 'contract-size-unavailable' });
  });

  it('永续：保证金 + 手续费从钱包扣，权益含未实现盈亏', async () => {
    const ex = perp({ 'BTC%2FUSDC%3AUSDC': 100 });
    const fill = await ex.place(intent({ instrument: { venue: 'gate', ticker: 'BTC/USDC:USDC' }, leverage: 10 }), account(10_000));
    // hyperliquid 4.5 bps：100 × 0.00045 = 0.045。
    expect(fill.feeNotional).toBeCloseTo(0.045, 10);
    const snapshot = await ex.snapshotExecutorSession(account(10_000), 'es1');
    expect(snapshot.cash).toBeCloseTo(10_000 - 0.045, 8);
    expect(snapshot.positions[0]).toMatchObject({ instrument: { venue: 'ccxt.hyperliquid', ticker: 'BTC/USDC:USDC', market: 'linear-pusdc' }, qty: 1, avgPrice: 100, leverage: 10 });
  });

  it('费率表有 curated 交易所，长尾用保守默认', () => {
    expect(PAPER_FEE_BPS['coinbase']).toBe(60);
    expect(PAPER_FEE_BPS['hyperliquid']).toBe(4.5);
    expect(DEFAULT_FEE_BPS).toBe(10);
  });

  it('curated manifest 在发现前就有 paper；发现后并入 live', () => {
    const coinbase = SOURCES.find((source) => source.id === 'ccxt.coinbase')!;
    const before = ccxtManifests([coinbase])[0]!;
    expect(before.facets.execution!.caps.modes).toEqual(['paper']);
    expect(before.facets.execution!.createIn!('paper', 'spot', scope()).id).toBe('paper:ccxt.coinbase:spot');

    const info = {
      id: 'coinbase', marketTypes: ['spot'], hasFetchOHLCV: true, timeframes: ['1m', '1d'],
      has: { createOrder: true, cancelOrder: true, fetchBalance: true, fetchPositions: true },
      sandbox: false, requiredCredentials: [],
    } as never;
    const after = ccxtManifests([coinbase], new Map([['coinbase', info]]))[0]!;
    expect(after.facets.execution!.caps.modes).toEqual(['paper', 'live']);
  });
});

it('现货表单：币本位数量、T+0、盘口订阅，规格读公开市场', async () => {
  const ex = createCcxtPaperExecutor({
    scope: scope(), id: 'paper:ccxt.coinbase:spot', venue: 'ccxt.coinbase', market: 'spot', now: () => T0,
    publicData: {
      market: async () => ({ kind: 'spot' }),
      instrument: async () => ({ stepSize: 0.001, minQty: 0.001, tickSize: 0.1, minNotional: 5 }),
      markPrice: async () => undefined,
      funding: async () => undefined,
    },
  });
  const form = await ex.orderForm!({ account: account(), ticker: 'BTC/USDT' });
  expect(form?.quantity).toMatchObject({ unit: 'coin', minQty: 0.001, step: 0.001, minNotional: 5 });
  expect(form?.settlement?.days).toBe(0);
  expect(form?.feeds).toContain('book');
  expect(form?.price.tick).toBe(0.1);
});

it('永续表单带杠杆与标记价 / 资金费订阅', async () => {
  const ex = perp();
  const form = await ex.orderForm!({ account: account(), ticker: 'BTC/USDT' });
  expect(form?.leverage).toMatchObject({ min: 1 });
  expect(form?.feeds).toEqual(['book', 'ticker', 'markPrice', 'fundingRate']);
  expect(form?.entries[0]?.fields).toContain('leverage');
});

it('线性合约以张数乘基础币乘数计算费用、保证金与盈亏', async () => {
  const ex = createCcxtPaperExecutor({
    scope: scope(), id: 'paper:ccxt.gate:linear-usdt', venue: 'ccxt.gate', market: 'linear-usdt', now: () => T0,
    publicData: {
      market: async () => ({ kind: 'linear', settle: 'USDT' }),
      instrument: async () => ({ contractSize: 0.001 }),
      markPrice: async () => 51000,
      funding: async () => [],
    },
  });
  expect(await ex.riskNotional!('BTC/USDT:USDT', 'buy', 2, 50000, account(20))).toBe(100);
  const fill = await ex.place(intent({ qty: 2, leverage: 10, referencePrice: 50000 }), account(20));
  expect(fill).toMatchObject({ qty: 2, notional: 100, feeNotional: 0.1 });
  const snapshot = await ex.snapshotExecutorSession(account(20), 'es1');
  expect(snapshot.positions[0]).toMatchObject({ qty: 2, notional: 102 });
  expect(snapshot.equity).toBeCloseTo(21.9);
});
