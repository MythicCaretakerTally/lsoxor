// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Binance **USDⓈ-M 永续**模拟盘执行器。
 *
 * 这里钉的是「模拟盘与线上同接口，但账本在 Executor Session、计算在执行器」：
 *   · 成交价来自湖里最后一根已安装 bar，限价要等 bar 穿过；
 *   · 永续开仓只动保证金与手续费，平仓才把已实现盈亏记进现金；
 *   · 资金费按湖的结算记录逐条收/付，正费率多头付、空头收；
 *   · 账本用 `readState` / `restoreState` 交给核心写进 Executor Session 的 checkpoint，
 *     执行器自己不落任何文件。
 *
 * 湖的数据面替换成内存替身，不碰网络、不碰磁盘。
 * @module tests/host/trading/binance-usdm-paper
 */

import { describe, expect, it } from 'vitest';
import type { ExecutorScope, PaperBar, PaperFundingRecord, TradingAccount } from 'dsh-invest';
import type { PaperBarQuery } from 'dsh-invest';
import { createBinanceUsdmPaperExecutor } from '../src/host/binance-usdm-paper.ts';
import { upstreamTickerOf } from '../src/shared/market.ts';
import { expectExecutionFailure, expectSyncExecutionFailure } from './helpers.ts';

const T0 = 1_700_000_000_000;
const HOUR = 3_600_000;

