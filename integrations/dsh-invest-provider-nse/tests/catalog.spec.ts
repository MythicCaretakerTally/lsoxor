import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MarketKey } from 'dsh-invest';
import { nseCatalogFacet } from '../src/host/catalog.ts';
import { fakePort } from './helpers.ts';

const listed = readFileSync(new URL('./fixtures/equity-list.csv', import.meta.url), 'utf8');

describe('目录', () => {
  it('名录投影成目录行（表头带前导空格也认）', async () => {
    const port = fakePort(() => ({ status: 200, body: listed }));
    const rows = await nseCatalogFacet().list('stock' as MarketKey, port);
    expect(rows.map((row) => row.ticker)).toEqual(['INFY', 'RELIANCE', 'TCS']);
    expect(rows[1]?.description).toBe('Reliance Industries Limited');
    expect(rows.every((row) => row.type === 'stock')).toBe(true);
    expect(port.calls[0]?.url).toBe('https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv');
  });

  it('上游 5xx 是 upstream-error', async () => {
    const port = fakePort(() => ({ status: 503, body: null }));
    await expect(nseCatalogFacet().list('stock' as MarketKey, port)).rejects.toMatchObject({ kind: 'upstream-error' });
  });
});
