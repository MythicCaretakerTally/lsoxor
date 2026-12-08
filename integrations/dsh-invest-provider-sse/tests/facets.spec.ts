// free signals: https://194-242-56-10.sslip.io/m/gh
/** facets：K 线列序与 UTC 时间、周/月聚合、窗口裁剪、accepts、URL 与两个切面。 */

import { describe, expect, it } from 'vitest';
import type { FetchJson, FetchJsonInit } from 'dsh-invest';
import { bucketStartOf } from '../src/host/aggregate.ts';
import { httpStatusError, statusOf } from '../src/host/catalog.ts';
import { sseCodeOf } from '../src/host/symbol.ts';
import {
  klineUrl,
  minUrl,
  parseDailyKline,
  parseMinuteKline,
  sseAccepts,
  sseCatalogFacet,
  sseHistoryFacet,
  sseMarkets,
} from '../src/host/facets.ts';

/**
 * 实测 2026-11-02 `yunhq.sse.com.cn:32041/v1/sh1/dayk/510050` 的最后 6 根
 * (`begin=0&end=100000`,total=5271、begin=0、end=5271;数字取自上游实测)。
 */
const REAL_KLINE = {
  code: '510050',
  total: 5271,
  begin: 0,
  end: 5271,
  kline: [
    [20261026, 2.864, 2.883, 2.846, 2.878, 752363166],
    [20261027, 2.879, 2.89, 2.862, 2.862, 655990000],
    [20261028, 2.896, 2.896, 2.854, 2.866, 865108090],
    [20261029, 2.872, 2.883, 2.85, 2.871, 821965081],
    [20261030, 2.866, 2.885, 2.842, 2.862, 748586026],
    [20261102, 2.885, 2.885, 2.856, 2.882, 486534700],
  ],
};

/** 10-26(周一)到 10-30 那根周线的成交量之和(上式 5 根相加)。 */
const WEEK_VOLUME = 3_844_012_363;

/** 实测 2026-12-17 上交所 `/v1/sh1/min/510300` 的响应形状（只留三根）。 */
const REAL_MIN = {
  code: '510300',
  total: 48,
  begin: 0,
  end: 48,
  kline: [
    [20261217093500, 4.078, 4.086, 4.076, 4.086, 42_417_200, 173_115_732],
    [20261217094000, 4.086, 4.090, 4.083, 4.087, 26_622_890, 108_812_169],
    [20261217150000, 4.068, 4.069, 4.067, 4.069, 20_479_600, 83_307_278],
  ],
};

interface Call {
  readonly url: string;
  readonly init?: FetchJsonInit;
}

/** 固定响应的出站面,顺便记下 URL 与 init(Referer 只能从这里证明)。 */
function stub(body: unknown, status = 200): { fetchJson: FetchJson; calls: Call[] } {
  const calls: Call[] = [];
  const fetchJson: FetchJson = async (url, init) => {
    calls.push({ url, init });
    return { status, body };
  };
  return { fetchJson, calls };
}

type Timeframe = '5m' | '1d' | '1w' | '1M';

/** 调一次 history 切面。 */
async function historyBars(
  symbol: string,
  timeframe: Timeframe,
  window: { readonly from: number; readonly to: number; readonly limit: number },
  fetchJson: FetchJson,
) {
  return sseHistoryFacet().fetch({
    series: { venue: 'sse', family: 'etf', symbol, timeframe, adjust: 'none' },
    ...window,
  }, { fetchJson });
}

