/**
 * 标的目录:分页游标、股票/指数的写法与错误分类。
 *
 * 这一层最容易错的是**把指数 `sh000001` 折成 `000001`** —— 那会和平安银行
 * 撞成同一只票。只有 `stock_type` 以 `GP-A` 开头的行才允许去前缀。
 * @module tests/catalog
 */

import { describe, expect, it } from 'vitest';
import {
  CATALOG_BASE,
  CATALOG_PATH,
  catalogUrl,
  classifyTencentError,
  etfCatalogUrl,
  fetchCatalog,
  fetchEtfCatalog,
  parseCatalogPage,
  statusOf,
  venueSymbolOf,
} from '../src/host/catalog.ts';

/** 一行目录。 */
function row(code: string, name: string, stockType = 'GP-A'): Record<string, unknown> {
  return { code, name, stock_type: stockType };
}

/** 包一层上游信封。 */
function page(rows: unknown[], total?: number, code: unknown = 0): unknown {
  return { code, msg: code === 0 ? 'ok' : 'boom', data: { rank_list: rows, ...(total === undefined ? {} : { total }) } };
}

describe('catalogUrl', () => {
  it('带 board_code=aStock 与 offset/count', () => {
    const url = new URL(catalogUrl(400));
    expect(url.origin).toBe(CATALOG_BASE);
    expect(url.pathname).toBe(CATALOG_PATH);
    expect(url.searchParams.get('board_code')).toBe('aStock');
    expect(url.searchParams.get('sort_type')).toBe('price');
    expect(url.searchParams.get('offset')).toBe('400');
    expect(url.searchParams.get('count')).toBe('200');
  });

  it('负 offset / 0 count 被夹到合法值', () => {
    const url = new URL(catalogUrl(-5, 0));
    expect(url.searchParams.get('offset')).toBe('0');
    expect(url.searchParams.get('count')).toBe('1');
  });
});

describe('etfCatalogUrl', () => {
  it('走场内基金榜,board_type 必须是大写 ETF', () => {
    const url = new URL(etfCatalogUrl(400));
    expect(url.origin).toBe(CATALOG_BASE);
    expect(url.pathname).toBe('/cgi/cgi-bin/rank/fund/getList');
    expect(url.searchParams.get('fund_type')).toBe('inner');
    expect(url.searchParams.get('board_type')).toBe('ETF');
    expect(url.searchParams.get('sort_type')).toBe('price');
    expect(url.searchParams.get('offset')).toBe('400');
    expect(url.searchParams.get('count')).toBe('200');
  });
});

