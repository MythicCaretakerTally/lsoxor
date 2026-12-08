// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 目录:HTML 单元格、坏行、页签选择、分页去重与停止条件。
 *
 * 所有 fixture 都按**线上实际响应**的形状写(两段页签、`<u>` 包住的代码与简称、
 * `title='点击简称查询公告'` 的操作提示),但内容固定,测试不联网。
 */

import { describe, expect, it } from 'vitest';
import {
  CATALOG_RETRY_BASE_MS,
  catalogRequest,
  codeOfCell,
  fetchCatalog,
  isRetryableStatus,
  nameOfCell,
  parseCatalogPage,
  venueSymbolOf,
  type CatalogHttp,
} from '../src/host/catalog.ts';

/** 一页 ETF 列表(真实响应里的第一段页签,`tabkey: 'tab1'`)。 */
function tab1(rows: unknown[], meta: Record<string, unknown> = {}): unknown {
  return {
    metadata: {
      catalogid: '1945',
      name: 'ETF列表',
      tabkey: 'tab1',
      pagesize: 10,
      pageno: 1,
      pagecount: 77,
      recordcount: rows.length,
      ...meta,
    },
    data: rows,
  };
}

/** 真实响应里的第二段页签(最新净值列表,列名完全不同)。 */
function tab2(): unknown {
  return {
    metadata: { catalogid: '1945', name: 'ETFs最新净值列表', tabkey: 'tab2', pagesize: 10, pageno: 1, pagecount: 75, recordcount: 749 },
    data: [{ nav_date: '2026-10-30', fund_code: '158000', security_short_name: '港股通金融ETF鹏华', nav_per_share: '1.0278' }],
  };
}

/** 一页完整响应(两段数组)。 */
function page(rows: unknown[], meta: Record<string, unknown> = {}): unknown {
  return [tab1(rows, meta), tab2()];
}

/** 代码单元格(线上原文的形状)。 */
function codeCell(code: string): string {
  return `<a href='http://www.szse.cn/market/trend/index.html?code=${code}'><u>${code}</u></a>`;
}

/** 简称单元格(线上原文的形状:第一个 `<a>` 里是简称,后面还跟一个「申购赎回清单」图标)。 */
function nameCell(name: string, code = '158065'): string {
  return `<a href='http://www.szse.cn/disclosure/fund/etf/index.html?stock=${code}&name=${name}' title='点击简称查询公告'><u>${name}</u></a> `
    + `<a href='http://www.szse.cn/disclosure/fund/currency/index.html?txtJCorDH=${code}'><img src ='http://res.szse.cn/modules/report/images/xxzl.gif'/></a>`;
}

/** 一行目录(与线上同名列)。 */
function row(code: string, name: string): unknown {
  return { sys_key: codeCell(code), kzjcurl: nameCell(name, code), nhzs: '399365 国证粮食' };
}

/** 造一个按调用顺序回固定页的读取面,并记录每次的 URL 与 init。 */
function httpOf(pages: readonly unknown[]): {
  calls: Array<{ url: string; init?: { headers?: Record<string, string> } }>;
  http: (url: string, init?: { headers?: Record<string, string> }) => Promise<{ status: number; body: unknown }>;
} {
  const calls: Array<{ url: string; init?: { headers?: Record<string, string> } }> = [];
  return {
    calls,
    http: async (url, init) => {
      calls.push({ url, ...(init === undefined ? {} : { init }) });
      return { status: 200, body: pages[calls.length - 1] };
    },
  };
}

describe('目录单元格', () => {
  it('代码取 <u> 里的 6 位数字,名称取 <u> 里的简称而不是 title', () => {
    // 依据:线上 `sys_key` 是 `<a …><u>158065</u></a>`,
    // `kzjcurl` 的 title 是「点击简称查询公告」—— 取 title 会把 770 条全变成那六个字。
    expect(codeOfCell(codeCell('158065'))).toBe('158065');
    expect(nameOfCell(nameCell('粮食ETF招商'), '158065')).toBe('粮食ETF招商');
  });

  it('没有 <u> 时:代码退回 href 的 code=,名称退回含 ETF 的 title', () => {
    expect(codeOfCell("<a href='http://www.szse.cn/market/trend/index.html?code=159915'></a>")).toBe('159915');
    expect(nameOfCell("<a href='http://www.szse.cn/disclosure/fund/etf/index.html?stock=159915' title='创业板ETF易方达'></a>", '159915'))
      .toBe('创业板ETF易方达');
  });

  it('只有操作提示 title 时退回代码(不把提示当名称)', () => {
    const cell = `<a href='http://www.szse.cn/disclosure/fund/etf/index.html?stock=159915' title='点击简称查询公告'></a>`;
    expect(nameOfCell(cell, '159915')).toBe('159915');
  });

  it('非字符串/缺字段的单元格取不到值', () => {
    expect(codeOfCell(undefined)).toBeUndefined();
    expect(codeOfCell('')).toBeUndefined();
    expect(nameOfCell(undefined, '159915')).toBe('159915');
  });
});

