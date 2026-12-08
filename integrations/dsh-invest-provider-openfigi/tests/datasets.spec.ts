// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  DatasetError,
  mappingBody,
  openfigiDatasets,
  paramsOf,
  parseMapping,
} from '../src/host/datasets.ts';
import { MAP_DATASET, MAPPING_URL, type MapPayload, type MapQuery } from '../src/shared/datasets.ts';

/** 真实响应的一段（2026-11-28 抓取，`TICKER=AAPL` 不带 exchCode，按上游原序）。 */
const APPLE = [
  {
    figi: 'BBG000B9XRY4',
    name: 'APPLE INC',
    ticker: 'AAPL',
    exchCode: 'US',
    compositeFIGI: 'BBG000B9XRY4',
    securityType: 'Common Stock',
    marketSector: 'Equity',
    shareClassFIGI: 'BBG001S5N8V8',
    securityType2: 'Common Stock',
    securityDescription: 'AAPL',
  },
  {
    figi: 'BBG000B9XSK7',
    name: 'APPLE INC',
    ticker: 'AAPL',
    exchCode: 'UA',
    compositeFIGI: 'BBG000B9XRY4',
    securityType: 'Common Stock',
    marketSector: 'Equity',
    shareClassFIGI: 'BBG001S5N8V8',
    securityType2: 'Common Stock',
    securityDescription: 'AAPL',
  },
  {
    figi: 'BBG000B9XT70',
    name: 'APPLE INC',
    ticker: 'AAPL',
    exchCode: 'UC',
    compositeFIGI: 'BBG000B9XRY4',
    securityType: 'Common Stock',
    marketSector: 'Equity',
    shareClassFIGI: 'BBG001S5N8V8',
    securityType2: 'Common Stock',
    securityDescription: 'AAPL',
  },
];

/** 真实响应：查不到。上游现在写 `warning`（调查里写作 `error`），两种都认。 */
const NOT_FOUND_WARNING = [{ warning: 'No identifier found.' }];
const NOT_FOUND_ERROR = [{ error: 'No identifier found.' }];

/** 真实响应：美国国债（`ID_CUSIP=9128285M8`），`compositeFIGI` 为 null。 */
const TREASURY = [{
  figi: 'BBG00MFJPBK9',
  name: 'US TREASURY N/B',
  ticker: 'T 3.125 11/15/28',
  exchCode: 'ALL GERMAN SE',
  compositeFIGI: null,
  securityType: 'US GOVERNMENT',
  marketSector: 'Govt',
  shareClassFIGI: null,
  securityType2: 'Note',
  securityDescription: 'T 3 1/8 11/15/28',
}];

type JsonInit = {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
};

/** 记录每次出站的 URL 与 init。 */
function port(handler: (url: string) => { status?: number; body: unknown }): {
  port: EgressPort;
  calls: Array<{ url: string; init?: JsonInit }>;
} {
  const calls: Array<{ url: string; init?: JsonInit }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: JsonInit) {
        calls.push({ url, ...(init === undefined ? {} : { init }) });
        const { status = 200, body } = handler(url);
        return { status, body };
      },
    } as EgressPort,
  };
}

const signal = new AbortController().signal;

const QUERY: MapQuery = { idType: 'TICKER', idValue: 'AAPL' };

/** 抛出的错误码；没抛就返回 undefined。 */
function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof DatasetError ? error.code : undefined;
  }
}

describe('paramsOf', () => {
  it('缺省 idType=TICKER / limit=10，idValue 转大写', () => {
    expect(paramsOf({ idValue: 'aapl' })).toEqual({ idType: 'TICKER', idValue: 'AAPL', limit: 10 });
    expect(paramsOf({ idValue: '  aapl  ' })).toEqual({ idType: 'TICKER', idValue: 'AAPL', limit: 10 });
  });

  it('显式 idType / exchCode / limit，exchCode 转大写', () => {
    expect(paramsOf({ idType: 'ISIN', idValue: 'us0378331005', exchCode: 'us', limit: 30 })).toEqual({
      idType: 'ISIN',
      idValue: 'US0378331005',
      exchCode: 'US',
      limit: 30,
    });
  });

  it('五种对外 idType 都接受', () => {
    for (const idType of ['TICKER', 'ISIN', 'CUSIP', 'SEDOL', 'FIGI']) {
      expect(paramsOf({ idType, idValue: 'X' }).idType).toBe(idType);
    }
  });

  it('参数不合法 → bad-args', () => {
    const cases: ReadonlyArray<Readonly<Record<string, unknown>>> = [
      {},
      { idValue: '' },
      { idValue: '   ' },
      { idValue: 123 },
      { idValue: 'A'.repeat(33) },
      { idValue: 'AAPL/US' },
      { idValue: 'AAPL US' },
      { idValue: 'AAPL', idType: 'ticker' },
      { idValue: 'AAPL', idType: 'BB_GLOBAL' },
      { idValue: 'AAPL', exchCode: '' },
      { idValue: 'AAPL', exchCode: 'USA!' },
      { idValue: 'AAPL', exchCode: 'TOOLONGXX' },
      { idValue: 'AAPL', exchCode: 7 },
      { idValue: 'AAPL', limit: 0 },
      { idValue: 'AAPL', limit: 31 },
      { idValue: 'AAPL', limit: 1.5 },
      { idValue: 'AAPL', limit: '10' },
    ];
    for (const params of cases) {
      expect(codeOf(() => paramsOf(params)), JSON.stringify(params)).toBe('bad-args');
    }
  });
});

