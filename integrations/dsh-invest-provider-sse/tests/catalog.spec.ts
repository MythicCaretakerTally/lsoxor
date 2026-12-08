/** 目录:两种页形状、坏行、按原始行数推进、分页去重与标的上报。 */

import { describe, expect, it } from 'vitest';
import type { FetchJson, FetchJsonInit } from 'dsh-invest';
import {
  CATALOG_PAGE_SIZE,
  catalogUrl,
  fetchCatalog,
  parseCatalogPage,
  statusOf,
  venueSymbolOf,
} from '../src/host/catalog.ts';

/**
 * 实测 2026-11-02 上交所「ETF 基金列表」前 3 行
 * (`pageHelp.pageSize=3&pageHelp.pageNo=1`,total=923)。
 */
const REAL_ROWS = [
  { STAT_DATE: '2026-10-30', ETF_TYPE: '单市', SEC_CODE: '510010', NUM: '1', SEC_NAME: '治理ETF', TOT_VOL: '12752.44' },
  { STAT_DATE: '2026-10-30', ETF_TYPE: '单市', SEC_CODE: '510020', NUM: '2', SEC_NAME: '超大ETF', TOT_VOL: '3584.8' },
  { STAT_DATE: '2026-10-30', ETF_TYPE: '单市', SEC_CODE: '510030', NUM: '3', SEC_NAME: '价值ETF', TOT_VOL: '12372.98' },
];

/** 实测响应的两种页形状:pageHelp 里的一份,和顶层 result 的同内容副本。 */
function page(rows: unknown[], total?: number): unknown {
  return {
    pageHelp: {
      pageNo: 1,
      pageSize: 100,
      pageCount: 10,
      ...(total === undefined ? {} : { total }),
      data: rows,
    },
    result: rows,
  };
}

/** 一页测试用标的(代码必须是沪市 ETF 段)。 */
function row(code: string, name: string): unknown {
  return { SEC_CODE: code, SEC_NAME: name };
}

interface Call {
  readonly url: string;
  readonly init?: FetchJsonInit;
}

/** 按调用顺序回放页面的出站面。 */
function stub(pages: unknown[]): { fetchJson: FetchJson; calls: Call[] } {
  const calls: Call[] = [];
  const fetchJson: FetchJson = async (url, init) => {
    calls.push({ url, init });
    return { status: 200, body: pages[calls.length - 1] };
  };
  return { fetchJson, calls };
}

