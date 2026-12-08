// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * venue:请求 URL、列序、时间口径、窗口裁剪,以及「不在覆盖内」的判定。
 *
 * K 线 fixture 直接用线上抓到的**原始行**(159915,列序
 * `date, open, close, low, high, change, pct, volume, amount`),这样列序写错时
 * 用例会真的红:把第 4 列当 high 的话,`high(3.229) < close(3.234)` 是不可能的价格。
 */

import { describe, expect, it } from 'vitest';
import type { FetchJson } from 'dsh-invest';
import {
  szseAccepts,
  szseCatalogFacet,
  szseHistoryFacet,
  szseMarkets,
} from '../src/host/facets.ts';
import { szseCodeOf } from '../src/host/symbol.ts';

/** 线上 159915 的两根真实日线(字符串与数字的混用也和线上一致)。 */
const KLINE: unknown = {
  code: '0',
  data: {
    code: '159915',
    name: '创业板ETF易方达',
    picupdata: [
      ['2025-12-30', '3.190', '3.229', '3.190', '3.234', '0.024', '0.75', 11809655, 3800219967.0],
      ['2025-12-31', '3.230', '3.186', '3.182', '3.239', '-0.043', '-1.33', 7178897, 2302045752.0],
    ],
  },
  message: '成功',
};

/** 三根跨周/跨月的日线(周聚合用)。 */
const THREE_DAYS: unknown = {
  code: '0',
  data: {
    code: '159915',
    picupdata: [
      ['2026-10-29', '3.10', '3.15', '3.05', '3.20', '0.05', '1.00', 100, 1000],
      ['2026-10-30', '3.15', '3.25', '3.12', '3.30', '0.10', '2.00', 200, 2000],
      ['2026-11-02', '3.26', '3.22', '3.20', '3.28', '-0.02', '-0.50', 50, 500],
    ],
  },
  message: '成功',
};

const WINDOW = {
  from: Date.UTC(2020, 0, 1),
  to: Date.UTC(2030, 0, 1),
  limit: 300,
};

type Timeframe = '1d' | '1w' | '1M';

/** 调一次 history 切面，返回 Bar[]. */
async function fetchBars(
  fetchJson: FetchJson,
  options: { symbol?: string; timeframe?: Timeframe; base?: string; from?: number; to?: number; limit?: number } = {},
) {
  const page = await szseHistoryFacet(options.base).fetch({
    series: {
      venue: 'szse',
      family: 'etf',
      symbol: options.symbol ?? '159915',
      timeframe: options.timeframe ?? '1d',
      adjust: 'none',
    },
    from: options.from ?? WINDOW.from,
    to: options.to ?? WINDOW.to,
    limit: options.limit ?? WINDOW.limit,
  }, { fetchJson });
  return page.bars;
}

/** 记录调用并回固定 body 的读取面。 */
function fakeFetch(body: unknown, status = 200): {
  calls: Array<{ url: string; headers?: Record<string, string> }>;
  fetchJson: (url: string, init?: { headers?: Record<string, string> }) => Promise<{ status: number; body: unknown }>;
} {
  const calls: Array<{ url: string; headers?: Record<string, string> }> = [];
  return {
    calls,
    fetchJson: async (url, init) => {
      calls.push({ url, headers: init?.headers });
      return { status, body };
    },
  };
}

describe('symbol', () => {
  it('裸 6 位与 sz 前缀都认,大小写不敏感', () => {
    expect(szseCodeOf('159915')).toBe('159915');
    expect(szseCodeOf(' 159915 ')).toBe('159915');
    expect(szseCodeOf('sz159915')).toBe('159915');
    expect(szseCodeOf('SZ159915')).toBe('159915');
    expect(szseCodeOf('158065')).toBe('158065');
  });

  it('只认深市 ETF 代码段:沪市股票/沪市 ETF/深市 LOF 都不收', () => {
    // 依据:深交所「ETF列表」770 条实测只落在 158/159 段。
    expect(szseCodeOf('600519')).toBeUndefined();
    expect(szseCodeOf('510050')).toBeUndefined();
    expect(szseCodeOf('sh510050')).toBeUndefined();
    expect(szseCodeOf('160105')).toBeUndefined();
    expect(szseCodeOf('15991')).toBeUndefined();
    expect(szseCodeOf('')).toBeUndefined();
  });
});

