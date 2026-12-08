// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider } from 'dsh-invest';
import { createDatasets, symbolParam, textParam } from '../src/host/datasets/factory.ts';
import { createTokenGate } from '../src/host/gate.ts';
import { envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const options = { auth: envAuth('k'), gate: openGate(), base: BASE };

const peers = {
  id: 'finnhub:test-peers',
  title: { zh: '同行', en: 'Peers' },
  path: '/stock/peers',
  symbol: 'stock' as const,
  params: { ticker: { type: 'string' } },
  query: (params: Readonly<Record<string, unknown>>) => ({ symbol: symbolParam(params, 'stock') }),
};

const search = {
  id: 'finnhub:test-search',
  title: { zh: '搜索', en: 'Search' },
  path: '/global-filings/search',
  method: 'POST' as const,
  params: { query: { type: 'string' } },
  body: (params: Readonly<Record<string, unknown>>) => ({ query: textParam(params, 'query', { required: true }) }),
};

const one = (providers: readonly DatasetProvider[], id: string): DatasetProvider => providers.find((p) => p.id === id)!;
const ctxOf = (params: Record<string, unknown>, port: unknown) => ({ params, port, signal: new AbortController().signal }) as never;

describe('dataset 工厂', () => {
  it('GET：URL、Token 头、ticker 回显，数组折成 rows', async () => {
    const fake = portOf(() => ({ status: 200, body: [{ symbol: 'MSFT' }] }));
    const payload = await one(createDatasets([peers], options), peers.id).read(ctxOf({ ticker: 'aapl' }, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/stock/peers?symbol=AAPL`);
    expect(fake.calls[0]!.headers?.['X-Finnhub-Token']).toBe('k');
    expect(payload).toEqual({ ticker: 'AAPL', rows: [{ symbol: 'MSFT' }] });
  });

  it('POST：JSON body 与 content-type', async () => {
    const fake = portOf(() => ({ status: 200, body: { count: 1 } }));
    await one(createDatasets([search], options), search.id).read(ctxOf({ query: 'apple' }, fake.port));
    expect(fake.calls[0]!.method).toBe('POST');
    expect(fake.calls[0]!.body).toBe(JSON.stringify({ query: 'apple' }));
    expect(fake.calls[0]!.headers?.['content-type']).toBe('application/json');
  });

  it('take 裁剪，ticker 仍回显', async () => {
    const sliced = { ...peers, id: 'finnhub:test-slice', take: (body: unknown) => ({ rows: (body as unknown[]).slice(0, 1) }) };
    const fake = portOf(() => ({ status: 200, body: [{ a: 1 }, { a: 2 }] }));
    const payload = await one(createDatasets([sliced], options), sliced.id).read(ctxOf({ ticker: 'AAPL' }, fake.port));
    expect(payload).toEqual({ ticker: 'AAPL', rows: [{ a: 1 }] });
  });

  it('缺 Key / 401 → unconfigured，403 → not-covered，429 → rate-limited', async () => {
    const keyless = createDatasets([peers], { auth: envAuth(undefined), gate: openGate(), base: BASE });
    await expect(one(keyless, peers.id).read(ctxOf({ ticker: 'AAPL' }, portOf(() => ({ status: 200, body: [] })).port)))
      .rejects.toMatchObject({ code: 'unconfigured' });

    for (const [status, code] of [[401, 'unconfigured'], [403, 'not-covered'], [429, 'rate-limited']] as const) {
      const fake = portOf(() => ({ status, body: {} }));
      await expect(one(createDatasets([peers], options), peers.id).read(ctxOf({ ticker: 'AAPL' }, fake.port)))
        .rejects.toMatchObject({ code });
    }
  });

  it('本地配额耗尽折成 rate-limited，而不是 upstream-error', async () => {
    let seconds = 0;
    const gate = createTokenGate({ limit: 1, windowMs: 60_000, now: () => seconds, waitMs: 0 });
    const fake = portOf(() => ({ status: 200, body: [{ symbol: 'MSFT' }] }));
    const provider = one(createDatasets([peers], { auth: envAuth('k'), gate, base: BASE }), peers.id);
    await provider.read(ctxOf({ ticker: 'AAPL' }, fake.port));
    seconds = 1_000;
    await expect(provider.read(ctxOf({ ticker: 'AAPL' }, fake.port))).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('参数缺失是 bad-args，不发请求', async () => {
    const fake = portOf(() => ({ status: 200, body: [] }));
    await expect(one(createDatasets([peers], options), peers.id).read(ctxOf({}, fake.port)))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(fake.calls).toHaveLength(0);
  });
});
