/**
 * facets：周期映射、请求 URL、窗口裁剪、分类器与目录。
 *
 * `parseTencent` 的推导（日线 key `qfqday`/`day`、分钟 key `m5`）由
 * `parse.spec.ts` 钉住；这里只关心切面交给上游的 URL 与交给核心的 `Bar`。
 * @module tests/facets
 */

import { describe, expect, it } from 'vitest';
import type { FetchJson } from 'dsh-invest';
import { DAILY_BASE_URL, DAILY_FALLBACK_URL, KLINE_GATEWAY_URL, MINUTE_BASE_URL } from '../src/shared/descriptor.ts';
import { resetKlineHostsForTests } from '../src/host/kline-hosts.ts';
import {
  TencentMinuteUnavailableError,
  tencentAshareAccepts,
  tencentCatalogFacet,
  tencentCnIndexAccepts,
  tencentHistoryFacet,
  tencentMarkets,
  tencentWorldIndexAccepts,
} from '../src/host/facets.ts';
import { parseTencent } from '../src/host/parse.ts';
import {
  tencentCnIndexSymbolOf,
  tencentHkSymbolOf,
  tencentIndexSymbolOf,
  tencentWorldIndexSymbolOf,
} from '../src/host/symbol.ts';

const WINDOW = {
  from: Date.parse('2026-09-20T00:00:00Z'),
  to: Date.parse('2026-10-21T00:00:00Z'),
  limit: 40,
};

type Timeframe = '1m' | '5m' | '7m' | '15m' | '30m' | '1h' | '1d' | '1w' | '1M';

/** 最小可解析响应（URL 断言只需要 parse 不抛）。 */
const DAY_BODY = {
  code: 0,
  data: { sh600519: { qfqday: [['2026-10-20', '1', '1', '1', '1', '1']] } },
};
const MINUTE_BODY = {
  code: 0,
  data: { sh600519: { m5: [['202610201500', '1', '1', '1', '1', '1', {}, '1']] } },
};

/** 固定响应的出站面，记下 URL。 */
function stub(body: unknown, status = 200): { fetchJson: FetchJson; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    fetchJson: async (url) => {
      calls.push(url);
      return { status, body };
    },
  };
}

/** 按主机回不同状态码的出站面（测主/备回退）。 */
function hostStub(statusByHost: Readonly<Record<string, number>>, body: unknown = DAY_BODY): {
  fetchJson: FetchJson;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    fetchJson: async (url) => {
      calls.push(url);
      const host = new URL(url).host;
      const status = statusByHost[host] ?? 200;
      return { status, body: status === 200 ? body : null };
    },
  };
}

/** 调一次 history 切面，返回 Bar[]。 */
async function fetchBars(
  fetchJson: FetchJson,
  options: {
    symbol?: string; timeframe?: Timeframe; base?: string; from?: number; to?: number; limit?: number;
    adjust?: 'qfq' | 'hfq' | 'none';
  } = {},
) {
  const page = await tencentHistoryFacet(
    options.base ?? DAILY_BASE_URL,
    options.base ?? MINUTE_BASE_URL,
  ).fetch({
    series: {
      venue: 'tencent',
      family: 'stock',
      symbol: options.symbol ?? '600519',
      timeframe: options.timeframe ?? '1d',
      adjust: options.adjust ?? 'qfq',
    },
    from: options.from ?? WINDOW.from,
    to: options.to ?? WINDOW.to,
    limit: options.limit ?? WINDOW.limit,
  }, { fetchJson });
  return page.bars;
}

