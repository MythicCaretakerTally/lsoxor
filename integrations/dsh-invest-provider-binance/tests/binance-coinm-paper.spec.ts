// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Binance **COIN-M 反向永续**模拟盘执行器。
 *
 * 这里钉的是反向合约与线性永续**不同**的那几条：
 *   · 名义 = 张数 × contractSize（USD），不是 `qty × price`；
 *   · 现金/手续费/资金费都以币计，手续费与资金费都要「USD 金额 / 价格」折成币；
 *   · 盈亏 = 张数 × contractSize × (1/开仓 − 1/平仓)，多头价格涨才赚、空头价格跌才亏；
 *   · 账本经 `readState` / `restoreState` 交给核心写 checkpoint，执行器自己不落文件。
 *
 * 湖的数据面是内存替身；`contractSize` 从 instrument 面拿（BTCUSD_PERP = 100）。
 * @module tests/host/trading/binance-coinm-paper
 */

import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar, PaperFundingRecord, TradingAccount } from 'dsh-invest';
import { createBinanceCoinmPaperExecutor } from '../src/host/binance-coinm-paper.ts';
import { binanceCoinmSymbol } from '../src/shared/market.ts';
import { expectExecutionFailure } from './helpers.ts';

const T0 = 1_700_000_000_000;
const HOUR = 3_600_000;
const CONTRACT_SIZE = 100;

function account(overrides: Partial<TradingAccount> = {}): TradingAccount {
  return {
    id: 'a1',
    label: 'paper coinm',
    executorId: 'paper:binance:inverse-btc',
    mode: 'paper',
    balance: 1,
    defaultRiskRuleId: 'full-access',
    leverage: 5,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

interface DataOptions {
  readonly bars?: Readonly<Record<string, PaperBar>>;
  readonly funding?: () => readonly PaperFundingRecord[] | undefined;
}

function scope(data: DataOptions = {}): ExecutorScope {
  return {
    root: '/tmp/paper-coinm-test',
    now: () => T0,
    egress: async () => { throw new Error('paper executor should not read egress'); },
    credentialStore: () => { throw new Error('paper executor should not read credentials'); },
    paper: {
      async instrument() {
        return { contractSize: CONTRACT_SIZE };
      },
      async bar(query) {
        return data.bars?.[query.ticker];
      },
      async funding() {
        return data.funding?.();
      },
    },
  };
}

function bar(price: number, low = price, high = price): PaperBar {
  return { at: T0, open: price, high, low, close: price };
}

function executor(options: { now?: () => number; data?: DataOptions } = {}) {
  return createBinanceCoinmPaperExecutor({
    scope: scope(options.data),
    id: 'paper:binance:inverse-btc',
    venue: 'binance',
    now: options.now ?? (() => T0),
    fundingCheckMs: 0,
  });
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1',
    executorSessionId: 'r1',
    accountId: 'a1',
    instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'BTC/USD:BTC' },
    side: 'buy',
    type: 'market',
    qty: 1,
    referencePrice: 50_000,
    basis: 'sig',
    ...overrides,
  } as OrderIntent;
}

