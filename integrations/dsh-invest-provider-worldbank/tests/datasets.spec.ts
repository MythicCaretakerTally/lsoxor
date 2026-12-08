// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Pink Sheet 的解析契约：参数、链接发现、xlsx 表头/数据、分组、时间与错误。
 *
 * 工作簿在测试里用 `xlsx` 现场构造（表头 + 两个月 + `…`/空值），不塞真实大文件。
 */

import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DatasetError,
  discoverXlsxUrl,
  indexGroupOf,
  paramsOf,
  parseCommodities,
  priceGroupOf,
  worldbankDatasets,
} from '../src/host/datasets.ts';
import {
  COMMODITIES_DATASET,
  PAGE_URL,
  XLSX_FALLBACK_URL,
  XLSX_FILE,
  monthOfLabel,
  type CommodityPayload,
} from '../src/shared/datasets.ts';

/** `Monthly Prices` 的表头：3 个能源、1 个农业、2 个化肥、2 个金属 + 1 个没归属的列。 */
const PRICES_ROWS: unknown[][] = [
  ['World Bank Commodity Price Data (The Pink Sheet)'],
  ['monthly prices in nominal US dollars, 1960 to present'],
  ['(monthly series are available only in nominal US dollars)'],
  ['Updated on November 03, 2026'],
  [null, 'Crude oil, average', 'Crude oil, Brent', 'Coal, South African **', 'Cocoa', 'Urea ', 'Gold', 'Lead', 'DAP', 'Mystery series'],
  [null, '($/bbl)', '($/bbl)', '($/mt)', '($/kg)', '($/mt)', '($/troy oz)', '($/mt)', '($/mt)', '($/unit)'],
  ['1960M01', 1.6, 1.6, '…', 0.63, 42.3, 35, 206, '...', 7],
  ['1960M02', 1.5, '…', '…', 0.61, 41, '…', 204, 300, 8],
  ['1960M03', 2.5, 3.5, 100, null, 40, 36, 210, 310, 9],
];

/**
 * `Monthly Indices` 的阶梯式分组表头（照上游 2026-11 的真实形状）：
 * 父标签在左上、叶标签在右下，`Non-energy` 是「非能源」总指数。
 */
const INDICES_ROWS: unknown[][] = [
  ['World Bank Commodity Price Data (The Pink Sheet)'],
  ['monthly indices based on nominal US dollars, 2010=100, 1960 to present'],
  ['(monthly series are available only in nominal US dollar terms)'],
  ['Updated on November 03, 2026'],
  [],
  [null, 'Total Index', 'Energy', 'Non-energy **', null, null, null, null, null, null, null, null, null, null, null, null, 'Precious Metals'],
  [null, null, null, null, 'Agriculture **', null, null, null, null, null, null, null, null, 'Fertilizers **', 'Metals  & Minerals', null, null],
  [null, null, null, null, null, 'Beverages', 'Food **', null, null, null, 'Raw Materials', null, null, null, null, 'Base Metals (ex. iron ore)', null],
  [null, null, null, ' ', ' ', null, ' ', 'Oils & Meals', 'Grains', 'Other Food **', ' ', 'Timber', 'Other Raw Mat.', ' ', null, null, ' '],
  ['1960M01', 7.6, 2.1, 18.8, 22, 25.4, 21.2, 23.2, 23.6, 16.4, 22.3, 16.2, 29, 12.9, 12.9, 14.1, 3.3],
  ['1960M02', 7.6, 2.1, 18.7, 21.8, 25.1, 20.9, 22.5, 23.4, 16.5, 22.4, 16.2, 29, 12.9, 12.9, 14.1, 3.3],
];

