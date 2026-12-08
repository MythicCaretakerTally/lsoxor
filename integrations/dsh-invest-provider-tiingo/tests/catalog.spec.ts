import { describe, expect, it, vi } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { fetchTickers, tickersOfCsv, unzipEntry } from '../src/host/catalog.ts';

/** 一个 266 字节的 ZIP：supported_tickers.csv（AAPL / SPY / 00700）。 */
const FIXTURE = 'UEsDBBQAAAAIAGyrfl3UfeQBfgAAALgAAAAVAAAAc3VwcG9ydGVkX3RpY2tlcnMuY3N2fYzBCsIwEAXv/ZYX2FbQczCRQqVUUsEeQ1y0FGJJVrB/bwWvCg9mDsOTMUycwK9w9/HG8Dmz9MvMmNMYeP9MiWNYkMUnMV4YHK8fFlp3R7TaGX2Ck0eYcHYGFREpKtetWm1VWaoNFa4b0A7OwvaHPxnRjgh1Yy/fx7r5lb4BUEsBAh4DFAAAAAgAbKt+XdR95AF+AAAAuAAAABUAAAAAAAAAAQAAAKSBAAAAAHN1cHBvcnRlZF90aWNrZXJzLmNzdlBLBQYAAAAAAQABAEMAAACxAAAAAAA=';

function fixture(): Uint8Array {
  return Uint8Array.from(Buffer.from(FIXTURE, 'base64'));
}

const CSV = [
  'ticker,exchange,assetType,priceCurrency,startDate,endDate',
  'AAPL,NASDAQ,Stock,USD,2000-01-01,2026-11-30',
  'SPY,NYSE,ETF,USD,2000-01-01,2026-11-30',
  '00700,HKEX,Stock,HKD,2000-01-01,2026-11-30',
  'BRK-B,NYSE,Stock,USD,2000-01-01,2026-11-30',
].join('\n');

describe('Tiingo 全量目录', () => {
  it('从 ZIP 取 CSV 并只留美股股票', () => {
    const csv = new TextDecoder().decode(unzipEntry(fixture(), 'supported_tickers.csv')!);
    expect(tickersOfCsv(csv)).toEqual(['AAPL']);
  });

  it('CSV 里 ETF/非美股/重复都丢掉', () => {
    expect(tickersOfCsv(`${CSV}\nAAPL,NASDAQ,Stock,USD,2000-01-01,2026-11-30`))
      .toEqual(['AAPL', 'BRK-B']);
  });

  it('fetchTickers 走 binary 出站', async () => {
    const fetchJson = vi.fn(async (_url: string, _init?: { binary?: true }) => ({ status: 200, body: undefined, bytes: fixture() }));
    expect(await fetchTickers(fetchJson)).toEqual(['AAPL']);
    expect(fetchJson.mock.calls[0]![1]).toEqual({ binary: true });
  });

  it('facet 用 ticker 当展示名', async () => {
    const fetchJson = vi.fn(async (_url: string, _init?: { binary?: true }) => ({ status: 200, body: undefined, bytes: fixture() }));
    const facet = (await import('../src/host/catalog.ts')).tiingoCatalogFacet();
    const rows = await facet.list('stock', { fetchJson } as unknown as EgressPort);
    expect(rows).toEqual([{ ticker: 'AAPL', description: 'AAPL', type: 'stock' }]);
  });
});