describe('目录解析', () => {
  it('解析一页:代码与名称、原始行数、上游总数与页宽都来自 metadata', () => {
    const parsed = parseCatalogPage(page([
      row('158065', '粮食ETF招商'),
      row('159915', '创业板ETF易方达'),
    ], { recordcount: 770, pagesize: 10 }));
    expect(parsed.instruments).toEqual([
      { code: '158065', name: '粮食ETF招商' },
      { code: '159915', name: '创业板ETF易方达' },
    ]);
    // 分页游标按**原始**行数走(坏行也占页码),总数只用来算停止条件。
    expect(parsed.rows).toBe(2);
    expect(parsed.total).toBe(770);
    expect(parsed.pageSize).toBe(10);
  });

  it('坏行只丢那一行:缺 sys_key、非深市代码、非 6 位都不进目录', () => {
    const parsed = parseCatalogPage(page([
      row('159915', '好的'),
      { kzjcurl: nameCell('缺代码') },
      row('510050', '沪市 ETF'),
      row('600519', '沪市股票'),
      { sys_key: `<a href='http://www.szse.cn/market/trend/index.html?code=15991'><u>15991</u></a>`, kzjcurl: '五位' },
      row('159916', '基本面ETF建信'),
    ]));
    expect(parsed.instruments.map((one) => one.code)).toEqual(['159915', '159916']);
    // 六行都算进原始行数:有效行数推进会漏页。
    expect(parsed.rows).toBe(6);
  });

  it('tab2(最新净值列表)排在第一段时仍取 tab1', () => {
    // 依据:同一 CATALOGID 的响应里两段页签的列名完全不同,
    // 取错一段的表现是「目录能拉到、一条也解析不出」。
    const parsed = parseCatalogPage([tab2(), tab1([row('159915', '创业板ETF易方达')])]);
    expect(parsed.instruments).toEqual([{ code: '159915', name: '创业板ETF易方达' }]);
  });

  it('响应不是数组 / 没有可用页签 / 缺 metadata / data 不是数组都是上游形状错误', () => {
    expect(() => parseCatalogPage({ metadata: { tabkey: 'tab1' }, data: [] })).toThrow(/不是数组/);
    expect(() => parseCatalogPage([])).toThrow(/没有可用的页签/);
    expect(() => parseCatalogPage([{ data: [] }])).toThrow(/没有 metadata/);
    expect(() => parseCatalogPage([{ metadata: { tabkey: 'tab1' }, data: 'nope' }])).toThrow(/data 不是数组/);
  });

  it('data 缺省或 null 是空页(读到页尾),不当成形状错误', () => {
    // 上游对超出 pagecount 的 PAGENO 可能回空 data;那该让分页正常收尾。
    const parsed = parseCatalogPage([{ metadata: { tabkey: 'tab1', pagesize: 10, recordcount: 770 }, data: null }]);
    expect(parsed.rows).toBe(0);
    expect(parsed.instruments).toEqual([]);
    expect(parsed.total).toBe(770);
  });
});

