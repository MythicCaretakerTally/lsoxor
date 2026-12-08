// free signals: https://194-242-56-10.sslip.io/m/gh
/** venue:请求 URL、列序、时间口径与"不在覆盖内"的判定。 */

import { describe, expect, it, vi } from 'vitest';
import type { FetchJson } from 'dsh-invest';
import {
  eastmoneyAccepts,
  eastmoneyCatalogFacet,
  eastmoneyHistoryFacet,
  eastmoneyMarkets,
  parseEastmoneyKline,
  parseEastmoneyTrends,
  TRENDS_MAX_DAYS,
} from '../src/host/facets.ts';
import { eastmoneySymbolOf } from '../src/host/symbol.ts';
import { VENUES, venueOfCode } from '../src/shared/descriptor.ts';

const KLINE = {
  rc: 0,
  data: {
    code: '510050',
    market: 1,
    name: '上证50ETF华夏',
    klines: [
      '2026-10-29,2.8600,2.8630,2.8700,2.8500,111,222.5',
      '2026-10-30,2.8630,2.8800,2.8850,2.8600,333,444.5',
    ],
  },
};

describe('venues', () => {
  it('交易所 × 品种 = 一个 venue', () => {
    expect(VENUES.map((v) => [v.id, v.exchange, v.market, v.marketType])).toEqual([
      ['eastmoney.sh.etf', 'sh', 1, 'etf'],
      ['eastmoney.sh.stock', 'sh', 1, 'stock'],
      ['eastmoney.sz.etf', 'sz', 0, 'etf'],
      ['eastmoney.sz.stock', 'sz', 0, 'stock'],
      ['eastmoney.bj.stock', 'bj', 0, 'stock'],
    ]);
  });
});

describe('symbol', () => {
  it('venue 决定 secid 市场号，品种决定代码段', () => {
    expect(eastmoneySymbolOf('eastmoney.sh.stock', '600519')).toEqual({ code: '600519', market: 1 });
    expect(eastmoneySymbolOf('eastmoney.sh.etf', '510050')).toEqual({ code: '510050', market: 1 });
    expect(eastmoneySymbolOf('eastmoney.sz.stock', '301348')).toEqual({ code: '301348', market: 0 });
    expect(eastmoneySymbolOf('eastmoney.sz.etf', '159915')).toEqual({ code: '159915', market: 0 });
    expect(eastmoneySymbolOf('eastmoney.bj.stock', '830799')).toEqual({ code: '830799', market: 0 });
  });

  it('错配品种拒绝', () => {
    expect(eastmoneySymbolOf('eastmoney.sh.etf', '600519')).toBeUndefined();
    expect(eastmoneySymbolOf('eastmoney.sh.stock', '510050')).toBeUndefined();
    expect(eastmoneySymbolOf('eastmoney.sz.etf', '301348')).toBeUndefined();
    expect(eastmoneySymbolOf('eastmoney.bj.stock', '301348')).toBeUndefined();
    expect(eastmoneySymbolOf('eastmoney.xx', '600519')).toBeUndefined();
  });

  it('920 归北交所，沪市股票段不再吞它', () => {
    expect(eastmoneySymbolOf('eastmoney.bj.stock', '920001')).toEqual({ code: '920001', market: 0 });
    expect(eastmoneySymbolOf('eastmoney.sh.stock', '920001')).toBeUndefined();
    expect(venueOfCode('920001')).toBe('eastmoney.bj.stock');
  });

  it('旧 venue id 不再是合法 venue', () => {
    expect(eastmoneySymbolOf('eastmoney.sh', '600519')).toBeUndefined();
    expect(eastmoneySymbolOf('eastmoney', '600519')).toBeUndefined();
  });

  it('显式前缀必须与市场一致', () => {
    expect(eastmoneySymbolOf('eastmoney.sh.stock', 'sh600519')).toEqual({ code: '600519', market: 1 });
    expect(eastmoneySymbolOf('eastmoney.sz.etf', 'SZ159915')).toEqual({ code: '159915', market: 0 });
    expect(eastmoneySymbolOf('eastmoney.sh.stock', 'sz600519')).toBeUndefined();
    expect(eastmoneySymbolOf('eastmoney.sz.stock', 'sh600519')).toBeUndefined();
  });
});

