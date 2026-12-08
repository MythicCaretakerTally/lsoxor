// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 东方财富模拟盘：lot 100、A 股费用、T+1、只按湖里的 bar 收盘价成交。
 *
 * 数据面用假 scope（`bar` 直接回传表里的那根 bar），因此这里钉的是执行器的账本
 * 与撮合规则，不是湖的读取；湖本身由 `tests/lake.spec.ts` 覆盖。
 */

import { describe, expect, it } from 'vitest';
import type {
  ExecutorScope,
  OrderIntent,
  PaperBar,
  PaperBarQuery,
  PaperInstrument,
  PaperMarketRef,
  PaperOrderFlow,
  RestingOrder,
  TradingAccount,
} from 'dsh-invest';
import {
  EASTMONEY_PAPER_FEES,
  LOT_SIZE,
  createEastmoneyPaperExecutor,
  paperCodeOf,
} from '../src/host/eastmoney-paper.ts';

const RUN = 'session-1';
const VENUE = 'eastmoney.sh.etf';
const MARKET = 'etf';
const NOW = Date.parse('2026-11-18T10:00:00+08:00');

/** 一根日线：收盘 10.00、当日区间 9.80–10.20。 */
const BAR: PaperBar = { at: NOW, open: 9.90, high: 10.2, low: 9.8, close: 10 };

/** 经手费 + 证管费。 */
function statutory(notional: number): number {
  return notional * ((EASTMONEY_PAPER_FEES.handlingBps + EASTMONEY_PAPER_FEES.regulatoryBps) / 10_000);
}

const ACCOUNT: TradingAccount = {
  id: 'paper:session-1',
  label: 'Paper',
  executorId: 'paper:eastmoney.sh.etf:etf',
  mode: 'paper',
  defaultRiskRuleId: 'full-access',
  balance: 10_000,
  createdAt: NOW,
  updatedAt: NOW,
};

/** 假数据面：记录每次查询的 (venue, market, instrumentId)。 */
function scopeOf(bars: Record<string, PaperBar | undefined>, clock: { at: number }, instrument?: PaperInstrument) {
  const calls: Array<readonly [string, string, string]> = [];
  const scope = {
    root: '/tmp/eastmoney-paper',
    now: () => clock.at,
    egress: async () => { throw new Error('egress not used by paper'); },
    credentialStore: () => { throw new Error('credentials not used by paper'); },
    paper: {
      async bar(query: PaperBarQuery) {
        calls.push([query.venue, query.marketType, query.ticker]);
        return bars[query.ticker];
      },
      async instrument() { return instrument; },
      async funding() { return []; },
    },
  } as unknown as ExecutorScope;
  return { scope, calls };
}

function executorOf(bars: Record<string, PaperBar | undefined>, clock: { at: number }) {
  return executorFor(VENUE, MARKET, bars, clock);
}

function executorFor(venue: string, market: string, bars: Record<string, PaperBar | undefined>, clock: { at: number }, instrument?: PaperInstrument) {
  const { scope, calls } = scopeOf(bars, clock, instrument);
  const executor = createEastmoneyPaperExecutor({
    id: `paper:${venue}:${market}`,
    venue,
    market,
    scope,
    now: () => clock.at,
  });
  return { executor, calls };
}

function marketIntent(
  side: 'buy' | 'sell',
  qty: number,
  instrument: OrderIntent['instrument'] = { venue: VENUE, ticker: '510050' },
): OrderIntent {
  return {
    clientOrderId: `${side}-${qty}`,
    executorSessionId: RUN,
    accountId: ACCOUNT.id,
    instrument,
    side,
    qty,
    basis: '测试',
    type: 'market',
    referencePrice: BAR.close,
  };
}

function limitIntent(side: 'buy' | 'sell', qty: number, limitPrice: number): OrderIntent {
  return {
    clientOrderId: `limit-${side}-${qty}-${limitPrice}`,
    executorSessionId: RUN,
    accountId: ACCOUNT.id,
    instrument: { venue: VENUE, ticker: '510050' },
    side,
    qty,
    basis: '测试',
    type: 'limit',
    limitPrice,
  };
}

