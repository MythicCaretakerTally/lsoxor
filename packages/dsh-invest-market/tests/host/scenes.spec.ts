/**
 * 行情页场景的载荷校验：形状不对必须被挡在记账之前。
 *
 * @module tests/host/scenes
 */

import { describe, expect, it } from 'vitest';
import {
  CROSS_ASSET_IDS,
  DISTRIBUTION_BUCKET_IDS,
  MARKET_SCENES,
  crossAssetSceneId,
  validateBreadth,
  validateDistribution,
  validateGlobal,
  validateIndexFundamental,
  validateIndexQuotes,
  validateLimitUpReview,
  validateSizeStyle,
  validateTopCoins,
} from '../../src/shared/scenes.ts';

describe('行情场景校验', () => {
  it('场景 id 唯一且版本一致', () => {
    const ids = MARKET_SCENES.map((scene) => scene.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(MARKET_SCENES.every((scene) => scene.version === 1)).toBe(true);
  });

  it('index valuation 富字段优先、官方文件兜底；两种载荷都过校验', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'market:index-valuation');
    expect(scene?.order).toEqual([
      'lixinger:index-fundamental',
      'tushare:index-valuation',
      'cnindex:index-valuation',
    ]);
    expect(validateIndexFundamental({ market: 'cn', index: '000300', peTtm: 12.3 })).toBe(true);
    expect(validateIndexFundamental({ market: 'cn', index: '000300', peTtm: '12.3' })).toMatch(/peTtm/u);
    expect(validateIndexFundamental({
      market: 'cn', index: '000300', asOf: '2026-11-19',
      peTotal: 13.77, peCalculation: 15,
      dividendYieldTotalPercent: 3.04, dividendYieldCalculationPercent: 2.73,
    })).toBe(true);
    expect(validateIndexFundamental({ market: 'cn', index: '000300', peTotal: '13.77' })).toMatch(/peTotal/u);
  });

  it('global 由新浪主供、腾讯兜底，载荷要求 id/price/change/changePct', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'market:global');
    expect(scene?.order).toEqual(['sina:global', 'tencent:global']);
    const quote = { id: 'sse', price: 1, change: 0.1, changePct: 0.5 };
    expect(validateGlobal({ quotes: [quote], unavailable: [] })).toBe(true);
    expect(validateGlobal({ quotes: [{ ...quote, price: '1' }] })).toMatch(/price/u);
  });

  it('A 股指数场景把腾讯列为先验主源、东财为第二源', () => {
    const aShare = MARKET_SCENES.find((scene) => scene.id === 'market:a-share-indices');
    expect(aShare?.order).toEqual(['tencent:index-quotes', 'eastmoney:index-quotes']);
  });

  it('index quotes 要求 marketStatus 与 ticker', () => {
    const quote = { id: 'sse', ticker: 'sh000001', price: 1, changePct: 0.5 };
    expect(validateIndexQuotes({ marketStatus: 'trading', quotes: [quote] })).toBe(true);
    expect(validateIndexQuotes({ quotes: [quote] })).toMatch(/marketStatus/u);
    expect(validateIndexQuotes({ marketStatus: 'trading', quotes: [{ ...quote, ticker: '' }] }))
      .toMatch(/ticker/u);
  });

  it('breadth 要求三个有限数', () => {
    expect(validateBreadth({ rising: 1, falling: 2, flat: 0 })).toBe(true);
    expect(validateBreadth({ rising: 1, falling: 2, flat: '0' })).toMatch(/flat/u);
  });

  it('top coins 要求 rows 的必需字段', () => {
    const row = { id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', rank: 1, price: 1, changePct24h: 0.1 };
    expect(validateTopCoins({ rows: [row] })).toBe(true);
    expect(validateTopCoins({ rows: [{ ...row, rank: '1' }] })).toMatch(/rank/u);
  });
});

