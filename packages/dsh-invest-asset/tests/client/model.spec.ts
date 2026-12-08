// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 资产页的纯模型:汇总、筛选、持仓行与对账残差。
 */

import { describe, expect, it } from 'vitest';
import { instrumentRefKey } from 'dsh-invest/identity';
import {
  compositionOf,
  concentrationOf,
  positionRowsOf,
  preferredSliceOf,
  quoteRowsOf,
  reconciliationIssuesOf,
  reconciliationRowsOf,
  sliceViews,
  totalsOf,
  viewsWithMarks,
  visiblePositionRows,
} from '../../src/client/model.ts';
import type { AssetPortfolio } from '../../src/client/types.ts';
import { ACCOUNT_WIRE, BODY, STRATEGY_WIRE } from './helpers/fixtures.ts';

/** 用同一份夹具,而不是手写第二份形状(避免夹具漂移)。 */
function parsed(): readonly AssetPortfolio[] {
  return BODY.portfolios;
}

describe('sliceViews / totalsOf', () => {
  it('按切片维度过滤,账户与策略不混在一起', async () => {
    const views = parsed();
    expect(sliceViews(views, 'account').map((view) => view.id)).toEqual(['acct:paper-main']);
    expect(sliceViews(views, 'strategy').map((view) => view.id)).toEqual(['strat:btc-momentum']);
  });

  it('账户汇总含权益/现金/敞口/盈亏;现金与权益只来自账户切片', async () => {
    const views = parsed();
    expect(totalsOf(views, 'account')).toEqual({
      count: 1,
      positions: 2,
      equity: 10_500,
      cash: 500,
      net: 3_700,
      gross: 9_300,
      realizedPnl: 120,
      unrealizedPnl: 700,
    });
  });

  it('策略汇总没有权益/现金,敞口与盈亏照算', async () => {
    const views = parsed();
    expect(totalsOf(views, 'strategy')).toEqual({
      count: 1,
      positions: 1,
      net: 1_100,
      gross: 1_100,
      realizedPnl: 30,
      unrealizedPnl: 100,
    });
  });

  it('空集合给出 count 0 且不编造权益/现金', () => {
    expect(totalsOf([], 'account')).toEqual({
      count: 0,
      positions: 0,
      net: 0,
      gross: 0,
      realizedPnl: 0,
      unrealizedPnl: 0,
    });
  });

  it('一个切片缺权益时不被当成 0,汇总仍取有值的那些', async () => {
    const views = parsed();
    const withoutEquity: AssetPortfolio[] = [
      { ...views[0]!, equity: undefined },
      { ...views[0]!, id: 'acct:other', equity: 500 },
    ];
    expect(totalsOf(withoutEquity, 'account').equity).toBe(500);
  });
});

describe('positionRowsOf', () => {
  it('按市值绝对值排序;空头方向/权重保留符号', async () => {
    const view = (parsed())[0]!;
    const rows = positionRowsOf(view);
    expect(rows.map((row) => row.instrument.ticker)).toEqual(['BTC/USDT', 'ETH/USDT']);
    expect(rows[0]?.side).toBe('long');
    expect(rows[1]?.side).toBe('short');
    expect(rows[1]?.weight).toBeCloseTo(-0.266666667, 6);
  });

  it('盈亏率按成本绝对值算,成本为 0 时不编造百分比', async () => {
    const view = (parsed())[0]!;
    const rows = positionRowsOf(view);
    expect(rows[0]?.pnlPct).toBeCloseTo(8.333333333, 6);
    expect(rows[1]?.pnlPct).toBeCloseTo(6.666666667, 6);
    const zeroCost = positionRowsOf({
      ...view,
      positions: [{ ...view.positions[0]!, avgPrice: 0 }],
    });
    expect(zeroCost[0]?.pnlPct).toBeUndefined();
  });

  it('持仓行带着结构化打开目标,ticker/venue/market 直接来自 instrument', async () => {
    const view = (parsed())[0]!;
    const rows = positionRowsOf(view);
    expect(rows[0]?.target).toEqual({ venue: 'binance', ticker: 'BTC/USDT' });
  });
});