/** 现场构造一份 xlsx（两个页签，与上游同名）。 */
function workbookBytes(
  sheets: Readonly<Record<string, unknown[][]>> = { 'Monthly Prices': PRICES_ROWS, 'Monthly Indices': INDICES_ROWS },
): Uint8Array {
  const book = XLSX.utils.book_new();
  for (const [title, rows] of Object.entries(sheets)) {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    // 上游的表头是合并单元格；解析只看左上角的值，这里把它带上。
    if (title === 'Monthly Indices') sheet['!merges'] = [{ s: { r: 5, c: 4 }, e: { r: 5, c: 5 } }];
    XLSX.utils.book_append_sheet(book, sheet, title);
  }
  return new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

/** 不联网的字节端口：按 URL 回 HTML 或 xlsx 字节，并记录每次请求。 */
interface Reply {
  readonly status?: number;
  readonly body?: unknown;
  readonly bytes?: Uint8Array;
}

function fakePort(handler: (url: string) => Reply): {
  port: EgressPort;
  calls: Array<{ url: string; headers?: Readonly<Record<string, string>>; binary?: true }>;
} {
  const calls: Array<{ url: string; headers?: Readonly<Record<string, string>>; binary?: true }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: {
        headers?: Readonly<Record<string, string>>;
        binary?: true;
      }) {
        calls.push({
          url,
          ...(init?.headers === undefined ? {} : { headers: init.headers }),
          ...(init?.binary === undefined ? {} : { binary: init.binary }),
        });
        const { status = 200, body, bytes } = handler(url);
        return { status, body, ...(bytes === undefined ? {} : { bytes }) };
      },
    },
  };
}

/** 一次真实形态的 read：页面给链接 + 下载 xlsx。 */
function readWith(handler: (url: string) => Reply, params: Record<string, unknown> = {}): {
  payload: Promise<unknown>;
  calls: Array<{ url: string; headers?: Readonly<Record<string, string>>; binary?: true }>;
} {
  const fake = fakePort(handler);
  const provider = providerOf(COMMODITIES_DATASET);
  return {
    payload: provider.read({ params, port: fake.port, signal: new AbortController().signal }),
    calls: fake.calls,
  };
}

/** 按 id 取 provider。 */
function providerOf(id: string): DatasetProvider {
  const found = worldbankDatasets().find((one) => one.id === id);
  if (found === undefined) throw new Error(`没有 dataset ${id}`);
  return found;
}

/** 直接解析构造出来的工作簿。 */
function parse(bytes: Uint8Array, params: Record<string, unknown> = {}): CommodityPayload {
  return parseCommodities(bytes, paramsOf(params));
}

const SIGNAL = new AbortController().signal;

describe('声明', () => {
  it('一个只读 dataset，月频节奏 6h，参数表齐全', () => {
    const all = worldbankDatasets();
    expect(all.map((one) => one.id)).toEqual([COMMODITIES_DATASET]);
    const provider = all[0]!;
    expect(provider.minIntervalMs).toBe(6 * 60 * 60 * 1000);
    expect(provider.cacheTtlMs).toBe(6 * 60 * 60 * 1000);
    expect(provider.subscribe).toBeUndefined();
    expect(provider.title.zh.length).toBeGreaterThan(0);
    expect(Object.keys(provider.params ?? {}).sort()).toEqual(
      ['commodity', 'from', 'group', 'limit', 'sheet', 'to'],
    );
  });
});

describe('paramsOf', () => {
  it('缺省 prices / energy / limit=600，可选参数缺省不出现', () => {
    expect(paramsOf({})).toEqual({ sheet: 'prices', group: 'energy', limit: 600 });
  });

  it('收下 indices / 组 / 品种 / 月份区间 / limit', () => {
    expect(paramsOf({
      sheet: 'indices',
      group: 'all',
      commodity: ' Brent ',
      from: '1960-01',
      to: '2026-10',
      limit: 2000,
    })).toEqual({
      sheet: 'indices',
      group: 'all',
      commodity: 'Brent',
      from: '1960-01',
      to: '2026-10',
      limit: 2000,
    });
  });

  it('形状不合法的参数一律 bad-args', () => {
    const cases: Array<Record<string, unknown>> = [
      { sheet: 'price' },
      { sheet: 1 },
      { group: 'metal' },
      { group: 'ALL' },
      { limit: 0 },
      { limit: 2001 },
      { limit: 1.5 },
      { limit: '10' },
      { from: '1960-1' },
      { from: '1960-13' },
      { from: '1960/01' },
      { from: 196001 },
      { to: '2026-00' },
      { commodity: '' },
      { commodity: '   ' },
      { commodity: 42 },
      { commodity: 'x'.repeat(65) },
    ];
    for (const params of cases) {
      expect(() => paramsOf(params), JSON.stringify(params)).toThrow(DatasetError);
      try {
        paramsOf(params);
      } catch (error) {
        expect((error as DatasetError).code).toBe('bad-args');
      }
    }
  });

  it('from 晚于 to → bad-args', () => {
    expect(() => paramsOf({ from: '2026-10', to: '2026-09' })).toThrow(/不能晚于/);
  });
});