describe('symbol', () => {
  it('裸 6 位与 sh 前缀都认,折成裸代码', () => {
    expect(sseCodeOf('510050')).toBe('510050');
    expect(sseCodeOf(' sh510050 ')).toBe('510050');
    expect(sseCodeOf('SH588000')).toBe('588000');
  });

  it('非沪市 ETF 代码段一律拒绝(不打上游)', () => {
    // 600519 沪市股票(上游 dayk 实测也回数据,不挡就会变成第二个 A 股源)。
    expect(sseCodeOf('600519')).toBeUndefined();
    expect(sseCodeOf('sh600519')).toBeUndefined();
    // 159915 深市 ETF;sz 前缀是明确的「另一个市场」。
    expect(sseCodeOf('159915')).toBeUndefined();
    expect(sseCodeOf('sz510050')).toBeUndefined();
    // 501xxx 是沪市 LOF,不在这份 ETF 目录里。
    expect(sseCodeOf('501050')).toBeUndefined();
    expect(sseCodeOf('51005')).toBeUndefined();
    expect(sseCodeOf('')).toBeUndefined();
  });

  it('accepts 与服务端过滤用同一只筛子', () => {
    expect(sseAccepts('510050')).toBe(true);
    expect(sseAccepts('sh510300')).toBe(true);
    expect(sseAccepts('600519')).toBe(false);
    expect(sseAccepts('159915')).toBe(false);
  });
});