describe('详情页场景校验', () => {
  it('instrument:index-constituents 接受三种来源形状（market / exchange / 都没有）', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'instrument:index-constituents');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual([
      'eastmoney:index-constituents',
      'cnindex:csi-constituents',
      'cnindex:cni-constituents',
      'sina:index-constituents',
      'lixinger:index-constituents',
    ]);
    const validate = scene!.validate;
    // 东财 / 新浪：market 号
    expect(validate({ index: '000300', rows: [{ code: '600519', name: '贵州茅台', market: 1 }] })).toBe(true);
    // 中证 / 国证：交易所原文 + 权重
    expect(validate({
      index: '000300', asOf: '2026-11-19', source: 'csi',
      rows: [{ code: '600519', name: '贵州茅台', exchange: '上海证券交易所', weightPercent: 0.5 }],
    })).toBe(true);
    // 理杏仁：只有代码与名称
    expect(validate({ market: 'cn', index: '000300', rows: [{ code: '600519', name: '贵州茅台' }] })).toBe(true);
    // 空表是合法结果（这一天没有成分/上游给了空文件）
    expect(validate({ index: '000300', rows: [] })).toBe(true);
  });

  it('instrument:index-constituents 挡掉形状不对的载荷', () => {
    const validate = MARKET_SCENES.find((one) => one.id === 'instrument:index-constituents')!.validate;
    expect(validate(null)).toMatch(/对象/u);
    expect(validate({ rows: [] })).toMatch(/index/u);
    expect(validate({ index: '000300' })).toMatch(/rows/u);
    expect(validate({ index: '000300', rows: [{ name: '缺代码' }] })).toMatch(/code/u);
    expect(validate({ index: '000300', rows: [{ code: '600519', name: '茅台', market: 'sh' }] })).toMatch(/market/u);
    expect(validate({ index: '000300', rows: [{ code: '600519', name: '茅台', weightPercent: '0.5' }] }))
      .toMatch(/weightPercent/u);
  });
});

describe('龙虎榜场景校验', () => {
  it('market:a-share-lhb 接受三家形状：只要求 ticker/name', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'market:a-share-lhb');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual(['eastmoney:lhb', 'sse:dragon-tiger', 'tushare:top-list']);
    const validate = scene!.validate;
    // 东财：净买入与买卖额都有
    expect(validate({
      date: '2026-12-03',
      rows: [{ ticker: '600212', name: '绿能慧充', reason: '涨幅偏离', netBuy: 1, buy: 2, sell: 1, changePct: 10.02 }],
    })).toBe(true);
    // 上交所：只有成交金额
    expect(validate({ date: '2026-12-03', rows: [{ ticker: '600212', name: '绿能慧充', amount: 35_779_200 }] })).toBe(true);
    // TuShare：没有顶层 date
    expect(validate({ rows: [{ ticker: '600212', name: '绿能慧充', netBuy: -1 }] })).toBe(true);
  });

  it('market:a-share-lhb 挡掉缺 ticker/name 或非数值字段', () => {
    const validate = MARKET_SCENES.find((one) => one.id === 'market:a-share-lhb')!.validate;
    expect(validate({})).toMatch(/rows/u);
    expect(validate({ rows: [{ name: '缺代码' }] })).toMatch(/ticker/u);
    expect(validate({ rows: [{ ticker: '600212' }] })).toMatch(/name/u);
    expect(validate({ rows: [{ ticker: '600212', name: 'x', netBuy: '1' }] })).toMatch(/netBuy/u);
    expect(validate({ date: 20261203, rows: [] })).toMatch(/date/u);
  });
});

