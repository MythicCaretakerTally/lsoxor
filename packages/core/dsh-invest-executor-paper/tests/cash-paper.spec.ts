// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ExecutorScope, OrderIntent, PaperBar, PaperInstrument, RestingOrder, TradingAccount } from 'dsh-invest';
import { createCashPaperExecutor, type CashPaperInstrumentRef, type CashPaperMarketSession, type CashPaperOptions } from '../src/index.ts';

const T0 = Date.parse('2026-12-04T01:30:00Z');
const DAY = 86_400_000;

function bar(close: number, extra: Partial<PaperBar> = {}): PaperBar {
  return { at: T0, open: close, high: close, low: close, close, ...extra };
}

function scope(
  bars: Record<string, PaperBar | number> = {},
  instrument?: PaperInstrument,
): ExecutorScope {
  return {
    root: '/tmp/cash-paper',
    now: () => T0,
    egress: async () => { throw new Error('paper must not read egress'); },
    credentialStore: () => { throw new Error('paper must not read credentials'); },
    paper: {
      async bar(query) {
        const value = bars[`${query.exchange}${query.ticker}`] ?? bars[query.ticker];
        if (value === undefined) return undefined;
        return typeof value === 'number' ? bar(value) : value;
      },
      async instrument() { return instrument; },
      async funding() { return []; },
    },
  };
}

function account(balance = 100_000): TradingAccount {
  return { id: 'a1', label: 'paper', executorId: 'paper:test:stock', mode: 'paper', balance, defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1 };
}

function intent(overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 's1', accountId: 'a1',
    instrument: { venue: 'test', ticker: 'sh600519' }, side: 'buy', type: 'market', qty: 100, referencePrice: 10,
    basis: 'test', ...overrides,
  } as OrderIntent;
}

function limit(limitPrice: number, overrides: Partial<OrderIntent> = {}): OrderIntent {
  return intent({ type: 'limit', limitPrice, referencePrice: 10, ...overrides } as Partial<OrderIntent>);
}

/** 只认 `sh` / `sz` 前缀的 6 位代码；规范化成裸 `sh600519`。 */
function refOf(intent: OrderIntent): CashPaperInstrumentRef | undefined {
  const text = intent.instrument.ticker.replace(/^tencent:/i, '');
  const match = /^(sh|sz|bj)(\d{6})$/.exec(text) ?? /^(\d{6})$/.exec(text);
  if (match === null) return undefined;
  const exchange = match.length === 3 ? match[1]! : text.startsWith('6') ? 'sh' : 'sz';
  const code = match.length === 3 ? match[2]! : match[1]!;
  return { key: `${exchange}${code}`, code, exchange };
}

/** 一份与 A 股规则一致的现金账户规则；用例只覆盖需要变化的那几项。 */
const paperRules: CashPaperOptions['rules'] = {
  lotSize: 100,
  t1: true,
  priceLimitBps: 1_000,
  priceLimitBpsOf: (ref) => /^(?:30|301|688)/.test(ref.code) ? 2_000 : 1_000,
  fee: { commissionBps: 3, commissionMin: 5, transferBps: 0.1, stampDutyBps: 5, stampDutyOnSellOnly: true },
};

function paper(
  bars: Record<string, PaperBar | number> = {},
  instrument?: PaperInstrument,
  now: () => number = () => T0,
  sessionOf?: (ref: CashPaperInstrumentRef) => Promise<CashPaperMarketSession | undefined>,
  extra: Partial<CashPaperOptions> = {},
) {
  const sc = scope(bars, instrument);
  return createCashPaperExecutor({
    scope: { ...sc, now },
    id: 'paper:test:stock',
    venue: 'test',
    marketType: 'stock',
    settleCurrency: 'CNY',
    rules: paperRules,
    instrumentOf: refOf,
    refOfKey: (key) => refOf(intent({ instrument: { venue: 'test', ticker: key } })),
    barOf: async (ref) => {
      const value = bars[`${ref.exchange}${ref.code}`] ?? bars[ref.code];
      if (value === undefined) return undefined;
      return typeof value === 'number' ? bar(value) : value;
    },
    metaOf: async () => instrument,
    ...(sessionOf === undefined ? {} : { sessionOf }),
    now,
    ...extra,
  });
}