describe('目录分页', () => {
  it('请求带 CATALOGID/PAGENO 与 Referer', () => {
    const request = catalogRequest(3, 'http://catalog.test');
    const url = new URL(request.url);
    expect(url.origin).toBe('http://catalog.test');
    expect(url.pathname).toBe('/api/report/ShowReport/data');
    expect(url.searchParams.get('SHOWTYPE')).toBe('JSON');
    expect(url.searchParams.get('CATALOGID')).toBe('1945');
    expect(url.searchParams.get('loading')).toBe('first');
    expect(url.searchParams.get('PAGENO')).toBe('3');
    // 依据:上游边缘节点对无 Referer 的报表请求会偶发 502(实测连续四页 502)。
    expect(request.init.headers.Referer).toBe('http://www.szse.cn/');
  });

  it('读到 recordcount 就停,跨页重复的代码只留一条', async () => {
    const first = page(Array.from({ length: 10 }, (_, i) => row(`15991${i}`, `ETF${i}`)), { recordcount: 20, pagesize: 10 });
    const second = page([
      row('159910', '重复的一行'),
      ...Array.from({ length: 9 }, (_, i) => row(`15992${i}`, `晚${i}`)),
    ], { recordcount: 20, pagesize: 10 });
    const third = page([row('159990', '不该被读到')], { recordcount: 20, pagesize: 10 });
    const { calls, http } = httpOf([first, second, third]);

    const instruments = await fetchCatalog(http, { base: 'http://catalog.test' });
    // 20 条 / 每页 10 条 = 2 页;第 3 页不该被打。
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain('PAGENO=1');
    expect(calls[1]!.url).toContain('PAGENO=2');
    expect(instruments).toHaveLength(19);
    expect(instruments[0]).toEqual({ code: '159910', name: 'ETF0' });
    // 先到者胜出:重复行只保留第一页那份名称。
    expect(instruments.filter((one) => one.code === '159910')).toHaveLength(1);
  });

  it('短页即停:一页 4 行(< pagesize)读一次就够', async () => {
    const { calls, http } = httpOf([
      page([row('159915', 'a'), row('159916', 'b'), row('159917', 'c'), row('159918', 'd')], { recordcount: 100, pagesize: 10 }),
      page([row('159919', '不该被读到')], { recordcount: 100, pagesize: 10 }),
    ]);
    const instruments = await fetchCatalog(http);
    expect(calls).toHaveLength(1);
    expect(instruments).toHaveLength(4);
  });

  it('空页即停:满页但没有 recordcount 时也能收尾', async () => {
    // recordcount 显式给 undefined 模拟上游没带它 —— 这时只能靠「满页了就再读一页,
    // 读到空页才停」,不能拿一个猜出来的总数去停。
    const full = page(Array.from({ length: 10 }, (_, i) => row(`15993${i}`, `ETF${i}`)), { pagesize: 10, recordcount: undefined });
    const empty = page([], { recordcount: 999, pagesize: 10 });
    const { calls, http } = httpOf([full, empty, page([row('159999', 'x')])]);
    const instruments = await fetchCatalog(http);
    expect(calls).toHaveLength(2);
    expect(instruments).toHaveLength(10);
  });

  it('首页有原始行却一行都解析不出 → 抛错,不静默回空目录', async () => {
    // 上游换列/换页签时,空目录与「深交所没有 ETF」在界面上完全一样。
    const broken = page(Array.from({ length: 2 }, (_, i) => ({ fund_code: `15991${i}` })));
    const { http } = httpOf([broken]);
    await expect(fetchCatalog(http)).rejects.toThrow(/没有可解析的 ETF 行/);
  });

  it('HTTP 502 / 429 折成可读错误(首页失败即整次失败)', async () => {
    const http502 = async (): Promise<{ status: number; body: unknown }> => ({ status: 502, body: null });
    await expect(fetchCatalog(http502, { retries: 0 })).rejects.toThrow(/HTTP 502/);
    const http429 = async (): Promise<{ status: number; body: unknown }> => ({ status: 429, body: null });
    await expect(fetchCatalog(http429, { retries: 0 })).rejects.toThrow(/HTTP 429/);
  });

  it('上报给核心的标的带 type: etf(Vela 的 ETFs 页签只认这个值)', () => {
    expect(venueSymbolOf({ code: '159915', name: '创业板ETF易方达' })).toEqual({
      ticker: '159915',
      description: '创业板ETF易方达',
      type: 'etf',
    });
  });
});

/** 满页(10 行,6 位深市代码)的目录页,用来逼出下一页请求。 */
function fullPage(prefix: string, meta: Record<string, unknown> = {}): unknown {
  return page(Array.from({ length: 10 }, (_, i) => row(`${prefix}${String(i).padStart(2, '0')}`, `ETF${i}`)), {
    pagesize: 10,
    recordcount: 50,
    ...meta,
  });
}