describe('详情页财务与分红场景校验', () => {
  it('instrument:financials 接受理杏仁与 TuShare 两种形状', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'instrument:financials');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual(['lixinger:company-financials', 'tushare:financials']);
    const validate = scene!.validate;
    expect(validate({
      ticker: '600519',
      rows: [{ period: '2025-12-31', revenue: 1, netProfit: 2, roePercent: 32.5, eps: 3 }],
    })).toBe(true);
    // TuShare 只有营收/净利与 EPS，ROE 缺
    expect(validate({ ticker: '600519', rows: [{ period: '2025-12-31', revenue: 1, netProfit: 2 }] })).toBe(true);
    expect(validate({ ticker: '600519', rows: [] })).toBe(true);
  });

  it('instrument:financials 挡掉形状不对的载荷', () => {
    const validate = MARKET_SCENES.find((one) => one.id === 'instrument:financials')!.validate;
    expect(validate(null)).toMatch(/对象/u);
    expect(validate({ rows: [] })).toMatch(/ticker/u);
    expect(validate({ ticker: '600519' })).toMatch(/rows/u);
    expect(validate({ ticker: '600519', rows: [{ revenue: 1 }] })).toMatch(/period/u);
    expect(validate({ ticker: '600519', rows: [{ period: 'x', revenue: '1' }] })).toMatch(/revenue/u);
  });

  it('instrument:dividend 接受理杏仁与 TuShare 两种形状', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'instrument:dividend');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual(['lixinger:company-dividend', 'tushare:dividend']);
    const validate = scene!.validate;
    expect(validate({
      ticker: '600519',
      rows: [{ date: '2025-06-20', exDate: '2025-06-26', dividendPerShare: 23.8 }],
    })).toBe(true);
    expect(validate({ ticker: '600519', rows: [{ date: '2024-06-19', content: '末期息HKD 5.30' }] })).toBe(true);
    expect(validate({ ticker: '600519', rows: [{ dividendPerShare: 1 }] })).toMatch(/date/u);
    expect(validate({ ticker: '600519', rows: [{ date: 'x', dividendPerShare: '1' }] })).toMatch(/dividendPerShare/u);
  });
});

describe('两融场景校验', () => {
  it('market:a-share-margin 接受上交所口径（融券余额可缺）', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'market:a-share-margin');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual(['sse:margin-trading', 'eastmoney:margin-trading']);
    const validate = scene!.validate;
    expect(validate({
      date: '2026-12-03',
      rows: [{ ticker: '600519', name: '贵州茅台', marginBalance: 1.2e10, marginBuy: 3e8 }],
    })).toBe(true);
    expect(validate({ date: '2026-12-03', rows: [{ ticker: '600000', name: '浦发银行', marginBalance: 5e9, shortBalance: 1.5e7 }] })).toBe(true);
  });

  it('market:a-share-margin 挡掉缺字段或非数值', () => {
    const validate = MARKET_SCENES.find((one) => one.id === 'market:a-share-margin')!.validate;
    expect(validate({ rows: [] })).toMatch(/date/u);
    expect(validate({ date: '2026-12-03' })).toMatch(/rows/u);
    expect(validate({ date: '2026-12-03', rows: [{ name: '缺代码', marginBalance: 1 }] })).toMatch(/ticker/u);
    expect(validate({ date: '2026-12-03', rows: [{ ticker: '600519', name: 'x' }] })).toMatch(/marginBalance/u);
    expect(validate({ date: '2026-12-03', rows: [{ ticker: '600519', name: 'x', marginBalance: 1, shortBalance: null }] }))
      .toMatch(/shortBalance/u);
  });
});

describe('涨停池场景校验', () => {
  it('market:a-share-limit-up 接受东财数字连板与同花顺文字连板', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'market:a-share-limit-up');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual(['eastmoney:limit-up', 'ths:limit-up']);
    const validate = scene!.validate;
    expect(validate({ count: 23, rows: [{ ticker: '600212', name: 'x', price: 10, changePct: 10, streak: 2 }] })).toBe(true);
    expect(validate({ date: '2026-12-03', rows: [{ ticker: '600212', name: 'x', streak: '2天2板', sealAmount: 1 }] })).toBe(true);
    expect(validate({ rows: [] })).toBe(true);
    expect(validate({ rows: [{ ticker: '600212' }] })).toMatch(/name/u);
    expect(validate({ rows: [{ ticker: '600212', name: 'x', streak: true }] })).toMatch(/streak/u);
    expect(validate({ rows: [{ ticker: '600212', name: 'x', price: '1' }] })).toMatch(/price/u);
  });
});

