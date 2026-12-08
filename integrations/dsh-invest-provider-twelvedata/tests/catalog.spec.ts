// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { createTwelveAuth } from '../src/host/auth.ts';
import { fetchStocks, stocksUrl, twelveCatalogFacet } from '../src/host/catalog.ts';

const auth = createTwelveAuth({ environment: () => ({ TWELVEDATA_API_KEY: 'key' }) });

describe('Twelve Data 全量目录', () => {
  it('URL 带国家/普通股/Key', () => {
    const url = new URL(stocksUrl({ apiKey: 'k', base: 'https://example.test' }));
    expect(url.pathname).toBe('/stocks');
    expect(url.searchParams.get('country')).toBe('United States');
    expect(url.searchParams.get('type')).toBe('Common Stock');
    expect(url.searchParams.get('apikey')).toBe('k');
  });

  it('按 count 翻页并去重', async () => {
    const pages = [
      { status: 'ok', count: 3, data: [{ symbol: 'AAPL', name: 'Apple' }, { symbol: 'MSFT', name: 'Microsoft' }] },
      { status: 'ok', count: 3, data: [{ symbol: 'AAPL', name: 'Apple' }, { symbol: 'NVDA', name: 'NVIDIA' }] },
    ];
    const fetchJson = vi.fn(async () => ({ status: 200, body: pages.shift() }));
    const rows = await fetchStocks(fetchJson, auth, { base: 'https://example.test' });
    expect(rows).toEqual([
      { symbol: 'AAPL', name: 'Apple' },
      { symbol: 'MSFT', name: 'Microsoft' },
      { symbol: 'NVDA', name: 'NVIDIA' },
    ]);
    expect(fetchJson).toHaveBeenCalledTimes(2);
  });

  it('上游 status 非 ok 时抛错', async () => {
    const fetchJson = vi.fn(async () => ({ status: 200, body: { status: 'error', message: 'bad key' } }));
    await expect(fetchStocks(fetchJson, auth, { base: 'https://example.test' })).rejects.toThrow(/bad key/);
  });

  it('缺 Key 明确失败', async () => {
    const bare = createTwelveAuth({ environment: () => ({}) });
    await expect(fetchStocks(async () => ({ status: 200, body: { status: 'ok', data: [] } }), bare))
      .rejects.toThrow(/TWELVEDATA_API_KEY/);
  });

  it('facet 映射成 ticker/name/stock', async () => {
    const fetchJson = vi.fn(async () => ({ status: 200, body: { status: 'ok', count: 1, data: [{ symbol: 'AAPL', name: 'Apple' }] } }));
    const rows = await twelveCatalogFacet({ auth }).list('stock', { fetchJson } as unknown as EgressPort);
    expect(rows).toEqual([{ ticker: 'AAPL', description: 'Apple', type: 'stock' }]);
  });
});
