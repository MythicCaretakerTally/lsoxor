// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  DatasetError,
  crossAssetUrl,
  parseAssignments,
  parseCrossAssetQuote,
  parseDollarIndex,
  parseGlobalPayload,
  parseQuote,
  paramsOf,
  sinaDatasets,
  sinaGlobalUrl,
} from '../src/host/datasets.ts';
import { SINA_CROSS_ASSET_DATASET } from '../src/shared/datasets.ts';

/**
 * 真实响应的一角（2026-11-18 抓取；中文名按 UTF-8 解码，数值字段保持原样）。
 *
 * 新浪的响应是 GBK，但本包只读 ASCII 的数值列，所以 fixture 用 UTF-8 写不影响
 * 解析；中文名本来就不进载荷。
 */
const SAMPLE = [
  'var hq_str_sh000001="上证指数,3596.5501,3584.5794,3587.8317,3596.5501,3560.4494,0,0,423934832,650231688071,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2026-11-18,15:35:59,00,";',
  'var hq_str_int_hangseng="恒生指数,23294.75,-213.42,-0.91";',
  'var hq_str_int_nasdaq="纳斯达克,22484.07,99.37,0.44";',
  'var hq_str_b_KOSPI="韩国KOSPI指数,5067.4400,98.96,1.99,2:27 AM,14:27:00,2026-11-18,14:30:40,5098.8200,4968.4800,5133.1400,4943.1700,0";',
  'var hq_str_b_NKY="日经225指数,59024.0600,163.63,0.28,2:12 AM,14:12:00,2026-11-18,14:30:01,59007.4000,58860.4300,59630.9500,58279.2600,0";',
  'var hq_str_hf_OIL="92.783,,92.700,92.720,93.370,91.000,20:10:39,93.140,93.360,0,2,5,2026-11-18,布伦特原油,87333";',
  'var hq_str_hf_GC="3772.932,,3774.100,3774.400,3859.300,3759.500,20:10:41,3864.200,3855.200,0,2,2,2026-11-18,纽约黄金,0";',
].join('\n');

function port(handler: (url: string, init?: unknown) => { status?: number; body: unknown }): {
  port: EgressPort;
  calls: Array<{ url: string; init?: unknown }>;
} {
  const calls: Array<{ url: string; init?: unknown }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: unknown) {
        calls.push(init === undefined ? { url } : { url, init });
        const { status = 200, body } = handler(url, init);
        return { status, body };
      },
    },
  };
}

describe('parseAssignments', () => {
  it('拆出每个 symbol 的字段数组', () => {
    const rows = parseAssignments(SAMPLE);
    expect([...rows.keys()]).toEqual([
      'sh000001', 'int_hangseng', 'int_nasdaq', 'b_KOSPI', 'b_NKY', 'hf_OIL', 'hf_GC',
    ]);
    expect(rows.get('int_hangseng')).toEqual(['恒生指数', '23294.75', '-213.42', '-0.91']);
  });

  it('没有 hq_str 行时返回空表', () => {
    expect(parseAssignments('<html>blocked</html>').size).toBe(0);
  });
});