describe('ETF 持仓场景校验', () => {
  it('instrument:etf-holdings 接受东财/FMP 形状，也接受不带 ticker 的上游', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'instrument:etf-holdings');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual([
      'eastmoney:etf-holdings',
      'fmp:etf-holdings',
      'finnhub:etf-holdings',
    ]);
    const validate = scene!.validate;
    expect(validate({
      ticker: '510050',
      asOf: '2026-09-30',
      rows: [{ code: '600519', name: '贵州茅台', weightPercent: 9.12 }],
    })).toBe(true);
    expect(validate({ rows: [{ code: 'AAPL', name: 'Apple', weightPercent: 7.1 }] })).toBe(true);
    expect(validate({ rows: [] })).toBe(true);
  });

  it('instrument:etf-holdings 挡掉缺 code/name 或非数值权重', () => {
    const validate = MARKET_SCENES.find((one) => one.id === 'instrument:etf-holdings')!.validate;
    expect(validate(null)).toMatch(/对象/u);
    expect(validate({})).toMatch(/rows/u);
    expect(validate({ rows: [{ name: '缺代码' }] })).toMatch(/code/u);
    expect(validate({ rows: [{ code: '600519' }] })).toMatch(/name/u);
    expect(validate({ rows: [{ code: '600519', name: 'x', weightPercent: '9' }] })).toMatch(/weightPercent/u);
  });
});

describe('股东户数场景校验', () => {
  it('instrument:shareholder-count 接受东财与 TuShare 形状', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'instrument:shareholder-count');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual(['eastmoney:stock-ownership', 'tushare:holder-number']);
    const validate = scene!.validate;
    expect(validate({
      ticker: '600519',
      rows: [{ date: '2026-09-30', holderNum: 120000, changeRatio: -3.2 }],
    })).toBe(true);
    expect(validate({ ticker: '600519', rows: [{ date: '2026-06-30', holderNum: 130000 }] })).toBe(true);
    expect(validate({ ticker: '600519', rows: [] })).toBe(true);
  });

  it('instrument:shareholder-count 挡掉缺字段或非数值', () => {
    const validate = MARKET_SCENES.find((one) => one.id === 'instrument:shareholder-count')!.validate;
    expect(validate(null)).toMatch(/对象/u);
    expect(validate({ rows: [] })).toMatch(/ticker/u);
    expect(validate({ ticker: '600519' })).toMatch(/rows/u);
    expect(validate({ ticker: '600519', rows: [{ holderNum: 1 }] })).toMatch(/date/u);
    expect(validate({ ticker: '600519', rows: [{ date: '2026-09-30', holderNum: '1' }] })).toMatch(/holderNum/u);
    expect(validate({ ticker: '600519', rows: [{ date: '2026-09-30', holderNum: 1, changeRatio: '1' }] }))
      .toMatch(/changeRatio/u);
  });
});

describe('个股四榜场景校验', () => {
  it('market:a-share-movers 接受东财四榜与新浪的部分兜底', () => {
    const scene = MARKET_SCENES.find((one) => one.id === 'market:a-share-movers');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual(['eastmoney:a-share-movers', 'sina:a-share-movers']);
    const validate = scene!.validate;
    const row = { ticker: '600519', name: '贵州茅台', price: 1500, changePct: 3.5, netInflow: 1 };
    expect(validate({
      gainers: [row], losers: [], netInflow: [row], netOutflow: [], unavailable: [],
    })).toBe(true);
    expect(validate({
      gainers: [row], losers: [], netInflow: [], netOutflow: [],
      unavailable: ['losers', 'netInflow', 'netOutflow'],
    })).toBe(true);
  });

  it('market:a-share-movers 挡掉缺行字段或非法 unavailable', () => {
    const validate = MARKET_SCENES.find((one) => one.id === 'market:a-share-movers')!.validate;
    const empty = { gainers: [], losers: [], netInflow: [], netOutflow: [], unavailable: [] };
    expect(validate(null)).toMatch(/对象/u);
    expect(validate({ ...empty, gainers: [{ name: '缺代码', price: 1, changePct: 1 }] })).toMatch(/ticker/u);
    expect(validate({ ...empty, losers: [{ ticker: '600519', name: 'x', price: 1, changePct: '1' }] }))
      .toMatch(/changePct/u);
    expect(validate({ ...empty, unavailable: ['nope'] })).toMatch(/unavailable/u);
  });
});