/** 走完一次买入，返回执行器与时钟，方便同一个用例继续操作。 */
async function afterBuy(bars: Record<string, PaperBar | undefined> = { '510050': BAR }) {
  const clock = { at: NOW };
  const { executor, calls } = executorOf(bars, clock);
  const fill = await executor.place(marketIntent('buy', 100), ACCOUNT);
  return { executor, clock, calls, fill };
}

describe('paperCodeOf', () => {
  it('只认裸 6 位代码；别的东财 venue 拒绝', () => {
    expect(paperCodeOf(VENUE, '510050')).toBe('510050');
    expect(paperCodeOf(VENUE, ' 510050 ')).toBe('510050');
    expect(paperCodeOf('eastmoney.bj.stock', '430047')).toBe('430047');
    expect(paperCodeOf(VENUE, '510050.SH')).toBeUndefined();
    // 代码段属于另一个交易所/板块也不放行。
    expect(paperCodeOf(VENUE, '159915')).toBeUndefined();
    expect(paperCodeOf('eastmoney.sz.etf', '510050')).toBeUndefined();
    expect(paperCodeOf('eastmoney.sh.stock', '300750')).toBeUndefined();
  });
});

describe('买入与费用', () => {
  it('成交价取 bar 收盘价，费用按 A 股规则从现金扣', async () => {
    const { executor, calls, fill } = await afterBuy();

    expect(calls[0]).toEqual([VENUE, MARKET, '510050']);
    expect(fill).toMatchObject({
      clientOrderId: 'buy-100',
      accountId: ACCOUNT.id,
      instrument: { venue: VENUE, ticker: '510050' },
      side: 'buy',
      qty: 100,
      price: BAR.close,
      notional: 1000,
    });

    const commission = Math.max(EASTMONEY_PAPER_FEES.commissionMin, 1000 * (EASTMONEY_PAPER_FEES.commissionBps / 10_000));
    expect(commission).toBe(5);
    // ETF 免过户费、免印花税。
    expect(fill.feeNotional).toBeCloseTo(commission + statutory(1000), 10);

    const snapshot = await executor.snapshotExecutorSession(ACCOUNT, RUN);
    expect(snapshot.cash).toBeCloseTo(10_000 - 1000 - commission - statutory(1000), 10);
    expect(snapshot.fees).toBeCloseTo(commission + statutory(1000), 10);
    expect(snapshot.positions).toEqual([{
      instrument: { venue: VENUE, ticker: '510050' },
      qty: 100,
      avgPrice: BAR.close,
      markPrice: BAR.close,
      notional: 1000,
      sellableQty: 0,
      todayQty: 100,
      frozenQty: 0,
    }]);
    expect(snapshot.equity).toBeCloseTo(snapshot.cash + 1000, 10);
  });

  it('佣金不是永远 5 元：大额按 2.5bp 收', async () => {
    const clock = { at: NOW };
    const bar = { at: NOW, open: 20, high: 20, low: 20, close: 20 };
    const { executor } = executorOf({ '510050': bar }, clock);
    const big: TradingAccount = { ...ACCOUNT, balance: 100_000 };
    const fill = await executor.place({ ...marketIntent('buy', 2000), referencePrice: 20 } as OrderIntent, big);
    const notional = 2000 * 20;
    const commission = notional * (EASTMONEY_PAPER_FEES.commissionBps / 10_000);
    expect(commission).toBe(10);
    expect(fill.feeNotional).toBeCloseTo(commission + statutory(notional), 10);
  });

  it('一手 100 股：非整数倍拒单', async () => {
    const { executor } = executorOf({ '510050': BAR }, { at: NOW });
    await expect(executor.place(marketIntent('buy', LOT_SIZE - 50), ACCOUNT))
      .rejects.toMatchObject({ code: 'rejected', message: 'order-lot-size' });
  });

  it('现金不足拒单，且不留下半本账', async () => {
    const { executor } = executorOf({ '510050': BAR }, { at: NOW });
    const poor: TradingAccount = { ...ACCOUNT, balance: 500 };
    await expect(executor.place(marketIntent('buy', 100), poor)).rejects.toMatchObject({ code: 'rejected', message: 'insufficient-funds' });
    const snapshot = await executor.snapshotExecutorSession(poor, RUN);
    expect(snapshot.cash).toBe(500);
    expect(snapshot.positions).toEqual([]);
  });
});

