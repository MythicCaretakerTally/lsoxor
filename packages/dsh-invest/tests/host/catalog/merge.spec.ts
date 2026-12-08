import { describe, expect, it } from 'vitest';
import { prepareCatalog } from '../../../src/host/catalog/merge.ts';
import type { CatalogRow, CatalogSlotDecl } from '../../../src/shared/invest/catalog.ts';

const slot: CatalogSlotDecl = {
  id: 'sse:etf', venue: 'sse', market: 'etf',
  title: { zh: 'x', en: 'x' }, version: 1,
  needs: ['ticker', 'assetClass', 'name', 'status'],
  cadence: { kind: 'interval', softTtlMs: 1 },
  retention: { softTtlMs: 1, hardTtlMs: 2, keepGenerations: 3 },
  merge: {
    mode: 'overlay', allowAdd: false,
    fieldOrder: {
      status: ['lake:sse:etf'],
      name: ['provider:sse'],
    },
  },
  limits: { maxRows: 10, maxBytes: 1000, minRows: 1 },
};

function row(ticker: string, patch: Partial<CatalogRow> = {}): CatalogRow {
  return { ticker, market: 'etf', assetClass: 'etf', base: ticker, quote: '', ...patch };
}

describe('prepareCatalog', () => {
  it('overlay 补空字段，不覆盖非空', () => {
    const result = prepareCatalog(slot, [
      { source: 'provider:sse', asOf: 1, rows: [row('A', { name: '甲' })] },
      { source: 'lake:sse:etf', asOf: 1, rows: [row('A', { name: '覆盖', status: 'trading' })] },
    ]);
    expect(result.rows[0]).toMatchObject({ name: '甲', status: 'trading' });
    expect(result.missing).toEqual([]);
  });

  it('allowAdd false 丢 overlay 多出的 ticker', () => {
    const result = prepareCatalog(slot, [
      { source: 'provider:sse', asOf: 1, rows: [row('A')] },
      { source: 'lake:sse:etf', asOf: 1, rows: [row('B', { status: 'trading' })] },
    ]);
    expect(result.rows.map((one) => one.ticker)).toEqual(['A']);
  });

  it('缺字段进入 missing', () => {
    const result = prepareCatalog(slot, [
      { source: 'provider:sse', asOf: 1, rows: [row('A')] },
    ]);
    expect(result.missing).toEqual(['name', 'status']);
  });
});