describe('monthOfLabel', () => {
  it('认 M01 / M1 / 已规范化的月份', () => {
    expect(monthOfLabel('1960M01')).toBe('1960-01');
    expect(monthOfLabel('1960M1')).toBe('1960-01');
    expect(monthOfLabel(' 2026M10 ')).toBe('2026-10');
    expect(monthOfLabel('2026-10')).toBe('2026-10');
    expect(monthOfLabel('1960M13')).toBeUndefined();
    expect(monthOfLabel('not a month')).toBeUndefined();
    expect(monthOfLabel(42)).toBeUndefined();
  });
});

describe('分组关键词', () => {
  it('价格页签：能源 / 农业 / 化肥 / 金属，按优先级不重叠', () => {
    const cases: Array<[string, string | undefined]> = [
      ['Crude oil, Brent', 'energy'],
      ['Coal, South African', 'energy'],
      ['Liquefied natural gas, Japan', 'energy'],
      ['Natural gas index', 'energy'],
      ['Cocoa', 'agriculture'],
      ['Coconut oil', 'agriculture'],
      ['Rice, Thai 5%', 'agriculture'],
      ['Shrimps, Mexican', 'agriculture'],
      ['Logs, Malaysian', 'agriculture'],
      ['Urea', 'fertilizers'],
      ['Potassium chloride', 'fertilizers'],
      ['Gold', 'metals'],
      ['Iron ore, cfr spot', 'metals'],
      ['Silver', 'metals'],
      ['Mystery series', undefined],
    ];
    for (const [label, group] of cases) expect(priceGroupOf(label), label).toBe(group);
  });

  it('指数页签：分组名来自上游表头；总指数没有归属', () => {
    const cases: Array<[string, string | undefined]> = [
      ['Energy', 'energy'],
      ['Non-energy', undefined],
      ['Total Index', undefined],
      ['Agriculture', 'agriculture'],
      ['Beverages', 'agriculture'],
      ['Oils & Meals', 'agriculture'],
      ['Other Raw Mat.', 'agriculture'],
      ['Fertilizers', 'fertilizers'],
      ['Metals & Minerals', 'metals'],
      ['Base Metals (ex. iron ore)', 'metals'],
      ['Precious Metals', 'metals'],
    ];
    for (const [label, group] of cases) expect(indexGroupOf(label), label).toBe(group);
  });
});

describe('链接发现', () => {
  it('页面里有链接时用页面上的地址', async () => {
    const link = 'https://mirror.test/en/doc/abc-0050012026/related/CMO-Historical-Data-Monthly.xlsx';
    const fake = fakePort((url) => (url === PAGE_URL
      ? { body: `<a href="${link}">Monthly prices</a>` }
      : { bytes: workbookBytes() }));
    await expect(discoverXlsxUrl(fake.port.fetchJson)).resolves.toBe(link);
  });

  it('页面没有链接 / 页面失败时回退常量', async () => {
    for (const reply of [{ body: '<html><body>No files</body></html>' }, { status: 503 }, { body: { not: 'html' } }] as Reply[]) {
      const fake = fakePort(() => reply);
      await expect(discoverXlsxUrl(fake.port.fetchJson)).resolves.toBe(XLSX_FALLBACK_URL);
    }
    await expect(discoverXlsxUrl(async () => { throw new Error('ECONNRESET'); }))
      .resolves.toBe(XLSX_FALLBACK_URL);
  });
});