describe('mappingBody', () => {
  it('数组包一层，带 idType / idValue / exchCode', () => {
    expect(mappingBody({ idType: 'TICKER', idValue: 'AAPL', exchCode: 'US' })).toEqual([
      { idType: 'TICKER', idValue: 'AAPL', exchCode: 'US' },
    ]);
  });

  it('没有 exchCode 时不出这个键', () => {
    expect(mappingBody(QUERY)).toEqual([{ idType: 'TICKER', idValue: 'AAPL' }]);
  });

  it('对外类型翻成上游 wire 值', () => {
    const wire: Readonly<Record<string, string>> = {
      TICKER: 'TICKER',
      ISIN: 'ID_ISIN',
      CUSIP: 'ID_CUSIP',
      SEDOL: 'ID_SEDOL',
      FIGI: 'ID_BB_GLOBAL',
    };
    for (const [idType, expected] of Object.entries(wire)) {
      expect(mappingBody({ idType: idType as MapQuery['idType'], idValue: 'X' })[0]!['idType'])
        .toBe(expected);
    }
  });
});

describe('parseMapping', () => {
  it('只留对账字段，上游多余键（compositeFIGI / shareClassFIGI …）不进载荷', () => {
    const payload = parseMapping([{ data: APPLE }], QUERY, 10)!;
    expect(payload.query).toEqual(QUERY);
    expect(payload.matches).toHaveLength(3);
    expect(payload.matches[0]).toEqual({
      figi: 'BBG000B9XRY4',
      name: 'APPLE INC',
      ticker: 'AAPL',
      exchCode: 'US',
      securityType: 'Common Stock',
      marketSector: 'Equity',
      securityDescription: 'AAPL',
    });
    expect(payload.matches.map((one) => one.exchCode)).toEqual(['US', 'UA', 'UC']);
    expect(payload.matches[0]).not.toHaveProperty('compositeFIGI');
    expect(payload.matches[0]).not.toHaveProperty('securityType2');
  });

  it('limit 截断，按上游原序', () => {
    expect(parseMapping([{ data: APPLE }], QUERY, 2)!.matches.map((one) => one.exchCode)).toEqual(['US', 'UA']);
    expect(parseMapping([{ data: APPLE }], QUERY, 1)!.matches).toHaveLength(1);
  });

  it('securityDescription 缺时不出键', () => {
    const { securityDescription: _drop, ...bare } = APPLE[0]!;
    const payload = parseMapping([{ data: [bare] }], QUERY, 10)!;
    expect(payload.matches[0]).not.toHaveProperty('securityDescription');
  });

  it('非股票也解析（美国国债：marketSector=Govt，exchCode 可含空格）', () => {
    const payload = parseMapping([{ data: TREASURY }], { idType: 'CUSIP', idValue: '9128285M8' }, 10)!;
    expect(payload.matches[0]).toMatchObject({
      figi: 'BBG00MFJPBK9',
      securityType: 'US GOVERNMENT',
      marketSector: 'Govt',
      exchCode: 'ALL GERMAN SE',
    });
  });

  it('查不到（warning / error 两种写法）都是空 matches，不是错误', () => {
    for (const body of [NOT_FOUND_WARNING, NOT_FOUND_ERROR]) {
      expect(parseMapping(body, QUERY, 10)).toEqual({ query: QUERY, matches: [] });
    }
  });

  it('空批 [] 与 [{data:[]}] 也是空 matches', () => {
    expect(parseMapping([], QUERY, 10)).toEqual({ query: QUERY, matches: [] });
    expect(parseMapping([{ data: [] }], QUERY, 10)).toEqual({ query: QUERY, matches: [] });
  });

  it('坏行跳过；非空 data 里一条都认不出是改版，不是空结果', () => {
    const { figi: _figi, ...withoutFigi } = APPLE[0]!;
    const payload = parseMapping([{ data: [withoutFigi, APPLE[1]] }], QUERY, 10)!;
    expect(payload.matches).toHaveLength(1);
    expect(parseMapping([{ data: [withoutFigi] }], QUERY, 10)).toBeUndefined();
  });

  it('被跳过的键类型变了也当形状变化（compositeFIGI 是数字的行丢弃）', () => {
    const broken = { ...APPLE[0]!, compositeFIGI: 42 };
    expect(parseMapping([{ data: [broken, APPLE[1]] }], QUERY, 10)!.matches).toHaveLength(1);
    expect(parseMapping([{ data: [broken] }], QUERY, 10)).toBeUndefined();
  });

  it('认不出的形状 → undefined（由调用方折 upstream-error）', () => {
    const bad: unknown[] = [
      null,
      'oops',
      {},
      [{ data: 'nope' }],
      [null],
      [{}],
      [{ error: 'Invalid value for idType.' }],
      [{ warning: 'Something else.' }],
    ];
    for (const body of bad) {
      expect(parseMapping(body, QUERY, 10), JSON.stringify(body)).toBeUndefined();
    }
  });
});

