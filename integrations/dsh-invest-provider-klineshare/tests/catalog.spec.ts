// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { klineShareCatalog } from '../src/host/catalog.ts';
import { auth, portOf } from './helpers.ts';

describe('klineshare catalog', () => {
  it('分页读取沪深京股票，返回标准 ticker 与名称', async () => {
    const { port } = portOf({
      success: true,
      data: [{ symbol: '600519.SS', name: '贵州茅台' }],
      meta: { total: 1, page: 1, count: 1 },
    });
    const rows = await klineShareCatalog(auth).list('stock', port);
    expect(rows).toContainEqual({ ticker: '600519.SS', description: '贵州茅台', type: 'stock' });
  });
});