describe('parseCommodities', () => {
  it('价格页签：月份折成 YYYY-MM，`…` / `...` / 空值跳过，脚注星号去掉', () => {
    const payload = parse(workbookBytes(), { group: 'all' });
    const ids = payload.readings.map((one) => one.id);
    expect(ids).toEqual([
      'Crude oil, average',
      'Crude oil, Brent',
      'Coal, South African',
      'Cocoa',
      'Urea',
      'Gold',
      'Lead',
      'DAP',
      'Mystery series',
    ]);
    for (const reading of payload.readings) expect(reading.unit).toBe('usd');
    const brent = payload.readings.find((one) => one.id === 'Crude oil, Brent')!;
    expect(brent.points).toEqual([
      { date: '1960-01', value: 1.6 },
      { date: '1960-03', value: 3.5 },
    ]);
    const cocoa = payload.readings.find((one) => one.id === 'Cocoa')!;
    expect(cocoa.points.map((one) => one.date)).toEqual(['1960-01', '1960-02']);
  });

  it('指数页签：阶梯表头取叶标签，单位是 index', () => {
    const payload = parse(workbookBytes(), { sheet: 'indices', group: 'agriculture' });
    expect(payload.readings.map((one) => one.id)).toEqual([
      'Agriculture',
      'Beverages',
      'Food',
      'Oils & Meals',
      'Grains',
      'Other Food',
      'Raw Materials',
      'Timber',
      'Other Raw Mat.',
    ]);
    for (const reading of payload.readings) expect(reading.unit).toBe('index');
    expect(payload.readings[0]!.points).toEqual([
      { date: '1960-01', value: 22 },
      { date: '1960-02', value: 21.8 },
    ]);
  });

  it('组筛选：prices 与 indices 各按自己的分组来源', () => {
    const prices = (group: string) => parse(workbookBytes(), { group }).readings.map((one) => one.id);
    expect(prices('energy')).toEqual(['Crude oil, average', 'Crude oil, Brent', 'Coal, South African']);
    expect(prices('metals')).toEqual(['Gold', 'Lead']);
    expect(prices('agriculture')).toEqual(['Cocoa']);
    expect(prices('fertilizers')).toEqual(['Urea', 'DAP']);

    const indices = (group: string) => parse(workbookBytes(), { sheet: 'indices', group }).readings.map((one) => one.id);
    expect(indices('energy')).toEqual(['Energy']);
    expect(indices('fertilizers')).toEqual(['Fertilizers']);
    expect(indices('metals')).toEqual(['Metals & Minerals', 'Base Metals (ex. iron ore)', 'Precious Metals']);
  });

  it('commodity 是大小写不敏感的子串；空匹配是空数组', () => {
    expect(parse(workbookBytes(), { group: 'all', commodity: 'BRENT' }).readings.map((one) => one.id))
      .toEqual(['Crude oil, Brent']);
    expect(parse(workbookBytes(), { group: 'metals', commodity: 'gold' }).readings.map((one) => one.id))
      .toEqual(['Gold']);
    expect(parse(workbookBytes(), { group: 'energy', commodity: 'Gold' }).readings).toEqual([]);
    expect(parse(workbookBytes(), { group: 'all', commodity: 'unobtainium' }).readings).toEqual([]);
  });

  it('from / to 含端点裁剪，limit 取尾部', () => {
    const window = parse(workbookBytes(), { commodity: 'Crude oil, average', from: '1960-02', to: '1960-03' });
    expect(window.readings[0]!.points).toEqual([
      { date: '1960-02', value: 1.5 },
      { date: '1960-03', value: 2.5 },
    ]);
    const tail = parse(workbookBytes(), { commodity: 'Crude oil, average', limit: 1 });
    expect(tail.readings[0]!.points).toEqual([{ date: '1960-03', value: 2.5 }]);
    const emptyWindow = parse(workbookBytes(), { from: '2026-01', to: '2026-10' });
    expect(emptyWindow.readings[0]!.points).toEqual([]);
  });

  it('一次最多 12 条 readings（按上游列序）', () => {
    const names = Array.from({ length: 13 }, (_, index) => `Crude oil ${index + 1}`);
    const bytes = workbookBytes({
      'Monthly Prices': [
        ['World Bank Commodity Price Data (The Pink Sheet)'],
        [null, ...names],
        [null, ...names.map(() => '($/bbl)')],
        ['1960M01', ...names.map((_, index) => index + 1)],
      ],
    });
    const payload = parse(bytes, {});
    expect(payload.readings).toHaveLength(12);
    expect(payload.readings[11]!.id).toBe('Crude oil 12');
  });

  it('页签消失 / 没有月份列 / 不是 Excel → upstream-error', () => {
    const noSheet = workbookBytes({ 'Something Else': [['x'], ['1960M01', 1]] });
    expect(() => parse(noSheet)).toThrow(DatasetError);

    const noMonths = workbookBytes({
      'Monthly Prices': [
        ['World Bank Commodity Price Data (The Pink Sheet)'],
        [null, 'Crude oil, Brent'],
        [null, '($/bbl)'],
        ['first', 1.6],
      ],
    });
    expect(() => parse(noMonths)).toThrow(/找不到月份列/);

    expect(() => parse(new TextEncoder().encode('not a workbook'))).toThrow(DatasetError);
  });
});

