// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 目录:分页、两种 `diff` 形状、列序与标的上报。 */

import { describe, expect, it } from 'vitest';
import {
  CATALOG_PAGE_SIZE,
  catalogUrl,
  fetchCatalog,
  parseCatalogPage,
  venueSymbolOf,
} from '../src/host/catalog.ts';

/** 造一页 clist 响应。 */
function page(rows: Array<{
  f12: string;
  f13: number;
  f14: string;
  f2?: number;
  f20?: number;
  f21?: number;
  f6?: number;
  f5?: number;
  f3?: number;
}>, total?: number): unknown {
  return {
    rc: 0,
    data: {
      ...(total === undefined ? {} : { total }),
      diff: rows,
    },
  };
}

describe('catalog', () => {
  it('解析一页:代码/市场/名称,缺名退回代码', () => {
    const parsed = parseCatalogPage('eastmoney.sh.etf', page([
      { f12: '510050', f13: 1, f14: '上证50ETF华夏' },
      { f12: '510300', f13: 1, f14: '' },
    ], 2));
    expect(parsed.total).toBe(2);
    expect(parsed.rows).toBe(2);
    expect(parsed.instruments).toEqual([
      { code: '510050', market: 1, name: '上证50ETF华夏' },
      { code: '510300', market: 1, name: '510300' },
    ]);
  });

  it('品种作用域：600519 归 .sh.stock，.sh.etf 丢弃', () => {
    const stock = parseCatalogPage('eastmoney.sh.stock', page([{ f12: '600519', f13: 1, f14: '贵州茅台' }]));
    expect(stock.instruments.map((i) => i.code)).toEqual(['600519']);
    const etf = parseCatalogPage('eastmoney.sh.etf', page([{ f12: '600519', f13: 1, f14: '贵州茅台' }]));
    expect(etf.instruments).toEqual([]);
  });

  it('diff 是按序号作键的对象时也解析(上游两种形状)', () => {
    const parsed = parseCatalogPage('eastmoney.sh.etf', {
      rc: 0,
      data: { total: 1, diff: { 0: { f12: '510300', f13: 1, f14: '沪深300ETF' } } },
    });
    expect(parsed.instruments).toEqual([{ code: '510300', market: 1, name: '沪深300ETF' }]);
  });

  it('坏行只丢那一行,不整页作废', () => {
    const parsed = parseCatalogPage('eastmoney.sh.etf', page([
      { f12: '510050', f13: 1, f14: '好的' },
      { f12: 'abc', f13: 1, f14: '代码坏了' },
      { f12: '510300', f13: 9 as unknown as number, f14: '市场坏了' },
      // 深市代码出现在沪市 venue:目录与 accepts 共用同一只筛子,这种行不能上报 ——
      // 否则搜索里会出现一只点开必然 not-covered 的标的。
      { f12: '301348', f13: 0, f14: '深市代码不是沪市' },
    ]));
    expect(parsed.instruments.map((item) => item.code)).toEqual(['510050']);
    // 原始行数用于推进游标:坏的也要算进去,否则漏页。
    expect(parsed.rows).toBe(4);
  });

  it('rc 非 0 是上游自己的错', () => {
    expect(() => parseCatalogPage('eastmoney.sz.stock', { rc: 102, data: null })).toThrow(/rc=102/);
  });

  it('URL 带上固定参数与分页', () => {
    const url = new URL(catalogUrl(3, CATALOG_PAGE_SIZE, undefined, 'b:MK0021,b:MK0022'));
    expect(url.pathname).toBe('/api/qt/clist/get');
    expect(url.searchParams.get('pn')).toBe('3');
    expect(url.searchParams.get('pz')).toBe(String(CATALOG_PAGE_SIZE));
    expect(url.searchParams.get('fs')).toContain('MK0021');
    expect(url.searchParams.get('fields')).toBe('f12,f13,f14,f2,f20,f21,f6,f5,f3');
  });

  it('行情标量随目录行带出来，缺字段不影响解析', () => {
    const parsed = parseCatalogPage('eastmoney.sh.stock', page([
      { f12: '600519', f13: 1, f14: '贵州茅台', f2: 1513, f20: 1.9e12, f21: 1.9e12, f6: 8.6e9, f5: 57515, f3: 1.89 },
      { f12: '600000', f13: 1, f14: '浦发银行' },
    ]));
    expect(parsed.instruments[0]).toMatchObject({
      code: '600519',
      price: 1513,
      marketCap: 1.9e12,
      floatMarketCap: 1.9e12,
      turnover: 8.6e9,
      volume: 57515,
      changePct: 1.89,
    });
    expect(parsed.instruments[1]).toEqual({ code: '600000', market: 1, name: '浦发银行' });
  });

  it('逐页读完:重复代码按市场去重,这一页没有新标的就停', async () => {
    const urls: string[] = [];
    const pages = [
      page([
        { f12: '510050', f13: 1, f14: '上证50ETF' },
        { f12: '510300', f13: 1, f14: '沪深300ETF' },
      ], 3),
      page([
        // 同一个代码重复只留一条。
        { f12: '510050', f13: 1, f14: '上证50ETF(重复)' },
        { f12: '510050', f13: 1, f14: '上证50ETF(再重复)' },
      ], 3),
    ];
    const http = async (url: string): Promise<{ status: number; body: unknown }> => {
      urls.push(url);
      return { status: 200, body: pages[urls.length - 1] };
    };
    const instruments = await fetchCatalog('eastmoney.sh.etf', http, { pageSize: 2 });
    expect(urls).toHaveLength(2);
    expect(instruments.map((one) => `${one.market}.${one.code}`)).toEqual([
      '1.510050',
      '1.510300',
    ]);
  });

  it('上游把 pz 夹小：按真实行数推进后续页，不截断也不漏行', async () => {
    const all = ['510050', '510300', '510500', '512880', '513100'];
    const calls: string[] = [];
    const http = async (url: string): Promise<{ status: number; body: unknown }> => {
      const parsed = new URL(url);
      const pn = Number(parsed.searchParams.get('pn'));
      const pz = Number(parsed.searchParams.get('pz'));
      calls.push(`${pn}:${pz}`);
      // 不管 pz 要多大，上游只给 2 行；offset 按 pz 算。
      const slice = all.slice((pn - 1) * Math.min(pz, 2), (pn - 1) * Math.min(pz, 2) + 2);
      return {
        status: 200,
        body: page(slice.map((f12) => ({ f12, f13: 1, f14: '' })), all.length),
      };
    };
    const instruments = await fetchCatalog('eastmoney.sh.etf', http, { pageSize: 5 });
    expect(instruments.map((one) => one.code)).toEqual(all);
    // 第一页按请求的 5 要，之后按真实的 2 推进。
    expect(calls).toEqual(['1:5', '2:2', '3:2']);
  });

  it('被夹且 total 报成页大小：仍然读全（total 只在比这一页大时才算数）', async () => {
    const all = ['510050', '510300', '510500', '512880', '513100'];
    const http = async (url: string): Promise<{ status: number; body: unknown }> => {
      const parsed = new URL(url);
      const pn = Number(parsed.searchParams.get('pn'));
      const pz = Number(parsed.searchParams.get('pz'));
      const slice = all.slice((pn - 1) * pz, (pn - 1) * pz + 2);
      // total 每次都只报这一页的行数 —— 夹小时的典型谎报。
      return {
        status: 200,
        body: page(slice.map((f12) => ({ f12, f13: 1, f14: '' })), slice.length),
      };
    };
    const instruments = await fetchCatalog('eastmoney.sh.etf', http, { pageSize: 5 });
    expect(instruments.map((one) => one.code)).toEqual(all);
    expect(instruments).toHaveLength(5);
  });

  it('total 可信且收够就停，不为最后一页多打一枪', async () => {
    const all = ['510050', '510300', '510500', '512880', '513100', '588000', '588080', '561300'];
    const calls: string[] = [];
    const http = async (url: string): Promise<{ status: number; body: unknown }> => {
      const parsed = new URL(url);
      const pn = Number(parsed.searchParams.get('pn'));
      const pz = Number(parsed.searchParams.get('pz'));
      calls.push(`${pn}:${pz}`);
      const slice = all.slice((pn - 1) * pz, (pn - 1) * pz + pz);
      return {
        status: 200,
        body: page(slice.map((f12) => ({ f12, f13: 1, f14: '' })), all.length),
      };
    };
    const instruments = await fetchCatalog('eastmoney.sh.etf', http, { pageSize: 5 });
    expect(instruments).toHaveLength(8);
    expect(calls).toEqual(['1:5', '2:5']);
  });

  it('HTTP 非 2xx 折成可读错误', async () => {
    const http = async (): Promise<{ status: number; body: unknown }> => ({ status: 503, body: null });
    await expect(fetchCatalog('eastmoney.sh.etf', http, { pageSize: 2 })).rejects.toThrow(/HTTP 503/);
  });

  /*
   * 目录主站(push2)在部分网络下**连接直接失败**,而东财的编号镜像回同一份数据
   * (实测 2026-11-02:push2 空回复、84.push2 回 total=1657)。回退必须换到那台,
   * 而且要**记住**它,不能每页都把失败的主站再试一遍。
   */
  it('主机回退:主站连不上时退到镜像,并在后续页沿用镜像', async () => {
    const hosts: string[] = [];
    const http = async (url: string): Promise<{ status: number; body: unknown }> => {
      hosts.push(new URL(url).origin);
      if (hosts.length === 1) throw new Error('fetch failed');
      return {
        status: 200,
        body: page([
          { f12: '510050', f13: 1, f14: '上证50ETF' },
          { f12: '510300', f13: 1, f14: '沪深300ETF' },
        ], 4),
      };
    };
    const instruments = await fetchCatalog('eastmoney.sh.etf', http, { pageSize: 2 });
    expect(instruments).toHaveLength(2);
    expect(hosts[0]).toBe('https://push2.eastmoney.com');
    // 后续页直接从镜像开始:主站只被试过一次。
    expect(hosts).toHaveLength(3);
    expect(hosts.filter((one) => one === 'https://push2.eastmoney.com')).toHaveLength(1);
    expect(hosts.slice(1).every((one) => one === 'https://84.push2.eastmoney.com')).toBe(true);
  });

  it('所有主机都失败:错误说清试了几台', async () => {
    const http = async (): Promise<{ status: number; body: unknown }> => {
      throw new Error('fetch failed');
    };
    await expect(fetchCatalog('eastmoney.sh.etf', http, { pageSize: 2 })).rejects.toThrow(/已试 4 台主机.*fetch failed/);
  });

  it('上报给核心的标的带 type: etf(Vela 的 ETFs 页签只认这个值)', () => {
    expect(venueSymbolOf({ code: '510050', market: 1, name: '上证50ETF' }, 'eastmoney.sh.etf')).toEqual({
      ticker: '510050',
      description: '上证50ETF',
      type: 'etf',
    });
  });
});