describe('reconciliationIssuesOf', () => {
  it('只保留有差额的行,按差额绝对值降序', async () => {
    const view = (parsed())[0]!;
    const issues = reconciliationIssuesOf({
      ...view,
      reconciliation: [
        { instrument: { venue: 'test', ticker: 'A' }, oursQty: 1, venueQty: 1, diffQty: 0 },
        { instrument: { venue: 'test', ticker: 'B' }, oursQty: 5, venueQty: 4, diffQty: -1 },
        { instrument: { venue: 'test', ticker: 'C' }, oursQty: 0, venueQty: 2, diffQty: 2 },
      ],
    });
    expect(issues.map((row) => row.instrument.ticker)).toEqual(['C', 'B']);
  });

  it('没有对账数据时给空数组', async () => {
    const view = (parsed())[1]!;
    expect(reconciliationIssuesOf(view)).toEqual([]);
  });
});

describe('compositionOf / concentrationOf', () => {
  it('多空构成按毛敞口,空头取绝对值', async () => {
    const views = parsed();
    const composition = compositionOf(sliceViews(views, 'account'));
    expect(composition.gross).toBe(9_300);
    expect(composition.longPct).toBeCloseTo(6_500 / 9_300, 6);
    expect(composition.shortPct).toBeCloseTo(2_800 / 9_300, 6);
  });

  it('没有持仓时不编造比例', () => {
    expect(compositionOf([])).toEqual({ gross: 0, longPct: 0, shortPct: 0 });
  });

  it('集中度按同一标的合并后取绝对值最大,分母由调用方给', async () => {
    const views = parsed();
    const concentration = concentrationOf(sliceViews(views, 'account'), 10_500);
    expect(concentration?.instrument).toEqual({ venue: 'binance', ticker: 'BTC/USDT' });
    expect(concentration?.share).toBeCloseTo(6_500 / 10_500, 6);
    expect(concentrationOf(sliceViews(views, 'account'), undefined)).toBeUndefined();
    expect(concentrationOf([], 10_500)).toBeUndefined();
  });
});

describe('preferredSliceOf / reconciliationRowsOf', () => {
  it('偏好那一侧没有组合时落到另一侧', async () => {
    const views = parsed();
    expect(preferredSliceOf(views, 'account')).toBe('account');
    expect(preferredSliceOf(views, 'strategy')).toBe('strategy');
    expect(preferredSliceOf(sliceViews(views, 'strategy'), 'account')).toBe('strategy');
    expect(preferredSliceOf([], 'account')).toBe('account');
  });

  it('页级对账行带上组合名,只收账户切片', async () => {
    const views = parsed();
    const rows = reconciliationRowsOf(views);
    expect(rows.map((row) => row.instrument.ticker)).toEqual(['ETH/USDT']);
    expect(rows[0]?.portfolioLabel).toBe('Paper · Main');
  });
});