describe('cash paper 执行器', () => {
  it('买入按 bar 收盘价成交，权益 = 现金 + 持仓市值（不是现金 + 浮盈）', async () => {
    const ex = paper({ sh600519: 10 });
    const fill = await ex.place(intent(), account());
    expect('fillId' in fill).toBe(true);
    if (!('fillId' in fill)) throw new Error('expected fill');
    expect(fill.price).toBe(10);
    expect(fill.feeNotional).toBeCloseTo(5.01, 8);
    const snapshot = await ex.snapshotExecutorSession(account(), 's1');
    expect(snapshot.cash).toBeCloseTo(98_994.99, 8);
    expect(snapshot.equity).toBeCloseTo(99_994.99, 8);
    expect(snapshot.positions[0]).toMatchObject({ instrument: { venue: 'test', ticker: 'sh600519' }, qty: 100, avgPrice: 10 });
  });

  it('同一只票的不同写法归一到同一个持仓', async () => {
    const buy = paper({ sh600519: 10 });
    await buy.place(intent(), account());
    const snapshot = await buy.snapshotExecutorSession(account(), 's1');
    expect(snapshot.positions).toHaveLength(1);
    // 第二天用带 venue 前缀的写法卖：必须看到同一笔持仓。
    const sell = paper({ sh600519: 10 }, undefined, () => T0 + DAY);
    sell.restoreState('s1', buy.readState('s1'));
    await expect(sell.place(intent({
      clientOrderId: 'c2', side: 'sell', type: 'limit', limitPrice: 10, qty: 100, referencePrice: 10,
      instrument: { venue: 'tencent', ticker: 'sh600519' },
    }), account())).resolves.toBeDefined();
    const after = await sell.snapshotExecutorSession(account(), 's1');
    expect(after.positions).toHaveLength(0);
  });

  it('T+1：当天买入当天不能卖，跨上海日期后可卖', async () => {
    const buy = paper({ sh600519: 10 });
    await buy.place(intent(), account());
    await expect(buy.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 100 }), account()))
      .rejects.toMatchObject({ message: 't1-not-sellable' });

    const nextDay = T0 + DAY;
    const sell = paper({ sh600519: 10 }, undefined, () => nextDay);
    sell.restoreState('s1', buy.readState('s1'));
    const fill = await sell.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 100, referencePrice: 10 }), account());
    expect('fillId' in fill).toBe(true);
  });

  it('买入必须整手；卖出允许整笔零股清仓', async () => {
    const ex = paper({ sz300750: 10 });
    await expect(ex.place(intent({ instrument: { venue: 'test', ticker: 'sz300750' }, qty: 150 }), account()))
      .rejects.toMatchObject({ message: 'order-lot-size' });

    await ex.place(intent({ instrument: { venue: 'test', ticker: 'sz300750' } }), account());
    const next = paper({ sz300750: 10 }, undefined, () => T0 + DAY);
    next.restoreState('s1', ex.readState('s1'));
    const fill = await next.place(intent({ clientOrderId: 'c2', instrument: { venue: 'test', ticker: 'sz300750' }, side: 'sell', qty: 100, referencePrice: 10 }), account());
    expect('fillId' in fill).toBe(true);
  });

  it('涨跌停：超过板块幅度拒单', async () => {
    const ex = paper({ sh600519: 11.1 });
    await expect(ex.place(intent(), account())).rejects.toMatchObject({ message: 'price-limit-exceeded' });
    const growth = paper({ sz300750: 11.5 });
    await expect(growth.place(intent({ instrument: { venue: 'test', ticker: 'sz300750' } }), account())).resolves.toBeDefined();
  });

  it('限价不穿过时挂单，撤单释放冻结', async () => {
    const ex = paper({ sh600519: { at: T0, open: 10, high: 10.2, low: 9.8, close: 10 } });
    const resting = await ex.place(limit(9.7), account()) as RestingOrder;
    expect(resting.resting).toBe(true);
    const before = await ex.snapshotExecutorSession(account(), 's1');
    expect(before.availableCash).toBeCloseTo(100_000 - 970 - 5.0097, 8);
    expect(await ex.cancel(account(), 'c1')).toBe(true);
    const after = await ex.snapshotExecutorSession(account(), 's1');
    expect(after.availableCash).toBe(100_000);
  });

  it('挂单在新 bar 穿过时成交，同一根 bar 不重复成交', async () => {
    let at = T0;
    const bars: Record<string, PaperBar | number> = {
      sh600519: { at: T0, open: 10, high: 10.2, low: 9.8, close: 10 },
    };
    const ex = paper(bars, undefined, () => at);
    await ex.place(limit(9.7), account());
    // 同一根 bar：不能成交。
    expect(await ex.orderStatus(account(), { resting: true, clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'test', ticker: 'sh600519' }, side: 'buy', type: 'limit', qty: 100, price: 9.7, filledQty: 0, createdAt: T0 }))
      .toMatchObject({ status: 'open', filledQty: 0 });

    at = T0 + DAY;
    bars['sh600519'] = { at, open: 9.9, high: 10, low: 9.6, close: 9.8 };
    const status = await ex.orderStatus(account(), { resting: true, clientOrderId: 'c1', accountId: 'a1', instrument: { venue: 'test', ticker: 'sh600519' }, side: 'buy', type: 'limit', qty: 100, price: 9.7, filledQty: 0, createdAt: T0 });
    expect(status).toMatchObject({ status: 'filled', filledQty: 100 });
    expect(status.filledNotional).toBeCloseTo(970, 8);
  });

  it('checkpoint 往返保留挂单与冻结资金', async () => {
    const ex = paper({ sh600519: { at: T0, open: 10, high: 10.2, low: 9.8, close: 10 } });
    await ex.place(limit(9.7), account());
    const state = ex.readState('s1');
    const restored = paper({ sh600519: { at: T0, open: 10, high: 10.2, low: 9.8, close: 10 } });
    restored.restoreState('s1', state);
    const snapshot = await restored.snapshotExecutorSession(account(), 's1');
    expect(snapshot.availableCash).toBeCloseTo(100_000 - 970 - 5.0097, 8);
    expect(await restored.openOrders(account())).toHaveLength(1);
  });

  it('一字涨停不能买、一字跌停不能卖；限价单在板上挂起', async () => {
    const up = paper({ sh600519: { at: T0, open: 11, high: 11, low: 11, close: 11, prevClose: 10 } });
    await expect(up.place(intent({ referencePrice: 11 }), account())).rejects.toMatchObject({ message: 'limit-up-locked' });
    const resting = await up.place(limit(11, { referencePrice: 11 }), account());
    expect(resting).toMatchObject({ resting: true, price: 11 });

    const down = paper({ sh600519: { at: T0, open: 9, high: 9, low: 9, close: 9, prevClose: 10 } });
    await expect(down.place(intent({ clientOrderId: 'c2', side: 'sell', referencePrice: 9 }), account()))
      .rejects.toMatchObject({ message: 'limit-down-locked' });
  });

  it('没有 bar 也没有参考价的市价单拒单，不编价格', async () => {
    const ex = paper({});
    await expect(ex.place(intent({ referencePrice: 0 }), account())).rejects.toMatchObject({ message: 'history-not-installed' });
  });

  it('快照给出可卖与今日买入', async () => {
    const ex = paper({ sh600519: 10 });
    await ex.place(intent(), account());
    const snapshot = await ex.snapshotExecutorSession(account(), 's1');
    expect(snapshot.positions[0]).toMatchObject({ sellableQty: 0, todayQty: 100 });
  });
});