describe('parseCatalogPage', () => {
  it('把市值/成交额/涨跌幅按统一单位带出来', () => {
    const parsed = parseCatalogPage(page([
      {
        code: 'sh600519', name: '贵州茅台', stock_type: 'GP-A',
        zsz: '18913.73', ltsz: '18913.73', turnover: '865815', volume: '57515.00',
        zdf: '1.89', zxj: '1513.00',
      },
    ]));
    expect(parsed.instruments[0]).toMatchObject({
      marketCap: 18913.73 * 1e8,
      floatMarketCap: 18913.73 * 1e8,
      turnover: 865815 * 1e4,
      volume: 57515,
      changePct: 1.89,
      price: 1513,
    });
  });

  it('股票去交易所前缀,指数保留前缀', () => {
    const parsed = parseCatalogPage(page([
      row('sh600519', '贵州茅台'),
      row('sz000001', '平安银行'),
      row('bj430047', '诺思兰德'),
      row('sh000001', '上证指数', 'ZS'),
    ], 4));
    expect(parsed.instruments.map((one) => one.ticker)).toEqual([
      '600519',
      '000001',
      '430047',
      'sh000001',
    ]);
    expect(parsed.instruments[0]).toMatchObject({
      symbol: 'sh600519',
      ticker: '600519',
      name: '贵州茅台',
      type: 'equity',
    });
    expect(parsed.instruments[3]?.type).toBe('index');
    expect(parsed.total).toBe(4);
    expect(parsed.rows).toBe(4);
  });

  it('stock_type 归一成 ASSET_CLASSES：GP-A→equity、ZS→index、ETF→etf', () => {
    const parsed = parseCatalogPage(page([
      row('sh600519', '贵州茅台', 'GP-A'),
      row('sh000001', '上证指数', 'ZS'),
      row('sh510300', '沪深300ETF', 'ETF'),
    ]));
    expect(parsed.instruments.map((one) => one.type)).toEqual(['equity', 'index', 'etf']);
  });

  it('ETF 榜缺 stock_type 时按 ETF 处理,并保留 sh/sz 前缀', () => {
    const parsed = parseCatalogPage(page([
      { code: 'sh511010', name: '国债ETF国泰' },
      { code: 'sz159936', name: '创业板ETF' },
    ]), 'ETF');
    expect(parsed.instruments.map((one) => one.ticker)).toEqual(['sh511010', 'sz159936']);
    expect(parsed.instruments.map((one) => one.type)).toEqual(['etf', 'etf']);
  });

  it('缺 name / 缺 stock_type 时仍可用', () => {
    const parsed = parseCatalogPage(page([
      { code: 'sh600519', name: '' },
      { code: 'sz000001' },
    ]));
    expect(parsed.instruments[0]?.name).toBe('600519');
    expect(parsed.instruments[1]?.name).toBe('000001');
    // 缺 stock_type 时按 A 股处理(端点本身就是 aStock 榜)。
    expect(parsed.instruments[1]?.type).toBe('equity');
  });

  it('单行形状不对只丢那一行,游标仍按原始行数推进', () => {
    const parsed = parseCatalogPage(page([
      row('sh600519', '贵州茅台'),
      { code: 42, name: '坏行' },
      { nope: true },
      row('BTCUSDT', '不是 A 股'),
      row('sz000001', '平安银行'),
    ], 5));
    expect(parsed.instruments.map((one) => one.ticker)).toEqual(['600519', '000001']);
    expect(parsed.rows).toBe(5);
  });

  it('code 非 0 / 缺 data / 缺 rank_list 都报可读错误', () => {
    expect(() => parseCatalogPage(page([], 0, 1))).toThrow(/code=1.*boom/);
    expect(() => parseCatalogPage([])).toThrow(/不是对象/);
    expect(() => parseCatalogPage({ code: 0 })).toThrow(/没有 data/);
    expect(() => parseCatalogPage({ code: 0, data: {} })).toThrow(/rank_list/);
    expect(() => parseCatalogPage({ code: 0, data: { rank_list: {} } })).toThrow(/rank_list/);
  });
});

describe('fetchCatalog', () => {
  it('按 offset 逐页读、去重、按 total 停', async () => {
    const urls: string[] = [];
    const http = async (url: string) => {
      urls.push(url);
      const offset = Number(new URL(url).searchParams.get('offset'));
      if (offset === 0) {
        return { status: 200, body: page([row('sh600519', '贵州茅台'), row('sz000001', '平安银行')], 3) };
      }
      return { status: 200, body: page([row('sz000001', '平安银行'), row('bj430047', '诺思兰德')], 3) };
    };
    const all = await fetchCatalog(http, { pageSize: 2 });
    expect(all.map((one) => one.ticker)).toEqual(['600519', '000001', '430047']);
    expect(urls).toHaveLength(2);
    expect(new URL(urls[1]!).searchParams.get('offset')).toBe('2');
  });

  it('空页 / 不足一页都停', async () => {
    const pages = [page([row('sh600519', '贵州茅台')])];
    let calls = 0;
    const all = await fetchCatalog(async () => {
      const body = pages[calls] ?? page([]);
      calls += 1;
      return { status: 200, body };
    }, { pageSize: 2 });
    expect(all).toHaveLength(1);
    expect(calls).toBe(1);
  });

  /*
   * 这两条盯的是「宿主出站每页 ~1.7s、单请求 10s 超时」这个现实:一次超时不该让
   * 整份目录消失(否则 Vela 的 Stocks 页签就是空的),并发也必须保持上游顺序。
   */
  it('一页超时一次会重试,整份目录不失败', async () => {
    let calls = 0;
    const http = async (url: string) => {
      calls += 1;
      const offset = Number(new URL(url).searchParams.get('offset'));
      if (offset === 0 && calls === 1) throw new Error('上游请求超时(10000ms)');
      if (offset === 0) return { status: 200, body: page([row('sh600519', '贵州茅台'), row('sz000001', '平安银行')], 3) };
      return { status: 200, body: page([row('bj430047', '诺思兰德')], 3) };
    };
    const all = await fetchCatalog(http, { pageSize: 2 });
    expect(all.map((one) => one.ticker)).toEqual(['600519', '000001', '430047']);
    // 首页两次(失败 + 重试),第二页一次。
    expect(calls).toBe(3);
  });

  it('剩余页并发读取,但结果顺序仍按 offset', async () => {
    const started: number[] = [];
    const http = async (url: string) => {
      const offset = Number(new URL(url).searchParams.get('offset'));
      started.push(offset);
      // 后面的页先回、前面的页后回:合并结果仍必须是 offset 升序。
      await new Promise((resolve) => setTimeout(resolve, offset === 2 ? 30 : 1));
      const rows = offset === 0
        ? [row('sh600519', '贵州茅台'), row('sz000001', '平安银行')]
        : offset === 2
          ? [row('sh601398', '工商银行'), row('sz000002', '万科A')]
          : [row('bj430047', '诺思兰德')];
      return { status: 200, body: page(rows, 5) };
    };
    const all = await fetchCatalog(http, { pageSize: 2 });
    expect(all.map((one) => one.ticker)).toEqual(['600519', '000001', '601398', '000002', '430047']);
    expect(started.slice(0, 1)).toEqual([0]);
    expect(new Set(started.slice(1))).toEqual(new Set([2, 4]));
  });

  it('HTTP 429 / 5xx 折成带 status 的错误', async () => {
    await expect(fetchCatalog(async () => ({ status: 429, body: page([]) })))
      .rejects.toSatisfy((error: unknown) => statusOf(error) === 429);
    await expect(fetchCatalog(async () => ({ status: 503, body: page([]) })))
      .rejects.toSatisfy((error: unknown) => statusOf(error) === 503);
  });

  it('maxPages 是死循环的保险丝', async () => {
    let calls = 0;
    await fetchCatalog(async () => {
      calls += 1;
      return { status: 200, body: page([row(`sh${600000 + calls}`, 'x')]) };
    }, { pageSize: 1, maxPages: 3 });
    expect(calls).toBe(3);
  });
});