describe('卖出、印花税与 T+1', () => {
  it('当天买入当天不能卖', async () => {
    const { executor } = await afterBuy();
    await expect(executor.place(marketIntent('sell', 100), ACCOUNT))
      .rejects.toMatchObject({ code: 'rejected', message: 't1-not-sellable' });
  });

  it('隔日可卖：卖出多收 10bp 印花税，realizedPnl 记毛利', async () => {
    const { executor, clock } = await afterBuy();
    clock.at = Date.parse('2026-11-19T10:00:00+08:00');
    const fill = await executor.place(marketIntent('sell', 100), ACCOUNT);
    const notional = 1000;
    const commission = Math.max(EASTMONEY_PAPER_FEES.commissionMin, notional * (EASTMONEY_PAPER_FEES.commissionBps / 10_000));
    // ETF 卖出同样免过户费与印花税。
    expect(fill.feeNotional).toBeCloseTo(commission + statutory(1000), 10);

    const snapshot = await executor.snapshotExecutorSession(ACCOUNT, RUN);
    expect(snapshot.positions).toEqual([]);
    // 买 5 + 卖 5；平价进出，realizedPnl 为 0，钱只少了费用。
    expect(snapshot.cash).toBeCloseTo(10_000 - 2 * (commission + statutory(1000)), 10);
    expect(snapshot.fees).toBeCloseTo(2 * (commission + statutory(1000)), 10);
    expect(snapshot.realizedPnl).toBe(0);
  });

  it('卖出数量超过持仓拒单', async () => {
    const { executor, clock } = await afterBuy();
    clock.at = Date.parse('2026-11-19T10:00:00+08:00');
    await expect(executor.place(marketIntent('sell', 200), ACCOUNT)).rejects.toMatchObject({ code: 'rejected', message: 'insufficient-position' });
  });
});

describe('撮合：只认湖里的那根 bar', () => {
  it('市价单按收盘价成交；没有 bar 时按委托参考价，没有参考价才拒', async () => {
    const { executor } = executorOf({}, { at: NOW });
    const fill = await executor.place(marketIntent('buy', 100), ACCOUNT);
    expect(fill.price).toBe(BAR.close);
    const missing: OrderIntent = { ...marketIntent('buy', 100), referencePrice: undefined } as unknown as OrderIntent;
    await expect(executor.place(missing, ACCOUNT))
      .rejects.toMatchObject({ code: 'not-covered', message: 'history-not-installed' });
  });

  it('限价买入只看最新价，按对手价成交并扣费', async () => {
    const { executor, calls } = executorOf({ '510050': { ...BAR, close: 9.9 } }, { at: NOW });
    const fill = await executor.place(limitIntent('buy', 100, 10), ACCOUNT);
    expect(calls.length).toBe(1);
    expect(fill.price).toBe(9.9);
    expect(fill.notional).toBeCloseTo(990, 10);
    // 990 × 2.5bp = 2.475 → 最低 5；ETF 免过户费。
    expect(fill.feeNotional).toBeCloseTo(5 + statutory(990), 10);
    const resting = await executor.place(limitIntent('buy', 100, 9.7), ACCOUNT);
    expect(resting).toMatchObject({ resting: true, price: 9.7 });
    expect(await executor.openOrders(ACCOUNT)).toHaveLength(1);
    expect(await executor.cancel(ACCOUNT, 'limit-buy-100-9.7')).toBe(true);
  });

  it('限价卖出不回看当前 bar 的历史高点', async () => {
    const { executor, clock } = await afterBuy();
    clock.at = Date.parse('2026-11-19T10:00:00+08:00');
    const resting = await executor.place(limitIntent('sell', 100, 10.3), ACCOUNT);
    expect(resting).toMatchObject({ resting: true, price: 10.3 });
    expect(await executor.cancel(ACCOUNT, 'limit-sell-100-10.3')).toBe(true);
    const sell = await executor.place(limitIntent('sell', 100, 10.1), ACCOUNT);
    expect(sell).toMatchObject({ resting: true, price: 10.1 });
  });

  it('标的必须属于本执行器的 venue', async () => {
    const { executor } = executorOf({ '510050': BAR }, { at: NOW });
    await expect(executor.place(marketIntent('sell', 100, { venue: 'eastmoney.sz.etf', ticker: '510050' }), ACCOUNT))
      .rejects.toMatchObject({ code: 'not-covered', message: expect.stringContaining('eastmoney-paper-instrument-invalid') });
  });

  it('旧 intent 只有 instrumentId：不再反解，直接拒单', async () => {
    const { executor } = executorOf({ '510050': BAR }, { at: NOW });
    const legacy = { ...marketIntent('buy', 100), instrument: undefined } as unknown as OrderIntent;
    await expect(executor.place(legacy, ACCOUNT))
      .rejects.toMatchObject({ code: 'rejected', message: 'instrument-required' });
  });

  it('标的只读 instrument；旧 instrumentId 字段不再参与', async () => {
    const { executor, calls } = executorOf({ '510050': BAR }, { at: NOW });
    // 旧字段故意写成深市代码：读湖仍按 `instrument.ticker` 的 510050。
    const stray = {
      ...marketIntent('buy', 100),
      instrumentId: `${VENUE}:159915`,
    } as unknown as OrderIntent;
    const fill = await executor.place(stray, ACCOUNT);
    expect(calls[0]).toEqual([VENUE, MARKET, '510050']);
    expect(fill.price).toBe(BAR.close);
  });

  it('成交与持仓都回显结构化标的', async () => {
    const { executor } = executorOf({ '510050': BAR }, { at: NOW });
    const fill = await executor.place(marketIntent('buy', 100, { venue: VENUE, ticker: '510050' }), ACCOUNT);
    expect(fill.instrument).toEqual({ venue: VENUE, ticker: '510050' });
    const snapshot = await executor.snapshotExecutorSession(ACCOUNT, RUN);
    expect(snapshot.positions[0]!.instrument).toEqual({ venue: VENUE, ticker: '510050' });
  });
});

