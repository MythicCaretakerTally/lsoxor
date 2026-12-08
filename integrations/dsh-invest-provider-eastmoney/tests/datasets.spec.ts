// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 东财发现页与行情侧栏 dataset 的载荷契约。
 *
 * 这一层不碰网络：`EgressPort.fetchJson` 是替身，上游 JSON 是 fixture。最贵的错误是
 * **把「上游没有」当成故障**（空表要能画「今天没有」）、**把 429 当成普通失败**
 * （会污染卡片错误态且丢掉限速语义），以及**卡片需要的字段没进载荷**（Task 20 的
 * 卡片只能渲染半边）。接线（`apply`）的用例在 `tests/index.spec.ts`。
 *
 * @module tests/datasets
 */

import { describe, expect, it, vi } from 'vitest';
import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  distributionOf,
  eastmoneyCardRegistrations,
  eastmoneyDatasetProviders,
} from '../src/host/datasets.ts';
import {
  BOARD_MEMBERS_DATASET,
  ETF_HOLDINGS_DATASET,
  ETF_QUOTES_DATASET,
  STOCK_FUND_FLOW_DATASET,
  STOCK_OWNERSHIP_DATASET,
  STOCK_RESEARCH_DATASET,
  STOCK_SECTORS_DATASET,
  ST_RISK_DATASET,
  LOCKUP_DATASET,
  LHB_DATASET,
  LIMIT_POOLS_DATASET,
  BOARD_FLOW_DATASET,
  INDUSTRY_RESEARCH_DATASET,
  CONVERTIBLE_BONDS_DATASET,
  CONVERTIBLE_QUOTES_DATASET,
  WORLD_INDICES_DATASET,
  TURNOVER_DATASET,
  LPR_DATASET,
  EARNINGS_FORECAST_DATASET,
  INSTITUTION_SURVEY_DATASET,
  HOLDER_TRADES_DATASET,
  BUYBACK_DATASET,
  CHIP_DISTRIBUTION_DATASET,
  PLEDGE_DATASET,
  MONITOR_DATASET,
  ANOMALY_DATASET,
  IPO_DATASET,
  HOT_RANK_DATASET,
  BREADTH_DATASET,
  DISTRIBUTION_DATASET,
  SIZE_STYLE_DATASET,
  CALENDAR_DATASET,
  CAPITAL_FLOW_DATASET,
  MARGIN_TRADING_DATASET,
  DATA_CENTER_CARD,
  DATA_CENTER_PAGE_ID,
  FLASH_DATASET,
  HEADLINES_DATASET,
  HOT_SECTORS_DATASET,
  HOT_STOCKS_DATASET,
  HOTSPOTS_DATASET,
  INDEX_CONSTITUENTS_DATASET,
  HK_MOVERS_DATASET,
  INDEX_QUOTES_DATASET,
  LIMIT_UP_DATASET,
  MA_DATASET,
  MOVERS_DATASET,
  TRENDS_DATASET,
  US_MOVERS_DATASET,
} from '../src/shared/datasets.ts';
import { SYMBOL_TRENDS_DATASET } from '../src/shared/trends.ts';

/** `push2 clist` 的涨幅榜响应（字段名是上游的压缩名）。 */
const HOT_STOCKS_FIXTURE = {
  rc: 0,
  rt: 6,
  svr: 181669953,
  data: {
    total: 2,
    diff: [
      { f2: 1500, f3: 1.2, f6: 1e9, f12: '600519', f14: '贵州茅台' },
      { f2: 12.34, f3: -0.5, f6: 2.5e8, f12: '000001', f14: '平安银行' },
    ],
  },
} as const;

/** `push2 clist` 的行业板块响应；第二行刻意没有领涨股与主力净流入。 */
const HOT_SECTORS_FIXTURE = {
  rc: 0,
  data: {
    total: 2,
    diff: [
      { f3: 2.4, f12: 'BK0475', f14: '银行', f62: 1.2e9, f128: '招商银行' },
      { f3: -0.8, f12: 'BK0473', f14: '证券' },
    ],
  },
} as const;

/** `push2 clist` 的主力资金榜响应；`f62` 是主力净额（元），`f184` 是主力净占比（%）。 */
const CAPITAL_FLOW_FIXTURE = {
  rc: 0,
  data: {
    total: 2,
    diff: [
      { f2: 210, f3: 1.2, f12: '300750', f14: '宁德时代', f62: 5e8, f184: 12.34 },
      { f2: 250, f3: -1.6, f12: '002594', f14: '比亚迪', f62: -3e8, f184: -8.76 },
    ],
  },
} as const;

/** `push2ex getTopicZTPool` 的涨停池响应；`p` 是「元×1000」，`fbt` 是「时分的整数」。 */
const LIMIT_UP_FIXTURE = {
  rc: 0,
  data: {
    tc: 42,
    qdate: 20261117,
    pool: [
      { c: '600519', n: '贵州茅台', p: 1500000, zdp: 10, lbc: 3, zttj: { days: 5, ct: 3 }, fbt: 92500, lbt: 145959, hybk: '酿酒行业' },
      { c: '000001', n: '平安银行', p: 12340, zdp: 10.02 },
    ],
  },
} as const;

/** 一个记下 URL 与请求头的出站替身。 */
function fakePort(
  handler: (url: string) => { status?: number; body?: unknown; error?: Error } = () => ({}),
): {
  port: EgressPort;
  urls: string[];
  headers: Array<Readonly<Record<string, string>> | undefined>;
} {
  const urls: string[] = [];
  const headers: Array<Readonly<Record<string, string>> | undefined> = [];
  return {
    urls,
    headers,
    port: {
      async fetchJson(url: string, init?: { readonly headers?: Readonly<Record<string, string>> }) {
        urls.push(url);
        headers.push(init?.headers);
        const { status = 200, body, error } = handler(url);
        if (error !== undefined) throw error;
        return { status, body };
      },
    },
  };
}

/** 读一个 provider。 */
function read(
  provider: DatasetProvider,
  params: Record<string, unknown>,
  port: EgressPort,
): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return provider.read(ctx);
}

