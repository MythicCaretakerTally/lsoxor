// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 腾讯 host 侧的 dataset 行为：指数快照与成交趋势（请求 URL、解析、错误分类）。
 *
 * 全部用 fixture,不碰网络:`EgressPort.fetchJson` 由替身注入。
 * @module tests/datasets
 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DatasetError,
  combineTurnoverPoints,
  parseAssignments,
  parseIndexQuotes,
  parseOverseasQuoteFields,
  parseQuoteFields,
  parseSizeStyle,
  parseTurnoverRows,
  quoteUrl,
  resolveMarketStatus,
  createTencentQuoteFacet,
  tencentDatasets,
  turnoverUrl,
} from '../src/host/datasets.ts';
import {

  GLOBAL_CARD_ID,
  HK_SNAPSHOT_DATASET,
  SINA_GLOBAL_DATASET,
  INDEX_QUOTES_DATASET,
  SIZE_STYLE_DATASET,
  QUOTES_DATASET,
  QUOTES_MAX_SYMBOLS,
  TURNOVER_DATASET,
  TENCENT_HK_ASSETS,
  TENCENT_US_ASSETS,
  US_SNAPSHOT_DATASET,
  type IndexQuote,
  type OverseasSnapshotPayload,
} from '../src/shared/datasets.ts';
import { TICKS_DATASET } from '../src/shared/ticks-dataset.ts';

/** 批量报价目标：ticker 按第一个冒号切（夹具里的 id 都是 `venue:ticker`）。 */
function q(ids: readonly string[]): { instrumentId: string; venue: string; ticker: string }[] {
  return ids.map((id) => {
    const at = id.indexOf(':');
    return { instrumentId: id, venue: at < 0 ? id : id.slice(0, at), ticker: at < 0 ? id : id.slice(at + 1) };
  });
}


/** 造一行腾讯 `v_` 快照：默认 38 个位置，按索引覆盖。 */
function quoteLine(code: string, fields: Readonly<Record<number, string>>, width = 38): string {
  const parts = Array.from({ length: width }, () => '0');
  for (const [index, value] of Object.entries(fields)) parts[Number(index)] = value;
  return `v_${code}="${parts.join('~')}";`;
}

/** 四个指数，行情时间都是 2026-11-18 10:00。 */
const QUOTE_TEXT = [
  quoteLine('sh000001', {
    1: '上证指数', 3: '3587.83', 4: '3584.58', 5: '3596.55', 30: '20261118100000',
    31: '3.25', 32: '0.09', 33: '3596.55', 34: '3560.45',
    35: '3587.83/423934832/650231688071', 37: '65023169',
  }),
  quoteLine('sz399001', {
    1: '深证成指', 3: '12000.50', 4: '11900.25', 5: '11950.00', 30: '20261118100000',
    31: '100.25', 32: '0.84', 33: '12010.00', 34: '11940.00',
    35: '12000.50/100/1200000000', 37: '120000',
  }),
  quoteLine('sz399006', {
    1: '创业板指', 3: '2500.10', 4: '2480.00', 5: '2490.00', 30: '20261118100000',
    31: '20.10', 32: '0.81', 33: '2505.00', 34: '2485.00',
    35: '2500.10/100/250000000', 37: '25000',
  }),
  quoteLine('sh000680', {
    1: '科创综指', 3: '1200.00', 4: '1190.00', 5: '1195.00', 30: '20261118100000',
    31: '10.00', 32: '0.84', 33: '1202.00', 34: '1192.00',
    35: '1200.00/100/120000000', 37: '12000',
  }),
].join('\n');

/** 一个记下 URL 的出站替身。 */
function fakePort(
  handler: (url: string) => { status?: number; body?: unknown; error?: Error } = () => ({}),
): { port: EgressPort; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    port: {
      async fetchJson(url: string) {
        urls.push(url);
        const { status = 200, body, error } = handler(url);
        if (error !== undefined) throw error;
        return { status, body };
      },
    },
  };
}

function read(provider: DatasetProvider, params: Record<string, unknown>, port: EgressPort): Promise<unknown> {
  return provider.read({ params, port, signal: new AbortController().signal });
}

