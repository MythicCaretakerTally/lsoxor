// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createDatasets } from '../src/host/datasets/factory.ts';
import { macroDatasets } from '../src/host/datasets/macro.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const providers = () => createDatasets(macroDatasets(), { auth: envAuth('k'), gate: openGate(), base: BASE });
const byId = (id: string) => providers().find((one) => one.id === id)!;
const ctxOf = (params: Record<string, unknown>, port: unknown) => ({ params, port, signal: new AbortController().signal }) as never;

describe('宏观与另类数据 dataset', () => {
  it('11 个 id', () => {
    expect(macroDatasets()).toHaveLength(11);
    expect(macroDatasets().map((one) => one.id)).toEqual([
      'finnhub:countries',
      'finnhub:economic-series',
      'finnhub:economic-codes',
      'finnhub:economic-calendar',
      'finnhub:covid-us',
      'finnhub:fda-calendar',
      'finnhub:patents',
      'finnhub:visa-applications',
      'finnhub:lobbying',
      'finnhub:usa-spending',
      'finnhub:congressional-trading',
    ]);
  });

  it('国家与新冠无参数', async () => {
    const fake = portOf(() => ({ status: 200, body: [] }));
    await byId('finnhub:countries').read(ctxOf({}, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/country`);
    await byId('finnhub:covid-us').read(ctxOf({}, fake.port));
    expect(fake.calls[1]!.url).toBe(`${BASE}/covid19/us`);
  });

  it('经济序列要求 code', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await expect(byId('finnhub:economic-series').read(ctxOf({}, fake.port))).rejects.toMatchObject({ code: 'bad-args' });
    await byId('finnhub:economic-series').read(ctxOf({ code: 'CPI' }, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/economic?code=CPI`);
  });

  it('专利默认近一年窗口', async () => {
    const fake = portOf(() => ({ status: 200, body: { data: [] } }));
    await byId('finnhub:patents').read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect(fake.calls[0]!.url).toContain('symbol=AAPL');
    expect(fake.calls[0]!.url).toMatch(/from=\d{4}-\d{2}-\d{2}/);
  });
});