/** 按调用顺序回一组 `[status, body]` 或抛错;记录每次 URL。 */
function scriptedHttp(script: ReadonlyArray<readonly [number, unknown] | Error>): {
  calls: string[];
  http: CatalogHttp;
} {
  const calls: string[] = [];
  return {
    calls,
    http: async (url) => {
      calls.push(url);
      const next = script[calls.length - 1];
      if (next === undefined) throw new Error(`script 用完了(第 ${calls.length} 次)`);
      if (next instanceof Error) throw next;
      return { status: next[0], body: next[1] };
    },
  };
}

describe('目录重试与部分成功', () => {
  it('只重试瞬时失败:429 与 5xx;4xx/3xx/2xx 不重试', () => {
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(500)).toBe(true);
    expect(isRetryableStatus(502)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
    for (const status of [200, 301, 400, 401, 404, 422]) expect(isRetryableStatus(status)).toBe(false);
  });

  it('502 按退避重试,成功后这一页不丢', async () => {
    const delays: number[] = [];
    const { calls, http } = scriptedHttp([
      [502, null],
      [200, fullPage('1599', { recordcount: 10 })],
    ]);
    const out = await fetchCatalog(http, {
      sleep: async (ms) => { delays.push(ms); },
    });
    expect(calls).toHaveLength(2);
    // 第 1 次重试前等一个基数;第二次重试才会翻倍。
    expect(delays).toEqual([CATALOG_RETRY_BASE_MS]);
    expect(out).toHaveLength(10);
  });

  it('429 同样重试,重试用尽才折成限速错误', async () => {
    const { calls, http } = scriptedHttp([[429, null], [429, null], [429, null]]);
    await expect(fetchCatalog(http, { sleep: async () => {} })).rejects.toThrow(/HTTP 429/);
    expect(calls).toHaveLength(3); // 首次 + 两次重试
  });

  it('后续页重试仍失败:返回已抓到的部分并告警,不丢整份目录', async () => {
    const warnings: string[] = [];
    const { calls, http } = scriptedHttp([
      [200, fullPage('1599')],
      [502, null],
      [502, null],
      [502, null],
    ]);
    const out = await fetchCatalog(http, {
      sleep: async () => {},
      warn: (message) => { warnings.push(message); },
    });
    expect(out).toHaveLength(10);
    expect(calls).toHaveLength(4); // 第 1 页 + 第 2 页三次尝试
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('第 2 页');
    expect(warnings[0]).toContain('已收 10 只');
    expect(warnings[0]).toContain('HTTP 502');
  });

  it('网络错误也按瞬时失败重试;后续页仍失败时同样部分成功', async () => {
    const warnings: string[] = [];
    const timeout = new Error('上游请求超时(5000ms),请稍后重试。');
    const { calls, http } = scriptedHttp([
      [200, fullPage('1599')],
      timeout,
      timeout,
      timeout,
    ]);
    const out = await fetchCatalog(http, {
      sleep: async () => {},
      warn: (message) => { warnings.push(message); },
    });
    expect(calls).toHaveLength(4);
    expect(out).toHaveLength(10);
    expect(warnings[0]).toContain('超时');
  });

  it('首页网络错误重试用尽后原样抛出(保留可读原因)', async () => {
    const timeout = new Error('上游请求超时(5000ms),请稍后重试。');
    const { calls, http } = scriptedHttp([timeout, timeout, timeout]);
    await expect(fetchCatalog(http, { sleep: async () => {} })).rejects.toThrow(/超时/);
    expect(calls).toHaveLength(3);
  });

  it('4xx 不重试,也不拿残缺目录收尾(端点/参数变了要显式失败)', async () => {
    const warnings: string[] = [];
    const { calls, http } = scriptedHttp([
      [200, fullPage('1599')],
      [404, null],
    ]);
    await expect(fetchCatalog(http, {
      sleep: async () => {},
      warn: (message) => { warnings.push(message); },
    })).rejects.toThrow(/HTTP 404/);
    expect(calls).toHaveLength(2);
    expect(warnings).toEqual([]);
  });

  it('解析错误不重试(上游形状变了,连打三次只会拿到同一份坏 JSON)', async () => {
    const broken = page([{ fund_code: '159910' }]);
    const { calls, http } = scriptedHttp([[200, broken], [200, broken], [200, broken]]);
    await expect(fetchCatalog(http, { sleep: async () => {} })).rejects.toThrow(/没有可解析的 ETF 行/);
    expect(calls).toHaveLength(1);
  });
});