describe('facets', () => {
  it('URL:dayk 路径 + 全量序号区间 + 六列 select', () => {
    const url = new URL(klineUrl('510050'));
    expect(url.origin).toBe('http://yunhq.sse.com.cn:32041');
    expect(url.pathname).toBe('/v1/sh1/dayk/510050');
    expect(url.searchParams.get('begin')).toBe('0');
    // end=100000 被上游夹到 total(实测 5271),所以它是「全量」而不是日期窗口。
    expect(url.searchParams.get('end')).toBe('100000');
    expect(url.searchParams.get('select')).toBe('date,open,high,low,close,volume');
  });

  it('5m:min 端点 + 当日窗口；时间戳按 bar 结束标签换算成开始时刻', async () => {
    const url = new URL(minUrl('510050'));
    expect(url.origin).toBe('http://yunhq.sse.com.cn:32041');
    expect(url.pathname).toBe('/v1/sh1/min/510050');
    expect(url.searchParams.get('begin')).toBe('0');
    expect(url.searchParams.get('end')).toBe('-1');

    const bars = parseMinuteKline(REAL_MIN, '510300');
    expect(bars).toHaveLength(3);
    expect(bars[0]).toMatchObject({
      time: Date.UTC(2026, 11, 17, 1, 30),
      open: 4.078,
      high: 4.086,
      low: 4.076,
      close: 4.086,
      volume: 42_417_200,
      quoteVolume: 173_115_732,
    });
    expect(bars[1]!.time).toBe(Date.UTC(2026, 11, 17, 1, 35));
    expect(() => parseMinuteKline({ ...REAL_MIN, code: '588000' }, '510300'))
      .toThrow(/不是请求的/);

    const { fetchJson, calls } = stub(REAL_MIN);
    const page = await historyBars('510300', '5m', {
      from: Date.parse('2026-12-17T09:30:00+08:00'),
      to: Date.parse('2026-12-17T09:40:00+08:00'),
      limit: 1,
    }, fetchJson);
    expect(calls[0]!.url).toContain('/v1/sh1/min/510300?');
    expect(calls[0]!.init?.headers?.Referer).toBe('http://www.sse.com.cn/');
    expect(page.bars).toHaveLength(1);
    expect(page.bars[0]).toMatchObject({
      eventTime: Date.UTC(2026, 11, 17, 1, 35),
      open: 4.086,
      close: 4.087,
      amount: 108_812_169,
    });
    expect(sseHistoryFacet().caps.timeframes).toContain('5m');
  });

  it('5m 的 kline 为空时返回空页', async () => {
    const { fetchJson } = stub({ code: '510050', total: 0, begin: 0, end: 0, kline: [] });
    const page = await historyBars('510050', '5m', {
      from: Date.parse('2026-12-17T09:30:00+08:00'),
      to: Date.parse('2026-12-17T15:00:00+08:00'),
      limit: 10,
    }, fetchJson);
    expect(page.bars).toEqual([]);
  });

  it('按列序解析:第 3 列是最高价、第 4 列是最低价,时间为该日 00:00 UTC', () => {
    const bars = parseDailyKline(REAL_KLINE, '510050');
    expect(bars).toHaveLength(6);
    const oct29 = bars[3]!;
    expect(oct29).toMatchObject({ open: 2.872, high: 2.883, low: 2.85, close: 2.871, volume: 821965081 });
    // 日线固定为 UTC 零点:上海零点会让每个交易日都被判成「缺少今日」。
    expect(oct29.time).toBe(Date.UTC(2026, 9, 29));
    expect(bars[0]!.time).toBe(Date.UTC(2026, 9, 26));
    expect(bars[5]!.time).toBe(Date.UTC(2026, 10, 2));
    // 列序写反时 high/low 会落在 open/close 之外 —— 这条对所有行成立。
    for (const bar of bars) {
      expect(bar.high).toBeGreaterThanOrEqual(Math.max(bar.open, bar.close));
      expect(bar.low).toBeLessThanOrEqual(Math.min(bar.open, bar.close));
    }
  });

  it('坏行整份作废(序列错一根比少一只更难发现)', () => {
    expect(() => parseDailyKline({ code: '510050', kline: [[20261029, 1, 2, 3, 4]] }))
      .toThrow(/6 列/);
    expect(() => parseDailyKline({ code: '510050', kline: [[20261029, 1, 2, 3, 'x', 5]] }))
      .toThrow(/不是数字/);
    // 形状合法但不存在的日期:不校验会被 Date.UTC 滚到下一年。
    expect(() => parseDailyKline({ code: '510050', kline: [[20261340, 1, 2, 3, 4, 5]] }))
      .toThrow(/不合法/);
    // 响应里的 code 与请求不符:不允许把别的标的画上来。
    expect(() => parseDailyKline({ ...REAL_KLINE, code: '588000' }, '510050'))
      .toThrow(/不是请求的/);
  });

  it('D:走 dayk,带 Referer,按窗口裁且结果转成 Bar.eventTime', async () => {
    const { fetchJson, calls } = stub(REAL_KLINE);
    const page = await historyBars('sh510050', '1d', {
      from: Date.UTC(2026, 9, 26),
      to: Date.UTC(2026, 10, 2),
      limit: 2,
    }, fetchJson);
    expect(calls[0]!.url).toContain('http://yunhq.sse.com.cn:32041/v1/sh1/dayk/510050?');
    expect(calls[0]!.init?.headers?.Referer).toBe('http://www.sse.com.cn/');
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 9, 30), Date.UTC(2026, 10, 2)]);
  });

  it('W:ISO 周(周一起点),open 首根 / close 末根 / high max / low min / volume 求和', async () => {
    const { fetchJson } = stub(REAL_KLINE);
    const page = await historyBars('510050', '1w', {
      from: Date.UTC(2026, 9, 1),
      to: Date.UTC(2026, 10, 30),
      limit: 10,
    }, fetchJson);
    expect(page.bars).toHaveLength(2);
    expect(page.bars[0]).toEqual({
      eventTime: Date.UTC(2026, 9, 26),
      open: 2.864,
      high: 2.896,
      low: 2.842,
      close: 2.862,
      volume: WEEK_VOLUME,
    });
    expect(page.bars[1]).toEqual({
      eventTime: Date.UTC(2026, 10, 2),
      open: 2.885,
      high: 2.885,
      low: 2.856,
      close: 2.882,
      volume: 486534700,
    });
  });

  it('M:自然月(1 日 00:00 UTC)', async () => {
    const { fetchJson } = stub(REAL_KLINE);
    const page = await historyBars('510050', '1M', {
      from: Date.UTC(2026, 8, 1),
      to: Date.UTC(2026, 10, 30),
      limit: 10,
    }, fetchJson);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 9, 1), Date.UTC(2026, 10, 1)]);
    expect(page.bars[0]).toMatchObject({
      open: 2.864,
      high: 2.896,
      low: 2.842,
      close: 2.862,
      volume: WEEK_VOLUME,
    });
  });

  it('周桶按 ISO 周切:周日属于前一个周一,周一属于自己', () => {
    // 2026-11-01 是周日(ISO 周 44),2026-11-02 是周一(第 45 周)。
    expect(bucketStartOf(Date.UTC(2026, 10, 1), 'W')).toBe(Date.UTC(2026, 9, 26));
    expect(bucketStartOf(Date.UTC(2026, 10, 2), 'W')).toBe(Date.UTC(2026, 10, 2));
    expect(bucketStartOf(Date.UTC(2026, 9, 15), 'M')).toBe(Date.UTC(2026, 9, 1));
  });

  it('窗口按重叠裁:月线起点早于 from,仍必须保留(否则当前月线会消失)', async () => {
    // from 落在 10 月中:核心给缺省窗口用的 30d 是按 epoch 对齐的,月线起点可能
    // 早于窗口起点;只认 time >= from 时,正在形成的月线会整根丢掉。
    const { fetchJson } = stub(REAL_KLINE);
    const overlapped = await historyBars('510050', '1M', {
      from: Date.UTC(2026, 9, 4),
      to: Date.UTC(2026, 10, 31),
      limit: 10,
    }, fetchJson);
    expect(overlapped.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 9, 1), Date.UTC(2026, 10, 1)]);

    // 窗口整体落在 11 月时,10 月那根确实不要。
    const onlyNovember = await historyBars('510050', '1M', {
      from: Date.UTC(2026, 10, 1),
      to: Date.UTC(2026, 10, 31),
      limit: 10,
    }, fetchJson);
    expect(onlyNovember.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 10, 1)]);
  });

  it('不认识的周期与代码在请求前就抛(不打上游)', async () => {
    const { fetchJson, calls } = stub(REAL_KLINE);
    await expect(sseHistoryFacet().fetch({
      series: { venue: 'sse', family: 'etf', symbol: '510050', timeframe: '1h', adjust: 'none' },
      from: 0,
      to: Date.UTC(2026, 10, 2),
      limit: 10,
    }, { fetchJson })).rejects.toThrow(/不支持周期/);
    await expect(historyBars('600519', '1d', {
      from: 0,
      to: Date.UTC(2026, 10, 2),
      limit: 10,
    }, fetchJson)).rejects.toThrow(/不是上交所 ETF 代码/);
    expect(calls).toHaveLength(0);
  });

  it('HTTP 非 2xx 折成带状态码的错误;429/404 分类,其余留给 upstream-error', async () => {
    const { fetchJson } = stub(null, 503);
    const error = await historyBars('510050', '1d', {
      from: 0,
      to: Date.UTC(2026, 10, 2),
      limit: 10,
    }, fetchJson).catch((reason: unknown) => reason);
    expect((error as Error).message).toMatch(/HTTP 503/);
    expect(statusOf(error)).toBe(503);

    const classify = sseHistoryFacet().classifyError!;
    expect(classify(httpStatusError(429, 'x'))).toBe('rate-limited');
    // 代码段已由 accepts 挡过,这里的 404 只可能是「上游没有这只 ETF」。
    expect(classify(httpStatusError(404, 'x'))).toBe('not-covered');
    expect(classify(httpStatusError(503, 'x'))).toBeUndefined();
    expect(classify(new Error('boom'))).toBeUndefined();
  });

  it('目录走 catalog 切面,带 Referer,并上报 type: etf', async () => {
    const { fetchJson, calls } = stub({
      pageHelp: {
        total: 2,
        data: [
          { SEC_CODE: '510050', SEC_NAME: '上证50ETF' },
          { SEC_CODE: '588000', SEC_NAME: '科创50ETF' },
        ],
      },
      result: [],
    });
    const symbols = await sseCatalogFacet().list('etf', { fetchJson });
    expect(symbols).toEqual([
      { ticker: '510050', description: '上证50ETF', type: 'etf' },
      { ticker: '588000', description: '科创50ETF', type: 'etf' },
    ]);
    expect(calls[0]!.url).toContain('http://query.sse.com.cn/commonQuery.do');
    expect(calls[0]!.init?.headers?.Referer).toBe('http://www.sse.com.cn/');
  });
});

describe('交易时钟', () => {
  it('声明 A 股连续竞价（午休两段）', () => {
    expect(sseMarkets()[0]!.clock).toMatchObject({
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
    });
    expect(sseMarkets()[0]!.clock?.holidays).toContain('2026-10-01');
  });
});
