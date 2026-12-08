import { describe, expect, it } from 'vitest';
import { tickDbCatalog } from '../src/host/catalog.ts';
import { auth, portOf } from './helpers.ts';

describe('tickdb catalog', () => {
  it('CN stock 产品转 SymbolRow', async () => {
    const { port, seen } = portOf({
      code: 0,
      data: {
        products: [{ symbol: '600519.SH', name: '贵州茅台', market: 'CN', type: 'stock' }],
        pagination: { total: 1, limit: 1000, offset: 0, count: 1 },
      },
    });
    const rows = await tickDbCatalog(auth).list('stock', port);
    expect(rows).toEqual([{ ticker: '600519.SH', description: '贵州茅台', type: 'stock' }]);
    expect(seen[0]!.url).toContain('market=CN');
    expect(seen[0]!.url).toContain('type=stock');
  });
});