describe('cash paper 交易时段', () => {
  it('闭市时拒绝市价单，并带上下一开盘时刻', async () => {
    const next = T0 + DAY;
    const ex = paper({ sh600519: bar(10) }, undefined, () => T0, async () => ({ open: false, nextOpenAt: next }));
    await expect(ex.place(intent(), account())).rejects.toThrow(/market-closed/);
    await expect(ex.place(intent(), account())).rejects.toThrow(new Date(next).toISOString());
  });

  it('闭市时限价单不拿旧 bar 立即成交，下一场新 bar 才撮合', async () => {
    let open = false;
    const bars: Record<string, PaperBar | number> = { sh600519: { ...bar(10), low: 9.5, high: 10.5 } };
    let at = T0;
    const ex = paper(bars, undefined, () => at, async () => ({ open, nextOpenAt: T0 + DAY }));
    const resting = await ex.place(limit(10), account());
    expect('resting' in resting).toBe(true);
    // 闭市期间看快照也不能成交。
    let snapshot = await ex.snapshotExecutorSession(account(), 's1');
    expect(snapshot.positions).toHaveLength(0);
    // 下一交易日开盘，新 bar 到达后才成交。
    open = true;
    at = T0 + DAY;
    bars['sh600519'] = { at, open: 10, high: 10.2, low: 9.8, close: 10, prevClose: 10 };
    snapshot = await ex.snapshotExecutorSession(account(), 's1');
    expect(snapshot.positions[0]).toMatchObject({ qty: 100, avgPrice: 10 });
  });

  it('闭市时涨跌停按最后一根 bar 的收盘价判，不用它的昨收', async () => {
    const ex = paper(
      { sh600519: { at: T0, open: 10, high: 10, low: 10, close: 10, prevClose: 9 } },
      undefined,
      () => T0,
      async () => ({ open: false }),
    );
    // 下一场昨收 = 10，涨停 11；11.5 超限。若误用 9 作分母，11.5 也会被拒，
    // 但 10.5 会被误判为超限（9 × 1.1 = 9.9），这条断言把分母钉死。
    const resting = await ex.place(limit(10.5), account());
    expect('resting' in resting).toBe(true);
    await expect(ex.place(limit(11.5, { clientOrderId: 'c2' }), account())).rejects.toThrow(/price-limit-exceeded/);
  });
});


