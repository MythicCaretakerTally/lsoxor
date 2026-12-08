// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  DatasetError,
  fedDatasets,
  h15ParamsOf,
  h15Url,
  maturityOfDescription,
  parseCsvLine,
  parseH15,
  parseSofr,
  sofrParamsOf,
  sofrUrl,
} from '../src/host/datasets.ts';
import type { MacroPayload } from '../src/shared/datasets.ts';

/**
 * 真实响应片段：2026-11-28 抓的 H.15（`rel=H15` 那份 11 列 CSV），只截 11/16–11/26。
 * 第 1 行是描述（期限只写在这里）、第 6 行才是表头；11/26 是感恩节，整行 `ND`。
 */
const H15_CSV = readFileSync(new URL('./fixtures/h15.csv', import.meta.url), 'utf8');

/** 真实响应片段：2026-11-28 抓的 SOFR（secured），上游是**倒序**。 */
const SOFR_JSON: unknown = JSON.parse(
  readFileSync(new URL('./fixtures/sofr.json', import.meta.url), 'utf8'),
);

/** 单期限的 CSV：描述里只有 5-year 一列，用来钉「期限从描述解析、不按列序」。 */
const ONE_TENOR = [
  '"Series Description","Market yield on U.S. Treasury securities at 5-year   constant maturity, quoted on investment basis"',
  '"Unit:","Percent:_Per_Year"',
  '"Multiplier:","1"',
  '"Currency:","NA"',
  '"Unique Identifier: ","H15/H15/RIFLGFCY05_N.B"',
  '"Time Period","RIFLGFCY05_N.B"',
  '2026-11-25,4.74',
].join('\r\n');

function port(handler: (url: string) => { status?: number; body: unknown }): {
  port: EgressPort;
  calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }>;
} {
  const calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: { headers?: Readonly<Record<string, string>> }) {
        calls.push({ url, ...(init?.headers === undefined ? {} : { headers: init.headers }) });
        const { status = 200, body } = handler(url);
        return { status, body };
      },
    },
  };
}

const signal = new AbortController().signal;

/** 2026-11-28 00:00:00Z：默认窗口的断言都钉在这一天，不依赖运行日期。 */
const NOW = Date.parse('2026-11-28T00:00:00Z');

describe('parseCsvLine', () => {
  it('引号里的逗号与空字段都按原文拆开', () => {
    expect(parseCsvLine('"Time Period","RIFLGFCY10_N.B"')).toEqual(['Time Period', 'RIFLGFCY10_N.B']);
    expect(parseCsvLine('"a, b",,c')).toEqual(['a, b', '', 'c']);
    expect(parseCsvLine('2026-11-25,4.85')).toEqual(['2026-11-25', '4.85']);
  });
});

describe('maturityOfDescription', () => {
  it('从描述里读期限，容忍上游的多个空格', () => {
    expect(maturityOfDescription(
      'Market yield on U.S. Treasury securities at 10-year   constant maturity, quoted on investment basis',
    )).toBe('10y');
    expect(maturityOfDescription(
      'Market yield on U.S. Treasury securities at 1-month   constant maturity, quoted on investment basis',
    )).toBe('1m');
    expect(maturityOfDescription('Treasury constant maturity par yields')).toBeUndefined();
    expect(maturityOfDescription('at 11-year constant maturity')).toBeUndefined();
  });
});

describe('h15ParamsOf', () => {
  it('缺省 maturity=10y / limit=250', () => {
    expect(h15ParamsOf({})).toEqual({ maturity: '10y', limit: 250 });
  });

  it('全期限都收', () => {
    for (const maturity of ['1m', '3m', '6m', '1y', '2y', '3y', '5y', '7y', '10y', '20y', '30y']) {
      expect(h15ParamsOf({ maturity })).toMatchObject({ maturity });
    }
  });

  it('非法 maturity / 非法日期 / limit 越界 → bad-args', () => {
    for (const params of [
      { maturity: '11y' },
      { maturity: '10Y' },
      { from: '2026/01/01' },
      { from: '2026-02-30' },
      { to: '2026-11-28T00:00:00Z' },
      { limit: 0 },
      { limit: 2001 },
      { limit: 1.5 },
      { limit: '250' },
    ]) {
      expect(() => h15ParamsOf(params)).toThrow(DatasetError);
    }
  });
});