function providerOf(id: string, options?: { now?: () => number }): DatasetProvider {
  const found = tencentDatasets(options).find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 dataset ${id}`);
  return found;
}

describe('parseQuoteFields', () => {
  it('取最新价/昨收/开高低/涨跌/成交额/行情时间', () => {
    const fields = parseAssignments(QUOTE_TEXT).get('sh000001')!;
    expect(parseQuoteFields(fields)).toEqual({
      price: 3587.83,
      previousClose: 3584.58,
      open: 3596.55,
      high: 3596.55,
      low: 3560.45,
      change: 3.25,
      changePct: 0.09,
      amount: 650231688071,
      marketTime: '2026-11-18 10:00:00',
    });
  });

  it('价格/昨收缺失或非正时 undefined（不补 0）', () => {
    expect(parseQuoteFields(['', '', '', '', '', ''])).toBeUndefined();
    expect(parseQuoteFields(Array(38).fill('0'))).toBeUndefined();
  });
});

describe('parseIndexQuotes', () => {
  it('四个指数按固定顺序；缺失的进 unavailable', () => {
    const payload = parseIndexQuotes(QUOTE_TEXT);
    expect(payload.quotes.map((one) => one.id)).toEqual(['sse', 'szse', 'chinext', 'star50']);
    expect(payload.unavailable).toEqual([]);
    expect(payload.quotes[0]?.ticker).toBe('sh000001');
    expect(payload.quotes[0]?.amount).toBe(650231688071);
  });

  it('缺一个指数只记 unavailable；全坏/没有 v_ 行才抛', () => {
    const withoutStar = QUOTE_TEXT.split('\n').filter((one) => !one.includes('sh000680')).join('\n');
    expect(parseIndexQuotes(withoutStar).unavailable).toEqual(['star50']);
    expect(() => parseIndexQuotes('v_sh000001="x";')).toThrowError(DatasetError);
    expect(() => parseIndexQuotes('<html></html>')).toThrowError(DatasetError);
  });
});

describe('resolveMarketStatus', () => {
  const quotes = (marketTime: string): IndexQuote[] => [{
    id: 'sse', ticker: 'sh000001', price: 1, previousClose: 1, open: 1, high: 1, low: 1,
    change: 0, changePct: 0, amount: 0, marketTime,
  }];

  it('北京时间五条边界', () => {
    const today = '2026-11-18 10:00:00';
    expect(resolveMarketStatus(Date.parse('2026-11-18T01:00:00Z'), quotes(today))).toBe('preopen');
    expect(resolveMarketStatus(Date.parse('2026-11-18T01:20:00Z'), quotes(today))).toBe('auction');
    expect(resolveMarketStatus(Date.parse('2026-11-18T02:00:00Z'), quotes(today))).toBe('trading');
    expect(resolveMarketStatus(Date.parse('2026-11-18T04:00:00Z'), quotes(today))).toBe('break');
    expect(resolveMarketStatus(Date.parse('2026-11-18T08:00:00Z'), quotes(today))).toBe('closed');
  });

  it('行情日期不是今天、或周末 → closed', () => {
    expect(resolveMarketStatus(Date.parse('2026-11-18T02:00:00Z'), quotes('2026-11-17 15:00:00'))).toBe('closed');
    expect(resolveMarketStatus(Date.parse('2026-11-21T02:00:00Z'), quotes('2026-11-21 10:00:00'))).toBe('closed');
  });
});

describe('tencent:index-quotes', () => {
  it('声明 id/5s；带四个代码请求，载荷带交易状态', async () => {
    const { port, urls } = fakePort(() => ({ body: QUOTE_TEXT }));
    const provider = providerOf(INDEX_QUOTES_DATASET, { now: () => Date.parse('2026-11-18T02:00:00Z') });
    expect(provider.minIntervalMs).toBe(5000);
    const payload = await read(provider, {}, port) as { marketStatus: string; quotes: unknown[]; unavailable: unknown[] };
    expect(payload.marketStatus).toBe('trading');
    expect(payload.quotes).toHaveLength(4);
    expect(urls[0]).toBe(quoteUrl(['sh000001', 'sz399001', 'sz399006', 'sh000680']));
  });

  it('带参数是 bad-args', async () => {
    const { port } = fakePort(() => ({ body: QUOTE_TEXT }));
    await expect(read(providerOf(INDEX_QUOTES_DATASET), { limit: 1 }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('tencent:quotes', () => {
  it('一页代码一次请求，价格/涨跌/成交额原样落到 symbol 上', async () => {
    const { port, urls } = fakePort(() => ({ body: QUOTE_TEXT }));
    const provider = providerOf(QUOTES_DATASET);
    expect(provider.minIntervalMs).toBe(5000);
    const payload = await read(provider, { symbols: 'sh000001, sz399001' }, port) as {
      quotes: Array<{ symbol: string; price: number; changePct: number; amount: number }>;
      unavailable: string[];
    };
    expect(urls).toEqual([quoteUrl(['sh000001', 'sz399001'])]);
    expect(payload.quotes.map((one) => one.symbol)).toEqual(['sh000001', 'sz399001']);
    expect(payload.quotes[0]).toMatchObject({ price: 3587.83, changePct: 0.09, amount: 650231688071 });
    expect(payload.unavailable).toEqual([]);
  });

  it('只有部分代码有行时，缺的进 unavailable，不连坐整批', async () => {
    const onlyShanghai = QUOTE_TEXT.split('\n').filter((one) => !one.includes('sz399001')).join('\n');
    const { port } = fakePort(() => ({ body: onlyShanghai }));
    const payload = await read(providerOf(QUOTES_DATASET), { symbols: 'sh000001,sz399001' }, port) as {
      quotes: unknown[];
      unavailable: string[];
    };
    expect(payload.quotes).toHaveLength(1);
    expect(payload.unavailable).toEqual(['sz399001']);
  });

  it('去重后再看数量上限；重复代码不重复请求', async () => {
    const { port, urls } = fakePort(() => ({ body: QUOTE_TEXT }));
    await read(providerOf(QUOTES_DATASET), { symbols: 'sh000001,SH000001, sh000001' }, port);
    expect(urls[0]).toBe(quoteUrl(['sh000001']));
  });

  it('空/非法/超量 symbols 都是 bad-args，且不发请求', async () => {
    const { port, urls } = fakePort(() => ({ body: QUOTE_TEXT }));
    const provider = providerOf(QUOTES_DATASET);
    for (const symbols of [
      '',
      '600519',
      'hk00700',
      Array.from({ length: QUOTES_MAX_SYMBOLS + 1 }, (_, at) => `sh${600000 + at}`).join(','),
    ]) {
      await expect(read(provider, { symbols }, port)).rejects.toMatchObject({ code: 'bad-args' });
    }
    expect(urls).toEqual([]);
  });

  it('没有 v_ 行是 upstream-error（接口坏了，不是「这批全停牌」）', async () => {
    const { port } = fakePort(() => ({ body: '<html></html>' }));
    await expect(read(providerOf(QUOTES_DATASET), { symbols: 'sh000001' }, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});

/* ── 成交趋势 ─────────────────────────────────────────────────────── */

/**
 * 一份 `newfqkline` 响应：每行 11 列，**下标 8 是成交额（万元）**。
 * @param code - 指数代码（响应节点键）。
 * @param rows - `[日期, 成交额万元]`。
 */
function klineBody(code: string, rows: ReadonlyArray<readonly [string, number]>): unknown {
  return {
    code: 0,
    data: {
      [code]: {
        day: rows.map(([date, amountWan]) => [
          date, '0', '0', '0', '0', '0', {}, '0', String(amountWan), '0', '0',
        ]),
        qt: { [code]: [] },
      },
    },
  };
}

/** 沪、深各三天；19 日缺一根（只用来验证交集，不参与断言）。 */
const TURNOVER_BODIES: Readonly<Record<string, unknown>> = {
  sh000001: klineBody('sh000001', [
    ['2026-11-14', 100],
    ['2026-11-17', 200],
    ['2026-11-18', 300],
  ]),
  sz399001: klineBody('sz399001', [
    ['2026-11-14', 400],
    ['2026-11-17', 500],
    ['2026-11-18', 600],
  ]),
};

/** 按 URL 里的 symbol 返回对应的日线 fixture。 */
function turnoverPort(): { port: EgressPort; urls: string[] } {
  return fakePort((url) => {
    const code = /param=(sh000001|sz399001)/.exec(url)?.[1];
    return { body: code === undefined ? {} : TURNOVER_BODIES[code] };
  });
}

describe('tencent:turnover', () => {
  it('两市按日合计、升序、按 limit 截断；请求走 newfqkline 的沪+深', async () => {
    const { port, urls } = turnoverPort();
    const payload = await read(providerOf(TURNOVER_DATASET), { limit: 2 }, port) as {
      points: Array<{ date: string; amount: number }>;
    };
    // 每万元 ×10^4：沪 1/2/3 百万 + 深 4/5/6 百万 = 5/7/9 百万。
    expect(payload.points).toEqual([
      { date: '2026-11-17', amount: 7_000_000 },
      { date: '2026-11-18', amount: 9_000_000 },
    ]);
    // 载荷只有 points：消费方自己从最后两个点算「最新 / 上一交易日」。
    expect(Object.keys(payload)).toEqual(['points']);
    expect(urls).toHaveLength(2);
    for (const url of urls) {
      expect(url).toContain('/appstock/app/newfqkline/get');
      // 多取 5 根再截断：limit=2 → 请求 7 根。
      expect(url).toMatch(/param=(?:sh000001|sz399001),day,,,7,$/);
    }
  });

  it('缺省 limit 是 30；请求 35 根', async () => {
    const { port, urls } = turnoverPort();
    const payload = await read(providerOf(TURNOVER_DATASET), {}, port) as { points: unknown[] };
    expect(payload.points).toHaveLength(3);
    expect(urls[0]).toContain(',day,,,35,');
  });

  it('只保留两个市场都有的交易日', async () => {
    const sh = klineBody('sh000001', [['2026-11-17', 100], ['2026-11-18', 200]]);
    const sz = klineBody('sz399001', [['2026-11-18', 300], ['2026-11-19', 400]]);
    const { port } = fakePort((url) => ({
      body: url.includes('sh000001') ? sh : sz,
    }));
    const payload = await read(providerOf(TURNOVER_DATASET), {}, port) as { points: unknown[] };
    expect(payload.points).toEqual([{ date: '2026-11-18', amount: 5_000_000 }]);
  });

  it('429 折 rate-limited，不换主机重试', async () => {
    const { port, urls } = fakePort(() => ({ status: 429, body: {} }));
    await expect(read(providerOf(TURNOVER_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'rate-limited' });
    // 每个市场一次请求；429 不触发主备回退（换一台也还是被限速）。
    expect(urls).toHaveLength(2);
    expect(urls.every((url) => url.startsWith('https://ifzq.gtimg.cn/'))).toBe(true);
  });

  it('结构缺失/没有 day 序列是 upstream-error；空 day 是空载荷', async () => {
    const missing = fakePort(() => ({ body: { code: 0, data: {} } }));
    await expect(read(providerOf(TURNOVER_DATASET), {}, missing.port))
      .rejects.toMatchObject({ code: 'upstream-error' });

    const empty = fakePort((url) => ({
      body: klineBody(/param=(sh000001|sz399001)/.exec(url)![1]!, []),
    }));
    const payload = await read(providerOf(TURNOVER_DATASET), {}, empty.port) as { points: unknown[] };
    expect(payload.points).toEqual([]);
  });

  it('把只带 OHLCV 的旧行当成结构错误（不能拿成交量冒充成交额）', async () => {
    const oldRows = fakePort((url) => {
      const code = /param=(sh000001|sz399001)/.exec(url)![1]!;
      return {
        body: {
          code: 0,
          data: { [code]: { day: [['2026-11-18', '1', '2', '3', '0', '100']] } },
        },
      };
    });
    await expect(read(providerOf(TURNOVER_DATASET), {}, oldRows.port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('limit 类型不对是 bad-args；越界夹到 1–100', async () => {
    const { port } = turnoverPort();
    await expect(read(providerOf(TURNOVER_DATASET), { limit: '30' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    const upper = await read(providerOf(TURNOVER_DATASET), { limit: 999 }, turnoverPort().port) as { points: unknown[] };
    expect(upper.points).toHaveLength(3);
    const lower = await read(providerOf(TURNOVER_DATASET), { limit: 0 }, turnoverPort().port) as { points: unknown[] };
    expect(lower.points).toHaveLength(1);
  });
});

describe('parseTurnoverRows', () => {
  it('下标 8 是万元：乘 10^4 得元；坏行丢掉，全坏才抛', () => {
    expect(parseTurnoverRows(klineBody('sh000001', [['2026-11-18', 65023168.81]]), 'sh000001'))
      .toEqual([{ date: '2026-11-18', amount: 650_231_688_100 }]);

    const withBad = {
      code: 0,
      data: {
        sh000001: {
          day: [
            ['2026-11-17', '0', '0', '0', '0', '0', {}, '0', '100', '0', '0'],
            ['bad-date', '0', '0', '0', '0', '0', {}, '0', '100', '0', '0'],
            ['2026-11-18', '0', '0', '0', '0', '0', {}, '0', '-1', '0', '0'],
          ],
        },
      },
    };
    expect(parseTurnoverRows(withBad, 'sh000001')).toEqual([{ date: '2026-11-17', amount: 1_000_000 }]);

    const allBad = { code: 0, data: { sh000001: { day: [['x'], []] } } };
    expect(() => parseTurnoverRows(allBad, 'sh000001')).toThrowError(DatasetError);
  });

  it('缺少 day 序列 / code 非 0 是 upstream-error', () => {
    expect(() => parseTurnoverRows({ code: 0, data: { sh000001: {} } }, 'sh000001')).toThrowError(DatasetError);
    expect(() => parseTurnoverRows({ code: 11, data: {} }, 'sh000001')).toThrowError(DatasetError);
  });
});

describe('combineTurnoverPoints', () => {
  it('交集、升序、相加并按 limit 截断', () => {
    expect(combineTurnoverPoints([
      [{ date: '2026-11-18', amount: 1 }, { date: '2026-11-17', amount: 2 }],
      [{ date: '2026-11-17', amount: 10 }, { date: '2026-11-18', amount: 20 }],
    ], 1)).toEqual([{ date: '2026-11-18', amount: 21 }]);
  });

  it('空输入是空数组，不抛', () => {
    expect(combineTurnoverPoints([], 30)).toEqual([]);
    expect(combineTurnoverPoints([[], []], 30)).toEqual([]);
  });
});

/** 港美快照的一行；字段位置与真实报文一致（3 价、4 昨收、5 开、30 时间、31/32 涨跌、33/34 高低下、37 成交额）。 */
function overseasLine(symbol: string, fields: Readonly<Record<number, string>>): string {
  return quoteLine(symbol, fields, 40);
}

describe('港美快照', () => {
  it('列序与 A 股相同，行情时间把 / 归一成 -', () => {
    const text = overseasLine('hk00700', {
      3: '352.000', 4: '341.000', 5: '340.000', 30: '2026/11/27 16:09:04',
      31: '11.000', 32: '3.23', 33: '353.400', 34: '339.600',
    });
    const fields = parseAssignments(text).get('hk00700')!;
    expect(parseOverseasQuoteFields(fields)).toEqual({
      price: 352,
      previousClose: 341,
      open: 340,
      high: 353.4,
      low: 339.6,
      change: 11,
      changePct: 3.23,
      marketTime: '2026-11-27 16:09:04',
    });
  });

  it('缺关键字段时整行丢弃', () => {
    const fields = parseAssignments(overseasLine('usAAPL', { 3: '0', 4: '355' })).get('usAAPL')!;
    expect(parseOverseasQuoteFields(fields)).toBeUndefined();
  });

  it('港股快照：一次请求带全部 15 个代码，缺行进 unavailable', async () => {
    const { port, urls } = fakePort(() => ({
      body: [
        overseasLine('hkHSI', { 3: '22694.77', 4: '22226.88', 5: '22263.7', 30: '2026/11/27 18:30:57', 31: '467.89', 32: '2.11', 33: '22781.03', 34: '22263.7' }),
      ].join('\n'),
    }));
    const payload = await read(providerOf(HK_SNAPSHOT_DATASET), {}, port) as OverseasSnapshotPayload;
    expect(urls).toHaveLength(1);
    expect(urls[0]).toBe(quoteUrl(TENCENT_HK_ASSETS.map((asset) => asset.symbol)));
    expect(payload.quotes).toHaveLength(1);
    expect(payload.quotes[0]).toMatchObject({ id: 'hsi', price: 22694.77, changePct: 2.11 });
    expect(payload.unavailable).toHaveLength(14);
    expect(payload.unavailable).toContain('00700');
  });

  it('美股快照：一行都解析不出 → upstream-error', async () => {
    const { port } = fakePort(() => ({ body: 'v_usAAPL="200~苹果~AAPL.OQ";' }));
    await expect(read(providerOf(US_SNAPSHOT_DATASET), {}, port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('美股快照：15 个代码与新浪 id 对齐', () => {
    expect(TENCENT_US_ASSETS.map((asset) => asset.id)).toEqual([
      'dji', 'ixic', 'spx', 'aapl', 'msft', 'nvda', 'tsla', 'amzn', 'googl',
      'meta', 'pdd', 'baba', 'jd', 'nio', 'bidu',
    ]);
  });
});

describe('声明', () => {
  it('七个 read-only dataset：指数/规模 5s、成交趋势 60s、批量行情 5s、港美快照 10s、逐笔 30s', () => {
    const all = tencentDatasets();
    expect(all.map((one) => one.id)).toEqual([
      INDEX_QUOTES_DATASET, SIZE_STYLE_DATASET, TICKS_DATASET, TURNOVER_DATASET, 'tencent:global', QUOTES_DATASET,
      HK_SNAPSHOT_DATASET, US_SNAPSHOT_DATASET,
    ]);
    expect(all[2]?.minIntervalMs).toBe(30_000);
    expect(all[4]?.minIntervalMs).toBe(10_000);
    expect(all[6]?.minIntervalMs).toBe(10_000);
    expect(all[7]?.minIntervalMs).toBe(10_000);
    expect(all[0]?.minIntervalMs).toBe(5000);
    expect(all[1]?.minIntervalMs).toBe(5000);
    expect(all[3]?.minIntervalMs).toBe(60_000);
    expect(all[3]?.cacheTtlMs).toBe(60_000);
    expect(all[5]?.minIntervalMs).toBe(5000);
    expect(all[5]?.cacheTtlMs).toBe(5000);
    for (const provider of all) {
      expect(provider.subscribe).toBeUndefined();
      expect(provider.control).toBeUndefined();
      expect(provider.title.zh.length).toBeGreaterThan(0);
      expect(provider.title.en.length).toBeGreaterThan(0);
    }
  });

  it('成交趋势的 limit 声明 1–100、缺省 30', () => {
    const turnover = providerOf(TURNOVER_DATASET);
    const spec = turnover.params?.['limit'] as { type?: string; description?: string } | undefined;
    expect(spec).toMatchObject({ type: 'number' });
    expect(spec?.description).toContain('1–100');
    expect(spec?.description).toContain('30');
  });

});

describe('turnoverUrl', () => {
  it('拼出 newfqkline 路径与数量（复权参数留空）', () => {
    expect(turnoverUrl('https://ifzq.gtimg.cn', 'sh000001', 35))
      .toBe('https://ifzq.gtimg.cn/appstock/app/newfqkline/get?param=sh000001,day,,,35,');
  });
});


describe('tencent QuoteFacet', () => {
  it('换手/量比写进 cells', async () => {
    const port = {
      fetchJson: async () => ({ status: 200, body: quoteLine('sh600519', {
        1: '贵州茅台', 3: '1500.00', 4: '1480.00', 5: '1490.00', 30: '20261118100000',
        31: '20.00', 32: '1.35', 33: '1510.00', 34: '1470.00',
        35: '1500.00/100/150000000', 37: '15000', 38: '1.5', 49: '1.2',
      }, 50) }),
    } as unknown as EgressPort;
    const batch = await createTencentQuoteFacet().quote(q(['tencent:600519']),
      port,
      { fields: ['turnover', 'vr'] },
    );
    expect(batch.rows[0]?.cells).toEqual({ turnover: 1.5, vr: 1.2 });
  });

  it('ETF 裸代码 510050 也认（5 开头补 sh）', async () => {
    const port = {
      fetchJson: async () => ({ status: 200, body: quoteLine('sh510050', {
        1: '上证50ETF', 3: '2.882', 4: '2.880', 30: '20261209100700', 31: '0.002', 32: '0.07',
      }, 50) }),
    } as unknown as EgressPort;
    const facet = createTencentQuoteFacet();
    expect(facet.caps.markets).toEqual(['stock', 'etf']);
    const batch = await facet.quote(q(['tencent:510050']), port);
    expect(batch.rows[0]).toMatchObject({ ticker: '510050', price: 2.882, prevClose: 2.88 });
  });

  it('估值与规模写进 cells（市值折成元，0 不当值）', async () => {
    const port = {
      fetchJson: async () => ({ status: 200, body: quoteLine('sh600519', {
        1: '贵州茅台', 3: '1472.36', 4: '1469.00', 5: '1469.99', 30: '20261127161454',
        31: '3.36', 32: '0.23', 33: '1481.41', 34: '1452.99',
        35: '1472.36/39808/5849112431', 37: '584911', 38: '0.32',
        39: '22.40', 44: '18405.70', 45: '18405.70', 46: '6.79', 49: '0.81', 52: '21.41',
      }, 60) }),
    } as unknown as EgressPort;
    const facet = createTencentQuoteFacet();
    const batch = await facet.quote(q(['tencent:600519']), port, {
      fields: ['pe', 'pe-static', 'pb', 'market-cap', 'float-market-cap'],
    });
    expect(batch.rows[0]?.cells).toEqual({
      pe: 22.4,
      'pe-static': 21.41,
      pb: 6.79,
      'market-cap': 18405.7 * 1e8,
      'float-market-cap': 18405.7 * 1e8,
    });
  });

  it('亏损股 PE/PB 为 0 时不写 cells（0 不是有效估值）', async () => {
    const port = {
      fetchJson: async () => ({ status: 200, body: quoteLine('sz300750', {
        1: '宁德时代', 3: '300.00', 4: '298.00', 30: '20261118100000',
        31: '2.00', 32: '0.67', 33: '302.00', 34: '297.00',
        35: '300.00/100/3000000', 37: '300', 39: '0', 46: '0', 52: '0', 44: '0', 45: '0',
      }, 60) }),
    } as unknown as EgressPort;
    const batch = await createTencentQuoteFacet().quote(q(['tencent:300750']), port, {
      fields: ['pe', 'pe-static', 'pb', 'market-cap', 'float-market-cap'],
    });
    expect(batch.rows[0]?.cells).toBeUndefined();
  });

  it('只返回被要求的 cells；不传 options 没有 cells', async () => {
    const port = {
      fetchJson: async () => ({ status: 200, body: quoteLine('sh600519', {
        1: '贵州茅台', 3: '1500.00', 4: '1480.00', 5: '1490.00', 30: '20261118100000',
        31: '20.00', 32: '1.35', 33: '1510.00', 34: '1470.00',
        35: '1500.00/100/150000000', 37: '15000',
      }) }),
    } as unknown as EgressPort;
    const facet = createTencentQuoteFacet();
    const batch = await facet.quote(q(['tencent:600519']), port, { fields: ['open', 'high', 'vr'] });
    expect(batch.rows[0]?.cells).toEqual({ open: 1490, high: 1510 });
    const base = await facet.quote(q(['tencent:600519']), port);
    expect(base.rows[0]?.cells).toBeUndefined();
  });

  it('按 instrumentId 批量报价，缺行进 missing', async () => {
    const port = {
      fetchJson: async () => ({ status: 200, body: quoteLine('sh600519', {
        1: '贵州茅台', 3: '1500.00', 4: '1480.00', 30: '20261118100000',
        31: '20.00', 32: '1.35', 33: '1510.00', 34: '1470.00',
        35: '1500.00/100/150000000', 37: '15000',
      }) }),
    } as unknown as EgressPort;
    const batch = await createTencentQuoteFacet().quote(q(['tencent:600519', 'tencent:000001']), port);
    expect(batch.rows[0]).toMatchObject({
      instrumentId: 'tencent:600519', price: 1500, prevClose: 1480, pct: 1.35, chg: 20,
    });
    expect(batch.missing).toEqual([{ instrumentId: 'tencent:000001', venue: 'tencent', ticker: '000001' }]);
  });
});

describe('全球快照（market:global 的第二源）', () => {
  /** 股票指数用标准列序；外盘期货是 hf_ 的列序。 */
  const TEXT = [
    quoteLine('sh000001', {
      3: '3622.43', 4: '3600.62', 5: '3600.10', 30: '20261208112218',
      31: '21.81', 32: '0.61', 33: '3623.53', 34: '3583.17',
    }),
    quoteLine('hkHSI', {
      3: '22512.590', 4: '22351.860', 5: '22398.400', 30: '2026/12/08 11:07:17',
      31: '160.730', 32: '0.72', 33: '22558.950', 34: '22315.630',
    }),
    quoteLine('usIXIC', {
      3: '23826.04', 4: '24186.78', 5: '23920.16', 30: '2026-12-07 17:15:59',
      31: '-360.74', 32: '-1.49', 33: '23971.64', 34: '23720.29',
    }),
    'v_hf_OIL="89.57,-0.36,89.56,89.57,89.73,89.14,11:22:03,89.89,89.50,0,2,3,2026-12-08,布伦特原油";',
    'v_hf_GC="3810.37,0.68,3809.20,3810.40,3820.90,3786.60,11:22:04,3805.20,3800.10,0,2,1,2026-12-08,纽约黄金";',
  ].join('\n');

  it('解析五个资产，韩综/日经明说 unavailable', async () => {
    const port = {
      async fetchJson() { return { status: 200, body: TEXT }; },
    } as unknown as EgressPort;
    const payload = await read(providerOf('tencent:global'), {}, port) as {
      quotes: Array<{ id: string; price: number; changePct: number; marketTime?: string }>;
      unavailable: string[];
    };
    expect(payload.quotes.map((one) => one.id)).toEqual(['sse', 'hangSeng', 'nasdaq', 'brent', 'newYorkGold']);
    expect(payload.quotes[0]).toMatchObject({ price: 3622.43, changePct: 0.61 });
    expect(payload.quotes[3]?.changePct).toBeCloseTo((-0.36 / 89.89) * 100);
    expect(payload.unavailable).toEqual(['kospi', 'nikkei']);
  });

  it('一行都解析不出时报 upstream-error', async () => {
    const port = {
      async fetchJson() { return { status: 200, body: '<html>blocked</html>' }; },
    } as unknown as EgressPort;
    await expect(read(providerOf('tencent:global'), {}, port)).rejects.toMatchObject({ code: 'upstream-error' });
  });
});

/* ── 大小盘对比 ─────────────────────────────────────────────── */

/** 四个规模指数，行情时间都是 2026-12-09 11:27。 */
const SIZE_TEXT = [
  quoteLine('sh000300', {
    3: '3988.12', 4: '4013.84', 5: '3999.21', 30: '20261209112700',
    31: '-25.72', 32: '-0.64', 33: '4003.74', 34: '3981.29',
    35: '3988.12/1/1',
  }),
  quoteLine('sh000905', {
    3: '6447.34', 4: '6523.39', 5: '6479.90', 30: '20261209112700',
    31: '-76.05', 32: '-1.17', 33: '6527.07', 34: '6433.62',
    35: '6447.34/1/1',
  }),
  quoteLine('sh000852', {
    3: '6070.11', 4: '6175.06', 5: '6140.09', 30: '20261209112700',
    31: '-104.95', 32: '-1.70', 33: '6142.30', 34: '6061.20',
    35: '6070.11/1/1',
  }),
  quoteLine('sz399303', {
    3: '8024.56', 4: '8161.58', 5: '8116.27', 30: '20261209112700',
    31: '-137.02', 32: '-1.68', 33: '8120.10', 34: '8008.30',
    35: '8024.56/1/1',
  }),
].join('\n');

describe('parseSizeStyle', () => {
  it('四档按固定顺序；缺失的进 unavailable', () => {
    const payload = parseSizeStyle(SIZE_TEXT);
    expect(payload.quotes.map((one) => one.id)).toEqual(['large', 'mid', 'small', 'micro']);
    expect(payload.quotes[0]).toEqual({ id: 'large', ticker: '000300', price: 3988.12, changePct: -0.64 });
    expect(payload.unavailable).toEqual([]);
    const withoutMicro = SIZE_TEXT.split('\n').filter((one) => !one.includes('sz399303')).join('\n');
    expect(parseSizeStyle(withoutMicro).unavailable).toEqual(['micro']);
    expect(() => parseSizeStyle('<html></html>')).toThrowError(DatasetError);
  });

  it('一次请求四个代码；不接受参数', async () => {
    const { port, urls } = fakePort(() => ({ body: SIZE_TEXT }));
    const provider = providerOf(SIZE_STYLE_DATASET);
    expect(provider.minIntervalMs).toBe(5000);
    const payload = await read(provider, {}, port) as { quotes: unknown[] };
    expect(payload.quotes).toHaveLength(4);
    expect(urls[0]).toBe(quoteUrl(['sh000300', 'sh000905', 'sh000852', 'sz399303']));
    await expect(read(provider, { limit: 1 }, port)).rejects.toMatchObject({ code: 'bad-args' });
  });
});
