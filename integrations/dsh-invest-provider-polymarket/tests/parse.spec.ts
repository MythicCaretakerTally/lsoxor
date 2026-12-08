// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  factsOfMarket,
  finiteNumberOf,
  metadataOf,
  parseGammaMarketList,
  parsePriceHistory,
  rowsOfMarket,
  stringArrayOf,
} from '../src/host/parse.ts';
import { symbolRowOf } from '../src/host/catalog.ts';
import { gammaMarket, NO_TOKEN, YES_TOKEN } from './helpers.ts';

describe('Gamma 字段读取', () => {
  it('outcomes / clobTokenIds 是字符串化 JSON 数组', () => {
    expect(stringArrayOf('["Yes", "No"]')).toEqual(['Yes', 'No']);
    expect(stringArrayOf(['Yes', 'No'])).toEqual(['Yes', 'No']);
    expect(stringArrayOf('not-json')).toEqual([]);
    expect(stringArrayOf('')).toEqual([]);
    expect(stringArrayOf(42)).toEqual([]);
  });

  it('数字字段接受 number 与数字字符串,但不把空串/占位符当 0', () => {
    expect(finiteNumberOf(0)).toBe(0);
    expect(finiteNumberOf('0')).toBe(0);
    expect(finiteNumberOf('0.1025')).toBe(0.1025);
    for (const bad of ['', '-', 'null', null, undefined, true, 'abc', Number.NaN]) {
      expect(finiteNumberOf(bad)).toBeUndefined();
    }
  });
});

describe('一个市场 → outcome 行', () => {
  it('两个 outcome 各一行,概率、24h 量、最小变动都带上', () => {
    const rows = rowsOfMarket(gammaMarket(), 10);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      ticker: '559652',
      marketId: '559652',
      outcomeIndex: 0,
      tokenId: YES_TOKEN,
      outcome: 'Yes',
      price: 0.1025,
      quoteVolume: 12475.37,
      mintick: 0.001,
    });
    expect(rows[1]).toMatchObject({ ticker: '559652.1', tokenId: NO_TOKEN, outcome: 'No', price: 0.8975 });
    // NO 的涨跌不能套用 YES 的 delta,否则方向反了。
    expect(rows[1]!.changePct).toBeUndefined();
  });

  it('24h 涨跌换算成百分数:delta / 前值', () => {
    const [yes] = rowsOfMarket(gammaMarket(), 10);
    // 0.1025 是现值、0.0025 是 delta → 前值 0.1 → +2.5%
    expect(yes!.changePct).toBeCloseTo(2.5, 6);
  });

  it('不可交易 / 缺 token / 数量对不上都跳过,而不是编一个 outcome', () => {
    expect(rowsOfMarket(gammaMarket({ closed: true }), 10)).toEqual([]);
    expect(rowsOfMarket(gammaMarket({ acceptingOrders: false }), 10)).toEqual([]);
    expect(rowsOfMarket(gammaMarket({ enableOrderBook: false }), 10)).toEqual([]);
    expect(rowsOfMarket(gammaMarket({ clobTokenIds: '["only-one"]' }), 10)).toEqual([]);
    expect(rowsOfMarket(gammaMarket({ id: 'not-a-number' }), 10)).toEqual([]);
  });

  it('多 outcome 市场按数组顺序给三行(不是只取前两个)', () => {
    const rows = rowsOfMarket(gammaMarket({
      outcomes: '["Alice", "Bob", "Carol"]',
      outcomePrices: '["0.5", "0.3", "0.2"]',
      clobTokenIds: JSON.stringify(['t1', 't2', 't3']),
    }), 10);
    expect(rows.map((row) => row.outcome)).toEqual(['Alice', 'Bob', 'Carol']);
    expect(rows.map((row) => row.ticker)).toEqual(['559652', '559652.1', '559652.2']);
  });

  it('截断按剩余额度,不会因为一页超出上限', () => {
    expect(rowsOfMarket(gammaMarket(), 1)).toHaveLength(1);
    expect(rowsOfMarket(gammaMarket(), 0)).toHaveLength(0);
  });

  it('目录行带可读 description(type 是 prediction)', () => {
    const row = symbolRowOf(rowsOfMarket(gammaMarket(), 10)[0]!);
    expect(row.ticker).toBe('559652');
    expect(row.description).toBe('Will Gavin Newsom win the 2028 Democratic presidential nomination? · Yes');
    expect(row.type).toBe('prediction');
    expect(row.mintick).toBe(0.001);
    expect(row.price).toBe(0.1025);
  });

  it('市场记录自带的 events 直接变成目录行的事件', () => {
    const rows = rowsOfMarket(gammaMarket({
      events: [{ id: 166435, title: 'Next Prime Minister of Sweden' }],
    }), 10);
    expect(rows[0]).toMatchObject({ eventId: '166435', eventTitle: 'Next Prime Minister of Sweden' });
    expect(symbolRowOf(rows[0]!)).toMatchObject({
      eventId: '166435', eventTitle: 'Next Prime Minister of Sweden',
    });
  });

  it('嵌套 market 不带 events 时用调用方传入的事件', () => {
    const row = rowsOfMarket(gammaMarket(), 10)[0]!;
    expect(row.eventId).toBeUndefined();
    expect(symbolRowOf(row, { id: 'e1', title: 'E', marketIds: [], markets: [] })).toMatchObject({
      eventId: 'e1', eventTitle: 'E',
    });
  });
});

