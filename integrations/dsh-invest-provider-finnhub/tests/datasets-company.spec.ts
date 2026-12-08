// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createDatasets } from '../src/host/datasets/factory.ts';
import { companyDatasets } from '../src/host/datasets/company.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const providers = () => createDatasets(companyDatasets(), { auth: envAuth('k'), gate: openGate(), base: BASE });
const byId = (id: string) => providers().find((one) => one.id === id)!;
const ctxOf = (params: Record<string, unknown>, port: unknown) => ({ params, port, signal: new AbortController().signal }) as never;

describe('公司档案与基本面 dataset', () => {
  it('17 个 id', () => {
    expect(companyDatasets().map((one) => one.id)).toEqual([
      'finnhub:company-metrics',
      'finnhub:executives',
      'finnhub:peers',
      'finnhub:price-metrics',
      'finnhub:similarity-index',
      'finnhub:revenue-breakdown',
      'finnhub:revenue-kpi',
      'finnhub:esg',
      'finnhub:esg-history',
      'finnhub:earnings-quality',
      'finnhub:supply-chain',
      'finnhub:investment-theme',
      'finnhub:sector-metrics',
      'finnhub:market-cap-history',
      'finnhub:employee-history',
      'finnhub:bank-branches',
      'finnhub:airline-price-index',
    ]);
  });

  it('同行：数组折 rows 并回显 ticker', async () => {
    const fake = portOf(() => ({ status: 200, body: ['MSFT', 'GOOGL'] }));
    const payload = await byId('finnhub:peers').read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/stock/peers?symbol=AAPL`);
    expect(payload).toEqual({ ticker: 'AAPL', rows: ['MSFT', 'GOOGL'] });
  });

  it('相似度指数可以只用 cik', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:similarity-index').read(ctxOf({ cik: '0000320193' }, fake.port));
    expect(fake.calls[0]!.url).toContain('cik=0000320193');
  });

  it('主题与板块要求各自的参数', async () => {
    const theme = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:investment-theme').read(ctxOf({ theme: 'ai' }, theme.port));
    expect(theme.calls[0]!.url).toContain('/stock/investment-theme?theme=ai');

    const sector = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:sector-metrics').read(ctxOf({ region: 'us' }, sector.port));
    expect(sector.calls[0]!.url).toContain('/sector/metrics?region=us');
  });

  it('历史市值从 data 数组折 rows', async () => {
    const fake = portOf(() => ({ status: 200, body: { data: [{ date: '2026-01-01', marketCapitalization: 1 }] } }));
    const payload = await byId('finnhub:market-cap-history').read(
      ctxOf({ ticker: 'AAPL', from: '2026-01-01', to: '2026-12-01' }, fake.port),
    );
    expect(payload).toEqual({ ticker: 'AAPL', rows: [{ date: '2026-01-01', marketCapitalization: 1 }] });
  });

  it('日期必填的端点缺参数是 bad-args', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await expect(byId('finnhub:employee-history').read(ctxOf({ ticker: 'AAPL' }, fake.port)))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(fake.calls).toHaveLength(0);
  });

  it('财报质量默认 annual', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:earnings-quality').read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect(fake.calls[0]!.url).toContain('freq=annual');
  });
});