describe('行情页分类面场景（单源也走场景）', () => {
  const sceneOf = (id: string) => MARKET_SCENES.find((one) => one.id === id);

  it('分时 / 涨停四池 / 板块资金流：先验顺序由 provider 自荐决定，校验挡住缺字段', () => {
    expect(sceneOf('market:intraday-trends')?.version).toBe(1);
    expect(sceneOf('market:limit-pools')?.version).toBe(1);
    expect(sceneOf('market:sector-flow')?.version).toBe(1);

    const trend = sceneOf('market:intraday-trends')!.validate;
    expect(trend({
      series: [{ id: 'sse', previousClose: 3500, points: [{ time: '09:30', price: 3510, averagePrice: 3505 }] }],
      unavailable: [],
    })).toBe(true);
    expect(trend({ series: [{ id: 'sse', previousClose: 3500, points: [{ time: '09:30', price: '3510' }] }], unavailable: [] }))
      .toMatch(/price/u);

    const pools = sceneOf('market:limit-pools')!.validate;
    const pool = {
      date: '2026-12-09',
      limitUp: { count: 26 },
      broken: { count: 26 },
      limitDown: { count: 2 },
      yesterday: { count: 108, promoted: 9 },
      sentiment: { breakRatePct: 50, maxStreak: 3, ladder: { '1': 17, '2': 7, '3': 2 }, promotionPct: 8.3 },
    };
    expect(pools(pool)).toBe(true);
    expect(pools({ ...pool, sentiment: { ...pool.sentiment, ladder: { '1': '17' } } })).toMatch(/ladder/u);

    const flow = sceneOf('market:sector-flow')!.validate;
    expect(flow({
      boardType: 'industry', period: 'today',
      rows: [{ code: 'BK1300', name: '院线', changePct: 4.58, mainNet: 108970000 }],
    })).toBe(true);
    expect(flow({ boardType: 'industry', period: 'month', rows: [] })).toMatch(/period/u);
    expect(flow({ boardType: 'industry', period: 'today', rows: [{ code: 'BK1300' }] })).toMatch(/name/u);
  });

  it('期货 / 黄金沿用海外快照契约；加密总览要求五个数', () => {
    const quote = { id: 'gc', price: 1, change: 0.1, changePct: 0.5, previousClose: null, open: null, high: null, low: null };
    expect(sceneOf('market:futures')!.validate({ quotes: [quote], unavailable: [] })).toBe(true);
    expect(sceneOf('market:metals')!.validate({ quotes: [quote], unavailable: [] })).toBe(true);
    expect(sceneOf('market:futures')!.validate({ quotes: [{ ...quote, price: '1' }], unavailable: [] })).toMatch(/price/u);

    const global = sceneOf('market:crypto-global')!.validate;
    expect(global({
      totalMarketCapUsd: 1, totalVolumeUsd: 2, btcDominancePct: 3, marketCapChangePct24h: 4, activeCoins: 5,
    })).toBe(true);
    expect(global({ totalMarketCapUsd: 1, totalVolumeUsd: 2, btcDominancePct: 3, marketCapChangePct24h: 4 }))
      .toMatch(/activeCoins/u);
  });

  it('港股 / 美股涨跌榜：两组行 + 缺组标记', () => {
    const validate = sceneOf('market:hk-movers')!.validate;
    const row = { code: '00700', name: '腾讯控股', price: 344, changePct: -1.26 };
    expect(validate({ gainers: [row], losers: [], unavailable: ['losers'] })).toBe(true);
    expect(validate({ gainers: [{ ...row, code: '' }], losers: [], unavailable: [] })).toMatch(/code/u);
    expect(validate({ gainers: [], losers: [] })).toMatch(/unavailable/u);
  });
});