describe('visiblePositionRows', () => {
  /** 敞口序与盈亏序刻意不同;另带一个平仓行验证筛选边界。 */
  const view: AssetPortfolio = {
    ...ACCOUNT_WIRE,
    positions: [
      { instrument: { venue: 'test', ticker: 'AAA' }, qty: 1, avgPrice: 3_000, markPrice: 3_000, notional: 3_000, unrealizedPnl: -100, weight: 0.3 },
      { instrument: { venue: 'test', ticker: 'BBB' }, qty: -1, avgPrice: 2_000, markPrice: 2_000, notional: -2_000, unrealizedPnl: 900, weight: -0.2 },
      { instrument: { venue: 'test', ticker: 'CCC' }, qty: 1, avgPrice: 1_000, markPrice: 1_000, notional: 1_000, unrealizedPnl: 50, weight: 0.1 },
      { instrument: { venue: 'test', ticker: 'DDD' }, qty: 0, avgPrice: 500, markPrice: 500, notional: 0, unrealizedPnl: 0, weight: 0 },
    ],
    exposure: { net: 2_000, gross: 6_000 },
    realizedPnl: 0,
    unrealizedPnl: 850,
  };
  const ids = (sort: 'exposure' | 'pnl', side: 'all' | 'long' | 'short' = 'all'): string[] =>
    visiblePositionRows(view, sort, side).map((row) => row.instrument.ticker);

  it('默认按敞口降序', () => {
    expect(ids('exposure')).toEqual(['AAA', 'BBB', 'CCC', 'DDD']);
  });

  it('按盈亏降序;并列时按敞口、再按标的', () => {
    expect(ids('pnl')).toEqual(['BBB', 'CCC', 'DDD', 'AAA']);
    const tie: AssetPortfolio = {
      ...view,
      positions: [
        { instrument: { venue: 'test', ticker: 'X' }, qty: 1, avgPrice: 100, markPrice: 100, notional: 100, unrealizedPnl: 10, weight: 0 },
        { instrument: { venue: 'test', ticker: 'Y' }, qty: 1, avgPrice: 100, markPrice: 100, notional: 200, unrealizedPnl: 10, weight: 0 },
      ],
    };
    expect(visiblePositionRows(tie, 'pnl', 'all').map((row) => row.instrument.ticker)).toEqual(['Y', 'X']);
  });

  it('多/空筛选只留对应方向;平仓与排序无关', () => {
    expect(ids('exposure', 'long')).toEqual(['AAA', 'CCC']);
    expect(ids('exposure', 'short')).toEqual(['BBB']);
    expect(ids('pnl', 'long')).toEqual(['CCC', 'AAA']);
    expect(ids('pnl', 'short')).toEqual(['BBB']);
  });
});

