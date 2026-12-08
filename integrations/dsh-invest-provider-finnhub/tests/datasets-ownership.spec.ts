import { describe, expect, it } from 'vitest';
import { createDatasets } from '../src/host/datasets/factory.ts';
import { ownershipDatasets } from '../src/host/datasets/ownership.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const providers = () => createDatasets(ownershipDatasets(), { auth: envAuth('k'), gate: openGate(), base: BASE });
const byId = (id: string) => providers().find((one) => one.id === id)!;
const ctxOf = (params: Record<string, unknown>, port: unknown) => ({ params, port, signal: new AbortController().signal }) as never;

describe('股东、内部人与披露 dataset', () => {
  it('13 个 id', () => {
    expect(ownershipDatasets()).toHaveLength(13);
    expect(ownershipDatasets().map((one) => one.id)).toEqual(expect.arrayContaining([
      'finnhub:insider-transactions',
      'finnhub:insider-sentiment',
      'finnhub:ownership',
      'finnhub:fund-ownership',
      'finnhub:institution-profile',
      'finnhub:institution-portfolio',
      'finnhub:institutional-ownership',
      'finnhub:filings',
      'finnhub:filing-sentiment',
      'finnhub:international-filings',
      'finnhub:global-filings-search',
      'finnhub:global-filings-search-in-filing',
      'finnhub:global-filings-filter',
    ]));
  });

  it('内部人情绪要求日期窗口', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await byId('finnhub:insider-sentiment').read(ctxOf({ ticker: 'AAPL', from: '2026-01-01', to: '2026-12-01' }, fake.port));
    expect(fake.calls[0]!.url).toContain('/stock/insider-sentiment?');
    expect(fake.calls[0]!.url).toContain('from=2026-01-01');
  });

  it('filings 默认近一年、最多 250 行', async () => {
    const fake = portOf(() => ({ status: 200, body: Array.from({ length: 300 }, () => ({ form: '10-K' })) }));
    const payload = await byId('finnhub:filings').read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect(fake.calls[0]!.url).toMatch(/from=\d{4}-\d{2}-\d{2}/);
    expect((payload as { rows: unknown[] }).rows).toHaveLength(250);
  });

  it('filings 可以只用 cik', async () => {
    const fake = portOf(() => ({ status: 200, body: [] }));
    await byId('finnhub:filings').read(ctxOf({ cik: '0000320193' }, fake.port));
    expect(fake.calls[0]!.url).toContain('cik=0000320193');
    expect(fake.calls[0]!.url).not.toContain('symbol=');
  });

  it('全球公告搜索是 POST JSON', async () => {
    const fake = portOf(() => ({ status: 200, body: { count: 2, filings: [{}, {}] } }));
    await byId('finnhub:global-filings-search').read(ctxOf({ query: 'ai', page: '2' }, fake.port));
    expect(fake.calls[0]!.method).toBe('POST');
    expect(fake.calls[0]!.body).toBe(JSON.stringify({ query: 'ai', page: '2' }));
    expect(fake.calls[0]!.headers?.['content-type']).toBe('application/json');
  });

  it('filing 内搜索要求 filingId', async () => {
    const fake = portOf(() => ({ status: 200, body: {} }));
    await expect(byId('finnhub:global-filings-search-in-filing').read(ctxOf({ query: 'ai' }, fake.port)))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});