describe('详情页单源场景', () => {
  const sceneOf = (id: string) => MARKET_SCENES.find((one) => one.id === id);

  it('个股板块 / 研报 / 资金流：代码与名称是硬字段', () => {
    const sectors = sceneOf('instrument:stock-sectors')!.validate;
    expect(sectors({ venue: 'eastmoney.sh.stock', ticker: '600519', sectors: [{ code: 'BK0475', name: '银行' }] })).toBe(true);
    expect(sectors({ venue: 'v', ticker: 't', sectors: [{ name: '缺代码' }] })).toMatch(/code/u);

    const research = sceneOf('instrument:stock-research')!.validate;
    expect(research({
      venue: 'v', ticker: 't', hits: 1,
      items: [{ id: '1', title: '标题', org: '机构', publishedAt: '2026-12-01' }],
    })).toBe(true);
    expect(research({ venue: 'v', ticker: 't', hits: 1, items: [{ id: '1', title: '标题' }] })).toMatch(/org/u);

    const flow = sceneOf('instrument:stock-fund-flow')!.validate;
    expect(flow({ venue: 'v', ticker: 't', points: [{ date: '2026-12-01', mainNet: 1, mainPct: 2 }] })).toBe(true);
    expect(flow({ venue: 'v', ticker: 't', points: [{ date: '2026-12-01', mainNet: '1', mainPct: 2 }] })).toMatch(/mainNet/u);
  });

  it('资金与股东 bundle：五段各自是 {status, rows}', () => {
    const validate = sceneOf('instrument:stock-ownership')!.validate;
    expect(validate({
      venue: 'v', ticker: 't',
      sections: { holders: { status: 'ready', rows: [] }, dividends: { status: 'empty', rows: [] } },
    })).toBe(true);
    expect(validate({ venue: 'v', ticker: 't', sections: { holders: { status: 'weird', rows: [] } } }))
      .toMatch(/status/u);
    expect(validate({ venue: 'v', ticker: 't', sections: { holders: { status: 'ready' } } })).toMatch(/rows/u);
  });

  it('期权链 / 板块成分 / 股本变动 / 估值 / 关联 ETF', () => {
    const option = sceneOf('instrument:option-chain')!.validate;
    expect(option({
      underlying: '510050', month: '2026-12', months: ['2026-12'],
      rows: [{ code: '1001', name: '50ETF购12月', month: '2026-12', type: 'call', strike: 3 }],
    })).toBe(true);
    expect(option({
      underlying: '510050', month: '2026-12', months: [],
      rows: [{ code: '1001', name: 'x', month: '2026-12', type: 'both', strike: 3 }],
    })).toMatch(/type/u);

    expect(sceneOf('instrument:board-members')!.validate({ board: 'BK0475', rows: [{ code: '600519', name: '茅台' }] })).toBe(true);
    expect(sceneOf('instrument:board-members')!.validate({ board: '', rows: [] })).toMatch(/board/u);

    const equity = sceneOf('instrument:company-equity-change')!.validate;
    expect(equity({ market: 'cn', ticker: '600519', rows: [{ date: '2026-06-30', totalShares: 1 }] })).toBe(true);
    expect(equity({ market: 'cn', ticker: '600519', rows: [{ date: '2026-06-30', totalShares: '1' }] })).toMatch(/totalShares/u);

    const fundamental = sceneOf('instrument:company-fundamental')!.validate;
    expect(fundamental({ ticker: '600519', peTtm: 24.1 })).toBe(true);
    expect(fundamental({ ticker: '600519', peTtm: '24.1' })).toMatch(/peTtm/u);

    expect(sceneOf('instrument:tracking-fund')!.validate({ index: '000300', rows: [{ code: '510300', name: '沪深300ETF' }] })).toBe(true);
    expect(sceneOf('instrument:tracking-fund')!.validate({ index: '000300', rows: [{ code: '510300' }] })).toMatch(/name/u);
  });

  it('基金资料 / 净值 / 成分股报价', () => {
    const profile = sceneOf('instrument:fund-profile')!.validate;
    expect(profile({ ticker: '510300', name: '沪深300ETF', fundType: '股票型' })).toBe(true);
    expect(profile({ ticker: '510300', name: 42 })).toMatch(/name/u);

    const nav = sceneOf('instrument:fund-net-value')!.validate;
    expect(nav({ ticker: '510300', rows: [{ date: '2026-12-08', netValue: 4.012 }] })).toBe(true);
    expect(nav({ ticker: '510300', rows: [{ date: '2026-12-08', netValue: '4.012' }] })).toMatch(/netValue/u);

    const quotes = sceneOf('instrument:constituent-quotes')!.validate;
    expect(quotes({
      quotes: [{ symbol: 'sh600519', price: 1500, previousClose: 1490, open: 1495, high: 1510, low: 1480, change: 10, changePct: 0.67, amount: 1, marketTime: '2026-12-09 10:00:00' }],
      unavailable: [],
    })).toBe(true);
    expect(quotes({ quotes: [{ symbol: 'sh600519' }], unavailable: [] })).toMatch(/price/u);
  });
});