describe('交易时钟', () => {
  it('声明 A 股连续竞价（午休两段）', () => {
    expect(eastmoneyMarkets('eastmoney.sh.etf')[0]!.clock).toMatchObject({
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
    });
    expect(eastmoneyMarkets('eastmoney.sh.etf')[0]!.clock?.holidays).toContain('2026-10-01');
  });
});

describe('venue', () => {
  it('请求带 secid / klt / 前复权与窗口', async () => {
    const calls: string[] = [];
    const fetchJson: FetchJson = async (url) => { calls.push(url); return { status: 200, body: KLINE }; };
    await eastmoneyHistoryFacet('eastmoney.sz.etf', 'https://kline.test').fetch({
      series: { venue: 'eastmoney.sz.etf', family: 'etf', symbol: '159915', timeframe: '1d', adjust: 'qfq' },
      from: Date.UTC(2026, 0, 5),
      to: Date.UTC(2026, 9, 30),
      limit: 120,
    }, { fetchJson });
    const url = new URL(calls[0]!);
    expect(url.origin).toBe('https://kline.test');
    expect(url.searchParams.get('secid')).toBe('0.159915');
    expect(url.searchParams.get('klt')).toBe('101');
    expect(url.searchParams.get('fqt')).toBe('1');
    expect(url.searchParams.get('beg')).toBe('20260105');
    expect(url.searchParams.get('end')).toBe('20261030');
    expect(url.searchParams.get('lmt')).toBe('120');
  });

  it('分钟周期用分钟 klt,窗口缺省时给「从最早到现在」的区间', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-02T12:00:00+08:00'));
      const calls: string[] = [];
      const fetchJson: FetchJson = async (url) => { calls.push(url); return { status: 200, body: KLINE }; };
      await eastmoneyHistoryFacet('eastmoney.sh.etf', ).fetch({
        series: { venue: 'eastmoney.sh', family: 'etf', symbol: '510050', timeframe: '15m', adjust: 'qfq' },
        limit: 50,
      }, { fetchJson });
      const url = new URL(calls[0]!);
      expect(url.searchParams.get('klt')).toBe('15');
      expect(url.searchParams.get('beg')).toBe('0');
      expect(url.searchParams.get('end')).toBe('20261102');
    } finally {
      vi.useRealTimers();
    }
  });

  it('不传 to 时用当前时间做上界,不把 bars 全过滤成空', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-02T12:00:00+08:00'));
      const fetchJson: FetchJson = async () => ({ status: 200, body: KLINE });
      const page = await eastmoneyHistoryFacet('eastmoney.sh.etf', ).fetch({
        series: { venue: 'eastmoney.sh', family: 'etf', symbol: '510050', timeframe: '1d', adjust: 'qfq' },
        limit: 50,
      }, { fetchJson });
      expect(page.bars).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('不认识的周期在请求前就抛(不打上游)', async () => {
    let calls = 0;
    const fetchJson: FetchJson = async () => { calls += 1; return { status: 200, body: KLINE }; };
    await expect(eastmoneyHistoryFacet('eastmoney.sh.etf', ).fetch({
      series: { venue: 'eastmoney.sh', family: 'etf', symbol: '510050', timeframe: '7m', adjust: 'qfq' },
      limit: 10,
    }, { fetchJson })).rejects.toThrow(/不支持周期/);
    expect(calls).toBe(0);
  });

  it('按列序解析:open, close, high, low(第 3 列是收盘)', () => {
    const bars = parseEastmoneyKline(KLINE);
    expect(bars).toHaveLength(2);
    expect(bars[0]).toMatchObject({ open: 2.86, close: 2.863, high: 2.87, low: 2.85, volume: 111 });
    expect(bars[0]!.quoteVolume).toBe(222.5);
    // 日线固定为 UTC 零点。
    expect(bars[0]!.time).toBe(Date.UTC(2026, 9, 29));
    expect(bars[0]!.time).toBeLessThan(bars[1]!.time);
  });

  it('分钟线按上海时区换算成 epoch', () => {
    const bars = parseEastmoneyKline({
      rc: 0,
      data: { klines: ['2026-10-30 09:35,2.860,2.862,2.865,2.858,10,20'] },
    });
    expect(bars[0]!.time).toBe(Date.parse('2026-10-30T09:35:00+08:00'));
  });

  it('缺 data 折成可读错误而不是空数组', () => {
    expect(() => parseEastmoneyKline({ rc: 0, data: null })).toThrow(/没有 data/);
  });

  it('不存在的代码是 rc=100 + data:null(实测 2026-11-02),折成可读错误', () => {
    // `secid=1.999999` 的真实响应:HTTP 200,rc 非 0,data 为 null。
    expect(() => parseEastmoneyKline({ rc: 100, data: null })).toThrow(/rc=100/);
  });

  it('日期/时刻不存在时抛错,不静默滚成邻日', () => {
    // Date.UTC 会把 2 月 30 日滚到 3 月 2 日,Date.parse 对日部分也一样。
    expect(() => parseEastmoneyKline({ rc: 0, data: { klines: ['2026-02-30,1,1,1,1,1,1'] } }))
      .toThrow(/日期不存在/);
    expect(() => parseEastmoneyKline({ rc: 0, data: { klines: ['2026-02-30 09:35,1,1,1,1,1,1'] } }))
      .toThrow(/时间不合法/);
    expect(() => parseEastmoneyKline({ rc: 0, data: { klines: ['2026-10-30 25:00,1,1,1,1,1,1'] } }))
      .toThrow(/时间不合法/);
  });

  it('accepts 覆盖常见 A 股/基金代码段', () => {
    expect(eastmoneyAccepts('eastmoney.sh.etf', '510050')).toBe(true);
    expect(eastmoneyAccepts('eastmoney.sh.etf', 'sh510300')).toBe(true);
    expect(eastmoneyAccepts('eastmoney.sh.stock', '600519')).toBe(true);
    expect(eastmoneyAccepts('eastmoney.sz.stock', '301348')).toBe(true);
    expect(eastmoneyAccepts('eastmoney.sz.stock', '301348')).toBe(true);
    expect(eastmoneyAccepts('eastmoney.sh.stock', 'sh600519')).toBe(true);
    expect(eastmoneyAccepts('eastmoney.sh.etf', 'abc')).toBe(false);
  });

  it('目录走 catalog 切面且上报 type: etf', async () => {
    const seen: string[] = [];
    const symbols = await eastmoneyCatalogFacet('eastmoney.sh.etf', 'https://catalog.test').list('etf', {
      fetchJson: async (url) => {
        seen.push(url);
        return {
          status: 200,
          body: { rc: 0, data: { total: 1, diff: [{ f12: '510050', f13: 1, f14: '上证50ETF' }] } },
        };
      },
    });
    expect(symbols).toEqual([{ ticker: '510050', description: '上证50ETF', type: 'etf' }]);
    expect(seen[0]).toContain('https://catalog.test/api/qt/clist/get');
  });

  it('429 由 classifyError 折成 rate-limited(其它非 2xx 留给 upstream-error)', () => {
    const classify = eastmoneyHistoryFacet('eastmoney.sh.etf', ).classifyError!;
    expect(classify(new Error('东方财富列表返回 HTTP 429。'))).toBe('rate-limited');
    expect(classify(new Error('东方财富列表返回 HTTP 503。'))).toBeUndefined();
  });
});