describe('Binance COIN-M paper 执行器', () => {
  it('与线上执行器同形状：paper 模式、永续市场、两种订单', () => {
    const ex = executor({ data: { bars: { 'BTCUSD_PERP': bar(50_000) } } });
    expect(ex.id).toBe('paper:binance:inverse-btc');
    expect(ex.venue).toBe('binance');
    expect(ex.mode).toBe('paper');
    expect(ex.modes).toEqual(['paper']);
    expect(ex.market).toBe('perp');
    expect(ex.orderTypes).toEqual(['limit', 'market']);
  });

  it('名义是「张数 × contractSize」，不是「张数 × 价格」', async () => {
    const ex = executor({ data: { bars: { 'BTCUSD_PERP': bar(50_000) } } });
    expect(await ex.riskNotional!('BTCUSD_PERP', 'buy', 2, 50000, account())).toBe(200);
    await expect(ex.previewOrder!(intent(), account())).resolves.toMatchObject({ notional: 100 });
    await expect(ex.orderForm!({ account: account(), ticker: 'BTCUSD_PERP' })).resolves.toMatchObject({
      currency: 'USD', quantity: { unit: 'contract', inverse: true, contractSize: 100 },
    });
    const fill = await ex.place(intent(), account());
    expect(fill).toMatchObject({ qty: 1, price: 50_000, notional: CONTRACT_SIZE });
    // 手续费按 USD 名义折成币：100 × 5bps / 50000。
    expect(fill.feeNotional).toBeCloseTo(0.000_001, 12);

    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
        expect(snapshot.cash).toBeCloseTo(1 - 0.000_001, 12);
    expect(snapshot.positions).toEqual([{
      instrument: { venue: 'binance', market: 'inverse-btc', ticker: 'BTC/USD:BTC' },
      qty: 1,
      avgPrice: 50_000,
      markPrice: 50_000,
      notional: CONTRACT_SIZE,
      leverage: 5,
      liquidationPrice: expect.closeTo(100.2995, 3),
    }]);
  });

  it('多头：反向盈亏 = 张数 × contractSize × (1/开仓 − 1/平仓)，价格涨才赚', async () => {
    const ex = executor({ data: { bars: { 'BTCUSD_PERP': bar(50_000) } } });
    await ex.place(intent(), account());

    // 同一个执行器实例里改 mark：先建仓、再用 60k 平仓。
    const live = executor({ data: { bars: { 'BTCUSD_PERP': bar(50_000) } } });
    await live.place(intent(), account());
    // 用新的 bar 走平仓：这里借 restoreState 把状态搬到「60k 行情」的实例上。
    const state = live.readState('r1');
    const atSixty = executor({ data: { bars: { 'BTCUSD_PERP': bar(60_000) } } });
    atSixty.restoreState('r1', state);
    const close = await atSixty.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 1 }), account());
        expect(close.price).toBe(60_000);
    const snapshot = await atSixty.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions).toEqual([]);
    // 约 100 × (1/50000 − 1/60000) = 0.0003333…
    expect(snapshot.realizedPnl).toBeCloseTo(100 * (1 / 50_000 - 1 / 60_000), 12);
    expect(snapshot.cash).toBeGreaterThan(1);
  });

  it('空头：反向盈亏在价格下跌时为正（空头赚币）', async () => {
    const live = executor({ data: { bars: { 'BTCUSD_PERP': bar(50_000) } } });
    await live.place(intent({ side: 'sell' }), account());
    const state = live.readState('r1');
    const atForty = executor({ data: { bars: { 'BTCUSD_PERP': bar(40_000) } } });
    atForty.restoreState('r1', state);
    const close = await atForty.place(intent({ clientOrderId: 'c2', side: 'buy', qty: 1 }), account());
    expect(close.price).toBe(40_000);
    const snapshot = await atForty.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.realizedPnl).toBeCloseTo(100 * (1 / 50_000 - 1 / 40_000) * -1, 12);
    expect(snapshot.cash).toBeGreaterThan(1);
  });

  it('保证金按币计；余额不够一张就拒单', async () => {
    const ex = executor({ data: { bars: { 'BTCUSD_PERP': bar(50_000) } } });
    // 一张的保证金 = 100 / 50000 / 5 = 0.0004 BTC；给一半。
    await expectExecutionFailure(
      ex.place(intent(), account({ balance: 0.000_1 })),
      'rejected',
      'insufficient-margin',
    );
  });

  it('资金费按「名义 × 费率 / 标记价」折成币，正费率多头付', async () => {
    let at = T0;
    const ex = executor({
      now: () => at,
      data: {
        bars: { 'BTCUSD_PERP': bar(50_000) },
        funding: () => [{ at: T0 + 1, rate: 0.0001, markPrice: 50_000 }],
      },
    });
    await ex.place(intent(), account());
    at = T0 + HOUR;
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    // 1 × 100 × 0.0001 / 50000 = 0.0000002 BTC。
    expect(snapshot.funding).toBeCloseTo(0.000_000_2, 12);
    expect(snapshot.cash).toBeCloseTo(1 - 0.000_001 - 0.000_000_2, 12);
  });

  it('公开数据面优先：contractSize 与 markPrice 都从线上过滤器/标记价来', async () => {
    const ex = createBinanceCoinmPaperExecutor({
      scope: scope({ bars: { 'BTCUSD_PERP': bar(50_000) } }),
      id: 'paper:binance:inverse-btc', venue: 'binance', now: () => T0, fundingCheckMs: 0,
      publicData: {
        filters: async () => ({ tickSize: '0.1', stepSize: '1', minQty: 1, contractSize: 10 }),
        markPrice: async () => 51_000,
      },
    });
    await ex.place(intent(), account());
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions[0]).toMatchObject({ markPrice: 51_000, notional: 10 });
  });

  it('配了线上资金费时优先走线上，不再读湖', async () => {
    let at = T0;
    const requested: Array<[string, number, number]> = [];
    const ex = createBinanceCoinmPaperExecutor({
      scope: scope({
        bars: { 'BTCUSD_PERP': bar(50_000) },
        funding: () => [{ at: T0 + 1, rate: 0.9, markPrice: 50_000 }],
      }),
      id: 'paper:binance:inverse-btc', venue: 'binance', now: () => at, fundingCheckMs: 0,
      onlineFunding: async (symbol, from, to) => {
        requested.push([symbol, from, to]);
        return [{ at: T0 + 1, rate: 0.0001, markPrice: 50_000 }];
      },
    });
    await ex.place(intent(), account());
    at = T0 + HOUR;
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.funding).toBeCloseTo(0.000_000_2, 12);
    expect(requested).toHaveLength(1);
    expect(requested[0]![0]).toBe('BTCUSD_PERP');
  });

  it('限价单挂着等后一根 bar；maker 费按币计', async () => {
    let at = T0;
    let current: PaperBar = bar(50_000, 49_500, 50_500);
    const ex = createBinanceCoinmPaperExecutor({
      scope: {
        ...scope({ bars: { 'BTCUSD_PERP': bar(50_000) } }),
        paper: {
          async instrument() { return { contractSize: CONTRACT_SIZE }; },
          async bar() { return current; },
          async funding() { return undefined; },
        },
      },
      id: 'paper:binance:inverse-btc', venue: 'binance', now: () => at, fundingCheckMs: 0,
    });
    const resting = await ex.place(intent({ type: 'limit', limitPrice: 49_000 }), account());
    expect(resting).toMatchObject({ resting: true, price: 49_000, qty: 1 });
    expect(await ex.openOrders(account())).toMatchObject([
      { id: 'c1', clientOrderId: 'c1', qty: 1, price: 49_000, filledQty: 0 },
    ]);

    at += HOUR;
    current = { at: T0 + HOUR, open: 49_000, high: 49_200, low: 48_900, close: 49_050 };
    const view = await ex.orderStatus(account(), resting as never);
    expect(view).toMatchObject({ status: 'filled', filledQty: 1 });
    // 名义是 USD：1 张 × 100；maker 2bps 折成币 = 0.02 / 49,000。
    expect(view.filledNotional).toBe(CONTRACT_SIZE);
    expect(view.feeNotional).toBeCloseTo((CONTRACT_SIZE * 2 / 10_000) / 49_000, 12);
  });

  it('COIN-M 强平价以币计', async () => {
    const ex = createBinanceCoinmPaperExecutor({
      scope: scope({ bars: { BTCUSD_PERP: bar(50_000) } }),
      id: 'paper:binance:inverse-btc', venue: 'binance', now: () => T0, fundingCheckMs: 0,
      maintenanceMarginBps: 50, fees: { takerBps: 0, makerBps: 0 },
    });
    await ex.place(intent({ qty: 10, leverage: 5 }), account({ balance: 0.01 }));
    const one = await ex.snapshotExecutorSession(account({ balance: 0.01 }), 'r1');
    // p = C×(q + |q|×mmr) / (cash + q×C/avg) = 100×10.05 / (0.01 + 10×100/50000) = 33,500
    expect(one.positions[0]?.liquidationPrice).toBeCloseTo(33_500, 3);
  });

  it('反向合约按币强平：maintenance、fee、badDebt 都以币计', async () => {
    let price = 50_000;
    const clock = { value: T0 };
    const ex = createBinanceCoinmPaperExecutor({
      scope: {
        ...scope({ bars: { BTCUSD_PERP: bar(price) } }),
        paper: {
          async instrument() { return { contractSize: CONTRACT_SIZE }; },
          async bar() { return bar(price); },
          async funding() { return undefined; },
        },
      },
      id: 'paper:binance:inverse-btc', venue: 'binance', now: () => clock.value,
      fundingCheckMs: 0, maintenanceMarginBps: 50, liquidationFeeBps: 125,
    });
    const opened = account({ balance: 0.01 });
    await ex.place(intent({ qty: 10, leverage: 5 }), opened);
    clock.value += HOUR;
    price = 20_000;
    const effects = await ex.advance(opened, 'r1', { acknowledged: [] });
    expect(effects[0]).toMatchObject({
      kind: 'liquidation', currency: 'BTC', side: 'sell', qty: 10, price: 20_000,
      reason: 'maintenance-margin',
    });
    // 1000 USD 名义 × 1.25% / 20,000 = 0.000625 BTC。
    expect(effects[0]?.feeNotional).toBeCloseTo(0.000_625, 12);
    // 维持保证金、权益、坏账都必须以币计，不能是 USD。
    expect(effects[0]?.detail.maintenanceMargin).toBeCloseTo(0.000_25, 12);
    expect(effects[0]?.detail.equity).toBeCloseTo(-0.020_01, 12);
    expect(effects[0]?.detail.badDebt).toBeCloseTo(0.020_635, 12);
    const snapshot = await ex.snapshotExecutorSession(opened, 'r1');
    expect(snapshot.positions).toEqual([]);
    expect(snapshot.cash).toBe(0);
    expect(await ex.openOrders(opened)).toEqual([]);
    await expectExecutionFailure(ex.place(intent({ clientOrderId: 'after', qty: 1 }), opened), 'rejected', 'liquidated');
  });

  it('没有线上 bar 时限价单拒绝，市价单按参考价、平仓单放行', async () => {
    const ex = executor();
    const open = await ex.place(intent(), account()) as { price: number };
    expect(open.price).toBe(50_000);
    await expectExecutionFailure(
      ex.place(intent({ clientOrderId: 'l-no-bar', type: 'limit', limitPrice: 49_000 }), account()),
      'rejected',
      'paper-price-unavailable',
    );
    const close = await ex.place(
      intent({ clientOrderId: 'close', type: 'limit', limitPrice: 51_000, side: 'sell', reduceOnly: true }),
      account(),
    ) as { price: number };
    expect(close.price).toBe(51_000);
  });

  it('checkpoint 原样保存 contractSize 与币本位账，restore 后可继续快照', async () => {
    const ex = executor({ data: { bars: { 'BTCUSD_PERP': bar(50_000) } } });
    await ex.place(intent(), account());
    const state = ex.readState('r1') as { readonly kind?: string; readonly contractSize?: number; readonly cash?: number };
    expect(state.kind).toBe('coinm');
    expect(state.contractSize).toBe(CONTRACT_SIZE);

    const restored = executor({ data: { bars: { 'BTCUSD_PERP': bar(50_000) } } });
    restored.restoreState('r1', state);
    const snapshot = await restored.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.cash).toBeCloseTo(state.cash ?? Number.NaN, 12);
    expect(snapshot.positions[0]?.notional).toBe(CONTRACT_SIZE);
  });
});