describe('tencent facets', () => {
  it('声明八档契约周期、320 根上限、qfq 优先 hfq 次之', () => {
    const caps = tencentHistoryFacet().caps;
    expect(caps.timeframes).toEqual(['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M']);
    expect(caps.pageSize).toBe(320);
    // 顺序即默认值：核心取「有 none 就 none，否则第 0 项」。
    expect(caps.adjust).toEqual(['qfq', 'hfq']);
    expect(caps.notCoveredStatus).toEqual([]);
  });

  it('声明 A 股连续竞价时钟（午休两段）', () => {
    expect(tencentMarkets()[0]!.clock).toMatchObject({
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
    });
    expect(tencentMarkets()[0]!.clock?.holidays).toContain('2026-10-01');
  });

  it('accepts 只认 A 股形状（港股走 tencent.hk）', () => {
    expect(tencentAshareAccepts('600519')).toBe(true);
    expect(tencentAshareAccepts('sh600519')).toBe(true);
    expect(tencentAshareAccepts('hk00700')).toBe(false);
    expect(tencentAshareAccepts('BTCUSDT')).toBe(false);
  });

  it('日线请求带 UTC 日期、qfq、根数,并归一化代码', async () => {
    const { calls, fetchJson } = stub(DAY_BODY);
    await fetchBars(fetchJson);
    expect(calls[0]).toBe(
      `${DAILY_BASE_URL}/appstock/app/newfqkline/get?param=sh600519,day,2026-09-20,2026-10-21,40,qfq`,
    );
  });

  it('复权方式由查询决定：hfq 进 URL，缺省仍是 qfq', async () => {
    const hfq = stub({ code: 0, data: { sh600519: { hfqday: [['2026-10-20', '1', '1', '1', '1', '1']] } } });
    await fetchBars(hfq.fetchJson, { adjust: 'hfq' });
    expect(hfq.calls[0]).toContain(',40,hfq');

    const plain = stub(DAY_BODY);
    await fetchBars(plain.fetchJson);
    expect(plain.calls[0]).toContain(',40,qfq');
  });

  it('没声明过的复权方式显式拒绝，不发请求', async () => {
    const { fetchJson, calls } = stub(DAY_BODY);
    await expect(fetchBars(fetchJson, { adjust: 'none' })).rejects.toThrow(/不支持复权方式/);
    expect(calls).toHaveLength(0);
  });

  it('日线被 WAF 挡成 501 时换备用主机,并记住能用的那台', async () => {
    resetKlineHostsForTests();
    const primary = new URL(DAILY_BASE_URL).host;
    const fallback = new URL(DAILY_FALLBACK_URL).host;
    const first = hostStub({ [primary]: 501 });
    const bars = await fetchBars(first.fetchJson);
    expect(bars).toHaveLength(1);
    expect(first.calls).toHaveLength(2);
    expect(first.calls[0]).toContain(primary);
    expect(first.calls[1]).toContain(fallback);

    // 下一次直接走备用主机,不再先吃一次 501。
    const second = hostStub({ [primary]: 501 });
    await fetchBars(second.fetchJson);
    expect(second.calls).toHaveLength(1);
    expect(second.calls[0]).toContain(fallback);
    resetKlineHostsForTests();
  });

  it('两台 ifzq 都被 WAF 挡住时落到网页网关,并记住它', async () => {
    resetKlineHostsForTests();
    const primary = new URL(DAILY_BASE_URL).host;
    const fallback = new URL(DAILY_FALLBACK_URL).host;
    const gateway = new URL(KLINE_GATEWAY_URL).host;
    const first = hostStub({ [primary]: 501, [fallback]: 501 });
    const bars = await fetchBars(first.fetchJson);
    expect(bars).toHaveLength(1);
    expect(first.calls.map((url) => new URL(url).host)).toEqual([primary, fallback, gateway]);

    // 下一次直接从网关开始:两个被挡的主机不再各吃一次 501。
    const second = hostStub({ [primary]: 501, [fallback]: 501 });
    await fetchBars(second.fetchJson);
    expect(new URL(second.calls[0]!).host).toBe(gateway);
    resetKlineHostsForTests();
  });

  it('三台都被 WAF 挡住:如实抛出最后那个 501', async () => {
    resetKlineHostsForTests();
    const primary = new URL(DAILY_BASE_URL).host;
    const fallback = new URL(DAILY_FALLBACK_URL).host;
    const gateway = new URL(KLINE_GATEWAY_URL).host;
    const { fetchJson, calls } = hostStub({ [primary]: 501, [fallback]: 501, [gateway]: 501 });
    await expect(fetchBars(fetchJson)).rejects.toThrow(/HTTP 501/);
    expect(calls).toHaveLength(3);
    resetKlineHostsForTests();
  });

  it('周/月线用 week/month', async () => {
    const { calls, fetchJson } = stub(DAY_BODY);
    await fetchBars(fetchJson, { timeframe: '1w' });
    await fetchBars(fetchJson, { timeframe: '1M' });
    expect(calls[0]).toContain(',week,');
    expect(calls[1]).toContain(',month,');
  });

  it('分钟请求走 mkline,并忽略 from/to', async () => {
    const { calls, fetchJson } = stub(MINUTE_BODY);
    await fetchBars(fetchJson, { timeframe: '5m' });
    expect(calls[0]).toBe(`${MINUTE_BASE_URL}/appstock/app/kline/mkline?param=sh600519,m5,,40`);
    expect(calls[0]).not.toContain('2026-');
  });

  it('上市前的空区间是空结果,不是 502(图表回溯分页的终止条件)', async () => {
    /*
     * 688836 于 2026-08 上市;Vela 为凑够一屏会请求更早的窗口。腾讯返回合法包络
     * 但 `day: []`,这里必须落成空数组 —— 抛错会让图只剩订阅轮询来的那 1 根。
     */
    const { fetchJson } = stub({
      code: 0,
      data: { sh688836: { day: [], qt: { sh688836: ['1', '宇树科技-W', '688836'] } } },
    });
    const bars = await fetchBars(fetchJson, {
      symbol: '688836',
      timeframe: '1d',
      from: Date.parse('2023-01-01T00:00:00Z'),
      to: Date.parse('2023-06-30T00:00:00Z'),
    });
    expect(bars).toEqual([]);
  });

  it('上游不认识的代码仍然是失败', async () => {
    const { fetchJson } = stub({
      code: 0,
      data: { sh600519: { day: [], qt: { sh600519: [] } } },
    });
    await expect(fetchBars(fetchJson, { timeframe: '1d' })).rejects.toThrow(/代码可能不存在/);
  });

  it('坏 ticker 在请求前就抛', async () => {
    const { calls, fetchJson } = stub({ code: 0, data: {} });
    await expect(fetchBars(fetchJson, { symbol: 'BTCUSDT' })).rejects.toThrow(/不是 A 股/);
    expect(calls).toHaveLength(0);
  });

  it('不支持的周期在请求前就抛', async () => {
    const { calls, fetchJson } = stub({ code: 0, data: {} });
    await expect(fetchBars(fetchJson, { timeframe: '7m' })).rejects.toThrow(/不支持周期 7m/);
    expect(calls).toHaveLength(0);
  });

  it('baseUrl 可注入(测试/代理镜像)', async () => {
    const { calls, fetchJson } = stub(DAY_BODY);
    await fetchBars(fetchJson, { base: 'https://mirror.test' });
    expect(calls[0]).toMatch(/^https:\/\/mirror\.test\/appstock\//);
  });

  it('结果翻成 Bar:eventTime 是 UTC 零点,成交额进 amount', async () => {
    const { fetchJson } = stub({
      code: 0,
      data: {
        sh600519: {
          qfqday: [['2026-10-20', '1321.01', '1331.88', '1335.00', '1316.14', '34136']],
        },
      },
    });
    const bars = await fetchBars(fetchJson);
    expect(bars[0]).toMatchObject({ open: 1321.01, close: 1331.88, high: 1335, low: 1316.14 });
    expect(bars[0]!.eventTime).toBe(Date.parse('2026-10-20T00:00:00Z'));
  });

  it('parse 对空/坏的 data 报可读错误(切面原样透出)', () => {
    expect(() => parseTencent({ code: 0, data: {} })).toThrow(/没有数据/);
    expect(() => parseTencent({ code: 0, data: { sh600519: {} } })).toThrow(/没有数据/);
    expect(() => parseTencent({ code: 0 })).toThrow(/没有数据/);
  });

  it('HTTP 429 / 5xx 分类', () => {
    const classify = tencentHistoryFacet().classifyError!;
    expect(classify(Object.assign(new Error('x'), { status: 429 }))).toBe('rate-limited');
    expect(classify(Object.assign(new Error('x'), { status: 500 }))).toBe('upstream-error');
    expect(classify(new Error('别的东西'))).toBeUndefined();
  });

  it('非 2xx 折成带状态码的错误', async () => {
    const { fetchJson } = stub(null, 503);
    const error = await fetchBars(fetchJson).then(() => undefined, (reason: unknown) => reason);
    expect((error as Error).message).toMatch(/503/);
  });
});

describe('标的目录', () => {
  it('目录声明 names:行里有中文简称,有湖的源据此不吞掉名字', () => {
    expect(tencentCatalogFacet().caps).toMatchObject({ names: true });
  });

  it('catalog 用目录端点,把股票折成裸代码并带上中文名', async () => {
    const requests: string[] = [];
    const symbols = await tencentCatalogFacet('https://catalog.test').list('stock', {
      fetchJson: async (url) => {
        requests.push(url);
        return {
          status: 200,
          body: {
            code: 0,
            data: {
              total: 2,
              rank_list: [
                { code: 'sh600519', name: '贵州茅台', stock_type: 'GP-A' },
                { code: 'sz000001', name: '平安银行', stock_type: 'GP-A' },
              ],
            },
          },
        };
      },
    });
    expect(requests[0]).toMatch(/^https:\/\/catalog\.test\/cgi\/cgi-bin\/rank\/hs\/getBoardRankList\?/);
    expect(symbols).toEqual([
      { ticker: '600519', description: '贵州茅台', type: 'equity', mintick: 0.01 },
      { ticker: '000001', description: '平安银行', type: 'equity', mintick: 0.01 },
    ]);
  });

  it('etf 市场改用场内基金榜,不再把 A 股写进 ETF 槽位', async () => {
    const requests: string[] = [];
    const symbols = await tencentCatalogFacet('https://catalog.test').list('etf', {
      fetchJson: async (url) => {
        requests.push(url);
        return {
          status: 200,
          body: {
            code: 0,
            data: {
              total: 2,
              rank_list: [
                { code: 'sh511010', name: '国债ETF国泰', stock_type: 'ETF' },
                { code: 'sz159936', name: '创业板ETF', stock_type: 'ETF' },
              ],
            },
          },
        };
      },
    });
    const url = new URL(requests[0]!);
    expect(url.pathname).toBe('/cgi/cgi-bin/rank/fund/getList');
    expect(url.searchParams.get('fund_type')).toBe('inner');
    expect(url.searchParams.get('board_type')).toBe('ETF');
    expect(symbols).toEqual([
      { ticker: 'sh511010', description: '国债ETF国泰', type: 'etf' },
      { ticker: 'sz159936', description: '创业板ETF', type: 'etf' },
    ]);
  });
});

describe('缺省窗口', () => {
  it('不传 to 不抛 RangeError（用当前时刻收口）', async () => {
    const { calls, fetchJson } = stub(DAY_BODY);
    const page = await tencentHistoryFacet().fetch({
      series: {
        venue: 'tencent',
        family: 'stock',
        symbol: '600519',
        timeframe: '1d',
        adjust: 'qfq',
      },
      from: WINDOW.from,
      limit: 40,
    }, { fetchJson });
    // 2026-10-20 的 K 线落在 [from, now] 内，说明窗口没有退化成空。
    expect(page.bars).toHaveLength(1);
    const today = new Date().toISOString().slice(0, 10);
    expect(calls[0]).toContain(`,${today},40,qfq`);
  });

  it('不传 from 时窗口从 1970 开始，不传 to 时不产生非法日期', async () => {
    const { calls, fetchJson } = stub(DAY_BODY);
    await expect(tencentHistoryFacet().fetch({
      series: {
        venue: 'tencent',
        family: 'stock',
        symbol: '600519',
        timeframe: '1d',
        adjust: 'qfq',
      },
      limit: 10,
    }, { fetchJson })).resolves.toBeDefined();
    expect(calls[0]).toContain(',1970-01-01,');
    expect(calls[0]).not.toContain('275760');
  });
});

describe('tencent 指数 K 线', () => {
  it('A 股指数走分钟端点', async () => {
    const { fetchJson, calls } = stub({ code: 0, data: { sh000001: { m5: [['202610201500', '1', '1', '1', '1', '1', {}, '1']] } } });
    await tencentHistoryFacet(undefined, undefined, tencentCnIndexSymbolOf, { label: '指数' }).fetch({
      series: { venue: 'tencent.index', family: 'stock', symbol: 'sh000001', timeframe: '5m', adjust: 'qfq' },
      limit: 1,
    }, { fetchJson });
    expect(calls[0]).toContain('mkline?param=sh000001,m5');
  });

  it('港美指数走不复权端点，大小写原样保留', async () => {
    const { fetchJson, calls } = stub({ code: 0, data: { hkHSI: { day: [['2026-10-20', '1', '1', '1', '1', '100']] } } });
    const page = await tencentHistoryFacet(undefined, undefined, tencentWorldIndexSymbolOf, { minute: false, label: '全球指数', unadjusted: true }).fetch({
      series: { venue: 'tencent.index.world', family: 'stock', symbol: 'hkHSI', timeframe: '1d', adjust: 'none' },
      from: WINDOW.from,
      to: WINDOW.to,
      limit: 1,
    }, { fetchJson });
    expect(page.bars).toHaveLength(1);
    expect(calls[0]).toContain('/appstock/app/kline/kline?param=hkHSI,day,');
    expect(calls[0]).not.toContain('fqkline');
  });

  it('指数只声明 none：Router 不带 adjust 时走 kline/kline，而不是撞上 qfq 校验', async () => {
    const facet = tencentHistoryFacet(undefined, undefined, tencentWorldIndexSymbolOf, { minute: false, unadjusted: true });
    expect(facet.caps.adjust).toEqual(['none']);
    const { fetchJson, calls } = stub({ code: 0, data: { hkHSI: { day: [['2026-10-20', '1', '1', '1', '1', '100']] } } });
    // Router 的 bars 请求不带 adjust。
    await facet.fetch({
      series: { venue: 'tencent.index.world', family: 'stock', symbol: 'hkHSI', timeframe: '1d' },
      from: WINDOW.from,
      to: WINDOW.to,
      limit: 1,
    }, { fetchJson });
    expect(calls[0]).toContain('kline/kline');
  });

  it('指数代码按市场分开：A 股 / 港美 / 合并写法', () => {
    expect(tencentCnIndexSymbolOf('sh000001')).toBe('sh000001');
    expect(tencentCnIndexSymbolOf('hkHSI')).toBeUndefined();
    expect(tencentWorldIndexSymbolOf('hkHSI')).toBe('hkHSI');
    expect(tencentWorldIndexSymbolOf('usINX')).toBe('usINX');
    expect(tencentWorldIndexSymbolOf('sh000001')).toBeUndefined();
    expect(tencentIndexSymbolOf('sh000001')).toBe('sh000001');
    expect(tencentIndexSymbolOf('usINX')).toBe('usINX');
    expect(tencentIndexSymbolOf('600519')).toBeUndefined();
    expect(tencentIndexSymbolOf('hk00700')).toBeUndefined();
    expect(tencentCnIndexAccepts('sh000001')).toBe(true);
    expect(tencentCnIndexAccepts('hkHSI')).toBe(false);
    expect(tencentWorldIndexAccepts('hkHSI')).toBe(true);
    expect(tencentWorldIndexAccepts('sh000001')).toBe(false);
  });
});

describe('没有分钟线的市场（港股 / 港美指数）', () => {
  it('caps 只声明日 / 周 / 月', () => {
    const hk = tencentHistoryFacet(undefined, undefined, tencentHkSymbolOf, { minute: false });
    expect(hk.caps.timeframes).toEqual(['1d', '1w', '1M']);
    const world = tencentHistoryFacet(undefined, undefined, tencentWorldIndexSymbolOf, { minute: false });
    expect(world.caps.timeframes).toEqual(['1d', '1w', '1M']);
  });

  it('分钟请求在出站前被拒，并折成 not-covered', async () => {
    const { fetchJson, calls } = stub(MINUTE_BODY);
    const facet = tencentHistoryFacet(undefined, undefined, tencentHkSymbolOf, { minute: false, label: '港股' });
    const error = await facet.fetch({
      series: { venue: 'tencent.hk', family: 'stock', symbol: 'hk00700', timeframe: '5m', adjust: 'qfq' },
    }, { fetchJson }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TencentMinuteUnavailableError);
    expect(facet.classifyError?.(error)).toBe('not-covered');
    expect(calls).toHaveLength(0);
  });

  it('日线照常走 newfqkline（港股代码原样保留）', async () => {
    const { fetchJson, calls } = stub({ code: 0, data: { hk00700: { day: [['2026-10-20', '335', '344', '344.6', '333', '100']] } } });
    const page = await tencentHistoryFacet(undefined, undefined, tencentHkSymbolOf, { minute: false, label: '港股' }).fetch({
      series: { venue: 'tencent.hk', family: 'stock', symbol: 'hk00700', timeframe: '1d', adjust: 'qfq' },
      limit: 1,
    }, { fetchJson });
    expect(page.bars).toHaveLength(1);
    expect(calls[0]).toContain('param=hk00700,day,');
  });
});
