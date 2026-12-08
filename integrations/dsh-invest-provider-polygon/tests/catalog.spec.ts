// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { createPolygonAuth } from '../src/host/auth.ts';
import { fetchReferenceTickers, polygonCatalogFacet, referenceUrl } from '../src/host/catalog.ts';

const auth = createPolygonAuth({ environment: () => ({ POLYGON_API_KEY: 'key' }) });

describe('Polygon 全量目录', () => {
  it('按 next_url 翻页并去重', async () => {
    const pages = [
      { status: 'OK', results: [{ ticker: 'AAPL', name: 'Apple', type: 'CS' }, { ticker: 'SPY', name: 'SPY', type: 'ETF' }], next_url: 'https://api.polygon.io/v3/reference/tickers?cursor=abc' },
      { status: 'OK', results: [{ ticker: 'AAPL', name: 'Apple', type: 'CS' }, { ticker: 'MSFT', name: 'Microsoft', type: 'CS' }] },
    ];
    const fetchJson = vi.fn(async () => ({ status: 200, body: pages.shift() }));
    const rows = await fetchReferenceTickers(fetchJson, auth, { base: 'https://example.test' });
    expect(rows).toEqual([{ ticker: 'AAPL', name: 'Apple' }, { ticker: 'MSFT', name: 'Microsoft' }]);
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });

  it('参考数据里的 market_cap 落成目录排序字段', async () => {
    const fetchJson = vi.fn(async () => ({
      status: 200,
      body: { results: [{ ticker: 'AAPL', name: 'Apple', type: 'CS', market_cap: 3.5e12 }] },
    }));
    const rows = await fetchReferenceTickers(fetchJson, auth, { base: 'https://example.test' });
    expect(rows).toEqual([{ ticker: 'AAPL', name: 'Apple', marketCap: 3.5e12 }]);
  });

  it('URL 带 market/active/limit/apiKey', () => {
    const url = new URL(referenceUrl({ apiKey: 'k', base: 'https://example.test' }));
    expect(url.pathname).toBe('/v3/reference/tickers');
    expect(url.searchParams.get('market')).toBe('stocks');
    expect(url.searchParams.get('active')).toBe('true');
    expect(url.searchParams.get('limit')).toBe('1000');
    expect(url.searchParams.get('apiKey')).toBe('k');
  });

  it('缺 Key 明确失败', async () => {
    const bare = createPolygonAuth({ environment: () => ({}) });
    await expect(fetchReferenceTickers(async () => ({ status: 200, body: {} }), bare))
      .rejects.toThrow(/POLYGON_API_KEY/);
  });

  it('facet 映射成 ticker/name/stock，并经过令牌闸', async () => {
    const take = vi.fn(async () => {});
    const fetchJson = vi.fn(async () => ({ status: 200, body: { results: [{ ticker: 'AAPL', name: 'Apple', type: 'CS' }] } }));
    const facet = polygonCatalogFacet({ auth, gate: { take } });
    const rows = await facet.list('stock', { fetchJson } as unknown as EgressPort);
    expect(rows).toEqual([{ ticker: 'AAPL', description: 'Apple', type: 'stock' }]);
    expect(take).toHaveBeenCalledTimes(1);
  });
});