describe('catalog', () => {
  it('解析 pageHelp.data:代码与名称,空名称退回代码', () => {
    const parsed = parseCatalogPage(page([
      row('510010', '治理ETF'),
      row('510020', ''),
    ], 923));
    expect(parsed.total).toBe(923);
    expect(parsed.rows).toBe(2);
    expect(parsed.instruments).toEqual([
      { code: '510010', name: '治理ETF' },
      { code: '510020', name: '510020' },
    ]);
  });

  it('pageHelp 缺席时读顶层 result(实测同一份响应两份都在)', () => {
    const parsed = parseCatalogPage({ result: REAL_ROWS });
    expect(parsed.instruments.map((one) => one.code)).toEqual(['510010', '510020', '510030']);
    // total 只在 pageHelp 里,缺席时停止条件退到「短页」。
    expect(parsed.total).toBeUndefined();
  });

  it('坏行只丢那一行:股票/深市/LOF/数字代码/缺代码都丢掉,原始行数照算', () => {
    const parsed = parseCatalogPage(page([
      row('510050', '上证50ETF'),
      row('600519', '贵州茅台'), // 沪市股票:不是 ETF 代码段
      row('159915', '创业板ETF'), // 深市
      row('501050', '华夏50AH'), // 沪市 LOF:不在这份 ETF 目录里
      { SEC_CODE: 510300, SEC_NAME: '沪深300ETF' }, // 上游实测给字符串;数字按坏行
      { SEC_NAME: '缺代码' },
      'not-an-object',
    ]));
    expect(parsed.instruments.map((one) => one.code)).toEqual(['510050']);
    // 分页游标按原始行数推进:坏行也要占位置,否则会漏页。
    expect(parsed.rows).toBe(7);
  });

  it('响应不是对象时给一条指向 Referer 的可读错误', () => {
    // 不带 Referer 时上游回 `({...})`;核心的 fetchJson 解不出 JSON,body 就是 undefined。
    expect(() => parseCatalogPage(undefined)).toThrow(/不是对象.*Referer/);
  });

  it('结构不符是错误,不是空目录', () => {
    expect(() => parseCatalogPage({ pageHelp: { data: 'nope' } })).toThrow(/pageHelp\.data/);
  });

  it('URL 带 sqlId 与分页参数', () => {
    const url = new URL(catalogUrl(3, CATALOG_PAGE_SIZE));
    expect(url.pathname).toBe('/commonQuery.do');
    expect(url.searchParams.get('sqlId')).toBe('COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L');
    expect(url.searchParams.get('isPagination')).toBe('true');
    expect(url.searchParams.get('pageHelp.pageSize')).toBe('100');
    expect(url.searchParams.get('pageHelp.pageNo')).toBe('3');
    expect(url.searchParams.get('pageHelp.beginPage')).toBe('3');
    expect(url.searchParams.get('pageHelp.endPage')).toBe('3');
    expect(url.searchParams.get('pageHelp.cacheSize')).toBe('1');
  });

  it('逐页读完:短页即停,请求带 Referer', async () => {
    const { fetchJson, calls } = stub([
      page([row('510050', '上证50ETF'), row('510300', '沪深300ETF')], 3),
      page([row('588000', '科创50ETF')], 3),
    ]);
    const instruments = await fetchCatalog(fetchJson, { pageSize: 2 });
    expect(calls).toHaveLength(2);
    expect(instruments.map((one) => one.code)).toEqual(['510050', '510300', '588000']);
    // 目录端点的 Referer 是硬门槛:不带时上游回的不是 JSON。
    expect(calls[0]!.init?.headers?.Referer).toBe('http://www.sse.com.cn/');
  });

  it('坏行不缩短页面:原始行数仍等于页宽,必须继续翻页', async () => {
    const { fetchJson, calls } = stub([
      // 一页 2 行,其中 1 行是股票 → 有效 1 条,但原始行数是 2,不能当短页停。
      page([row('510050', '上证50ETF'), row('600519', '贵州茅台')], 4),
      page([row('510300', '沪深300ETF'), row('588000', '科创50ETF')], 4),
    ]);
    const instruments = await fetchCatalog(fetchJson, { pageSize: 2 });
    expect(calls).toHaveLength(2);
    expect(instruments.map((one) => one.code)).toEqual(['510050', '510300', '588000']);
  });

  it('到达 total 即停,不为空页再打一枪', async () => {
    const { fetchJson, calls } = stub([
      page([row('510050', '上证50ETF'), row('510300', '沪深300ETF')], 2),
    ]);
    const instruments = await fetchCatalog(fetchJson, { pageSize: 2 });
    expect(calls).toHaveLength(1);
    expect(instruments).toHaveLength(2);
  });

  it('空页即停(total 说还有也不硬撑)', async () => {
    const { fetchJson, calls } = stub([
      page([row('510050', '上证50ETF'), row('510300', '沪深300ETF')], 5),
      page([], 5),
    ]);
    const instruments = await fetchCatalog(fetchJson, { pageSize: 2 });
    expect(calls).toHaveLength(2);
    expect(instruments).toHaveLength(2);
  });

  it('同一代码跨页重复只留第一条', async () => {
    const { fetchJson, calls } = stub([
      page([row('510050', '上证50ETF'), row('510300', '沪深300ETF')], 4),
      page([row('510050', '上证50ETF(重复)'), row('588000', '科创50ETF')], 4),
    ]);
    const instruments = await fetchCatalog(fetchJson, { pageSize: 2 });
    expect(calls).toHaveLength(2);
    expect(instruments.map((one) => one.name)).toEqual(['上证50ETF', '沪深300ETF', '科创50ETF']);
  });

  it('HTTP 非 2xx 折成带状态码的可读错误', async () => {
    const fetchJson: FetchJson = async () => ({ status: 503, body: null });
    const error = await fetchCatalog(fetchJson, { pageSize: 2 }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/HTTP 503/);
    // 分类器靠 status 区分限速与坏响应。
    expect(statusOf(error)).toBe(503);
  });

  it('上报给核心的标的带 type: etf(Vela 的 ETFs 页签只认这个值)', () => {
    expect(venueSymbolOf({ code: '510050', name: '上证50ETF' })).toEqual({
      ticker: '510050',
      description: '上证50ETF',
      type: 'etf',
    });
  });
});