describe('read', () => {
  it('页面 → xlsx：只下载一次 xlsx，出站带 UA，载荷可读', async () => {
    const { payload, calls } = readWith((url) => (url === PAGE_URL
      ? { body: `<a href="${XLSX_FALLBACK_URL}">Monthly prices</a>` }
      : { bytes: workbookBytes() }));
    const result = await payload as CommodityPayload;
    expect(result.readings.map((one) => one.id)).toEqual([
      'Crude oil, average',
      'Crude oil, Brent',
      'Coal, South African',
    ]);
    expect(calls.map((one) => one.url)).toEqual([PAGE_URL, XLSX_FALLBACK_URL]);
    expect(calls.filter((one) => one.url.includes(XLSX_FILE))).toHaveLength(1);
    for (const call of calls) expect(call.headers?.['user-agent']).toContain('dsh-invest-provider-worldbank');
    expect(calls[1]!.binary).toBe(true);
  });

  it('页面找不到链接时回退常量仍能读到', async () => {
    const { payload, calls } = readWith((url) => (url === PAGE_URL
      ? { body: '<html><body>no link</body></html>' }
      : { bytes: workbookBytes() }), { group: 'metals' });
    const result = await payload as CommodityPayload;
    expect(result.readings.map((one) => one.id)).toEqual(['Gold', 'Lead']);
    expect(calls[1]!.url).toBe(XLSX_FALLBACK_URL);
  });

  it('429 → rate-limited；5xx / 坏二进制 / 空字节 → upstream-error', async () => {
    for (const [reply, code] of [
      [{ status: 429 }, 'rate-limited'],
      [{ status: 500 }, 'upstream-error'],
      [{ bytes: new TextEncoder().encode('not a workbook') }, 'upstream-error'],
      [{ bytes: new Uint8Array() }, 'upstream-error'],
      [{}, 'upstream-error'],
    ] as const) {
      const { payload } = readWith((url) => (url === PAGE_URL ? { body: 'no link' } : reply));
      await expect(payload).rejects.toMatchObject({ code });
    }
  });

  it('出站抛错折成 upstream-error', async () => {
    const provider = worldbankDatasets({
      fetch: async () => { throw new Error('ECONNRESET'); },
    })[0]!;
    await expect(provider.read({ params: {}, port: fakePort(() => ({})).port, signal: SIGNAL }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});