describe('parseQuote', () => {
  it('上证指数：开/昨收/最新/高/低 + 日期时间', () => {
    const fields = parseAssignments(SAMPLE).get('sh000001')!;
    expect(parseQuote('sse', fields)).toEqual({
      id: 'sse',
      price: 3587.8317,
      previousClose: 3584.5794,
      open: 3596.5501,
      high: 3596.5501,
      low: 3560.4494,
      change: 3.2523,
      changePct: 0.09073,
      marketTime: '2026-11-18 15:35:59',
    });
  });

  it('恒生/纳指：用涨跌额推昨收，没有开高低', () => {
    const fields = parseAssignments(SAMPLE).get('int_hangseng')!;
    expect(parseQuote('hangSeng', fields)).toEqual({
      id: 'hangSeng',
      price: 23294.75,
      previousClose: 23508.17,
      open: null,
      high: null,
      low: null,
      change: -213.42,
      changePct: -0.91,
    });
  });

  it('韩综：昨收/开/高/低/时间按上游列位', () => {
    const fields = parseAssignments(SAMPLE).get('b_KOSPI')!;
    expect(parseQuote('kospi', fields)).toEqual({
      id: 'kospi',
      price: 5067.44,
      previousClose: 4968.48,
      open: 5098.82,
      high: 5133.14,
      low: 4943.17,
      change: 98.96,
      changePct: 1.99,
      marketTime: '2026-11-18 14:30:40',
    });
  });

  it('国际期货：价格在第 0 列、昨收在第 7 列，涨跌自己算', () => {
    const fields = parseAssignments(SAMPLE).get('hf_OIL')!;
    expect(parseQuote('brent', fields)).toEqual({
      id: 'brent',
      price: 92.783,
      previousClose: 93.14,
      open: 93.36,
      high: 93.37,
      low: 91,
      change: -0.357,
      changePct: -0.383294,
      marketTime: '2026-11-18 20:10:39',
    });
  });

  it('关键字段缺失/非数时 undefined（由调用方记为 unavailable）', () => {
    expect(parseQuote('sse', ['上证指数', '', '', '', '', ''])).toBeUndefined();
    expect(parseQuote('hangSeng', ['恒生指数', '', '', ''])).toBeUndefined();
    expect(parseQuote('brent', ['', '', '', '', '', '', '', '', '', '', '', '', '']))
      .toBeUndefined();
  });
});

describe('parseGlobalPayload', () => {
  it('七个资产全在时按固定顺序返回，unavailable 为空', () => {
    const payload = parseGlobalPayload(SAMPLE);
    expect(payload.quotes.map((one) => one.id)).toEqual([
      'sse', 'hangSeng', 'nasdaq', 'kospi', 'nikkei', 'brent', 'newYorkGold',
    ]);
    expect(payload.unavailable).toEqual([]);
  });

  it('缺一个资产只记 unavailable，其余照常返回', () => {
    const withoutKospi = SAMPLE.split('\n').filter((one) => !one.includes('b_KOSPI')).join('\n');
    const payload = parseGlobalPayload(withoutKospi);
    expect(payload.unavailable).toEqual(['kospi']);
    expect(payload.quotes.map((one) => one.id)).toContain('nikkei');
  });

  it('没有可识别行 / 全部解析失败 / 非文本 → upstream-error', () => {
    expect(() => parseGlobalPayload('<html>blocked</html>'))
      .toThrowError(DatasetError);
    expect(() => parseGlobalPayload('var hq_str_sh000001="x";'))
      .toThrowError(DatasetError);
    expect(() => parseGlobalPayload({ quotes: [] }))
      .toThrowError(DatasetError);
  });
});

describe('paramsOf', () => {
  it('空参数通过；任何参数都是 bad-args', () => {
    expect(() => paramsOf({})).not.toThrow();
    for (const params of [{ limit: 1 }, { symbols: ['sh000001'] }]) {
      expect(() => paramsOf(params)).toThrowError(DatasetError);
    }
  });
});

