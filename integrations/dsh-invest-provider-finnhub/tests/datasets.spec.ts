import { describe, expect, it } from 'vitest';
import type { DatasetReadContext } from 'dsh-invest';
import {
  DatasetError,
  classifyDatasetError,
  limitParam,
  symbolParam,
} from '../src/host/datasets/factory.ts';
import { finnhubDatasets } from '../src/host/datasets/index.ts';
import { earningsRowsOf, recommendationRowsOf } from '../src/host/datasets/financials.ts';
import { insiderRowsOf } from '../src/host/datasets/ownership.ts';
import { metricFieldsOf } from '../src/host/datasets/company.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const datasets = (key: string | undefined = 'k') => finnhubDatasets({ auth: envAuth(key), gate: openGate(), base: BASE });
const byId = (id: string, key = 'k') => datasets(key).find((one) => one.id === id)!;
const keyless = (id: string) => finnhubDatasets({ auth: envAuth(undefined), gate: openGate(), base: BASE })
  .find((one) => one.id === id)!;

const ctxOf = (params: Record<string, unknown>, port: DatasetReadContext['port']): DatasetReadContext => ({
  params,
  port,
  signal: new AbortController().signal,
});

describe('参数校验', () => {
  it('ticker 归一、别名 symbol 也认、坏代码是 bad-args', () => {
    expect(symbolParam({ ticker: 'fin:aapl' }, 'stock')).toBe('AAPL');
    expect(symbolParam({ symbol: 'brk.b' }, 'stock')).toBe('BRK.B');
    expect(() => symbolParam({ ticker: '600519' }, 'stock')).toThrow(DatasetError);
    expect(() => symbolParam({}, 'stock')).toThrow(/ticker/);
  });

  it('limit 只收范围内的整数', () => {
    expect(limitParam({}, 4, 20)).toBe(4);
    expect(limitParam({ limit: 10 }, 4, 20)).toBe(10);
    expect(() => limitParam({ limit: 0 }, 4, 20)).toThrow(/limit/);
    expect(() => limitParam({ limit: 21 }, 4, 20)).toThrow(/limit/);
    expect(() => limitParam({ limit: 1.5 }, 4, 20)).toThrow(/limit/);
  });
});

describe('响应解析', () => {
  it('财报惊喜按报告期倒序、截断', () => {
    const rows = earningsRowsOf([
      { period: '2025-12-31', actual: 2.1, estimate: 2, surprisePercent: 5 },
      { period: '2026-03-31', actual: 2.2, estimate: 2.1, surprisePercent: 4.7, year: 2026, quarter: 1 },
      { period: '' },
    ], 1);
    expect(rows).toEqual([{ period: '2026-03-31', year: 2026, quarter: 1, actual: 2.2, estimate: 2.1, surprisePercent: 4.7 }]);
    expect(() => earningsRowsOf({}, 4)).toThrow();
  });

  it('分析师评级按报告期倒序', () => {
    const rows = recommendationRowsOf([
      { period: '2026-02-01', strongBuy: 10, buy: 20, hold: 5, sell: 1, strongSell: 0 },
      { period: '2026-05-01', strongBuy: 12 },
    ]);
    expect(rows.map((row) => row.period)).toEqual(['2026-05-01', '2026-02-01']);
  });

  it('内部人交易按交易日期倒序、截断；缺 data 抛错', () => {
    const rows = insiderRowsOf({
      data: [
        { name: 'A', transactionDate: '2026-01-02', change: -100, share: 1000, transactionPrice: 10 },
        { name: 'B', transactionDate: '2026-03-04', change: 50 },
        { name: '' },
      ],
    }, 1);
    expect(rows).toEqual([{ name: 'B', transactionDate: '2026-03-04', change: 50 }]);
    expect(() => insiderRowsOf({}, 10)).toThrow();
  });

  it('指标只留数字与非空字符串', () => {
    const fields = metricFieldsOf({
      metricType: 'all',
      metric: { peTTM: 30.1, name: 'Apple', empty: '', missing: null, nested: { a: 1 } },
    });
    expect(fields).toEqual({ metricType: 'all', metrics: { peTTM: 30.1, name: 'Apple' } });
    expect(() => metricFieldsOf({})).toThrow();
  });
});

describe('dataset 面', () => {
  it('四个 id 与标题都在', () => {
    expect(datasets().length).toBeGreaterThanOrEqual(4);
    expect(datasets().map((one) => one.id)).toEqual(expect.arrayContaining([
      'finnhub:company-metrics',
      'finnhub:earnings-surprises',
      'finnhub:recommendation',
      'finnhub:insider-transactions',
    ]));
  });

  it('财报惊喜：读上游并返回载荷', async () => {
    const fake = portOf(() => ({
      status: 200,
      body: [{ period: '2026-03-31', actual: 2.2, estimate: 2.1, surprisePercent: 4.7 }],
    }));
    const payload = await byId('finnhub:earnings-surprises').read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect(fake.calls[0]!.url).toContain('/stock/earnings?');
    expect(fake.calls[0]!.url).toContain('limit=4');
    expect(payload).toEqual({
      ticker: 'AAPL',
      rows: [{ period: '2026-03-31', actual: 2.2, estimate: 2.1, surprisePercent: 4.7 }],
    });
  });

  it('缺 Key 折成 unconfigured，限流折成 rate-limited，无权限折成 not-covered', async () => {
    const earnings = keyless('finnhub:earnings-surprises');
    const fake = portOf(() => ({ status: 200, body: [] }));
    const missing = await earnings.read(ctxOf({ ticker: 'AAPL' }, fake.port)).catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(DatasetError);
    expect((missing as DatasetError).code).toBe('unconfigured');

    const limited = await byId('finnhub:earnings-surprises').read(
      ctxOf({ ticker: 'AAPL' }, portOf(() => ({ status: 429, body: {} })).port),
    ).catch((error: unknown) => error);
    expect(limited).toBeInstanceOf(DatasetError);
    expect(classifyDatasetError(limited)).toBe('rate-limited');

    const denied = await byId('finnhub:earnings-surprises').read(
      ctxOf({ ticker: 'AAPL' }, portOf(() => ({ status: 403, body: {} })).port),
    ).catch((error: unknown) => error);
    expect(denied).toBeInstanceOf(DatasetError);
    expect((denied as DatasetError).code).toBe('not-covered');
  });

  it('坏 ticker 在发请求前就是 bad-args', async () => {
    const fake = portOf(() => ({ status: 200, body: [] }));
    await expect(byId('finnhub:recommendation').read(ctxOf({ ticker: '600519' }, fake.port)))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(fake.calls).toHaveLength(0);
  });

  it('指标：返回扁平 metrics', async () => {
    const fake = portOf(() => ({ status: 200, body: { metricType: 'all', metric: { peTTM: 30.1 } } }));
    const payload = await byId('finnhub:company-metrics').read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect(payload).toEqual({ ticker: 'AAPL', metricType: 'all', metrics: { peTTM: 30.1 } });
  });
});