function account(overrides: Partial<TradingAccount> = {}): TradingAccount {
  return {
    id: 'a1',
    label: 'paper perp',
    executorId: 'paper:binance:linear-usdt',
    mode: 'paper',
    balance: 1000,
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
    root: '/tmp/paper-test',
    now: () => T0,
    egress: async () => { throw new Error('paper executor should not read egress'); },
    credentialStore: () => { throw new Error('paper executor should not read credentials'); },
    paper: {
      async instrument() { return undefined; },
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

function executor(
  options: {
    now?: () => number;
    fundingCheckMs?: number;
    data?: DataOptions;
  } = {},
) {
  return createBinanceUsdmPaperExecutor({
    scope: scope(options.data),
    id: 'paper:binance:linear-usdt',
    venue: 'binance',
    now: options.now ?? (() => T0),
    fundingCheckMs: options.fundingCheckMs ?? 0,
  });
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1',
    executorSessionId: 'r1',
    accountId: 'a1',
    instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
    side: 'buy',
    type: 'market',
    qty: 0.01,
    referencePrice: 60_000,
    basis: 'sig',
    ...overrides,
  } as OrderIntent;
}

describe('Binance paper 执行器', () => {
  it('与线上执行器同形状:paper 模式、永续市场、两种订单', () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    expect(ex.id).toBe('paper:binance:linear-usdt');
    expect(ex.venue).toBe('binance');
    expect(ex.mode).toBe('paper');
    expect(ex.modes).toEqual(['paper']);
    expect(ex.market).toBe('perp');
    expect(ex.orderTypes).toEqual(['limit', 'market']);
    expect(ex.credentialFields).toBeUndefined();
  });

  it('结构化标的在 paper 账本里折成上游连写 symbol', async () => {
    const data = { bars: { BTCUSDT: bar(60_000) } };
    const ex = executor({ data });
    const fill = await ex.place(intent({ instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' } }), account()) as { price: number };
    expect(fill.price).toBe(60_000);
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions[0]?.instrument).toEqual({ venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' });
  });

  it('永续开仓只付手续费与保证金,名义本金不进现金', async () => {
    const data = { bars: { BTCUSDT: bar(60_000) } };
    const ex = executor({ data });
    const fill = await ex.place(intent(), account());
    expect(fill).toMatchObject({
      clientOrderId: 'c1', qty: 0.01, price: 60_000, notional: 600, feeNotional: 0.3,
    });
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.cash).toBeCloseTo(999.7, 10);
    expect(snapshot.equity).toBeCloseTo(999.7, 10);
    expect(snapshot.positions).toEqual([{
      instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
      qty: 0.01, avgPrice: 60_000, markPrice: 60_000, notional: 600, leverage: 5,
    }]);
  });

  it('市价按线上 bar 收盘价成交；没有 bar 时市价按参考价、限价拒绝', async () => {
    const noBar = executor();
    const fallback = await noBar.place(intent(), account()) as { price: number };
    expect(fallback.price).toBe(60_000);

    await expectExecutionFailure(
      noBar.place(intent({ clientOrderId: 'l-no-bar', type: 'limit', limitPrice: 59_000 }), account()),
      'rejected',
      'paper-price-unavailable',
    );

    const ex = executor({ data: { bars: { BTCUSDT: bar(61_234) } } });
    const fill = await ex.place(intent(), account()) as { price: number };
    expect(fill.price).toBe(61_234);
  });

  it('没有线上 bar 时平仓单仍放行', async () => {
    const noBar = executor();
    // 没有 bar 的市价单允许按参考价开仓；随后平仓单不再受缺价影响。
    await noBar.place(intent({ clientOrderId: 'open' }), account({ balance: 10_000 }));
    const fill = await noBar.place(
      intent({ clientOrderId: 'close', type: 'limit', limitPrice: 59_000, side: 'sell', reduceOnly: true }),
      account({ balance: 10_000 }),
    ) as { price: number };
    expect(fill.price).toBe(59_000);
  });

  it('可立即成交的限价单按现价成交，taker 费 5bps', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(59_800, 59_500, 60_500) } } });
    const fill = await ex.place(intent({ clientOrderId: 'l2', type: 'limit', limitPrice: 59_800 }), account()) as { price: number; notional: number; feeNotional?: number };
    expect(fill.price).toBe(59_800);
    expect(fill.notional).toBe(598);
    expect(fill.feeNotional).toBeCloseTo(0.299, 10);
  });

  it('不可成交的限价单转挂单，后一根 bar 穿过按 maker 费成交', async () => {
    const clock = { value: T0 };
    let current: PaperBar = bar(60_000, 59_500, 60_500);
    const ex = createBinanceUsdmPaperExecutor({
      scope: {
        ...scope({ bars: { BTCUSDT: bar(60_000) } }),
        paper: {
          async instrument() { return undefined; },
          async bar() { return current; },
          async funding() { return []; },
        },
      },
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => clock.value, fundingCheckMs: 0,
    });
    const resting = await ex.place(intent({ clientOrderId: 'l1', type: 'limit', limitPrice: 59_000 }), account());
    expect(resting).toMatchObject({ resting: true, clientOrderId: 'l1', qty: 0.01, price: 59_000 });
    expect(await ex.openOrders(account())).toMatchObject([
      {
        id: 'l1', clientOrderId: 'l1',
        instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
        qty: 0.01, price: 59_000, filledQty: 0,
      },
    ]);

    clock.value += HOUR;
    current = { at: T0 + HOUR, open: 59_000, high: 59_200, low: 58_900, close: 59_050 };
    const view = await ex.orderStatus(account(), resting as never);
    expect(view).toMatchObject({ status: 'filled', filledQty: 0.01 });
    // maker 2bps：590 × 0.02% = 0.118。
    expect(view.feeNotional).toBeCloseTo(0.118, 10);
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions[0]).toMatchObject({ qty: 0.01, avgPrice: 59_000 });
    expect(snapshot.cash).toBeCloseTo(1_000 - 0.118, 10);
  });

  it('条件单：stop-market 触发后成交，未触发时留在 openOrders', async () => {
    const clock = { value: T0 };
    let current: PaperBar = bar(60_000, 59_500, 60_500);
    const ex = createBinanceUsdmPaperExecutor({
      scope: {
        ...scope({ bars: { BTCUSDT: bar(60_000) } }),
        paper: {
          async instrument() { return undefined; },
          async bar() { return current; },
          async funding() { return []; },
        },
      },
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => clock.value, fundingCheckMs: 0,
    });
    await ex.place(intent({ clientOrderId: 'long', qty: 0.01 }), account());
    const resting = await ex.place(intent({
      clientOrderId: 'stop', side: 'sell', qty: 0.01, type: 'market',
      referencePrice: 60_000, stopPrice: 58_000, stopKind: 'stop', reduceOnly: true,
    }), account());
    expect(resting).toMatchObject({ resting: true, entryType: 'stop-market', triggerPrice: 58_000 });
    expect(await ex.openOrders(account())).toHaveLength(1);

    clock.value += HOUR;
    current = { at: T0 + HOUR, open: 59_000, high: 59_100, low: 57_500, close: 57_800 };
    const view = await ex.orderStatus(account(), resting as never);
    expect(view).toMatchObject({ status: 'filled', filledQty: 0.01 });
    // 跳空穿过止损价：成交只会更差（57,800）。
    expect(view.filledNotional).toBeCloseTo(578, 10);
    expect(await ex.openOrders(account())).toEqual([]);
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions).toEqual([]);
  });

  it('永续空头回补:已实现盈亏进现金,权益含浮盈', async () => {
    const clock = { value: T0 };
    let price = 60_000;
    const data: DataOptions = { bars: { BTCUSDT: bar(60_000) } };
    const ex = createBinanceUsdmPaperExecutor({
      scope: {
        ...scope(data),
        paper: {
          async instrument() { return undefined; },
          async bar(query: PaperBarQuery) {
            void query;
            return bar(price);
          },
          async funding() { return []; },
        },
      },
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => clock.value, fundingCheckMs: 0,
    });

    await ex.place(intent({ clientOrderId: 's1', side: 'sell', qty: 0.01 }), account());
    let snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions[0]).toMatchObject({ qty: -0.01, notional: 600 });
    expect(snapshot.cash).toBeCloseTo(999.7, 10);

    clock.value += HOUR;
    price = 59_000;
    snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.equity).toBeCloseTo(1_009.7, 10);

    // 空头回补:毛利 10,再减一次 taker 费 0.295。
    await ex.place(intent({ clientOrderId: 's2', side: 'buy', qty: 0.01 }), account());
    snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions).toEqual([]);
    expect(snapshot.cash).toBeCloseTo(1_009.405, 10);
  });

  it('被拒的单不留下手续费或已实现盈亏', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    await expectExecutionFailure(
      ex.place(intent({ qty: 0.1 }), account()),
      'rejected',
      'insufficient-margin',
    );
    await ex.place(intent({ clientOrderId: 'ok' }), account());
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.fees).toBeCloseTo(0.3, 10);
    expect(snapshot.cash).toBeCloseTo(999.7, 10);
  });

  it('保证金不足时拒绝开仓,不改账本', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    await expectExecutionFailure(
      ex.place(intent({ qty: 0.1 }), account()),
      'rejected',
      'insufficient-margin',
    );
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions).toEqual([]);
    expect(snapshot.cash).toBe(1000);
  });

  it('反手时新仓保证金不足 → rejected,且不改账本', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    await ex.place(intent({ qty: 0.01 }), account());
    // 0.01 多翻成 0.09 空:新仓保证金 1080 > 现金 999.7,整张单被拒。
    await expectExecutionFailure(
      ex.place(intent({ clientOrderId: 'flip', side: 'sell', qty: 0.1 }), account()),
      'rejected',
      'insufficient-margin',
    );
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions[0]).toMatchObject({ qty: 0.01 });
  });

  it('反手:已实现盈亏进现金,新方向按成交价另起持仓', async () => {
    let price = 60_000;
    const data: DataOptions = { bars: { BTCUSDT: bar(price) } };
    const ex = createBinanceUsdmPaperExecutor({
      scope: {
        ...scope(data),
        paper: {
          async instrument() { return undefined; },
          async bar() { return bar(price); },
          async funding() { return []; },
        },
      },
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => T0, fundingCheckMs: 0,
    });
    await ex.place(intent({ qty: 0.01 }), account());
    price = 61_000;
    await ex.place(intent({ clientOrderId: 'flip', side: 'sell', qty: 0.02 }), account());
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions[0]).toMatchObject({ qty: -0.01, avgPrice: 61_000 });
    expect(snapshot.realizedPnl).toBeCloseTo(10, 10);
    expect(snapshot.cash).toBeCloseTo(999.7 + 10 - 0.61, 10);
  });

  it('正费率多头付、空头收;资金费单独累计,不进手续费', async () => {
    const clock = { value: T0 };
    const settlement = T0 + 8 * HOUR;
    const nextSettlement = T0 + 17 * HOUR;
    const records: PaperFundingRecord[] = [
      { at: settlement, rate: 0.0001, markPrice: 60_000 },
      { at: nextSettlement, rate: 0.0001, markPrice: 60_000 },
    ];
    const ex = executor({
      data: { bars: { BTCUSDT: bar(60_000) }, funding: () => records },
      now: () => clock.value,
    });
    await ex.place(intent(), account());
    clock.value = settlement + HOUR;
    const long = await ex.snapshotExecutorSession(account(), 'r1');
    // 0.01 * 60000 * 0.0001 = 0.06;开仓手续费 0.3。
    expect(long.cash).toBeCloseTo(999.64, 10);
    expect(long.funding).toBeCloseTo(0.06, 10);

    // 同一个结算时刻只入账一次。
    await ex.snapshotExecutorSession(account(), 'r1');
    expect((await ex.snapshotExecutorSession(account(), 'r1')).cash).toBeCloseTo(999.64, 10);

    // 空头收这笔钱：在第二个结算时刻前开空。
    clock.value = nextSettlement - HOUR;
    await ex.place(intent({ clientOrderId: 'short', executorSessionId: 'r2', side: 'sell', qty: 0.01 }), account());
    clock.value = nextSettlement + HOUR;
    const short = await ex.snapshotExecutorSession(account(), 'r2');
    expect(short.cash).toBeCloseTo(999.7 + 0.06, 10);
    expect(short.funding).toBeCloseTo(-0.06, 10);
  });

  it('账户级只读数据：费率覆盖 preset，杠杆收敛到该标的档位', async () => {
    const ex = createBinanceUsdmPaperExecutor({
      scope: scope({ bars: { BTCUSDT: bar(60_000) } }),
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => T0, fundingCheckMs: 0,
      accountData: {
        source: 'live',
        fees: async () => ({ makerBps: 1, takerBps: 2 }),
        leverageBracket: async () => ({ maxLeverage: 20, maintenanceMarginBps: 100 }),
      },
    });
    const fill = await ex.place(intent({ leverage: 25 }), account({ balance: 10_000 })) as { feeNotional?: number };
    // 2 bps：600 × 0.0002 = 0.12（不是 preset 的 5 bps 0.3）。
    expect(fill.feeNotional).toBeCloseTo(0.12, 10);
    const snapshot = await ex.snapshotExecutorSession(account({ balance: 10_000 }), 'r1');
    expect(snapshot.positions[0]?.leverage).toBe(20);
  });

  it('公开数据面优先：filters 约束数量，markPrice 用于快照估值', async () => {
    const ex = createBinanceUsdmPaperExecutor({
      scope: scope({ bars: { BTCUSDT: bar(60_000) } }),
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => T0, fundingCheckMs: 0,
      publicData: {
        filters: async () => ({ tickSize: '0.1', stepSize: '0.001', minQty: 0.001, minNotional: 5 }),
        markPrice: async () => 61_000,
      },
    });
    const fill = await ex.place(intent({ qty: 0.0109 }), account()) as { qty: number; price: number };
    expect(fill.qty).toBe(0.01);
    expect(fill.price).toBe(60_000);
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions[0]?.markPrice).toBe(61_000);
    expect(snapshot.equity).toBeCloseTo(1_009.7, 8);
  });

  it('配了线上资金费时优先走线上，不再读湖', async () => {
    const clock = { value: T0 };
    const settlement = T0 + 8 * HOUR;
    const requested: Array<[string, number, number]> = [];
    const ex = createBinanceUsdmPaperExecutor({
      scope: scope({ bars: { BTCUSDT: bar(60_000) }, funding: () => [{ at: settlement, rate: 0.9, markPrice: 60_000 }] }),
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => clock.value, fundingCheckMs: 0,
      onlineFunding: async (symbol, from, to) => {
        requested.push([symbol, from, to]);
        return [{ at: settlement, rate: 0.0001, markPrice: 60_000 }];
      },
    });
    await ex.place(intent(), account());
    clock.value = settlement + HOUR;
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    // 0.01 * 60000 * 0.0001 = 0.06；如果读了湖的 0.9 会差两个数量级。
    expect(snapshot.cash).toBeCloseTo(999.64, 10);
    expect(snapshot.funding).toBeCloseTo(0.06, 10);
    expect(requested).toHaveLength(1);
    expect(requested[0]![0]).toBe('BTCUSDT');
  });

  it('拉不到资金费时不推进游标,下一次仍会补上', async () => {
    const clock = { value: T0 };
    const settlement = T0 + 8 * HOUR;
    let available = false;
    const data: DataOptions = {
      bars: { BTCUSDT: bar(60_000) },
      funding: () => available ? [{ at: settlement, rate: 0.0001, markPrice: 60_000 }] : undefined,
    };
    const ex = executor({ data, now: () => clock.value });
    await ex.place(intent(), account());
    clock.value = settlement + HOUR;
    expect((await ex.snapshotExecutorSession(account(), 'r1')).cash).toBeCloseTo(999.7, 10);

    available = true;
    const funded = await ex.snapshotExecutorSession(account(), 'r1');
    expect(funded.cash).toBeCloseTo(999.64, 10);
  });

  it('有持仓但资金费为空时，跨过结算点只告警一次且不推进游标', async () => {
    const clock = { value: T0 };
    const settlement = T0 + 8 * HOUR;
    const warnings: string[] = [];
    const ex = createBinanceUsdmPaperExecutor({
      scope: {
        ...scope({ bars: { BTCUSDT: bar(60_000) }, funding: () => [] }),
        warn: (message) => warnings.push(message),
      },
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => clock.value, fundingCheckMs: 0,
    });
    await ex.place(intent(), account());
    clock.value = settlement + HOUR;
    await ex.snapshotExecutorSession(account(), 'r1');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('资金费记录为空');

    // 同一段再查不会重复告警；游标没被推过去。
    await ex.snapshotExecutorSession(account(), 'r1');
    expect(warnings).toHaveLength(1);
    // 记录到了以后仍然能补上这笔结算。
    const data = scope({ bars: { BTCUSDT: bar(60_000) }, funding: () => [{ at: settlement, rate: 0.0001, markPrice: 60_000 }] });
    const funded = createBinanceUsdmPaperExecutor({
      scope: { ...data, warn: (message) => warnings.push(message) },
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => clock.value, fundingCheckMs: 0,
    });
    funded.restoreState('r1', ex.readState('r1'));
    const snapshot = await funded.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.cash).toBeCloseTo(999.64, 10);
  });

  it('reduce-only 只允许减仓,数量不能超过持仓', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    await expectExecutionFailure(
      ex.place(intent({ reduceOnly: true }), account()),
      'rejected',
      'reduce-only-no-position',
    );
    await ex.place(intent(), account());
    await expectExecutionFailure(
      ex.place(intent({ clientOrderId: 'same', reduceOnly: true }), account()),
      'rejected',
      'reduce-only-wrong-side',
    );
    await expectExecutionFailure(
      ex.place(intent({ clientOrderId: 'big', reduceOnly: true, side: 'sell', qty: 0.02 }), account()),
      'rejected',
      'reduce-only-exceeds-position',
    );
    const closed = await ex.place(intent({ clientOrderId: 'close', reduceOnly: true, side: 'sell', qty: 0.01 }), account());
    expect(closed).toMatchObject({ qty: 0.01, price: 60_000 });
  });

  it('标的属于另一个 venue → not-covered(不是裸 Error)', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    await expectExecutionFailure(
      ex.place(intent({ instrument: { venue: 'other', ticker: 'BTCUSDT' } }), account()),
      'not-covered',
      'history-venue-mismatch: other:BTCUSDT 不属于 binance',
    );
  });

  it('账本交给核心:readState/restoreState 往返,执行器自己不落文件', async () => {
    const data = { bars: { BTCUSDT: bar(60_000) } };
    const first = executor({ data });
    await first.place(intent(), account());
    const state = first.readState('r1');
    expect(state).toMatchObject({
      cash: 999.7,
      positions: [{
        instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
        qty: 0.01, avgPrice: 60_000,
      }],
      funding: 0,
      kind: 'usdm',
    });

    const next = executor({ data });
    expect(next.readState('r1')).toBeUndefined();
    next.restoreState('r1', state);
    const snapshot = await next.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.cash).toBeCloseTo(999.7, 10);
    expect(snapshot.positions[0]).toMatchObject({ qty: 0.01, avgPrice: 60_000 });
  });

  it('挂单随 checkpoint 往返；账户快照取最近一本账', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000, 59_500, 60_500) } } });
    await ex.place(intent({ type: 'limit', limitPrice: 59_000 }), account());
    const state = ex.readState('r1');
    const next = executor({ data: { bars: { BTCUSDT: bar(60_000, 59_500, 60_500) } } });
    next.restoreState('r1', state);
    expect(await next.openOrders(account())).toMatchObject([
      { clientOrderId: 'c1', id: 'c1', qty: 0.01, price: 59_000, filledQty: 0 },
    ]);
    // 账户页不带 Executor Session 时读最近一本，而不是永远空仓。
    await expect(next.snapshot(account())).resolves.toMatchObject({ cash: 1_000, positions: [] });
    await next.place(intent({ clientOrderId: 'fill', qty: 0.01 }), account());
    await expect(next.snapshot(account())).resolves.toMatchObject({
      positions: [{ qty: 0.01, avgPrice: 60_000 }],
    });
  });

  it('权益低于维持保证金时强制平仓，并返回可去重的 effect', async () => {
    let price = 60_000;
    const clock = { value: T0 };
    const data = { bars: { BTCUSDT: bar(price) } };
    const ex = createBinanceUsdmPaperExecutor({
      scope: {
        ...scope(data),
        paper: {
          async instrument() { return undefined; },
          async bar() { return bar(price); },
          async funding() { return []; },
        },
      },
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => clock.value,
      fundingCheckMs: 0, maintenanceMarginBps: 50, liquidationFeeBps: 125,
    });
    const opened = account({ balance: 10_000 });
    await ex.place(intent({ qty: 1, leverage: 10 }), opened);
    // 挂一张不会被触发的单，强平应把它撤掉。
    await ex.place(intent({ clientOrderId: 'rest', type: 'limit', limitPrice: 40_000 }), opened);

    clock.value += HOUR;
    price = 50_000;
    const effects = await ex.advance(opened, 'r1', { acknowledged: [] });
    expect(effects).toHaveLength(1);
    expect(effects[0]).toMatchObject({
      kind: 'liquidation',
      instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
      side: 'sell', qty: 1, price: 50_000,
      currency: 'USDT', reason: 'maintenance-margin', canceledOrderIds: ['rest'],
    });
    expect(await ex.openOrders(opened)).toEqual([]);
    const snapshot = await ex.snapshotExecutorSession(opened, 'r1');
    expect(snapshot.positions).toEqual([]);
    expect(snapshot.cash).toBe(0);
    // 重复调用 + ack 后不再返回。
    expect(await ex.advance(opened, 'r1', { acknowledged: [effects[0]!.effectId] })).toEqual([]);
    await expectExecutionFailure(ex.place(intent({ clientOrderId: 'after', qty: 1 }), opened), 'rejected', 'liquidated');
  });

  it('effect 随 checkpoint 往返，重放用同一个 id', async () => {
    let price = 60_000;
    const clock = { value: T0 };
    const make = () => createBinanceUsdmPaperExecutor({
      scope: {
        ...scope({ bars: { BTCUSDT: bar(price) } }),
        paper: {
          async instrument() { return undefined; },
          async bar() { return bar(price); },
          async funding() { return []; },
        },
      },
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => clock.value,
      fundingCheckMs: 0, maintenanceMarginBps: 50, liquidationFeeBps: 125,
    });
    const first = make();
    const opened = account({ balance: 10_000 });
    await first.place(intent({ qty: 1, leverage: 10 }), opened);
    clock.value += HOUR;
    price = 50_000;
    const before = await first.advance(opened, 'r1', { acknowledged: [] });
    const state = first.readState('r1');
    const second = make();
    second.restoreState('r1', state);
    const after = await second.advance(opened, 'r1', { acknowledged: [] });
    expect(after[0]?.effectId).toBe(before[0]?.effectId);
  });

  it('单持仓给出强平价；多持仓不给聚合值', async () => {
    const options = {
      scope: scope({ bars: { BTCUSDT: bar(60_000) } }),
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => T0,
      fundingCheckMs: 0, maintenanceMarginBps: 50, fees: { takerBps: 0, makerBps: 0 },
    } as const;
    const ex = createBinanceUsdmPaperExecutor(options);
    await ex.place(intent({ qty: 1, leverage: 10 }), account({ balance: 10_000 }));
    const one = await ex.snapshotExecutorSession(account({ balance: 10_000 }), 'r1');
    // 无手续费：(1×60000 − 10000) / (1×(1−0.005)) = 50251.256…
    expect(one.positions[0]?.liquidationPrice).toBeCloseTo(50_251.256, 3);

    // 另起一本账放两个仓位：多持仓时不给单仓强平价。
    const twoEx = createBinanceUsdmPaperExecutor(options);
    await twoEx.place(intent({ qty: 1, leverage: 10 }), account({ balance: 20_000 }));
    await twoEx.place(intent({ clientOrderId: 'c2', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT' }, qty: 1, leverage: 10 }), account({ balance: 20_000 }));
    const two = await twoEx.snapshotExecutorSession(account({ balance: 20_000 }), 'r1');
    expect(two.positions).toHaveLength(2);
    expect(two.positions.every((position) => position.liquidationPrice === undefined)).toBe(true);
  });

  it('snapshotExecutorSession 只看点名的 Executor Session,不串账', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    await ex.place(intent(), account());
    await ex.place(intent({ clientOrderId: 'c2', executorSessionId: 'r2', qty: 0.02 }), account());
    const first = await ex.snapshotExecutorSession(account(), 'r1');
    expect(first.positions[0]).toMatchObject({ qty: 0.01 });
    const second = await ex.snapshotExecutorSession(account(), 'r2');
    expect(second.positions[0]).toMatchObject({ qty: 0.02 });
  });


  it('坏状态明确报错,不静默清空', () => {
    const ex = executor();
    expectSyncExecutionFailure(() => ex.restoreState('r1', { cash: 'bad' }), 'venue-error', 'binance-paper-state-corrupt');
    expectSyncExecutionFailure(
      () => ex.restoreState('r1', { cash: 1, positions: [{ instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' }, qty: 'bad', avgPrice: 1 }] }),
      'venue-error',
      'binance-paper-state-corrupt',
    );
  });

  it('没有账本时账户快照就是起始资金 + 空仓', async () => {
    const ex = executor();
    await expect(ex.snapshot(account())).resolves.toMatchObject({ cash: 1000, positions: [], equity: 1000, funding: 0 });
    await expect(ex.snapshot(account({ balance: undefined }))).resolves.toMatchObject({ cash: 10_000, positions: [], equity: 10_000 });
  });

  it('没有数据面时市价单退回 intent 参考价(限价单由 paper-price-unavailable 拒单)', async () => {
    const ex = createBinanceUsdmPaperExecutor({
      scope: {
        root: '/tmp/paper-test', now: () => T0,
        egress: async () => { throw new Error('unused'); },
        credentialStore: () => { throw new Error('paper executor should not read credentials'); },
      },
      id: 'paper:binance:linear-usdt', venue: 'binance', now: () => T0, fundingCheckMs: 0,
    });
    const fill = await ex.place(intent({ referencePrice: 58_888 }), account()) as { price: number };
    expect(fill.price).toBe(58_888);
  });
});

describe('执行面封闭码', () => {
  it('撮合层的私有码也映射到封闭码（message 保留原文）', async () => {
    const broken = executor({ data: { bars: { BTCUSDT: bar(0) } } });
    await expectExecutionFailure(
      broken.place(intent(), account()),
      'not-covered',
      'history-not-installed',
    );
    const noPrice = executor({ data: { bars: { BTCUSDT: bar(60_000, 59_500, 60_500) } } });
    await expectExecutionFailure(
      noPrice.place(intent({ type: 'limit', limitPrice: Number.NaN }), account()),
      'rejected',
      'paper-limit-price-required',
    );
  });

  it('非法的参考价/数量映射到 rejected（私有串留在 message）', async () => {
    // 没有 paper 数据面：走纯本地账本分支，才到得了 qty 校验。
    const bare = createBinanceUsdmPaperExecutor({
      scope: {
        root: '/tmp/paper-test',
        now: () => T0,
        egress: async () => { throw new Error('paper executor should not read egress'); },
        credentialStore: () => { throw new Error('paper executor should not read credentials'); },
      },
      id: 'paper:binance:linear-usdt',
      venue: 'binance',
      now: () => T0,
    });
    await expectExecutionFailure(
      bare.place(intent({ referencePrice: 0 }), account()),
      'rejected',
      'binance-paper-price-required',
    );
    await expectExecutionFailure(
      bare.place(intent({ qty: 0 }), account()),
      'rejected',
      'binance-paper-qty-invalid',
    );
  });
});

type OrderIntent = import('dsh-invest').OrderIntent;

it('U 本位永续表单：杠杆与四条行情', async () => {
  const ex = createBinanceUsdmPaperExecutor({
    scope: scope(),
    id: 'paper:binance:linear-usdt',
    venue: 'binance',
    now: () => T0,
    fundingCheckMs: 0,
    publicData: {
      filters: async () => ({ tickSize: '0.1', stepSize: '0.001', minQty: 0.001, minNotional: 5 }),
      markPrice: async () => undefined,
    },
  });
  const form = await ex.orderForm!({ account: account(), ticker: 'BTCUSDT' });
  expect(form?.leverage).toMatchObject({ min: 1 });
  expect(form?.feeds).toEqual(['book', 'ticker', 'markPrice', 'fundingRate']);
  expect(form?.entries[0]?.fields).toContain('leverage');
  expect(form?.quantity.minNotional).toBeGreaterThan(0);
  expect(form?.price.tick).toBe(0.1);
});