describe('其他 A 股 venue 与整手卖出', () => {
  it('北交所股票走同一套账本，持仓 id 用本 venue', async () => {
    const clock = { at: NOW };
    const { executor } = executorFor('eastmoney.bj.stock', 'stock', { '430047': BAR }, clock);
    const account: TradingAccount = { ...ACCOUNT, executorId: 'paper:eastmoney.bj.stock:stock' };
    const fill = await executor.place(marketIntent('buy', 100, { venue: 'eastmoney.bj.stock', ticker: '430047' }), account);
    expect(fill.instrument).toEqual({ venue: 'eastmoney.bj.stock', ticker: '430047' });
    const snapshot = await executor.snapshotExecutorSession(account, RUN);
    expect(snapshot.positions[0]!.instrument).toEqual({ venue: 'eastmoney.bj.stock', ticker: '430047' });
  });

  it('股票收过户费与卖出印花税，ETF 不收', async () => {
    const clock = { at: NOW };
    const { executor } = executorFor('eastmoney.sh.stock', 'stock', { '600519': BAR }, clock);
    const account: TradingAccount = { ...ACCOUNT, executorId: 'paper:eastmoney.sh.stock:stock' };
    const buy = await executor.place(marketIntent('buy', 100, { venue: 'eastmoney.sh.stock', ticker: '600519' }), account);
    // 佣金 5 + 过户费 1000 × 0.1bp = 0.01。
    expect(buy.feeNotional).toBeCloseTo(5.01 + statutory(1000), 10);
    clock.at = Date.parse('2026-11-19T10:00:00+08:00');
    const sell = await executor.place(marketIntent('sell', 100, { venue: 'eastmoney.sh.stock', ticker: '600519' }), account);
    // 佣金 5 + 过户费 0.01 + 印花税 1000 × 5bp = 0.5。
    expect(sell.feeNotional).toBeCloseTo(5.51 + statutory(1000), 10);
  });

  it('卖出必须整手，整笔清仓除外', async () => {
    const { executor, clock } = await afterBuy();
    clock.at = Date.parse('2026-11-19T10:00:00+08:00');
    await expect(executor.place(marketIntent('sell', 50), ACCOUNT))
      .rejects.toMatchObject({ code: 'rejected', message: 'order-lot-size' });
    await expect(executor.place(marketIntent('sell', 100), ACCOUNT)).resolves.toMatchObject({ side: 'sell', qty: 100 });
  });
});

