// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { createAlpacaAuth } from '../src/host/auth.ts';
import { alpacaCatalogFacet, assetsOf, assetsUrl, fetchAssets } from '../src/host/catalog.ts';

const auth = createAlpacaAuth({
  environment: () => ({ APCA_API_KEY_ID: 'key', APCA_API_SECRET_KEY: 'secret', APCA_PAPER_API_KEY_ID: 'pk', APCA_PAPER_API_SECRET_KEY: 'ps' }),
});

function portOf(body: unknown, status = 200) {
  const fetchJson = vi.fn(async (_url: string, _init?: unknown) => ({ status, body }));
  return { fetchJson, port: { fetchJson } as unknown as EgressPort };
}

describe('Alpaca 全量目录', () => {
  it('只留 active 的 us_equity，坏符号丢掉', () => {
    expect(assetsOf([
      { symbol: 'aapl', name: 'Apple', class: 'us_equity', status: 'active' },
      { symbol: 'MSFT', name: 'Microsoft', class: 'us_equity', status: 'inactive' },
      { symbol: 'SPY', name: 'SPY', class: 'us_etf', status: 'active' },
      { symbol: 'BAD!', name: 'x', class: 'us_equity', status: 'active' },
    ])).toEqual([{ symbol: 'AAPL', name: 'Apple' }]);
  });

  it('先 live 再 paper，带双 header', async () => {
    const calls: { url: string; headers?: Readonly<Record<string, string>> }[] = [];
    const http = async (url: string, init?: { headers?: Readonly<Record<string, string>> }) => {
      calls.push({ url, ...(init?.headers === undefined ? {} : { headers: init.headers }) });
      return calls.length === 1
        ? { status: 401, body: {} }
        : { status: 200, body: [{ symbol: 'AAPL', name: 'Apple', class: 'us_equity', status: 'active' }] };
    };
    const rows = await fetchAssets(http, auth);
    expect(calls.map((call) => call.url)).toEqual([assetsUrl(), assetsUrl('https://paper-api.alpaca.markets')]);
    expect(calls[0]?.headers).toEqual({ 'APCA-API-KEY-ID': 'key', 'APCA-API-SECRET-KEY': 'secret' });
    expect(calls[1]?.headers).toEqual({ 'APCA-API-KEY-ID': 'pk', 'APCA-API-SECRET-KEY': 'ps' });
    expect(rows).toEqual([{ symbol: 'AAPL', name: 'Apple' }]);
  });

  it('缺 Key 时明确失败', async () => {
    const bare = createAlpacaAuth({ environment: () => ({}) });
    await expect(fetchAssets(async () => ({ status: 200, body: [] }), bare)).rejects.toThrow(/APCA_API_KEY_ID/);
  });

  it('facet 映射成 ticker/name/stock', async () => {
    const { port, fetchJson } = portOf([{ symbol: 'AAPL', name: 'Apple', class: 'us_equity', status: 'active' }]);
    const facet = alpacaCatalogFacet({ auth });
    const rows = await facet.list('stock', port);
    expect(rows).toEqual([{ ticker: 'AAPL', description: 'Apple', type: 'stock' }]);
    expect(fetchJson.mock.calls[0]![0]).toContain('/v2/assets');
  });
});

it('只配置 Paper 时目录只访问 Paper', async () => {
  const paper = createAlpacaAuth({ environment: () => ({ APCA_PAPER_API_KEY_ID: 'k', APCA_PAPER_API_SECRET_KEY: 's' }) });
  const urls: string[] = [];
  await fetchAssets(async url => { urls.push(url); return { status: 200, body: [] }; }, paper);
  expect(urls).toEqual([assetsUrl('https://paper-api.alpaca.markets')]);
});