describe('cash paper 撮合保真度', () => {
  const start = T0;

  it('新单只看当前价，不能回到下单前的开盘价或低点成交', async () => {
    const ex = paper({ sh600519: { at: T0, open: 9, high: 9.2, low: 8.8, close: 9.1 } });
    const fill = await ex.place(limit(9.5), account());
    expect('fillId' in fill && fill.price).toBe(9.1);
    expect(await ex.place(limit(9, { clientOrderId: 'other' }), account())).toMatchObject({ resting: true });
  });

  it('停牌股的最后成交在上一交易日：市价单拒绝，限价单挂着', async () => {
    const stale = { at: T0 - DAY, open: 10, high: 10, low: 10, close: 10 };
    const ex = paper(
      { sh600519: stale },
      undefined,
      () => T0,
      async () => ({ open: true, start }),
      { requireFreshBar: true },
    );
    await expect(ex.place(intent(), account())).rejects.toThrow(/no-recent-trade/);
    const resting = await ex.place(limit(10), account());
    expect('resting' in resting).toBe(true);
    const snapshot = await ex.snapshotExecutorSession(account(), 's1');
    expect(snapshot.positions).toHaveLength(0);
  });

  it('当日已有成交时市价单正常成交', async () => {
    const fresh = { at: T0, open: 10, high: 10, low: 10, close: 10 };
    const ex = paper(
      { sh600519: fresh },
      undefined,
      () => T0,
      async () => ({ open: true, start: T0 - 60_000 }),
      { requireFreshBar: true },
    );
    const fill = await ex.place(intent(), account());
    expect('fillId' in fill).toBe(true);
  });

  it('科创板 200 股起、1 股递增', async () => {
    const ex = paper(
      { sh688001: 10 },
      undefined,
      () => T0,
      undefined,
      { rules: { ...paperRules, quantityRuleOf: (ref) => /^688/.test(ref.code) ? { minQty: 200, stepSize: 1 } : undefined } },
    );
    const tooFew = await ex.place(intent({ instrument: { venue: 'test', ticker: 'sh688001' }, qty: 100 }), account())
      .catch((error: unknown) => error);
    expect(tooFew).toMatchObject({ code: 'rejected', message: 'order-too-small' });
    const odd = await ex.place(intent({ instrument: { venue: 'test', ticker: 'sh688001' }, qty: 250 }), account());
    expect('fillId' in odd).toBe(true);
  });

  it('跨境 ETF 当天买当天卖，A 股仍锁 T+1', async () => {
    const ex = paper(
      { sh513100: 10, sh600519: 10 },
      undefined,
      () => T0,
      undefined,
      { rules: { ...paperRules, t1Of: (ref) => !ref.code.startsWith('513') } },
    );
    await ex.place(intent({ instrument: { venue: 'test', ticker: 'sh513100' }, qty: 100 }), account());
    const sellEtf = await ex.place(intent({
      clientOrderId: 'sell-etf', instrument: { venue: 'test', ticker: 'sh513100' }, side: 'sell', qty: 100,
    }), account());
    expect('fillId' in sellEtf).toBe(true);
    await ex.place(intent({ clientOrderId: 'buy-stock', instrument: { venue: 'test', ticker: 'sh600519' }, qty: 100 }), account());
    await expect(ex.place(intent({
      clientOrderId: 'sell-stock', instrument: { venue: 'test', ticker: 'sh600519' }, side: 'sell', qty: 100,
    }), account())).rejects.toThrow(/t1-not-sellable/);
  });

  it('经手费与证管费计入费用', async () => {
    const ex = paper(
      { sh600519: 10 },
      undefined,
      () => T0,
      undefined,
      { rules: { ...paperRules, fee: { ...paperRules.fee, handlingBps: 0.341, regulatoryBps: 0.2 } } },
    );
    const fill = await ex.place(intent(), account());
    // 1000 × (3bp 佣金下限 5 + 0.1bp 过户 + 0.341bp 经手 + 0.2bp 证管)
    expect('fillId' in fill && fill.feeNotional).toBeCloseTo(5 + 0.01 + 0.0341 + 0.02, 8);
  });

  it('主板也按 2% 价格笼子，低价股按 10 个最小变动单位取宽', async () => {
    const ex = paper(
      { sh600519: { at: T0, open: 2, high: 2, low: 2, close: 2, prevClose: 2 } },
      undefined,
      () => T0,
      undefined,
      { rules: { ...paperRules, priceCageBpsOf: () => 200 } },
    );
    await expect(ex.place(limit(2.05, { qty: 100 }), account())).resolves.toBeDefined();
    await expect(ex.place(limit(2.11, { qty: 100 }), account())).rejects.toMatchObject({ message: 'price-cage-exceeded' });
  });

  it('科创/创业限价单超出 ±2% 价格笼子时拒单', async () => {
    const ex = paper(
      { sh688001: { at: T0, open: 10, high: 10.2, low: 10, close: 10 } },
      undefined,
      () => T0,
      undefined,
      { rules: { ...paperRules, priceCageBpsOf: () => 200 } },
    );
    await expect(ex.place(limit(10.5, { instrument: { venue: 'test', ticker: 'sh688001' }, qty: 200 }), account()))
      .rejects.toThrow(/price-cage-exceeded/);
    const inside = await ex.place(limit(10.1, { instrument: { venue: 'test', ticker: 'sh688001' }, qty: 200 }), account());
    expect('fillId' in inside).toBe(true);
  });
});

