// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance **现货**模拟盘执行器。
 *
 * 与永续分开测：现货没有保证金/杠杆/资金费，费用从 quote cash 扣，持仓只增不减到 0；
 * 用同一根已安装 bar 撮合，并受 instrument.json 的 tick/step/minNotional 约束。
 * @module tests/host/trading/binance-spot-paper
 */

import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar, PaperBarQuery, PaperInstrument, TradingAccount } from 'dsh-invest';
import { createBinanceSpotPaperExecutor } from '../src/host/binance-spot-paper.ts';
import { expectExecutionFailure, expectSyncExecutionFailure } from './helpers.ts';

const T0 = 1_700_000_000_000;
const HOUR = 3_600_000;

function account(overrides: Partial<TradingAccount> = {}): TradingAccount {
  return {
    id: 'a1', label: 'paper spot', executorId: 'paper:binance:spot', mode: 'paper',
    balance: 10_000, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1,
    ...overrides,
  };
}

interface DataOptions {
  readonly bars?: Readonly<Record<string, PaperBar>>;
  readonly instrument?: PaperInstrument;
}

function scope(data: DataOptions = {}): ExecutorScope {
  return {
    root: '/tmp/paper-test',
    now: () => T0,
    egress: async () => { throw new Error('paper executor should not read egress'); },
    credentialStore: () => { throw new Error('paper executor should not read credentials'); },
    paper: {
      async instrument() { return data.instrument; },
      async bar(query) {
        return data.bars?.[query.ticker];
      },
      async funding() { return undefined; },
    },
  };
}

function bar(price: number, low = price, high = price): PaperBar {
  return { at: T0, open: price, high, low, close: price };
}

function executor(options: { now?: () => number; data?: DataOptions } = {}) {
  return createBinanceSpotPaperExecutor({
    scope: scope(options.data),
    id: 'paper:binance:spot',
    venue: 'binance',
    now: options.now ?? (() => T0),
  });
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
    side: 'buy', type: 'market', qty: 0.1, referencePrice: 60_000, basis: 'sig',
    ...overrides,
  } as OrderIntent;
}