describe('dataset', () => {
  const assets = [
    'sh000001', 'int_hangseng', 'int_nasdaq', 'b_KOSPI', 'b_NKY', 'hf_OIL', 'hf_GC',
  ];

  it('声明 id / 10s 下限；请求全部 7 个代码并带 Referer', async () => {
    const { port: egress, calls } = port(() => ({ body: SAMPLE }));
    const [dataset] = sinaDatasets({ fetch: egress.fetchJson });
    expect(dataset!.id).toBe('sina:global');
    expect(dataset!.minIntervalMs).toBe(10_000);

    const payload = await dataset!.read({
      params: {},
      port: egress,
      signal: new AbortController().signal,
    }) as { quotes: unknown[] };
    expect(payload.quotes).toHaveLength(7);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(sinaGlobalUrl());
    expect(calls[0]!.url).toBe(`https://hq.sinajs.cn/list=${assets.join(',')}`);
    expect(calls[0]!.init).toMatchObject({
      headers: { referer: 'https://finance.sina.com.cn/' },
    });
  });

  it('HTTP 失败 → upstream-error；空文本 → upstream-error', async () => {
    const [dataset] = sinaDatasets({ fetch: port(() => ({ status: 500, body: null })).port.fetchJson });
    await expect(dataset!.read({
      params: {},
      port: port(() => ({ status: 500, body: null })).port,
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'upstream-error' });

    const [blank] = sinaDatasets({ fetch: port(() => ({ body: '' })).port.fetchJson });
    await expect(blank!.read({
      params: {},
      port: port(() => ({ body: '' })).port,
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('带参数 → bad-args（且 classifyError 不抢结构化分类）', async () => {
    const [dataset] = sinaDatasets({ fetch: port(() => ({ body: SAMPLE })).port.fetchJson });
    await expect(dataset!.read({
      params: { limit: 1 },
      port: port(() => ({ body: SAMPLE })).port,
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ code: 'bad-args' });
    expect(dataset!.classifyError?.(
      new DatasetError('bad-args', 'x'),
    )).toBeUndefined();
    expect(dataset!.classifyError?.(
      new DatasetError('upstream-error', 'x'),
    )).toBe('upstream-error');
  });
});

/* ── 跨资产条 ───────────────────────────────────────────────── */

/** 2026-12-09 实测的一角：美元指数 + WTI + 布伦特 + 纽约金。 */
const CROSS = [
  'var hq_str_DINIW="11:30:08,104.7066,104.7066,104.7327,1270,104.7395,104.8048,104.6778,104.7066,美元指数,2026-12-09";',
  'var hq_str_hf_CL="82.056,,82.060,82.080,82.490,81.900,11:26:50,82.290,82.270,0,5,16,2026-12-09,纽约原油,0";',
  'var hq_str_hf_OIL="90.529,,90.530,90.550,91.000,90.400,11:27:15,90.750,90.620,0,6,9,2026-12-09,布伦特原油,9239";',
  'var hq_str_hf_GC="3790.020,,3788.700,3789.000,3799.200,3760.500,11:27:07,3797.100,3784.100,0,1,2,2026-12-09,纽约黄金,0";',
].join('\n');

describe('跨资产条', () => {
  it('DINIW 用第 5 列做昨收（第 2 列盘中滞后，读它涨跌幅会恒为 0）', () => {
    const fields = parseAssignments(CROSS).get('DINIW')!;
    expect(parseDollarIndex(fields)).toEqual({
      id: 'dxy',
      price: 104.7066,
      previousClose: 104.7395,
      change: -0.0329,
      changePct: -0.031411,
      marketTime: '2026-12-09 11:30:08',
    });
  });

  it('外盘期货沿用 hf_ 列序', () => {
    const fields = parseAssignments(CROSS).get('hf_CL')!;
    expect(parseCrossAssetQuote('wti', fields)).toEqual({
      id: 'wti',
      price: 82.056,
      previousClose: 82.29,
      open: 82.27,
      high: 82.49,
      low: 81.9,
      change: -0.234,
      changePct: -0.28436,
      marketTime: '2026-12-09 11:26:50',
    });
  });

  it('数据集按 asset 参数取一格；未知参数是 bad-args', async () => {
    const datasets = sinaDatasets({ fetch: port(() => ({ body: CROSS })).port.fetchJson });
    const cross = datasets.find((one) => one.id === SINA_CROSS_ASSET_DATASET)!;
    const readOne = (params: Record<string, unknown>) => cross.read({
      params,
      port: port(() => ({ body: CROSS })).port,
      signal: new AbortController().signal,
    });
    expect(await readOne({ asset: 'gold' })).toMatchObject({ id: 'gold', price: 3790.02 });
    await expect(readOne({ asset: 'nope' })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(readOne({})).rejects.toMatchObject({ code: 'bad-args' });
    expect(crossAssetUrl({ symbol: 'hf_GC' })).toBe('https://hq.sinajs.cn/list=hf_GC');
  });
});