describe('fetchEtfCatalog', () => {
  it('读场内基金榜的分页,并保留带前缀的 ETF 代码', async () => {
    const urls: string[] = [];
    const http = async (url: string) => {
      urls.push(url);
      const offset = Number(new URL(url).searchParams.get('offset'));
      if (offset === 0) {
        return {
          status: 200,
          body: page([
            { code: 'sh511010', name: '国债ETF国泰', stock_type: 'ETF' },
            { code: 'sz159936', name: '创业板ETF', stock_type: 'ETF' },
          ], 3),
        };
      }
      return {
        status: 200,
        body: page([{ code: 'sh510300', name: '沪深300ETF', stock_type: 'ETF' }], 3),
      };
    };
    const all = await fetchEtfCatalog(http, { pageSize: 2 });
    expect(all.map((one) => one.ticker)).toEqual(['sh511010', 'sz159936', 'sh510300']);
    expect(all.map((one) => one.type)).toEqual(['etf', 'etf', 'etf']);
    expect(new URL(urls[0]!).pathname).toBe('/cgi/cgi-bin/rank/fund/getList');
    expect(new URL(urls[1]!).searchParams.get('offset')).toBe('2');
  });
});

describe('venueSymbolOf / classifyTencentError', () => {
  it('股票带 mintick,指数不带', () => {
    const stock = venueSymbolOf({ symbol: 'sh600519', ticker: '600519', name: '贵州茅台', type: 'equity' });
    expect(stock).toEqual({ ticker: '600519', description: '贵州茅台', type: 'equity', mintick: 0.01 });
    const index = venueSymbolOf({ symbol: 'sh000001', ticker: 'sh000001', name: '上证指数', type: 'index' });
    expect(index).toEqual({ ticker: 'sh000001', description: '上证指数', type: 'index' });
  });

  it('429 是限速,5xx 是上游错误,其它留给宿主', () => {
    const status = (code: number): Error => Object.assign(new Error('x'), { status: code });
    expect(classifyTencentError(status(429))).toBe('rate-limited');
    expect(classifyTencentError(status(503))).toBe('upstream-error');
    expect(classifyTencentError(new Error('普通错误'))).toBeUndefined();
    expect(classifyTencentError(new Error('上游请求超时(10000ms)'))).toBe('upstream-error');
  });
});
