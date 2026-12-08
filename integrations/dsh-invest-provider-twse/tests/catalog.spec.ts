import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { twseCatalogFacet } from '../src/host/catalog.ts';
import type { MarketKey } from 'dsh-invest';
import { fakePort } from './helpers.ts';

const listed = JSON.parse(
  readFileSync(new URL('./fixtures/listed.json', import.meta.url), 'utf8'),
) as unknown;

describe('目录', () => {
  it('名录投影成目录行；六位 TDR 不收', async () => {
    const port = fakePort(() => ({ status: 200, body: listed }));
    const rows = await twseCatalogFacet().list('stock' as MarketKey, port);
    expect(rows.map((row) => row.ticker)).toEqual(['1101', '2330']);
    expect(rows[0]?.description).toBe('台泥');
    expect(rows.every((row) => row.type === 'stock')).toBe(true);
    expect(port.calls[0]?.url).toBe('https://openapi.twse.com.tw/v1/opendata/t187ap03_L');
  });

  it('上游 5xx 是 upstream-error', async () => {
    const port = fakePort(() => ({ status: 503, body: null }));
    const facet = twseCatalogFacet();
    await expect(facet.list('stock' as MarketKey, port)).rejects.toMatchObject({ kind: 'upstream-error' });
  });
});