describe('sofrParamsOf', () => {
  it('缺省 rate=sofr / limit=250', () => {
    expect(sofrParamsOf({})).toEqual({ rate: 'sofr', limit: 250 });
    expect(sofrParamsOf({ rate: 'effr' })).toEqual({ rate: 'effr', limit: 250 });
  });

  it('非法 rate / limit 越界 → bad-args', () => {
    for (const params of [
      { rate: 'sonia' },
      { rate: 'SOFR' },
      { from: '11/01/2026' },
      { limit: 1001 },
      { limit: 0 },
    ]) {
      expect(() => sofrParamsOf(params)).toThrow(DatasetError);
    }
  });
});

describe('h15Url', () => {
  it('区间拼成 MM/DD/YYYY，且手拼查询串（%2F 会被上游当成 0 字节）', () => {
    const url = h15Url({ maturity: '10y', from: '2026-01-01', to: '2026-11-28', limit: 250 });
    expect(url).toBe(
      'https://www.federalreserve.gov/datadownload/Output.aspx'
      + '?rel=H15&series=bf17364827e38702b42a58cf8eaa3f78'
      + '&from=01/01/2026&to=11/28/2026'
      + '&filetype=csv&label=include&layout=seriescolumn&type=package',
    );
    // ISO 日期与百分号编码都会回 HTTP 200 + 0 字节（实测），两者都不得出现。
    expect(url).not.toContain('%2F');
    expect(url).not.toContain('2026-01-01');
  });

  it('缺区间时默认最近一年', () => {
    const url = h15Url({ maturity: '3m', limit: 10 }, NOW);
    expect(url).toContain('&from=11/28/2025&to=11/28/2026');
  });
});

describe('sofrUrl', () => {
  it('sofr 走 secured、effr 走 unsecured', () => {
    expect(sofrUrl({ rate: 'sofr', from: '2026-01-01', to: '2026-11-28', limit: 250 })).toBe(
      'https://markets.newyorkfed.org/api/rates/secured/sofr/search.json'
      + '?startDate=2026-01-01&endDate=2026-11-28',
    );
    expect(sofrUrl({ rate: 'effr', from: '2026-11-01', to: '2026-11-28', limit: 250 })).toContain(
      '/api/rates/unsecured/effr/search.json',
    );
  });

  it('缺区间时默认最近一年', () => {
    expect(sofrUrl({ rate: 'sofr', limit: 250 }, NOW)).toContain(
      'startDate=2025-11-28&endDate=2026-11-28',
    );
  });
});