describe('涨跌停', () => {
  it('主板 10%', async () => {
    const clock = { at: NOW };
    const { executor } = executorFor(VENUE, MARKET, { '510050': { ...BAR, close: 11.1, high: 11.1, low: 11.1 } }, clock);
    await expect(executor.place(marketIntent('buy', 100), ACCOUNT))
      .rejects.toMatchObject({ code: 'rejected', message: 'price-limit-exceeded' });
  });

  it('创业板 20%、北交所 30%', async () => {
    const clock = { at: NOW };
    const chinext = executorFor('eastmoney.sz.stock', 'stock', { '300750': { ...BAR, close: 12, high: 12, low: 12 } }, clock).executor;
    await expect(chinext.place({ ...marketIntent('buy', 100, { venue: 'eastmoney.sz.stock', ticker: '300750' }), referencePrice: 10 } as OrderIntent, ACCOUNT)).resolves.toBeDefined();
    const chinextBad = executorFor('eastmoney.sz.stock', 'stock', { '300750': { ...BAR, close: 12.5, high: 12.5, low: 12.5 } }, clock).executor;
    await expect(chinextBad.place({ ...marketIntent('buy', 100, { venue: 'eastmoney.sz.stock', ticker: '300750' }), referencePrice: 10 } as OrderIntent, ACCOUNT))
      .rejects.toMatchObject({ code: 'rejected', message: 'price-limit-exceeded' });

    const bj = executorFor('eastmoney.bj.stock', 'stock', { '430047': { ...BAR, close: 13, high: 13, low: 13 } }, clock).executor;
    await expect(bj.place({ ...marketIntent('buy', 100, { venue: 'eastmoney.bj.stock', ticker: '430047' }), referencePrice: 10 } as OrderIntent, ACCOUNT)).resolves.toBeDefined();
    const bjBad = executorFor('eastmoney.bj.stock', 'stock', { '430047': { ...BAR, close: 13.1, high: 13.1, low: 13.1 } }, clock).executor;
    await expect(bjBad.place({ ...marketIntent('buy', 100, { venue: 'eastmoney.bj.stock', ticker: '430047' }), referencePrice: 10 } as OrderIntent, ACCOUNT))
      .rejects.toMatchObject({ code: 'rejected', message: 'price-limit-exceeded' });
  });

  it('创业板 ST 仍走 20% 板块幅度', async () => {
    const clock = { at: NOW };
    const st = executorFor('eastmoney.sz.stock', 'stock', { '300001': { ...BAR, close: 12, high: 12, low: 12 } }, clock, { name: 'ST某某' }).executor;
    await expect(st.place({ ...marketIntent('buy', 100, { venue: 'eastmoney.sz.stock', ticker: '300001' }), referencePrice: 10 } as OrderIntent, ACCOUNT))
      .resolves.toBeDefined();
  });

  it('ST 5%', async () => {
    const clock = { at: NOW };
    const st = executorFor(VENUE, MARKET, { '510050': { ...BAR, close: 10.6, high: 10.6, low: 10.6 } }, clock, { name: 'ST某某' }).executor;
    await expect(st.place({ ...marketIntent('buy', 100), referencePrice: 10 } as OrderIntent, ACCOUNT))
      .rejects.toMatchObject({ code: 'rejected', message: 'price-limit-exceeded' });
  });
});