describe('venue', () => {
  it('accepts 用同一只筛子:非深市 ETF 在请求前就被拒', () => {
    expect(szseAccepts('159915')).toBe(true);
    expect(szseAccepts('sz158065')).toBe(true);
    expect(szseAccepts('600519')).toBe(false);
    expect(szseAccepts('510050')).toBe(false);
  });

  it('只声明 1d/1w/1M(上游没有分钟线)', () => {
    expect(szseHistoryFacet().caps.timeframes).toEqual(['1d', '1w', '1M']);
  });

  it('K 线 URL 带 cycleType=32 / marketId=1 / code,并带 Referer', async () => {
    const { calls, fetchJson } = fakeFetch(KLINE);
    await fetchBars(fetchJson, { base: 'http://kline.test' });
    const url = new URL(calls[0]!.url);
    expect(url.origin).toBe('http://kline.test');
    expect(url.pathname).toBe('/api/market/ssjjhq/getHistoryData');
    expect(url.searchParams.get('cycleType')).toBe('32');
    expect(url.searchParams.get('marketId')).toBe('1');
    // 带前缀的 ticker 也要折成裸 6 位再打上游。
    expect(url.searchParams.get('code')).toBe('159915');
    expect(calls[0]!.headers?.Referer).toBe('http://www.szse.cn/');
  });

  it('列序是 date, open, close, low, high(第 3 列收盘、第 4 列最低、第 5 列最高)', async () => {
    const { fetchJson } = fakeFetch(KLINE);
    const bars = await fetchBars(fetchJson);
    expect(bars).toHaveLength(2);
    // 若把第 4 列当 high,这里会得到 high=3.229 < close=3.234 —— 不可能的价格。
    expect(bars[0]).toMatchObject({ open: 3.19, close: 3.229, low: 3.19, high: 3.234, volume: 11809655 });
    expect(bars[0]!.amount).toBe(3800219967);
    expect(bars[1]).toMatchObject({ open: 3.23, close: 3.186, low: 3.182, high: 3.239, volume: 7178897 });
  });

  it('不存在的日期（2026-02-30）按坏行抛错，不滚到 3 月', async () => {
    const { fetchJson } = fakeFetch({
      code: '0',
      data: {
        code: '159915',
        name: '创业板ETF易方达',
        picupdata: [['2026-02-30', '3.190', '3.229', '3.190', '3.234', '0.024', '0.75', 1, 1]],
      },
    });
    await expect(fetchBars(fetchJson)).rejects.toThrow(/日期不存在/);
  });

  it('日线时间戳 = 该交易日 00:00 UTC', async () => {
    const { fetchJson } = fakeFetch(KLINE);
    const bars = await fetchBars(fetchJson);
    expect(bars[0]!.eventTime).toBe(Date.UTC(2025, 11, 30));
    expect(new Date(bars[0]!.eventTime).toISOString()).toBe('2025-12-30T00:00:00.000Z');
    expect(bars[0]!.eventTime).toBeLessThan(bars[1]!.eventTime);
  });

  it('按窗口裁剪:limit 取最后 N 根,from/to 过滤', async () => {
    const { fetchJson } = fakeFetch(KLINE);
    const last = await fetchBars(fetchJson, { limit: 1 });
    expect(last).toHaveLength(1);
    expect(last[0]!.eventTime).toBe(Date.UTC(2025, 11, 31));

    const onlyFirst = await fetchBars(fetchJson, {
      from: Date.UTC(2025, 11, 30),
      to: Date.UTC(2025, 11, 30),
      limit: 300,
    });
    expect(onlyFirst).toHaveLength(1);
    expect(onlyFirst[0]!.eventTime).toBe(Date.UTC(2025, 11, 30));
  });

  it('周/月由日线聚合(时间落在周期起点)', async () => {
    const { fetchJson } = fakeFetch(THREE_DAYS);
    const weekly = await fetchBars(fetchJson, { timeframe: '1w' });
    expect(weekly.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 9, 26), Date.UTC(2026, 10, 2)]);
    expect(weekly[0]).toMatchObject({ open: 3.10, close: 3.25, high: 3.30, low: 3.05, volume: 300 });

    const monthly = await fetchBars(fetchJson, { timeframe: '1M' });
    expect(monthly.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 9, 1), Date.UTC(2026, 10, 1)]);
    expect(monthly[0]).toMatchObject({ open: 3.10, close: 3.25, high: 3.30, low: 3.05, volume: 300 });
  });

  it('from 落在月中时仍保留本月月线（按桶重叠裁剪）', async () => {
    const { fetchJson } = fakeFetch(THREE_DAYS);
    const monthly = await fetchBars(fetchJson, {
      timeframe: '1M',
      from: Date.UTC(2026, 9, 20),
      to: Date.UTC(2026, 10, 30),
    });
    // 旧实现按 time >= from 过滤，会把起点 10-01 的十月月线丢掉。
    expect(monthly.map((bar) => bar.eventTime)).toEqual([Date.UTC(2026, 9, 1), Date.UTC(2026, 10, 1)]);
  });

  it('上游 code 非 0 折成可读错误(未知代码 / 沪市代码都是 200 + code:-1)', async () => {
    const failed = {
      code: '-1',
      data: { code: null, name: null, picupdata: null, picdowndata: null },
      message: '历史K线数据获取失败',
    };
    const { fetchJson } = fakeFetch(failed);
    await expect(fetchBars(fetchJson))
      .rejects.toThrow(/code=-1:历史K线数据获取失败/);
  });

  it('缺 picupdata 是上游形状错误,不是「这段没有 K 线」', async () => {
    const { fetchJson } = fakeFetch({ code: '0', data: { code: '159915', picupdata: null }, message: '成功' });
    await expect(fetchBars(fetchJson))
      .rejects.toThrow(/没有 picupdata/);
  });

  it('非深市 ETF 不打上游', async () => {
    const { calls, fetchJson } = fakeFetch(KLINE);
    await expect(fetchBars(fetchJson, { symbol: '600519' }))
      .rejects.toThrow(/不是深市 ETF 代码/);
    expect(calls).toHaveLength(0);
  });

  it('HTTP 429 折成 rate-limited(核心据此回 429 而不是 502)', async () => {
    const { fetchJson } = fakeFetch(null, 429);
    const error = await fetchBars(fetchJson).then(() => undefined, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(szseHistoryFacet().classifyError!(error)).toBe('rate-limited');
  });

  it('目录走 symbols 面,上报 type: etf', async () => {
    // 一页 2 行(<pagesize 10)→ 短页即停,只打一次上游。
    const catalog = [{
      metadata: { catalogid: '1945', tabkey: 'tab1', pagesize: 10, pageno: 1, pagecount: 1, recordcount: 2 },
      data: [
        {
          sys_key: `<a href='http://www.szse.cn/market/trend/index.html?code=159915'><u>159915</u></a>`,
          kzjcurl: `<a href='http://www.szse.cn/disclosure/fund/etf/index.html?stock=159915' title='点击简称查询公告'><u>创业板ETF易方达</u></a>`,
        },
        {
          sys_key: `<a href='http://www.szse.cn/market/trend/index.html?code=158065'><u>158065</u></a>`,
          kzjcurl: `<a href='http://www.szse.cn/disclosure/fund/etf/index.html?stock=158065' title='点击简称查询公告'><u>粮食ETF招商</u></a>`,
        },
      ],
    }];
    const { calls, fetchJson } = fakeFetch(catalog);
    const symbols = await szseCatalogFacet('http://catalog.test').list('etf', { fetchJson });
    expect(symbols).toEqual([
      { ticker: '159915', description: '创业板ETF易方达', type: 'etf' },
      { ticker: '158065', description: '粮食ETF招商', type: 'etf' },
    ]);
    expect(calls[0]!.url).toContain('http://catalog.test/api/report/ShowReport/data');
    expect(calls[0]!.url).toContain('CATALOGID=1945');
  });

  it('目录中途瞬时失败:返回已抓到的部分,并把中断页交给 warn(不静默少几只)', async () => {
    const warnings: string[] = [];
    // 第 1 页满页(10 行 / recordcount 50)才会去要第 2 页;第 2 页 502。
    const first = [{
      metadata: { catalogid: '1945', tabkey: 'tab1', pagesize: 10, pageno: 1, pagecount: 5, recordcount: 50 },
      data: Array.from({ length: 10 }, (_, index) => ({
        sys_key: `<a href='http://www.szse.cn/market/trend/index.html?code=1599${String(10 + index)}'><u>1599${String(10 + index)}</u></a>`,
        kzjcurl: `<a href='http://www.szse.cn/disclosure/fund/etf/index.html?stock=1599${String(10 + index)}'><u>ETF${index}</u></a>`,
      })),
    }];
    let calls = 0;
    const fetchJson = async (): Promise<{ status: number; body: unknown }> => {
      calls += 1;
      return calls === 1 ? { status: 200, body: first } : { status: 502, body: null };
    };
    const facet = szseCatalogFacet('http://catalog.test', {
      warn: (message) => { warnings.push(message); },
      retries: 0,
      sleep: async () => {},
    });
    const symbols = await facet.list('etf', { fetchJson });
    expect(symbols).toHaveLength(10);
    expect(calls).toBe(2);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('第 2 页');
    expect(warnings[0]).toContain('已收 10 只');
  });

  it('symbols 拿到的目录同样只收深市 ETF 段', async () => {
    const catalog = [{
      metadata: { catalogid: '1945', tabkey: 'tab1', pagesize: 10, pageno: 1, pagecount: 1, recordcount: 2 },
      data: [
        {
          sys_key: `<a href='http://www.szse.cn/market/trend/index.html?code=510050'><u>510050</u></a>`,
          kzjcurl: `<a href='http://www.szse.cn/disclosure/fund/etf/index.html?stock=510050'><u>上证50ETF</u></a>`,
        },
        {
          sys_key: `<a href='http://www.szse.cn/market/trend/index.html?code=159915'><u>159915</u></a>`,
          kzjcurl: `<a href='http://www.szse.cn/disclosure/fund/etf/index.html?stock=159915'><u>创业板ETF易方达</u></a>`,
        },
      ],
    }];
    const { fetchJson } = fakeFetch(catalog);
    const symbols = await szseCatalogFacet().list('etf', { fetchJson });
    expect(symbols.map((one) => one.ticker)).toEqual(['159915']);
  });
});

describe('交易时钟', () => {
  it('声明 A 股连续竞价（午休两段）', () => {
    expect(szseMarkets()[0]!.clock).toMatchObject({
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
    });
    expect(szseMarkets()[0]!.clock?.holidays).toContain('2026-10-01');
  });
});