describe('parseH15', () => {
  it('按描述选列、升序、ND 跳过', () => {
    const payload = parseH15(H15_CSV, '10y', 250)!;
    expect(payload.readings).toHaveLength(1);
    const reading = payload.readings[0]!;
    expect(reading.id).toBe('H15/RIFLGFCY10_N.B');
    expect(reading.label).toBe('US Treasury 10-year constant maturity');
    expect(reading.unit).toBe('percent');
    expect(reading.points).toEqual([
      { date: '2026-11-16', value: 5.12 },
      { date: '2026-11-17', value: 5.1 },
      { date: '2026-11-18', value: 5.07 },
      { date: '2026-11-19', value: 5.04 },
      { date: '2026-11-20', value: 4.92 },
      { date: '2026-11-23', value: 4.92 },
      { date: '2026-11-24', value: 4.91 },
      { date: '2026-11-25', value: 4.85 },
    ]);
  });

  it('期限换一列：2y 取的是描述里那列，不是固定列序', () => {
    const points = parseH15(H15_CSV, '2y', 250)!.readings[0]!.points;
    expect(points[0]).toEqual({ date: '2026-11-16', value: 4.83 });
    expect(points.at(-1)).toEqual({ date: '2026-11-25', value: 4.61 });
  });

  it('limit 取末尾（最近）的几个点', () => {
    const points = parseH15(H15_CSV, '10y', 3)!.readings[0]!.points;
    expect(points.map((one) => one.date)).toEqual(['2026-11-23', '2026-11-24', '2026-11-25']);
  });

  it('描述里只有 5y 时，要 30y 是形状变化（不是空序列）', () => {
    expect(parseH15(ONE_TENOR, '5y', 250)!.readings[0]!.points).toEqual([
      { date: '2026-11-25', value: 4.74 },
    ]);
    expect(parseH15(ONE_TENOR, '30y', 250)).toBeUndefined();
  });

  it('0 字节 / 空白是合法空序列', () => {
    for (const body of [undefined, '', ' \r\n ']) {
      const payload = parseH15(body, '10y', 250)!;
      expect(payload.readings[0]).toEqual({
        id: 'H15/RIFLGFCY10_N.B',
        label: 'US Treasury 10-year constant maturity',
        unit: 'percent',
        points: [],
      });
    }
  });

  it('表头漂移 / 行数不足 / 不是文本 → 形状变化', () => {
    const drift = ONE_TENOR.replace('"Time Period"', '"Date"');
    expect(parseH15(drift, '5y', 250)).toBeUndefined();
    expect(parseH15('"Time Period","RIFLGFCY05_N.B"\r\n2026-11-25,4.74', '5y', 250)).toBeUndefined();
    expect(parseH15({ error: 'nope' }, '10y', 250)).toBeUndefined();
    expect(parseH15(['x'], '10y', 250)).toBeUndefined();
  });
});

describe('parseSofr', () => {
  it('倒序转升序，百分数原样', () => {
    const reading = parseSofr(SOFR_JSON, 'sofr', 250)!.readings[0]!;
    expect(reading.id).toBe('SOFR');
    expect(reading.label).toBe('SOFR overnight rate (secured)');
    expect(reading.unit).toBe('percent');
    expect(reading.points).toEqual([
      { date: '2026-11-17', value: 3.92 },
      { date: '2026-11-18', value: 3.9 },
      { date: '2026-11-19', value: 3.91 },
      { date: '2026-11-20', value: 3.92 },
      { date: '2026-11-23', value: 3.92 },
      { date: '2026-11-24', value: 3.94 },
      { date: '2026-11-25', value: 3.95 },
    ]);
  });

  it('effr 用无担保的 label；limit 取末尾', () => {
    const payload = parseSofr(SOFR_JSON, 'effr', 2)!;
    expect(payload.readings[0]!.label).toBe('EFFR overnight rate (unsecured)');
    expect(payload.readings[0]!.id).toBe('EFFR');
    expect(payload.readings[0]!.points.map((one) => one.date)).toEqual(['2026-11-24', '2026-11-25']);
  });

  it('坏行跳过，数值字符串也收', () => {
    const payload = parseSofr({
      refRates: [
        { effectiveDate: '2026-11-25', percentRate: '3.95' },
        { effectiveDate: '2026-11-24' },
        { effectiveDate: 'nope', percentRate: 3.9 },
        { effectiveDate: '2026-11-20', percentRate: null },
        'x',
      ],
    }, 'sofr', 250)!;
    expect(payload.readings[0]!.points).toEqual([{ date: '2026-11-25', value: 3.95 }]);
  });

  it('空 refRates 是合法空序列；形状变化是 undefined', () => {
    expect(parseSofr({ refRates: [] }, 'sofr', 250)!.readings[0]!.points).toEqual([]);
    expect(parseSofr({}, 'sofr', 250)).toBeUndefined();
    expect(parseSofr({ refRates: 'nope' }, 'sofr', 250)).toBeUndefined();
    expect(parseSofr(null, 'sofr', 250)).toBeUndefined();
    expect(parseSofr({ refRates: [{ foo: 1 }] }, 'sofr', 250)).toBeUndefined();
  });
});