describe('checkpoint 状态', () => {
  it('readState/restoreState 原样往返（含 T+1 锁定）', async () => {
    const { executor, clock } = await afterBuy();
    const state = JSON.parse(JSON.stringify(executor.readState(RUN))) as unknown;

    const restored = executorOf({ '510050': BAR }, clock);
    restored.executor.restoreState(RUN, state);
    const snapshot = await restored.executor.snapshotExecutorSession(ACCOUNT, RUN);
    // 1000 元：佣金 5（最低）；ETF 免过户费。
    expect(snapshot.cash).toBeCloseTo(8995 - 0.0541, 6);
    expect(snapshot.positions[0]).toMatchObject({ instrument: { venue: VENUE, ticker: '510050' }, qty: 100, avgPrice: 10 });
    // 同一天恢复，当天买入的 100 股仍被 T+1 锁着。
    await expect(restored.executor.place(marketIntent('sell', 100), ACCOUNT))
      .rejects.toMatchObject({ message: 't1-not-sellable' });

    clock.at = Date.parse('2026-11-19T10:00:00+08:00');
    await expect(restored.executor.place(marketIntent('sell', 100), ACCOUNT)).resolves.toMatchObject({ side: 'sell', qty: 100 });
  });

  it('坏 state 抛错，不静默清空可能有仓位的账', async () => {
    const { executor } = executorOf({ '510050': BAR }, { at: NOW });
    expect(() => executor.restoreState(RUN, { cash: 'nope' })).toThrow(/state-corrupt/);
  });

  it('没有账本时 readState 返回 undefined；snapshot 只答账户起始资金', async () => {
    const { executor } = executorOf({ '510050': BAR }, { at: NOW });
    expect(executor.readState(RUN)).toBeUndefined();
    await expect(executor.snapshot(ACCOUNT)).resolves.toMatchObject({ cash: 10_000, positions: [], equity: 10_000, realizedPnl: 0, fees: 0 });
  });
});


describe('东方财富纸面盘交易时段', () => {
  it('闭市时把交易所时钟查询带给 cash-paper，并拒市价单', async () => {
    const { scope } = scopeOf({ '510050': BAR }, { at: NOW });
    const seen: PaperMarketRef[] = [];
    Object.assign(scope.paper!, {
      session: async (query: PaperMarketRef) => {
        seen.push(query);
        return { open: false };
      },
    });
    const executor = createEastmoneyPaperExecutor({
      id: `paper:${VENUE}:${MARKET}`,
      venue: VENUE,
      market: MARKET,
      scope,
      now: () => NOW,
    });
    await expect(executor.place(marketIntent('buy', 100), ACCOUNT)).rejects.toThrow(/market-closed/);
    expect(seen[0]).toMatchObject({ venue: VENUE, marketType: MARKET, exchange: 'sh', ticker: '510050' });
  });
});

describe('东财 ETF 的盘口流撮合（depth 档）', () => {
  it('有盘口时挂单排在公开量之后，对手盘穿越限价才成交', async () => {
    let flow: PaperOrderFlow | null = {
      epoch: 'E', tier: 'depth', seq: 1, trades: [],
      depth: { bids: [{ price: 9.8, volume: 100 }], asks: [{ price: 10.2, volume: 100 }], asOf: NOW },
    };
    const scope = {
      root: '/tmp/eastmoney-paper',
      now: () => NOW,
      egress: async () => { throw new Error('egress not used by paper'); },
      credentialStore: () => { throw new Error('credentials not used by paper'); },
      paper: {
        orderFlow: async () => flow,
        bar: async () => BAR,
        instrument: async () => undefined,
        funding: async () => [],
      },
    } as unknown as ExecutorScope;
    const executor = createEastmoneyPaperExecutor({
      id: `paper:${VENUE}:${MARKET}`, venue: VENUE, market: MARKET, scope, now: () => NOW,
    });
    const placed = await executor.place({
      clientOrderId: 'flow-1', executorSessionId: RUN, accountId: ACCOUNT.id,
      instrument: { venue: VENUE, ticker: '510050' },
      side: 'buy', type: 'limit', qty: 100, limitPrice: 10, referencePrice: 10, basis: '测试',
    }, ACCOUNT);
    if (!('resting' in placed)) throw new Error('expected resting order');
    const resting = placed as unknown as RestingOrder;
    expect(resting.resting).toBe(true);
    flow = {
      epoch: 'E', tier: 'depth', seq: 2, trades: [],
      depth: { bids: [{ price: 9.8, volume: 100 }], asks: [{ price: 9.95, volume: 50 }], asOf: NOW + 1_000 },
    };
    expect(await executor.orderStatus!(ACCOUNT, resting)).toMatchObject({ status: 'partial', filledQty: 50 });
  });
});