describe('Binance 现货 paper 执行器', () => {
  it('与永续执行器分离:现货市场、两种订单', () => {
    const ex = executor();
    expect(ex.id).toBe('paper:binance:spot');
    expect(ex.market).toBe('spot');
    expect(ex.modes).toEqual(['paper']);
    expect(ex.orderTypes).toEqual(['limit', 'market']);
  });

  it('买入扣现金与 10bps 手续费;卖出记已实现盈亏', async () => {
    let price = 60_000;
    const clock = { value: T0 };
    const ex = createBinanceSpotPaperExecutor({
      scope: {
        ...scope({ bars: { BTCUSDT: bar(price) } }),
        paper: {
          async instrument() { return undefined; },
          async bar() { return bar(price); },
          async funding() { return undefined; },
        },
      },
      id: 'paper:binance:spot', venue: 'binance', now: () => clock.value,
    });
    const fill = await ex.place(intent(), account()) as { feeNotional?: number };
    expect(fill.feeNotional).toBeCloseTo(6, 10);

    clock.value += HOUR;
    price = 61_000;
    let snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.cash).toBeCloseTo(3_994, 10);
    expect(snapshot.equity).toBeCloseTo(10_094, 10);

    await ex.place(intent({ clientOrderId: 'sell', side: 'sell', qty: 0.05 }), account());
    snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.realizedPnl).toBeCloseTo(50, 10);
    expect(snapshot.cash).toBeCloseTo(3_994 + 3_050 - 3.05, 10);
    expect(snapshot.positions[0]).toMatchObject({ qty: 0.05 });
  });

  it('只做多:卖超持仓、reduce-only 买入都拒绝', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    await expectExecutionFailure(
      ex.place(intent({ side: 'sell' }), account()),
      'rejected',
      'insufficient-position',
    );
    await expectExecutionFailure(
      ex.place(intent({ reduceOnly: true }), account()),
      'rejected',
      'reduce-only-no-short',
    );
    await ex.place(intent({ qty: 0.1 }), account());
    await expectExecutionFailure(
      ex.place(intent({ clientOrderId: 'over', side: 'sell', qty: 0.2 }), account()),
      'rejected',
      'insufficient-position',
    );
  });

  it('现金不足拒绝买入', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    await expectExecutionFailure(
      ex.place(intent({ qty: 1 }), account({ balance: 10 })),
      'rejected',
      'insufficient-funds',
    );
  });

  it('标的属于另一个 venue → not-covered(不是裸 Error)', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    await expectExecutionFailure(
      ex.place(intent({ instrument: { venue: 'other', ticker: 'BTCUSDT' } }), account()),
      'not-covered',
      'history-venue-mismatch: other:BTCUSDT 不属于 binance',
    );
  });

  it('可立即成交的限价单按对手价成交，不按自己的限价占便宜', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(59_800, 59_500, 60_500) } } });
    // 买 59,800 而现价 59,800：可成交，成交价是现价。
    const fill = await ex.place(intent({ type: 'limit', limitPrice: 59_800 }), account()) as { price: number };
    expect(fill.price).toBe(59_800);
  });

  it('不可成交的限价单转挂单，后一根 bar 穿过才按 maker 费成交', async () => {
    const clock = { value: T0 };
    let current: PaperBar = bar(60_000, 59_500, 60_500);
    const ex = createBinanceSpotPaperExecutor({
      scope: {
        ...scope({ bars: { BTCUSDT: bar(60_000) } }),
        now: () => clock.value,
        paper: {
          async instrument() { return undefined; },
          async bar() { return current; },
          async funding() { return undefined; },
        },
      },
      id: 'paper:binance:spot', venue: 'binance', now: () => clock.value,
    });

    const resting = await ex.place(intent({ type: 'limit', limitPrice: 59_000 }), account());
    expect(resting).toMatchObject({
      resting: true, clientOrderId: 'c1', qty: 0.1, price: 59_000, filledQty: 0,
    });
    expect(await ex.openOrders(account())).toMatchObject([
      {
        id: 'c1', clientOrderId: 'c1',
        instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
        side: 'buy', qty: 0.1, price: 59_000, filledQty: 0,
      },
    ]);
    // 同一根 bar 不重复撮合。
    expect(await ex.orderStatus(account(), resting as never)).toMatchObject({ status: 'open', filledQty: 0 });

    clock.value += HOUR;
    current = { at: T0 + HOUR, open: 59_000, high: 59_200, low: 58_900, close: 59_050 };
    const view = await ex.orderStatus(account(), resting as never);
    expect(view).toMatchObject({ status: 'filled', filledQty: 0.1 });
    // 挂过一根 bar 才成交 → maker 10bps：5,900 × 0.1% = 5.9。
    expect(view.filledNotional).toBeCloseTo(5_900, 10);
    expect(view.feeNotional).toBeCloseTo(5.9, 10);
    expect(await ex.openOrders(account())).toEqual([]);
    // 已成交的单不能再撤。
    expect(await ex.cancel(account(), 'c1')).toBe(false);
    const snapshot = await ex.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.positions[0]).toMatchObject({ qty: 0.1, avgPrice: 59_000 });
  });

  it('挂单可撤；撤掉后 orderStatus 报 canceled', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000, 59_500, 60_500) } } });
    const resting = await ex.place(intent({ type: 'limit', limitPrice: 59_000 }), account());
    expect(await ex.cancel(account(), 'c1')).toBe(true);
    expect(await ex.cancel(account(), 'c1')).toBe(false);
    expect(await ex.openOrders(account())).toEqual([]);
    expect(await ex.orderStatus(account(), resting as never)).toMatchObject({ status: 'canceled', filledQty: 0 });
  });

  it('post-only 会成交时拒单，不会成交时挂单', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000, 59_500, 60_500) } } });
    await expectExecutionFailure(
      ex.place(intent({ type: 'limit', limitPrice: 60_500, postOnly: true }), account()),
      'rejected',
      'paper-post-only-would-take',
    );
    const resting = await ex.place(intent({ clientOrderId: 'maker', type: 'limit', limitPrice: 59_000, postOnly: true }), account());
    expect(resting).toMatchObject({ resting: true, postOnly: true, price: 59_000 });
  });

  it('IOC / FOK 不能立即成交时拒绝，不会留在簿子上', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000, 59_500, 60_500) } } });
    await expectExecutionFailure(
      ex.place(intent({ clientOrderId: 'ioc', type: 'limit', limitPrice: 59_000, timeInForce: 'IOC' }), account()),
      'rejected',
      'paper-ioc-not-filled',
    );
    await expectExecutionFailure(
      ex.place(intent({ clientOrderId: 'fok', type: 'limit', limitPrice: 59_000, timeInForce: 'FOK' }), account()),
      'rejected',
      'paper-fok-not-filled',
    );
    expect(await ex.openOrders(account())).toEqual([]);
  });

  it('stop-market 已穿过就立即触发，没穿过就挂着等下一根 bar', async () => {
    const clock = { value: T0 };
    let current: PaperBar = bar(60_000, 59_000, 61_000);
    const ex = createBinanceSpotPaperExecutor({
      scope: {
        ...scope({ bars: { BTCUSDT: bar(60_000) } }),
        paper: {
          async instrument() { return undefined; },
          async bar() { return current; },
          async funding() { return undefined; },
        },
      },
      id: 'paper:binance:spot', venue: 'binance', now: () => clock.value,
    });

    // 先建 0.15 多头，才有东西可止损。
    await ex.place(intent({ clientOrderId: 'long', qty: 0.15 }), account());

    // 止损卖：现价 60,000 已跌破 60,500 → 立即按触发价/收盘价成交。
    const triggered = await ex.place(intent({
      clientOrderId: 'stop-now', side: 'sell', qty: 0.05, type: 'market',
      referencePrice: 60_000, stopPrice: 60_500, stopKind: 'stop', reduceOnly: true,
    }), account());
    expect(triggered).toMatchObject({ clientOrderId: 'stop-now', qty: 0.05 });

    // 没穿过的止损卖挂单；下一根 bar 跌破才成交。
    const resting = await ex.place(intent({
      clientOrderId: 'stop-wait', side: 'sell', qty: 0.05, type: 'market',
      referencePrice: 60_000, stopPrice: 58_000, stopKind: 'stop', reduceOnly: true,
    }), account());
    expect(resting).toMatchObject({ resting: true, triggerPrice: 58_000, entryType: 'stop-market' });

    clock.value += HOUR;
    current = { at: T0 + HOUR, open: 59_000, high: 59_100, low: 57_500, close: 57_800 };
    const view = await ex.orderStatus(account(), resting as never);
    expect(view).toMatchObject({ status: 'filled', filledQty: 0.05 });
    // 跳空穿过止损价：成交只会更差（57,800），不会回到 58,000。
    expect(view.filledNotional).toBeCloseTo(2_890, 10);
  });

  it('止损限价：触发后限价没被摸到就继续挂着，摸到才成交', async () => {
    const clock = { value: T0 };
    let current: PaperBar = bar(60_000, 59_000, 60_100);
    const ex = createBinanceSpotPaperExecutor({
      scope: {
        ...scope({ bars: { BTCUSDT: bar(60_000) } }),
        paper: {
          async instrument() { return undefined; },
          async bar() { return current; },
          async funding() { return undefined; },
        },
      },
      id: 'paper:binance:spot', venue: 'binance', now: () => clock.value,
    });
    // 买止损限价：触发 60,500、限价 60,000（回到 60,000 才买）；现价 60,000 未触发。
    const resting = await ex.place(intent({
      clientOrderId: 'sl', qty: 0.1, type: 'limit', limitPrice: 60_000,
      stopPrice: 60_500, stopKind: 'stop',
    }), account());
    expect(resting).toMatchObject({ resting: true, triggerPrice: 60_500, price: 60_000 });

    // 下一根 bar 触发，但没有跌回 60,000 → 仍挂着。
    clock.value += HOUR;
    current = { at: T0 + HOUR, open: 60_100, high: 60_550, low: 60_050, close: 60_400 };
    expect(await ex.orderStatus(account(), resting as never)).toMatchObject({ status: 'open', filledQty: 0 });

    // 再下一根 bar 跌回 60,000 → 成交。
    clock.value += HOUR;
    current = { at: T0 + 2 * HOUR, open: 60_400, high: 60_450, low: 59_900, close: 60_000 };
    const view = await ex.orderStatus(account(), resting as never);
    expect(view).toMatchObject({ status: 'filled', filledQty: 0.1 });
    expect(view.filledNotional).toBeCloseTo(6_000, 10);
  });

  it('追踪止损跟着最高价回撤触发', async () => {
    const clock = { value: T0 };
    let current: PaperBar = bar(60_000, 59_900, 60_000);
    const ex = createBinanceSpotPaperExecutor({
      scope: {
        ...scope({ bars: { BTCUSDT: bar(60_000) } }),
        paper: {
          async instrument() { return undefined; },
          async bar() { return current; },
          async funding() { return undefined; },
        },
      },
      id: 'paper:binance:spot', venue: 'binance', now: () => clock.value,
    });
    await ex.place(intent(), account());
    const resting = await ex.place(intent({
      clientOrderId: 'trail', side: 'sell', qty: 0.1, type: 'market',
      referencePrice: 60_000, trailingStop: { percent: 5 },
    }), account());
    expect(resting).toMatchObject({ resting: true, entryType: 'trailing-stop' });

    // 先涨到 66,000（极值），5% 回撤线是 62,700。
    clock.value += HOUR;
    current = { at: T0 + HOUR, open: 60_000, high: 66_000, low: 59_900, close: 65_000 };
    expect(await ex.orderStatus(account(), resting as never)).toMatchObject({ status: 'open', filledQty: 0 });

    // 跌到 62,000 触发；成交价是回撤线 62,700。
    clock.value += HOUR;
    current = { at: T0 + 2 * HOUR, open: 65_000, high: 65_100, low: 62_000, close: 62_100 };
    const view = await ex.orderStatus(account(), resting as never);
    expect(view).toMatchObject({ status: 'filled', filledQty: 0.1 });
    expect(view.filledNotional).toBeCloseTo(6_270, 10);
  });

  it('挂单随 checkpoint 往返：订单簿与历史都恢复', async () => {
    const ex = executor({ data: { bars: { BTCUSDT: bar(60_000, 59_500, 60_500) } } });
    await ex.place(intent({ type: 'limit', limitPrice: 59_000 }), account());
    const state = ex.readState('r1');
    const next = executor({ data: { bars: { BTCUSDT: bar(60_000, 59_500, 60_500) } } });
    next.restoreState('r1', state);
    expect(await next.openOrders(account())).toMatchObject([
      { clientOrderId: 'c1', id: 'c1', qty: 0.1, price: 59_000, filledQty: 0 },
    ]);
  });

  it('用 instrument.json 的 tick/step/minQty/minNotional 约束', async () => {
    const ex = executor({
      data: { bars: { BTCUSDT: bar(60_000) }, instrument: { tickSize: 0.1, stepSize: 0.001, minQty: 0.001, minNotional: 5 } },
    });
    const fill = await ex.place(intent({ qty: 0.0109 }), account()) as { qty: number; price: number };
    expect(fill.qty).toBe(0.01);
    expect(fill.price).toBe(60_000);
    await expectExecutionFailure(
      ex.place(intent({ clientOrderId: 'tiny', qty: 0.0001 }), account()),
      'rejected',
      'order-too-small',
    );

    const cheap = executor({
      data: { bars: { BTCUSDT: bar(1_000) }, instrument: { stepSize: 0.001, minQty: 0.001, minNotional: 5 } },
    });
    await expectExecutionFailure(
      cheap.place(intent({ clientOrderId: 'notional', qty: 0.001 }), account()),
      'rejected',
      'order-too-small',
    );
  });

  it('公开数据面优先：filters 约束数量，markPrice 用于快照估值', async () => {
    const ex = createBinanceSpotPaperExecutor({
      scope: scope({ bars: { BTCUSDT: bar(60_000) } }),
      id: 'paper:binance:spot', venue: 'binance', now: () => T0,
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
  });

  it('没有线上 bar 时：市价单按参考价成交，限价单拒绝（不拿委托价当成交价）', async () => {
    const ex = executor();
    const fill = await ex.place(intent(), account()) as { price: number };
    expect(fill.price).toBe(60_000);

    await expectExecutionFailure(
      ex.place(intent({ clientOrderId: 'l-no-bar', type: 'limit', limitPrice: 59_000 }), account()),
      'rejected',
      'paper-price-unavailable',
    );
    await expectExecutionFailure(
      ex.place(intent({ clientOrderId: 'fok-no-bar', type: 'limit', limitPrice: 59_000, timeInForce: 'FOK' }), account()),
      'rejected',
      'paper-price-unavailable',
    );
  });

  it('没有线上 bar 时平仓单仍放行（限价平仓按限价成交）', async () => {
    const opened = executor({ data: { bars: { BTCUSDT: bar(60_000) } } });
    await opened.place(intent(), account());
    const closing = executor();
    closing.restoreState('r1', opened.readState('r1'));
    const fill = await closing.place(
      intent({ clientOrderId: 'close', type: 'limit', limitPrice: 61_000, side: 'sell', reduceOnly: true }),
      account(),
    ) as { price: number };
    expect(fill.price).toBe(61_000);
  });

  it('账本交给核心:readState/restoreState 往返', async () => {
    const data = { bars: { BTCUSDT: bar(60_000) } };
    const first = executor({ data });
    await first.place(intent(), account());
    const state = first.readState('r1');
    expect(state).toMatchObject({
      kind: 'spot',
      cash: 3_994,
      positions: [{
        instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' },
        qty: 0.1, avgPrice: 60_000,
      }],
    });
    const next = executor({ data });
    expect(next.readState('r1')).toBeUndefined();
    next.restoreState('r1', state);
    const snapshot = await next.snapshotExecutorSession(account(), 'r1');
    expect(snapshot.cash).toBeCloseTo(3_994, 10);
    expect(snapshot.positions[0]).toMatchObject({ qty: 0.1, avgPrice: 60_000 });
  });

  it('坏状态/负持仓明确报错,不静默清空', () => {
    const ex = executor();
    expectSyncExecutionFailure(() => ex.restoreState('r1', { cash: 'bad' }), 'venue-error', 'binance-paper-state-corrupt');
    expectSyncExecutionFailure(
      () => ex.restoreState('r1', { cash: 1, positions: [{ instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' }, qty: -1, avgPrice: 1 }] }),
      'venue-error',
      'binance-paper-state-corrupt',
    );
  });

  it('旧 checkpoint 只有 instrumentId → 丢弃，不从串反解', () => {
    const ex = executor();
    expectSyncExecutionFailure(
      () => ex.restoreState('r1', {
        cash: 1,
        positions: [{ symbol: 'BTCUSDT', instrumentId: 'BTC/USDT', qty: 1, avgPrice: 1 }],
      }),
      'venue-error',
      'binance-paper-state-corrupt',
    );
    expectSyncExecutionFailure(
      () => ex.restoreState('r1', {
        cash: 1,
        positions: [],
        kind: 'spot',
        orders: [{
          clientOrderId: 'old', executorSessionId: 'r1', accountId: 'a1',
          instrumentId: 'BTC/USDT', symbol: 'BTCUSDT',
          side: 'buy', type: 'limit', entryType: 'limit', qty: 0.1, price: 59_000,
          timeInForce: 'GTC', postOnly: false, reduceOnly: false, createdAt: 1,
          status: 'open', barAt: 0, activated: true,
          filledQty: 0, filledNotional: 0, feeNotional: 0,
        }],
      }),
      'venue-error',
      'binance-paper-state-corrupt',
    );
  });

  it('没有账本时账户快照就是起始资金 + 空仓', async () => {
    const ex = executor();
    await expect(ex.snapshot(account())).resolves.toMatchObject({ cash: 10_000, positions: [], equity: 10_000, fees: 0 });
  });

  it('没有数据面时市价单退回 intent 参考价(限价单由 paper-price-unavailable 拒单)', async () => {
    const ex = createBinanceSpotPaperExecutor({
      scope: {
        root: '/tmp/paper-test', now: () => T0,
        egress: async () => { throw new Error('unused'); },
        credentialStore: () => { throw new Error('paper executor should not read credentials'); },
      },
      id: 'paper:binance:spot', venue: 'binance', now: () => T0,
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
    const bare = createBinanceSpotPaperExecutor({
      scope: {
        root: '/tmp/paper-test',
        now: () => T0,
        egress: async () => { throw new Error('paper executor should not read egress'); },
        credentialStore: () => { throw new Error('paper executor should not read credentials'); },
      },
      id: 'paper:binance:spot',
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

  it('日线变体：身份 binance-1d，行情读 binance/spot 的 1d', async () => {
    const seen: { venue?: string; market?: string; tf?: string } = {};
    const base = scope({ bars: { BTCUSDT: bar(60_000) } });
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
    const ex = createBinanceSpotPaperExecutor({
      scope: pinned,
      id: 'paper:binance:spot:1d',
      venue: 'binance-1d',
      dataVenue: 'binance',
      timeframe: '1d',
      now: () => T0,
    });
    expect(ex.id).toBe('paper:binance:spot:1d');
    await ex.place(intent(), account());
    expect(seen).toEqual({ venue: 'binance', market: 'spot', tf: '1d' });
  });
});