describe('挂单和成交边界', () => {
  it('等待新 bar 时撤单，迟到的穿价行情不能复活已撤订单', async () => {
    let notify!: () => void;
    let deliver!: (bar: PaperBar) => void;
    const started = new Promise<void>((resolve) => { notify = resolve; });
    const pending = new Promise<PaperBar>((resolve) => { deliver = resolve; });
    let first = true;
    const ex = paper({}, undefined, undefined, undefined, {
      barOf: async () => {
        if (first) {
          first = false;
          return bar(10);
        }
        notify();
        return pending;
      },
    });
    const order = await ex.place(limit(9.7), account()) as RestingOrder;
    const status = ex.orderStatus(account(), order);
    await started;
    expect(await ex.cancel(account(), 'c1')).toBe(true);
    deliver(bar(9.6, { at: T0 + 60_000 }));
    expect(await status).toMatchObject({ status: 'canceled', filledQty: 0 });
    expect(await ex.snapshotExecutorSession(account(), 's1')).toMatchObject({ cash: 100_000, availableCash: 100_000, positions: [] });
  });

  it('同一个挂单号不能覆盖既有挂单或重复冻结', async () => {
    const ex = paper({ sh600519: 10 });
    await ex.place(limit(9.7), account());
    await expect(ex.place(limit(9.5), account())).rejects.toThrow('duplicate-client-order-id');
    expect(await ex.openOrders(account())).toMatchObject([{ price: 9.7 }]);
    await ex.cancel(account(), 'c1');
    expect((await ex.snapshotExecutorSession(account(), 's1')).availableCash).toBe(100_000);
  });

  it('限价取整不能提高买价、降低卖价，或产生零价挂单', async () => {
    const ex = paper({ sh600519: 10 }, { tickSize: 0.01 }, undefined, undefined, {
      rules: { lotSize: 1, t1: false, fee: { commissionBps: 0, commissionMin: 0 } },
    });
    await ex.place(intent(), account());
    await expect(ex.place(limit(9.999, { clientOrderId: 'buy' }), account())).resolves.toMatchObject({ resting: true, price: 9.99 });
    await expect(ex.place(limit(10.001, { clientOrderId: 'sell', side: 'sell' }), account())).resolves.toMatchObject({ resting: true, price: 10.01 });
    await expect(ex.place(limit(0.001, { clientOrderId: 'zero' }), account())).rejects.toThrow('price-out-of-range');
  });

  it('市价单最小成交额按成交行情校验，参考价不能放行不足额订单', async () => {
    const ex = paper({ sh600519: 9.9 }, { minNotional: 1000 });
    await expect(ex.place(intent(), account())).rejects.toThrow('order-too-small');
    expect((await ex.snapshotExecutorSession(account(), 's1')).cash).toBe(100_000);
  });
});