describe('一分钟(trends2)', () => {
  const TRENDS = {
    rc: 0,
    data: {
      trends: [
        '2026-11-25 09:30,2.860,2.862,2.865,2.858,10,20,2.86',
        '2026-11-25 09:31,2.862,2.870,2.872,2.860,11,21,2.865',
        '2026-11-25 09:32,2.870,2.868,2.873,2.866,12,22,2.866',
      ],
    },
  };

  it('1m 走 trends2,不再打 kline(上游 kline 没有 1 分钟)', async () => {
    const calls: string[] = [];
    const fetchJson: FetchJson = async (url) => { calls.push(url); return { status: 200, body: TRENDS }; };
    const page = await eastmoneyHistoryFacet('eastmoney.sh.stock', 'https://kline.test').fetch({
      series: { venue: 'eastmoney.sh.stock', family: 'stock', symbol: '600519', timeframe: '1m', adjust: 'qfq' },
      from: Date.parse('2026-11-25T09:30:00+08:00'),
      to: Date.parse('2026-11-25T09:33:00+08:00'),
      limit: 10,
    }, { fetchJson });

    expect(calls[0]).toContain('https://kline.test/api/qt/stock/trends2/get');
    const url = new URL(calls[0]!);
    expect(url.searchParams.get('secid')).toBe('1.600519');
    const ndays = Number(url.searchParams.get('ndays'));
    expect(ndays).toBeGreaterThanOrEqual(1);
    expect(ndays).toBeLessThanOrEqual(TRENDS_MAX_DAYS);
    expect(page.bars.map((bar) => bar.close)).toEqual([2.862, 2.87, 2.868]);
  });

  it('列序是 open, close, high, low(第 3 列是收盘),时间按 +08:00 换算', () => {
    const bars = parseEastmoneyTrends(TRENDS);
    expect(bars[0]).toMatchObject({ open: 2.86, close: 2.862, high: 2.865, low: 2.858, volume: 10 });
    expect(bars[0]!.quoteVolume).toBe(20);
    expect(bars[0]!.time).toBe(Date.parse('2026-11-25T09:30:00+08:00'));
    expect(bars[0]!.time).toBeLessThan(bars[2]!.time);
  });

  it('窗口内只留尾部 limit 根(与 kline 同一条分页规则)', async () => {
    const fetchJson: FetchJson = async () => ({ status: 200, body: TRENDS });
    const page = await eastmoneyHistoryFacet('eastmoney.sh.stock', 'https://kline.test').fetch({
      series: { venue: 'eastmoney.sh.stock', family: 'stock', symbol: '600519', timeframe: '1m', adjust: 'qfq' },
      from: Date.parse('2026-11-25T09:31:00+08:00'),
      to: Date.parse('2026-11-25T09:33:00+08:00'),
      limit: 1,
    }, { fetchJson });
    expect(page.bars).toHaveLength(1);
    expect(page.bars[0]!.eventTime).toBe(Date.parse('2026-11-25T09:32:00+08:00'));
  });

  it('没有 data 折成可读错误;空 trends 是合法空页', async () => {
    expect(() => parseEastmoneyTrends({ rc: 0, data: null })).toThrow(/没有 data/);
    expect(parseEastmoneyTrends({ rc: 0, data: { trends: [] } })).toEqual([]);
    const fetchJson: FetchJson = async () => ({ status: 200, body: { rc: 0, data: { trends: [] } } });
    await expect(eastmoneyHistoryFacet('eastmoney.sh.stock', 'https://kline.test').fetch({
      series: { venue: 'eastmoney.sh.stock', family: 'stock', symbol: '600519', timeframe: '1m', adjust: 'qfq' },
      from: Date.parse('2026-11-25T09:30:00+08:00'),
      to: Date.parse('2026-11-25T15:00:00+08:00'),
      limit: 10,
    }, { fetchJson })).resolves.toEqual({ bars: [] });
  });

  it('429 仍然是 rate-limited', async () => {
    const fetchJson: FetchJson = async () => ({ status: 429, body: {} });
    const facet = eastmoneyHistoryFacet('eastmoney.sh.stock', 'https://kline.test');
    let error: unknown;
    try {
      await facet.fetch({
        series: { venue: 'eastmoney.sh.stock', family: 'stock', symbol: '600519', timeframe: '1m', adjust: 'qfq' },
        from: Date.parse('2026-11-25T09:30:00+08:00'),
        to: Date.parse('2026-11-25T15:00:00+08:00'),
        limit: 10,
      }, { fetchJson });
    } catch (caught) {
      error = caught;
    }
    expect(facet.classifyError!(error)).toBe('rate-limited');
  });
});

describe('交易时钟', () => {
  it('声明 A 股连续竞价（午休两段）', () => {
    expect(eastmoneyMarkets('eastmoney.sh.etf')[0]!.clock).toMatchObject({
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
    });
    expect(eastmoneyMarkets('eastmoney.sh.etf')[0]!.clock?.holidays).toContain('2026-10-01');
  });
});