describe('quoteRowsOf / viewsWithMarks', () => {
  const account: AssetPortfolio = {
    ...ACCOUNT_WIRE,
    executor: {
      executorId: 'live:binance:linear-usdt',
      pluginId: 'binance',
      kind: 'perp',
      venue: 'binance',
      mode: 'live',
      marketType: 'linear-usdt',
    },
  };

  it('持仓标的折成报价行,按场所+标的去重', () => {
    const rows = quoteRowsOf([account, { ...account, id: 'acct:second' }]);
    // 结构化标的的 ticker/venue 直接下发；缺省时不下发空字段。
    expect(rows).toEqual([
      { venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt' },
      { venue: 'binance', ticker: 'ETH/USDT', market: 'linear-usdt' },
    ]);
  });

  it('同一 venue 的现货与永续共用 ticker 时不被合并', () => {
    const spot: AssetPortfolio = {
      ...account,
      id: 'acct:spot',
      executor: { ...account.executor!, marketType: 'spot' },
      positions: [{
        instrument: { venue: 'binance', ticker: 'BTC/USDT', market: 'spot' },
        qty: 1, avgPrice: 1, markPrice: 1, notional: 1, unrealizedPnl: 0, weight: 1,
      }],
    };
    const perp: AssetPortfolio = {
      ...account,
      id: 'acct:perp',
      positions: [{
        instrument: { venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt' },
        qty: 1, avgPrice: 1, markPrice: 1, notional: 1, unrealizedPnl: 0, weight: 1,
      }],
    };
    expect(quoteRowsOf([spot, perp])).toEqual([
      { venue: 'binance', ticker: 'BTC/USDT', market: 'spot' },
      { venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt' },
    ]);
  });

  it('源侧 ticker 原样下发给宿主', () => {
    const withTicker: AssetPortfolio = {
      ...account,
      positions: ACCOUNT_WIRE.positions.map((position) => ({
        ...position,
        instrument: {
          ...position.instrument,
          ticker: position.instrument.ticker === 'BTC/USDT' ? 'BTC/USDT:USDT' : 'ETH/USDT:USDT',
        },
      })),
    };
    expect(quoteRowsOf([withTicker])).toEqual([
      { venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' },
      { venue: 'binance', ticker: 'ETH/USDT:USDT', market: 'linear-usdt' },
    ]);
  });

  it('报价行不带 id,标记价按 instrumentRefKey 命中', () => {
    const qualified: AssetPortfolio = {
      ...account,
      positions: [{
        instrument: { venue: 'binance', ticker: 'BTC/USDT' },
        qty: 0.1,
        avgPrice: 60_000,
        markPrice: 65_000,
        notional: 6_500,
        unrealizedPnl: 500,
        weight: 0.62,
      }],
    };
    expect(quoteRowsOf([qualified])).toEqual([
      { venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt' },
    ]);
    // 同一个键必须让标记价命中,否则订阅与重估各用一套键。
    const marked = viewsWithMarks(
      [qualified],
      new Map([[instrumentRefKey({ venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT' }), 66_000]]),
    );
    expect(marked[0]?.positions[0]?.markPrice).toBe(66_000);
  });

  it('永续的 ticker 本身带冒号时整串进报价键，结算段留给宿主归一', () => {
    const perp: AssetPortfolio = {
      ...account,
      positions: [{
        instrument: { venue: 'binance', ticker: 'BTC/USDT:USDT' },
        qty: 1,
        avgPrice: 60_000,
        markPrice: 60_000,
        notional: 60_000,
        unrealizedPnl: 0,
        weight: 1,
      }],
    };
    expect(quoteRowsOf([perp])).toEqual([
      { venue: 'binance', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' },
    ]);
  });

  it('按标记价重估名义价值、盈亏、敞口、权重与权益', () => {
    const views = viewsWithMarks([account], new Map([
      [instrumentRefKey({ venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT' }), 70_000],
      [instrumentRefKey({ venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT' }), 3_000],
    ]));
    const view = views[0]!;
    // asOf 是核心的重算时刻,不跟着报价走。
    expect(view.asOf).toBe(ACCOUNT_WIRE.asOf);
    expect(view.positions[0]).toMatchObject({ markPrice: 70_000, notional: 7_000, unrealizedPnl: 1_000 });
    expect(view.positions[1]).toMatchObject({ markPrice: 3_000, notional: -3_000, unrealizedPnl: 0 });
    expect(view.exposure).toEqual({ net: 4_000, gross: 10_000 });
    expect(view.unrealizedPnl).toBe(1_000);
    // 权益随未实现盈亏平移:10,500 + (1,000 - 700)。
    expect(view.equity).toBe(10_800);
    expect(view.positions.map((position) => position.weight)).toEqual([7_000 / 10_800, -3_000 / 10_800]);
  });

  it('策略的权重按毛敞口算,没有权益可平移', () => {
    const strategy: AssetPortfolio = {
      ...STRATEGY_WIRE,
    };
    const views = viewsWithMarks([strategy], new Map([[instrumentRefKey({ venue: 'binance', ticker: 'SOL/USDT' }), 120]]));
    const view = views[0]!;
    expect(view.positions[0]).toMatchObject({ markPrice: 120, notional: 1_200, unrealizedPnl: 200, weight: 1 });
    expect(view.exposure).toEqual({ net: 1_200, gross: 1_200 });
    expect(view.equity).toBeUndefined();
  });

  it('没有命中的标记价时原样返回同一份视图', () => {
    const input = [account];
    const views = viewsWithMarks(input, new Map([[instrumentRefKey({ venue: 'binance', market: 'linear-usdt', ticker: 'DOGE/USDT' }), 1]]));
    expect(views).toBe(input);
    expect(views[0]).toBe(account);
  });
});