/** 按 id 取 provider。 */
function providerOf(
  id: string,
  options?: { now?: () => number; calendarHosts?: readonly string[]; maHosts?: readonly string[] },
): DatasetProvider {
  const found = eastmoneyDatasetProviders(options).find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 dataset ${id}`);
  return found;
}

describe('dataset 声明', () => {
  it('四十六个 read-only provider；首页榜单 5s，排行/资讯/并购按参考插件的节奏', () => {
    const all = eastmoneyDatasetProviders();
    expect(all.map((one) => one.id)).toEqual([
      HOT_STOCKS_DATASET, HOT_SECTORS_DATASET, LIMIT_UP_DATASET,
      BREADTH_DATASET, DISTRIBUTION_DATASET, SIZE_STYLE_DATASET,
      INDEX_QUOTES_DATASET, MOVERS_DATASET, HOTSPOTS_DATASET, CAPITAL_FLOW_DATASET,
      MARGIN_TRADING_DATASET, CALENDAR_DATASET, MA_DATASET, HEADLINES_DATASET, FLASH_DATASET, TRENDS_DATASET,
      SYMBOL_TRENDS_DATASET,
      INDEX_CONSTITUENTS_DATASET, BOARD_MEMBERS_DATASET,
      STOCK_SECTORS_DATASET, STOCK_FUND_FLOW_DATASET, STOCK_RESEARCH_DATASET,
      STOCK_OWNERSHIP_DATASET, ETF_HOLDINGS_DATASET,
      ETF_QUOTES_DATASET, CONVERTIBLE_QUOTES_DATASET,
      WORLD_INDICES_DATASET, TURNOVER_DATASET,
      HK_MOVERS_DATASET, US_MOVERS_DATASET,
      ST_RISK_DATASET, LOCKUP_DATASET, LHB_DATASET,
      MONITOR_DATASET, ANOMALY_DATASET, IPO_DATASET, HOT_RANK_DATASET, LIMIT_POOLS_DATASET,
      BOARD_FLOW_DATASET, INDUSTRY_RESEARCH_DATASET, CONVERTIBLE_BONDS_DATASET, LPR_DATASET,
      EARNINGS_FORECAST_DATASET, INSTITUTION_SURVEY_DATASET, HOLDER_TRADES_DATASET, BUYBACK_DATASET,
      CHIP_DISTRIBUTION_DATASET, PLEDGE_DATASET,
    ]);
    const interval = new Map(all.map((one) => [one.id, one.minIntervalMs]));
    const ttl = new Map(all.map((one) => [one.id, one.cacheTtlMs]));
    expect(interval.get(HOT_STOCKS_DATASET)).toBe(10_000);
    expect(interval.get(BREADTH_DATASET)).toBe(30_000);
    expect(interval.get(MOVERS_DATASET)).toBe(30_000);
    expect(interval.get(CAPITAL_FLOW_DATASET)).toBe(10_000);
    expect(interval.get(MARGIN_TRADING_DATASET)).toBe(6 * 60 * 60 * 1000);
    expect(ttl.get(MARGIN_TRADING_DATASET)).toBe(6 * 60 * 60 * 1000);
    expect(interval.get(CALENDAR_DATASET)).toBe(60_000);
    expect(ttl.get(CALENDAR_DATASET)).toBe(60_000);
    expect(interval.get(MA_DATASET)).toBe(60_000);
    expect(ttl.get(MA_DATASET)).toBe(60_000);
    expect(interval.get(HOTSPOTS_DATASET)).toBe(60_000);
    expect(interval.get(HEADLINES_DATASET)).toBe(60_000);
    expect(interval.get(FLASH_DATASET)).toBe(60_000);
    expect(interval.get(TRENDS_DATASET)).toBe(30_000);
    expect(interval.get(SYMBOL_TRENDS_DATASET)).toBe(30_000);
    expect(ttl.get(SYMBOL_TRENDS_DATASET)).toBe(30_000);
    expect(interval.get(INDEX_CONSTITUENTS_DATASET)).toBe(60_000);
    expect(ttl.get(INDEX_CONSTITUENTS_DATASET)).toBe(600_000);
    expect(interval.get(BOARD_MEMBERS_DATASET)).toBe(60_000);
    expect(ttl.get(BOARD_MEMBERS_DATASET)).toBe(600_000);
    for (const id of [ETF_QUOTES_DATASET, CONVERTIBLE_QUOTES_DATASET]) {
      expect(interval.get(id)).toBe(20_000);
      expect(ttl.get(id)).toBe(20_000);
    }
    expect(interval.get(WORLD_INDICES_DATASET)).toBe(10_000);
    expect(ttl.get(WORLD_INDICES_DATASET)).toBe(10_000);
    expect(interval.get(TURNOVER_DATASET)).toBe(60_000);
    expect(ttl.get(TURNOVER_DATASET)).toBe(60_000);
    expect(all.find((one) => one.id === ETF_QUOTES_DATASET)?.maxBytes).toBe(256 * 1024);
    for (const provider of all) {
      expect(provider.subscribe).toBeUndefined();
      expect(provider.control).toBeUndefined();
      expect(provider.title.zh.length).toBeGreaterThan(0);
      expect(provider.title.en.length).toBeGreaterThan(0);
    }
  });
});

describe('eastmoney:hot-stocks', () => {
  it('把涨幅榜 fixture 解析成稳定载荷', async () => {
    const { port, urls } = fakePort(() => ({ body: HOT_STOCKS_FIXTURE }));
    const payload = await read(providerOf(HOT_STOCKS_DATASET), { limit: 2 }, port);
    expect(payload).toEqual({
      rows: [
        { ticker: '600519', target: { venue: 'eastmoney.sh.stock', ticker: '600519' }, name: '贵州茅台', price: 1500, changePct: 1.2, turnover: 1e9 },
        { ticker: '000001', target: { venue: 'eastmoney.sz.stock', ticker: '000001' }, name: '平安银行', price: 12.34, changePct: -0.5, turnover: 2.5e8 },
      ],
    });
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe('/api/qt/clist/get');
    expect(url.searchParams.get('pz')).toBe('2');
    expect(url.searchParams.get('fid')).toBe('f3');
    expect(url.searchParams.get('fields')).toContain('f2');
    expect(url.searchParams.get('fields')).toContain('f14');
  });

  it('缺代码/名称/价格/涨跌幅/成交额的行丢掉，其余保持上游顺序', async () => {
    const body = {
      rc: 0,
      data: {
        diff: [
          { f2: 1, f3: 1, f6: 1, f12: '600519', f14: '贵州茅台' },
          { f2: 1, f3: 1, f6: 1, f12: '--', f14: '坏代码' },
          { f2: 1, f3: 1, f6: 1, f12: '000001', f14: '' },
          { f2: null, f3: 1, f6: 1, f12: '300750', f14: '没有价格' },
          { f2: 2, f3: 2, f6: 2, f12: '002594', f14: '比亚迪' },
        ],
      },
    };
    const { port } = fakePort(() => ({ body }));
    const payload = await read(providerOf(HOT_STOCKS_DATASET), {}, port) as { rows: Array<{ ticker: string }> };
    expect(payload.rows.map((one) => one.ticker)).toEqual(['600519', '002594']);
  });

  it('limit 被夹到 1–100，缺省 20', async () => {
    const { port, urls } = fakePort(() => ({ body: { rc: 0, data: { diff: [] } } }));
    await read(providerOf(HOT_STOCKS_DATASET), { limit: 0 }, port);
    await read(providerOf(HOT_STOCKS_DATASET), { limit: 500 }, port);
    await read(providerOf(HOT_STOCKS_DATASET), { limit: 'x' }, port);
    const sizes = urls.map((one) => new URL(one).searchParams.get('pz'));
    expect(sizes).toEqual(['1', '100', '20']);
  });
});

describe('eastmoney:hot-sectors', () => {
  it('把行业板块 fixture 解析成稳定载荷（leader / inflow 可缺）', async () => {
    const { port, urls } = fakePort(() => ({ body: HOT_SECTORS_FIXTURE }));
    const payload = await read(providerOf(HOT_SECTORS_DATASET), { limit: 2 }, port);
    expect(payload).toEqual({
      rows: [
        { code: 'BK0475', target: { venue: 'eastmoney.board', ticker: 'BK0475' }, name: '银行', changePct: 2.4, inflow: 1.2e9, leader: '招商银行' },
        { code: 'BK0473', target: { venue: 'eastmoney.board', ticker: 'BK0473' }, name: '证券', changePct: -0.8 },
      ],
    });
    expect(urls[0]).toContain('fs=m:90+t:2');
    expect(urls[0]).toContain('f62');
    expect(new URL(urls[0]!).searchParams.get('pz')).toBe('2');
  });
});

describe('eastmoney:limit-up', () => {
  it('把涨停池 fixture 解析成稳定载荷：价格除 1000、时间补零、原因/行业、streak 可缺', async () => {
    const { port, urls } = fakePort(() => ({ body: LIMIT_UP_FIXTURE }));
    const payload = await read(providerOf(LIMIT_UP_DATASET), { limit: 2, date: '2026-11-17' }, port);
    expect(payload).toEqual({
      count: 42,
      rows: [
        {
          ticker: '600519',
          target: { venue: 'eastmoney.sh.stock', ticker: '600519' },
          name: '贵州茅台',
          price: 1500,
          changePct: 10,
          streak: 3,
          time: '09:25:00',
          reason: '酿酒行业',
          industry: '酿酒行业',
        },
        { ticker: '000001', target: { venue: 'eastmoney.sz.stock', ticker: '000001' }, name: '平安银行', price: 12.34, changePct: 10.02 },
      ],
    });
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe('/getTopicZTPool');
    expect(url.searchParams.get('pagesize')).toBe('2');
    expect(url.searchParams.get('date')).toBe('20261117');
  });

  it('只有 zttj 时 streak 退到它的 ct', async () => {
    const body = {
      rc: 0,
      data: { tc: 1, pool: [{ c: '600519', n: '贵州茅台', p: 1500000, zdp: 10, zttj: { days: 5, ct: 2 } }] },
    };
    const { port } = fakePort(() => ({ body }));
    const payload = await read(providerOf(LIMIT_UP_DATASET), {}, port) as { rows: Array<{ streak?: number }> };
    expect(payload.rows[0]?.streak).toBe(2);
  });

  it('只有最后封板时间时 time 退到 lbt', async () => {
    const body = {
      rc: 0,
      data: { tc: 1, pool: [{ c: '600519', n: '贵州茅台', p: 1500000, zdp: 10, lbt: 145959 }] },
    };
    const { port } = fakePort(() => ({ body }));
    const payload = await read(providerOf(LIMIT_UP_DATASET), {}, port) as { rows: Array<{ time?: string }> };
    expect(payload.rows[0]?.time).toBe('14:59:59');
  });

  it('date 缺省是北京时间今天', async () => {
    // 2026-11-17T16:30:00Z = 北京时间 11-18 00:30。
    const now = Date.parse('2026-11-17T16:30:00Z');
    const { port, urls } = fakePort(() => ({ body: { rc: 0, data: { tc: 0, pool: [] } } }));
    await read(providerOf(LIMIT_UP_DATASET, { now: () => now }), {}, port);
    expect(new URL(urls[0]!).searchParams.get('date')).toBe('20261118');
  });

  it('date 写法不对是 bad-args，不发请求', async () => {
    const { port, urls } = fakePort();
    await expect(read(providerOf(LIMIT_UP_DATASET), { date: '2026/11/17' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(urls).toHaveLength(0);
  });

  it('没有池数据时是空载荷，不是错误', async () => {
    for (const body of [
      { rc: 0, data: { tc: 0, pool: [] } },
      { rc: 0, data: null },
    ]) {
      const { port } = fakePort(() => ({ body }));
      await expect(read(providerOf(LIMIT_UP_DATASET), {}, port)).resolves.toEqual({ count: 0, rows: [] });
    }
  });
});

describe('失败语义', () => {
  it('HTTP 429 折成 rate-limited（且 classifyError 认得），不换主机重试', async () => {
    const { port, urls } = fakePort(() => ({ status: 429, body: null }));
    const provider = providerOf(HOT_STOCKS_DATASET);
    let caught: unknown;
    try {
      await read(provider, {}, port);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'FeedError', code: 'rate-limited' });
    expect(provider.classifyError?.(caught)).toBe('rate-limited');
    expect(urls).toHaveLength(1);
  });

  it('clist 空 diff 是空载荷', async () => {
    const { port } = fakePort(() => ({ body: { rc: 0, data: { total: 0, diff: [] } } }));
    await expect(read(providerOf(HOT_STOCKS_DATASET), {}, port)).resolves.toEqual({ rows: [] });
    await expect(read(providerOf(HOT_SECTORS_DATASET), {}, port)).resolves.toEqual({ rows: [] });
  });

  it('结构不对是 upstream-error，不返回空表、也不换主机重试', async () => {
    const { port, urls } = fakePort(() => ({ body: { rc: 0, data: { diff: 42 } } }));
    await expect(read(providerOf(HOT_STOCKS_DATASET), {}, port)).rejects.toMatchObject({ code: 'upstream-error' });
    expect(urls).toHaveLength(1);
  });

  it('自报还有行却没有行集合 → upstream-error（不永远停在 empty）', async () => {
    const stocks = fakePort(() => ({ body: { rc: 0, data: { total: 5 } } }));
    await expect(read(providerOf(HOT_STOCKS_DATASET), {}, stocks.port))
      .rejects.toMatchObject({ code: 'upstream-error' });

    const limitUp = fakePort(() => ({ body: { rc: 0, data: { tc: 5 } } }));
    await expect(read(providerOf(LIMIT_UP_DATASET), {}, limitUp.port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('网络失败换镜像主机；5xx 也换，429 不换', async () => {
    // 第一台网络失败，第二台成功。
    let calls = 0;
    const network = fakePort(() => {
      calls += 1;
      return calls === 1
        ? { error: new Error('ECONNRESET') }
        : { body: HOT_STOCKS_FIXTURE };
    });
    await expect(read(providerOf(HOT_STOCKS_DATASET), {}, network.port)).resolves.toMatchObject({ rows: expect.any(Array) });
    expect(network.urls).toHaveLength(2);
    expect(new URL(network.urls[0]!).host).not.toBe(new URL(network.urls[1]!).host);

    // 第一台 503，第二台成功。
    let statuses = 0;
    const serverError = fakePort(() => {
      statuses += 1;
      return statuses === 1 ? { status: 503, body: null } : { body: HOT_STOCKS_FIXTURE };
    });
    await expect(read(providerOf(HOT_STOCKS_DATASET), {}, serverError.port)).resolves.toMatchObject({ rows: expect.any(Array) });
    expect(serverError.urls).toHaveLength(2);
  });

  it('200 + 非 JSON body 换镜像主机（线上故障：主站经代理回 200 垃圾）', async () => {
    // 主站回 200 + HTML，或 200 + 空 body：两次都该退到第二台，并取第二台的数据。
    for (const garbage of ['<html>blocked</html>', undefined]) {
      let calls = 0;
      const { port, urls } = fakePort(() => {
        calls += 1;
        return calls === 1 ? { status: 200, body: garbage } : { body: HOT_STOCKS_FIXTURE };
      });
      const payload = await read(providerOf(HOT_STOCKS_DATASET), {}, port) as { rows: Array<{ ticker: string }> };
      expect(payload.rows.map((one) => one.ticker)).toEqual(['600519', '000001']);
      expect(urls).toHaveLength(2);
      expect(new URL(urls[0]!).host).not.toBe(new URL(urls[1]!).host);
    }
  });

  it('429 与 4xx 不换镜像主机（换一台也一样）', async () => {
    const limited = fakePort(() => ({ status: 429, body: null }));
    await expect(read(providerOf(HOT_STOCKS_DATASET), {}, limited.port))
      .rejects.toMatchObject({ code: 'rate-limited' });
    expect(limited.urls).toHaveLength(1);

    const notFound = fakePort(() => ({ status: 404, body: null }));
    await expect(read(providerOf(HOT_STOCKS_DATASET), {}, notFound.port))
      .rejects.toMatchObject({ code: 'upstream-error' });
    expect(notFound.urls).toHaveLength(1);
  });
});


/** `ulist` 的涨跌家数响应：两个指数各一行。 */
const BREADTH_FIXTURE = {
  rc: 0,
  data: {
    total: 2,
    diff: [
      { f12: '000001', f104: 2000, f105: 1500, f106: 100 },
      { f12: '399001', f104: 1800, f105: 1700, f106: 90 },
    ],
  },
} as const;

/** 按 `fid` / `po` 回不同的个股排行 fixture。 */
function moversBody(url: string): { status?: number; body?: unknown } {
  const query = new URL(url).searchParams;
  const fid = query.get('fid');
  const po = query.get('po');
  if (fid === 'f3' && po === '1') {
    return { body: { rc: 0, data: { diff: [{ f2: 1500, f3: 3.5, f12: '600519', f14: '贵州茅台', f62: 1e8 }] } } };
  }
  if (fid === 'f3' && po === '0') {
    return { body: { rc: 0, data: { diff: [{ f2: 12.34, f3: -2.1, f12: '000001', f14: '平安银行', f62: -5e7 }] } } };
  }
  if (fid === 'f62' && po === '1') {
    return { body: { rc: 0, data: { diff: [{ f2: 210, f3: 1.0, f12: '300750', f14: '宁德时代', f62: 5e8 }] } } };
  }
  return { body: { rc: 0, data: { diff: [{ f2: 250, f3: -1.2, f12: '002594', f14: '比亚迪', f62: -3e8 }] } } };
}

/** 按 `fs` 回行业/概念两种板块 fixture。 */
function hotspotsBody(url: string): { body: unknown } {
  const fs = new URL(url).searchParams.get('fs');
  return {
    body: {
      rc: 0,
      data: {
        diff: fs === 'm:90+t:2'
          ? [{ f2: 1234.5, f3: 2.4, f12: 'BK0475', f14: '银行' }]
          : [{ f3: 3.1, f12: 'BK0816', f14: '人工智能' }],
      },
    },
  };
}

/** `var ajaxResult={…}`：东财资讯端点的真实形状（不是纯 JSON）。 */
const NEWS_TEXT = 'var ajaxResult={"rc":1,"LivesList":['
  + '{"id":"1","title":"标题一","digest":"摘要一","showtime":"2026-11-18 19:00:00","url_unique":"https://finance.eastmoney.com/a/1.html"},'
  + '{"id":"2","title":"标题二","showtime":"2026-11-18 18:00:00"}'
  + ']};';

describe('eastmoney:breadth', () => {
  it('两个指数的涨/跌/平相加；请求 ulist 的 f104/f105/f106', async () => {
    const { port, urls } = fakePort(() => ({ body: BREADTH_FIXTURE }));
    const payload = await read(providerOf(BREADTH_DATASET), {}, port);
    expect(payload).toEqual({ rising: 3800, falling: 3200, flat: 190 });
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe('/api/qt/ulist.np/get');
    expect(url.searchParams.get('secids')).toBe('1.000001,0.399001');
    expect(url.searchParams.get('fields')).toBe('f12,f104,f105,f106');
  });

  it('缺一个指数是 upstream-error，不把缺失当成 0', async () => {
    const body = { rc: 0, data: { diff: [{ f12: '000001', f104: 1, f105: 1, f106: 1 }] } };
    const { port } = fakePort(() => ({ body }));
    await expect(read(providerOf(BREADTH_DATASET), {}, port)).rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('eastmoney:distribution', () => {
  it('13 档边界：首档含 −9、末档含 9，0 单独一档', () => {
    const payload = distributionOf([-12, -9, -8.9, -6, -3, -1, 0, 0.5, 1, 2, 3, 5, 7, 9, 12]);
    const counts = Object.fromEntries(payload.buckets.map((one) => [one.id, one.count]));
    expect(counts['down9']).toBe(2);
    expect(counts['down7']).toBe(1);
    expect(counts['down5']).toBe(1);
    expect(counts['down3']).toBe(1);
    expect(counts['down1']).toBe(1);
    expect(counts['flat']).toBe(1);
    expect(counts['up0']).toBe(2);
    expect(counts['up1']).toBe(2);
    expect(counts['up3']).toBe(1);
    expect(counts['up5']).toBe(1);
    expect(counts['up7']).toBe(1);
    expect(counts['up9']).toBe(1);
    expect(payload).toMatchObject({ total: 15, rising: 8, falling: 6, flat: 1 });
  });

  it('读全市场 clist：停牌行（f3 为 `-`）不计；一次取回不分页', async () => {
    const body = {
      rc: 0,
      data: {
        total: 8,
        diff: [
          { f3: -12 }, { f3: -9 }, { f3: -6 }, { f3: '-' },
          { f3: 0 }, { f3: 0.5 }, { f3: 1 }, { f3: 12 },
        ],
      },
    };
    const { port, urls } = fakePort(() => ({ body }));
    const payload = await read(providerOf(DISTRIBUTION_DATASET), {}, port) as {
      total: number;
      rising: number;
      falling: number;
      flat: number;
    };
    expect(payload).toMatchObject({ total: 7, rising: 3, falling: 3, flat: 1 });
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe('/api/qt/clist/get');
    expect(url.searchParams.get('pz')).toBe('10000');
    expect(url.searchParams.get('fields')).toBe('f3');
  });

  it('上游只回一部分时 upstream-error，不把前 N 只当全市场', async () => {
    const body = { rc: 0, data: { total: 5935, diff: [{ f3: 1 }, { f3: 2 }] } };
    const { port } = fakePort(() => ({ body }));
    await expect(read(providerOf(DISTRIBUTION_DATASET), {}, port)).rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('eastmoney:size-style', () => {
  it('四档规模指数；缺的档进 unavailable', async () => {
    const body = {
      rc: 0,
      data: {
        total: 3,
        diff: [
          { f12: '000300', f2: 3988.12, f3: -0.55 },
          { f12: '000905', f2: 6447.34, f3: -0.93 },
          { f12: '000852', f2: 6070.11, f3: -1.68 },
        ],
      },
    };
    const { port, urls } = fakePort(() => ({ body }));
    const payload = await read(providerOf(SIZE_STYLE_DATASET), {}, port) as {
      quotes: Array<{ id: string; ticker: string; price: number; changePct: number }>;
      unavailable: string[];
    };
    expect(payload.quotes).toEqual([
      { id: 'large', ticker: '000300', price: 3988.12, changePct: -0.55 },
      { id: 'mid', ticker: '000905', price: 6447.34, changePct: -0.93 },
      { id: 'small', ticker: '000852', price: 6070.11, changePct: -1.68 },
    ]);
    expect(payload.unavailable).toEqual(['micro']);
    expect(new URL(urls[0]!).searchParams.get('secids')).toBe(
      '1.000300,1.000905,1.000852,0.399303',
    );
  });
});

describe('eastmoney:a-share-movers', () => {
  it('四张榜各一次请求；行里保留净流入（可缺）', async () => {
    const { port, urls } = fakePort(moversBody);
    const payload = await read(providerOf(MOVERS_DATASET), { limit: 5 }, port);
    expect(payload).toEqual({
      gainers: [{ ticker: '600519', name: '贵州茅台', price: 1500, changePct: 3.5, netInflow: 1e8 }],
      losers: [{ ticker: '000001', name: '平安银行', price: 12.34, changePct: -2.1, netInflow: -5e7 }],
      netInflow: [{ ticker: '300750', name: '宁德时代', price: 210, changePct: 1, netInflow: 5e8 }],
      netOutflow: [{ ticker: '002594', name: '比亚迪', price: 250, changePct: -1.2, netInflow: -3e8 }],
      unavailable: [],
    });
    expect(urls).toHaveLength(4);
    expect(urls.map((one) => new URL(one).searchParams.get('fid')).sort())
      .toEqual(['f3', 'f3', 'f62', 'f62']);
  });

  it('一张榜失败只记 unavailable，其余照常返回；全失败才抛', async () => {
    const partial = fakePort((url) => {
      const query = new URL(url).searchParams;
      if (query.get('fid') === 'f3' && query.get('po') === '0') return { status: 404, body: null };
      return moversBody(url);
    });
    const payload = await read(providerOf(MOVERS_DATASET), {}, partial.port) as {
      gainers: unknown[]; unavailable: string[];
    };
    expect(payload.gainers).toHaveLength(1);
    expect(payload.unavailable).toEqual(['losers']);

    const all = fakePort(() => ({ status: 404, body: null }));
    await expect(read(providerOf(MOVERS_DATASET), {}, all.port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('eastmoney:hotspots', () => {
  it('行业/概念各一次请求；载荷按组分开', async () => {
    const { port, urls } = fakePort((url) => hotspotsBody(url));
    const payload = await read(providerOf(HOTSPOTS_DATASET), { limit: 5 }, port);
    expect(payload).toEqual({
      industry: [{ code: 'BK0475', name: '银行', changePct: 2.4, price: 1234.5 }],
      concept: [{ code: 'BK0816', name: '人工智能', changePct: 3.1 }],
      unavailable: [],
    });
    expect(urls.map((one) => new URL(one).searchParams.get('fs')).sort())
      .toEqual(['m:90+t:2', 'm:90+t:3']);
    expect(urls[0]).toContain('fields=f2,f3,f12,f14');
  });

  it('一组失败只记 unavailable；全失败才抛', async () => {
    const partial = fakePort((url) => {
      if (new URL(url).searchParams.get('fs') === 'm:90+t:3') return { status: 404, body: null };
      return hotspotsBody(url);
    });
    const payload = await read(providerOf(HOTSPOTS_DATASET), {}, partial.port) as {
      industry: unknown[]; unavailable: string[];
    };
    expect(payload.industry).toHaveLength(1);
    expect(payload.unavailable).toEqual(['concept']);

    const all = fakePort(() => ({ status: 404, body: null }));
    await expect(read(providerOf(HOTSPOTS_DATASET), {}, all.port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('eastmoney:capital-flow', () => {
  it('把主力净流入榜 fixture 解析成稳定载荷（f62 净额、f184 净占比）', async () => {
    const { port, urls } = fakePort(() => ({ body: CAPITAL_FLOW_FIXTURE }));
    const payload = await read(providerOf(CAPITAL_FLOW_DATASET), { limit: 20 }, port);
    expect(payload).toEqual({
      rows: [
        { ticker: '300750', target: { venue: 'eastmoney.sz.stock', ticker: '300750' }, name: '宁德时代', price: 210, changePct: 1.2, mainNet: 5e8, mainPct: 12.34 },
        { ticker: '002594', target: { venue: 'eastmoney.sz.stock', ticker: '002594' }, name: '比亚迪', price: 250, changePct: -1.6, mainNet: -3e8, mainPct: -8.76 },
      ],
    });
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe('/api/qt/clist/get');
    expect(url.searchParams.get('fid')).toBe('f62');
    expect(url.searchParams.get('po')).toBe('1');
    expect(url.searchParams.get('pz')).toBe('20');
    const fields = url.searchParams.get('fields') ?? '';
    expect(fields).toContain('f12');
    expect(fields).toContain('f14');
    expect(fields).toContain('f2');
    expect(fields).toContain('f3');
    expect(fields).toContain('f62');
    expect(fields).toContain('f184');
  });

  it('缺代码/名称/价格/涨跌幅/净额/净占比的行丢掉，其余保持上游顺序', async () => {
    const body = {
      rc: 0,
      data: {
        diff: [
          { f2: 1, f3: 1, f12: '300750', f14: '宁德时代', f62: 1e8, f184: 5 },
          { f2: 1, f3: 1, f12: '--', f14: '坏代码', f62: 1e8, f184: 5 },
          { f2: 1, f3: 1, f12: '000001', f14: '', f62: 1e8, f184: 5 },
          { f2: null, f3: 1, f12: '600519', f14: '没有价格', f62: 1e8, f184: 5 },
          { f2: 1, f3: 1, f12: '600000', f14: '没有净额', f184: 5 },
          { f2: 1, f3: 1, f12: '600036', f14: '没有净占比', f62: 1e8 },
          { f2: 2, f3: -2, f12: '002594', f14: '比亚迪', f62: -2e8, f184: -4 },
        ],
      },
    };
    const { port } = fakePort(() => ({ body }));
    const payload = await read(providerOf(CAPITAL_FLOW_DATASET), {}, port) as {
      rows: Array<{ ticker: string }>;
    };
    expect(payload.rows.map((one) => one.ticker)).toEqual(['300750', '002594']);
  });

  it('limit 被夹到 1–100，缺省 20', async () => {
    const { port, urls } = fakePort(() => ({ body: { rc: 0, data: { diff: [] } } }));
    await read(providerOf(CAPITAL_FLOW_DATASET), { limit: 0 }, port);
    await read(providerOf(CAPITAL_FLOW_DATASET), { limit: 500 }, port);
    await read(providerOf(CAPITAL_FLOW_DATASET), { limit: 'x' }, port);
    expect(urls.map((one) => new URL(one).searchParams.get('pz'))).toEqual(['1', '100', '20']);
  });

  it('空 diff 是空载荷，不是错误', async () => {
    const empty = fakePort(() => ({ body: { rc: 0, data: { total: 0, diff: [] } } }));
    await expect(read(providerOf(CAPITAL_FLOW_DATASET), {}, empty.port)).resolves.toEqual({ rows: [] });
    const missing = fakePort(() => ({ body: { rc: 0, data: null } }));
    await expect(read(providerOf(CAPITAL_FLOW_DATASET), {}, missing.port)).resolves.toEqual({ rows: [] });
  });

  it('429 折成 rate-limited，不换主机重试', async () => {
    const { port, urls } = fakePort(() => ({ status: 429, body: null }));
    const provider = providerOf(CAPITAL_FLOW_DATASET);
    let caught: unknown;
    try {
      await read(provider, {}, port);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'FeedError', code: 'rate-limited' });
    expect(provider.classifyError?.(caught)).toBe('rate-limited');
    expect(urls).toHaveLength(1);
  });

  it('网络失败与 5xx 换镜像主机；429 不重试', async () => {
    let calls = 0;
    const network = fakePort(() => {
      calls += 1;
      return calls === 1 ? { error: new Error('ECONNRESET') } : { body: CAPITAL_FLOW_FIXTURE };
    });
    await expect(read(providerOf(CAPITAL_FLOW_DATASET), {}, network.port))
      .resolves.toMatchObject({ rows: expect.any(Array) });
    expect(network.urls).toHaveLength(2);
    expect(new URL(network.urls[0]!).host).not.toBe(new URL(network.urls[1]!).host);

    let statuses = 0;
    const serverError = fakePort(() => {
      statuses += 1;
      return statuses === 1 ? { status: 503, body: null } : { body: CAPITAL_FLOW_FIXTURE };
    });
    await expect(read(providerOf(CAPITAL_FLOW_DATASET), {}, serverError.port))
      .resolves.toMatchObject({ rows: expect.any(Array) });
    expect(serverError.urls).toHaveLength(2);

    const limited = fakePort(() => ({ status: 429, body: null }));
    await expect(read(providerOf(CAPITAL_FLOW_DATASET), {}, limited.port))
      .rejects.toMatchObject({ code: 'rate-limited' });
    expect(limited.urls).toHaveLength(1);
  });

  it('自报还有行却没有 diff → upstream-error（缺行键守卫）', async () => {
    const { port } = fakePort(() => ({ body: { rc: 0, data: { total: 5 } } }));
    await expect(read(providerOf(CAPITAL_FLOW_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

/** `push2 clist` 的 ETF 行情榜响应：`f6` 成交额、`f18` 昨收、`f4` 涨跌额。 */
const ETF_QUOTES_FIXTURE = {
  rc: 0,
  data: {
    total: 3,
    diff: [
      // 有昨收：change 由 price - f18 算。
      { f2: 4.123, f3: 3.23, f4: 0.129, f5: 123456, f6: 5.6e8, f12: '510300', f13: 1, f14: '沪深300ETF', f15: 4.15, f16: 3.98, f17: 4.0, f18: 3.994 },
      // 没有昨收：change 退到 f4。
      { f2: 1.234, f3: -1.2, f4: -0.015, f5: 80000, f6: 9.8e7, f12: '159915', f13: 0, f14: '创业板ETF', f15: 1.25, f16: 1.22, f17: 1.24 },
      // 两个都没有：change 不出现；市场/开高低也缺。
      { f2: 0.876, f3: 0.5, f5: 1, f6: 1e6, f12: '510500', f14: '中证500ETF' },
    ],
  },
} as const;

describe('eastmoney:etf-quotes', () => {
  it('按成交额榜的字段映射成稳定载荷；change 优先昨收、退到涨跌额、都没有就不出现', async () => {
    const { port, urls } = fakePort(() => ({ body: ETF_QUOTES_FIXTURE }));
    const payload = await read(providerOf(ETF_QUOTES_DATASET), { limit: 3 }, port);
    expect(payload).toEqual({
      rows: [
        {
          code: '510300', name: '沪深300ETF', price: 4.123, change: 0.129, changePct: 3.23,
          amount: 5.6e8, volume: 123456, market: 1, open: 4.0, high: 4.15, low: 3.98,
        },
        {
          code: '159915', name: '创业板ETF', price: 1.234, change: -0.015, changePct: -1.2,
          amount: 9.8e7, volume: 80000, market: 0, open: 1.24, high: 1.25, low: 1.22,
        },
        {
          code: '510500', name: '中证500ETF', price: 0.876, changePct: 0.5,
          amount: 1e6, volume: 1,
        },
      ],
    });
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe('/api/qt/clist/get');
    expect(url.searchParams.get('fid')).toBe('f6');
    expect(url.searchParams.get('po')).toBe('1');
    expect(url.searchParams.get('fltt')).toBe('2');
    expect(url.searchParams.get('invt')).toBe('2');
    expect(url.searchParams.get('fs')).toBe('b:MK0021,b:MK0023');
    expect(url.searchParams.get('pz')).toBe('3');
    const fields = url.searchParams.get('fields') ?? '';
    for (const one of ['f2', 'f3', 'f4', 'f5', 'f6', 'f12', 'f13', 'f14', 'f15', 'f16', 'f17', 'f18']) {
      expect(fields.split(',')).toContain(one);
    }
  });

  it('代码不是 6 位、价格/涨跌幅不是有限数、没有名称的行丢掉；其余保持上游顺序', async () => {
    const body = {
      rc: 0,
      data: {
        diff: [
          { f2: 1, f3: 1, f12: '510300', f14: '沪深300ETF' },
          { f2: 1, f3: 1, f12: '--', f14: '坏代码' },
          { f2: 1, f3: 1, f12: '5103000', f14: '七位代码' },
          { f2: null, f3: 1, f12: '510500', f14: '没有价格' },
          { f2: 1, f3: '-', f12: '159915', f14: '没有涨跌幅' },
          { f2: 1, f3: 1, f12: '512880', f14: '' },
          { f2: 2, f3: -2, f12: '512480', f14: '半导体ETF' },
        ],
      },
    };
    const { port } = fakePort(() => ({ body }));
    const payload = await read(providerOf(ETF_QUOTES_DATASET), {}, port) as { rows: Array<{ code: string }> };
    expect(payload.rows.map((one) => one.code)).toEqual(['510300', '512480']);
  });

  it('limit 夹到 1–100、缺省 20；不是数字是 bad-args，不发请求', async () => {
    const { port, urls } = fakePort(() => ({ body: { rc: 0, data: { diff: [] } } }));
    await read(providerOf(ETF_QUOTES_DATASET), { limit: 0 }, port);
    await read(providerOf(ETF_QUOTES_DATASET), { limit: 500 }, port);
    await read(providerOf(ETF_QUOTES_DATASET), {}, port);
    expect(urls.map((one) => new URL(one).searchParams.get('pz'))).toEqual(['1', '100', '20']);

    const after = urls.length;
    for (const limit of ['x', null, Number.NaN]) {
      await expect(read(providerOf(ETF_QUOTES_DATASET), { limit }, port))
        .rejects.toMatchObject({ name: 'FeedError', code: 'bad-args' });
    }
    expect(urls).toHaveLength(after);
  });

  it('空 diff / 上游没有 data 是空载荷；rc!=0、diff 不是数组、自报有行却缺行都是 upstream-error', async () => {
    for (const body of [
      { rc: 0, data: { total: 0, diff: [] } },
      { rc: 0, data: null },
    ]) {
      const { port } = fakePort(() => ({ body }));
      await expect(read(providerOf(ETF_QUOTES_DATASET), {}, port)).resolves.toEqual({ rows: [] });
    }

    for (const body of [
      { rc: 1, data: { diff: [] } },
      { rc: 0, data: { diff: 42 } },
      { rc: 0, data: { diff: { 0: { f2: 1, f3: 1, f12: '510300', f14: '沪深300ETF' } } } },
      { rc: 0, data: { total: 3 } },
    ]) {
      const { port } = fakePort(() => ({ body }));
      await expect(read(providerOf(ETF_QUOTES_DATASET), {}, port))
        .rejects.toMatchObject({ code: 'upstream-error' });
    }
  });
});


/** `clist` 的可转债榜响应；字段名与 ETF 榜相同。 */
const CONVERTIBLE_QUOTES_FIXTURE = {
  rc: 0,
  data: {
    total: 2,
    diff: [
      { f2: 205.269, f3: -2.703, f4: -5.703, f5: 51560570, f6: 1.1e10, f12: '111024', f13: 1, f14: '澳弘转债', f15: 229.5, f16: 197.236, f17: 217, f18: 210.972 },
      { f2: 120.5, f3: 3.1, f4: 3.6, f12: '123001', f14: '蓝标转债', f18: 116.9 },
    ],
  },
} as const;

describe('eastmoney:convertible-quotes', () => {
  it('成交额榜：fs 是可转债板块，行映射与 ETF 榜同形', async () => {
    const { port, urls } = fakePort(() => ({ body: CONVERTIBLE_QUOTES_FIXTURE }));
    const payload = await read(providerOf(CONVERTIBLE_QUOTES_DATASET), { limit: 2 }, port);
    expect(payload).toEqual({
      rows: [
        {
          code: '111024', name: '澳弘转债', price: 205.269, changePct: -2.703, change: -5.703,
          amount: 1.1e10, volume: 51560570, market: 1, open: 217, high: 229.5, low: 197.236,
        },
        {
          code: '123001', name: '蓝标转债', price: 120.5, changePct: 3.1, change: 3.6,
        },
      ],
    });
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe('/api/qt/clist/get');
    expect(url.searchParams.get('fs')).toBe('b:MK0354,b:MK0355');
    expect(url.searchParams.get('fid')).toBe('f6');
    expect(url.searchParams.get('pz')).toBe('2');
  });

  it('跌幅榜把 po 反过来；limit 越界夹到 1–100', async () => {
    const { port, urls } = fakePort(() => ({ body: { rc: 0, data: { diff: [] } } }));
    await read(providerOf(CONVERTIBLE_QUOTES_DATASET), { sort: 'losers' }, port);
    expect(new URL(urls[0]!).searchParams.get('po')).toBe('0');
    await read(providerOf(CONVERTIBLE_QUOTES_DATASET), { limit: 500 }, port);
    expect(new URL(urls[1]!).searchParams.get('pz')).toBe('100');
  });

  it('rc!=0 / diff 不是数组 → upstream-error', async () => {
    for (const body of [{ rc: 1, data: { diff: [] } }, { rc: 0, data: { diff: 42 } }]) {
      const { port } = fakePort(() => ({ body }));
      await expect(read(providerOf(CONVERTIBLE_QUOTES_DATASET), {}, port))
        .rejects.toMatchObject({ code: 'upstream-error' });
    }
  });
});

/** `ulist` 的全球指数响应；九格里给了两格。 */
const WORLD_INDICES_FIXTURE = {
  rc: 0,
  data: {
    total: 2,
    diff: [
      {
        f2: 22694.77, f3: 2.11, f4: 467.89, f12: 'HSI', f13: 100,
        f15: 22781.03, f16: 22263.7, f17: 22263.7, f18: 22226.88, f124: 1795000000,
      },
      { f2: 59024.06, f3: 0.28, f4: 163.63, f12: 'N225', f13: 100, f18: 58860.43 },
    ],
  },
} as const;

describe('eastmoney:world-indices', () => {
  it('一次 ulist 取九个 secid；缺格进 unavailable，可选格缺就是 null', async () => {
    const { port, urls } = fakePort(() => ({ body: WORLD_INDICES_FIXTURE }));
    const payload = await read(providerOf(WORLD_INDICES_DATASET), {}, port) as {
      quotes: Array<Record<string, unknown>>;
      unavailable: string[];
    };
    expect(payload.quotes).toHaveLength(2);
    expect(payload.quotes[0]).toMatchObject({
      id: 'hsi', price: 22694.77, change: 467.89, changePct: 2.11,
      previousClose: 22226.88, open: 22263.7, high: 22781.03, low: 22263.7,
    });
    expect(payload.quotes[1]).toMatchObject({
      id: 'nikkei', price: 59024.06, previousClose: 58860.43, open: null, high: null, low: null,
    });
    expect(payload.unavailable).toHaveLength(7);
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe('/api/qt/ulist.np/get');
    expect(url.searchParams.get('secids')?.split(',')).toEqual([
      '100.HSI', '100.HSCEI', '100.N225', '100.FTSE', '100.GDAXI',
      '100.FCHI', '100.DJIA', '100.IXIC', '100.SPX',
    ]);
  });

  it('一格都解析不出 → upstream-error', async () => {
    const { port } = fakePort(() => ({ body: { rc: 0, data: { diff: [] } } }));
    await expect(read(providerOf(WORLD_INDICES_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

/** 宏观日历的「今天」：2026-11-19 10:00 北京时间（周四）。 */
const CALENDAR_NOW = Date.parse('2026-11-19T10:00:00+08:00');

/**
 * 华尔街见闻 `macrodatas` 的响应；`public_date` 是 unix 秒，空字符串是「没有这一格」。
 *
 * 09:00 那条在 `CALENDAR_NOW`（10:00）之前，是**已发布**的条目，必须被过滤掉；
 * 14:00 与次日 09:30 是未发布的，按时间升序返回。`unit` 与值分开给，映射时要拼上。
 */
const CALENDAR_FIXTURE = {
  code: 20000,
  message: 'OK',
  data: {
    items: [
      {
        id: 2,
        public_date: Date.parse('2026-11-20T09:30:00+08:00') / 1000,
        country: '中国',
        title: '贷款市场报价利率(LPR)',
        importance: 4,
        actual: '3.1',
        forecast: '3.1',
        previous: '3.15',
        calendar_type: 'FD',
        unit: '%',
        // 非 http(s) 的 uri 不收:只有原文页才是可点的。
        uri: 'javascript:alert(1)',
        // 前后空白在映射时去掉。
        foresight: '  前瞻:本周关注LPR与美联储表态  ',
      },
      {
        id: 1,
        public_date: Date.parse('2026-11-19T14:00:00+08:00') / 1000,
        country: '美国',
        title: '美国初请失业金人数',
        importance: 2,
        actual: '',
        forecast: '0.2',
        previous: '0.1',
        calendar_type: 'FD',
        unit: '万人',
        uri: 'https://wallstreetcn.com/calendar/US141129/overview',
        // 空白正文不算「有前瞻」。
        foresight: '   ',
      },
      {
        id: 3,
        public_date: Date.parse('2026-11-19T09:00:00+08:00') / 1000,
        country: '中国',
        title: '已发布的社会融资规模',
        importance: 3,
        actual: '2.5',
        forecast: '2.4',
        previous: '2.3',
        calendar_type: 'FD',
        unit: '万亿元',
      },
    ],
  },
} as const;

/** 一个日历 fixture：`count` 条合法条目，每条相隔一分钟，全部落在请求窗口内且未发布。 */
function calendarItems(count: number): unknown[] {
  const base = Date.parse('2026-11-19T11:00:00+08:00') / 1000;
  return Array.from({ length: count }, (_, index) => ({
    id: 1000 + index,
    public_date: base + index * 60,
    country: '中国',
    title: `事件${index}`,
    importance: 1 + (index % 4),
  }));
}

describe('eastmoney:calendar', () => {
  it('把宏观日历 fixture 解析成即将发布的载荷：北京时间、单位拼上、升序、排除已发布', async () => {
    const { port, urls, headers } = fakePort(() => ({ body: CALENDAR_FIXTURE }));
    const payload = await read(
      providerOf(CALENDAR_DATASET, { now: () => CALENDAR_NOW }),
      { limit: 20 },
      port,
    );
    expect(payload).toEqual({
      rows: [
        {
          date: '2026-11-19',
          time: '14:00',
          event: '美国初请失业金人数',
          importance: 2,
          country: '美国',
          previous: '0.1万人',
          forecast: '0.2万人',
          url: 'https://wallstreetcn.com/calendar/US141129/overview',
        },
        {
          date: '2026-11-20',
          time: '09:30',
          event: '贷款市场报价利率(LPR)',
          importance: 4,
          country: '中国',
          previous: '3.15%',
          forecast: '3.1%',
          actual: '3.1%',
          foresight: '前瞻:本周关注LPR与美联储表态',
        },
      ],
    });
    // 09:00 已经发布，卡片不该再画它。
    expect(JSON.stringify(payload)).not.toContain('已发布的社会融资规模');
    const url = new URL(urls[0]!);
    expect(url.hostname).toBe('api-one-wscn.awtmt.com');
    expect(url.pathname).toBe('/apiv1/finance/macrodatas');
    expect(Number(url.searchParams.get('start'))).toBe(Date.parse('2026-11-19T00:00:00+08:00') / 1000);
    expect(Number(url.searchParams.get('end'))).toBe(
      Date.parse('2026-11-19T00:00:00+08:00') / 1000 + 7 * 86400 - 1,
    );
    // 华尔街见闻的请求不能带东财 referer。
    expect(headers[0]?.referer).toBe('https://wallstreetcn.com/');
    expect(headers[0]?.referer).not.toContain('eastmoney');
  });

  it('importance 字符串也收成数字；全天事件（00:00）保留但没有 time，public_date=0 是坏行', async () => {
    const body = {
      code: 20000,
      data: {
        items: [
          {
            id: 11,
            public_date: Date.parse('2026-11-20T00:00:00+08:00') / 1000,
            title: '次日全天会议',
            importance: '3',
            country: '中国',
          },
          {
            id: 12,
            public_date: Date.parse('2026-11-19T00:00:00+08:00') / 1000,
            title: '今日全天会议',
            importance: 2,
            country: '中国',
          },
          { id: 13, public_date: 0, title: '没有时间戳', importance: 2 },
          { id: 14, public_date: CALENDAR_NOW / 1000, title: '重要度越界(字符串)', importance: '9' },
        ],
      },
    };
    const { port } = fakePort(() => ({ body }));
    const payload = await read(providerOf(CALENDAR_DATASET, { now: () => CALENDAR_NOW }), {}, port) as {
      rows: Array<{ event: string; date: string; time?: string; importance?: number }>;
    };
    // 今日 00:00 的全天事件在 10:00 仍算未发布（日期是它唯一的时刻）；
    // public_date=0 没有可排序的时间，按坏行丢掉，而不是当成 1970 年的窗口外。
    expect(payload.rows).toEqual([
      { date: '2026-11-19', event: '今日全天会议', importance: 2, country: '中国' },
      { date: '2026-11-20', event: '次日全天会议', importance: 3, country: '中国' },
    ]);
    for (const row of payload.rows) expect(row.time).toBeUndefined();
  });

  it('丢掉坏行：缺标题/时间、importance 不在 1–4、窗口外与重复 id', async () => {
    const body = {
      code: 20000,
      data: {
        items: [
          ...CALENDAR_FIXTURE.data.items,
          { id: 3, public_date: CALENDAR_NOW / 1000, importance: 2 },
          { id: 4, title: '没有发布时间', importance: 2 },
          { id: 5, public_date: CALENDAR_NOW / 1000, title: '重要度越界', importance: 9 },
          {
            id: 6,
            public_date: Date.parse('2026-11-18T09:30:00+08:00') / 1000,
            title: '窗口之前',
            importance: 2,
          },
          {
            id: 2,
            public_date: Date.parse('2026-11-20T10:00:00+08:00') / 1000,
            title: '重复 id',
            importance: 2,
          },
        ],
      },
    };
    const { port } = fakePort(() => ({ body }));
    const payload = await read(providerOf(CALENDAR_DATASET, { now: () => CALENDAR_NOW }), {}, port) as {
      rows: Array<{ event: string }>;
    };
    expect(payload.rows.map((one) => one.event)).toEqual(['美国初请失业金人数', '贷款市场报价利率(LPR)']);
  });

  it('limit 夹到 1–100，缺省 20', async () => {
    const { port } = fakePort(() => ({ body: { code: 20000, data: { items: calendarItems(120) } } }));
    const provider = providerOf(CALENDAR_DATASET, { now: () => CALENDAR_NOW });
    const lengths: number[] = [];
    for (const limit of [0, 500, 'x']) {
      const payload = await read(provider, { limit }, port) as { rows: unknown[] };
      lengths.push(payload.rows.length);
    }
    expect(lengths).toEqual([1, 100, 20]);
  });

  it('空 items / items:null 是空载荷；缺 items 键才是错误', async () => {
    const empty = fakePort(() => ({ body: { code: 20000, data: { items: [] } } }));
    await expect(read(providerOf(CALENDAR_DATASET, { now: () => CALENDAR_NOW }), {}, empty.port))
      .resolves.toEqual({ rows: [] });

    const nullable = fakePort(() => ({ body: { code: 20000, data: { items: null } } }));
    await expect(read(providerOf(CALENDAR_DATASET, { now: () => CALENDAR_NOW }), {}, nullable.port))
      .resolves.toEqual({ rows: [] });
  });

  it('缺 code / data / items 或 code 不是 20000 → upstream-error（不假装空表）', async () => {
    const bodies = [
      { data: { items: [] } },
      { code: 20000 },
      { code: 20000, data: null },
      { code: 20000, data: {} },
      { code: 20000, data: { items: 'x' } },
      { code: 500, data: { items: [] } },
    ];
    for (const body of bodies) {
      const { port, urls } = fakePort(() => ({ body }));
      await expect(read(providerOf(CALENDAR_DATASET, { now: () => CALENDAR_NOW }), {}, port))
        .rejects.toMatchObject({ code: 'upstream-error' });
      expect(urls).toHaveLength(1);
    }
  });

  it('429 折成 rate-limited，不换主机重试', async () => {
    const { port, urls } = fakePort(() => ({ status: 429, body: null }));
    const provider = providerOf(CALENDAR_DATASET, {
      now: () => CALENDAR_NOW,
      calendarHosts: ['https://calendar-primary.test', 'https://calendar-mirror.test'],
    });
    let caught: unknown;
    try {
      await read(provider, {}, port);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'FeedError', code: 'rate-limited' });
    expect(provider.classifyError?.(caught)).toBe('rate-limited');
    expect(urls).toHaveLength(1);
  });

  it('网络失败与 5xx 换镜像主机；成功后不再打第二台', async () => {
    const hosts = ['https://calendar-primary.test', 'https://calendar-mirror.test'];
    let calls = 0;
    const network = fakePort(() => {
      calls += 1;
      return calls === 1 ? { error: new Error('ECONNRESET') } : { body: CALENDAR_FIXTURE };
    });
    await expect(read(providerOf(CALENDAR_DATASET, { now: () => CALENDAR_NOW, calendarHosts: hosts }), {}, network.port))
      .resolves.toMatchObject({ rows: expect.any(Array) });
    expect(network.urls).toHaveLength(2);
    expect(new URL(network.urls[0]!).host).toBe('calendar-primary.test');
    expect(new URL(network.urls[1]!).host).toBe('calendar-mirror.test');

    let statuses = 0;
    const serverError = fakePort(() => {
      statuses += 1;
      return statuses === 1 ? { status: 503, body: null } : { body: CALENDAR_FIXTURE };
    });
    await expect(read(providerOf(CALENDAR_DATASET, { now: () => CALENDAR_NOW, calendarHosts: hosts }), {}, serverError.port))
      .resolves.toMatchObject({ rows: expect.any(Array) });
    expect(serverError.urls).toHaveLength(2);
  });
});

/** 东财并购重组报表 `RPTA_WEB_BGCZMX` 的一页。 */
const MA_FIXTURE = {
  version: '486f532ca8b75dc4f6c560d4c1c53cc7',
  result: {
    pages: 1,
    count: 10,
    data: [
      {
        MXID: 'a',
        H_COMNAME: '上海大智慧股份有限公司',
        S_COMNAME: '湘财股份有限公司',
        SCODE: '600095',
        SNAME: '湘财股份',
        // JYJE 的单位是万元：334000 万元 = 33.4 亿元。
        JYJE: 334000,
        BZNAME: '人民币',
        TJEBZH: 'CNY',
        JD: '交易所中止审核',
        ZRFS: '发行股份购买',
        SCGGRQ: '2026-11-19 00:00:00',
        ANNOUNDATE: '2026-11-19 00:00:00',
        MKT: 'sh',
      },
      {
        // 页面 `us2-ma.png` 的真实一行：25900 万元 = 2.59 亿元。
        MXID: 'j',
        H_COMNAME: '某证券股权',
        S_COMNAME: '买方丙',
        SCODE: '600095',
        JYJE: 25900,
        BZNAME: '人民币',
        TJEBZH: 'CNY',
        JD: '实施中',
        SCGGRQ: '2026-11-18 00:00:00',
      },
      {
        // 披露日期缺失时用最新公告日；买方/金额/代码都没有，不该编造。
        MXID: 'b',
        H_COMNAME: '某标的资产',
        S_COMNAME: null,
        SCODE: null,
        JYJE: null,
        BZNAME: null,
        TJEBZH: null,
        JD: '签署协议',
        SCGGRQ: null,
        ANNOUNDATE: '2026-11-18 00:00:00',
      },
      {
        // 非人民币交易不输出 amount：载荷里没有币种，写进「元」就是假数。
        MXID: 'c',
        H_COMNAME: '香港某股权',
        S_COMNAME: '买方甲',
        SCODE: '000001',
        JYJE: 8e8,
        BZNAME: '港元',
        TJEBZH: 'HKD',
        JD: '实施中',
        SCGGRQ: '2026-11-18 00:00:00',
      },
      {
        // 上游偶发数字字符串；金额为 0 时输出 0 没有意义，按缺失处理。
        MXID: 'd',
        H_COMNAME: '标的乙',
        S_COMNAME: '买方乙',
        SCODE: '600000',
        JYJE: '5000',
        BZNAME: '人民币',
        TJEBZH: 'CNY',
        JD: '实施中',
        SCGGRQ: '2026-11-17 00:00:00',
      },
      {
        MXID: 'e',
        H_COMNAME: '标的丙',
        SCODE: '12345',
        JYJE: 0,
        BZNAME: '人民币',
        TJEBZH: 'CNY',
        JD: '实施中',
        SCGGRQ: '2026-11-16 00:00:00',
      },
      { MXID: 'f', H_COMNAME: '没有进展', SCODE: '600001', SCGGRQ: '2026-11-16 00:00:00' },
      { MXID: 'g', H_COMNAME: '   ', SCODE: '600002', JD: '实施中', SCGGRQ: '2026-11-16 00:00:00' },
      { MXID: 'h', SCODE: '600003', JD: '实施中', SCGGRQ: '2026-11-16 00:00:00' },
      { MXID: 'i', H_COMNAME: '没有日期', SCODE: '600004', JD: '实施中', SCGGRQ: '坏日期' },
    ],
  },
  success: true,
  message: 'ok',
  code: 0,
} as const;

/** 一条合法的并购重组行；`count` 条用于夹取用例。 */
function maRows(count: number): unknown[] {
  return Array.from({ length: count }, (_, index) => ({
    MXID: `m${index}`,
    H_COMNAME: `标的${index}`,
    SCODE: '600095',
    JD: '实施中',
    SCGGRQ: '2026-11-19 00:00:00',
  }));
}

describe('eastmoney:ma', () => {
  it('把并购重组 fixture 解析成稳定载荷：日期/标的/代码/买方/进展/金额(万元→元)', async () => {
    const { port, urls, headers } = fakePort(() => ({ body: MA_FIXTURE }));
    const payload = await read(providerOf(MA_DATASET), { limit: 20 }, port);
    expect(payload).toEqual({
      rows: [
        {
          date: '2026-11-19',
          code: '600095',
          listedName: '湘财股份',
          name: '上海大智慧股份有限公司',
          acquirer: '湘财股份有限公司',
          progress: '交易所中止审核',
          amount: 3.34e9,
        },
        {
          date: '2026-11-18',
          code: '600095',
          name: '某证券股权',
          acquirer: '买方丙',
          progress: '实施中',
          amount: 259_000_000,
        },
        { date: '2026-11-18', name: '某标的资产', progress: '签署协议' },
        {
          date: '2026-11-18',
          code: '000001',
          name: '香港某股权',
          acquirer: '买方甲',
          progress: '实施中',
        },
        {
          date: '2026-11-17',
          code: '600000',
          name: '标的乙',
          acquirer: '买方乙',
          progress: '实施中',
          amount: 5e7,
        },
        { date: '2026-11-16', name: '标的丙', progress: '实施中' },
      ],
    });
    // 万元 × 10^4 的换算单独钉一次：25900 万元 = 2.59 亿元。
    const rows = (payload as { rows: Array<{ amount?: number }> }).rows;
    expect(rows[1]?.amount).toBe(259_000_000);
    const url = new URL(urls[0]!);
    expect(url.hostname).toBe('datacenter-web.eastmoney.com');
    expect(url.pathname).toBe('/api/data/v1/get');
    expect(url.searchParams.get('reportName')).toBe('RPTA_WEB_BGCZMX');
    expect(url.searchParams.get('columns')).toBe('ALL');
    expect(url.searchParams.get('source')).toBe('WEB');
    expect(url.searchParams.get('token')).toBe('894050c76af8597a853f5b408b759f5d');
    expect(url.searchParams.get('pageNumber')).toBe('1');
    expect(url.searchParams.get('pageSize')).toBe('20');
    expect(url.searchParams.get('sortColumns')).toBe('SCGGRQ');
    expect(url.searchParams.get('sortTypes')).toBe('-1');
    expect(headers[0]?.referer).toBe('https://quote.eastmoney.com/');
  });

  it('limit 夹到 1–100，缺省 20', async () => {
    const { port, urls } = fakePort(() => ({ body: { result: { data: maRows(120), count: 120 } } }));
    const provider = providerOf(MA_DATASET);
    const lengths: number[] = [];
    for (const limit of [0, 500, 'x']) {
      const payload = await read(provider, { limit }, port) as { rows: unknown[] };
      lengths.push(payload.rows.length);
    }
    expect(lengths).toEqual([1, 100, 20]);
    expect(urls.map((url) => new URL(url).searchParams.get('pageSize'))).toEqual(['1', '100', '20']);
  });

  it('空 data / data:null / 自称 0 条但缺 data 都是空载荷', async () => {
    for (const result of [{ data: [], count: 0 }, { data: null, count: 0 }, { count: 0 }]) {
      const { port } = fakePort(() => ({ body: { result, success: true, code: 0 } }));
      await expect(read(providerOf(MA_DATASET), {}, port)).resolves.toEqual({ rows: [] });
    }
  });

  it('缺 result / data 形状不对 / success:false → upstream-error（不假装空表）', async () => {
    const bodies = [
      {},
      { result: 5 },
      { result: { count: 3 } },
      { result: { data: 'x' } },
      { result: { data: [{ H_COMNAME: '标的', JD: '实施中', SCGGRQ: '2026-11-19 00:00:00' }] }, success: false },
      { result: { data: [] }, success: true, code: 500 },
    ];
    for (const body of bodies) {
      const { port, urls } = fakePort(() => ({ body }));
      await expect(read(providerOf(MA_DATASET), {}, port))
        .rejects.toMatchObject({ code: 'upstream-error' });
      expect(urls).toHaveLength(1);
    }
  });

  it('429 折成 rate-limited，不换主机重试', async () => {
    const { port, urls } = fakePort(() => ({ status: 429, body: null }));
    const provider = providerOf(MA_DATASET, {
      maHosts: ['https://datacenter-primary.test', 'https://datacenter-mirror.test'],
    });
    let caught: unknown;
    try {
      await read(provider, {}, port);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ name: 'FeedError', code: 'rate-limited' });
    expect(provider.classifyError?.(caught)).toBe('rate-limited');
    expect(urls).toHaveLength(1);
  });

  it('网络失败与 5xx 换镜像主机；成功后不再打第二台', async () => {
    const hosts = ['https://datacenter-primary.test', 'https://datacenter-mirror.test'];
    let calls = 0;
    const network = fakePort(() => {
      calls += 1;
      return calls === 1 ? { error: new Error('ECONNRESET') } : { body: MA_FIXTURE };
    });
    await expect(read(providerOf(MA_DATASET, { maHosts: hosts }), {}, network.port))
      .resolves.toMatchObject({ rows: expect.any(Array) });
    expect(network.urls).toHaveLength(2);
    expect(new URL(network.urls[0]!).host).toBe('datacenter-primary.test');
    expect(new URL(network.urls[1]!).host).toBe('datacenter-mirror.test');

    let statuses = 0;
    const serverError = fakePort(() => {
      statuses += 1;
      return statuses === 1 ? { status: 503, body: null } : { body: MA_FIXTURE };
    });
    await expect(read(providerOf(MA_DATASET, { maHosts: hosts }), {}, serverError.port))
      .resolves.toMatchObject({ rows: expect.any(Array) });
    expect(serverError.urls).toHaveLength(2);
  });
});

describe('eastmoney:headlines / flash', () => {
  it('解 var ajaxResult，映射 id/title/time/summary/url，并按 limit 截断', async () => {
    const { port, urls } = fakePort(() => ({ body: NEWS_TEXT }));
    const payload = await read(providerOf(HEADLINES_DATASET), { limit: 1 }, port);
    expect(payload).toEqual({
      items: [{
        id: '1',
        title: '标题一',
        time: '2026-11-18 19:00:00',
        summary: '摘要一',
        url: 'https://finance.eastmoney.com/a/1.html',
      }],
    });
    expect(new URL(urls[0]!).pathname).toBe('/kuaixun/v1/getlist_101_ajaxResult_1_1_.html');
  });

  it('快讯走 column=102；空 LivesList 是空表，缺 LivesList 是结构错误', async () => {
    const ok = fakePort(() => ({ body: 'var ajaxResult={"LivesList":[]};' }));
    const payload = await read(providerOf(FLASH_DATASET), { limit: 30 }, ok.port);
    expect(payload).toEqual({ items: [] });
    expect(new URL(ok.urls[0]!).pathname).toBe('/kuaixun/v1/getlist_102_ajaxResult_30_1_.html');

    const bad = fakePort(() => ({ body: 'var ajaxResult={};' }));
    await expect(read(providerOf(FLASH_DATASET), {}, bad.port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('非文本响应是 upstream-error', async () => {
    const { port } = fakePort(() => ({ body: { LivesList: [] } }));
    await expect(read(providerOf(HEADLINES_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});


/** `trends2` 的分时响应：第 3 列是最新价，第 8 列是均价。 */
const TRENDS_FIXTURE = {
  rc: 0,
  data: {
    code: '000001',
    preClose: 3584.58,
    trends: [
      '2026-11-18 09:30,3596.55,3596.55,3596.55,3596.55,4916331,6300164864.00,3596.490',
      '2026-11-18 09:31,3592.41,3582.44,3592.41,3582.24,15492294,21574891776.00,3587.468',
    ],
  },
} as const;

describe('eastmoney:trends', () => {
  it('四个指数各一次请求；取 f53 最新价与 f58 均价', async () => {
    const { port, urls } = fakePort(() => ({ body: TRENDS_FIXTURE }));
    const payload = await read(providerOf(TRENDS_DATASET), {}, port);
    expect(payload).toEqual({
      series: [
        { id: 'sse', previousClose: 3584.58, points: [
          { time: '2026-11-18 09:30', price: 3596.55, averagePrice: 3596.49 },
          { time: '2026-11-18 09:31', price: 3582.44, averagePrice: 3587.468 },
        ] },
        { id: 'szse', previousClose: 3584.58, points: [
          { time: '2026-11-18 09:30', price: 3596.55, averagePrice: 3596.49 },
          { time: '2026-11-18 09:31', price: 3582.44, averagePrice: 3587.468 },
        ] },
        { id: 'chinext', previousClose: 3584.58, points: [
          { time: '2026-11-18 09:30', price: 3596.55, averagePrice: 3596.49 },
          { time: '2026-11-18 09:31', price: 3582.44, averagePrice: 3587.468 },
        ] },
        { id: 'star50', previousClose: 3584.58, points: [
          { time: '2026-11-18 09:30', price: 3596.55, averagePrice: 3596.49 },
          { time: '2026-11-18 09:31', price: 3582.44, averagePrice: 3587.468 },
        ] },
      ],
      unavailable: [],
    });
    expect(urls).toHaveLength(4);
    expect(urls.map((one) => new URL(one).searchParams.get('secid')).sort())
      .toEqual(['0.399001', '0.399006', '1.000001', '1.000680']);
    expect(urls[0]).toContain('/api/qt/stock/trends2/get');
  });

  it('一个指数失败只记 unavailable；全失败才抛', async () => {
    const partial = fakePort((url) => {
      if (new URL(url).searchParams.get('secid') === '1.000680') return { status: 404, body: null };
      return { body: TRENDS_FIXTURE };
    });
    const payload = await read(providerOf(TRENDS_DATASET), {}, partial.port) as {
      series: unknown[]; unavailable: string[];
    };
    expect(payload.series).toHaveLength(3);
    expect(payload.unavailable).toEqual(['star50']);

    const all = fakePort(() => ({ status: 404, body: null }));
    await expect(read(providerOf(TRENDS_DATASET), {}, all.port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('preClose 缺失或 trends 全坏时该指数进 unavailable', async () => {
    const { port } = fakePort(() => ({ body: { rc: 0, data: { preClose: 0, trends: ['x'] } } }));
    await expect(read(providerOf(TRENDS_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('宿主卡片元数据', () => {
  it('只注册东财自己的八张卡：id / 跨度 / dataset / target 与首页 seed 对齐', () => {
    const cards = eastmoneyCardRegistrations();
    expect(cards.map((one) => one.local)).toEqual([
      'ma', 'data-center', 'st-risk', 'lockup', 'lhb', 'monitor', 'anomaly', 'ipo-calendar',
    ]);
    expect(cards.map((one) => one.defaultSpan)).toEqual([2, 1, 1, 1, 1, 1, 1, 1]);
    expect(cards.map((one) => one.dataset?.id)).toEqual([
      MA_DATASET, undefined,
      ST_RISK_DATASET, LOCKUP_DATASET, LHB_DATASET,
      MONITOR_DATASET, ANOMALY_DATASET, IPO_DATASET,
    ]);
    // 静态入口:没有 dataset,整卡与行内入口都切到已注册的一级页。
    expect(cards[1]).toMatchObject({
      local: 'data-center',
      name: { zh: '数据中心', en: 'Data center' },
      description: { zh: '公告、研报与数据入口', en: 'Filings, research and data entry points' },
      defaultSpan: 1,
      target: { kind: 'page', pageId: DATA_CENTER_PAGE_ID },
    });
    expect(cards[1]?.dataset).toBeUndefined();
    // 并购重组与首页 seed 一致；没有标的可打开，整卡进自己的详情。
    expect(cards[0]).toMatchObject({
      local: 'ma',
      name: { zh: '并购重组', en: 'M&A and restructuring' },
      description: { zh: '并购重组事件与进展', en: 'Merger and restructuring events' },
      defaultSpan: 2,
      dataset: { id: MA_DATASET, params: { limit: 20 } },
      target: { kind: 'detail' },
    });
    for (const card of cards.slice(2)) expect(card.target).toEqual({ kind: 'detail' });
    expect(cards.filter((one) => one.board !== undefined)).toHaveLength(0);
    // 通用卡（热门股票 / 热门板块 / 涨停聚焦 / 主力资金 / 财经日历 / 人气榜）已归首页，
    // 这里不能再出现它们。
    for (const movedLocal of ['hot-stocks', 'hot-sectors', 'limit-up', 'capital-flow', 'calendar', 'hot-rank']) {
      expect(cards.some((one) => one.local === movedLocal)).toBe(false);
    }
  });
});


/** `push2 clist` 的指数成分表；`f13` 是市场（1 沪 / 0 深）。 */
const INDEX_CONSTITUENTS_FIXTURE = {
  rc: 0,
  data: {
    total: 3,
    diff: {
      0: { f12: '600519', f13: 1, f14: '贵州茅台' },
      1: { f12: '000001', f13: 0, f14: '平安银行' },
      2: { f12: 'bad', f13: 1, f14: '坏行' },
    },
  },
} as const;

describe('指数成分股', () => {
  it('按 6 位指数代码取名单；坏行跳过，市场标记保留', async () => {
    const fake = fakePort(() => ({ body: INDEX_CONSTITUENTS_FIXTURE }));
    const payload = await read(
      providerOf(INDEX_CONSTITUENTS_DATASET),
      { index: '000300' },
      fake.port,
    ) as { index: string; rows: Array<{ code: string; name: string; market?: number }> };
    expect(fake.urls[0]).toContain('spt=11');
    expect(fake.urls[0]).toContain('secid=1.000300');
    expect(payload).toEqual({
      index: '000300',
      rows: [
        { code: '600519', name: '贵州茅台', market: 1 },
        { code: '000001', name: '平安银行', market: 0 },
      ],
    });
  });

  it('399 开头的指数走深市 secid', async () => {
    const fake = fakePort(() => ({ body: { rc: 0, data: { total: 0, diff: {} } } }));
    await read(providerOf(INDEX_CONSTITUENTS_DATASET), { index: '399006' }, fake.port);
    expect(fake.urls[0]).toContain('secid=0.399006');
  });

  it('不被覆盖是 not-covered；total=0 才是空名单；坏参数是 bad-args', async () => {
    await expect(read(
      providerOf(INDEX_CONSTITUENTS_DATASET),
      { index: '999999' },
      fakePort(() => ({ body: { rc: 0, data: null } })).port,
    )).rejects.toMatchObject({ code: 'not-covered' });

    const empty = fakePort(() => ({ body: { rc: 0, data: { total: 0, diff: {} } } }));
    const payload = await read(
      providerOf(INDEX_CONSTITUENTS_DATASET),
      { index: '000001' },
      empty.port,
    ) as { rows: unknown[] };
    expect(payload.rows).toEqual([]);

    await expect(read(
      providerOf(INDEX_CONSTITUENTS_DATASET),
      { index: 'abc' },
      fakePort().port,
    )).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('429 折成 rate-limited，5xx 折成 upstream-error', async () => {
    await expect(read(
      providerOf(INDEX_CONSTITUENTS_DATASET),
      { index: '000300' },
      fakePort(() => ({ status: 429 })).port,
    )).rejects.toMatchObject({ code: 'rate-limited' });
    await expect(read(
      providerOf(INDEX_CONSTITUENTS_DATASET),
      { index: '000300' },
      fakePort(() => ({ status: 503 })).port,
    )).rejects.toMatchObject({ code: 'upstream-error' });
  });
});


/** `slist` 的板块成员（`secid=90.<BK>`）。 */
const BOARD_MEMBERS_FIXTURE = {
  rc: 0,
  data: {
    total: 2,
    diff: {
      0: { f12: '601288', f13: 1, f14: '农业银行' },
      1: { f12: '000001', f13: 0, f14: '平安银行' },
    },
  },
} as const;

describe('板块成员', () => {
  it('按 BK 代码取成员，走 90.<BK> 的 secid', async () => {
    const fake = fakePort(() => ({ body: BOARD_MEMBERS_FIXTURE }));
    const payload = await read(
      providerOf(BOARD_MEMBERS_DATASET),
      { board: 'bk0475' },
      fake.port,
    ) as { board: string; rows: Array<{ code: string; name: string; market?: number }> };
    expect(fake.urls[0]).toContain('secid=90.BK0475');
    expect(fake.urls[0]).toContain('spt=11');
    expect(payload).toEqual({
      board: 'BK0475',
      rows: [
        { code: '601288', name: '农业银行', market: 1 },
        { code: '000001', name: '平安银行', market: 0 },
      ],
    });
  });

  it('非 BK 代码是 bad-args；data:null 是 not-covered', async () => {
    await expect(read(
      providerOf(BOARD_MEMBERS_DATASET),
      { board: '600519' },
      fakePort().port,
    )).rejects.toMatchObject({ code: 'bad-args' });
    await expect(read(
      providerOf(BOARD_MEMBERS_DATASET),
      { board: 'BK9999' },
      fakePort(() => ({ body: { rc: 0, data: null } })).port,
    )).rejects.toMatchObject({ code: 'not-covered' });
  });
});


/** 个股所属板块：`slist spt=3`。 */
const STOCK_SECTORS_FIXTURE = {
  rc: 0,
  data: {
    total: 2,
    diff: {
      0: { f12: 'BK0475', f14: '银行Ⅱ', f2: 1234.5, f3: 1.23 },
      1: { f12: 'BK0896', f14: '白酒', f2: 2345.6, f3: -0.45 },
      2: { f12: '600519', f14: '不是板块', f2: 1, f3: 2 },
    },
  },
} as const;

describe('个股所属板块', () => {
  it('按 venue 推 secid，只保留 BK 行，带价格/涨跌幅', async () => {
    const fake = fakePort(() => ({ body: STOCK_SECTORS_FIXTURE }));
    const payload = await read(
      providerOf(STOCK_SECTORS_DATASET),
      { venue: 'eastmoney.sh.stock', ticker: '600519' },
      fake.port,
    );
    expect(fake.urls[0]).toContain('secid=1.600519');
    expect(fake.urls[0]).toContain('spt=3');
    expect(payload).toEqual({
      venue: 'eastmoney.sh.stock',
      ticker: '600519',
      sectors: [
        { code: 'BK0475', name: '银行Ⅱ', price: 1234.5, changePct: 1.23 },
        { code: 'BK0896', name: '白酒', price: 2345.6, changePct: -0.45 },
      ],
    });
  });

  it('深市走 0. 前缀；别的 venue 由东财自己按代码段认交易所', async () => {
    const fake = fakePort(() => ({ body: { rc: 0, data: { total: 0, diff: {} } } }));
    await read(providerOf(STOCK_SECTORS_DATASET), { venue: 'eastmoney.sz.stock', ticker: '000001' }, fake.port);
    expect(fake.urls[0]).toContain('secid=0.000001');

    // 详情页的 target 是 `tencent:600519`：调用方不再需要先拼一个东财 venue。
    await read(providerOf(STOCK_SECTORS_DATASET), { venue: 'tencent', ticker: '600519' }, fake.port);
    expect(fake.urls[1]).toContain('secid=1.600519');
    // 带交易所前缀的写法也认。
    await read(providerOf(STOCK_SECTORS_DATASET), { venue: 'szse', ticker: 'sh600519' }, fake.port);
    expect(fake.urls[2]).toContain('secid=1.600519');

    // 不是 A 股代码就没有交易所轴，如实报 bad-args。
    await expect(read(
      providerOf(STOCK_SECTORS_DATASET),
      { venue: 'tencent', ticker: 'AAPL' },
      fake.port,
    )).rejects.toMatchObject({ code: 'bad-args' });
  });
});


/** 资金流日线。 */
const FUND_FLOW_FIXTURE = {
  rc: 0,
  data: {
    code: '600519',
    market: 1,
    name: '贵州茅台',
    klines: [
      '2026-11-18,-251864592.0,-342723.0,252207312.0,-43678304.0,-208186288.0,-5.84,-0.01,5.84,-1.01,-4.82,1442.66,-1.03,0.00,0.00',
      '2026-11-19,26182688.0,-718320.0,-25464352.0,3193104.0,22989584.0,0.42,-0.01,-0.41,0.05,0.37,1460.21,1.22,0.00,0.00',
    ],
  },
} as const;

describe('个股资金流', () => {
  it('解析日线，summary 取最后一天', async () => {
    const fake = fakePort(() => ({ body: FUND_FLOW_FIXTURE }));
    const payload = await read(
      providerOf(STOCK_FUND_FLOW_DATASET),
      { venue: 'eastmoney.sh.stock', ticker: '600519', days: 30 },
      fake.port,
    );
    expect(fake.urls[0]).toContain('/api/qt/stock/fflow/daykline/get');
    expect(fake.urls[0]).toContain('secid=1.600519');
    expect(fake.urls[0]).toContain('lmt=30');
    expect(payload).toMatchObject({
      venue: 'eastmoney.sh.stock',
      ticker: '600519',
      summary: { date: '2026-11-19', mainNet: 26182688, mainPct: 0.42 },
    });
    expect((payload as { points: unknown[] }).points).toHaveLength(2);
  });

  it('data:null 是 not-covered', async () => {
    await expect(read(
      providerOf(STOCK_FUND_FLOW_DATASET),
      { venue: 'eastmoney.sh.stock', ticker: '600519' },
      fakePort(() => ({ body: { rc: 0, data: null } })).port,
    )).rejects.toMatchObject({ code: 'not-covered' });
  });
});


/** 研报。 */
const RESEARCH_FIXTURE = {
  hits: 2,
  data: [
    { infoCode: 'AP1', title: '利润略超预期', orgSName: '中邮证券', publishDate: '2026-11-19 00:00:00.000', emRatingName: '买入' },
    { infoCode: 'AP2', title: '渠道改革继续', orgSName: '招商证券', publishDate: '2026-11-10 00:00:00.000', emRatingName: '增持' },
  ],
} as const;

describe('个股研报', () => {
  it('按代码取标题/机构/评级/日期，并给站内链接', async () => {
    const fake = fakePort(() => ({ body: RESEARCH_FIXTURE }));
    const payload = await read(
      providerOf(STOCK_RESEARCH_DATASET),
      { venue: 'eastmoney.sh.stock', ticker: '600519', limit: 5 },
      fake.port,
    );
    expect(fake.urls[0]).toContain('/report/list?');
    expect(fake.urls[0]).toContain('qType=0');
    expect(fake.urls[0]).toContain('code=600519');
    expect(fake.urls[0]).toContain('pageSize=5');
    expect(payload).toMatchObject({ venue: 'eastmoney.sh.stock', ticker: '600519', hits: 2 });
    expect((payload as { items: unknown[] }).items).toEqual([
      {
        id: 'AP1', title: '利润略超预期', org: '中邮证券', publishedAt: '2026-11-19', rating: '买入',
        url: 'https://data.eastmoney.com/report/zw_stock.jshtml?infocode=AP1',
      },
      {
        id: 'AP2', title: '渠道改革继续', org: '招商证券', publishedAt: '2026-11-10', rating: '增持',
        url: 'https://data.eastmoney.com/report/zw_stock.jshtml?infocode=AP2',
      },
    ]);
  });

  it('带出一致预期 EPS（当年 / 明年 / 后年）', async () => {
    const payload = await read(
      providerOf(STOCK_RESEARCH_DATASET),
      { venue: 'eastmoney.sh.stock', ticker: '600519' },
      fakePort(() => ({
        body: {
          hits: 1,
          data: [{
            infoCode: 'AP3', title: '盈利预测', orgSName: '中金公司', publishDate: '2026-11-20 00:00:00',
            emRatingName: '买入', predictThisYearEps: 68.5, predictNextYearEps: 75.2, predictNextTwoYearEps: null,
          }],
        },
      })).port,
    ) as { items: Array<Record<string, unknown>> };
    expect(payload.items[0]).toMatchObject({ epsThisYear: 68.5, epsNextYear: 75.2 });
    expect(payload.items[0]).not.toHaveProperty('epsNextTwoYears');
  });

  it('空数组是空表；data:null 是 not-covered', async () => {
    expect(await read(
      providerOf(STOCK_RESEARCH_DATASET),
      { venue: 'eastmoney.sh.stock', ticker: '600519' },
      fakePort(() => ({ body: { hits: 0, data: [] } })).port,
    )).toMatchObject({ items: [] });
    await expect(read(
      providerOf(STOCK_RESEARCH_DATASET),
      { venue: 'eastmoney.sh.stock', ticker: '600519' },
      fakePort(() => ({ body: { data: null } })).port,
    )).rejects.toMatchObject({ code: 'not-covered' });
  });
});


/** 资金与股东：五段各一条。 */
const OWNERSHIP_ROWS: Record<string, unknown[]> = {
  RPT_DAILYBILLBOARD_DETAILSNEW: [
    { TRADE_DATE: '2026-11-18 00:00:00', EXPLANATION: '日涨幅偏离值达7%', BILLBOARD_NET_AMT: 12345678, TURNOVERRATE: 4.5 },
  ],
  RPTA_WEB_RZRQ_GGMX: [
    { DATE: '2026-11-19 00:00:00', RZYE: 1000000, RQYE: 200000, RZRQYE: 1200000 },
  ],
  RPT_HOLDERNUMLATEST: [
    { END_DATE: '2026-09-30 00:00:00', HOLDER_NUM: 120000, HOLDER_NUM_RATIO: -3.2, AVG_FREE_SHARES: 8000 },
  ],
  RPT_SHAREBONUS_DET: [
    { EX_DIVIDEND_DATE: '2026-06-20 00:00:00', PRETAX_BONUS_RMB: 23.8, TRANSFER_RATIO: 0, BONUS_RATIO: 0, ASSIGN_PROGRESS: '实施' },
  ],
  RPT_DATA_BLOCKTRADE: [
    { TRADE_DATE: '2026-11-15 00:00:00', DEAL_PRICE: 1400, CLOSE_PRICE: 1380, DEAL_VOLUME: 1000, DEAL_AMT: 1400000, BUYER_NAME: '机构专用', SELLER_NAME: '营业部' },
  ],
};

function ownershipPort(failReport?: string): EgressPort {
  return {
    async fetchJson(url: string) {
      const report = Object.keys(OWNERSHIP_ROWS).find((one) => url.includes(one));
      if (report === undefined) return { status: 200, body: { success: true, result: { data: [] } } };
      if (failReport === report) return { status: 500, body: undefined };
      return { status: 200, body: { success: true, result: { data: OWNERSHIP_ROWS[report] } } };
    },
  };
}

describe('个股资金与股东', () => {
  it('五段并行，各自归一化', async () => {
    const payload = await read(
      providerOf(STOCK_OWNERSHIP_DATASET),
      { venue: 'eastmoney.sh.stock', ticker: '600519' },
      ownershipPort(),
    ) as {
      sections: Record<string, { status: string; rows: Array<Record<string, unknown>> }>;
    };
    expect(payload.sections['dragonTiger']?.rows[0]).toMatchObject({ date: '2026-11-18', netBuy: 12345678 });
    expect(payload.sections['margin']?.rows[0]).toMatchObject({ date: '2026-11-19', totalBalance: 1200000 });
    expect(payload.sections['holders']?.rows[0]).toMatchObject({ holderNum: 120000, changeRatio: -3.2 });
    expect(payload.sections['dividends']?.rows[0]).toMatchObject({ bonusRmb: 23.8, plan: '实施' });
    expect(payload.sections['blockTrades']?.rows[0]).toMatchObject({ price: 1400, premiumPct: 1.45 });
  });

  it('单段 5xx 只让该段 error，其它段仍 ready', async () => {
    const payload = await read(
      providerOf(STOCK_OWNERSHIP_DATASET),
      { venue: 'eastmoney.sh.stock', ticker: '600519' },
      ownershipPort('RPT_HOLDERNUMLATEST'),
    ) as { sections: Record<string, { status: string }> };
    expect(payload.sections['holders']?.status).toBe('error');
    expect(payload.sections['dragonTiger']?.status).toBe('ready');
  });
});


/** ETF 持仓：天天基金 F10 的 JS 包 HTML。 */
const ETF_HOLDINGS_TEXT = 'var apidata={ content:"<div><h4>截止至：<font class=\'px12\'>2026-09-30</font></h4><table><tr><th>序号</th><th>股票代码</th><th>股票名称</th><th>占净值比例</th></tr><tr><td>1</td><td><a href=\'x\'>600519</a></td><td><a href=\'x\'>贵州茅台</a></td><td>9.12%</td></tr><tr><td>2</td><td><a href=\'x\'>000001</a></td><td><a href=\'x\'>平安银行</a></td><td>4.50%</td></tr></table></div>",arryear:[2026]};';

describe('ETF 持仓', () => {
  it('从 F10 HTML 解析代码/名称/权重/截止日', async () => {
    const fake = fakePort(() => ({ body: ETF_HOLDINGS_TEXT }));
    const payload = await read(
      providerOf(ETF_HOLDINGS_DATASET),
      { venue: 'eastmoney.sh.etf', ticker: '510050' },
      fake.port,
    );
    expect(fake.urls[0]).toContain('type=jjcc');
    expect(fake.urls[0]).toContain('code=510050');
    expect(payload).toEqual({
      venue: 'eastmoney.sh.etf',
      ticker: '510050',
      asOf: '2026-09-30',
      rows: [
        { code: '600519', name: '贵州茅台', weightPercent: 9.12 },
        { code: '000001', name: '平安银行', weightPercent: 4.5 },
      ],
    });
  });
});


describe('eastmoney:index-quotes', () => {
  const NOW = Date.UTC(2026, 10, 20, 2, 0, 0); // 2026-11-20 10:00 北京时间
  const FIXTURE = {
    rc: 0,
    data: {
      total: 4,
      diff: [
        { f2: 3534.83, f3: -1.2, f4: -43, f6: 6.5e11, f12: '000001', f15: 3580, f16: 3520, f17: 3570, f18: 3578, f124: NOW / 1000 },
        { f2: 10800.5, f3: 0.4, f4: 43, f6: 8.1e11, f12: '399001', f15: 10850, f16: 10720, f17: 10760, f18: 10757, f124: NOW / 1000 },
        { f2: 2200.1, f3: 0.8, f4: 17.5, f6: 3.2e11, f12: '399006', f15: 2210, f16: 2180, f17: 2190, f18: 2182.6, f124: NOW / 1000 },
        { f2: 900.2, f3: -0.3, f4: -2.7, f6: 1.1e11, f12: '000680', f15: 905, f16: 895, f17: 902, f18: 902.9, f124: NOW / 1000 },
      ],
    },
  };

  it('四个指数一次 ulist；载荷与腾讯场景契约同义', async () => {
    const { port, urls } = fakePort(() => ({ body: FIXTURE }));
    const payload = await read(providerOf(INDEX_QUOTES_DATASET, { now: () => NOW }), {}, port) as {
      marketStatus: string;
      quotes: Array<Record<string, unknown>>;
      unavailable: string[];
    };
    expect(payload.marketStatus).toBe('trading');
    expect(payload.unavailable).toEqual([]);
    expect(payload.quotes).toHaveLength(4);
    expect(payload.quotes[0]).toMatchObject({
      id: 'sse', ticker: '000001', price: 3534.83, previousClose: 3578,
      open: 3570, high: 3580, low: 3520, change: -43, changePct: -1.2,
      marketTime: '2026-11-20 10:00:00',
    });
    const url = new URL(urls[0]!);
    expect(url.pathname).toBe('/api/qt/ulist.np/get');
    expect(url.searchParams.get('secids')).toBe('1.000001,0.399001,0.399006,1.000680');
    expect(url.searchParams.get('fields')).toBe('f2,f3,f4,f6,f12,f15,f16,f17,f18,f124');
  });

  it('缺行只记 unavailable；全缺才抛', async () => {
    const partial = fakePort(() => ({ body: { rc: 0, data: { diff: [FIXTURE.data.diff[0]] } } }));
    const payload = await read(providerOf(INDEX_QUOTES_DATASET, { now: () => NOW }), {}, partial.port) as {
      quotes: unknown[]; unavailable: string[];
    };
    expect(payload.quotes).toHaveLength(1);
    expect(payload.unavailable).toEqual(['szse', 'chinext', 'star50']);

    const empty = fakePort(() => ({ body: { rc: 0, data: { diff: [] } } }));
    await expect(read(providerOf(INDEX_QUOTES_DATASET, { now: () => NOW }), {}, empty.port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('行情时间不是今天时状态为 closed', async () => {
    const old = { ...FIXTURE, data: { ...FIXTURE.data, diff: FIXTURE.data.diff.map((row) => ({ ...row, f124: NOW / 1000 - 86400 })) } };
    const { port } = fakePort(() => ({ body: old }));
    const payload = await read(
      providerOf(INDEX_QUOTES_DATASET, { now: () => NOW }),
      {},
      port,
    ) as { marketStatus: string };
    expect(payload.marketStatus).toBe('closed');
  });
});


describe('eastmoney:hk-movers / us-movers', () => {
  const OVERSEAS = {
    rc: 0,
    data: {
      diff: [
        { f2: 344, f3: -1.26, f12: '00700', f13: 116, f14: '腾讯控股' },
        { f2: 0.42, f3: 12.5, f12: '02800', f13: 116, f14: '盈富基金' },
        { f2: 1, f3: 1, f12: '--', f14: '坏代码' },
        { f2: null, f3: 1, f12: '09988', f14: '没有价格' },
      ],
    },
  } as const;

  it('港股：两次 clist（涨幅 / 跌幅），市场过滤是 m:116，坏行丢掉', async () => {
    const { port, urls } = fakePort(() => ({ body: OVERSEAS }));
    const payload = await read(providerOf(HK_MOVERS_DATASET), { limit: 5 }, port) as {
      gainers: Array<{ code: string; name: string; price: number; changePct: number; market?: number }>;
      losers: unknown[];
      unavailable: string[];
    };
    expect(payload.unavailable).toEqual([]);
    expect(payload.gainers).toEqual([
      { code: '00700', name: '腾讯控股', price: 344, changePct: -1.26, market: 116 },
      { code: '02800', name: '盈富基金', price: 0.42, changePct: 12.5, market: 116 },
    ]);
    expect(payload.losers).toHaveLength(2);
    expect(urls).toHaveLength(2);
    for (const raw of urls) {
      const url = new URL(raw);
      expect(url.searchParams.get('fs')).toBe('m:116');
      expect(url.searchParams.get('fid')).toBe('f3');
      expect(url.searchParams.get('fields')?.split(',')).toEqual(['f2', 'f3', 'f12', 'f13', 'f14']);
    }
    expect(urls.map((raw) => new URL(raw).searchParams.get('po'))).toEqual(['1', '0']);
  });

  it('美股：市场过滤是三个交易所；limit 夹到 1–50、缺省 10', async () => {
    const { port, urls } = fakePort(() => ({ body: OVERSEAS }));
    await read(providerOf(US_MOVERS_DATASET), { limit: 999 }, port);
    const url = new URL(urls[0]!);
    expect(url.searchParams.get('fs')).toBe('m:105,m:106,m:107');
    expect(url.searchParams.get('pz')).toBe('50');
    await read(providerOf(US_MOVERS_DATASET), {}, port);
    expect(new URL(urls[2]!).searchParams.get('pz')).toBe('10');
  });

  it('两张榜都失败才抛错；只失败一张时另一张照常返回并记 unavailable', async () => {
    let n = 0;
    const { port } = fakePort(() => {
      n += 1;
      // 400 不触发镜像重试，正好只坏第一张榜。
      return n === 1 ? { status: 400, body: {} } : { body: OVERSEAS };
    });
    const payload = await read(providerOf(HK_MOVERS_DATASET), {}, port) as {
      gainers: unknown[]; losers: unknown[]; unavailable: string[];
    };
    expect(payload.unavailable).toEqual(['gainers']);
    expect(payload.gainers).toEqual([]);
    expect(payload.losers).toHaveLength(2);
  });
});

/** `push2 clist` 的风险警示板响应；`f13` 1 = 沪、0 = 深。 */
const ST_RISK_FIXTURE = {
  rc: 0,
  data: {
    total: 2,
    diff: [
      { f2: 3.21, f3: -1.2, f12: '600001', f13: 1, f14: '*ST沪市' },
      { f2: 1.05, f3: 4.9, f12: '000002', f13: 0, f14: 'ST深市' },
    ],
  },
} as const;

/** 北交所全表：一条 ST、一条正常（正常的必须被筛掉）。 */
const BJ_ALL_FIXTURE = {
  rc: 0,
  data: {
    total: 2,
    diff: [
      { f2: 10.1, f3: 2.0, f12: '920001', f13: 0, f14: '*ST北交' },
      { f2: 5.0, f3: 1.0, f12: '920002', f13: 0, f14: '北交正常' },
    ],
  },
} as const;

/** `RPT_LIFT_STAGE`：一行在窗口内、一行在窗口外。 */
const LOCKUP_FIXTURE = {
  success: true,
  result: {
    count: 2,
    data: [
      {
        SECURITY_CODE: '301568', SECURITY_NAME_ABBR: '思泰克', FREE_DATE: '2026-12-05 00:00:00',
        FREE_SHARES_TYPE: '首发原股东限售股份', FREE_SHARES: 6337.545,
        ABLE_FREE_SHARES: 5069.8248, FREE_RATIO: 0.3501, TOTAL_RATIO: 0.1592,
        LIFT_MARKET_CAP: 68302.879184,
      },
      {
        SECURITY_CODE: '600268', SECURITY_NAME_ABBR: '国电南自', FREE_DATE: '2027-06-01 00:00:00',
        FREE_SHARES_TYPE: '股权激励限售股份', FREE_SHARES: 1015, TOTAL_RATIO: 0.001,
      },
    ],
  },
} as const;

/** `RPT_DAILYBILLBOARD_DETAILSNEW`：含可转债（12 开头）与同一只票的重复原因。 */
const LHB_FIXTURE = {
  success: true,
  result: {
    count: 4,
    data: [
      {
        SECURITY_CODE: '300502', SECURITY_NAME_ABBR: '新易盛', EXPLANATION: '日涨幅达到15%',
        BILLBOARD_NET_AMT: 6.278e8, BILLBOARD_BUY_AMT: 9e8, BILLBOARD_SELL_AMT: 2.72e8,
        CLOSE_PRICE: 120.5, CHANGE_RATE: 16.2, TURNOVERRATE: 8.1,
      },
      {
        SECURITY_CODE: '300502', SECURITY_NAME_ABBR: '新易盛', EXPLANATION: '日涨幅达到15%',
        BILLBOARD_NET_AMT: 6.278e8,
      },
      {
        SECURITY_CODE: '123255', SECURITY_NAME_ABBR: '鼎龙转债', EXPLANATION: '日涨幅达到15%的前5只可转债',
        BILLBOARD_NET_AMT: 7.2e7,
      },
      {
        SECURITY_CODE: '900901', SECURITY_NAME_ABBR: '云赛B股', EXPLANATION: '日跌幅达到7%',
        BILLBOARD_NET_AMT: -1e7,
      },
    ],
  },
} as const;

describe('eastmoney:st-risk', () => {
  it('沪深风险警示板 + 北交所按名称筛，count 是筛后规模', async () => {
    const { port } = fakePort((url) => ({
      body: url.includes('t:81') ? BJ_ALL_FIXTURE : ST_RISK_FIXTURE,
    }));
    const payload = await read(providerOf(ST_RISK_DATASET), {}, port) as {
      count: number;
      rows: Array<{ ticker: string; market: string; price?: number; changePct?: number }>;
    };
    expect(payload.count).toBe(3);
    expect(payload.rows.map((one) => `${one.market}:${one.ticker}`).sort())
      .toEqual(['bj:920001', 'sh:600001', 'sz:000002']);
    const bj = payload.rows.find((one) => one.market === 'bj');
    expect(bj).toMatchObject({ ticker: '920001', price: 10.1, changePct: 2 });
  });

  it('limit 只截行数，count 不跟着变；主板为空是 upstream-error（不是「今天没 ST」）', async () => {
    const { port } = fakePort((url) => ({ body: url.includes('t:81') ? BJ_ALL_FIXTURE : ST_RISK_FIXTURE }));
    const limited = await read(providerOf(ST_RISK_DATASET), { limit: 1 }, port) as {
      count: number; rows: unknown[];
    };
    expect(limited.count).toBe(3);
    expect(limited.rows).toHaveLength(1);
    const empty = fakePort(() => ({ body: { rc: 0, data: { total: 0, diff: [] } } })).port;
    await expect(read(providerOf(ST_RISK_DATASET), {}, empty))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('风险警示板返回上千行时按过滤失效报错（不把全市场画成 ST）', async () => {
    const flood = Array.from({ length: 901 }, (_, index) => ({
      f2: 10, f3: 0, f12: String(600000 + index), f13: 1, f14: '普通股',
    }));
    const { port } = fakePort((url) => ({
      body: url.includes('t:81')
        ? BJ_ALL_FIXTURE
        : { rc: 0, data: { total: flood.length, diff: flood } },
    }));
    await expect(read(providerOf(ST_RISK_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('eastmoney:lockup', () => {
  it('按窗口过滤，万股折成股、占比折成百分数', async () => {
    const port = fakePort((url) => {
      expect(url).toContain('RPT_LIFT_STAGE');
      expect(url).toContain('sortTypes=1');
      return { body: LOCKUP_FIXTURE };
    });
    const provider = providerOf(LOCKUP_DATASET, {
      now: () => Date.parse('2026-11-28T10:00:00+08:00'),
    });
    const payload = await read(provider, { days: 30 }, port.port) as {
      from: string; to: string; count: number;
      rows: Array<{ ticker: string; date: string; shares?: number; ratioPct?: number; marketCap?: number }>;
    };
    expect(payload.from).toBe('2026-11-28');
    expect(payload.to).toBe('2026-12-28');
    expect(payload.count).toBe(1);
    expect(payload.rows[0]).toMatchObject({
      ticker: '301568',
      date: '2026-12-05',
      shares: 63375450,
      ratioPct: 15.92,
    });
    expect(payload.rows[0]?.marketCap).toBeCloseTo(683028791.84, 0);
  });

  it('days 越界是 bad-args', async () => {
    const { port } = fakePort(() => ({ body: LOCKUP_FIXTURE }));
    await expect(read(providerOf(LOCKUP_DATASET), { days: 0 }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(read(providerOf(LOCKUP_DATASET), { days: 400 }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('eastmoney:lhb', () => {
  it('缺省问最近交易日；剔除可转债/B 股，重复原因只留一条', async () => {
    const urls: string[] = [];
    const { port } = fakePort((url) => {
      urls.push(url);
      if (url.includes('pageSize=1')) {
        return { body: { success: true, result: { count: 271933, data: [{ TRADE_DATE: '2026-11-27 00:00:00' }] } } };
      }
      return { body: LHB_FIXTURE };
    });
    const payload = await read(providerOf(LHB_DATASET), {}, port) as {
      date: string; count: number; rows: Array<{ ticker: string; netBuy: number }>;
    };
    expect(payload.date).toBe('2026-11-27');
    expect(urls.some((url) => url.includes('TRADE_DATE'))).toBe(true);
    expect(payload.count).toBe(1);
    expect(payload.rows[0]).toMatchObject({ ticker: '300502', netBuy: 6.278e8 });
  });

  it('给了 date 只发一次查询；格式错是 bad-args', async () => {
    const urls: string[] = [];
    const { port } = fakePort((url) => {
      urls.push(url);
      return { body: LHB_FIXTURE };
    });
    const payload = await read(providerOf(LHB_DATASET), { date: '2026-11-27' }, port) as { date: string };
    expect(payload.date).toBe('2026-11-27');
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('2026-11-27');
    await expect(read(providerOf(LHB_DATASET), { date: '20261127' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });

  it('最近交易日取不到时是 upstream-error', async () => {
    const { port } = fakePort(() => ({ body: { success: true, result: { count: 0, data: [] } } }));
    await expect(read(providerOf(LHB_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

/** 重点监控名单：顶层数组，`MARKET` 是 `1`/`0`/`B`。 */
const MONITOR_ROWS = [
  { MARKET: '1', STKNAME: '*ST沪市', VALIDATESTARTDATE: '2026-11-30', VALIDATEENDDATE: '2026-12-04', STKCODE: '600001' },
  { MARKET: 'B', STKNAME: '*ST北交', VALIDATESTARTDATE: '2026-11-30', VALIDATEENDDATE: '2026-12-04', STKCODE: '920575' },
  { MARKET: '9', STKNAME: '认不出的市场', VALIDATESTARTDATE: '2026-11-30', VALIDATEENDDATE: '2026-12-04', STKCODE: '000002' },
  { MARKET: '0', STKNAME: '已过期标的', VALIDATESTARTDATE: '2026-10-01', VALIDATEENDDATE: '2026-10-10', STKCODE: '300001' },
] as const;

describe('eastmoney:monitor', () => {
  it('只留窗口内的；市场号认不出给 other；all 连过期的一起给', async () => {
    const { port } = fakePort(() => ({ body: MONITOR_ROWS }));
    const provider = providerOf(MONITOR_DATASET, {
      now: () => Date.parse('2026-11-28T10:00:00+08:00'),
    });
    const active = await read(provider, {}, port) as {
      count: number; rows: Array<{ ticker: string; market: string }>;
    };
    expect(active.count).toBe(3);
    expect(active.rows.map((one) => one.market).sort()).toEqual(['bj', 'other', 'sh']);
    expect(active.rows.some((one) => one.ticker === '300001')).toBe(false);
    const all = await read(provider, { all: true }, port) as { count: number };
    expect(all.count).toBe(4);
  });

  it('一行都解析不出时是 upstream-error（不是「今天没有监控」）', async () => {
    const { port } = fakePort(() => ({ body: [{ FOO: 'bar' }] }));
    await expect(read(providerOf(MONITOR_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

/** 异动池：`s` 是板块码（1 主板 / 4 创业板 / 5 科创板），`e` 是规则码。 */
const ANOMALY_BODY = {
  result: 0,
  msg: '',
  date: 20261127,
  pages: 1,
  data: [
    { m: 1, c: '603324', n: '盛剑科技', s: 1, e: 4, x: 97.46, d: 9, a: 5.35, o: 2 },
    { m: 1, c: '600001', n: '主板次数类', s: 1, e: 1, x: 12.3, d: 10, a: 3.1, o: 2 },
    { m: 0, c: '920090', n: '*ST北交', s: 8, e: 8, x: -20.5, d: 10, a: -4.2, o: 1 },
  ],
} as const;

describe('eastmoney:anomaly', () => {
  it('解析统计日与逐条异动；次数类规则带文字，累计偏离档只给代码', async () => {
    const { port, urls } = fakePort(() => ({ body: ANOMALY_BODY }));
    const payload = await read(providerOf(ANOMALY_DATASET), {}, port) as {
      date: string; count: number;
      rows: Array<{ ticker: string; market: string; ruleCode?: number; ruleText?: string; deviation?: number; days?: number }>;
    };
    expect(payload.date).toBe('2026-11-27');
    expect(payload.count).toBe(3);
    expect(urls[0]).toContain('team=h5');
    const main = payload.rows.find((one) => one.ticker === '603324');
    expect(main).toMatchObject({ market: 'sh', ruleCode: 4, deviation: 97.46, days: 9 });
    // 4–7 是累计偏离档，科创板用更严阈值：贴阈值文字会说错，所以不给文字。
    expect(main?.ruleText).toBeUndefined();
    expect(payload.rows.find((one) => one.ticker === '600001')?.ruleText).toContain('4 次');
    expect(payload.rows.find((one) => one.ticker === '920090')?.market).toBe('bj');
  });

  it('缺 team 时上游回 result=1001：抛错，不当作「今天没有异动」', async () => {
    const { port } = fakePort(() => ({ body: { result: 1001, msg: 'unknow team' } }));
    await expect(read(providerOf(ANOMALY_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('没有统计日 / data 不是行集合都抛', async () => {
    for (const body of [{ result: 0, data: [] }, { result: 0, date: 20261127, data: {} }]) {
      const { port } = fakePort(() => ({ body }));
      await expect(read(providerOf(ANOMALY_DATASET), {}, port))
        .rejects.toMatchObject({ code: 'upstream-error' });
    }
  });
});

/** 新股日历：`ONLINE_ISSUE_LWR` 已经是百分数。 */
const IPO_ROWS = [
  {
    SECURITY_CODE: '301661', SECURITY_NAME: '猎奇智能', APPLY_DATE: '2026-11-26 00:00:00',
    BALLOT_NUM_DATE: '2026-11-30 00:00:00', MARKET: '深交所创业板', MARKET_TYPE_NEW: '深交所其他',
    ISSUE_PRICE: 97.53, ONLINE_ISSUE_LWR: 0.0181, LD_CLOSE_CHANGE: null,
  },
  {
    SECURITY_CODE: '920319', SECURITY_NAME: '天广实', APPLY_DATE: '2026-12-02 00:00:00',
    MARKET: null, MARKET_TYPE_NEW: '北交所', ISSUE_PRICE: null,
  },
  {
    SECURITY_CODE: '600000', SECURITY_NAME: '早于窗口', APPLY_DATE: '2026-11-01 00:00:00',
  },
] as const;

describe('eastmoney:ipo-calendar', () => {
  it('按申购日升序、窗口外的滤掉；定价前没有发行价，中签率原样是百分数', async () => {
    const { port, urls } = fakePort(() => ({
      body: { success: true, code: 0, result: { count: IPO_ROWS.length, data: IPO_ROWS } },
    }));
    const payload = await read(providerOf(IPO_DATASET), { from: '2026-11-26' }, port) as {
      from: string; count: number;
      rows: Array<{ ticker: string; board?: string; issuePrice?: number; winRatePct?: number }>;
    };
    expect(payload.from).toBe('2026-11-26');
    expect(payload.count).toBe(2);
    expect(urls[0]).toContain("APPLY_DATE%3E%3D%272026-11-26%27");
    expect(payload.rows[0]).toMatchObject({
      ticker: '301661', board: '深交所创业板', issuePrice: 97.53, winRatePct: 0.0181,
    });
    expect(payload.rows[1]).toMatchObject({ ticker: '920319', board: '北交所' });
    expect(payload.rows[1]?.issuePrice).toBeUndefined();
  });

  it('from 格式错是 bad-args；数据中心 9201 是空表而不是失败', async () => {
    const { port } = fakePort(() => ({ body: {} }));
    await expect(read(providerOf(IPO_DATASET), { from: '20261126' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    const empty = fakePort(() => ({
      body: { success: false, code: 9201, message: '返回数据为空', result: null },
    })).port;
    await expect(read(providerOf(IPO_DATASET), {}, empty))
      .resolves.toMatchObject({ count: 0, rows: [] });
  });
});

/** 人气榜：上游只给 `sc`/`rk`/`hisRc`，名称与价格靠 `ulist` 补。 */
const HOT_RANK_BODY = {
  code: 0,
  data: [
    { sc: 'SZ002242', rk: 1, rc: 0, hisRc: 2 },
    { sc: 'SH600519', rk: 2, rc: 0, hisRc: -1 },
  ],
} as const;

describe('eastmoney:hot-rank', () => {
  it('补全后带名称/价格；名次变化与涨跌幅都上色用的原值', async () => {
    const { port, urls } = fakePort((url) => {
      if (url.includes('ulist.np')) {
        return {
          body: {
            rc: 0,
            data: {
              total: 2,
              diff: [
                { f12: '002242', f14: '九阳股份', f2: 12.3, f3: -1.2 },
                { f12: '600519', f14: '贵州茅台', f2: 1472.36, f3: 0.23 },
              ],
            },
          },
        };
      }
      return { body: HOT_RANK_BODY };
    });
    const payload = await read(providerOf(HOT_RANK_DATASET), {}, port) as {
      count: number; enriched: boolean;
      rows: Array<{ ticker: string; name?: string; rank: number; rankChange?: number; price?: number }>;
    };
    expect(payload.count).toBe(2);
    expect(payload.enriched).toBe(true);
    expect(payload.rows[0]).toMatchObject({ ticker: '002242', name: '九阳股份', rank: 1, rankChange: 2, price: 12.3 });
    expect(urls.some((url) => url.includes('getAllCurrentList'))).toBe(true);
  });

  it('补全失败只降级成「没有名称」，排名照给', async () => {
    const { port } = fakePort((url) => {
      if (url.includes('ulist.np')) return { status: 500, body: {} };
      return { body: HOT_RANK_BODY };
    });
    const payload = await read(providerOf(HOT_RANK_DATASET), {}, port) as {
      enriched: boolean; rows: Array<{ ticker: string; name?: string }>;
    };
    expect(payload.enriched).toBe(false);
    expect(payload.rows).toHaveLength(2);
    expect(payload.rows[0]?.name).toBeUndefined();
  });

  it('data 不是行集合 / 返回错误码都抛', async () => {
    for (const body of [{ code: 0, data: null }, { code: -1, data: [] }]) {
      const { port } = fakePort(() => ({ body }));
      await expect(read(providerOf(HOT_RANK_DATASET), {}, port))
        .rejects.toMatchObject({ code: 'upstream-error' });
    }
  });
});

/* ── 涨停四池 ─────────────────────────────────────────────── */

/** 涨停池：`p` 是元×1000，`fbt` 是「时分的整数」。 */
const ZT_ROW = {
  c: '600229', n: '城市传媒', p: 6040, zdp: 10.01, lbc: 3, fbt: 93002, lbt: 145959, hybk: '出版',
};
const ZB_ROW = {
  c: '300998', n: '宁波方正', p: 28550, ztp: 29520, zdp: 16.06, hs: 10.4, fbt: 95115, zbc: 2, zf: 18.46, hybk: '汽车零部',
};
const DT_ROW = {
  c: '600001', n: '跌停示例', p: 5000, zdp: -10.02, hs: 2.1, fund: 3.2e7, lbt: 143000, days: 2, oc: 1, hybk: '钢铁',
};
/** 昨日涨停池：`zdp` 是今日涨跌幅；`yfbt`/`ylbc` 是昨日封板时间与连板。 */
const YZT_ROWS = [
  { c: '000158', n: '常山北明', p: 15270, zdp: 10.01, yfbt: 100439, ylbc: 1, hybk: 'IT服务' },
  { c: '300750', n: '创业板示例', p: 20000, zdp: 10.0, yfbt: 100000, ylbc: 2 },
  { c: '920090', n: '*ST北交', p: 800, zdp: 5.0, yfbt: 93000, ylbc: 1 },
  { c: '000530', n: '冰山冷热', p: 15450, zdp: -4.45, yfbt: 112318, ylbc: 1 },
] as const;

function poolBody(tc: number, pool: readonly unknown[]) {
  return { rc: 0, data: tc === 0 ? { tc: 0, qdate: 20261127 } : { tc, qdate: 20261127, pool } };
}

function poolsPort(): { port: EgressPort; urls: string[] } {
  return fakePort((url) => {
    if (url.includes('getTopicZTPool')) return { body: poolBody(42, [ZT_ROW]) };
    if (url.includes('getTopicZBPool')) return { body: poolBody(11, [ZB_ROW]) };
    if (url.includes('getTopicDTPool')) return { body: poolBody(0, []) };
    if (url.includes('getYesterdayZTPool')) return { body: poolBody(YZT_ROWS.length, YZT_ROWS) };
    return { status: 404, body: {} };
  });
}

describe('eastmoney:limit-pools', () => {
  it('四池一次读全：计数用上游 tc，派生炸板率/晋级率/梯队', async () => {
    const { port, urls } = poolsPort();
    const payload = await read(providerOf(LIMIT_POOLS_DATASET), { date: '2026-11-27' }, port) as {
      date: string;
      limitUp: { count: number; rows: Array<{ ticker: string; price: number; streak?: number }> };
      broken: { count: number; rows: Array<{ limitPrice: number; breakTimes?: number }> };
      limitDown: { count: number; rows: unknown[] };
      yesterday: {
        count: number;
        promoted: number;
        avgChangePct?: number;
        medianChangePct?: number;
        up: number;
        down: number;
        flat: number;
      };
      sentiment: { breakRatePct?: number; maxStreak: number; ladder: Record<string, number>; promotionPct?: number };
    };
    expect(payload.date).toBe('2026-11-27');
    expect(urls).toHaveLength(4);
    expect(payload.limitUp).toMatchObject({ count: 42 });
    expect(payload.limitUp.rows[0]).toMatchObject({ ticker: '600229', price: 6.04, streak: 3 });
    expect(payload.broken.rows[0]).toMatchObject({ limitPrice: 29.52, breakTimes: 2 });
    expect(payload.limitDown).toEqual({ count: 0, rows: [] });
    // 昨日涨停的今日表现：10.01 / 10.0 / 5.0 / -4.45 → 均值 5.14、中位数 7.5、三涨一跌
    expect(payload.yesterday).toMatchObject({
      count: 4, promoted: 1, avgChangePct: 5.14, medianChangePct: 7.5, up: 3, down: 1, flat: 0,
    });
    // 分母用 tc：11 / (42 + 11)
    expect(payload.sentiment.breakRatePct).toBe(20.75);
    expect(payload.sentiment.maxStreak).toBe(3);
    expect(payload.sentiment.ladder).toEqual({ '3': 1 });
  });

  it('晋级按板块上限判：主板 10%、创业板 20%、北交所 30%、ST 5%', async () => {
    const { port } = poolsPort();
    const payload = await read(providerOf(LIMIT_POOLS_DATASET), { date: '2026-11-27' }, port) as {
      yesterday: { count: number; promoted: number; rows: Array<{ ticker: string; promoted: boolean }> };
      sentiment: { promotionPct?: number };
    };
    const byTicker = new Map(payload.yesterday.rows.map((one) => [one.ticker, one.promoted]));
    expect(byTicker.get('000158')).toBe(true);    // 主板 +10.01
    expect(byTicker.get('300750')).toBe(false);   // 创业板 +10 不是涨停
    expect(byTicker.get('920090')).toBe(false);   // 北交所 +5 也不是
    expect(byTicker.get('000530')).toBe(false);
    expect(payload.yesterday.promoted).toBe(1);
    expect(payload.sentiment.promotionPct).toBe(25);
  });

  it('limit 只截行数，计数与派生指标仍按全量', async () => {
    const { port } = poolsPort();
    const payload = await read(providerOf(LIMIT_POOLS_DATASET), { date: '2026-11-27', limit: 1 }, port) as {
      yesterday: { count: number; promoted: number; avgChangePct?: number; rows: Array<{ ticker: string }> };
      sentiment: { promotionPct?: number };
    };
    expect(payload.yesterday.rows).toHaveLength(1);
    expect(payload.yesterday.count).toBe(4);
    expect(payload.yesterday.promoted).toBe(1);
    expect(payload.yesterday.avgChangePct).toBe(5.14);
    expect(payload.sentiment.promotionPct).toBe(25);
  });
});

/* ── 板块资金流 ───────────────────────────────────────────── */

const BOARD_FLOW_FIXTURE = {
  rc: 0,
  data: {
    total: 2,
    diff: [
      {
        f3: 2.4, f12: 'BK0475', f14: '银行', f62: 6.466e9, f184: 3.2, f128: '招商银行',
        f66: 4.355e9, f72: 2.111e9, f78: -1e9, f84: -2e9,
      },
      { f3: -1.2, f12: 'BK0478', f14: '酿酒行业', f62: -3.3e9, f184: -5.1, f128: '贵州茅台' },
    ],
  },
} as const;

describe('eastmoney:board-flow', () => {
  it('今日：主力净额/净占比/涨跌幅/领涨股 + 四档', async () => {
    const { port, urls } = fakePort(() => ({ body: BOARD_FLOW_FIXTURE }));
    const payload = await read(providerOf(BOARD_FLOW_DATASET), {}, port) as {
      boardType: string; period: string;
      rows: Array<{ code: string; mainNet?: number; mainPct?: number; leader?: string; tiers?: Record<string, number> }>;
    };
    expect(payload).toMatchObject({ boardType: 'industry', period: 'today' });
    expect(urls[0]).toContain('fs=m:90+t:2');
    expect(urls[0]).toContain('fid=f62');
    expect(payload.rows[0]).toMatchObject({ code: 'BK0475', mainNet: 6.466e9, mainPct: 3.2, leader: '招商银行' });
    expect(payload.rows[0]?.tiers).toEqual({
      superLarge: 4.355e9, large: 2.111e9, medium: -1e9, small: -2e9,
    });
    expect(payload.rows[1]?.tiers).toBeUndefined();
  });

  it('5 日 / 10 日换字段：不要四档，10 日没有领涨股', async () => {
    const { port, urls } = fakePort(() => ({
      body: { rc: 0, data: { total: 1, diff: [{ f12: 'BK0475', f14: '银行', f174: -1.1e9, f175: -2.2, f160: 0.5 }] } },
    }));
    const ten = await read(providerOf(BOARD_FLOW_DATASET), { period: '10d', boardType: 'concept' }, port) as {
      rows: Array<{ leader?: string; tiers?: unknown; mainNet?: number }>;
    };
    expect(urls[0]).toContain('fs=m:90+t:3');
    expect(urls[0]).toContain('fid=f174');
    expect(urls[0]).not.toContain('f66');
    expect(ten.rows[0]).toMatchObject({ mainNet: -1.1e9 });
    expect(ten.rows[0]?.leader).toBeUndefined();
    expect(ten.rows[0]?.tiers).toBeUndefined();
  });

  it('非法 boardType / period 是 bad-args；空 diff 是空表', async () => {
    const { port } = fakePort(() => ({ body: BOARD_FLOW_FIXTURE }));
    await expect(read(providerOf(BOARD_FLOW_DATASET), { boardType: 'sector' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(read(providerOf(BOARD_FLOW_DATASET), { period: '3d' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    const empty = fakePort(() => ({ body: { rc: 0, data: { total: 0, diff: [] } } })).port;
    await expect(read(providerOf(BOARD_FLOW_DATASET), {}, empty))
      .resolves.toMatchObject({ rows: [] });
  });
});

/* ── 行业研报 ─────────────────────────────────────────────── */

const INDUSTRY_RESEARCH_FIXTURE = {
  hits: 12979,
  size: 2,
  data: [
    {
      title: '保险行业10月保费：寿险增速提升', orgSName: '东吴证券', publishDate: '2026-11-28 00:00:00.000',
      infoCode: 'AP202611281832128778', industryName: '保险Ⅱ', emRatingName: '增持', attachPages: 5,
    },
    {
      title: '银行业2027年度策略', orgSName: '中信证券', publishDate: '2026-11-27 00:00:00.000',
      infoCode: 'AP202611271111', industryName: '银行',
    },
  ],
} as const;

describe('eastmoney:industry-research', () => {
  it('qType=1 拉行业研报：行业名/评级/页数与 PDF 直链', async () => {
    const { port, urls } = fakePort(() => ({ body: INDUSTRY_RESEARCH_FIXTURE }));
    const payload = await read(providerOf(INDUSTRY_RESEARCH_DATASET), {}, port) as {
      industry: string; hits: number;
      items: Array<{ id: string; industryName?: string; rating?: string; pages?: number; url?: string }>;
    };
    expect(urls[0]).toContain('qType=1');
    expect(urls[0]).toContain('industryCode=*');
    expect(payload).toMatchObject({ industry: '*', hits: 12979 });
    expect(payload.items[0]).toMatchObject({ industryName: '保险Ⅱ', rating: '增持', pages: 5 });
    expect(payload.items[0]?.url).toBe('https://pdf.dfcfw.com/pdf/H3_AP202611281832128778_1.pdf');
    expect(payload.items[1]?.rating).toBeUndefined();
  });

  it('行业码原样进 query；data:null 给空表（码写错与「确实没有」分不开）', async () => {
    const { port, urls } = fakePort(() => ({ body: { hits: 0, data: null } }));
    const payload = await read(providerOf(INDUSTRY_RESEARCH_DATASET), { industry: '474' }, port) as {
      industry: string; hits: number; items: unknown[];
    };
    expect(urls[0]).toContain('industryCode=474');
    expect(payload).toEqual({ industry: '474', hits: 0, items: [] });
  });

  it('data 不是数组时是 upstream-error', async () => {
    const { port } = fakePort(() => ({ body: { hits: 1, data: { x: 1 } } }));
    await expect(read(providerOf(INDUSTRY_RESEARCH_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

/* ── 可转债 ───────────────────────────────────────────────── */

/** 上市 / 待上市 / 已摘牌 / 退市板块四种状态各一条。 */
const CONVERTIBLE_ROWS = [
  {
    SECURITY_CODE: '123291', SECURITY_NAME_ABBR: '佐力转债', CONVERT_STOCK_CODE: '300181',
    TRANSFER_PRICE: 13.13, TRANSFER_VALUE: 94.5925, TRANSFER_PREMIUM_RATIO: 40.59,
    RATING: 'AA', ACTUAL_ISSUE_SCALE: 13.709297, LISTING_DATE: '2026-11-13 00:00:00',
    EXPIRE_DATE: '2032-10-29 00:00:00', TRANSFER_START_DATE: '2027-05-06 00:00:00',
    INITIAL_TRANSFER_PRICE: 13.13, PUBLIC_START_DATE: '2026-10-29 00:00:00',
    TRADE_MARKET: 'CNSESZ', CURRENT_BOND_PRICE: 132.989, CONVERT_STOCK_PRICE: 12.42,
  },
  {
    SECURITY_CODE: '113712', SECURITY_NAME_ABBR: '圣晖转债', LISTING_DATE: null,
    PUBLIC_START_DATE: '2026-11-23 00:00:00', TRADE_MARKET: 'CNSESH',
    TRANSFER_PRICE: 66.46, TRANSFER_VALUE: 80.8908, INITIAL_TRANSFER_PRICE: 66.46,
    CURRENT_BOND_PRICE: '-',
  },
  {
    SECURITY_CODE: '128001', SECURITY_NAME_ABBR: '已摘牌转债', TRADE_MARKET: 'CNSESZ',
    DELIST_DATE: '2026-06-01 00:00:00', TRANSFER_PRICE: 5.0,
  },
  {
    SECURITY_CODE: '404005', SECURITY_NAME_ABBR: '普利退债', TRADE_MARKET: 'STAS00',
    TRANSFER_PRICE: 3.0,
  },
] as const;

describe('eastmoney:convertible-bonds', () => {
  it('四种状态；缺省剔掉已摘牌，行情缺失不补 0', async () => {
    const { port, urls } = fakePort(() => ({
      body: { success: true, code: 0, result: { count: CONVERTIBLE_ROWS.length, data: CONVERTIBLE_ROWS } },
    }));
    const provider = providerOf(CONVERTIBLE_BONDS_DATASET, {
      now: () => Date.parse('2026-11-28T10:00:00+08:00'),
    });
    const payload = await read(provider, {}, port) as {
      count: number;
      rows: Array<{ code: string; status: string; bondPrice?: number; premiumPct?: number; sizeYi?: number }>;
    };
    expect(urls[0]).toContain('reportName=RPT_BOND_CB_LIST');
    expect(urls[0]).toContain('quoteColumns');
    expect(payload.count).toBe(2);
    expect(payload.rows.map((one) => [one.code, one.status])).toEqual([
      ['123291', 'listed'],
      ['113712', 'upcoming'],
    ]);
    expect(payload.rows[0]).toMatchObject({ bondPrice: 132.989, premiumPct: 40.59, sizeYi: 13.709297 });
    expect(payload.rows[1]?.bondPrice).toBeUndefined();
  });

  it('includeDelisted 连摘牌与退市板块一起给', async () => {
    const { port } = fakePort(() => ({
      body: { success: true, code: 0, result: { count: CONVERTIBLE_ROWS.length, data: CONVERTIBLE_ROWS } },
    }));
    const payload = await read(providerOf(CONVERTIBLE_BONDS_DATASET), { includeDelisted: true }, port) as {
      count: number; rows: Array<{ code: string; status: string }>;
    };
    expect(payload.rows.map((one) => one.status)).toEqual(['listed', 'upcoming', 'delisted', 'delisted']);
  });

  it('缺 data 数组是 upstream-error', async () => {
    const { port } = fakePort(() => ({ body: { success: true, code: 0, result: { count: 0 } } }));
    await expect(read(providerOf(CONVERTIBLE_BONDS_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

/* ── LPR ─────────────────────────────────────────────────── */

describe('eastmoney:lpr', () => {
  /** 三行：两期 LPR + 一行旧机制的贷款基准利率（LPR1Y 为空）。 */
  const LPR_PAGE_1 = [
    { TRADE_DATE: '2026-11-20 00:00:00', LPR1Y: 3, LPR5Y: 3.5 },
    { TRADE_DATE: '2026-10-20 00:00:00', LPR1Y: 3, LPR5Y: 3.5 },
    { TRADE_DATE: '2015-10-24 00:00:00', LPR1Y: null, LPR5Y: null },
  ];
  const LPR_PAGE_2 = [
    { TRADE_DATE: '2019-08-20 00:00:00', LPR1Y: 4.25, LPR5Y: 4.85 },
    { TRADE_DATE: '2019-08-19 00:00:00', LPR1Y: 4.31, LPR5Y: null },
  ];

  function lprPort(pages = 2): { port: EgressPort; urls: string[] } {
    return fakePort((url) => {
      const page = Number(new URL(url).searchParams.get('pageNumber'));
      const data = page === 1 ? LPR_PAGE_1 : LPR_PAGE_2;
      return { body: { success: true, code: 0, result: { count: 5, pages, data } } };
    });
  }

  it('翻完所有页、剔除旧贷款基准利率行、最新在前', async () => {
    const { port, urls } = lprPort();
    const payload = await read(providerOf(LPR_DATASET), {}, port) as {
      count: number; rows: Array<{ date: string; lpr1y: number; lpr5y?: number }>;
    };
    expect(urls).toHaveLength(2);
    expect(payload.count).toBe(4);
    expect(payload.rows.map((one) => one.date)).toEqual([
      '2026-11-20', '2026-10-20', '2019-08-20', '2019-08-19',
    ]);
    expect(payload.rows[2]).toMatchObject({ lpr1y: 4.25, lpr5y: 4.85 });
    // 2019-08 之前的旧机制 1 年期没有 5 年期品种
    expect(payload.rows[3]?.lpr5y).toBeUndefined();
  });

  it('from 过滤与 limit 截断：count 是过滤后的总数', async () => {
    const { port } = lprPort();
    const payload = await read(providerOf(LPR_DATASET), { from: '2020-01-01', limit: 1 }, port) as {
      count: number; rows: unknown[];
    };
    expect(payload.count).toBe(2);
    expect(payload.rows).toHaveLength(1);
  });

  it('from 格式错是 bad-args；页数异常（超过上限）抛错', async () => {
    const { port } = lprPort();
    await expect(read(providerOf(LPR_DATASET), { from: '20261120' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    const endless = fakePort(() => ({
      body: { success: true, code: 0, result: { count: 999999, pages: 999, data: LPR_PAGE_1 } },
    })).port;
    await expect(read(providerOf(LPR_DATASET), {}, endless))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('两市成交额趋势（东财第二源）', () => {
  /** 一条日线：date,open,close,high,low,volume,amount。 */
  const kline = (date: string, amount: number): string => `${date},1,2,3,0.5,100,${amount}`;
  const body = (rows: readonly string[]): unknown => ({ rc: 0, data: { klines: rows } });

  it('两个指数按交易日取交集后相加，金额单位元', async () => {
    const { port, urls } = fakePort((url) => {
      if (url.includes('secid=1.000001')) {
        return { body: body([kline('2026-12-01', 1000), kline('2026-12-02', 2000)]) };
      }
      return { body: body([kline('2026-12-01', 500), kline('2026-12-02', 1000), kline('2026-12-03', 999)]) };
    });
    const snapshot = await read(providerOf(TURNOVER_DATASET), { limit: 30 }, port);
    expect(snapshot).toEqual({
      points: [
        { date: '2026-12-01', amount: 1500 },
        { date: '2026-12-02', amount: 3000 },
      ],
    });
    expect(urls).toHaveLength(2);
    expect(urls.every((url) => url.includes('klt=101'))).toBe(true);
  });

  it('越界的 limit 是 bad-args，不截断', async () => {
    const { port } = fakePort(() => ({ body: body([]) }));
    await expect(read(providerOf(TURNOVER_DATASET), { limit: 0 }, port)).rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('两融明细（东财第二源）', () => {
  it('先找最近交易日，再按融资余额取前 N 只', async () => {
    const { port, urls } = fakePort((url) => {
      if (url.includes('sortColumns=DATE')) {
        return { body: { success: true, result: { count: 1, data: [{ DATE: '2026-12-07 00:00:00' }] } } };
      }
      return {
        body: {
          success: true,
          result: {
            count: 2,
            data: [
              { SCODE: '601318', SECNAME: '中国平安', RZYE: 100, RZMRE: 10, RQYE: 5 },
              { SCODE: '300059', SECNAME: '东方财富', RZYE: 90, RZMRE: 9 },
            ],
          },
        },
      };
    });
    const payload = await read(providerOf(MARGIN_TRADING_DATASET), { limit: 2 }, port);
    expect(payload).toEqual({
      date: '2026-12-07',
      rows: [
        { ticker: '601318', name: '中国平安', marginBalance: 100, marginBuy: 10, shortBalance: 5 },
        { ticker: '300059', name: '东方财富', marginBalance: 90, marginBuy: 9 },
      ],
    });
    expect(urls.some((url) => url.includes('2026-12-07'))).toBe(true);
  });

  it('limit 越界是 bad-args', async () => {
    const { port } = fakePort(() => ({ body: {} }));
    await expect(read(providerOf(MARGIN_TRADING_DATASET), { limit: 0 }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});