describe('read', () => {
  const h15 = () => fedDatasets().find((one) => one.id === 'fed:h15')!;
  const sofr = () => fedDatasets().find((one) => one.id === 'fed:sofr')!;

  it('H.15 200 → 载荷；请求带 UA，区间是 MM/DD/YYYY 原文', async () => {
    const { port: egress, calls } = port(() => ({ body: H15_CSV }));
    const payload = await h15().read({
      params: { maturity: '10y', from: '2026-11-16', to: '2026-11-26' },
      port: egress,
      signal,
    }) as MacroPayload;

    expect(payload.readings[0]!.points.at(-1)).toEqual({ date: '2026-11-25', value: 4.85 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers?.['user-agent']).toContain('dsh-invest-provider-federal-reserve');
    expect(calls[0]!.url).toContain('&from=11/16/2026&to=11/26/2026');
  });

  it('SOFR 200 → 载荷，路径按 rate 选抵押分组', async () => {
    const { port: egress, calls } = port(() => ({ body: SOFR_JSON }));
    const payload = await sofr().read({
      params: { rate: 'effr', from: '2026-11-17', to: '2026-11-26' },
      port: egress,
      signal,
    }) as MacroPayload;

    expect(payload.readings[0]!.points.at(-1)).toEqual({ date: '2026-11-25', value: 3.95 });
    expect(new URL(calls[0]!.url).pathname).toBe('/api/rates/unsecured/effr/search.json');
    expect(calls[0]!.headers?.['user-agent']).toContain('dsh-invest-provider-federal-reserve');
  });

  it('上游回空数据 → 空 points，不报错', async () => {
    const h15Empty = await h15().read({
      params: {}, port: port(() => ({ body: undefined })).port, signal,
    }) as MacroPayload;
    expect(h15Empty.readings[0]!.points).toEqual([]);

    const sofrEmpty = await sofr().read({
      params: {}, port: port(() => ({ body: { refRates: [] } })).port, signal,
    }) as MacroPayload;
    expect(sofrEmpty.readings[0]!.points).toEqual([]);
  });

  it('H.15 的 0 字节可能是上游抖动：再问一次，第二次有数据就用它', async () => {
    const responses: unknown[] = [undefined, H15_CSV];
    const { port: egress, calls } = port(() => ({ body: responses.shift() }));
    const payload = await h15().read({ params: { maturity: '10y' }, port: egress, signal }) as MacroPayload;
    expect(calls).toHaveLength(2);
    expect(payload.readings[0]!.points.at(-1)).toEqual({ date: '2026-11-25', value: 4.85 });
  });

  it('429 → rate-limited；5xx / 坏形状 → upstream-error', async () => {
    for (const [dataset, params, status, body, code] of [
      [h15, {}, 429, undefined, 'rate-limited'],
      [sofr, {}, 429, undefined, 'rate-limited'],
      [h15, {}, 503, undefined, 'upstream-error'],
      [sofr, {}, 500, undefined, 'upstream-error'],
      [h15, {}, 200, { error: 'nope' }, 'upstream-error'],
      [sofr, {}, 200, { refRates: 'nope' }, 'upstream-error'],
    ] as const) {
      const reader = dataset();
      await expect(reader.read({ params, port: port(() => ({ status, body })).port, signal }))
        .rejects.toMatchObject({ code });
    }
  });

  it('参数错先抛 bad-args，不打上游', async () => {
    const { port: egress, calls } = port(() => ({ body: H15_CSV }));
    await expect(h15().read({ params: { maturity: '11y' }, port: egress, signal }))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(sofr().read({ params: { limit: 5000 }, port: egress, signal }))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(calls).toEqual([]);
  });

  it('出站抛错折成 upstream-error', async () => {
    const failing = fedDatasets({
      fetch: async () => { throw new Error('ECONNRESET'); },
    });
    for (const one of failing) {
      await expect(one.read({ params: {}, port: port(() => ({ body: undefined })).port, signal }))
        .rejects.toMatchObject({ code: 'upstream-error' });
    }
  });
});
