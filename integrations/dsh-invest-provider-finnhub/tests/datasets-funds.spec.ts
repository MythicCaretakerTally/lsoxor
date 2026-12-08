// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createDatasets } from '../src/host/datasets/factory.ts';
import { fundsDatasets } from '../src/host/datasets/funds.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const providers = () => createDatasets(fundsDatasets(), { auth: envAuth('k'), gate: openGate(), base: BASE });
const byId = (id: string) => providers().find((one) => one.id === id)!;
const ctxOf = (params: Record<string, unknown>, port: unknown) => ({ params, port, signal: new AbortController().signal }) as never;

describe('基金、指数与债券 dataset', () => {
  it('16 个 id', () => {
    expect(fundsDatasets()).toHaveLength(16);
    expect(fundsDatasets().map((one) => one.id)).toEqual(expect.arrayContaining([
      'finnhub:index-constituents',
      'finnhub:etf-profile',
      'finnhub:etf-holdings',
      'finnhub:fund-profile',
      'finnhub:fund-holdings',
      'finnhub:fund-eet',
      'finnhub:bond-profile',
      'finnhub:bond-price',
      'finnhub:bond-ticks',
      'finnhub:yield-curve',
    ]));
  });

  it('指数成分接受 ^GSPC', async () => {
    const fake = portOf(() => ({ status: 200, body: { constituents: [] } }));
    await byId('finnhub:index-constituents').read(ctxOf({ ticker: '^GSPC' }, fake.port));
    expect(new URL(fake.calls[0]!.url).searchParams.get('symbol')).toBe('^GSPC');
  });

  it('ETF 持仓按 500 行上限裁剪并透传 skip', async () => {
    const fake = portOf(() => ({ status: 200, body: { holdings: Array.from({ length: 800 }, (_, i) => ({ symbol: `S${i}` })) } }));
    const payload = await byId('finnhub:etf-holdings').read(ctxOf({ ticker: 'SPY', skip: 10 }, fake.port));
    expect(fake.calls[0]!.url).toContain('skip=10');
    expect((payload as { holdings: unknown[] }).holdings).toHaveLength(500);
  });

  it('ETF 与基金要求 symbol 或 isin', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await expect(byId('finnhub:etf-profile').read(ctxOf({}, fake.port))).rejects.toMatchObject({ code: 'bad-args' });
    const ok = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:etf-profile').read(ctxOf({ isin: 'US78462F1030' }, ok.port));
    expect(ok.calls[0]!.url).toContain('isin=US78462F1030');
  });

  it('债券价格把 c/t 平行数组折成 rows', async () => {
    const fake = portOf(() => ({ status: 200, body: { s: 'ok', c: [100, 101], t: [1, 2] } }));
    const payload = await byId('finnhub:bond-price').read(ctxOf({ isin: 'US91282CHT18', from: '2026-01-01', to: '2026-12-01' }, fake.port));
    expect(payload).toEqual({ rows: [{ time: 1, close: 100 }, { time: 2, close: 101 }] });
  });

  it('EET 要求 isin，曲线要求 code', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await expect(byId('finnhub:fund-eet').read(ctxOf({}, fake.port))).rejects.toMatchObject({ code: 'bad-args' });
    const curve = portOf(() => ({ status: 200, body: {} }));
    await expect(byId('finnhub:yield-curve').read(ctxOf({}, curve.port))).rejects.toMatchObject({ code: 'bad-args' });
  });
});