describe('涨跌分布 / 大小盘 / 昨日涨停表现 / 跨资产条', () => {
  const sceneOf = (id: string) => MARKET_SCENES.find((one) => one.id === id);

  it('distribution：13 档按固定顺序，三面之和与总数要对上', () => {
    const scene = sceneOf('market:a-share-distribution');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual(['eastmoney:distribution']);
    const buckets = DISTRIBUTION_BUCKET_IDS.map((id) => ({ id, count: 0 }));
    buckets[6] = { id: 'flat', count: 2 };
    const payload = { total: 2, rising: 0, falling: 0, flat: 2, buckets };
    expect(validateDistribution(payload)).toBe(true);
    expect(validateDistribution({ ...payload, flat: 3 })).toMatch(/之和与 total 不一致/u);
    expect(validateDistribution({ ...payload, buckets: buckets.slice(0, -1) })).toMatch(/档数/u);
  });

  it('size：四档 id 只认 large/mid/small/micro，重复 id 挡掉', () => {
    const scene = sceneOf('market:a-share-size');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual(['tencent:size-style', 'eastmoney:size-style']);
    const quote = { id: 'large', ticker: '000300', price: 3988.12, changePct: -0.55 };
    expect(validateSizeStyle({ quotes: [quote], unavailable: [] })).toBe(true);
    expect(validateSizeStyle({ quotes: [{ ...quote, id: 'huge' }], unavailable: [] })).toMatch(/id/u);
    expect(validateSizeStyle({ quotes: [quote, quote], unavailable: [] })).toMatch(/重复/u);
    expect(validateSizeStyle({ quotes: [{ ...quote, price: '1' }], unavailable: [] })).toMatch(/price/u);
  });

  it('昨日涨停表现：计数必需，均值/中位数/晋级率可缺但必须是有限数', () => {
    const scene = sceneOf('market:a-share-limit-up-review');
    expect(scene?.version).toBe(1);
    expect(scene?.order).toEqual(['eastmoney:limit-pools']);
    expect(validateLimitUpReview({ date: '2026-12-09', count: 30, promoted: 5, up: 18, down: 11, flat: 1 })).toBe(true);
    expect(validateLimitUpReview({
      date: '2026-12-09', count: 30, promoted: 5, up: 18, down: 11, flat: 1,
      avgChangePct: -2.02, medianChangePct: -1.8, promotionPct: 16.7,
    })).toBe(true);
    expect(validateLimitUpReview({ date: '2026-12-09', count: 30, promoted: 5, up: 18, down: 11, flat: 1, avgChangePct: '-2' }))
      .toMatch(/avgChangePct/u);
    expect(validateLimitUpReview({ count: 30, promoted: 5, up: 18, down: 11, flat: 1 })).toMatch(/date/u);
  });

  it('跨资产条：六格各自一个场景，id 必须与格子一致', () => {
    for (const id of CROSS_ASSET_IDS) {
      const scene = sceneOf(crossAssetSceneId(id));
      expect(scene?.version).toBe(1);
      const quote = { id, price: 20, previousClose: 21, change: -1, changePct: -4.76 };
      expect(scene?.validate(quote)).toBe(true);
      expect(scene?.validate({ ...quote, id: id === 'vix' ? 'dxy' : 'vix' })).toMatch(/id/u);
      expect(scene?.validate({ ...quote, changePct: '0' })).toMatch(/changePct/u);
    }
    expect(sceneOf('market:cross-asset:vix')?.order).toEqual(['cboe:vix']);
    expect(sceneOf('market:cross-asset:us10y')?.order).toEqual(['fed:h15']);
    expect(sceneOf('market:cross-asset:dxy')?.order).toEqual(['sina:cross-asset']);
  });
});
