import { describe, expect, it } from 'vitest';
import { createDatasets } from '../src/host/datasets/factory.ts';
import { financialsDatasets } from '../src/host/datasets/financials.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const providers = () => createDatasets(financialsDatasets(), { auth: envAuth('k'), gate: openGate(), base: BASE });
const byId = (id: string) => providers().find((one) => one.id === id)!;
const ctxOf = (params: Record<string, unknown>, port: unknown) => ({ params, port, signal: new AbortController().signal }) as never;

describe('财报、预期与日历 dataset', () => {
  it('23 个 id', () => {
    expect(financialsDatasets()).toHaveLength(23);
    const ids = financialsDatasets().map((one) => one.id);
    expect(ids).toEqual(expect.arrayContaining([
      'finnhub:financials',
      'finnhub:financials-reported',
      'finnhub:earnings-surprises',
      'finnhub:earnings-calendar',
      'finnhub:ipo-calendar',
      'finnhub:recommendation',
      'finnhub:price-target',
      'finnhub:price-target-history',
      'finnhub:upgrade-downgrade',
      'finnhub:estimate-eps',
      'finnhub:estimate-revenue',
      'finnhub:dividends',
      'finnhub:dividends-basic',
      'finnhub:splits',
    ]));
  });

  it('三大报表要求 statement 与 freq', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:financials').read(ctxOf({ ticker: 'AAPL', statement: 'ic', freq: 'annual' }, fake.port));
    expect(fake.calls[0]!.url).toContain('/stock/financials?');
    expect(fake.calls[0]!.url).toContain('statement=ic');
  });

  it('reported 只留最近 4 份', async () => {
    const fake = portOf(() => ({ status: 200, body: { data: Array.from({ length: 8 }, (_, i) => ({ year: i })) } }));
    const payload = await byId('finnhub:financials-reported').read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect((payload as { rows: unknown[] }).rows).toHaveLength(4);
  });

  it('reported 可以只用 accessNumber，且按字节裁剪', async () => {
    const fake = portOf(() => ({ status: 200, body: { data: Array.from({ length: 4 }, () => ({ blob: 'x'.repeat(200_000) })) } }));
    const provider = byId('finnhub:financials-reported');
    const payload = await provider.read(ctxOf({ accessNumber: '0000320193-26-000001' }, fake.port));
    expect(fake.calls[0]!.url).toContain('accessNumber=0000320193-26-000001');
    expect(JSON.stringify(payload).length).toBeLessThan(520_000);
    expect(provider.maxBytes).toBe(1_048_576);
  });

  it('预期默认 annual', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:estimate-eps').read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect(fake.calls[0]!.url).toContain('freq=annual');
  });

  it('日历缺省向前看 7 天，IPO 要求起止日期', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:earnings-calendar').read(ctxOf({}, fake.port));
    expect(fake.calls[0]!.url).toMatch(/from=\d{4}-\d{2}-\d{2}/);
    expect(fake.calls[0]!.url).toMatch(/to=\d{4}-\d{2}-\d{2}/);

    const ipo = portOf(() => ({ status: 200, body: {} }));
    await expect(byId('finnhub:ipo-calendar').read(ctxOf({}, ipo.port))).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('分红与拆股要求日期窗口', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:dividends').read(ctxOf({ ticker: 'AAPL', from: '2026-01-01', to: '2026-12-01' }, fake.port));
    expect(fake.calls[0]!.url).toContain('/stock/dividend?');
    expect(fake.calls[0]!.url).toContain('from=2026-01-01');
  });
});