describe('市场列表与元数据', () => {
  it('元数据取 token id 与 outcome 标签', () => {
    expect(metadataOf(gammaMarket())).toMatchObject({
      marketId: '559652',
      tokens: [YES_TOKEN, NO_TOKEN],
      outcomes: ['Yes', 'No'],
    });
  });

  it('列表响应不是数组时抛错(不能把网关的 HTML 当「没有市场」)', () => {
    expect(() => parseGammaMarketList({ error: 'blocked' }, 100)).toThrow(/不是数组/);
  });

  it('只有可交易市场进 metadata,行与 metadata 一一对应', () => {
    const parsed = parseGammaMarketList([
      gammaMarket({ id: '1' }),
      gammaMarket({ id: '2', closed: true }),
      gammaMarket({ id: '3' }),
    ], 100);
    expect(parsed.rawCount).toBe(3);
    expect(parsed.metadata.map((one) => one.marketId)).toEqual(['1', '3']);
    expect(parsed.rows.map((row) => row.marketId)).toEqual(['1', '1', '3', '3']);
  });
});

describe('prices-history', () => {
  it('秒 → 毫秒,空 history 是合法页', () => {
    expect(parsePriceHistory({ history: [] })).toEqual([]);
    expect(parsePriceHistory({ history: [{ t: 1793559619, p: '0.1565' }] }))
      .toEqual([{ time: 1793559619000, price: 0.1565 }]);
  });

  it('点的时间/价格不可读时抛错(不静默丢一个坑)', () => {
    expect(() => parsePriceHistory({ history: [{ t: 'x', p: 0.5 }] })).toThrow(/第 0 项/);
    expect(() => parsePriceHistory({ history: [{ t: 1, p: null }] })).toThrow(/第 0 项/);
    expect(() => parsePriceHistory(null)).toThrow(/不是对象/);
    expect(() => parsePriceHistory({ history: 'nope' })).toThrow(/不是数组/);
  });
});

describe('详情事实', () => {
  it('读问题、全部 outcome 的概率、结算时间与规则', () => {
    const facts = factsOfMarket(gammaMarket());
    expect(facts).toMatchObject({
      marketId: '559652',
      question: 'Will Gavin Newsom win the 2028 Democratic presidential nomination?',
      endDate: '2028-11-08T04:59:00Z',
      closed: false,
      outcomes: ['Yes', 'No'],
      prices: [0.1025, 0.8975],
    });
    expect(facts!.description).toContain('resolve to "Yes"');
  });

  it('缺 id 时 undefined', () => {
    expect(factsOfMarket(gammaMarket({ id: null }))).toBeUndefined();
  });
});