describe('read', () => {
  const dataset = (handler: (url: string) => { status?: number; body: unknown }) => {
    const { port: egress, calls } = port(handler);
    return { read: openfigiDatasets()[0]!, egress, calls };
  };

  it('200 → 载荷；POST + JSON 头 + UA，body 是数组且不带 limit', async () => {
    const { read, egress, calls } = dataset(() => ({ body: [{ data: APPLE }] }));
    const payload = await read.read({
      params: { idValue: 'aapl', exchCode: 'us', limit: 2 },
      port: egress,
      signal,
    }) as MapPayload;

    expect(payload.matches.map((one) => one.exchCode)).toEqual(['US', 'UA']);
    expect(payload.query).toEqual({ idType: 'TICKER', idValue: 'AAPL', exchCode: 'US' });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(MAPPING_URL);
    expect(MAPPING_URL).toBe('https://api.openfigi.com/v3/mapping');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(calls[0]!.init?.headers?.['content-type']).toBe('application/json');
    expect(calls[0]!.init?.headers?.['user-agent']).toContain('dsh-invest-provider-openfigi');
    expect(JSON.parse(calls[0]!.init!.body!)).toEqual([
      { idType: 'TICKER', idValue: 'AAPL', exchCode: 'US' },
    ]);
  });

  it('ISIN 的请求体用上游 wire 值，不带 exchCode', async () => {
    const { read, egress, calls } = dataset(() => ({ body: [{ data: TREASURY }] }));
    await read.read({ params: { idType: 'ISIN', idValue: 'us0378331005' }, port: egress, signal });
    expect(JSON.parse(calls[0]!.init!.body!)).toEqual([
      { idType: 'ID_ISIN', idValue: 'US0378331005' },
    ]);
  });

  it('查不到 → matches: []（不是错误）', async () => {
    const { read, egress } = dataset(() => ({ body: NOT_FOUND_WARNING }));
    const payload = await read.read({ params: { idValue: 'ZZZZZZNOTREAL' }, port: egress, signal }) as MapPayload;
    expect(payload).toEqual({
      query: { idType: 'TICKER', idValue: 'ZZZZZZNOTREAL' },
      matches: [],
    });
  });

  it('400 → bad-args（带上游正文）', async () => {
    const { read, egress } = dataset(() => ({ status: 400, body: 'Request body must be a JSON array.' }));
    await expect(read.read({ params: { idValue: 'AAPL' }, port: egress, signal }))
      .rejects.toMatchObject({ code: 'bad-args', message: expect.stringContaining('JSON array') });
  });

  it('429 → rate-limited', async () => {
    const { read, egress } = dataset(() => ({ status: 429, body: null }));
    await expect(read.read({ params: { idValue: 'AAPL' }, port: egress, signal }))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('5xx 与坏形状 → upstream-error', async () => {
    for (const [status, body] of [
      [500, null],
      [503, { message: 'down' }],
      [200, { data: [] }],
      [200, [{ foo: 1 }]],
      [200, [{ error: 'Invalid key idValue.' }]],
    ] as const) {
      const { read, egress } = dataset(() => ({ status, body }));
      await expect(read.read({ params: { idValue: 'AAPL' }, port: egress, signal }))
        .rejects.toMatchObject({ code: 'upstream-error' });
    }
  });

  it('出站抛错折成 upstream-error', async () => {
    const read = openfigiDatasets({
      fetch: async () => { throw new Error('ECONNRESET'); },
    })[0]!;
    await expect(read.read({ params: { idValue: 'AAPL' }, port: port(() => ({ body: [] })).port, signal }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('注册数据：id、轮询下限与缓存都是 1 小时，idType 是枚举', () => {
    const dataset0 = openfigiDatasets()[0]!;
    expect(dataset0.id).toBe(MAP_DATASET);
    expect(MAP_DATASET).toBe('openfigi:map');
    expect(dataset0.minIntervalMs).toBe(60 * 60 * 1000);
    expect(dataset0.cacheTtlMs).toBe(60 * 60 * 1000);
    expect(dataset0.params?.['idType']).toMatchObject({ enum: ['TICKER', 'ISIN', 'CUSIP', 'SEDOL', 'FIGI'] });
  });
});
